# End-to-end tests

Playwright drives the real app (built, `npm start`) in Chromium against a real database. Each test makes its own
uniquely named records, and the tests run one at a time.

| Test | What it checks |
| --- | --- |
| `01-sign-in` | Account step, wrong password, sign-in, sign-out |
| `02-internal-admin` | Internal Admin at `/internal_admin`, the forced password change, the accounts list |
| `03-clients-projects` | Add a client and a project |
| `04-tasks` | Create, edit, complete and archive a task; an edit still saves when the browser's storage is full; a workspace that cannot be loaded says so |
| `05-subtasks` | Add a subtask; closing the task asks to close it too |
| `06-task-views` | The same task in the Table, Board, Calendar and Timeline views |
| `07-action-center` | A task due today is in the Morning brief; the Needs attention count lists it |
| `08-trackers` | Create a tracker, add a row, type a cell |
| `09-users` | Add a Contributor in Users & Permissions |
| `10-settings-workflow` | Add a task status; the task form offers it |
| `11-pages` | Work Hub, RTM, Documents, Reports and My Themes open |
| `12-work-hub-dochub` | Work Hub › DocHub opens; without a company DocHub account it says how to set one up |
| `13-rtm-test-cases` | Requirements & Traceability › Test cases: a requirement without a case is a gap until one is added |
| `14-rtm-test-runs` | Requirements & Traceability › Test runs: a failed case fails the requirement's Testing stage; a retest on the next build passes it |
| `15-rtm-defects` | Requirements & Traceability › Defects: a defect raised from a failed case closes when its retest passes |
| `16-rtm-release-readiness` | Requirements & Traceability › Release readiness: not ready and No-go with a failed case; ready and Go after a passing retest |
| `17-rtm-suggest-test-cases` | Requirements & Traceability › Suggest with AI (Document Agent stubbed): review suggestions, keep one, saved as Draft |
| `18-qa-ticket-queue` | Trackers › QA ticket queue: add a ticket, fail a check in the Test view, retest after the fix and pass |
| `19-qa-dashboard` | Requirements & Traceability › QA dashboard: a case that failed and passed its retest shows 100% pass rate, 0% first-time pass, 1 retest and both tests in today's bar |
| `20-qa-jarvis-checklist` | Trackers › QA ticket queue › Draft checks with Jarvis (Jarvis stubbed): keep two of three drafted checks, use them, pass the ticket |
| `21-rtm-import-results` | Requirements & Traceability › Test runs › Import results: a JUnit report's tests match cases by code and title, one is left out, and the run shows a passed and a failed result |

## Screenshots

Each test saves screenshots of its steps in `e2e/screenshots/<test>/` (JPEG, to keep the repository small). In CI ([e2e.yml](../.github/workflows/e2e.yml))
the tests run headed (a real browser window on a virtual display) on a fresh database. The screenshots of the specs a
pull request adds or changes are committed to its branch, so the PR shows what changed and they stay in git; the other
specs' screenshots are left alone, so two pull requests open at once don't conflict over them. To refresh every
folder, run **End-to-end tests** by hand (Actions › End-to-end tests › Run workflow) on a branch. The full report,
traces, all screenshots and videos of failures are in the run's **e2e-report** artifact.

## Running them yourself

Use an empty database of your own, never a live one: the tests add clients, tasks and users.

1. Create it: `psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/schema.sql`.
2. Set the server's settings (`DATABASE_URL`, `TENANT_INTEGRATION_MASTER_KEY`, `INTERNAL_ADMIN_BOOTSTRAP_PASSWORD`,
   `BXI_CORE_BOOTSTRAP_PASSWORD`, `APP_BASE_URL=http://localhost:5173`).
3. `npm run build`, then `npx playwright install chromium` once.
4. `npm run e2e:headed` to watch the browser, or `npm run e2e` without a window.

The tests start the app themselves. To use one that is already running, set `E2E_BASE_URL`. A workspace whose
Administrator password was changed can be used with `E2E_ACCOUNT`, `E2E_USER` and `E2E_PASSWORD`.
