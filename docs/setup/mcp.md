# Connecting Claude (MCP)

The app is an [MCP](https://modelcontextprotocol.io) server, so Claude (or another app that supports MCP) can work in a person's account: look up their tasks, trackers, RTMs and reports, and make safe changes as them.

- **Address:** `https://<your app>/mcp`, for example `https://batracker.phillipqa.com/mcp`. My profile › Connected AI apps shows it, with a Copy button.
- **Sign-in:** OAuth. Each person connects their own account and sees only what they can see in the app.
- **Database:** needs schema v51. Run `database/migrations.sql` (see [database/README.md](../../database/README.md)).
- **Server setting:** `APP_BASE_URL` must be the public `https://` address. The sign-in addresses are built from it.

## Connect it in Claude

1. In Claude, open **Settings › Connectors**, choose **Add custom connector**, and enter the address above. Leave the OAuth fields under Advanced empty: Claude registers itself.
2. Click **Connect**. A page of the tracker opens.
   - Coming from Claude, it first asks you to click **Continue**. That click lets the tracker see that you're signed in, because the sign-in cookie isn't sent on the first visit from another site.
   - If you're not signed in, click **Sign in**. You come back to the same page afterwards.
3. Check the name and workspace, then click **Allow**. You go back to Claude, connected.

Each person connects separately. On Team and Enterprise plans an owner can add the connector once for the organization, but every person still signs in as themselves.

**Claude Code:** `claude mcp add --transport http ba-tracker https://<your app>/mcp`, then `/mcp` in Claude Code to sign in.

## What it can do

Every tool acts as the signed-in person and follows the app's rules: their modules, what they can see (Seeds-based visibility), Viewer rights, archived work, and the Seeds sign-in rule. If Seeds stops listing someone, their connection stops working too.

| Area | Look up | Change |
| --- | --- | --- |
| Tasks & time (Tasks module) | `find_tasks`, `get_task`, `due_work`, `time_logged`, `recent_activity`, `get_project`, `get_client` | `create_task` (task or subtask), `update_tasks` (due date, follow-up date, priority, an open status, waiting on; for tasks they may change), `add_task_comment`, `log_time` |
| Trackers | `list_trackers`, `read_tracker` (rows by column name, Secret columns left out) | `update_tracker_row` (with the row's version), `add_tracker_rows` |
| RTM & QA (Requirements module) | `list_rtms`, `get_rtm`, `list_test_cases`, `list_test_runs`, `get_test_run`, `list_defects`, `release_readiness`, `qa_dashboard` | `create_test_cases` (always Draft, with source links), `record_test_result`, `create_defect`, `update_defect` |
| Reports | `list_reports`, `run_report` (each widget's numbers, as the report page shows them; saved SQL queries are not run) | — |

## Test cases from code changes (GitLab)

Connect Claude to GitLab as well as to the tracker (GitLab's own MCP server on Premium or Ultimate, once an administrator allows it, or a community GitLab MCP server with a personal access token). Then one chat can go from the code to the RTM:

1. *"Read merge request !142 in iripple/bxi and its linked issue."* Claude reads the diff and the ticket from GitLab.
2. *"Draft test cases for it in the BXI RTM, linked to the right requirements."* Claude checks `get_rtm` and `list_test_cases`, then calls `create_test_cases` with the merge request link in each case's `sourceLinks`.
3. In the app, Requirements & Traceability › Test cases: the new cases are **Draft**. Review, edit, and mark them **Ready**. Each case shows its source links (`bxi !142`), in the editor and when it is run.

`create_test_cases` adds up to 20 cases per call, each with the next TC-number. A case that can't be saved (an unknown requirement, a bad link) is reported back and the others are still added. Through MCP it never sets a case to Ready. Source links can also be typed in the test case editor, one `https://` link per line (at most 10).

Through MCP, nothing deletes, closes, reopens or reassigns work, and nothing is sent to Seeds or DocHub. Those stay in the app. A Viewer gets only the look-up tools.

## Ending a connection

- **The person:** My profile › Connected AI apps › **Disconnect**. Its tokens stop working at once.
- **From the AI app:** removing the connector ends it too.

Connections that go unused for 30 days stop working: an access token lasts an hour, and each refresh starts the 30 days again.

## How it works

| Address | What it is |
| --- | --- |
| `POST /mcp` | The MCP endpoint (Streamable HTTP; every answer is plain JSON, with no event stream). Without a valid token it answers `401` with a `WWW-Authenticate` pointer to the metadata below. |
| `/.well-known/oauth-protected-resource` | Protected resource metadata (RFC 9728) |
| `/.well-known/oauth-authorization-server` | Authorization server metadata (RFC 8414) |
| `POST /oauth/register` | Dynamic client registration (RFC 7591): public clients only, `https` return addresses or `http` on localhost (any port) |
| `/oauth/authorize` | The consent page; authorization code with PKCE (S256 only) |
| `POST /oauth/token` | Code exchange and refresh. Refresh tokens are replaced on every use. |
| `POST /oauth/revoke` | Token revocation (RFC 7009) |

- Codes and tokens are stored only as SHA-256 hashes (`mcp_oauth_codes`, `mcp_oauth_tokens`). A code works once, for 5 minutes.
- Each MCP request signs the person in briefly (a normal session, removed afterwards). Its tools call the app's own API routes, so the screens' rules apply unchanged.
- Code: `server/mcp/` (OAuth in `oauth.ts`, `oauth-store.ts` and `mcp-routes.ts`; the protocol in `mcp-protocol.ts`; the tools in `mcp-tools.ts`). Task creation and the safe task updates are `POST /api/tasks` and `POST /api/tasks/updates` (`server/tasks/task-write-routes.ts`).

## Troubleshooting

| Problem | Check |
| --- | --- |
| Claude says it couldn't reach the server | `APP_BASE_URL` is the public `https://` address, and `https://<your app>/.well-known/oauth-protected-resource` opens. |
| "MCP connections need the database update schema v51" | Run `database/migrations.sql`. |
| "This app asked to return to an address it did not register" | Remove the connector in Claude and add it again. |
| Tools answer "This account cannot sign in now" or "Seeds no longer lists this person" | The person was disabled, removed, or isn't an active Seeds employee. Same rule as signing in. |
| A tool says "You don’t have access to this" | The person lacks that module, or is a Viewer and the tool changes something. |
