import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { BambooClient } from '../bamboo-client.js';
import { formatError, jsonResponse } from './utils.js';

export function registerBuildTools(server: McpServer, client: BambooClient): void {
  server.tool(
    'bamboo_trigger_build',
    'Trigger a build for a Bamboo plan',
    {
      plan_key: z.string().describe('The plan key to build (e.g., "PROJ-PLAN")'),
      stage: z.string().optional().describe('Specific stage to execute'),
      execute_all_stages: z.boolean().optional().describe('Execute all stages (default: true)'),
      custom_revision: z.string().optional().describe('Custom VCS revision to build'),
      variables: z.record(z.string()).optional().describe('Bamboo variables to pass to the build (key-value pairs)'),
    },
    async ({ plan_key, stage, execute_all_stages, custom_revision, variables }) => {
      try {
        const result = await client.triggerBuild(plan_key, {
          stage,
          executeAllStages: execute_all_stages,
          customRevision: custom_revision,
          variables,
        });
        return jsonResponse(result);
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.tool(
    'bamboo_stop_build',
    'Stop a running build for a Bamboo plan',
    {
      plan_key: z.string().describe('The plan key to stop (e.g., "PROJ-PLAN")'),
    },
    async ({ plan_key }) => {
      try {
        const result = await client.stopBuild(plan_key);
        return jsonResponse(result);
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.tool(
    'bamboo_get_build_result',
    'Get the result of a specific build',
    {
      build_key: z.string().describe('The build result key (e.g., "PROJ-PLAN-123")'),
      expand: z.string().optional().describe('Fields to expand (e.g., "changes,artifacts,testResults")'),
    },
    async ({ build_key, expand }) => {
      try {
        const result = await client.getBuildResult(build_key, expand);
        return jsonResponse(result);
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.tool(
    'bamboo_get_latest_result',
    'Get the latest build result for a plan',
    {
      plan_key: z.string().describe('The plan key (e.g., "PROJ-PLAN")'),
      expand: z.string().optional().describe('Fields to expand (e.g., "changes,artifacts,testResults")'),
    },
    async ({ plan_key, expand }) => {
      try {
        const result = await client.getLatestBuildResult(plan_key, expand);
        return jsonResponse(result);
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.tool(
    'bamboo_list_build_results',
    'List build results with optional filters',
    {
      project_key: z.string().optional().describe('Filter by project key'),
      plan_key: z.string().optional().describe('Filter by plan key (requires project_key)'),
      build_state: z.string().optional().describe('Filter by build state (e.g., "Successful", "Failed")'),
      start_index: z.number().optional().describe('Starting index for pagination (default: 0)'),
      max_results: z.number().optional().describe('Maximum number of results to return (default: 25)'),
      expand: z.string().optional().describe('Fields to expand in the response'),
      include_all_states: z.boolean().optional().describe('Include all build states including in-progress'),
    },
    async ({ project_key, plan_key, build_state, start_index, max_results, expand, include_all_states }) => {
      try {
        const results = await client.listBuildResults({
          projectKey: project_key,
          planKey: plan_key,
          buildState: build_state,
          startIndex: start_index,
          maxResults: max_results,
          expand,
          includeAllStates: include_all_states,
        });
        return jsonResponse(results);
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.tool(
    'bamboo_get_build_logs',
    'List log file URLs and the Bamboo 6.6.x build_logs download URL for each job. To read log text, use bamboo_get_build_result_logs.',
    {
      build_key: z.string().describe('The build result key (e.g., "PROJ-PLAN-123")'),
      job_key: z.string().optional().describe('Specific job key to get logs for'),
    },
    async ({ build_key, job_key }) => {
      try {
        const logs = await client.getBuildLogs(build_key, job_key);
        return jsonResponse(logs);
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.tool(
    'bamboo_get_build_result_logs',
    'Read build log text job by job. On Bamboo 6.6.x this uses the result logEntries expand, then the /download/{job}/build_logs/{job}.log file. Use tail to keep the last lines of a large log.',
    {
      build_key: z.string().describe('Plan result key (e.g. "PROJ-PLAN-123") or job result key (e.g. "PROJ-PLAN-JOB1-123")'),
      job_key: z.string().optional().describe('Short job key (e.g. "JOB1") when build_key is a plan result and only one job is needed'),
      max_log_lines: z.number().optional().describe('Maximum lines to return per job (default: 1000)'),
      tail: z.boolean().optional().describe('When true, return the last max_log_lines instead of the first'),
    },
    async ({ build_key, job_key, max_log_lines, tail }) => {
      try {
        const result = await client.getBuildResultWithLogs(build_key, {
          maxLogLines: max_log_lines,
          tail,
          jobKey: job_key,
        });
        return jsonResponse(result);
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.tool(
    'bamboo_get_build_issues',
    'List Jira issues and commits for a build result. Uses the jiraIssues and changes expands from Bamboo 6.6.x. Resolved issues are those whose Jira status is Resolved, Closed, Done, or Fixed. Other linked issues are returned as related.',
    {
      build_key: z.string().describe('The build result key (e.g. "PROJ-PLAN-123")'),
    },
    async ({ build_key }) => {
      try {
        const result = await client.getBuildIssues(build_key);
        return jsonResponse(result);
      } catch (error) {
        return formatError(error);
      }
    }
  );
}
