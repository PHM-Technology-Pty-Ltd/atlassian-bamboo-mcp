# Atlassian Bamboo MCP Server

[![CI](https://github.com/norus/atlassian-bamboo-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/norus/atlassian-bamboo-mcp/actions/workflows/ci.yml)
[![NPM Version](https://img.shields.io/npm/v/bamboo-mcp-server?color=red)](https://www.npmjs.com/package/bamboo-mcp-server)
[![MIT licensed](https://img.shields.io/badge/license-MIT-blue)](./LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.0-blue)](https://www.typescriptlang.org/)
[![MCP](https://img.shields.io/badge/MCP-1.0-green)](https://modelcontextprotocol.io/)

A Model Context Protocol (MCP) server that brings Atlassian Bamboo CI/CD operations directly into AI assistants like Claude Code and Cursor.

## ❌ Without Bamboo MCP

Working with Bamboo CI/CD requires constant context switching:

- ❌ Switching to browser to check build status
- ❌ Manually navigating through Bamboo UI to find logs
- ❌ Copy-pasting build keys and deployment IDs
- ❌ No AI assistance for CI/CD troubleshooting

## ✅ With Bamboo MCP

Bamboo MCP brings your CI/CD operations directly into your AI workflow:

```txt
What's the status of the latest build for project MY-PROJECT?
```

```txt
Show me the deployment logs for deployment result 2661941325
```

```txt
Trigger a build for plan PROJ-PLAN with variable ENV=staging
```

No tab-switching, no manual navigation — just ask and get instant CI/CD insights.

## Features

- **28 tools** covering all major Bamboo operations
- **Bamboo Server 6.6.x** via HTTP basic auth, including build logs and linked Jira issues
- **Build logs** with actual content (not just URLs)
- **Deployment logs** with full output
- **Proxy support** for corporate environments
- **TypeScript** with full type safety

## Installation

### Prerequisites

- Node.js 22.23.4+, 24.22.1+, or 26.12.1+ (see security note below)
- Bamboo Server 6.10 or newer: a personal access token ([how to create](#creating-a-bamboo-token))
- Bamboo Server 6.6 through 6.9, including 6.6.3: a username and password. Personal access tokens do not exist before 6.10. Use a dedicated low-privilege account that can read the projects you want an agent to see, and avoid admin rights.

> **Security note:** Node.js versions before 22.23.4, 24.22.1 and 26.12.1 are affected by
> [CVE-2026-111497](https://nodejs.org/en/blog/vulnerability/october-2026-security-releases) ("Node2Shell"),
> an out-of-bounds write in the Brotli decoder bundled with Node.js. This server decompresses
> Brotli-encoded responses from the Bamboo server, so run it on a patched Node.js release.
> Node.js 18 and 20 are end-of-life and will not receive the fix. If you use the Docker image,
> rebuild it with `docker build --pull` to pick up the patched base image.

### From Source

```bash
git clone https://github.com/norus/atlassian-bamboo-mcp.git
cd atlassian-bamboo-mcp
npm install
npm run build
```

### From npm

```bash
npm install -g bamboo-mcp-server
```

## Configuration

The server reads these environment variables. Set them in the MCP client's config (`mcp.json` for Cursor). Do not put real passwords in the repository.

| Variable | Required | Description |
|----------|----------|-------------|
| `BAMBOO_URL` | Yes | Base URL of your Bamboo server, with no trailing path |
| `BAMBOO_USERNAME` | Basic auth | Username. Together with `BAMBOO_PASSWORD`, this selects HTTP basic auth |
| `BAMBOO_PASSWORD` | Basic auth | Password. Never logged. Use a low-privilege, read-mostly service account |
| `BAMBOO_TOKEN` | Token auth | Personal access token (Bamboo 6.10+). Ignored when username and password are both set |
| `BAMBOO_PROXY` | No | Proxy URL (e.g., `http://proxy:8080`) |

If username and password are both set, the server uses HTTP basic auth (the right choice for Bamboo Server 6.6.3). If only the token is set, it uses `Authorization: Bearer`. If neither pair is set, startup fails with a message that names the variables and does not include secret values.

On basic auth the client adds `os_authType=basic`, sends `X-Atlassian-Token: no-check` on POST, PUT, and DELETE, and keeps session cookies in memory for that process. Cookies and credentials are not written to logs or error text.

### Bamboo Server 6.6.x (basic auth)

Cursor `~/.cursor/mcp.json`. Placeholders only. Point `args` at this checkout's `dist/index.js` after `npm run build`, or at a local install. Prefer a service account that can view plans and results and cannot administer Bamboo.

```json
{
  "mcpServers": {
    "bamboo": {
      "command": "node",
      "args": ["/absolute/path/to/atlassian-bamboo-mcp/dist/index.js"],
      "env": {
        "BAMBOO_URL": "https://bamboo.example.com",
        "BAMBOO_USERNAME": "bamboo-reader",
        "BAMBOO_PASSWORD": "set-a-password-here"
      }
    }
  }
}
```

### Creating a Bamboo Token

1. Log into Bamboo
2. Go to **Profile** → **Personal access tokens**
3. Click **Create token**
4. Give it a name and appropriate permissions
5. Copy the token (you won't see it again)

## Setup

<details>
<summary><b>Claude Code</b></summary>

Run this command:

```bash
claude mcp add bamboo -- npx -y bamboo-mcp-server@latest
```

Or add to `~/.claude/settings.json`:

```json
{
  "mcpServers": {
    "bamboo": {
      "command": "npx",
      "args": ["-y", "bamboo-mcp-server@latest"],
      "env": {
        "BAMBOO_URL": "https://bamboo.example.com",
        "BAMBOO_TOKEN": "your-token"
      }
    }
  }
}
```

</details>

<details>
<summary><b>Claude Desktop</b></summary>

Add to your config file:
- **macOS**: `~/Library/Application Support/Claude/claude_desktop_config.json`
- **Windows**: `%APPDATA%\Claude\claude_desktop_config.json`

```json
{
  "mcpServers": {
    "bamboo": {
      "command": "npx",
      "args": ["-y", "bamboo-mcp-server@latest"],
      "env": {
        "BAMBOO_URL": "https://bamboo.example.com",
        "BAMBOO_TOKEN": "your-token",
        "BAMBOO_PROXY": "http://proxy:8080"
      }
    }
  }
}
```

</details>

<details>
<summary><b>Cursor</b></summary>

Add to `~/.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "bamboo": {
      "command": "npx",
      "args": ["-y", "bamboo-mcp-server@latest"],
      "env": {
        "BAMBOO_URL": "https://bamboo.example.com",
        "BAMBOO_TOKEN": "your-token"
      }
    }
  }
}
```

</details>

<details>
<summary><b>npx</b></summary>

```bash
BAMBOO_URL="https://bamboo.example.com" \
BAMBOO_TOKEN="your-token" \
npx bamboo-mcp-server
```

</details>

<details>
<summary><b>Docker</b></summary>

#### Build the image

```bash
docker build -t bamboo-mcp-server .
```

#### Run with Docker

```bash
docker run -i --rm \
  -e BAMBOO_URL="https://bamboo.example.com" \
  -e BAMBOO_TOKEN="your-token" \
  -e BAMBOO_PROXY="http://host.docker.internal:8080" \
  bamboo-mcp-server
```

#### Proxy configuration

When using a proxy from Docker:
- **macOS/Windows**: Use `host.docker.internal` to reach the host (e.g., `http://host.docker.internal:8080`)
- **Linux**: Use `--network host` flag or the host's actual IP address

#### Use with Claude Desktop

```json
{
  "mcpServers": {
    "bamboo": {
      "command": "docker",
      "args": [
        "run", "-i", "--rm",
        "-e", "BAMBOO_URL=https://bamboo.example.com",
        "-e", "BAMBOO_TOKEN=your-token",
        "-e", "BAMBOO_PROXY=http://host.docker.internal:8080",
        "bamboo-mcp-server"
      ]
    }
  }
}
```

#### Docker Compose

```yaml
services:
  bamboo-mcp:
    build: .
    environment:
      - BAMBOO_URL=https://bamboo.example.com
      - BAMBOO_TOKEN=${BAMBOO_TOKEN}
      - BAMBOO_PROXY=http://host.docker.internal:8080
    stdin_open: true
```

</details>

## Available Tools

### Server (2)

| Tool | Description |
|------|-------------|
| `bamboo_server_info` | Get Bamboo server version and state |
| `bamboo_health_check` | Check server health status |

### Projects (2)

| Tool | Description |
|------|-------------|
| `bamboo_list_projects` | List all projects |
| `bamboo_get_project` | Get project details by key |

### Plans (6)

| Tool | Description |
|------|-------------|
| `bamboo_list_plans` | List all build plans |
| `bamboo_get_plan` | Get plan details by key |
| `bamboo_search_plans` | Search plans by name |
| `bamboo_enable_plan` | Enable a build plan |
| `bamboo_disable_plan` | Disable a build plan |
| `bamboo_clone_plan` | Clone a build plan to a new plan |

### Branches (2)

| Tool | Description |
|------|-------------|
| `bamboo_list_plan_branches` | List branches for a plan |
| `bamboo_get_plan_branch` | Get branch details |

### Builds (8)

| Tool | Description |
|------|-------------|
| `bamboo_trigger_build` | Trigger a build (supports variables) |
| `bamboo_stop_build` | Stop a running build |
| `bamboo_get_build_result` | Get specific build result |
| `bamboo_get_latest_result` | Get latest build result |
| `bamboo_list_build_results` | List build results with filters |
| `bamboo_get_build_logs` | List per-job log URLs, including the 6.6.x `build_logs` download URL |
| `bamboo_get_build_result_logs` | Read log text job by job, with `max_log_lines` and `tail` |
| `bamboo_get_build_issues` | Jira issues linked to a result, split into resolved and related, plus commits |

## Bamboo Server 6.6.3 compatibility

Checked against the published Bamboo REST indexes for 6.6.2 (build line of 6.6.3 / 60607) and 6.7.3. This VM cannot reach an on-prem 6.6.3 server, so the table is from those docs plus the client behaviour, not a live call.

| Tool | On 6.6.3 |
|------|----------|
| `bamboo_server_info` | Works. `GET /rest/api/latest/info` |
| `bamboo_health_check` | Works. `GET /rest/api/latest/server`. May require admin |
| `bamboo_list_projects`, `bamboo_get_project` | Works. `GET /project` |
| `bamboo_list_plans`, `bamboo_get_plan`, `bamboo_search_plans` | Works. `/plan` is the long-standing plan resource. The 6.6.2 HTML index we fetched omitted the `/plan` section (it still documents `/search/plans` and `/clone`). 6.7.3 lists `/plan` |
| `bamboo_enable_plan`, `bamboo_disable_plan` | Works on the 6.7.3 index (`POST`/`DELETE /plan/{key}/enable`). Same path this server already called. A 404 comes back as a tool error |
| `bamboo_clone_plan` | Works. `PUT /clone/{from}:{to}` is in the 6.6.2 index |
| `bamboo_list_plan_branches`, `bamboo_get_plan_branch` | `GET /plan/{key}/branch` is in the 6.7.3 index and was not in the incomplete 6.6.2 `/plan` section. On 404 the tool falls back to `GET /search/branches?masterPlanKey=`, which 6.6.2 does document |
| `bamboo_trigger_build`, `bamboo_stop_build` | Works. `POST /queue/{planKey}`, `DELETE /queue/{jobResultKey}` |
| `bamboo_get_build_result`, `bamboo_get_latest_result`, `bamboo_list_build_results` | Works. Expands include `changes`, `jiraIssues`, `stages`, and `logEntries` (job results only) |
| `bamboo_get_build_logs` | Works as a pointer. 6.6.x does not document a `logFiles` field. Each job includes `/download/{resultKey}/build_logs/{resultKey}.log` |
| `bamboo_get_build_result_logs` | Works. Reads `expand=logEntries` (job results; `max-result` / `start-index` for limit and tail). If that collection is empty, downloads the `build_logs` file and applies the same limit or tail |
| `bamboo_get_build_issues` | Works. `expand=jiraIssues,changes`. Resolved vs related is the Jira status (Resolved, Closed, Done, Fixed vs anything else). 6.6.x has no separate "fixed in this build" list |
| `bamboo_get_build_queue` | Works. `GET /queue` |
| `bamboo_get_deployment_queue` | Works via `GET /queue/deployment?expand=queuedDeployments` (6.6.2 and 6.7.3). `/deploy/queue` is not in those indexes. If both paths 404, the tool returns `available: false` instead of throwing |
| Deployment project, result, and trigger tools | Works. `/deploy/project`, `/deploy/environment/{id}/results`, `/deploy/result/{id}?includeLogs`, and `POST /queue/deployment` are in the 6.6.2 index |

Useful calls for day-to-day reading:

- Projects, plans, branches: `bamboo_list_projects`, `bamboo_list_plans`, `bamboo_list_plan_branches`
- Recent status: `bamboo_list_build_results` with `plan_key` and `max_results`, or `bamboo_get_latest_result`
- Logs: `bamboo_get_build_result_logs` with `tail: true` and a small `max_log_lines` on a plan result key. It walks each job
- Issues and commits: `bamboo_get_build_issues`

### Queue (2)

| Tool | Description |
|------|-------------|
| `bamboo_get_build_queue` | Get current build queue |
| `bamboo_get_deployment_queue` | Get deployment queue status |

### Deployments (6)

| Tool | Description |
|------|-------------|
| `bamboo_list_deployment_projects` | List deployment projects |
| `bamboo_get_deployment_project` | Get deployment project details |
| `bamboo_create_deployment_project` | Create a deployment project linked to a build plan |
| `bamboo_get_deployment_results` | Get deployment results for environment |
| `bamboo_get_deployment_result` | Get deployment result with logs |
| `bamboo_trigger_deployment` | Trigger a deployment |

## Example Prompts

```txt
Show me all failed builds in the last 24 hours
```

```txt
What's blocking the deployment queue?
```

```txt
Get the logs for build PROJ-PLAN-123 and tell me why it failed
```

```txt
Trigger a build for MY-PROJECT with variable DEPLOY_ENV=staging
```

```txt
List all branches for plan MY-PLAN and their build status
```

## Development

```bash
# Install dependencies
npm install

# Build
npm run build

# Run tests
npm test

# Run tests with coverage
npm run test:coverage

# Run locally
BAMBOO_URL="https://bamboo.example.com" \
BAMBOO_USERNAME="bamboo-reader" \
BAMBOO_PASSWORD="set-a-password-here" \
node dist/index.js
```

## Troubleshooting

<details>
<summary><b>Connection refused / timeout</b></summary>

- Verify `BAMBOO_URL` is correct and accessible
- If behind a proxy, set `BAMBOO_PROXY`
- Check if your token has expired

</details>

<details>
<summary><b>401 Unauthorized</b></summary>

- On Bamboo 6.6.x, set `BAMBOO_USERNAME` and `BAMBOO_PASSWORD`. A personal access token cannot authenticate there
- On Bamboo 6.10+, verify `BAMBOO_TOKEN`, or use basic auth if you prefer
- The account needs permission to view the plan. Admin is not required for read tools

</details>

<details>
<summary><b>Tool not found in Claude</b></summary>

- Restart Claude Code/Desktop after config changes
- Verify the path to `dist/index.js` is absolute
- Check Claude's MCP logs for errors

</details>

## Security

- **No hardcoded secrets** — all credentials via environment variables
- **Input validation** — Zod schemas on all tool inputs
- **Proxy support** — works in corporate environments
- **Read-heavy** — most operations are read-only

For security issues, please report via GitHub Security tab.

## License

MIT

## Contributing

Contributions welcome! Please read our contributing guidelines before submitting PRs.
