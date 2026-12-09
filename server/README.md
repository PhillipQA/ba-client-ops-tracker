# Server structure

The Express backend is grouped by responsibility. Each group of routes lives in its own module and is registered from `index.ts`.

- `index.ts` — creates the app, adds middleware and registers every route group, in order. Nothing else.
- `core/` — what most routes share:
  - `env.ts` loads `.env.local` and `.env` before any other module reads `process.env`;
  - `config.ts` (port, production mode, project root, time zone), `database.ts` (the PostgreSQL client, `db`), `constants.ts`, `services.ts` (integration settings and AI agents);
  - `auth.ts` — sessions, passwords, `requireAuth`, `requireTenantWorkspace`, `moduleAllowed`;
  - `tenant-state.ts` — loading, saving and normalising each organisation's workspace.
- `auth/` — sign-in, sign-out and password-recovery routes, rate limits, HTTP auth transport, recovery email.
- `workspace/` — the workspace store, its revision, notifications and data-architecture checks.
- `accounts/` — tenant user/account administration routes.
- `ai/` — AI BA assistant routes, suggestion clean-up, AI Agent Manager and tenant AI execution.
- `documents/` — BRD, FSD, DRF, Test Case and Sign-Off generation/export routes.
- `requirements/` — Requirements & Traceability test cases (with AI suggestions, `rtm-test-case-ai.ts`) and test runs (their own tables: `tenant_test_cases`, `tenant_releases`, `tenant_test_runs`, `tenant_test_results`), defects (`tenant_defects`), and release readiness (exit criteria and sign-offs in `tenant_releases`), with the access rules they share (`rtm-routes.ts`).
- `integrations/` — Gmail, Google Drive and Calendar, Discord, Git providers, DocHub, email templates and AI credentials.
- `trackers/` — tracker, row, column, task-link and Google Sheet routes.
- `tasks/` — task comments, time entries and evidence files, and creating tasks and their safe updates for other callers (`task-write-routes.ts`).
- `mcp/` — the MCP server (`/mcp`) and its OAuth sign-in, so AI apps such as Claude can work in a person's account; see [docs/setup/mcp.md](../docs/setup/mcp.md).
- `platform/` — Internal Admin, platform settings and authorization, static site serving.
- `services/` — shared workspace rules such as notifications, follow-up rollover and save guards.

A route module exports `register…Routes(app)` and imports what it needs from `core/`; older modules take their dependencies as a second argument. The repository-root `server.ts` is intentionally kept as a tiny stable entry point for existing hosts and npm commands.
