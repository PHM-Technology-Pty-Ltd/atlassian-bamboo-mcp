import { ProxyAgent, fetch as undiciFetch, type RequestInit } from 'undici';
import type { BambooClientConfig } from './types.js';

/**
 * Build a URL query string from optional parameters
 */
function buildQueryString(params: Record<string, string | number | boolean | undefined>): string {
  const searchParams = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) {
      searchParams.set(key, String(value));
    }
  }
  return searchParams.toString();
}

/**
 * Append query string to endpoint if not empty
 */
function appendQuery(endpoint: string, query: string): string {
  return query ? `${endpoint}?${query}` : endpoint;
}

type AuthMode = 'basic' | 'token';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'DELETE', 'PATCH']);

const RESOLVED_ISSUE_STATUSES = new Set(['resolved', 'closed', 'done', 'fixed']);

export class BambooApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'BambooApiError';
    this.status = status;
  }
}

interface LogEntry {
  log?: string;
  unstyledLog?: string;
  formattedDate?: string;
}

interface LogEntries {
  size?: number;
  logEntry?: LogEntry | LogEntry[];
}

interface JobResultNode {
  key: string;
  buildState?: string;
  logFiles?: string[];
  lifeCycleState?: string;
}

interface StageNode {
  name?: string;
  results?: {
    result?: JobResultNode | JobResultNode[];
  };
}

interface ResultNode {
  key?: string;
  buildState?: string;
  lifeCycleState?: string;
  logEntries?: LogEntries;
  stages?: {
    stage?: StageNode | StageNode[];
  };
  jiraIssues?: {
    issue?: JiraIssueNode | JiraIssueNode[];
  };
  changes?: {
    change?: ChangeNode | ChangeNode[];
  };
}

interface JiraIssueNode {
  key?: string;
  summary?: string;
  status?: string;
  issueType?: string;
  url?: string | { href?: string };
}

interface ChangeFileNode {
  name?: string;
}

interface ChangeNode {
  changesetId?: string;
  author?: string;
  date?: string;
  comment?: string;
  files?: {
    file?: ChangeFileNode | ChangeFileNode[];
  };
}

export interface ConciseLogLine {
  date?: string;
  log: string;
}

export interface ConciseJobLog {
  jobKey: string;
  stageName?: string;
  buildState?: string;
  source: 'logEntries' | 'download' | 'none';
  totalLines: number;
  returnedLines: number;
  truncated: boolean;
  lines: ConciseLogLine[];
  message?: string;
}

export interface ConciseBuildLogs {
  buildKey: string;
  maxLogLines: number;
  tail: boolean;
  jobs: ConciseJobLog[];
  message?: string;
}

export interface ConciseIssue {
  key: string;
  summary?: string;
  status?: string;
  issueType?: string;
  url?: string;
}

export interface ConciseChange {
  changesetId?: string;
  author?: string;
  date?: string;
  comment?: string;
  files: string[];
}

export interface ConciseBuildIssues {
  buildKey: string;
  issues: ConciseIssue[];
  resolved: ConciseIssue[];
  related: ConciseIssue[];
  changes: ConciseChange[];
  note: string;
}

function asArray<T>(value: T | T[] | undefined): T[] {
  if (value === undefined || value === null) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
}

function issueUrl(url: JiraIssueNode['url']): string | undefined {
  if (!url) {
    return undefined;
  }
  if (typeof url === 'string') {
    return url;
  }
  return url.href;
}

function isResolvedStatus(status: string | undefined): boolean {
  if (!status) {
    return false;
  }
  return RESOLVED_ISSUE_STATUSES.has(status.trim().toLowerCase());
}

/**
 * Turn a 6.6.x result payload (jiraIssues + changes expands) into a short summary.
 * Bamboo reports every linked issue on the result. It does not split "fixed by this
 * build" from "mentioned", so resolved vs related is based on the Jira status.
 */
export function summarizeBuildIssues(result: ResultNode, buildKey: string): ConciseBuildIssues {
  const issues = asArray(result.jiraIssues?.issue).map((issue) => ({
    key: issue.key ?? '',
    summary: issue.summary,
    status: issue.status,
    issueType: issue.issueType,
    url: issueUrl(issue.url),
  })).filter((issue) => issue.key.length > 0);

  const changes = asArray(result.changes?.change).map((change) => ({
    changesetId: change.changesetId,
    author: change.author,
    date: change.date,
    comment: change.comment,
    files: asArray(change.files?.file).map((file) => file.name).filter((name): name is string => Boolean(name)),
  }));

  return {
    buildKey: result.key ?? buildKey,
    issues,
    resolved: issues.filter((issue) => isResolvedStatus(issue.status)),
    related: issues.filter((issue) => !isResolvedStatus(issue.status)),
    changes,
    note: 'Bamboo 6.6.x lists Jira issues linked to the result (commit messages and the Jira integration). Resolved vs related is classified from the issue status, not from a separate "fixed in build" field.',
  };
}

function logLinesFromEntries(entries: LogEntry[]): ConciseLogLine[] {
  return entries.map((entry) => ({
    date: entry.formattedDate,
    log: entry.unstyledLog ?? entry.log ?? '',
  }));
}

function slicePlainLines(text: string, maxLogLines: number, tail: boolean): { lines: ConciseLogLine[]; totalLines: number; truncated: boolean } {
  const raw = text.split(/\r?\n/);
  if (raw.length > 0 && raw[raw.length - 1] === '') {
    raw.pop();
  }
  const totalLines = raw.length;
  const selected = totalLines > maxLogLines
    ? (tail ? raw.slice(-maxLogLines) : raw.slice(0, maxLogLines))
    : raw;
  return {
    lines: selected.map((log) => ({ log })),
    totalLines,
    truncated: totalLines > selected.length,
  };
}

export class BambooClient {
  private baseUrl: string;
  private authMode: AuthMode;
  private token?: string;
  private username?: string;
  private password?: string;
  private secrets: string[];
  private proxyAgent?: ProxyAgent;
  private cookies = new Map<string, string>();

  constructor(config: BambooClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\/$/, '');

    if (config.proxyUrl) {
      this.proxyAgent = new ProxyAgent(config.proxyUrl);
    }

    const username = config.username?.trim() ?? '';
    const password = config.password ?? '';
    const token = config.token?.trim() ?? '';
    const hasUsername = username.length > 0;
    const hasPassword = password.length > 0;

    if (hasUsername !== hasPassword) {
      throw new Error('BAMBOO_USERNAME and BAMBOO_PASSWORD must both be set to use HTTP basic auth.');
    }

    if (hasUsername && hasPassword) {
      this.authMode = 'basic';
      this.username = username;
      this.password = password;
      const encoded = Buffer.from(`${username}:${password}`, 'utf8').toString('base64');
      this.secrets = [username, password, encoded];
      return;
    }

    if (token.length > 0) {
      this.authMode = 'token';
      this.token = token;
      this.secrets = [token];
      return;
    }

    throw new Error(
      'Bamboo authentication is not configured. Set BAMBOO_USERNAME and BAMBOO_PASSWORD for HTTP basic auth (Bamboo Server 6.6 through 6.9), or BAMBOO_TOKEN for a personal access token (Bamboo 6.10 or newer).'
    );
  }

  private redact(text: string): string {
    let out = text;
    for (const secret of this.secrets) {
      if (secret.length === 0) {
        continue;
      }
      out = out.split(secret).join('[REDACTED]');
    }
    out = out.replace(/Authorization:\s*\S+\s+\S+/gi, 'Authorization: [REDACTED]');
    out = out.replace(/Basic\s+[A-Za-z0-9+/=]+/g, 'Basic [REDACTED]');
    out = out.replace(/Bearer\s+\S+/g, 'Bearer [REDACTED]');
    out = out.replace(/Cookie:\s*\S+/gi, 'Cookie: [REDACTED]');
    return out;
  }

  private authorizationHeader(): string {
    switch (this.authMode) {
      case 'basic': {
        const encoded = Buffer.from(`${this.username}:${this.password}`, 'utf8').toString('base64');
        return `Basic ${encoded}`;
      }
      case 'token':
        return `Bearer ${this.token}`;
      default: {
        const unexpected: never = this.authMode;
        throw new Error(`Unsupported Bamboo auth mode: ${String(unexpected)}`);
      }
    }
  }

  private withAuthQuery(url: string): string {
    if (this.authMode !== 'basic') {
      return url;
    }
    const parsed = new URL(url);
    if (!parsed.searchParams.has('os_authType')) {
      parsed.searchParams.set('os_authType', 'basic');
    }
    return parsed.toString();
  }

  private storeCookies(response: { headers?: { getSetCookie?: () => string[]; get?: (name: string) => string | null } }): void {
    const headers = response.headers;
    if (!headers) {
      return;
    }
    const listed = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [];
    const single = typeof headers.get === 'function' ? headers.get('set-cookie') : null;
    const all = single ? [...listed, single] : listed;
    for (const raw of all) {
      const pair = raw.split(';')[0] ?? '';
      const eq = pair.indexOf('=');
      if (eq <= 0) {
        continue;
      }
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      if (name.length > 0 && value.length > 0) {
        this.cookies.set(name, value);
      }
    }
  }

  private cookieHeader(): string | undefined {
    if (this.cookies.size === 0) {
      return undefined;
    }
    return [...this.cookies.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
  }

  private isLoginRedirect(location: string): boolean {
    const lower = location.toLowerCase();
    return lower.includes('login.action') || lower.includes('/userlogin') || lower.includes('dologin');
  }

  private locationToPath(location: string): string | null {
    if (!location || location.startsWith('//')) {
      return null;
    }
    if (location.startsWith('/')) {
      return location;
    }
    try {
      const resolved = new URL(location, `${this.baseUrl}/`);
      const base = new URL(this.baseUrl);
      if (resolved.origin !== base.origin) {
        return null;
      }
      return `${resolved.pathname}${resolved.search}`;
    } catch {
      return null;
    }
  }

  private httpError(status: number, body: string): BambooApiError {
    const trimmed = body.trim();
    const looksHtml = /^<!doctype html/i.test(trimmed) || /^<html/i.test(trimmed);
    let detail = '';
    if (looksHtml) {
      detail = 'Bamboo returned an HTML page instead of the REST payload. The server may have sent a login page.';
    } else if (trimmed.length > 0) {
      const clipped = trimmed.length > 500 ? `${trimmed.slice(0, 500)}…` : trimmed;
      detail = this.redact(clipped);
    }

    if (status === 401) {
      const suffix = detail.length > 0
        ? detail
        : 'authentication failed. Check the configured username and password, or the personal access token on Bamboo 6.10 or newer.';
      return new BambooApiError(status, `Bamboo API error (401): ${suffix}`);
    }

    const message = detail.length > 0
      ? `Bamboo API error (${status}): ${detail}`
      : `Bamboo API error (${status})`;
    return new BambooApiError(status, message);
  }

  private async send(path: string, options: RequestInit = {}, redirectsLeft = 3): Promise<string> {
    const url = this.withAuthQuery(`${this.baseUrl}${path}`);
    const method = (options.method ?? 'GET').toUpperCase();
    const headers: Record<string, string> = {
      'Authorization': this.authorizationHeader(),
      'Accept': 'application/json',
      ...(options.headers as Record<string, string> || {}),
    };

    if (options.body !== undefined) {
      headers['Content-Type'] = headers['Content-Type'] ?? 'application/json';
    } else if (!headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }

    if (this.authMode === 'basic' && MUTATING_METHODS.has(method)) {
      headers['X-Atlassian-Token'] = 'no-check';
    }

    const cookie = this.cookieHeader();
    if (cookie) {
      headers['Cookie'] = cookie;
    }

    const fetchOptions: RequestInit = {
      ...options,
      method,
      headers,
      redirect: 'manual',
    };

    if (this.proxyAgent) {
      fetchOptions.dispatcher = this.proxyAgent;
    }

    let response: Awaited<ReturnType<typeof undiciFetch>>;
    try {
      response = await undiciFetch(url, fetchOptions);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Bamboo request failed';
      throw new Error(this.redact(message));
    }

    this.storeCookies(response);

    if (response.status === 301 || response.status === 302 || response.status === 303 || response.status === 307 || response.status === 308) {
      const location = response.headers?.get?.('location') ?? '';
      if (this.isLoginRedirect(location) || redirectsLeft <= 0) {
        throw new BambooApiError(
          response.status,
          'Bamboo redirected to a login page. HTTP basic auth was not accepted. Check the configured username and password. Personal access tokens require Bamboo 6.10 or newer.'
        );
      }
      const nextPath = this.locationToPath(location);
      if (!nextPath) {
        throw new BambooApiError(response.status, 'Bamboo redirected to another host. The client did not follow the redirect.');
      }
      const nextOptions: RequestInit = response.status === 303
        ? { method: 'GET' }
        : { method, body: options.body, headers: options.headers };
      return this.send(nextPath, nextOptions, redirectsLeft - 1);
    }

    const text = await response.text();
    if (!response.ok) {
      throw this.httpError(response.status, text);
    }
    return text;
  }

  private async request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
    const text = await this.send(`/rest/api/latest${endpoint}`, options);
    if (!text) {
      return {} as T;
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      const pathOnly = endpoint.split('?')[0] ?? endpoint;
      throw new Error(`Bamboo API returned a non-JSON response from ${pathOnly}. The server may have returned a login page.`);
    }
  }

  private async requestText(path: string): Promise<string> {
    return this.send(path, {
      headers: {
        'Accept': 'text/plain, */*',
      },
    });
  }

  // Server endpoints
  async getServerInfo(): Promise<unknown> {
    return this.request('/info');
  }

  async healthCheck(): Promise<unknown> {
    return this.request('/server');
  }

  // Project endpoints
  async listProjects(params?: {
    expand?: string;
    startIndex?: number;
    maxResults?: number;
  }): Promise<unknown> {
    const query = buildQueryString({
      'expand': params?.expand,
      'start-index': params?.startIndex,
      'max-result': params?.maxResults,
    });
    return this.request(appendQuery('/project', query));
  }

  async getProject(projectKey: string, expand?: string): Promise<unknown> {
    const query = buildQueryString({ expand });
    return this.request(appendQuery(`/project/${projectKey}`, query));
  }

  // Plan endpoints
  async listPlans(params?: {
    expand?: string;
    startIndex?: number;
    maxResults?: number;
  }): Promise<unknown> {
    const query = buildQueryString({
      'expand': params?.expand,
      'start-index': params?.startIndex,
      'max-result': params?.maxResults,
    });
    return this.request(appendQuery('/plan', query));
  }

  async getPlan(planKey: string, expand?: string): Promise<unknown> {
    const query = buildQueryString({ expand });
    return this.request(appendQuery(`/plan/${planKey}`, query));
  }

  async searchPlans(name: string, params?: {
    fuzzy?: boolean;
    startIndex?: number;
    maxResults?: number;
  }): Promise<unknown> {
    const query = buildQueryString({
      'searchTerm': name,
      'fuzzy': params?.fuzzy,
      'start-index': params?.startIndex,
      'max-result': params?.maxResults,
    });
    return this.request(`/search/plans?${query}`);
  }

  async enablePlan(planKey: string): Promise<unknown> {
    return this.request(`/plan/${planKey}/enable`, { method: 'POST' });
  }

  async disablePlan(planKey: string): Promise<unknown> {
    return this.request(`/plan/${planKey}/enable`, { method: 'DELETE' });
  }

  async clonePlan(sourceKey: string, destKey: string): Promise<unknown> {
    return this.request(`/clone/${sourceKey}:${destKey}`, { method: 'PUT' });
  }

  // Branch endpoints
  async listPlanBranches(planKey: string, params?: {
    enabledOnly?: boolean;
    startIndex?: number;
    maxResults?: number;
  }): Promise<unknown> {
    const query = buildQueryString({
      'enabledOnly': params?.enabledOnly,
      'start-index': params?.startIndex,
      'max-result': params?.maxResults,
    });
    try {
      return await this.request(appendQuery(`/plan/${planKey}/branch`, query));
    } catch (error) {
      if (!(error instanceof BambooApiError) || error.status !== 404) {
        throw error;
      }
    }

    const searchQuery = buildQueryString({
      masterPlanKey: planKey,
      includeMasterBranch: false,
    });
    try {
      const searchResults = await this.request(`/search/branches?${searchQuery}`);
      const enabledNote = params?.enabledOnly
        ? ' The enabledOnly filter was not applied to this fallback.'
        : '';
      return {
        source: 'search/branches',
        message: `GET /plan/${planKey}/branch returned 404. Results are from GET /search/branches, which Bamboo 6.6.x documents.${enabledNote}`,
        searchResults,
      };
    } catch (error) {
      if (error instanceof BambooApiError && error.status === 404) {
        throw new BambooApiError(
          404,
          `Bamboo API error (404): plan branches are not available for ${planKey}. Tried /plan/${planKey}/branch and /search/branches.`
        );
      }
      throw error;
    }
  }

  async getPlanBranch(planKey: string, branchName: string): Promise<unknown> {
    try {
      return await this.request(`/plan/${planKey}/branch/${encodeURIComponent(branchName)}`);
    } catch (error) {
      if (!(error instanceof BambooApiError) || error.status !== 404) {
        throw error;
      }
    }

    const searchQuery = buildQueryString({
      masterPlanKey: planKey,
      searchTerm: branchName,
      fuzzy: false,
      includeMasterBranch: false,
    });
    try {
      const searchResults = await this.request(`/search/branches?${searchQuery}`);
      return {
        source: 'search/branches',
        message: `GET /plan/${planKey}/branch/${branchName} returned 404. Results are from GET /search/branches, which Bamboo 6.6.x documents.`,
        searchResults,
      };
    } catch (error) {
      if (error instanceof BambooApiError && error.status === 404) {
        throw new BambooApiError(
          404,
          `Bamboo API error (404): plan branch ${branchName} is not available for ${planKey} on this Bamboo server.`
        );
      }
      throw error;
    }
  }

  // Build endpoints
  async triggerBuild(planKey: string, params?: {
    stage?: string;
    executeAllStages?: boolean;
    customRevision?: string;
    variables?: Record<string, string>;
  }): Promise<unknown> {
    const queryParams: Record<string, string | boolean | undefined> = {
      'stage': params?.stage,
      'executeAllStages': params?.executeAllStages,
      'customRevision': params?.customRevision,
    };

    // Add bamboo variables with prefixed keys
    if (params?.variables) {
      for (const [key, value] of Object.entries(params.variables)) {
        queryParams[`bamboo.variable.${key}`] = value;
      }
    }

    const query = buildQueryString(queryParams);
    return this.request(appendQuery(`/queue/${planKey}`, query), { method: 'POST' });
  }

  async stopBuild(planKey: string): Promise<unknown> {
    // To stop a build, we need to DELETE the job keys (not the plan key)
    // First, check if the plan is currently building
    const plan = await this.request<{
      isBuilding: boolean;
    }>(`/plan/${planKey}`);

    if (!plan.isBuilding) {
      return {
        message: `Plan ${planKey} is not currently building`,
        success: false
      };
    }

    // Get the list of results including in-progress builds
    const results = await this.request<{
      results?: {
        result?: Array<{
          key: string;
          lifeCycleState: string;
        }>;
      };
    }>(`/result/${planKey}?includeAllStates=true&max-result=5`);

    // Find the in-progress build
    const runningBuild = results.results?.result?.find(r => r.lifeCycleState === 'InProgress');

    if (!runningBuild) {
      return {
        message: `No running build found for plan ${planKey}`,
        success: false
      };
    }

    // Get the running build with job details
    const buildResult = await this.request<{
      lifeCycleState: string;
      stages?: {
        stage?: Array<{
          results?: {
            result?: Array<{
              key: string;
              lifeCycleState: string;
            }>;
          };
        }>;
      };
    }>(`/result/${runningBuild.key}?expand=stages.stage.results.result`);

    // Find all jobs and stop them
    const stoppedJobs: string[] = [];
    const failedJobs: string[] = [];

    if (buildResult.stages?.stage) {
      for (const stage of buildResult.stages.stage) {
        if (stage.results?.result) {
          for (const job of stage.results.result) {
            if (job.lifeCycleState === 'InProgress' || job.lifeCycleState === 'Pending' || job.lifeCycleState === 'Queued') {
              try {
                await this.request(`/queue/${job.key}`, { method: 'DELETE' });
                stoppedJobs.push(job.key);
              } catch {
                failedJobs.push(job.key);
              }
            }
          }
        }
      }
    }

    return {
      message: stoppedJobs.length > 0
        ? `Stopped ${stoppedJobs.length} job(s) for build ${runningBuild.key}`
        : `No running jobs found to stop for build ${runningBuild.key}`,
      buildKey: runningBuild.key,
      stoppedJobs,
      failedJobs,
      success: stoppedJobs.length > 0
    };
  }

  async getBuildResult(buildKey: string, expand?: string): Promise<unknown> {
    const query = buildQueryString({ expand });
    return this.request(appendQuery(`/result/${buildKey}`, query));
  }

  async getLatestBuildResult(planKey: string, expand?: string): Promise<unknown> {
    const query = buildQueryString({ expand });
    return this.request(appendQuery(`/result/${planKey}/latest`, query));
  }

  async listBuildResults(params?: {
    projectKey?: string;
    planKey?: string;
    buildState?: string;
    startIndex?: number;
    maxResults?: number;
    expand?: string;
    includeAllStates?: boolean;
  }): Promise<unknown> {
    const query = buildQueryString({
      'buildstate': params?.buildState,
      'start-index': params?.startIndex,
      'max-result': params?.maxResults,
      'expand': params?.expand,
      'includeAllStates': params?.includeAllStates,
    });

    let endpoint = '/result';
    if (params?.projectKey && params?.planKey) {
      endpoint = `/result/${params.projectKey}-${params.planKey}`;
    } else if (params?.projectKey) {
      endpoint = `/result/${params.projectKey}`;
    }

    return this.request(appendQuery(endpoint, query));
  }

  async getBuildLogs(buildKey: string, jobKey?: string): Promise<unknown> {
    // 6.6.x job results expose log text via expand=logEntries and a download URL.
    // logFiles is not part of the 6.6 result schema, so always include the download URL.

    if (jobKey) {
      const jobResultKey = `${buildKey.replace(/-\d+$/, '')}-${jobKey}-${buildKey.split('-').pop()}`;
      const result = await this.request<{ logFiles?: string[] }>(`/result/${jobResultKey}?expand=logFiles`);
      const logFiles = result.logFiles || [];
      return {
        buildKey: jobResultKey,
        logFiles,
        downloadUrl: this.buildLogDownloadUrl(jobResultKey),
        message: logFiles.length > 0
          ? 'Log file URLs are listed below. On Bamboo 6.6.x, prefer bamboo_get_build_result_logs, which reads logEntries and the build_logs download.'
          : 'No logFiles field on this result. On Bamboo 6.6.x, call bamboo_get_build_result_logs. It reads logEntries and, if needed, the build_logs download URL.',
      };
    }

    const result = await this.request<{
      stages?: {
        stage?: Array<{
          results?: {
            result?: Array<{
              key: string;
              logFiles?: string[];
            }>;
          };
        }>;
      };
    }>(`/result/${buildKey}?expand=stages.stage.results.result`);

    const allLogs: Array<{ jobKey: string; logFiles: string[]; downloadUrl: string }> = [];

    for (const stage of asArray(result.stages?.stage)) {
      for (const job of asArray(stage.results?.result)) {
        allLogs.push({
          jobKey: job.key,
          logFiles: job.logFiles ?? [],
          downloadUrl: this.buildLogDownloadUrl(job.key),
        });
      }
    }

    return {
      buildKey,
      jobs: allLogs,
      message: allLogs.length > 0
        ? 'Each job has a build_logs download URL. On Bamboo 6.6.x, bamboo_get_build_result_logs reads the log text (logEntries, then that download) and can tail or limit it.'
        : 'No jobs found for this build result.',
    };
  }

  private buildLogDownloadUrl(jobResultKey: string): string {
    return `${this.baseUrl}/download/${encodeURIComponent(jobResultKey)}/build_logs/${encodeURIComponent(jobResultKey)}.log`;
  }

  private async downloadJobLog(
    job: JobResultNode,
    stageName: string | undefined,
    maxLogLines: number,
    tail: boolean
  ): Promise<ConciseJobLog> {
    try {
      const text = await this.requestText(
        `/download/${encodeURIComponent(job.key)}/build_logs/${encodeURIComponent(job.key)}.log`
      );
      const trimmed = text.trim();
      if (/^<!doctype html/i.test(trimmed) || /^<html/i.test(trimmed)) {
        return {
          jobKey: job.key,
          stageName,
          buildState: job.buildState,
          source: 'none',
          totalLines: 0,
          returnedLines: 0,
          truncated: false,
          lines: [],
          message: 'Build log download returned an HTML page instead of log text. The account may have been sent to a login form.',
        };
      }
      const sliced = slicePlainLines(text, maxLogLines, tail);
      return {
        jobKey: job.key,
        stageName,
        buildState: job.buildState,
        source: 'download',
        totalLines: sliced.totalLines,
        returnedLines: sliced.lines.length,
        truncated: sliced.truncated,
        lines: sliced.lines,
      };
    } catch (error) {
      if (error instanceof BambooApiError && (error.status === 404 || error.status === 403)) {
        return {
          jobKey: job.key,
          stageName,
          buildState: job.buildState,
          source: 'none',
          totalLines: 0,
          returnedLines: 0,
          truncated: false,
          lines: [],
          message: error.status === 403
            ? 'Build log download was forbidden for this account.'
            : 'No logEntries and no build_logs download were available for this job on Bamboo 6.6.x.',
        };
      }
      throw error;
    }
  }

  private async readJobLog(
    job: JobResultNode,
    stageName: string | undefined,
    maxLogLines: number,
    tail: boolean
  ): Promise<ConciseJobLog> {
    const fromApi = await this.readLogEntries(job.key, maxLogLines, tail);
    if (fromApi && fromApi.totalLines > 0) {
      return this.jobLogFromPage(job.key, job.buildState, stageName, fromApi);
    }
    return this.downloadJobLog(job, stageName, maxLogLines, tail);
  }

  private async readLogEntries(
    resultKey: string,
    maxLogLines: number,
    tail: boolean
  ): Promise<{ lines: ConciseLogLine[]; totalLines: number; truncated: boolean } | null> {
    const probeLimit = tail ? 1 : maxLogLines;
    const first = await this.request<ResultNode>(
      `/result/${resultKey}?expand=logEntries&max-result=${probeLimit}`
    );
    return this.completeLogPage(resultKey, first, maxLogLines, tail);
  }

  private async completeLogPage(
    resultKey: string,
    first: ResultNode,
    maxLogLines: number,
    tail: boolean
  ): Promise<{ lines: ConciseLogLine[]; totalLines: number; truncated: boolean } | null> {
    if (!first.logEntries) {
      return null;
    }
    const size = first.logEntries.size ?? asArray(first.logEntries.logEntry).length;
    if (size === 0) {
      return { lines: [], totalLines: 0, truncated: false };
    }

    let page = first;
    if (tail) {
      if (size > maxLogLines) {
        const start = size - maxLogLines;
        page = await this.request<ResultNode>(
          `/result/${resultKey}?expand=logEntries&start-index=${start}&max-result=${maxLogLines}`
        );
      } else if (asArray(first.logEntries.logEntry).length < size) {
        page = await this.request<ResultNode>(
          `/result/${resultKey}?expand=logEntries&max-result=${size}`
        );
      }
    }

    const lines = logLinesFromEntries(asArray(page.logEntries?.logEntry));
    return {
      lines,
      totalLines: size,
      truncated: size > lines.length,
    };
  }

  private jobLogFromPage(
    jobKey: string,
    buildState: string | undefined,
    stageName: string | undefined,
    page: { lines: ConciseLogLine[]; totalLines: number; truncated: boolean }
  ): ConciseJobLog {
    return {
      jobKey,
      stageName,
      buildState,
      source: 'logEntries',
      totalLines: page.totalLines,
      returnedLines: page.lines.length,
      truncated: page.truncated,
      lines: page.lines,
    };
  }

  async getBuildResultWithLogs(buildKey: string, params?: {
    maxLogLines?: number;
    tail?: boolean;
    jobKey?: string;
  }): Promise<ConciseBuildLogs> {
    const maxLogLines = params?.maxLogLines && params.maxLogLines > 0 ? params.maxLogLines : 1000;
    const tail = params?.tail === true;

    // Ask for enough of the expanded collection to list every job. A max-result of 1
    // would also page stages, so tail paging is done per job afterwards.
    const result = await this.request<ResultNode>(
      `/result/${buildKey}?expand=stages.stage.results.result,logEntries&max-result=${maxLogLines}`
    );

    const stages = asArray(result.stages?.stage);
    const jobs: Array<{ job: JobResultNode; stageName?: string }> = [];
    for (const stage of stages) {
      for (const job of asArray(stage.results?.result)) {
        const buildNumber = buildKey.split('-').pop();
        const matchesShortKey = Boolean(params?.jobKey) && job.key.endsWith(`-${params?.jobKey}-${buildNumber}`);
        if (params?.jobKey && !matchesShortKey && job.key !== params.jobKey) {
          continue;
        }
        jobs.push({ job, stageName: stage.name });
      }
    }

    if (stages.length > 0 && jobs.length === 0) {
      return {
        buildKey: result.key ?? buildKey,
        maxLogLines,
        tail,
        jobs: [],
        message: `No job matching ${params?.jobKey ?? ''} was found on build ${buildKey}.`,
      };
    }

    if (jobs.length === 0) {
      const page = await this.completeLogPage(buildKey, result, maxLogLines, tail);
      if (page && page.totalLines > 0) {
        return {
          buildKey: result.key ?? buildKey,
          maxLogLines,
          tail,
          jobs: [this.jobLogFromPage(result.key ?? buildKey, result.buildState, undefined, page)],
        };
      }
      const downloaded = await this.downloadJobLog(
        { key: result.key ?? buildKey, buildState: result.buildState },
        undefined,
        maxLogLines,
        tail
      );
      return {
        buildKey: result.key ?? buildKey,
        maxLogLines,
        tail,
        jobs: [downloaded],
      };
    }

    const jobLogs: ConciseJobLog[] = [];
    for (const entry of jobs) {
      jobLogs.push(await this.readJobLog(entry.job, entry.stageName, maxLogLines, tail));
    }

    return {
      buildKey: result.key ?? buildKey,
      maxLogLines,
      tail,
      jobs: jobLogs,
    };
  }

  async getBuildIssues(buildKey: string): Promise<ConciseBuildIssues> {
    const result = await this.request<ResultNode>(
      `/result/${buildKey}?expand=jiraIssues,changes`
    );
    return summarizeBuildIssues(result, buildKey);
  }

  // Queue endpoints
  async getBuildQueue(expand?: string): Promise<unknown> {
    const query = expand ? `?expand=${expand}` : '?expand=queuedBuilds';
    return this.request(`/queue${query}`);
  }

  async getDeploymentQueue(): Promise<unknown> {
    // Bamboo 6.6.2 and 6.7.3 document GET /queue/deployment?expand=queuedDeployments.
    // /deploy/queue is not in those REST indexes. Try the documented path first,
    // then the legacy path, and return a clear payload if neither exists.
    const candidates = [
      '/queue/deployment?expand=queuedDeployments',
      '/deploy/queue?expand=queuedDeployments',
    ];

    for (const endpoint of candidates) {
      try {
        return await this.request(endpoint);
      } catch (error) {
        if (error instanceof BambooApiError && (error.status === 404 || error.status === 405)) {
          continue;
        }
        throw error;
      }
    }

    return {
      available: false,
      message: 'Deployment queue is not available on this Bamboo version. Bamboo 6.6.x documents GET /rest/api/latest/queue/deployment. Use bamboo_get_deployment_results for a specific environment.',
    };
  }

  // Deployment endpoints
  async listDeploymentProjects(): Promise<unknown> {
    return this.request('/deploy/project/all');
  }

  async getDeploymentProject(projectId: string | number): Promise<unknown> {
    return this.request(`/deploy/project/${projectId}`);
  }

  async createDeploymentProject(
    name: string,
    planKey: string,
    description?: string
  ): Promise<unknown> {
    return this.request('/deploy/project', {
      method: 'PUT',
      body: JSON.stringify({
        name,
        planKey: { key: planKey },
        ...(description && { description }),
      }),
    });
  }

  async triggerDeployment(
    versionId: string | number,
    environmentId: string | number
  ): Promise<unknown> {
    return this.request(
      `/queue/deployment?versionId=${versionId}&environmentId=${environmentId}`,
      { method: 'POST' }
    );
  }

  async getDeploymentResults(environmentId: string | number, params?: {
    startIndex?: number;
    maxResults?: number;
  }): Promise<unknown> {
    const query = buildQueryString({
      'start-index': params?.startIndex,
      'max-result': params?.maxResults,
    });
    return this.request(appendQuery(`/deploy/environment/${environmentId}/results`, query));
  }

  async getDeploymentResult(deploymentResultId: string | number, params?: {
    includeLogs?: boolean;
    maxLogLines?: number;
  }): Promise<unknown> {
    const query = params?.includeLogs
      ? buildQueryString({
          'includeLogs': true,
          'max-result': params?.maxLogLines || 1000,
        })
      : '';
    return this.request(appendQuery(`/deploy/result/${deploymentResultId}`, query));
  }
}

// Factory function to create client from environment variables
export function createBambooClientFromEnv(): BambooClient {
  const baseUrl = process.env.BAMBOO_URL?.trim();
  const username = process.env.BAMBOO_USERNAME?.trim() ?? '';
  const password = process.env.BAMBOO_PASSWORD ?? '';
  const token = process.env.BAMBOO_TOKEN?.trim() ?? '';
  const proxyUrl = process.env.BAMBOO_PROXY;

  if (!baseUrl) {
    throw new Error('BAMBOO_URL environment variable is required');
  }

  const hasUsername = username.length > 0;
  const hasPassword = password.length > 0;
  if (hasUsername !== hasPassword) {
    throw new Error('BAMBOO_USERNAME and BAMBOO_PASSWORD must both be set to use HTTP basic auth.');
  }

  if (!hasUsername && !hasPassword && token.length === 0) {
    throw new Error(
      'Bamboo authentication is not configured. Set BAMBOO_USERNAME and BAMBOO_PASSWORD for HTTP basic auth (Bamboo Server 6.6 through 6.9), or BAMBOO_TOKEN for a personal access token (Bamboo 6.10 or newer).'
    );
  }

  return new BambooClient({
    baseUrl,
    username: hasUsername ? username : undefined,
    password: hasPassword ? password : undefined,
    token: token.length > 0 ? token : undefined,
    proxyUrl,
  });
}
