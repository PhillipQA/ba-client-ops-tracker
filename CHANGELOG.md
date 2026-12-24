# Changelog

**Current application release: v2.0**

From v2.0, each pull request merged into main is a build: v2.0 · B01, B02… The *Build number* workflow raises it after each merge ([src/shared/version.ts](src/shared/version.ts)). A new version (v2.1, v3.0) is set by hand in that file.

Changes are listed newest first. For installation, deployment and updates, use the [README](README.md). Older entries mention migration files, release notes, an upgrade guide and patch ZIPs that were removed in the Northflank cleanup below; they are still in the Git history. Entries that name a `database/migrations/schema-vNN-….sql` file now mean that version's section of [database/migrations.sql](database/migrations.sql).

## v2.0 — Seeds: source of truth, Before Seeds, time to Seeds
Released with pull request #110.

**No database migration.** Seeds needs one server setting: the Seeds application token from a SEEDS Admin, as the Northflank secret `SEEDS_API_TOKEN` (see [docs/setup/seeds.md](docs/setup/seeds.md)).

### The database is the only copy of the workspace
- **No database update.**
- *The task could not be updated: Failed to execute 'setItem' on 'Storage': … exceeded the quota.* The browser kept a full copy of the workspace in localStorage, which holds about 5 MB for the whole site. With Seeds syncing again the workspace grew past that, and writing the copy failed after every change. A task edit was saved on the server but reported an error and stayed open. Quick changes (completing, archiving or changing the status of a task, a new client or project, a planner change) stopped before they were sent, and a later workspace refresh could take them off the screen.
- The browser no longer keeps a copy of the workspace. It is loaded from the database each time the app opens, and changes are saved straight to the database. Copies older versions left in the browser are removed the next time the workspace loads.
- *Loading your workspace…* shows until the workspace is here. When it cannot be loaded, the app says why, with **Try again**, instead of showing an older copy or an empty workspace.
- A change that could not be saved says so, stays on the page and is sent again with the next change. The browser asks before leaving the page while there is one.
- A 503 from the host while the app restarts is no longer taken for "no database", which kept edits in the browser instead of saving them.
- Still kept in the browser, now in IndexedDB, which holds far more: edits a save conflict stopped, until they are downloaded; and the workspace itself on a server that has no database.
- **Download edits and reload latest** in the Save conflict box now downloads first, so full storage cannot block it. Signing in with *Remember me* and AI assistant conversations no longer fail when storage is full.
- Tests: old copies removed; no copy kept with a database; a restarting host; unsaved edits known about until saved; and, end to end, an edit with localStorage full and a workspace that cannot be loaded.

### Seeds sync: results are saved again
- **No database update.**
- B153 showed the real reason syncs had failed since 7 Dec: "This client or project changed in another session." One sync runs several steps (each person, then linked projects, clients and projects), and each step moved the version of any client or project it changed. A project touched by two steps went up by two, or changed and changed back, while the save check expects one step per sync. Every sync was refused.
- A sync now settles every client's and project's version once, against the state before the sync, and uses the save check's own test of "changed" (a missing `archived` counts as false).
- That error now names the client or project, e.g. *This project ("Customer Portal") changed in another session.*
- Tests: versions after several steps, a change undone by a later step, and the named error.

### Seeds sync: no longer stuck behind an unfinished full sync
- **No database update.**
- **Why syncs stopped after 7 Dec:** a full sync reads every open project's members and tasks, one request about every 3 seconds, so it takes an hour or more. Once the weekly full sync was due, *every* 10-minute sync became a full one, and each deploy restarted the server before it finished. Nothing was saved and the 7 Dec error stayed on screen.
- **Deltas keep running while a full sync is due.** A due weekly full sync now starts on its own only overnight, 1–5 AM Philippine time, when deploys are rare. **Full sync** in Settings still starts one at once.
- **Every outcome is recorded.** If Seeds is read but the result cannot be applied or saved, or a background sync stops for any other reason, Settings and the Seeds page now say so with the reason, instead of showing the last old error. Until now such failures went only to the server log, which is why the 7 Dec message never changed.
- **Delta sync follows the updated SEEDS API:** the first page's `syncWatermark` is sent as `updatedBefore` on later pages and becomes the next `updatedSince`. If Seeds turns down the delta request, Settings shows Seeds' answer and that every project was read.
- Tests: the overnight window, watermark paging, the refusal note and a failed save.
### FSD creation: concise by default (about 20 pages)
- **No database update.**
- A generated FSD of 118 pages was mostly repetition: the same message tables, data dictionary, rules and questions were written under every feature. The creator now writes each fact once.
- **New section 4.2 Interface and Data Reference** holds message layouts, field tables, codes and worked examples once. Feature sections refer to it and add only what is their own.
- **Length setting.** *Concise (about 20 pages)*, the default, gives each feature one process table for the main flow plus one table of exception scenarios. *Detailed* keeps a process table per scenario. Neither repeats facts.
- Each feature step now sees the functional requirements, section 4.2 and the open items already raised, so it refers to them instead of restating them. Citations are lighter (the BR Source column, and brackets only where needed).
- **Open items are merged** by one more short AI step into a single list with Owner and Topic columns. If that step fails, the full list is kept.
- Word: sections after the first no longer each start a new page, and ID, code and short-value columns are narrow so text columns get the width.
- Fixed: a cell holding only asterisks, such as a masked expiry `****`, lost two of them.
- Tests: concise and detailed prompts, the shared reference, merged open items, and the asterisk fix.

### FSD creation rebuilt: every source read whole, the document always written
- **No database update.**
- **Every source goes to the AI whole.** The old creator reviewed each source into a short list of quoted requirements and wrote the FSD from that list only, so tables, field layouts and other detail were lost. Now the full text of every source is sent (up to 20 sources and 300,000 characters; one file up to 200,000).
- **Two writing steps.** The first writes the shared sections (1.1–1.3, 3, 4, 4.1, 6.1, 6.2) and chooses the features for section 5 (or uses the ones you list). The second writes each feature's section — process tables per scenario, business rules, UI/UX, interface specification and data dictionary — with every source in view. Features are written three at a time.
- **Never blocked by questions.** Missing facts are written as "TBD — what is needed" and listed, numbered, under **7. Open Items**. Suggested behavior is marked "(Proposed)". A missing section, a reply that ignores the format, or a feature that fails is filled with TBD instead of failing the document; a failed feature has a **Rewrite** button.
- **Simpler page.** Document details, sources (with editable extracted text), writing focus, optional feature list and instructions, then **Generate FSD**. The source review, section mapping, module scope, readiness score, presets and review checkbox are gone. The preview can be edited, any feature section rewritten, and the Word file downloaded straight away; cover details are taken as they are at download.
- The AI answers in Markdown, which the app turns into headings, paragraphs, lists and tables, instead of long JSON that often broke.
- Tests: Markdown parsing (tables, line breaks in cells, lists, markers written as headings), TBD for missing sections, feature plans, open item merging, rewriting a feature, input limits and the Word output.

### FSD creation: less strict, still grounded
- **No database update.**
- **Small slips are fixed, not failed.** A missing process row or technical table, a table row with too many or too few cells, a missing section or acceptance table, a section written twice, or one the AI should not have written no longer sends you back to "Regenerate the preview": rows are fitted, sections joined or left out, and anything missing is filled with TBD.
- **The AI may propose ordinary behavior.** Where the sources imply but do not state it (validation, required fields, error and empty-state messages, cancel or retry, edge cases, permissions), the AI may add it as a proposal. Proposals are labelled "Proposed — needs confirmation:" (or "(Proposed)" on a table's first heading), highlighted in the preview and listed under open questions. Content with no requirement link is labelled the same way instead of failing the preview, so nothing unsupported reads as a stated fact. Client-specific facts (amounts, rates, thresholds, dates, names, codes, endpoints, field lengths, business rules) are never proposed; they stay TBD.
- **Other modules may be mentioned** where the selected features hand off to or depend on them ("the total is sent to POS"); their sections are still not written. A feature section may cite a requirement shared with another feature.
- **Generate with 80% of the details.** The page now shows how much of what the FSD needs was found (sources reviewed with requirements, and selected features with requirements). At 80% or more, **Generate AI preview** works even when a source is only partly readable (for example a signed BRD whose signature images can't be read): verified parts are used and the rest is marked TBD. Below 80%, Generate anyway is still there.
- Still strict: facts come only from your sources (each with a found quote), a saved review that was changed is refused, and the FSD never claims approval or signatures.
- Tests: proposals labelled once and listed, unknown links dropped, other-module links allowed, slips repaired, the 80% score.

### Internal Admin › AI: Test button
- **No database update.**
- Each AI agent card (BA Assistant, Document Agent) has a **Test** button again (removed in November when the keys moved here). It sends one tiny request with what is in the form: a key not yet saved, another provider or model, or else the saved key. Nothing is saved.
- The result shows under the card: "Connected: gpt-6.2-sol replied ("OK") in 1.2 s." in green, or in red what went wrong in plain words with the provider's own reason (key rejected, no access to the model, model not found, quota or rate limits, not reachable). The key is never shown.
- Tests: the form's values are tested, the saved key is used when the key box is empty, nothing is saved, and failures are explained without the key.

### FSD creation: reads the whole source, and one bad quote no longer fails the review
- **No database update.**
- **Long sources are read in full.** A source (up to 120,000 characters) went to the AI in one request with an ~18,000-token reply, and every requirement carries exact quotes, so a long BRD's review ran out of room: later parts were left unreviewed or the reply came back cut off ("could not be read"). Sources over 24,000 characters are now reviewed in parts (at paragraph breaks, nothing dropped), all parts at once, and the reviews are merged; the summary says what each part established.
- **One bad quote no longer throws away the review.** If one requirement's quote was not found in the source (or it had the wrong module), the whole review failed. Now only that requirement is left out, and a gap says which one and why, so you can add it by hand. Saved reviews are still checked strictly when an FSD is generated, so a changed or forged requirement is refused.
- **Quotes match the way people copy text.** Curly vs straight quotes and apostrophes, en/em dashes, bullets, extra spaces and capital letters no longer break a match, and a quote may skip words with "...". A changed word, number or negation still never matches.
- **Plain text to the AI.** The source is sent as plain text with its id, type and mapping, not escaped inside JSON, so quotes copy cleanly.
- **Higher limits:** 300 requirements and 200 open questions per FSD (were 120 and 100).
- **Calculations in tables are read.** The review was told to treat table figures as sample data and never derive a calculation from rows, and tables lost their shape on the way in. Now:
  - The AI extracts a calculation the source states (a formula, a "computed as" column or note, or a computation table of inputs, rates and results), with its inputs, operation, rounding and conditions, and checks it against the example rows. When only sample values suggest a formula, it proposes it as a question to confirm, citing the rows, instead of skipping it or making it a requirement.
  - **PDF**: text keeps the PDF's own order, so a table cell that wraps over several lines stays whole (a formula split over two lines is read, and quoted, as one), and pieces of one line that sit far apart are joined with " | ", so a row's columns stay apart ("FR-008 | The POS shall apply … | Must").
  - Quotes may cross a line, a table cell or a page break (with "..."), and a word hyphenated at a line end ("Per-" / "Threshold") matches as one word. Checked against the GABC Minimum Purchase GWP BRD: every requirement, formula, worked scenario and acceptance criterion is read and quotable.
  - **Word**: tables get a header rule after their first row, and calculated fields keep their formula beside the result ("[formula: =SUM(ABOVE)] 880").
  - **Excel (.xlsx/.xlsm) can now be uploaded** as a source (FSD, BRD and test case creation): every sheet as a table, with each formula beside its value ("880 [= B2-C2]"), shared formulas shown as "like C2", hidden sheets marked.
  - Quotes may span table cells: the "|" between cells and header rules count as spaces when matching.
- Tests: PDF rows keep their columns, Word tables keep headers and field formulas, Excel sheets keep formulas (including shared ones); splitting keeps every character, merged reviews keep each part's requirements and gaps, a bad quote drops only its requirement, typography-insensitive matching never accepts a changed number, saved reviews stay strict.

### Fix: Send my time stopped at the first refused project; Seeds sync gave up on one slow read
- **No database update.**
- **Send my time** stopped after the first entry Seeds refused with "Seeds did not allow it", treating it like a rejected sign-in, so the rest were never tried ("0 sent, 1 not" out of 10). Now only a rejected sign-in, or the app missing time-entry permission, stops the run. When Seeds refuses one project ("Project is not accessible"), that project's other entries get the same reason without asking Seeds again, and every other project's time is still sent.
- **Seeds sync**: one request that timed out or dropped (out of the hundreds a sync makes) failed the whole sync, so access, projects and Seeds tasks stayed as they were at the last good sync ("Seeds could not be read… Showing access from the last sync"). Such a request is now tried 3 more times (after 2, 5 and 10 seconds). If it still fails, the message says what was being read.
- Tests: a refused project does not stop the others and is asked once; a rejected sign-in still stops; dropped reads are retried, and a lasting failure names the read.

### Action Center: Log time to Seeds widget
- **No database update.**
- New widget **Log time to Seeds** (Customize › Add widget): a wide **Log time** button opens the same form as logging time from a Google Calendar event (project typed by name or SLSS #, date, duration in 15-minute steps, remarks, plus the Seeds task and product where Seeds asks for them), for time with no task or meeting behind it. It starts at today and 1 hour.
- The widget lists your latest manual entries (date, hours, project, remarks, In Seeds / Not sent), each with **Send to Seeds** and **Remove** while not in Seeds, and **Send N to Seeds** for all unsent ones.
- Manual entries are kept with calendar time (event id `manual:<id>`, titled "Manual time"), so they follow the same rules and go to Seeds with the rest of your time. Viewers, or a workspace without Seeds, see a note instead of the button.
- Tests: manual entries get their own id each time, keep the remarks, and follow the same checks as calendar time.

### Trackers: readable on picture themes
- **No database update.**
- On a picture background (like the beach theme), the chips beside a tracker's title (client · project, "Rows → tasks · checkboxes → subtasks"), the saved-view tabs ("All rows · 2") and the notice banners ("1 site is missing tasks…", with its "Make tasks" link) were tinted see-through and faded into a bright sky. They now sit on the same dark pill as other text on the wallpaper, each in a lighter shade of its own colour (blue chips, amber banners), and the tracker title has a soft shadow.

### Fix: Log time on Seeds projects that have no Seeds tasks
- **No database update.**
- A task under a Seeds project whose Seeds task list is empty showed “Time is logged only on tasks under a Seeds project, tagged with a Seeds task” instead of the Log time form, and the task timer was hidden. That was left from the old rule that every entry needs a Seeds task (replaced in November: a Seeds task is needed only where Seeds requires one). Such tasks now show Log time and the timer, and time saves with no Seeds task (found on GTF Congressional Branch).
- Log time is still blocked, with a clearer message, for work not under a Seeds project (“Move this work to Seeds first”) and for a Seeds project that requires a Seeds task but has none yet.

### MCP: draft test cases from code changes
- **No database update.** Source links are saved with the test case.
- New MCP tool **`create_test_cases`**: Claude adds up to 20 test cases to an RTM in one call, always as **Draft**, so a person reviews them and marks them Ready in the app. Requirements can be given by code (REQ-001) or id. A case that can't be saved is reported back while the others are still added.
- Test cases have **Source links**: the merge requests, issues or commits a case checks (`https://` only, at most 10). They show as short labels (`bxi !142`, `bxi #57`) in the test case editor and when the case is run, and `list_test_cases` returns them. Typed in the editor one link per line.
- With a GitLab MCP connector added in Claude too, one chat can read a merge request and draft its test cases with the link back to it. See [Test cases from code changes](docs/setup/mcp.md#test-cases-from-code-changes-gitlab).
- Tests: source link rules and labels; `create_test_cases` saves drafts only, matches requirement codes, and keeps going past a bad case.

### MCP server: connect Claude to the tracker
- **Database update needed: schema v51.** Back up, then run `database/migrations.sql` before deploying (it adds three tables for MCP connections; a new database gets them from `schema.sql`). Until it's run, everything else works and `/mcp` says the update is needed. `APP_BASE_URL` must be the public `https://` address.
- The app is now an MCP server at **`/mcp`**. Each person adds it as a custom connector in Claude (or another MCP app), signs in to the tracker, and clicks **Allow**. From then on, Claude works as them, seeing only what they can see in the app. See [Connecting Claude (MCP)](docs/setup/mcp.md).
- **Tools:** tasks and time (find, open, due work, time logged, recent activity, projects, clients; create tasks and subtasks, change dates / priority / open status / waiting on, comment, log time), trackers (list, read rows, update and add rows), RTM and QA (RTMs, test cases, runs, defects, release readiness, QA dashboard; record test results, raise and update defects), and reports (list, run a report's widgets).
- **Safe changes only:** through MCP nothing deletes, closes, reopens or reassigns work, or sends to Seeds or DocHub. A Viewer gets the look-up tools only. Tools follow the person's modules, Seeds-based visibility and the Seeds sign-in rule.
- **Sign-in:** OAuth 2.1 with dynamic client registration and PKCE (S256), refresh tokens replaced on every use, and codes and tokens stored only as hashes. Discovery at `/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server`. Arriving from Claude, the consent page asks for one **Continue** click first, because the sign-in cookie isn't sent on a visit from another site. If you're not signed in, you come back to it after signing in.
- **My profile › Connected AI apps** shows the address to add, and the person's connections, each with **Disconnect**.
- New server routes `POST /api/tasks` (create a task or subtask: active client, optional project that isn't completed, unique title) and `POST /api/tasks/updates` (the same safe updates Jarvis offers, for tasks the person may change). Both save with the usual work history and notifications.
- Tests: OAuth rules, the MCP protocol, task creation, and which tools each person gets. A new end-to-end test plays the AI app: it registers, allows on the consent page, swaps the code, uses the tools, checks the task in the app, refreshes, and disconnects from My profile.

### Database updates are one file; README refreshed
- **No database update.** The fifteen update files in `database/migrations/` (schema v36 to v50) are now one file, [database/migrations.sql](database/migrations.sql), oldest first, each update in its own transaction. Run the whole file on an existing database before any release that says "Database update needed"; updates already applied change nothing, so there's no need to know which version the database is on. `database/schema.sql` still builds a new database.
- A new database change is a `-- Schema vNN:` section at the end of `migrations.sql`, plus the same change in `schema.sql` ([database/README.md](database/README.md#changing-the-schema)). Messages that ask for a database update now name `database/migrations.sql`.
- CI runs `migrations.sql` after `schema.sql` in the end-to-end job, so every update is checked to run again cleanly, and both files must end on the same version.
- [README](README.md) refreshed: what the app does now (QA workbench, Jarvis, timers), the `hotfix` → `main` release flow, the database update step, and why the service stays at one instance (the Discord bot, Seeds syncs, tracker reminders and rate limits run inside each server; sign-ins already survive restarts).

### Work Hub › Email: search by subject
- **No database update.**
- A **Search by subject** box on the Email tab finds emails whose subject contains what you type, ignoring upper and lower case (*invoice* finds *Re: INVOICE reminder*). It searches every page, not only the one on screen, and works with the Gmail label and Active/Archived filters. The list updates a moment after you stop typing and starts again from page 1; **×** or Esc clears it. Switching tabs clears the search.
- `GET /api/communications` takes `q` (up to 200 characters) and matches it anywhere in the subject; `%` and `_` are searched as ordinary characters. [server/integrations/communications-messages.ts](server/integrations/communications-messages.ts), [src/features/work-hub/WorkHub.tsx](src/features/work-hub/WorkHub.tsx).

### DocHub: documents uploaded from the tracker can be sent with DocHub's Send Request again
- **No database update.**
- **The bug**: after an upload, the tracker also created an unsent signing draft in DocHub through its API. DocHub's own **Send Request** makes a new request from the document's recipients, and on a document that already has one it fails with *Validation failed* (HTTP 422), so nobody was invited. Documents uploaded straight to DocHub have no draft, which is why they sent fine.
- **Now** the tracker uploads the document and adds the signers (name and email) as recipients, and stops there. Place a signature field for each signer and press Send Request in DocHub; the tracker finds the request on the document and follows it as before (sent, viewed, signed, reminders, signed PDF to Drive).
- **Documents already stuck** (status *Unsent signing draft*): delete that draft request in DocHub, then press Send Request. The card says so.

### Work Hub › DocHub: signers' emails filled in from their names
- **No database update.**
- **Upload to DocHub** › Signers and follow-up: the name field now works like the signatory names in Document Creation and Sign-off. While you type, people with a matching name are suggested (client contacts, teammates, the Seeds directory and your contacts), and choosing one fills in the email. A full name with exactly one known address fills it in when you leave the field. A name with two different addresses is left for you to choose, and an email filled in this way is cleared if the name changes. An email you type yourself is never changed.

### Requirements & Traceability: import automated test results into a test run
- **No database update.** An imported run is an ordinary run (schema v49), with one result per case.
- **Import results** on an RTM's Test runs tab: choose a **JUnit XML** report (written by Playwright, Cypress, Jest, pytest, JUnit, TestNG and most other test tools) or a **Playwright JSON** report. It is read in the browser; nothing but the matched results is sent.
- **Matching**: each automated test goes to the test case whose code is in its name as a whole word (*TC-004 refund…*; TC-1 never matches TC-10), else the case whose title is the test's name. Review every match, change it or leave a test out (*Not imported*); retired cases and cases without steps can't be chosen. A case with several tests fails when any failed, is skipped when all were skipped, and passes otherwise.
- **The run**: name (Automated: *report name* to start), release, build and environment, as for a new run. Each result is marked like a manual one: every step passed or skipped; for a failure the last step failed with the error as what actually happened (the report doesn't say which step), and the note names the automated tests. Defects waiting for a retest of these cases close or reopen, as for a result recorded by hand.
- [src/features/requirements/testImport.ts](src/features/requirements/testImport.ts), [src/features/requirements/TestRunImport.tsx](src/features/requirements/TestRunImport.tsx), `POST /api/requirements/test-runs/import` in [server/requirements/rtm-test-runs.ts](server/requirements/rtm-test-runs.ts).

### Trackers: checks for a QA ticket drafted by Jarvis
- **No database update.** Uses the account's BA Assistant (Jarvis), as in the email window; nothing is saved until the tester uses the checks.
- **Draft checks with Jarvis** in a QA ticket queue's Test view, once testing has started, for people who can use Jarvis (the AI module; a Viewer only with Ask AI) and edit the tracker. An optional note says what to focus on.
- Jarvis gets the ticket's ID, title, type, description, build and environment, and is told to treat the ticket text as data, to use the ticket's own words and not invent features, and to ask instead (*Questions for the developer*) when the ticket leaves something out.
- **Review**: every drafted check is ticked to start; untick what you don't want, then **Use these N checks** (replaces the checklist, shown as *Drafted by Jarvis*; asks first if checks already have results) or **Add to the current checks**.
- At most 6 drafts a minute per person; Jarvis's own errors are never shown (they can carry account details).
- [src/features/trackers/qaChecklistAi.ts](src/features/trackers/qaChecklistAi.ts), [server/trackers/tracker-qa-checklist.ts](server/trackers/tracker-qa-checklist.ts), [src/features/trackers/TrackerQaTest.tsx](src/features/trackers/TrackerQaTest.tsx).

### Requirements & Traceability: QA dashboard across RTMs and QA ticket queues
- **No database update.** Reads what test cases, runs, releases, defects (schema v49, v50 when there) and QA ticket queues already keep. Before v50 the defect numbers show *Needs database update v50*.
- **QA dashboard** button on the Requirements & Traceability list: one page for every RTM you can see (archived ones left out) and, with Trackers, every QA ticket queue, filtered by client and project.
- **Totals**: pass rate (latest result of each active case), **first-time pass** (cases and tickets whose first test passed), **retests** (tests after an item's first), open defects (Critical and Major named), releases ready (the newest release of each RTM against its exit criteria), and tickets waiting (Ready for QA or To retest).
- **Testing, last 14 days**: passed, failed and blocked tests per day from RTM runs and ticket tests, with a tooltip per day and the same numbers as a table. Failed is hatched as well as red, so it is told from passed without colour.
- **RTMs**, worst first (failed, then blocked, then open Critical defects): requirements passed, pass rate, first-time pass, retests, failed, blocked, not run, open defects, and the newest release with its criteria met and last Go / No-go. The name opens the RTM.
- **QA ticket queues**: waiting (and how long the oldest has waited, from Ready since), testing, failed, blocked, passed, first-time pass, retests, tests this week.
- [src/features/requirements/qaDashboard.ts](src/features/requirements/qaDashboard.ts), [src/features/requirements/QaDashboard.tsx](src/features/requirements/QaDashboard.tsx), [server/requirements/rtm-qa-dashboard.ts](server/requirements/rtm-qa-dashboard.ts), [server/trackers/tracker-qa-dashboard.ts](server/trackers/tracker-qa-dashboard.ts).

### CI: build number counts merges again; E2E screenshots no longer conflict between pull requests
- **No database update.**
- **Build number** was stuck at B135: since December 2, 2026 GitHub blocks `pull_request_target` workflows in public repositories by default, so *Build number* failed at startup after #259 and #262. It now runs on the push of the merge commit to main (`Merge pull request #N …`), which that block and `[skip ci]` don't affect. Direct pushes to main are not counted; a pull request that changes [src/shared/version.ts](src/shared/version.ts) still sets the number itself.
- **Catch-up to B138**: B136 for #259, B137 for #262, and B138 for the release that brings this fix (it sets the number by hand, so it is not counted again). Main was merged into hotfix to bring in B134 and B135, so the release has no conflict in that file.
- **E2E screenshots**: a pull request's run now commits only the screenshot folders of the specs it adds or changes (`e2e/NN-name.spec.ts` → `e2e/screenshots/NN-name/`), and only when the spec changed after its screenshots were last committed (so a pull request stacked on another doesn't redo the other's), so two pull requests open at once no longer conflict over every screenshot. Run *End-to-end tests* by hand on a branch to refresh all of them; every run's screenshots are still in the `e2e-report` artifact.

### Trackers: QA ticket queue for backlog tickets (RTM for QA, phase 6)
- **No database update.** Tests are kept in the tracker's change history (`tenant_tracker_changes`, kind `qa_test`).
- **New template, QA ticket queue**, for backlog tickets that don't follow an RTM (bug fixes and small changes from the team's queue): Ticket, Title, Type (Bug, Change, Task), QA status (Ready for QA, Testing, To retest, Passed, Failed, Blocked), Retests, Build, Environment, Developer, Tester, Ready since, Last tested, Ticket link and Description. Each row is a task, so time logs go to Seeds as usual; setting QA status to Passed completes the task, and reopening the task sets it back to To retest.
- **New Test view** on QA ticket queues (it opens there), next to Grid, Board, Calendar and Timeline: counts by QA status, the queue on the left (To retest first, then Ready for QA, Testing, Blocked, Failed; Passed folded away), and the chosen ticket on the right.
- **Testing a ticket**: Start testing (sets QA status to Testing and you as Tester), build and environment, a checklist to start from (Bug fix, Change, Smoke test; checks can be changed, added or removed), Pass / Fail / Blocked per check with what actually happened, Pass all, and screenshots kept with the ticket's task. A comment for the ticket is written from the checks (no AI) for you to copy into the team's ticket tool.
- **Finishing** keeps the test in the ticket's history and sets its QA status, build, environment, retest count and last-tested date. A failed ticket gets **Fixed: ready to retest**, which runs the same checks again as Retest 1, 2…; every earlier test stays listed with its checks. **Add ticket** adds a ticket by its ID, title, type, developer, build and link.
- [src/features/trackers/qaTickets.ts](src/features/trackers/qaTickets.ts), [src/features/trackers/TrackerQaTest.tsx](src/features/trackers/TrackerQaTest.tsx), [server/trackers/tracker-qa-tests.ts](server/trackers/tracker-qa-tests.ts). Pulling tickets from ClickUp and sending results back is a later step.

### Requirements & Traceability: suggest test cases with AI (RTM for QA, phase 5)
- **No database update.** Uses the account's Document Agent (the AI set up in Internal Admin, as for the RTM AI import and Document Creation).
- **Suggest with AI** on the Test cases tab, and **Suggest** in a requirement's Testing stage. Choose the requirements (those without a test case are picked to start with, at most 20 at a time), what to cover (happy path, negative, edge and boundary, regression), and optionally BRD, FSD or other files (Word, PDF, text or Excel). Confirm that they may be sent to the Document Agent, which is named with its model.
- **Or take existing cases from a file**: choose *Take the test cases already written in a test case file* and add the file; the AI matches each case to the requirements instead of inventing new ones.
- **Review before anything is saved**: each suggestion shows its requirement, why it was proposed, its steps with expected results, and a quote from the file that supports it. Untick what you don't want, fix titles, types and priorities; **Save as Draft** saves only the ones kept, numbered TC-001 onwards, through the ordinary test case import. Requirements too vague to test are listed with what is missing, and so are cases left out (same title as an existing case, incomplete, or quotes not found in the files).
- The AI is told to use only the requirements, their existing test cases and the files, to treat files as evidence and not instructions, and not to repeat existing cases ([src/features/requirements/testCaseAi.ts](src/features/requirements/testCaseAi.ts), [server/requirements/rtm-test-case-ai.ts](server/requirements/rtm-test-case-ai.ts), [src/features/requirements/TestCaseSuggest.tsx](src/features/requirements/TestCaseSuggest.tsx)). At most 4 requests a minute per person.

### Requirements & Traceability: release readiness (RTM for QA, phase 4)
- **No database update** of its own: it uses the releases from test runs (schema v49) and, when there, defects (schema v50).
- **New Release readiness tab on every RTM**: pick a release (releases come from test runs) and see whether it can ship: *Release 4.2: ready to ship* or *not ready*, with how many exit criteria are met.
- **The numbers**: requirements passed (with a case, run, passed), pass rate, failed, blocked and not-run cases (each with the cases behind it), open defects by severity, open Critical and Major defects by name, requirements at risk (failed, blocked, partly passed, not run in this release, or without a test case), and the release's test runs. Results are the latest of each active case in the release's runs.
- **Exit criteria per release**, checked automatically: at most N open Critical defects (default 0), at most N open Major defects, pass rate at least N% (default 95), every Critical-priority case run, no requirement at risk. Switch each on or off and set its number.
- **Sign-off**: **Go** or **No-go** (a No-go needs a reason), kept with who gave it, when, and what the page said at that moment (worked out by the server). A Go on a release that is not ready asks first.
- **Print or save as PDF** (just the release page) and **CSV summary** for a test summary report.
- [src/features/requirements/releaseReadiness.ts](src/features/requirements/releaseReadiness.ts), [src/features/requirements/ReleaseReadiness.tsx](src/features/requirements/ReleaseReadiness.tsx), [server/requirements/rtm-releases.ts](server/requirements/rtm-releases.ts).

### Requirements & Traceability: defects (RTM for QA, phase 3)
- **Database update needed: schema v50** (`database/migrations/schema-v50-rtm-defects.sql`, after v49). Run it before deploying. Until it is run, the Defects tab says which file to run; test runs and everything else work as before.
- **Raise defect from a failed case**: in a test run, a failed or blocked case gets **Raise defect**. The defect is filled in from the run: title from the failed step, steps to reproduce up to it (with preconditions), expected and actual result, build, environment, the case's priority and requirements, and a link to the case in that run.
- **New Defects tab on every RTM**: open defects first, by severity, with filters (status, severity) and search. A defect has a title, severity (Critical, Major, Minor, Trivial), priority, status (Open, In Progress, Fixed, Retest, Closed, Reopened, Won't fix), assignee, environment, build, steps to reproduce, expected and actual result, its requirements, the cases and runs it was seen in, and a history of every change.
- **The retest loop**: when a defect is Fixed (or Retest), a passing retest of its case closes it, once every linked case passes; a failing retest reopens the same defect, even a closed one, so one bug keeps its whole history. The run says so when it happens (*DEF-001 closed by this retest.*).
- A run shows each case's defects, and a requirement's Testing stage lists its open defects.
- Defects are kept in their own table (`tenant_defects`), with the same access as test cases and runs ([server/requirements/rtm-defects.ts](server/requirements/rtm-defects.ts), [src/features/requirements/Defects.tsx](src/features/requirements/Defects.tsx), [src/features/requirements/defects.ts](src/features/requirements/defects.ts)). Sending defects to ClickUp is a later step.

### Requirements & Traceability: test runs (RTM for QA, phase 2)
- **Database update needed: schema v49** (`database/migrations/schema-v49-rtm-test-runs.sql`, after v48). Run it before deploying. Until it is run, the Test runs tab says which file to run; everything else works as before.
- **New Test runs tab on every RTM**, next to Test cases: the RTM's runs grouped by release, each with its build, environment, dates, status (Open or Closed) and a progress bar (passed, failed, blocked, skipped, not run). Filter by release and status.
- **New test run**: a name, a release (pick one or type a new version), build, environment (SIT, UAT, Production), dates, and its test cases: add all cases of a type (all Smoke, all Regression…), the cases of a requirement, or pick them one by one; give each case a tester, or one tester for all. Retired cases and cases without steps can't run.
- **Running a case**: one screen per case with its preconditions and test data, then each step with its expected result and **Pass / Fail / Blocked / Skip**, an actual result for any step that did not pass, a note, and screenshots or files as evidence (kept in the account's Google Drive, under the RTM's client and project, in a test evidence folder per run). Keyboard: P, F, B and S mark the step and move on, ↑/↓ move between steps, N saves and opens the next case; **Pass all steps** for a clean run. The case's result follows its steps: any Fail is Failed, else any Blocked is Blocked, else Passed once every step is marked. Two people recording the same case at once can't overwrite each other.
- **Retest failed** starts a new run with only the failed and blocked cases of a run, in the same release, on a build you fill in. **Close run** stops further results until it is reopened. Deleting a run deletes its results and moves its evidence files to the Drive trash.
- **The requirement's Testing stage follows the latest results** of its test cases (and its sub-requirements' cases): Failed when any failed, Blocked when any is blocked, Passed when every case passed, In Progress otherwise. Linked tasks still count, and an Administrator override still wins. It shows in the RTM matrix (*1/2 cases passed*), the Testing stage window, Coverage and attention checks, the RTM list, and the Excel and CSV export. Requirements whose cases never ran keep their status as before.
- **Latest results everywhere**: the Test cases tab has a Latest result column and filter, a requirement's Testing stage lists each case's latest result, a test case shows its run history (result, run, build, environment, who and when), and the RTM summary shows how many requirements passed in test runs.
- Test runs are kept in their own tables (`tenant_releases`, `tenant_test_runs`, `tenant_test_results`), not in the workspace save, with the same access as test cases; recording results needs edit rights on the RTM ([server/requirements/rtm-test-runs.ts](server/requirements/rtm-test-runs.ts), [src/features/requirements/TestRuns.tsx](src/features/requirements/TestRuns.tsx), [src/features/requirements/testRuns.ts](src/features/requirements/testRuns.ts)). Deleting a test case now also deletes its results.

### Requirements & Traceability: test cases (RTM for QA, phase 1)
- **Database update needed: schema v48** (`database/migrations/schema-v48-rtm-test-cases.sql`). Run it before deploying. Until it is run, the Test cases tab says which file to run; everything else works as before.
- **New Test cases tab on every RTM**, next to RTM matrix and Coverage: the RTM's test cases with their ID, title, linked requirements, type, priority, steps, status and last change. Filter by requirement (or "not linked"), type, priority and status, or search.
- **Add or edit a test case**: an ID (blank gives the next TC-number: TC-001, TC-002…), title, the requirements it checks, type (Functional, Regression, Smoke, UAT, Negative), priority (Critical, High, Medium, Low), status (Draft, Ready, Retired), preconditions, test data, owner, and numbered steps with an action and an expected result each (add, reorder, remove). A Ready case needs at least one full step. Saving checks that nobody changed the case in the meantime.
- **Import from Excel (.xlsx) or CSV**: columns are matched by name and can be changed before importing (the Document Creation test case workbook matches as it is). Numbered lines in Steps become separate steps, paired with numbered expected results; requirements are matched by ID (REQ-001) or title. Cases come in as Draft; an ID already used in the RTM is left out and listed.
- **Coverage**: the RTM's summary shows how many requirements have a test case; the Test cases and Coverage tabs list the requirements without one (a requirement with sub-requirements is covered through them; retired cases don't count). A requirement's **Testing** stage lists its test cases, with **Add test case**.
- **Fixed: creating or editing an RTM stopped with a save conflict** (*"Your earlier change was saved, but someone else changed the same record…"*), and so could editing a task linked to an RTM. The server writes its own RTM history for each save; the app had not put the change on screen yet, so the server's copy looked like someone else's change to the same RTM. The change is now shown first, as with every other edit, and taken back if the save fails ([src/app/state/useWorkspaceSave.ts](src/app/state/useWorkspaceSave.ts), [src/app/state/useTaskActions.ts](src/app/state/useTaskActions.ts)).
- Test cases are kept in their own table (`tenant_test_cases`), not in the workspace save. Who may see or change them follows the RTM: Requirements & Traceability access, the RTM's client or project with per-person visibility, edit rights on the page, and an RTM that is not archived ([server/requirements/rtm-test-cases.ts](server/requirements/rtm-test-cases.ts), [src/features/requirements/TestCases.tsx](src/features/requirements/TestCases.tsx)).

### Work Hub › DocHub: only documents added in this app
- **No database update.**
- **Removed "Found in DocHub, not tracked yet" and Track.** The DocHub tab now lists only the documents added through this app (Upload to DocHub here, or Document Creation), in Active and Archive. The section could not load anyway: DocHub refused the app's request for the account's document list (*DocHub returned HTTP 400*).
- Removed with it: `GET /api/dochub/untracked`, `GET /api/dochub/untracked/:documentId` and `POST /api/dochub/track`. No document had been tracked through them, since the list never loaded.
- The **Show** filter is now *Everyone I can see / Sent by me*. Upload to DocHub, the **Other** type, and new tasks or subtasks made while uploading (start today, follow-up the next working day) are unchanged.

### Work Hub › DocHub: every DocHub document in one place, upload, and track documents sent outside the app
- **No database update.**
- **New DocHub tab in Work Hub** (for everyone who can see DocHub documents): the documents sent for signature, in **Active** and **Archive** (signed, voided and finished ones move there by themselves).
  - Columns: the document and its type (DRF, Sign-off or **Other**) with **Open in DocHub**; what it is linked to (client › project, task or subtask, **Open task**); status; signers (*x of y signed*); who sent it and when; follow-up.
  - Search (title, client, project, task, signer), **Everyone I can see / Sent or tracked by me**, and a client filter. A title opens the usual document details (refresh, reminders, void, remove, signed PDF, Drive).
- **Upload to DocHub** (Document Creation write access): a PDF, Word or Excel file up to 15 MB, its title and type (**Other** is new, next to DRF and Sign-off), what it is linked to, and who signs.
  - **Link to**: the project (type to search; completed projects are left out), its client (filled in from the project), then a task or subtask of that project, or **+ New subtask / + New task** made for the document.
  - A task or subtask made while uploading **starts today** and is **followed up the next working day** (Friday gives Monday).
  - The document is uploaded as an unsent draft with its recipients, like Document Creation; signature fields are placed and the request is sent in DocHub. The dialog gives the **Open in DocHub** link once DocHub has converted the file.
  - **No time logging here**: time is logged from the task window, as usual.
- **Found in DocHub, not tracked yet** (everyone with DocHub access): documents in the company DocHub account that this app does not track, for example ones others sent from DocHub itself. **Track** shows the document's status and signers (names only), asks what to link it to (an existing task or subtask, or a new one) and its type, and adds it to the list.
  - **Tracking changes nothing in DocHub**: no recipients or drafts are added to a document made outside the app; it then updates like the others.
  - A task made while tracking starts today and gets the usual **3-day follow-up** once the document is out for signature.
  - A document already fully signed when tracked does not send a "Signature complete" notification.
- Server: `GET /api/dochub/untracked` (the account's DocHub list, read at most every 2 minutes, without documents already tracked), `GET /api/dochub/untracked/:documentId` (preview) and `POST /api/dochub/track`. `POST /api/dochub/prepare` takes the **Other** type and a `newTask` to make first; a retry of the same request makes no second task or document ([server/integrations/dochub.ts](server/integrations/dochub.ts), [src/features/work-hub/WorkHubDocHub.tsx](src/features/work-hub/WorkHubDocHub.tsx)).

### New tracker Sheets are editable by everyone at the company
- **No database update.**
- **Who can edit:** a Google Sheet made from a tracker (**Create Google Sheet**) in the account Google Drive is no longer limited to the person who made it. Anyone with an **@iripple.com** or **@iripple.net** email can edit it, using its link (it is not listed in their Drive search).
- **Domains are a setting:** server setting `SHEET_EDITOR_DOMAINS` (comma-separated). Set it empty to go back to the maker only.
- **If Google refuses a domain** (not a Google Workspace domain, or sharing outside the organisation is blocked), the Sheet is still made, the refusal is logged, and the message only names the domains that were shared.
- **Not covered:**
  - Sheets made before this release. Share them from Google Sheets.
  - Sheets made in a person's own Drive (when no account Drive is connected): the app may not change their sharing.

### Starting a subtask sets its dates
- **No database update.**
- When a **subtask** is set to **In Progress** or **Ongoing** (any status with that name, never a closed one), its **follow-up becomes today** and its **due date the next working day**. Friday, Saturday and Sunday give Monday.
  - It replaces the dates the subtask had, each time it moves into one of those statuses, including from In Progress to Ongoing.
  - A date changed in the same edit is kept: for example, a due date typed in the task editor along with the status, or entered when creating a subtask that starts In Progress.
  - Main tasks are not changed.
- It applies however the status changes: the task list, the board, the task editor, and server-side changes (trackers, Jarvis…). The dates show at once in the browser, and the server applies the same rule on every save ([src/features/tasks/subtaskStart.ts](src/features/tasks/subtaskStart.ts)).

### Fewer save conflicts: quick edits and several people at once
- **No database update.**
- **No more false "Save conflict" on `notificationState`.** Every save moves the notification engine's bookmark (`notificationState`) on. The browser does not keep that field, so its next save looked like it deleted it: editing several things quickly, or saving after anyone else had saved, stopped with *Yours: Deleted*.
  - The server's own fields (notifications and their bookmark, work history, access, Seeds status, job roles, calendar time, and any field this app does not hold) are never a browser's edit: saves do not send them, merges take the server's copy, and they never stop a save ([src/shared/workspaceOwnership.ts](src/shared/workspaceOwnership.ts)).
  - The server drops them from incoming change sets too, so browsers still running the old code stop hitting it as well.
- **Two quick changes to the same field** (In Progress, then Done) no longer clash with this browser's own earlier save that was still going out: each save is now merged from the save before it.
- **Quick edits are saved together**: a save goes out a second after the last edit (at most five seconds after the first, so steady typing still saves). That means fewer saves, fewer chances for two to overlap, and less load on the database.
  - Waiting edits go out first before anything that needs them saved: another save, a refresh, signing out, profile changes, task actions.
  - They also go out at once when the page is hidden or closed, as a request that finishes after the page closes.
  - An edit undone within that second sends nothing.
- **Real conflicts still stop the save**, as before: you and someone else changing the same field of the same record.

### Tasks live in their own tables (Phase 4C)
- **No new database update**, but it needs schema v46 from Phase 4A. Without v46, tasks stay in the workspace snapshot as before.
- **The tasks and inquiries tables are now where tasks are kept.** The workspace snapshot no longer stores them, only their order. Every load reads the snapshot and the task rows in one database statement, so a save in between can't mix old and new. The rest of the app sees the same workspace as before, so nothing else changes.
  - The snapshot written on every save shrinks by the size of all tasks (with their comments, evidence, files and history). Saves write only the task rows that changed (Phase 4A).
  - **The switch happens by itself** on the first save after deploying: every record is written once, and the snapshot drops its tasks in the same transaction. Account-only saves never switch. If a quick save can't write the task rows, it puts the tasks back into the snapshot instead, and the next save switches again.
  - **Safety**: a load that finds no task rows while the snapshot lists some refuses to continue rather than show (and later save) an empty list. Duplicate task ids are refused before saving.
- **Going back**: set `TASKS_SOURCE=snapshot` and save once. The tasks go back into the snapshot and the tables stay up to date. Do this **before rolling back to a build older than this one**, because older builds read tasks only from the snapshot.

### Per-task versions, delta loads and choosing per task in a conflict (Phase 4B)
- **No database update.** Builds on Phase 4A (schema v46).
- **Refreshes download only what changed**: when the browser already has a copy, a refresh (automatic or Refresh now) sends a short version of every record it holds and gets back only the records that differ. One edit elsewhere means one task comes down instead of the whole workspace. Retries after a "newer changes" refusal load the same way. A server without the new route (`POST /api/store/sync`) gets the whole load, as before.
- **The browser knows what the server stored**: after a save, the server sends back what it adjusted in it (normalized dates and assignees, server-kept comments, files and history). The browser shows it at once and compares its next save with it. So the per-task check from Phase 4A now works after the browser's own saves too: someone else saving a different task no longer refuses your next save.
- **Choose per task in a save conflict**: when you and someone else changed the same field of the same task, the Save conflict box shows both versions with **Keep mine** and **Use theirs**. Your other edits are saved either way, and further clashing records are asked about one by one. A clashing setting is chosen as a whole.
  - **Download edits and reload latest** is still there.
  - A clash with an edit made while a save was going out still uses it.

### Sign-ins kept in the database (Phase 3)
- **Database update needed: schema v47** (`database/migrations/schema-v47-sessions.sql`). Run it before or after deploying. Until it is run, sign-ins stay in memory as before; the server looks for the table every ten minutes, so no restart is needed.
- **A restart or deploy no longer signs everyone out.** Sign-ins are kept in the new `app_sessions` table and loaded when the server starts, and **every server instance knows every sign-in**.
  - Each request's sign-in is read from the database when this server doesn't hold it, or hasn't checked it for a minute, and each instance re-reads the list every minute. A sign-out on one instance reaches the others within about a minute.
  - Signing a person out everywhere (account disabled, password changed or reset, removed by Internal Admin) also reaches their sessions restored after a restart.
- **Only a SHA-256 of each token is stored**, never the token itself, so a copy of the table signs no one in. Rows hold the signed-in user as the server uses it (no password hash), the 8-hour and idle limits (enforced as before), and marks such as a Seeds exception sign-in, which now also survives a restart.
- Sign-ins and sign-outs are written in order, so a quick sign-out is never undone. If the database can't be reached, sign-ins keep working from memory and are stored once it's back. Activity is written at most once a minute per session.

### Saves send and write only what changed (Phase 4A)
- **Database update needed: schema v46** (`database/migrations/schema-v46-changed-record-saves.sql`). Run it before or after deploying. Until it is run, saves work exactly as before; the server starts using it within ten minutes, without a restart.
- **Smaller saves from the browser**: a save now sends only the records that changed (and any other setting that changed) instead of the whole workspace, through the new `PATCH /api/store/changes`. Editing one task sends that task.
  - The server lays the changes on the workspace as that person sees it and runs **the same checks as before**: permissions, closing rules, Seeds fields, server-owned comments, evidence and Drive links, history and notifications.
  - **Fewer "newer changes" refusals**: each changed record carries a fingerprint of how it looked before the edit. When someone else saved in the meantime but touched different records, the save can go through straight away (the browser keeps its old version until it has fetched their changes, so nothing it holds can overwrite them). When the fingerprints don't match, the browser fetches the latest and merges as before, and a real clash still stops with the Save conflict box.
  - A reordered list is still sent whole, so order is kept. Old tabs, and a server without the new route, keep sending the whole workspace (`PUT /api/store` is unchanged).
- **Fewer database writes**: with schema v46, a save writes only the rows that changed, instead of rewriting every client, project, task, inquiry, activity, planner entry, status and setting. Users are still written whole, as they are the sign-in authority.
  - Same lock and the same "changed while saving" check as before. If a table's rows are found out of step with the workspace (written elsewhere), nothing is saved and the server saves everything once instead, which puts them right.
- Next (each its own pull request): 4B, per-task versions and loading only what changed; 4C, the tasks table becomes the source of truth.

### Tasks: repeating tasks and custom fields (Phase 2)
- **Repeating tasks**: set a task's **Repeat** in the new-task form or the task editor: every N days (optionally workdays only), weeks (on chosen weekdays), months or years, until an optional end date.
  - When it's **closed**, the next one is made automatically: same title, details, client, project, assignee, priority, estimate and custom fields; status Open; dates moved to the next occurrence; subtasks copied as Open subtasks. Comments, evidence, time entries, files and results start fresh.
  - The next due date counts from the closed task's due date and is never in the past: missed occurrences are skipped, so overdue repeats don't pile up. Monthly tasks keep their day (the 31st becomes the last day of short months).
  - Each close makes one copy, once: reopening and closing again doesn't make a second. A **Repeats** badge shows on table rows and board cards, the Activity log notes each copy, and only top-level tasks repeat.
- **Custom task fields**: Administrators add their own fields in **Settings › Workflow › Custom task fields**, such as Module, Ticket link or Story points. Types: Text, Number, Date, Choice, Checkbox and Link.
  - Fill them in the new-task form and the task editor.
  - Tick **Table column** to show a field as a column in the Tasks table.
  - Search finds their values.
  - Changes go into the task's history.
  - Removing a field hides its values without deleting them.
- **Existing logic is unchanged**: closing rules (subtasks first), statuses and Waiting on work as before. Repeating only adds the next task after a close. No database update.
### End-to-end tests with screenshots (Phase 1 of 3)
- **Playwright end-to-end tests** drive the real app in Chromium against a real database: sign-in and sign-out, Internal Admin's first sign-in, clients and projects, creating, editing, completing and archiving tasks, subtasks and the close confirmation, the Tasks board, the Action Center's Due today drill-down, trackers, adding a user, Settings › Workflow, and that every main page opens.
- **CI runs them headed** (a real browser window on a virtual display) on a fresh database for every pull request. The screenshots each test takes are **committed to the pull request** in `e2e/screenshots/`, so the PR shows what each screen looks like and they're kept in git. The report, traces and failure videos are in the run's artifact.
- Run them yourself with `npm run e2e:headed` against an empty database of your own; see `e2e/README.md`. Never against a live workspace.
- No change to the app. No database update.

### Tasks: Calendar and Timeline views, saved views, and task dependencies (Phase 1)
- **Four views of the same filtered list**: Table and Board as before, plus **Calendar** and **Timeline**. The filters, Active/Archived and the Seeds folder apply to all four.
  - **Calendar**: a month grid of tasks on their due date, or follow-up date ("Show by"). Overdue open work is marked, closed work is muted, and blocked tasks show a lock. Shows 3 a day with "+N more"; click a task to open it.
  - **Timeline**: a bar per task from its start date to its due date (◆ when it has only one), subtasks under their task, a today line, and Days/Weeks zoom. An arrow runs from each blocking task to the task it blocks. A task that starts before an open blocker is due is outlined in red.
- **Saved views**: save the current filters and layout under a name ("My overdue", "This week's due"), pick it from **View** to come back to it, update it, or delete it. They're yours only and follow you to any browser. They're kept with your Action Center layout; without schema v40, this browser keeps them.
- **Task dependencies**: the task editor has a **Dependencies** section. Add the tasks that block this one by typing a name, remove one with ×, and see which tasks this one blocks. Self-blocking and loops (A waits on B waits on A) aren't offered. Open tasks with open blockers show **Blocked by …** in the table and on board cards. Changes are in the task's history.
- **Existing logic is unchanged**: dependencies show where work is held up but don't stop status changes or closing. Statuses, Waiting on, subtasks and closing rules work as before.
- No database update.
### Action Center: click a number to see what's behind it
- **Count tiles open their list.** Click a tile (Needs attention, Overdue, Due today, Waiting on Developer or Client, Inquiries, or your own Reports-filter counts) to see exactly the tasks it counted: Task, Client, Project, Status, Due, Follow-up and Assignee. Late dates are marked.
- **Activities** lists today's meetings, tracker activities and follow-ups; **Unsent time** lists your time entries not yet sent to Seeds, with their tasks.
- **Report widgets drill down.** Click a bar, column, point, pie slice or summary-table row to see the records in that group ("Other" lists the groups not drawn on their own); click a metric to see all its records. Works for your own widgets and ones pinned from Reports. SQL widgets aren't clickable.
- The list has **search**, **sorting** by any column, **click a task to open it**, and **Export CSV** (everything listed, even past the first 300 shown).
- **Open in Tasks** appears where the Tasks page's filters can show the same list: Overdue, Waiting on Developer and Waiting on Client.
- Tiles and widgets don't open while you're customizing the layout.

### Trackers: cell comments sync with the Google Sheet or Excel file
- **Google Sheet → tracker**: on every sync, each comment and reply on a cell of the synced tab shows on the matching tracker cell (corner and tooltip, labelled "Google Sheet"), and in the row's Comments, read-only. Edits and deletes in the Sheet follow on the next sync; resolved threads are hidden.
- **Tracker → Google Sheet**: a comment written on a cell of a row that came from the Sheet is posted to that cell in the Sheet, as a reply when the cell has an open thread. It is posted by the Google account that connected the Sheet, with the writer's name in front ("Phillip: retest Monday"). Editing or deleting it in the tracker changes it in the Sheet too. It is sent right away, and retried on the next sync when Google can't be reached; the connection needs permission to edit Sheets.
- Comments written on a Task or Subtask cell (saved in the task) are sent to the Sheet the same way.
- **Excel files**: comments and notes come to the tracker; nothing is written to the file.
- A Sheet comment on a cell with a Task or Subtask is also added once to that task's Comments ("Ana in the Google Sheet: …").
- Comments on rows or columns the tracker doesn't follow stay in the Sheet. The sync summary counts new comments.
- No database update needed. Needs Phase 1 (cell comments).

### Trackers: comments on a cell, like Google Sheets
- **Right-click a cell › comment box**, or press **Ctrl+Alt+M** on the selected cell. A cell with comments shows an orange **corner**; **hover** it to read them in a tooltip (the latest four, with how many earlier).
- **A cell with a Task or Subtask** (its chip shows in the cell, or the row's Task in the first column) talks in that task's Comments: what you write on the cell is saved as a comment on the task, and the tooltip shows the task's comments. One conversation, kept in Tasks.
- **Any other cell** keeps its comments in the tracker. @mentions notify people, as in row comments, and each one shows in the row's Comments panel tagged with its column ("on Status"), where your own can be edited or deleted.
- A cell that had its own comments before a task was linked keeps them; the tooltip shows both.
- Comments stay in the tracker: they are not written to a connected Google Sheet. People who can only view a tracker can read comments but not add them.
- No database update needed.

### GIT Tracker, part 3: add Work Hub tickets to a GIT Tracker
- **Add to GIT Tracker** (Work Hub › open a GitLab or GitHub ticket › GIT Trackers): pick a GIT Tracker and the ticket's rows, Tasks and Subtasks are made from the tracker's GIT template, under the Client and Project its repository is mapped to. The panel says where the work will go first. If the repository isn't mapped yet, it says so and points to Settings › Integrations › Repository mapping instead of adding.
- Each ticket shows the GIT Trackers it's in and how adding went: **Added · 3 Tasks**, or **Failed** with the reason and a **Retry** button. A ticket is in a GIT Tracker once, however often you click.
- Retry only makes what's still missing: every row and Task has a fixed id for that ticket, so nothing is made twice.
- **Tickets** in a GIT Tracker: every ticket added, with its Client › Project, who added it, and its status, with Retry and a remove button. Removing a ticket deletes the rows it made; its Tasks stay in Tasks.
- **Client filter** in the Tickets list: picking a client also narrows the grid to that client's ticket rows.
- With per-person visibility on, people see only the tickets, and ticket rows, of clients they can see.
- New Tasks are assigned to the person who added the ticket, when they're an Administrator or Contributor.
- No new database update: uses v42 from part 1.

### Work Hub: due dates show again
- Tickets with a due date showed **Due Invalid Date** in Work Hub. The database sends the date with a time attached, which the label could not read; only the day is used now, so it shows "Due in 3 days", "Overdue by 2 days" or the date. The ticket's details show the day too.

### Sign-in: Continue with Google works again after Change
- After a Google sign-in was refused (for example for a wrong account), going back with **Change** and continuing left the Google button dead. Google's sign-in library was being set up again each time the step opened, which Google warns can break it. It is now set up once per page, and each Google button (the sign-in page, Send to Seeds) takes the answer while it is on screen.
- **Change** also clears the previous account's error, so the new account starts clean.

### Seeds sign-in: no automatic pass for Administrators; Internal Admin exceptions instead
- **Database update needed: schema v43** (`database/migrations/schema-v43-seeds-exemptions.sql`). Run it before deploying.
- Once Seeds is on, every sign-in needs the person's email in Seeds' active-employee directory. Administrators were always let in; now they need Seeds like everyone else.
- **Seeds exception** (Internal Admin › a user › Access › Seeds: *Can sign in with a password without Seeds*): lets that one user sign in with their **password** when Seeds does not list them, for example after Seeds removed them or when their Seeds email differs. **Sign in with Google always needs Seeds.** The exception has no end date; turning it off sends that person's open sessions back to the Seeds check from their next request. Only Internal Admin can set it.
- So nobody is locked out, the first run of schema v43 gives an exception to each Administrator who is not in their account's Seeds directory at that moment. Until v43 is run, Administrators keep the old automatic pass and the Internal Admin switch says the update is needed.
- A disabled or deleted user still cannot sign in, exception or not.

### Sign-in: account first, and Internal Admin on its own page
- Sign-in is now two steps, because the same email can be a user in several accounts:
  - **Step 1, Account.** Type the account and press Continue.
  - **Step 2, slides in.** It shows "Signing in to *account* · Change", then **User and password**, or **Continue with Google**. Google signs in only to a user of that account, so there's no more "choose an account" after Google.
- Step 1 checks nothing, so it never hints whether an account exists. A wrong account, user or password all get the same answer: "Incorrect account, user, or password." For Google, a wrong account gets the same answer as an email that isn't a user there.
- Remember me opens straight on step 2.
- **Internal Admin signs in only at `/internal_admin`**, with user and password (no account, no Google). On the workspace sign-in, the Internal Admin account is just an incorrect account. Failed attempts are still counted and limited.

### GIT Tracker, part 2: GIT Trackers, GIT templates and repository mapping
- **GIT templates** (Trackers › Templates › New GIT template): the columns, plus the rows each GitLab or GitHub ticket adds (for example Ticket, Development and QA). Each row makes a Task, a Subtask under another row's Task, or nothing. Its cells, title, description and due date are filled from the ticket, and conditions can limit when it applies (for example only tickets labelled `bug`). Optional column rules add a Subtask per Task row for a column. The editor checks the rules as you type, the same way the server does, and **Try it with an example ticket** shows what one ticket would make. A new GIT template starts as Ticket (Task) with Development and QA Subtasks.
- **GIT Trackers** (New tracker › GIT Tracker): made from a GIT template, with no Client or Project of their own. Each ticket's work goes under the Client and Project its repository is mapped to. Everyone with Trackers sees them. They show a GIT badge, and the list can be filtered by kind. They don't import, follow or make a Google Sheet, don't add Seeds projects as rows, and don't make tasks from rows and checkboxes. Adding tickets from Work Hub comes in part 3.
- **Repository mapping** (Settings › Integrations, Administrators): which Client and Project each GitLab or GitHub repository's tickets belong to, for the whole workspace. A repository is looked up with the Administrator's own connection and kept by its id, so it stays mapped if renamed. Changing a mapping keeps the old one for history and does not move work already made. People's own Work Hub repository settings are offered as suggestions. Others see the mappings of the clients they can see.
- GitLab sync now stores each ticket's repository id (GitLab's project id). Before the v42 database update it saves tickets without it, as before.
- Needs the v42 database update from part 1 (`database/migrations/schema-v42-git-tracker.sql`). Until it is run, GIT templates and Trackers say so instead of failing.

### Long lists are searched, short ones stay dropdowns
- Every dropdown in the app with more than 10 choices (projects, clients, people, Seeds tasks, columns…) now opens a search list instead of a long scrolling list: type part of a name to narrow it, arrow keys to move, Enter to pick, Escape to go back. Typing a letter on a focused dropdown opens the search with that letter. Groups stay as headings, and choices that cannot be picked are greyed out.
- The other way round, a search box with 10 choices or fewer (such as Client when there are only a few) is now a plain dropdown.
- Phones and tablets keep their own list, which is already easy to scroll with a finger.

### Edit task: type to find the project
- The Project field in New task and Edit task is now a search box: type part of the project name, its contract number or its client, instead of scrolling a long list. Projects are A to Z, grouped From Seeds / Before Seeds once Seeds is on, with the contract number and client shown beside each. A task's current project stays listed even if it is completed.

### Menus and pickers are solid everywhere
- Some menus (a column's options, a row's task picker) could still show the grid through them. When a menu could not find its place in the app it was drawn on the bare page, where the theme's colours are not set. Menus now carry the theme's colours themselves, and fall back to the tracker page, so they are solid in every interface mode.

### Trackers: a Project column, and Set project for many rows
- A Text column can now show **the row's project** (Edit column › Row's project › Show the row's project). Each row shows its task's project as a chip. Click it to move the task, with its subtasks, to another of the tracker's projects; the menu is typed (project, contract number or client), marks the ★ default and completed projects, and has "Link another project to this tracker…".
- A row with no task yet shows, as a dashed *auto* chip, where its task will go (its Contract number, else the ★ default). Picking a project there opens the row's task picker ready to create the task in that project. Completed projects keep their tasks but take no new ones, so they can only be picked for rows that already have a task.
- A row whose task is a subtask shows its project locked: a subtask follows its task.
- Select rows and use **Set project** to move their tasks at once; it says how many tasks and subtasks move, and which rows are skipped (no task yet, subtasks, already there).
- Moving a task gives it the project's own client (its Seeds parent) when the project has one, and keeps its client under a project shared by several clients. A Seeds task (Go Live, Meetings…) stays only if the new project has it. The Contract number column follows the task's new project.
- The Project column keeps the project's name in its cell, so search, filters and sorting work; it is not typed into or set with Set value. It is not written to a linked Google Sheet unless you map it to a Sheet column.
- New columns now keep the Contract number setting when it is ticked while adding them (before, it was only saved when editing a column).

### Tasks keep their client under projects that work for several clients
- A Seeds sync set every task's client to its Seeds project's client. For a project with no client of its own (such as BXI C# Migration Project) that meant no client, so every sync took the client off its tasks: tasks made by a tracker for EMPERADOR DISTILLERS ended up as "General / no client". A sync now leaves the client of such tasks alone.
- Repair: when someone who can edit a tracker opens it, its tasks (and their subtasks) that have no client, under a project with no client of its own, get the tracker's client, if the tracker has exactly one. Nothing is guessed for a tracker with several clients.
- Edit task: a task with no client, under a project with no client of its own, can now be given one, once. Otherwise the client stays locked as before.

### Action Center: the Log time form looks like the app's other forms
- Log time from the calendar now uses the standard form layout: padding inside the dialog, the usual field styles, project, client, Seeds task and remarks across, date and duration side by side, and Cancel / Log time in the usual place.

### Action Center: log time straight from a Google Calendar event
- Each event in the Google Calendar panel has **Log time**: no task needed. The form starts from the event (its date, its length in 15-minute steps, its title as the remarks); pick the Seeds project (typed), and the client when the project has none of its own, then the Seeds task and product as Seeds requires.
- The time is kept with the event, shows on its card as Not sent or In Seeds, and goes to Seeds with your other time (Send to Seeds there, or on the Seeds page). One entry per event, so a meeting is not logged twice; remove it to log it again, until it is in Seeds.
- It is yours only: it never leaves the server with the shared workspace, and it is not in task time totals or reports.

### Clients and Projects: a page at a time
- Seeds › Clients and Seeds › Projects show 5, 20 or 50 per page (20 to start), with Previous, Next and "Showing 1–20 of 115 clients". The size is kept in this browser for each list; a new search, filter or sort goes back to the first page.

### Seeds: every Seeds client comes in
- A sync read all of Seeds' clients (parents) but kept only those of projects someone here is a member of. A client that is only picked on time entries, such as EMPERADOR DISTILLERS, INC. on a shared project, never came in. Every Seeds client is now kept, linked by Seeds id, renamed and closed as in Seeds. A client already closed in Seeds is not added.

### Seeds: reading every page of Seeds' lists, and showing how they were read
- The sync now finds Seeds' next-page marker in more places (a cursor in the answer, its meta or pagination, or a next-page link). A marker it missed made it stop after the first 100 records, so clients such as EMPERADOR DISTILLERS, INC. never arrived.
- Settings › Integrations › Seeds › Fields Seeds sent › **paging** shows how many records each list returned and over how many pages. When a page came back full with no marker found, it also shows the names in Seeds' answer (never values), so the paging can be checked.

### Deploys: the new build number is built even while another build runs
- After a merge, Northflank's free plan was often still building the merge itself, so it refused (409, one build at a time) to build the commit with the new build number. The app then kept showing the older number. The request now asks again every 30 seconds, for up to 15 minutes, until Northflank takes it.

### Seeds: projects that work for several clients
- A Seeds project with no client of its own (Seeds lets each time entry name the parent, for example an internal migration project) now shows its members every Seeds client by name, so a task under it can say whose work it is. Only names: other clients' contacts, notes and work stay closed.
- Time on such a project is sent to Seeds with the task's client as the parent. Before, it always went with Seeds' default parent for the project. A project with its own client still always uses that client.

### Heads-ups: a dismissed heads-up stays dismissed
- A heads-up closed with its X came back as new: the dismissal was forgotten as soon as one check did not list it, which happened whenever another heads-up took its place in the top few or a source (such as Gmail) could not be read. Dismissals are now kept for 30 days, until the heads-up gets worse (for example a warning that turns urgent), whatever one check returns.
- Dismissed heads-ups no longer hold a place: the server sends them all, and the page takes out what you dismissed before keeping three of a kind and eight in all, so the next ones show instead.

### Trackers: the Allow reading Excel files button shows again
- Linking an Excel (.xlsx) file kept in Google Drive showed only "Allow reading Excel files in Google Drive first" with no way to allow it. The screen never received the server's Excel flag, so the **Allow reading Excel files** notice stayed hidden. It now shows, on opening the link, reading the tab and connecting. Excel files are still followed read only, never two-way.

### CI: fewer GitHub Actions minutes
- The Build workflow runs on pull requests and on main, not on every branch push too, so a pull request's push no longer runs it twice. A newer push cancels the older run.
- Build, Biome and tests are now one job, with the npm cache: one install, and one rounded-up minute instead of two.
### Trackers: option lists are no longer covered by the column headers
- A cell's option list (Lessor, Status, a person…) opening upward was drawn under the sticky column header row, which hid some options. Floating panels (cell pickers, toolbar menus) are now drawn above the page, or inside the open dialog, so no part of the grid can cover them.

### Trackers: import into completed projects, chosen by typing
- Importing (CSV, paste or a linked Google Sheet) into a new tracker now takes several projects, found by typing the name or contract number, instead of a long list. Projects completed in Seeds can be chosen too, so Sheets of finished work can be linked.
- Choose the project first: its client is added to the tracker and picked for the new tasks.
- Importing into an existing tracker: the tasks' project is also typed, and any project, completed included, can be chosen.
- The imported tasks go under the default project even when it is completed. Rows added later still get no new tasks in a completed project.

### Trackers: a ticked box's subtask is done, also right after an import
- Importing rows (or a Google Sheet) with **ticked checkboxes** made the subtasks for those boxes **Open**: a tick only completed its subtask when it changed, and these boxes were ticked before their subtasks existed. Now a subtask made for a ticked box is **completed (Done, with its resolved date) as it is made**, the same as ticking it.
- **Trackers imported before this fix** are put right when an editor next opens them: every subtask in a ticked box that is still open is completed, once. It only completes, never reopens.

### Trackers: Sheet columns with no header are caught on step 2
- A Google Sheet column whose header cell (row 1) is blank was shown as “Column N” and could be chosen as the Task name. A synced tracker follows columns by their header, so connecting failed at the end with “The key column … is no longer in the Sheet”. Now, on a Sheet kept in sync, such columns are marked **No header in the Sheet**, start as **Leave out**, can't be the Task name or a Subtask, and the first named column is the default Task name. The note says what to do: add a header in row 1, or untick **Keep in sync** to copy the rows once (a copy has no such limit).
- The sync's own message now says “task name column” and points to row 1 of the Sheet.
- **Going back to step 1 and on again keeps your step 2 choices** (Leave out, Task name, Subtask) when the Sheet, tab and sync setting are the same. Before, every header was reset, so a column you had left out came back.
- **A new tracker is removed again if its Sheet can't be connected**, so retrying doesn't leave an empty copy behind.
- “Column N” for a header with no name now counts the columns the import keeps (completely empty Sheet columns are dropped), so the warning always marks the right column.

### Trackers: Roll-up stays readable over a wallpaper
- The Roll-up's tables were see-through, so a bright wallpaper theme washed out the site links, status and due badges. The tables now use the theme's solid surface, and each tracker's name and progress line sits on a soft bar, the same as the breadcrumb and legend. Works with every theme and interface mode.

### DRF: DocHub no longer asks again for the client, project and task
- In **DocHub signature preparation** on a DRF, **Link to client**, **Filter by project** and **Existing task or subtask** are gone: they were the same choice as the Project and Task or subtask in **2. Linked email**. A line shows what the draft is linked to (client · project · task), or says to choose the project and task in step 2.
- People without Work Hub (no step 2 picker) still choose them in the DocHub section. Sign-Off is unchanged.

### Trackers: importing in three steps
- **Importing rows and linking a Google Sheet are now one flow of three steps**, the same for a CSV file, pasted cells and a Google Sheet:
  1. **Your data**: choose a CSV file, paste cells, or pick a Google Sheet. For a Sheet, one switch: **keep the tracker in sync** (as before), or copy the rows once.
  2. **Pick your headers**: mark each header as the **Task name**, a **Subtask** (every task gets one, named after the header and linked to its cell), **Info**, or **Leave out**. A preview shows the first task with its subtasks, and the totals (for example 42 tasks · 168 subtasks). Checkbox headers are marked as suggested subtasks; one click makes them subtasks, and nothing is ticked for you. Column names, types and existing columns are under **Advanced**.
  3. **Where it goes**: the tracker's name, clients, project and privacy (for a new tracker), and the client and project of the new tasks, asked once.
- **The tasks and subtasks are then created at once**, by the same review as before, from the choices made: a task for each row with a task name, the rows under it as its subtasks, and a subtask for each chosen header. Tick **Review row by row first** to see and adjust the list before anything is created, as before.
- What is created does not change: the same rows, columns, tasks, subtasks, cell links and Sheet sync. The "Create tasks" review is now one shared, tested function.

### GIT Tracker, part 1: database and template rules (nothing visible yet)
- Groundwork for **GIT Tracker**, a tracker type that turns GitLab and GitHub tickets you add from Work Hub into rows, Tasks and Subtasks. Nothing in the app changes yet: screens and actions come in the next parts.
- **Template rules** (shared by the editor and the server): a GIT template lists the rows one ticket adds (e.g. Analysis, Dev, QA), when each row applies, and whether it makes a Task, a Subtask under another row's Task, or nothing. Column rules add a Subtask per Task row (e.g. a QA retest box). Titles, descriptions and due dates are filled from the ticket and the row, such as `#{ticket.number} {ticket.title}`. A template with mistakes is refused with each one in plain words. One ticket makes at most 60 Tasks and Subtasks.
- **Issue links** are read strictly: GitHub issue pages and GitLab issue pages on your own GitLab only. Pull requests, merge requests and other pages are refused.
- Work for a ticket gets stable ids, so retrying after a failure never makes a second copy.
- **Needs database migration v42** (`schema-v42-git-tracker.sql`): a tracker and template type (existing ones stay Standard and behave as before), repository mappings per workspace, tickets added to GIT Trackers with their generation status, and the work each one made. A ticket can be in one GIT Tracker once, enforced by the database.
### Action Center: SQL widgets from every Data explorer table, and Jarvis
- **SQL widget** (Customize › Add): a widget of your own from any Data explorer table: tasks, time entries, clients, projects, activities, the activity log, people, Work Hub messages and every tracker. Write the SQL, **build it without SQL** (the Data explorer's builder), or **Ask Jarvis** to write, change, fix or explain it. Show it as a table, chart or number; it runs in your browser each time the Action Center opens.
- **Build with Jarvis** (Customize › Add): describe what you want to see, and Jarvis plans the widgets, runs them, and adds them to your Action Center (tables full width, with optional analyst notes).
- **Pinned SQL widgets now show their result** on the Action Center, with their report's filters, instead of "open the report to see it".
- Same rules as Reports: Administrators and people given Data explorer write SQL and query the whole account; everyone else sees the SQL widgets they have (for example from a role's starting layout) on their own work and can move, resize or remove them, but not add or change SQL. The server enforces this when a layout is saved.
- The Data explorer's builder is now one shared piece, used by the Data explorer, report SQL widgets and the Action Center. No database change.

### Email threads: newest first, quoted text folded
- Work Hub shows a conversation **newest first**: the latest reply is on top and marked **Latest**, and **Load older messages** brings in earlier ones.
- Each message shows only what was new in it. The earlier emails it quotes ("On …, … wrote:" and "> …" lines, or Outlook's "From / Sent" header) fold under **Show quoted text**. The same applies to the linked email beside the DRF.
- Reply by email still answers the latest message from someone else.

### Tour: Action Center customizing, Jarvis in Reports, GitLab
- New step **Make the Action Center yours**: Customize, count tiles, your own widgets and pinned report widgets, and the new built-in widgets (My time this week, Follow-ups due, Recent tracker changes, Quick links and note).
- New step **Jarvis in Reports**: Build with Jarvis, analyst notes, and Ask Jarvis in Data explorer. Shown to people with Reports and the AI BA Assistant who can make changes.
- The GitLab step now says tickets come from every project (created, assigned or commented) with the new filters; the Reports and AI steps mention pinning and Jarvis.

### Jarvis in Reports: write SQL, and build whole reports
- **Data explorer → Ask Jarvis:** type a question in plain words and Jarvis writes the SQL, puts it in the editor and runs it. If it fails, Jarvis fixes it once by itself.
  - **Change current query:** tick it and say what to change ("only SM Prime", "group by project", "add a total").
  - **Explain:** what the query in the editor does, in plain words.
  - **Fix with Jarvis:** shown when a query fails; rewrites it and says what was wrong.
- **Reports → Build with Jarvis:** describe the report and Jarvis plans it like a data analyst: headline numbers, charts (pie, bar, column, line) and detail tables, each a SQL widget. Every query runs in your browser and failing ones are fixed or left out. Change the plan in words, rename it, then **Create report** — it opens like any report you can edit.
  - **Add analyst notes** (optional): a "What this shows" section of findings at the top. This is the only step that sends results to the AI (up to 40 rows per widget).
- Jarvis only gets table and column names to write SQL; rows stay in your browser. Every query it writes is checked to be one read-only SELECT or WITH statement.
- Needs the AI BA Assistant turned on and the Reports page; building reports also needs the right to write SQL (Administrator or Data explorer).
- No database migration.

### Work Hub GitLab: your tickets from every project, with more details and filters
- **Every project:** GitLab tickets now come from every project you can see, not only the ones picked in settings. Work Hub pulls only tickets **you're part of**: ones you created, ones assigned to you, and ones you **commented on** (found from your comments in the last 90 days). Nothing else is pulled. Open tickets have no age limit; closed ones updated in the last 30 days are included, as before.
- If you're unassigned from a ticket you didn't create or comment on, it leaves your list at the next sync.
- Picking projects in **My GitLab settings** is now optional: it only maps a project to a client and project, to prefill task creation.
- **New view:** Commented by me.
- **More details** on each ticket, when GitLab has them: due date (overdue in red, due within a week in amber), priority and severity (from labels like `priority::high` or `P1`), type, iteration, weight, time spent vs estimate, checklist progress, linked merge requests, confidential, and when and by whom it was closed.
- **New filters:** project (from your own tickets), label and milestone lists, due date (overdue, next 7 days, has one, none), sort by due date, and **Clear filters**.
- **Needs database migration v41** (`schema-v41-gitlab-involvement.sql`). Until it's run, GitLab sync and the ticket list say so.
### Action Center: four new widgets
Add them under **Customize → Add**.
- **My time this week:** hours you logged each day (Monday to Sunday) against your **weekly target, 40 hours unless you change it** (Target button; it's kept with your layout, so it's yours alone). Working days show the daily share (8 hours for 40) as a dashed line; days that meet it are filled in. Says how many entries are still to send to Seeds, with a **Send to Seeds** button.
- **Follow-ups due:** open work to follow up today or earlier, oldest first. Tick one to mark the follow-up done (it clears the follow-up date, the same as the task's own field). Follows the Action Center's work view.
- **Recent tracker changes:** edits, comments, task links and automation runs on the trackers you can open, newest first; click one to open the row. Secret values, reveals and snoozes are never listed.
- **Quick links and note:** your own links (web addresses only) and a short note, only for you.
- No database migration.

### Action Center: build your own widgets, and pin widgets from Reports
- **Customize → Build your own widget** opens the Reports builder on the Action Center: choose the data (tasks, time, activities, events or a tracker), filters, grouping and measure, and show it as a number, bar, column, line or pie chart, table or timeline. A live preview shows your own data. Add as many as you like; each has **Edit widget** while customizing.
- **Pin to Action Center** (pin button on each widget of a saved report): the widget appears at the end of your Action Center and **follows the report**, so editing it in the report changes it there too, with the report's own filters. **Open report** goes straight to it. If the report is deleted or no longer shared with you, the widget says so and offers to remove itself.
- Both need the Reports page. They read only what you can see, the same as Reports. Pinning needs schema v40 (`user_preferences`).
- No new database migration.

### Action Center: count tiles you choose and build
- **Customize → Edit tiles** on the counts strip: tick which built-in tiles show and put them in order. Built-in counts: Needs attention, Waiting on developer, **Waiting on client**, **Overdue**, **Due today**, Activities today, Open inquiries and **Time not sent to Seeds**.
- **Rename** any tile and give it a **colour**.
- **Add your own count:** tasks with up to three filters (the same filters as Reports, for example *Priority is High* and *Waiting on is Client*), optionally only tasks assigned to you and with or without done tasks. Choose the small line under the number: how many are overdue, how many clients, or nothing.
- Up to eight tiles. Saved with your layout; an Administrator can save tiles as part of a role's starting layout. Without changes, the strip shows the same four tiles as before.
- No database migration.

### Trackers: roll-up across rollouts
- **Roll-up** (button on the Trackers page, at `/trackers/rollup`): every Site rollout tracker you can open, in one list. You can also choose your own set of trackers; the choice is kept in your browser. A tracker can take part when it has a Status or a Go-live column.
- Trackers are lined up by four columns, matched by name: **Site**, **Status**, **Go-live** and **Owner**. With no Owner column, the owner is whoever the row's task is assigned to.
- **Summary tiles:** total, live, due in 14 days, overdue and blocked. Click a tile to filter by it. **Filters:** search, client, status, owner and a go-live range. **Group** by tracker or client, each group with a progress bar (rows live). **Export CSV** of what you see.
- **Edit in place:** Status, Go-live and a Person owner can be changed right in the list. The change is saved to the row's own tracker, so its history, linked task, connected Sheet and automations follow, the same as an edit made there. Click a site to open it in its tracker; Back returns to the roll-up.
- Nothing is copied. Rows are read live, only trackers you can open are shown, and only the four columns are sent (never Secret values).
- **Action Center widget "Rollouts due this week"**: rows going live in the next seven days, plus overdue ones, using your roll-up choice. Add it under Customize.
- No database migration.

### Trackers: when → then automations
- **Automations** (button beside Reminders): small rules the tracker runs on the server right after a row is saved from the app. **When** a row is added, or a column changes (to anything, or to one value), **and if** up to two conditions hold, **then** up to three actions: **set** a column (a date can be set to *today*), **create its task** (on trackers that don't make tasks by themselves; assigned to the row's person or whoever saved), **notify** people (named, or the row's Person column), or **add a comment**.
- Examples: *Status changes to Live → set Done date to today and tick Signed off*; *A row is added → create its task for the row's Owner*; *Status changes to Blocked → notify the PM and add a comment*.
- A change made by an automation never starts another automation, so rules can't set each other off. Automations never delete anything and never set a cell that comes from the Google Sheet. Imports of more than 20 rows are left alone.
- After a save, a notice says what ran; the row on screen already shows the result. Each run is in the row's History ("ran an automation"), and the dialog shows the **Recent runs** log with what was done and what was skipped and why.
- A failed automation never fails the save. No database migration: automations are kept with the tracker's shared view settings.

### Trackers: date reminders
- **Reminders** (button beside Highlight rules): a tracker reminds people about its rows' dates. Each reminder is **N days before**, **on the day of**, or **every working day after** a Date column, with an optional condition, for example *3 days before Go-live, if Status is not Live*. It goes to the people in a Person column of the row, people you name, and/or the tracker's creator.
- Checked once every morning after **8:00 AM** business time (the `FOLLOW_UP_TIME_ZONE`, Asia/Manila by default). Plain comparisons, no AI. Each reminder becomes a bell notification ("Festival Mall: Go-live in 3 days"); clicking it opens the row.
- At most one notification per reminder, row and person a day, even across restarts. Only people who are active and can see the tracker are reminded. A reminder stops by itself once its condition no longer holds (the row went Live, the date moved).
- **Snooze:** the clock button on a reminder notification snoozes that row's reminder for a day, for you only.
- No database migration: reminders are kept with the tracker's shared view settings, snoozes with its history records.

### Trackers: dependencies on the Timeline
- The **Predecessor** column now links rows on the Timeline. Type the WBS (or the name) of the row it waits for: `1.2`, several with `&` (`2.2 & 2.3`), and a gap in working days with `+2d`. Arrows run from the end of one bar to the start of the next.
- **Critical path:** the chain of linked rows that decides the last end date is outlined in the accent colour. A slip anywhere on it moves the end.
- **Moving a bar with rows after it:** if the rows that wait for it would now start too early, a box shows which ones would move and the new last end date. Choose **Move all**, **Move only this row**, or **Cancel**. Rows are only pushed later, keep their length in working days, and skip weekends; a row with room to spare stays.
- A row that starts before a row it waits for is finished is outlined red with a dashed arrow. A Predecessor that matches no row is reported under the chart.
- The Predecessor text stays as typed, so links travel to a connected Google Sheet as before. The Project timeline template already has WBS and Predecessor columns. No database migration.

### Trackers: Board and Calendar views
- The layout switch now reads **Grid · Board · Calendar · Timeline**. Search, filters and highlight colours apply in every view; your choice is remembered per tracker on your device.
- **Board:** each row is a card, in columns by a Choice or Person column (Status by default; change it with **Columns by**). Drag a card to another column to change that value: it saves the same way as editing the cell, so history, the linked task and the Google Sheet follow. Click a card to open the row.
- **Calendar:** rows on a month or week by a Date column (Go-live or due date by default; change it with **Dates from**). Drag a row to another day to change its date. Rows without a date wait below the calendar to be dragged on. The **+** on a day adds a row with that date.
- Rows whose value comes from a one-way Google Sheet can't be dragged, and say why.
- No database migration.

### Trackers: highlight rules
- **Highlight rules** (button beside Colour by status): rows colour themselves from their values. A rule is "When <column> <comparison> <value>", with up to three conditions joined by "and", and a colour. Example: *Go-live is before today and Status is not Live → red*.
- Date columns get three extra comparisons: **is before today**, **is today**, and **is within the next N days**. Linked-task columns (status, due date, owner) can be used too.
- Rules are checked top to bottom; the first that matches colours the row. A colour set by hand on a row still wins, and a rule wins over Colour by status. A rule can be switched off without deleting it.
- The footer explains each active rule's colour. Rules are shared with everyone on the tracker and colour the Timeline too.
- Plain comparisons, re-checked as rows change: no AI, nothing extra on the server. No database migration.

### Trackers: comments and @mentions on rows
- Open a row: a **Comments** card sits above History. Write a comment; type **@** to mention someone who can see the tracker (arrow keys and Enter pick a name). Ctrl+Enter posts.
- The people you mention get a notification in the bell: "<you> mentioned you in <tracker>", with the row's name and the start of the comment. Clicking it opens the tracker at that row.
- Your own comments can be edited (marked "edited") or deleted; Administrators can delete any comment. Viewers can read but not comment.
- Rows with comments show a small count beside the row number in the grid.
- Comments stay in the app: they are not written to a connected Google Sheet, and they are not mixed into the row's History.
- No database migration: comments are kept with the tracker's history records.

### Trackers: bulk edit, totals for every column, progress
- **Bulk edit:** select rows, then **Set value** in the selection bar. Pick a column (Choice, Person, Checkbox, Date, Text or Number) and a value. Before anything is saved you see how many rows will change, how many already have the value, and how many are skipped because that column comes from the Google Sheet. Each row is saved the same way as editing its cell by hand, so its history, linked task and the Sheet follow. **Undo** in the notice puts the old values back.
- **Totals row for every column:** click a cell in the totals row to pick a total. Numbers: sum, average, smallest, largest. Choice, Person and task columns: count by value ("3 Not started · 2 Live"). Dates: earliest – latest. Checkboxes: ticked and %. Any column: filled or empty. Totals count only the rows shown after search and filters, and are shared with everyone on the tracker. The old SUM setting keeps working.
- **Progress:** a tracker with a "done when its tasks are done" column, or a Status column with an option like Done, Completed or Live, shows how many rows are done: in the tracker's footer, and as a bar on its tile in the tracker list and folders.
- No database migration.

### Action Center: choose your own widgets
- **Customize** (top right of the Action Center) lets each person pick their widgets, drag them into order (or use the arrows), choose half or full width, and hide what they don't use. Save keeps it; Cancel puts it back.
- Two new widgets: **Work Hub emails** (your latest client emails, unread first; click one to open it in Work Hub) and **Awaiting signature** (DocHub documents still out for signing, who hasn't signed yet, oldest first).
- **Starting layouts per role:** an Administrator arranges the page, then saves it as the starting layout for a role (QA, Support, PM…). People with that role who haven't made their own layout get it. Anyone can go back to their role's layout.
- Widgets for pages a person can't open (the assistant, Work Hub, Documents) are left out for them automatically.
- Without changes, the page looks as it did. The **Work view** picker moved to the top, next to Customize, so it stays when Activities is hidden.
- **Database:** run `database/migrations/schema-v40-user-preferences.sql` so layouts follow people across browsers and devices. Until then, each person's layout is kept in their browser, and role layouts still work.

### Pick the project first: DRF and Work Hub
- **DRF → Linked email:** the **Client** picker is now **Project**. Type a project, a client name or a contract number. The project brings its client, lists its tasks and subtasks, and fills the **Contract Number** from Seeds right away, even before a task is chosen.
- A task chosen elsewhere (in DocHub or by the assistant) sets the project picker to that task's project. Choosing another project lets go of a task from a different project.
- **DocHub panel:** picking a project in **Filter by project** sets its client; picking another client lets go of a project from a different client.
- **Work Hub → email → New task:** **Project** now comes first and brings the client. The Client field is locked to the project's client, and is only asked for when a project has none. The task gets the right project, so a DRF made from it gets the right contract number.
- No database migration.

### DRF: the Contract Number always matches the chosen task or project
- Before, the Seeds contract number filled the field only when it was empty, so picking one task and then another kept the first task's number, and choosing a project without a task filled nothing.
- Now the field follows the selection: the chosen task's Seeds project, its parent task's project for a subtask, or the project picked in **Filter by project** when no task is chosen. Changing the selection changes the number.
- A number you type by hand is kept. If it differs from Seeds, a warning under the field shows the Seeds number with a **Use** button.
- A number the assistant drafted from an email gives way to the Seeds one, with a note of what the email said. If Seeds has no number for that project, the email's number is used.
- Under the field: **From Seeds: <project>**, or a note when Seeds has no number for the project.
- No database migration.

### Gemini: answers no longer come back empty ("The AI stopped before finishing")
- Gemini counts its thinking against the answer's token cap, and by default its thinking budget (about 8,000 tokens) is as large as the whole cap. On some questions it used it all up and returned nothing, so even "What's the latest update for Milano?" failed.
- Gemini is now asked for low thinking (about 1,000 tokens), and its cap has 2,048 extra tokens for that thinking, so the answer keeps its full room. Less thinking also means faster answers and a lower bill.
- A Gemini model that has no thinking settings is asked again without them.
- When an answer is still cut off, the server log shows the finish reason and where the tokens went (input, output, thinking).
- Applies to every AI call in the app on Gemini (assistant, morning brief, documents). No database migration.

### BA Assistant: asking it to create a task no longer ends in an error
- In Agent mode, "create a task…" or "make a task from this email" could fail: the assistant went looking for a tool to create the task, but its tools only read. It kept trying until it ran out of lookups, and the request failed.
- It is now told that creating, linking, drafting, logging and changing are never tools: they are suggestions you approve. If it still tries a made-up tool like `create_task`, it is told the tools only read and answers on the next turn, with a firmer reminder if needed.
- An answer that has suggestions but no message now shows the suggestions instead of an error.
- No database migration.

### BA Assistant: says why a request failed, and tries again
- The red "BA Assistant request failed. Check this account's provider, key…" message hid every cause. Now it says which one: the provider is busy or limiting requests (quota), the key or model was rejected, the answer took too long, or the answer came back in a form the app could not read.
- A busy, rate-limited or unreachable provider is tried once more after 2 seconds, for every AI call in the app.
- An answer in plain words instead of JSON is shown as the answer; broken JSON is asked for once more.
- A **Try again** button under the error resends the last message without adding it to the chat twice.
- The server log now names the cause (for example `BA Assistant request failed: limited (429): …`), with keys hidden, so Northflank's logs show what went wrong.
- No database migration.

### Heads-up for new Seeds projects: you choose the tracker

**No database change.**

- When the Seeds sync brings in a **new project** that is on none of your trackers, the heads-ups (the radar button) show **New Seeds project for <client>: <name>**, with its contract number.
- It comes with a button for each tracker it could go on (**Add to <tracker>**, up to three, Site rollout trackers first). One click adds the row with its task, and on a Site rollout tracker a subtask per step, exactly as the automatic switch does. Or dismiss it if it does not belong on a tracker.
- A tracker is offered when it is for the project's client, is not archived, and has a text column for the name. When no tracker fits, the sparkle button drafts a request to the BA Assistant to create one.
- The **Add new Seeds projects as rows** switch still works: a project it places automatically is not offered again. Leave the switch off on a tracker to decide project by project.
- Projects are offered for 14 days after the sync first brings them in, to people who can see the project and have Trackers. Only projects that arrive from now on are offered; projects already synced are not flagged.
- No AI and no tokens.
### BA Assistant: it learns, and remembers conversations

**No database change** (it uses the memory table from schema v38; if that migration was never run, run it now).

- **It learns from what you write.** When your message states a lasting preference ("keep answers short", "I work on Goldwing in the mornings") or a standing fact about your work, the assistant saves it as a note without being asked. The answer shows **Learned: …** with **Undo**, and learned notes are marked in the Memory panel.
- **It remembers conversations.** After each answer it keeps one line on what you asked and what was concluded. The latest ten go with your next questions, so it can pick up where you left off after **Clear chat**, in another chat, or on another computer. In Agent mode it can also look further back ("what did we decide about the Goldwing rollout?"). Up to 60 are kept.
- **Memory panel:** a **Learn from my chats** switch (on by default; off stops both learning and conversation notes), and an **Earlier conversations** list where you can forget one or all.
- **Safe by design:** a learned note must be made of your own words in that message, checked by the server, so text in an email or a tracker cell cannot be learned. Notes and conversation lines are private to you and never change the assistant's rules or what you may see.
- **Token cost:** no extra AI calls. Each question sends a few more instructions and up to ten short conversation lines, roughly 300 to 600 tokens more.

### Minimize tasks

- **A task window can be minimized**, like an email draft. The task editor has a **Minimize** button beside Close: the task goes to a dock at the bottom left of every page, and clicking it there opens it again. The email drafts keep their own dock at the bottom right.
- Up to **4** tasks can be minimized at once. Opening a minimized task while another is open minimizes that one in its place. A task opened any other way leaves the dock, and **×** on a tab takes it off without opening it.
- Minimizing keeps the task, not unsaved typing: if the task has changes you have not saved, you are asked first. (A time entry typed in Log time but not saved is not counted as a change; a running timer is never affected.)
- The dock is kept per person in this browser. With tasks minimized, the running timer chip sits just above them.
- No database change.

### Task timer

**Database change (schema v39).** Before deploying, run `database/migrations/schema-v39-task-timers.sql` on the live database (see the README, *Updating*). Until it is run, the timer is hidden and everything else works as before.

- **Time your work instead of typing it.** A task's Effort section has **Start timer**, then **Pause / Resume** and **Stop**, with a running clock. Manual Log time stays exactly as it was.
- **One timer runs at a time.** Starting another task's timer pauses the first. Timers are kept on the server, so closing the tab, refreshing or switching computers loses nothing.
- **The running timer shows on every page**, bottom left: the task, the clock, Pause and Stop. Click it to open the task.
- **Stopping never logs by itself.** The timed time is listed a day at a time (split at midnight, rounded to the nearest 15 minutes, at least 15 minutes). **Use** puts a day's time into Log time, where you pick the Seeds task, product and remarks as usual, change the hours if you like, and save. **Delete** throws a day's time away. Stopped time waiting to be logged stays as a "Time to log" reminder until you deal with it.
- **Forgotten timers:** a timer running 4 hours or more, or since an earlier day, shows a reminder on the chip and in the heads-ups. It is only a reminder: the timer keeps running until you stop it.
- Where time cannot be logged on the item (a subtask once Seeds is on, where time goes on its task), there is no timer either.

### BA Assistant: voice

- **Speak your question.** A **Speak** button beside Assess writes what you say into the question box, after anything you already typed. Nothing is sent until you press Assess, so a misheard sentence never spends tokens.
- **Hear the answers.** Each answer has a small speaker button to read it aloud (and stop), and **Read answers aloud** reads every new answer as it arrives. Markdown, links and code are left out of what is read, and long answers are read up to about 900 characters.
- **Voice language**: English (Philippines), Filipino / Taglish, or English (US), for both listening and reading. Your choices are remembered in this browser.
- It is all the browser's own speech: no AI tokens and no work on the server. Dictation works in Chrome, Edge and Safari (in Chrome and Edge the browser sends the audio to its speech service to turn it into text); where a browser has no dictation or no speech, that button is not shown. The browser asks for the microphone the first time.

### BA Assistant: one-click approvals

- **The assistant can change existing tasks, once you approve.** Ask "push my overdue tasks to Monday", "set the UAT task to High" or "move the follow-up on the config task to Friday": it prepares a **Task update** card showing each task as before → after, and **Approve & update** applies them all in one click. It covers due date, follow-up date, priority, an open status and waiting on. Closing, reopening and reassigning stay on the task, where their own checks are.
- **Heads-ups come with ready changes.** An overdue task offers **Due today / Due tomorrow / Due next Monday**; a late follow-up offers **Follow up tomorrow / next Monday** (the next working day is used, so a Friday offers Monday). One click applies it, with no AI and no tokens.
- Only tasks you may edit (your own, or any for an Administrator) are offered and changed. A task someone changed after the draft is skipped and named, not overwritten. Every change goes through the app's usual save and shows in the task's history.
- No database change.

### BA Assistant: heads-ups (the watcher)

- **A radar button beside the notification bell** shows what is at risk in your day, without being asked: a go-live within 3 days (or passed) with steps still open, an email with no reply for 2 days or more, work 3 days or more overdue, a follow-up 3 days or more late, and time entries Seeds refused.
- Each heads-up opens where the work is (the task, the email in Work Hub, the tracker row). The sparkle button puts a ready question about it in the BA Assistant; nothing is sent until you send it.
- **It uses no AI and no tokens.** The server picks the heads-ups by fixed rules from the morning brief's facts and keeps its last check for ten minutes; the page checks when it opens and about every 20 minutes while it is in view, so it is light on the server.
- Dismiss a heads-up and it stays away (in this browser) until it gets worse: a warning that turns urgent shows again. New ones since the last check are announced under the button.
- For people with the Action Center. No database change.

### BA Assistant: memory

**Database change (schema v38).** Before deploying, run `database/migrations/schema-v38-assistant-memory.sql` on the live database (see the README, *Updating*). Until it is run the assistant works as before and remembers nothing; the Memory panel says what to run.

- **The assistant remembers what you ask it to.** Say "remember that Goldwing always needs Product POS on time entries" or "from now on answer in Taglish", and it keeps a short note and uses it in later chats. Say "forget …" to drop one. The answer shows **Remembered: …** or **Forgot: …**.
- **Memory panel** (the Memory button in the chat header): see every note, add one by hand, delete any.
- Notes are private to each person, at most 40 notes of 240 characters, so they add little to the tokens of a question.
- A note is added only when your own message asks for it. Text the assistant reads (emails, tracker cells, lookups) cannot write to memory, and notes cannot change the assistant's rules or what you may see.

### BA Assistant: lighter agent mode and a token counter

- **Agent mode sends far less.** It now starts from a short overview (who you are, the dates, totals and a few of your own tasks by title) and looks the details up, instead of sending the whole workspace context on every lookup round. In the test workspace the starting context is over ten times smaller.
- Two more lookups, so nothing is lost: **recent activity** (what was done on tasks in a date range; other people's only for an Administrator) and **the calendar** (planned activities).
- **Token counter.** Every answer shows what it cost under it ("3,412 tokens · 2 AI calls"; hover for sent and received), and the composer shows the chat's total. The count is the AI provider's own; when a provider gives none it is estimated and marked "About".
- Normal mode (agent mode off) is unchanged apart from the counter.

### Morning brief summary on request

- The Action Center's morning brief no longer asks the AI by itself. A **Write my morning brief** button writes the AI summary when you want it.
- It is written at most once a day per person: asking again, Refresh, or another tab reuses today's summary and spends no tokens.
- Refresh now only counts your day again.

### BA Assistant: agent mode (beta)
- Tick **Agent mode (beta)** under the assistant's message box. Before answering, the assistant can now **look things up** on its own, a few steps at a time: search tasks, open a task (subtasks, comments, time, documents), a project (contract number, completed in Seeds, Seeds time rules), a client, what is due or overdue, time logged and not yet sent to Seeds, a tracker by name, and your own emails.
- Each answer shows **what it looked up** ("Looked up 3 things"). Everything stays approve-first: lookups only read, and actions are still drafts you approve.
- It only sees what you can open. Lookups run on the workspace already loaded for the question, so they add almost no server load; most of the time is spent waiting for the AI provider. Answers take longer (up to about a minute) and use a few AI calls each.
- Works with every provider; strongest with a top model (Claude Opus 5.5 or Fable 5.2) set for the BA Assistant in Account Settings → AI Agent Manager.

### Seeds phase 3: new Seeds projects become tracker rows
**Database update: run `database/migrations/schema-v37-tracker-seeds-rows.sql` before deploying** (it adds one column to trackers; a new database gets it from `schema.sql`). Until it is run, everything else works and the new switch says what to run.
- **Tracker details › Add new Seeds projects as rows** (shown once one of the tracker's clients comes from Seeds). When the Seeds sync brings in a new project for one of the tracker's clients (a new store, say), the tracker gets the project among its projects and a row named after it, with its contract number when the tracker has a Contract number column.
- The row's **task is made in that project**, assigned to the tracker's creator; on a Site rollout tracker each step gets its subtask, linked to its box, as when a person names a site. Subtasks take the project's Seeds task with the same name.
- Projects that were already in the app, closed in Seeds or without a client, archived trackers, and trackers that only follow a Google Sheet one way are left alone. A two-way Sheet gets the new rows too.
- New Seeds tasks change no tracker: they stay the Seeds task list on subtasks and time.
- The DRF's Contract Number already comes from the Seeds project of its task (phase 3's other part, shipped with the Seeds delta sync).

### AI: morning brief and weekly status report
**No database change.** Both use the account's BA Assistant (Account Settings › AI Agent Manager) when it is on, and work without it. Each person sees only the work they may see, and nothing is changed or sent without them.
- **Morning brief** at the top of the Action Center: your overdue work, what is due today, follow-ups, go-lives in the next week (and passed ones with steps still open), Gmail and Discord messages waiting on you, and the time you logged on the last working day (with entries not sent to Seeds yet). Every line opens where the work is: the task, the tracker row, or the message in Work Hub. Follow-ups have **Draft follow-up**, which opens the AI BA Assistant with the request written. With the BA Assistant on, a short summary of what matters most is written once a day; **Refresh** counts again and rewrites it. **Hide** keeps the brief folded in this browser.
- **Weekly status report** on each project (Projects list and the project page): an email draft of the week, **for the client** (done, coming up, what needs their input, watch-outs; no hours, notes or internal waits) or **for the team** (adds work waiting on others, hours by person and the week's project notes). The counts come from the tasks, trackers and signatures; the AI only words them, and the plain version is used when the AI is off or fails. Edit it, then **Open in email** (filed under the task you choose, to the client's address for a client report) or **Copy**. A project shared by several clients asks which client a client report is for, and holds only that client's work.
- Limits per person: 12 brief summaries an hour and 10 status reports in 10 minutes.

### Security review fixes
**No database change.**
- **Task files from Drive always download.** A file saved to a task folder (for example an email attachment that is a web page or an SVG picture) is now always sent as a download in a sandbox. Opened as a link, such a file could otherwise have run as the signed-in person. The app itself still opens these files as before.
- **AI BA Assistant limits per person:** 20 questions and 10 DRF drafts a minute. Normal use never reaches them; they stop a stuck page or script from running up the AI provider's bill.
- **Work Hub no longer stops on an inquiry without a source:** it shows *Other*.

### Code: large files split, shared helpers
**No change in how the app works, and no database change.**
- The largest files are split into parts named for their job: the tracker server routes (`server/trackers/`), the app's state (`src/app/state/`), the Work Hub message routes (`server/integrations/communications-*.ts`) and the main stylesheet (`src/styles/app/`). See [docs/architecture/REPOSITORY-STRUCTURE.md](docs/architecture/REPOSITORY-STRUCTURE.md).
- Helpers that had been copied between files now have one copy each.

### Seeds: real project fields, and completed projects
- The sync now reads Seeds' project record as Seeds actually sends it: `contractNumber`, the parent, `timeEntryRequirements` (`task`, `parent`, `product`, `remarks`) and `timeEntryDefaults`. A **Full sync** (Settings › Integrations › Seeds) fills in every linked project's contract number and time-entry rules.
- Seeds' "none" (`id: 0` on client or product) is no longer read as a product, so a required product is enforced.
- Time sent to Seeds carries the parent (client company), or Seeds' default parent when the project has no client here.
- **Projects completed in Seeds** stay on trackers (a tracker can still be on one; the picker marks it *Completed: no new tasks*), on Projects and on Tasks, and their existing work stays editable. They **take no new tasks or subtasks**: the server refuses new work in them (or moved into them), and tracker rows place new tasks in the tracker's open projects instead, or say so when there are none.
### Email: formatted signatures, like Gmail's
- The signature editor now has **fonts, sizes, bold/italic/underline, text colour, highlight, links and pictures** (a logo, up to 3 pictures of 200 KB each; wide ones are made smaller). Your existing plain signature is kept and can be formatted.
- The signature is shown **under the message as it will be sent**, with a tick box to leave it off one email. It is no longer typed into the message box.
- Emails with a signature are sent as formatted (HTML) email with a plain-text version; pictures travel inside the email, so they show in Gmail and Outlook without "download images".
- Signatures are cleaned on save and again on send: only formatting, links and embedded pictures are kept. **No database change.**

### Email: Gmail-style windows and drafts
- **New email** and **Reply** open in a window docked at the bottom right, like Gmail, instead of a full-screen dialog: you can keep working in the app while writing. Use **–** to minimize it to its title bar (click the bar to open it again), **⤢** to make it large in the middle of the screen, and **×** to discard it. Escape makes a large window normal and a normal one minimized.
- Up to **3 emails** can be open at once; opening another minimizes the rest.
- Every email is **saved as a draft** while you write (*Draft saved* shows at the bottom). Drafts come back minimized after a reload, a sign-out, or Google's *Allow sending* page. They are kept in this browser, per person; files attached from your computer are not kept in drafts (the draft says which to attach again), Drive files are.
- Sending or discarding an email deletes its draft; **Undo** after Send opens it again.

### Edit time before it goes to Seeds
- Time entries not yet in Seeds have an **edit** (pencil) button. It loads the entry into *Log time*: change the date, duration, subtask, Seeds task, Seeds product or remarks, then **Save changes** (or **Cancel**). The same rules as logging apply.
- Only the person who logged it or an Administrator can change it. Entries already in Seeds are changed in Seeds. Changing an entry that failed to send clears its error, so the next *Send to Seeds* tries it afresh.

### Notifications: *Read all* sticks, and no more endless refreshing
- Past 1,000 notifications per person, the oldest were re-made from their events on every check and trimmed again, so the workspace was re-saved constantly (the stuck *Refreshing…*). Each work event now becomes a notification once.
- *Read all*, *Mark read* and *Dismiss* were refused as out of date whenever that check had just saved, so notifications came back unread. They now save on top of the copy just written.

### Seeds: delta sync with `updatedSince`, weekly full sync
- **Delta sync every 10 minutes** (was a "quick" sync every 30): it asks Seeds only for projects created, changed or deleted since the last change it saw (`GET /projects?updatedSince=`, with 10 minutes of overlap), then reads members and tasks for just those projects. Most deltas are one request. It no longer reads /users, /parents or /statuses; a new parent is read by id.
- **Full sync once a week** (was daily) and whenever someone clicks *Full sync*: every list and every open project's members, plus the people directory and parent renames. If Seeds ever turns down `updatedSince`, that sync reads everything instead.
- A delta only replaces access on the projects it read; everyone's other Seeds access stays. Projects **deleted** in Seeds (deletion indicator) are closed here.
- Linked projects that nobody here is on any more now also follow Seeds: closed, completed or deleted there means closed here (before, they could stay open).
- Requests are paced for Seeds' **20 requests a minute** (about one every 3 seconds).
- Projects keep Seeds' **contract number, or its contract reference** when there is no number, and the project's **time-entry requirements and defaults**. Time sent to Seeds uses the project's default task and product when an entry has none, and is stopped with a clear reason when Seeds requires a product the project doesn't name.
- Members' **email and organizational role** come straight from the project members list.

### Seeds products on tasks, and the contract number on DRFs
- The sync reads Seeds' **product list** (`GET /products`, `core.products.read`): in every full sync, and in a delta only when a change names a product not known yet. Without the grant, the sync still works with no products.
- Seeds tasks can **require a product** (as can a Seeds project). Each top-level task under a Seeds project has a **Seeds product** picker, marked *required by Seeds* when it is. Time carries the product picked on the task, else the Seeds project's product, else Seeds' default for that task or project.
- **Log time has a Seeds product picker** (after *Seeds task*), listing the products from the last sync. It starts with the task's product, the Seeds project's, or Seeds' default; marked *required* where Seeds requires one, and an entry can't be saved without it then.
- **Seeds task, product and remarks are optional** unless Seeds requires them on the project (its time-entry requirements), or, for a product, on the Seeds task. Log time shows *(required)* only where Seeds requires it, and *Seeds task* has a *None* choice otherwise. Time without them still goes to Seeds (without a task, product or remarks). Work not under a Seeds project still takes no time once Seeds is on.
- Entries logged before they had a product are sent with the product chosen in Log time (and keep it). Time that still has none is **not sent**: *Send to Seeds* lists it with "Choose the Seeds product in Log time".
- A DRF opened for a task under a Seeds project fills an empty **Contract Number** with the project's Seeds contract number.

### AI Assistant: several clients, and projects per client
- The assistant's Client and Project fields are now one **Clients and projects** picker. Type to add a client; add as many as you need (up to 20).
- Each chosen client lists **its own projects** only. Leave *All projects* ticked to include all of them, or tick the projects you want. Each client is narrowed on its own.
- The assistant then answers from just those clients and projects: tasks, activities, history, trackers, time logs and new-task places. With nothing chosen it looks at all clients, as before.
- Your choice is kept for next time. Opening the assistant from a task or a client still focuses on that one, and conversations saved for one client or project are still there.
- A suggested task is placed under the client (and project) only when exactly one client is chosen.

### Follow Excel files kept in Google Drive
- The Sheet picker (new tracker from a Google Sheet, and Import → Link an existing Google Sheet) now lists Excel (.xlsx) files in your Drive too, marked *Excel file · read only*. A pasted link to an .xlsx opened in Google Sheets works as well.
- An Excel file that **hasn't changed in Drive** since the last good sync is no longer downloaded and read on every automatic sync (its Drive modified time is checked first). *Sync now* still reads it.
- An Excel file is followed **one-way and read only**: it is downloaded and read on every sync, and the tracker never writes to it. Its columns can't be edited in the tracker; change them in the Excel file. You can still make tasks and subtasks from its rows. Two-way, the Gantt chart tab and done marks in the file are not offered (a done mark shows as not reaching the file).
- The first time someone picks an Excel file, Google asks once more, for permission to read Drive files (`drive.readonly`). **Setup:** add `drive.readonly` to the OAuth consent screen's scopes in Google Cloud (see [docs/setup/google.md](docs/setup/google.md)). Files over 20 MB are refused.

### Link an existing Google Sheet to a tracker
- A tracker's **Import** window has a new **Link an existing Google Sheet** button (shown when the tracker isn't following a Sheet yet). Pick the Sheet and tab, choose the task name column and what each column becomes, then **Link and sync**: the tracker follows that tab from then on, the same as a tracker made from a Sheet.
- Rows the tracker already has are not doubled: a tracker row whose task name matches a Sheet row is linked to it and updated from the Sheet. Other Sheet rows are added; tracker rows with no match stay as they are.
- Stopping the sync now points to this button for linking a Sheet again.
### Task evidence in Google Drive
**No database migration.** Needs Google Drive connected in Settings › Integrations (as for Gmail attachments).
- New evidence (screenshots and files) is saved in the task's folder in the team Drive: Client / Project / Task / Subtask, next to the email attachments and signed documents. **Open** in the app works for everyone as before; a **Drive** link opens it in Google Drive for people with access to the team folder.
- **Tasks can have evidence too**, not only subtasks.
- Removing evidence moves its Drive copy to the Drive trash (restorable for 30 days).
- **Moving older files:** Settings › Integrations › Google Drive shows how many evidence files are still in the app's database, with **Move N files to Drive**. Files move in batches; each is removed from the database only after it is saved in Drive and its task points to it. Archived work is included.
- Without Drive connected, evidence is still saved in the database, as before.
### AI BA Assistant: four approve-first actions
Each is prepared as a card; nothing happens until you approve it. They are offered only to people who may do them (not Viewers).
- **Follow-up email:** "Remind the client about the printer specs" drafts an email for the task. **Open draft** opens it in the email window, as Reply all on the task's latest email when it has one. Nothing is sent until you press Send.
- **Notes to tasks:** paste meeting notes and get tasks and subtasks under one client and project, with assignees and due dates. Untick what you don't want, then **Approve & create**. Subtasks follow their task's assignee.
- **Update a tracker:** "Mark Makati T1 permits done and set go-live to Nov 20" shows each row's change as before → after. **Approve & update** changes those rows; a row someone changed since is left as it is and reported.
- **Log time:** "Log 2 hours today on Go Live – Makati T1" prepares the entry with its Seeds task and remarks, checked by the task's own time-log rules (a problem is shown and blocks approval). Sending it to Seeds stays on the task.

### Close a task together with its open subtasks
- Resolving or closing a task that still has open subtasks (Resolve button, status menu, board, or the task's edit window) no longer stops you. A window lists the open subtasks and asks you to type a word shown (for example *finish*) to confirm; then the task and those subtasks close together, with the same status.
- Subtasks already finished keep their own status and date. Cancelling leaves everything open.

### Tour follows a working day
- The tour now goes Action Center, Google Calendar, Work Hub, Gmail, Discord, GitLab/GitHub, Trackers, Document Creation, Reports, AI BA Assistant, then Settings (with account setup for Administrators last).
- Each step opens its page; the Work Hub steps show their own tab.
- Text is updated for tracker folders and layouts, voiding and removing DocHub documents, the assistant's approve-first actions, Seeds, and signing in with Google.
- The Seeds, add-task, profile and refresh steps are no longer part of the tour.

### Seeds decides who signs in
- Once Seeds is on, **every sign-in** (Google or password) needs the user's email to be an active employee in Seeds. Others are refused with a message saying so.
- Someone removed from Seeds is **signed out** after the next Seeds sync.
- **Administrators are always let in**, so the account can't be locked out. People in Seeds without a user here are still added by an Administrator.

### Sign in with Google
**No database migration, no new setting:** it uses the Google client already set for sending time to Seeds (`SEEDS_GOOGLE_CLIENT_ID`).

- The login page has **Continue with Google**. It signs in the user whose email (Users & Permissions) is that Google email; an email nobody is registered with is refused, and no user is created.
- Once Seeds is on, the email must also be an employee in Seeds.
- Password sign-in stays as it was, as the backup. Internal Admin is password only.

### Tracker folders
**Database update:** run [database/migrations/schema-v36-tracker-members.sql](database/migrations/schema-v36-tracker-members.sql) on the live database before deploying (it adds `tenant_trackers.members`). Until it runs, everything works except adding people to a tracker.

- **Every person has a folder** on the Trackers page, made from the account's people, so a new person has one from the start. Nothing to create.
- **A tracker shows in the folder of each of its users:** its creator, the people on its projects (from Seeds, or an Administrator's assignments), and anyone its creator or an Administrator adds under **Tracker details › Users**. It is the same tracker in each folder, not a copy.
- **My folder / Folders / All trackers:** the page opens on your folder; Folders lists everyone's (yours first) with how many trackers each holds; All trackers is the full list. Folders show only trackers you may open, so a private tracker stays in its creator's folder only.
- **Layouts:** trackers as **Tile**, **List** or **Table** (the previous list), and folders as **Tile** or **Row**. Your choice is remembered in this browser. Search, the client filter and Show archived apply in every view.

### Seeds time: type your own remarks
- Choosing a subtask on a time entry fills in the remarks as "subtask – task", and they can now be edited or replaced. Typed remarks are what Seeds receives; with a subtask and empty remarks, "subtask – task" is used.

### DocHub: void a request, remove a document
- **Void request:** a DRF or sign-off sent for signature but not fully signed can be voided from its details in the tracker. DocHub cancels the request, so signatories who have not signed can no longer sign it. The latest status is checked first, so a document signed in the meantime is never voided.
- **Remove from tracker:** takes a document off Document history and its task (a note is added to the task's activity). Fully signed documents are kept as the signing record; a request still out for signature has to be voided first. Nothing is deleted in DocHub.
- **Deleted in DocHub:** a document deleted directly in DocHub (DocHub answers 404) now shows as *Deleted in DocHub* instead of an error, is no longer checked in the background, and has a **Remove** button on its row.

### Type into report tables
- In a custom report, a table that comes from one tracker can be typed into: tap a cell in a column marked ✎, type, and press Enter. It saves to that row in the tracker.
- Works for text, long text, number and date columns, for people who can edit that tracker, and only when the query reads one tracker without JOIN, GROUP BY, DISTINCT, UNION or WITH. A column picked as `remarks` or `COALESCE(remarks, '') AS remarks` counts; a CASE or other worked-out value does not.

### Share a report as an image
- **Share as image** on every custom report: **Copy image** (paste into Gmail, Teams or Viber), **Download PNG**, or **Email with the image** (opens the app's email composer with the picture attached; needs Gmail connected in Work Hub).
- The picture is what you see now, drawn in your browser (cards, numbers, tables and charts, without the buttons); nothing is uploaded to make it.

### Data Explorer SQL, Metabase style
- **UNION ALL fixed:** ORDER BY and LIMIT after the last SELECT now sort and cut the whole result (they used to apply to the last SELECT only). SELECTs can be wrapped in parentheses.
- **New:** `UNION` (removes duplicates), `INTERSECT`, `EXCEPT`; `WITH` (common table expressions, with optional column names); queries inside `FROM`, `IN (SELECT …)`, `EXISTS (SELECT …)` and as a value.
- **Window functions:** `ROW_NUMBER()`, `RANK()`, `DENSE_RANK()`, `NTILE()`, `LAG()`, `LEAD()`, `FIRST_VALUE()`, `LAST_VALUE()`, and running or partition totals with `SUM/COUNT/AVG/MIN/MAX(…) OVER (PARTITION BY … ORDER BY …)`, also over grouped results (`SUM(COUNT(*)) OVER ()`).
- Still read-only, in the browser, over the tables the person may see. Queries inside another query cannot use the outer query's columns yet (use a JOIN or WITH).

### Job roles
- **Administrators see and change everything**, including every client, whatever per-person visibility says.
- **Settings › Roles:** job roles say which pages a person sees and which they can change. Starting set: Business Analyst, Project Manager, Product Owner, Developer, Quality Assurance, Support and Account Manager; each can be edited, and Administrators can add their own (for example, Business Owner). A role that changes nothing is read-only (it can still ask the AI BA Assistant).
- **Users & Permissions:** pick each person's job roles. People without a job role keep the modules picked for them, as before.
- **Seeds roles:** Seeds titles map to job roles (each role lists the titles Seeds uses, such as *Tester* or *Software Engineer*). Titles no role claims are shown in Settings › Integrations › Seeds instead of being guessed. Roles add up per client or project.
- Pages a role only reads hide their edit controls (new, edit, archive, link), while tasks stay editable from any page for roles that may change tasks. The server enforces the same: clients, projects, tasks, Action Center, requirements, trackers and Document Creation need a role that may change them.

### Workflow per account
- **Settings › Workflow** for each account's Administrator: task statuses, waiting-on options, visible task columns, and the names shown for priorities and client health. Internal Admin uses the same editor.
- **Renaming a status** now carries over to every task that uses it, archived ones included. A status still in use is removed by choosing where its tasks move. Statuses can be reordered.
- Archived work stays done: a status archived tasks use cannot be switched to not-done, and their tasks cannot move to an open status.
- Priority and health names change only what people see (for example *Urgent* → *P1*); sorting and colours stay.

### Who sees what (phase 1)
- **Per-person visibility** (Settings › Access), **off by default**. When on, each person sees only the clients and projects they are assigned to, with all the work under them: tasks, subtasks, activity, calendar entries, traceability matrices, trackers, DocHub documents, Drive files, emails linked to tasks and what the AI BA Assistant knows. Everything else never leaves the server.
- **Roles from assignments:** Business Analyst and Project Manager can work on their clients and projects; **Account Manager** sees theirs read-only and becomes a Viewer of Action Center, Reports and AI BA Assistant. Roles add up per project. **Administrators** set things up but see no client data unless they are assigned too (they always keep Settings, so visibility can be turned off again).
- **Assignments** can be entered in Settings › Access. Once a person connects their own Seeds, Seeds decides their access instead.
- A client someone is assigned to only through one project shows by name only. New clients and projects you create stay visible to you.
- Saves from a partial view never touch what you cannot see. Adding work to a client you cannot change, or moving work there, is refused with a message instead of being dropped.

### Send time to Seeds
- **Your time goes to Seeds.** A task's time list marks each entry *Not sent* or *In Seeds*. **Send to Seeds** on the task, or **Send my time** on the Seeds page, signs you in with Google (once an hour) and sends your entries. Seeds records them as you, so only your own entries are sent, and only with a Google sign-in for the same email as here.
- Each entry is sent once: a key made from its id means sending again never doubles it in Seeds. An entry Seeds turns down keeps Seeds' reason and can be sent again. An entry in Seeds is changed or removed in Seeds, not here.
- Entries carry the Seeds project, task, parent (client), the project's product (read from Seeds when it names one), minutes and remarks.
- Setup: `workforce.time_entries.create` on the Seeds token, and a Google OAuth client ID registered with SEEDS Admin in `SEEDS_GOOGLE_CLIENT_ID` ([docs/setup/seeds.md](docs/setup/seeds.md)).

### Seeds (phase 2)
- **Work Hub task pickers show Seeds work only.** Once Seeds is on, *Under task* and *Link to existing* leave out Before Seeds tasks; **Include Before Seeds tasks** under each picker brings them back, listed after the Seeds ones under their own heading.
- **Fixed: the notifications panel showed behind a tracker's column headers.** The top bar now sits above the page's sticky headers, so its panels open on top.
- **Trackers: type to find projects and Seeds tasks** when creating or picking a row's task, a subtask, or Create tasks for several rows. Seeds project, Project and Seeds task are type-to-search fields (name, contract number or client), with the tracker's own projects first. Picking from a type-to-search list inside the task picker no longer closes the picker.
- **Move to Seeds (Administrators).** A Before Seeds task's editor has **Move to Seeds…**, and each Before Seeds project on Projects has **Move to Seeds…** for its tasks (tick which; archived ones must be reopened first). The work moves, not copies: each task goes with its subtasks, comments, files, linked emails, time and tracker rows to the chosen Seeds project and its client. Subtasks take the Seeds task whose name matches; a single task can be given one. Trackers on the old project can get the Seeds project as their default. Meant for the move to Seeds; Before Seeds data is removed once everything is moved.
- **Fixed: unticking a checkbox wrote the word FALSE into the Google Sheet** instead of leaving an empty checkbox. Unticked boxes are now written so Google reads them as checkboxes. A cell already showing FALSE turns back into a box the next time it is ticked or unticked in the tracker.
- **Trackers show they are loading:** a spinner with *Loading trackers…* (or *Loading tracker…*) and grey placeholder rows, instead of an empty page while the list or a tracker loads.
- **Work Hub › Create a project task:** clients and projects are grouped *From Seeds* and *Before Seeds*; Project is now a type-to-search field (name or contract number, closed projects left out; with a Seeds client chosen, only its projects). Picking a Seeds project fills its client. The **Link this email** button is a normal button again.
- **Fixed: type-to-search lists could not be scrolled** (client, task and project pickers everywhere): scrolling the list re-measured it and jumped back to the top.
- **Fixed: Edit project on a Seeds project blanked the app.** The editor focused the Status list (a Seeds project's name is locked) and called a text-only method on it. Now it just focuses Status. If any screen fails to draw, the app shows the error with **Reload** instead of a blank page.
- **A tracker can have several projects.** In Tracker details (More › Rename, client and project) and New tracker, type part of a project's name or its contract number (SLSS #) to add it, like clients; each chip shows its contract number and ★ makes one the default. Picking a Seeds project adds its client. A Site rollout row goes to its task's project, else to the project whose contract number is in its **Contract number** column, else to the default project. Create tasks does the same per row.
- **Contract number column.** A Text column (an `SLSS #` column, say) can be set to *Fill it with the contract number of the row's project* in its column settings: each row with a task shows its project's Seeds contract number, and a row with no task yet uses the number typed there to choose its project. Numbers match without case, spaces or dashes.
- **Closed Seeds projects are hidden from project pickers.** A Seeds project whose status means it is over (closed, resolved, completed, cancelled, done, archived…, by name or through `/statuses` when the token may read it) is marked closed; it stays with its work but drops out of the Project lists for new work (task forms, Tasks and Action Center filters, Requirements, trackers, AI) and shows under **Archived** on Projects.
- **Quick and full syncs.** Every 30 minutes a quick sync reads the project list and then members and tasks only for projects that are new, created or updated in the last day, or already have someone from here; a full sync of every open project runs the first time, once a day, and on **Full sync**. The Seeds card says which ran and how many projects it checked.
- **Built on the Seeds Open API** ([reference](docs/seeds-api.md)). Seeds gives one application token per app, so the server holds it (`SEEDS_API_TOKEN`); nobody pastes a key. Read only; nothing is written to Seeds.
- **Everyone is matched to Seeds by email.** The projects Seeds lists a person on as a member decide what they see; their role on the project (or their Seeds job title) becomes their job role. Only projects someone here works on, with their clients, come in.
- **Seeds is the source of truth, and what came before is kept apart.** The first time Seeds is turned on, every existing client and project (with their tasks, subtasks, trackers and documents) moves to the **Before Seeds** folder: open to everyone, still editable, nothing deleted. Clients, Projects, **Tasks** and the **Action Center** task table get a **Folder** filter (From Seeds, Before Seeds, All); a task is in its project's folder (or its client's, when it has no project), and the task Client and Project pickers follow the folder. Seeds records are never matched to old ones by name, so nothing is merged or duplicated by guesswork; the close-match confirmations are gone.
- **Trackers bridge Before Seeds and Seeds.** A tracker keeps its Before Seeds client and its rows keep their tasks. In **Tracker details**, projects are grouped *From Seeds* / *Before Seeds*; picking a Seeds project links the tracker to Seeds and adds its client, keeping the old ones. Creating a task from a row (one or many) now asks **Where: Seeds or Before Seeds** (Seeds by default) with the Seeds project and an optional Seeds task; a row on a Before Seeds task switches to the new Seeds task, and the old task stays in Before Seeds. Its cells let go of the old task's subtasks, and on Site rollout trackers the steps are made again under the new task, so a row never points at two tasks. Subtasks made in a row go under its task. Timeline trackers on a Seeds project make their tasks under the Seeds client. Subtasks made from a tracker (step columns, timeline rows, a cell's **Create a new subtask**) get a **Seeds task**: the one picked in the cell, else the Seeds task with the same name (a *GO LIVE* step → GO LIVE), else they follow their task's.
- **Time logs follow Seeds.** Once Seeds is on, time is logged **on the task**, not on subtasks. Each entry is like the Seeds form: **Task date**, **Duration** in hrs + mins (15-minute steps), an optional **Subtask**, **Seeds task** and **Remarks** (required, up to 120 characters). Choosing a subtask makes the remarks *subtask – task* (for example *Go Live – Makati T1*, no date), so same-named steps of different sites stay apart in Seeds, and its Seeds task the default (else the task's). Without a subtask, the remarks are typed. A task needs a Seeds task tag (on itself or the chosen subtask) to take time. Log as many entries as needed, on any dates; a subtask lists the time logged for it on its task. While Seeds is off, time logs work as before.
- **A Seeds parent is a client here** (for example *Think Library, Inc.*); a Seeds project (named after a store or a title) is a project.
- **Seeds tasks are subtask-level** (Go Live, POS Reset, Meetings…): nothing is created from them. Tasks and subtasks are your own, named your way; under a Seeds project each gets a **Seeds task** dropdown with that project's Seeds tasks (a subtask without one follows its parent), ready for sending time to Seeds later. When Seeds moves a project to another parent, its tasks follow.
- An Administrator turns Seeds on in **Settings › Integrations › Seeds**. It syncs straight away and every 30 minutes; anyone can choose **Sync now**. The card shows who Seeds found, who it did not (check their email), Seeds roles no job role claims yet, and the field names Seeds sent.
- **Seeds page** in the menu, replacing Clients, Projects and Tasks: tabs for Clients, Projects, Tasks and **Sync**.
- Seeds parents and projects (with contract numbers and their client) are kept up to date by Seeds id; renames follow.
- People Seeds does not list keep their hand-entered assignments (if any).
- If Seeds cannot be reached, the last synced access stays in force and the Seeds page says so.
- Names that come from Seeds are read-only here, and Seeds-linked clients, projects and tasks cannot be deleted here.

## v1.5.1 — Reports, Data explorer, project timelines, linked emails, and a security pass
Released November 5, 2026.

**No database migration.** An existing Northflank database keeps everything it has. A new database is set up with [database/schema.sql](database/schema.sql) (see *Northflank only* below).

### Security and reliability (red-team pass)
- **Signing out waits for your changes.** Edits still being saved finish first; if they cannot be saved, you are asked before they are lost. Before, signing out straight after an edit could drop it.
- **Nothing left behind at a shared computer.** Signing out removes this browser's copy of the workspace and your AI BA Assistant conversations, so the next person cannot read them from the browser's storage. Unsaved edits kept after a save conflict stay, because they are the only copy.
- **Linking an email to a task** can no longer lose a link when two are made at once, and old Discord captures (hidden from every browser) cannot be linked.
- **Fewer Save conflict boxes.** When someone else saves at the same moment, your change is merged onto theirs and saved again; the box appears only when you both changed the same field.
- **Pinned dependencies.** Packages that were installed as "latest" now have fixed versions, so a reinstall cannot jump to a new major version unnoticed.
- **Tests that never ran now run.** The GitHub and Work Hub screen tests failed before their first test (stylesheets and JSX), and two theme tests still expected per-client themes to change the look. The full suite (618 tests) now passes and blocks a merge when it does not; each failing test is shown with its error.

### Work Hub and email
- **Link an email to an existing task or subtask** (not only create one), see what it is linked to, and unlink it. If the work is on a tracker you can open, you are told which one.
- **Reply all from a task.** *Email signed PDF* (DocHub) and *Email* on a task's Drive files answer the task's linked email, to everyone on it and in the same Gmail conversation, with the file attached. Without a linked email they start a new email as before.
- **Unread count** on Work Hub in the menu.
- Fixed: opening a new email could stay on *Loading…* until Work Hub was refreshed.

### Document Creation
- **The task's email beside the DRF.** Panel 2 shows the linked email: choose the client, then its task or subtask (DocHub signature preparation follows the same choice). The open email sits in a dock at the bottom of the window that stays in view while you scroll to the hardware details.
- **Search the Document history Archive** by title, client, task, signer or file.

### Reports and Data explorer
- **Reports**: dashboards built from widgets (charts, tables, numbers, timelines), kept in folders, shared with the account, started from templates.
- **Data explorer**: read-only SQL over your data (tasks, time, clients, projects, activity, trackers, Work Hub messages) with a query builder, saved queries and templates, table parameters, and UNION ALL.
- **Queries on reports follow the report's filters**: client, project, person and dates fill the matching parameters (including `_id` and a date column's `_from` / `_to`), and adding a query to a report no longer pins the values you tried it with.
- Fixed: report errors showing behind the dialog, a brief database hiccup locking the Reports page, and the Data explorer tab disappearing after a profile or theme change.

### Trackers
- **Project timeline** trackers with a Gantt view: phases and rows become tasks and subtasks, dates and done stay in step both ways, bars can be dragged, rows can be highlighted.
- **The Gantt chart in the synced Google Sheet**, editable by clients, with the tracker following their edits; Sheets can be created from a tracker inside the client's Drive folder.
- **Tracker templates**, site rollout steps as tasks, ticking a row closes its subtask, and the AI BA Assistant can read trackers.
- Fixes for Sheet dropdowns and checkboxes, the timeline's size and resizing, and the task picker's client.

### Getting started
- **Guided tour** at first sign-in (and from **Tour** in the top bar): what Administrators set up first (integrations, templates, AI agents, users), connecting your own Gmail and calendar, and where daily work happens.

### Northflank only, one database schema

**No database change for an existing installation.** The live database keeps everything it has; nothing needs to be run.

- **One schema file.** [database/schema.sql](database/schema.sql) sets up a new, empty PostgreSQL database at schema version 35 in one step, as the app's own database user. It replaces `database/setup.sql` (which needed Supabase) and the 35 numbered migrations. It matches what the live Northflank database has, without the Supabase-only parts (row-level security policies, Supabase roles and their grants, the unused Supabase Auth helper and the pgcrypto extension). The starting BXI-Core account now includes Data explorer.
- **Supabase removed.** The app connects only through `DATABASE_URL`. `DATABASE_PROVIDER`, `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are no longer read, and the `@supabase/supabase-js` package is gone. In the code the database client is now called `db`. Database error messages point to `database/schema.sql` instead of old migration files.
- **Removed:** the patch ZIP updater (`npm run patch*`, `payload/`), the Supabase-to-Northflank move scripts and guide, the release-notes archive (`docs/releases/`) and the upgrade guide. Platform settings no longer shows patch commands.
- **README rewritten** with quick installation and Northflank deployment steps. Google Cloud setup (APIs and scopes) is now in [docs/setup/google.md](docs/setup/google.md).

## v1.5.0 — Subtasks from emails
Released October 27, 2026.

**No database migration and no new setting.**

- **New task or subtask.** In Work Hub, the form under a message now has **New task** and **Subtask of a task**. For a subtask, type a task name in **Under task**: open, active tasks are listed with their client and project. The subtask takes that task's client and project and goes last in its list of subtasks.
- Closed and archived tasks are not offered (reopen them first), and a task cannot have two subtasks with the same name.
- As before, only the title and summary you write are shared; the email itself stays private, and the subtask is listed with the message's tasks for saving attachments to Drive.

## v1.4.0 — @mentions in emails
Released October 27, 2026.

**No database migration and no new setting.**

- **Mention someone.** In Work Hub's New email, type **@** and a few letters of a name in the message. The same suggestions as the To line appear (people you have emailed, clients, teammates). Choosing one writes **@Name** in the message and adds them to **To**, unless they are already in To, Cc or Bcc.
- **A blue link where they read it.** An email with mentions is sent as HTML with a plain-text copy: in Gmail, Outlook and Apple Mail each mention shows as a blue link to the person's address, and mail apps that only read plain text show the same words without the link. Emails without mentions are sent exactly as before.
- Deleting a mention from the message stops it being a link; the person stays in To until you remove them.

## v1.3.2 — Fix: Allow editing button and the changed-in-the-Sheet window
Released October 26, 2026.

**No database migration and no new setting.**

- **Allow editing with my Google** now appears when two-way needs your permission. The screen was not receiving the server's signal for it, so only a red message showed.
- The **Changed in the Google Sheet** window now opens when a cell you edit was changed in the Sheet since the last sync, instead of a red message.

## v1.3.1 — Two-way edits use your own Google account
Released October 26, 2026.

**No database migration and no new setting.**

- **Your account, your access.** In a two-way tracker, a change to a green column is written to the Google Sheet with the Google account of the person making it, so the Sheet's own sharing decides: someone who can edit the Sheet can edit it here, someone who can only view it gets a clear message naming their account, and nobody borrows the access of the person who connected it. Rows added in the tracker are added to the Sheet the same way.
- **Allow it from the tracker.** Sharing a Sheet with someone is not enough on its own: Google also asks each person once to let the app make changes for them. When that is missing, the tracker says so with **Allow editing with my Google**. Turning on two-way works the same way, and switches on by itself after the person allows it.
- **Done marks** are written with the account of the person who completes the task when it may edit Sheets, and otherwise with the account that connected the Sheet, as before.
- Reading the Sheet (syncing) still uses the account that connected it, so everyone who can open the tracker sees the same rows.

## v1.3.0 — Two-way sync with Google Sheets
Released October 26, 2026.

**No database migration.** Needs the Google Sheets editing scope added in v1.1.0.

- **Turn on two-way.** A tracker that follows a Google Sheet has a **Turn on two-way** button in its Sheet bar. Once on, the bar reads "Sheet ⇄ tracker (two-way)" and the green columns can be edited in the tracker. Turning it off makes the Sheet read-only again.
- **Edits go to the Sheet.** Changing a green cell writes it to the same cell in the Sheet first, then saves it here. Text and choices are written exactly as shown; numbers, dates and Yes/No are entered so Google reads them as numbers, dates and checkboxes, and a date keeps the cell's own date format. Columns that are only in the tracker never touch the Sheet.
- **Changed in both places.** If someone changed that cell in the Sheet since the last sync, nothing is written. A window shows the Sheet's value and yours: **Keep mine (update the Sheet)** or **Use the Sheet's**.
- **New rows.** A row added in the tracker is added at the bottom of the Sheet tab once it has a name in the key column (for example the Branch #), since a nameless row in the Sheet belongs to the task above it. Rows imported or pasted with a name go in straight away.
- **Deleting** a row in the tracker leaves the Sheet row alone; the next sync brings it back unless it is removed in the Sheet too.
- Writing uses the Google account that connected the Sheet. If it has not allowed editing Google Sheets, edits to green columns are refused with a banner offering **Allow editing with my Google**.

## v1.2.0 — Archive closed tasks, and reopen them
Released October 26, 2026.

**No database migration and no new setting.**

- **A task closes only when its subtasks are done.** Closing or resolving a task with any open subtask is refused, with the number of open subtasks. This was already checked in the task list; it is now also enforced when the workspace is saved, so Work Hub, the board, edits and any other route follow the same rule.
- **Archive.** A closed or resolved task whose subtasks are all closed gets an **Archive** button in Tasks. Archiving puts it away with its subtasks: it no longer shows in Tasks (table or board) or on project pages. The button explains what is still missing when a task cannot be archived yet.
- **Archived view.** Tasks has an **Active / Archived** switch. **Archived** lists archived tasks with their subtasks, read-only.
- **Reopen.** **Reopen** on an archived task brings it back to Tasks with an open status, ready to work on again. Until it is reopened, an archived task and its subtasks cannot be edited, deleted, or given new subtasks.

## v1.1.0 — Rows marked done when their tasks are done, in the tracker and in the Sheet
Released October 26, 2026.

**Database migration schema v28 (optional) and one more Google scope for writing to Sheets.** See the upgrade guide.

- **Done when its tasks are done.** Edit a Checkbox or Choice column and tick **When the linked tasks are done**. When every task and subtask linked to a row (the row's own task, or tasks linked to the row or its cells) is completed, the column is ticked, or set to the option you chose. It works wherever the task is completed: the task list, Tasks, the Action Center or Work Hub. One column per tracker.
- **Reopened goes back.** If one of those tasks is reopened, the box is unticked, or the choice goes back to the option you picked (or empty). A value someone set by hand, such as "Blocked", is left alone.
- **Written to the Google Sheet.** When that column comes from the connected Sheet, the change is written to the same cell in the Sheet, in the style the Sheet already uses (Yes/No, TRUE/FALSE, x…). The row is found the way a sync finds it, by its task name and order, so sorting the Sheet is safe.
- **The Sheet wins a disagreement.** If someone changed that cell in the Sheet since the last sync, it is not overwritten. The row says why, and a banner offers **Write them now** (sync, then overwrite) or **Dismiss**. The same banner appears when Google refuses the write.
- **Permission to edit Sheets.** Writing uses the Google account that connected the Sheet, which now needs to allow editing Google Sheets once. Until it has, the tracker says so and offers **Allow editing with my Google**, which also switches the connection to your account.
- Each automatic change appears in the row's history, with the task that caused it.
- **Every dropdown choice comes over from the Sheet.** A Choice column connected to a Sheet column now gets all the choices of that column's dropdown on each sync (in the Sheet's order), including ones no row uses yet, such as "Pending". Dropdowns that read their choices from a range work too. Options only the tracker has are kept.

## v1.0.4 — Back and Forward work, every page has its own address
Released October 24, 2026.

**No database migration and no new setting.**

- **Back stays in the app.** The browser's Back button used to leave the tracker, because changing pages never told the browser. Every page now has its own address (`/tasks`, `/work-hub`, `/trackers`…), so Back and Forward move between the pages you visited.
- **Trackers, clients and projects too.** An open tracker is `/trackers/<id>`, a client is `/clients/<id>` and a project is `/projects/<id>`. Back from a tracker returns to the tracker list, and the tracker's own Back button does the same.
- **Refresh keeps your place**, and any page or tracker can be bookmarked or sent as a link. If you are signed out, the link opens after you sign in.
- **Open in a new tab.** Ctrl/⌘-click or middle-click a sidebar item or a tracker name to open it in a new tab.
- **Tab titles name the page** (for example "Trackers · BA Client Ops Tracker"), so the history list under a long-press on Back tells pages apart.
- Opening a page you cannot use still goes to your first allowed page, without leaving a history entry that Back would bounce off.

## v1.0.3 — A simpler review of new rows
Released October 24, 2026.

**No database migration and no new setting.**

- **Tasks with their subtasks under them.** The review of new rows (from a connected Sheet or an upload) now lists each task with its subtasks indented beneath it, instead of a flat list with a "Becomes" column. Rows a sync adds under a task that already exists appear under that task's name.
- **No more tick-then-choose.** Every row has its own menu: **Task**, **Subtask of “the task above”**, **Subtask of another task…** (new tasks in the list or any open task), **Keep as a row**, or **Decide later**. Untick a task to keep it and its subtasks as plain rows; tick a subtask to bring its task back.
- **Settings first.** Client, Project (with **+ New project…** in the same list), **Task name from** and **Subtask name from** sit at the top, before the rows.
- **Uploads group like a Sheet.** Imported files open in the review already decided: a row with a name in the first column becomes a task, and the rows below it with that cell blank become its subtasks.
- **Less used options under More options:** changing several rows at once by a rule (now also "subtasks of the task above"), and giving every new task a subtask per column.
- When a row stops being a task, the rows under it move to the task above, instead of losing their choice.

## v1.0.2 — Every Sheet row comes in, grouped into tasks and subtasks
Released October 24, 2026.

**No database migration and no new setting.**

- **Every row comes in.** Before, a tracker connected to a Google Sheet matched rows by a key column and left out rows whose key was blank or repeated, so choosing a column such as Client could bring in one row per client. Now every non-empty row comes into the tracker.
- **Task name column.** When you connect, choose the **task name column** (the first column by default). A row with a name there is a task, and the same name may appear on several rows; each is its own task. A row with that cell blank belongs to the task above it. The dialog shows how the rows group, for example "3 rows have a name and become tasks. 4 rows with no name belong to the task above."
- **The review is filled in for you.** New rows from the Sheet open in the review already decided: rows with a name become **new tasks**, and the rows under them become **subtasks** of their task (a task created in the same review, or the task that row already has from an earlier sync). Change anything before you click Create. **Subtask title comes from** picks the column for subtask names (Ticket Title, for example); **Task title comes from** is the same as before.
- **How rows are recognised on later syncs.** By name and order: the 2nd "EGG" row, the 1st row under it. Adding, removing or sorting other rows is safe; inserting another row with the same name above an existing one shifts the later rows with that name.
- Trackers already connected keep working: rows they already have are matched as before, and the rows that were left out come in on the next sync, ready to review.

## v1.0.1 — Clearer Google Sheet errors
Released October 24, 2026.

**No database migration and no new setting.**

- **Excel files get their own message.** Connecting a tracker to a link that is an Excel file kept in Google Drive (not a Google Sheet) used to say the Sheet cannot be opened. It now names the file and says to open it in Google Drive and choose **File → Save as Google Sheets**, then use the new Sheet's link.
- **A switched-off API says so.** If the Google Sheets API or Google Drive API is turned off in the Google Cloud project used for Gmail, the message says an admin needs to enable it.
- A Google Sheet that is not shared with you still says it cannot be opened.

## v1.0.0 — The code, reorganised
Released October 24, 2026.

**No database migration and no new setting.** Nothing changes for users: every page looks and works as in v0.9.0. This release makes the code easier to read and change. Details in the release notes.

- **Browser code by feature.** `src/features/<area>` holds each part of the app (trackers, email, work hub, documents, tasks and so on), `src/app` the shell and its state, `src/shared` what several features use, `src/styles` the global styles.
- **Smaller main files.** `App.tsx` went from about 2,000 lines to about 300: its state lives in one hook and each screen is its own component. `server/index.ts` went from about 2,500 lines to about 140: shared server code is in `server/core` and each group of routes has its own module.
- **One UI kit and one way to call the server.** Dialogs, popovers, notices and type-to-search fields come from `src/shared/ui`; API calls go through `src/shared/http.ts`.
- **Formatting and lint.** The code is formatted with Biome (`npm run format`); CI fails on formatting or lint errors and lists warnings on each run. CI also shows the full test suite's totals.
- **Cleanup.** Dead code the linter found was removed, including an old Discord capture path that was no longer used.

## v0.9.0 — Trackers that follow a Google Sheet, and reviewing new rows
Released October 24, 2026.

**Database migration:** apply schema v27. **Google:** enable the Google Sheets API and Google Drive API, and add the Sheets and Drive metadata read-only permissions, in the Google Cloud project used for Gmail (steps in the upgrade guide).

- **New tracker from a Google Sheet.** In Trackers, click **From Google Sheet**. Search the Sheets you can open (your own, those shared with you, and shared drives) or paste a link, choose the tab, check what each column becomes, and choose the **key column** that names each row, such as a branch number. Each person allows Google Sheets once; the tracker can read Sheets but never changes them.
- **It keeps up with the Sheet (Sheet → tracker).** Click **Sync now**, or leave the tracker open: it syncs every few minutes. New rows come in, changed cells update, and a row removed from the Sheet is kept in the tracker, crossed out, rather than deleted. Rows are matched by the key column, so sorting or inserting rows in the Sheet is safe. Columns from the Sheet have green headers and are changed in the Sheet; your own columns, tasks, subtasks and Calculated columns stay editable and are never overwritten.
- **Ready for two-way.** Each row keeps its Sheet key and the values from the last sync, and each connection has a sync mode. Two-way editing is not switched on yet.
- **Who it syncs as.** The tracker reads the Sheet with the access of the person who connected it. If they lose access, the bar says so and anyone who can open the Sheet can click **Reconnect with my Google**. **More → Stop syncing with the Sheet** keeps every row and makes the columns editable.
- **Review new rows.** New rows from the Sheet, and the rows of every import, open in a review. Tick rows by hand or by a rule (for example *Type is Rollout*), then make them **new tasks** (for one of the tracker's clients, in an existing or a **new project**), **subtasks of an existing task**, **subtasks of a new task in the same list**, or **plain rows**. You can also give every new task a subtask for each chosen column (DRF, Go-Live…), which then shows its status in that cell. A summary such as "Creates 2 tasks, 5 subtasks, 1 new project" shows before anything is created. Rows you skip stay in the list for later.

## v0.8.0 — Email signatures and templates
Released October 24, 2026.

**Database migration:** apply schema v26 for signatures and templates. Until then, email works as before. No new Google permission.

- **Your signature, everywhere.** The signature in New email is now saved to your account, so it follows you to any browser or computer, and each person has their own. A signature you had typed before is moved to your account the first time you open New email. It is added under the message of each new email and stays plain text.
- **Email templates.** Ready-made subjects and messages for the emails you send to clients and teammates. In New email, type in **Template** to pick one: the subject and message fill in, your signature stays underneath, and you can still edit before sending.
- **Create, view, edit and delete templates** with **Manage templates** in New email or **Email templates** in Work Hub. **Save as template** turns the email you are writing into a template.
- **Shared or only you.** A template is shared with everyone on the account unless you choose **Only me**. Anyone who can send email can edit or delete a shared template; only its creator can make it private again. Viewers can use templates but not change them.
- **Type-to-search task fields.** The **Task or subtask** lists in New email, Save to Drive and DocHub are now fields you type into, like the client field: subtasks sit under their task, the client and project show beside each task, and only open work is listed.

## v0.7.1 — Client field fixes
Released October 24, 2026.

No database migration and no new Google permission.

- In dialogs such as **New email**, the client list opened away from the field and pushed the dialog sideways. It now opens directly under the field (or above it near the bottom of the screen) and stays inside the dialog.
- Client fields now look like the boxes beside them. In v0.7.0 some screens' input styles, such as the email dialog's padding and outline, applied to every client field.

## v0.7.0 — Type-to-search clients and open-only task pickers
Released October 24, 2026.

No database migration and no new Google permission.

- **Type a client instead of scrolling.** Every place that asks for a client now works like the email recipient box: click or tab into it, type part of the name and the list narrows as you type. Arrow keys move, Enter picks, Escape goes back. Clients are listed A to Z (ignoring capitals, with numbers in order). This covers the Action Center AI box, the Tasks filter, New task, planner activities, Requirements and RTMs, Reports, the AI BA Assistant, Document Creation (Save to Drive and DocHub "Link to client"), New email, Work Hub task creation, Git ticket mapping and tasks, the Trackers list filter and the client choice when creating a task from a tracker. The free-text client boxes in the FSD and sign-off forms keep their suggestions, now A to Z.
- "All clients", "No client" and similar choices stay at the top of each list and show as the field's hint when nothing is chosen.
- **Only open work in task pickers.** Lists that ask you to choose a task or subtask now leave out closed and resolved work: the linked task in **New email**, **Save to Drive** in Document Creation, the DocHub task in document generation, linking a Git ticket to a task, and saving an email attachment to Drive in Work Hub. "Closed" follows your own task statuses (Settings → Task statuses); without them, Resolved and Closed count as closed.
- An open subtask of a closed task is still offered. A task already linked keeps showing as linked.

## v0.6.98 — Trackers: clients, task and subtask cells, calculations
Released October 24, 2026.

No new database migration and no new Google permission. Subtask cells use the task links table from schema v25 (v0.6.96); apply it if you have not.

- **Several clients per tracker.** Choose one or more clients when you create or import a tracker, or later under **Tracker details**. The Trackers list shows them all and its client filter matches any of them.
- **The first column holds the row's task.** Point at a row's first cell and click **+ Task** to pick an open task or create one. The title starts as the row's name; the client comes from the tracker (you choose when it has several) and the project defaults to the tracker's.
- **Every other cell can hold a subtask of that task.** Click **+** in a cell to pick one of the task's open subtasks or create a new one, titled with the column name (for example DRF or Go-Live). New subtasks go under the task, with its client and project. Each cell shows its subtask's status; a closed one stays, marked **Done ✓**.
- **Only open work is offered.** Closed or resolved tasks and subtasks never appear in the lists.
- **Create tasks for many rows.** Select rows and click **Create tasks**: a preview lists one task per row without a task, titled from its first column, and nothing is created until you confirm.
- **Calculated columns.** Add a **Calculated** column and write a formula with other Number or Calculated columns: `[Qty] * [Price]`, `([Budget] - [Spent]) / [Budget]`. Click a column name or an operator to insert it. Empty inputs count as 0, dividing by 0 shows #DIV/0, and renaming a column keeps the formula working.
- **Totals row.** Tick **Show the SUM in the totals row** on a Number or Calculated column. The row at the bottom adds up the rows shown, so it follows your search and filters.
- New tasks and subtasks appear in the Action Center with their tracker, row and cell once they have a follow-up date.

## v0.6.97 — Readable text over wallpapers
Released October 24, 2026.

No database migration and no new Google permission.

- Page introductions, filter labels (Show clients, Client, Show archived), the client's Active status line and the "Archive requirements" note now sit on a soft, dark, rounded background, so they stay readable over clouds and sea. Text inside cards and panels is unchanged.

## v0.6.96 — Trackers: move rows, change column type, task links
Released October 23, 2026.

**Optional database migration:** apply schema v25 to use task links. Everything else in this release works without it. No new Google permission.

- **Move rows.** Select one or more rows and use **Top**, **Move up**, **Move down** or **Bottom**, or drag a row by its number. The order is saved for everyone. Moving is available only while no sort, grouping, search or filter is active, because the order you see must be the saved order.
- **Change a column's type.** In **Edit column…** choose a new type: Text, Long text, Number, Date, Link or Select. **Check the change** shows how many values convert and which would be cleared, with examples. Nothing is cleared until you tick the box and confirm, and saved views that sort or filter by the column are reset. Checkbox, Multi-select, Person, Secret and the columns that fill themselves cannot be converted.
- **Link tasks and subtasks to a row or a cell.** A row's panel has a new **Tasks and subtasks** card. Link as many tasks and subtasks as you need to the whole row or to one column's cell. The grid shows the count beside the row number and marks cells that have their own link. In the **Action Center**, each linked task and subtask shows the tracker, row and cell it came from, on its follow-up date in the Activities tiles and in the table; click it to open that row.
- **Readable footer.** The row count, legend, breadcrumb and save status sit on a solid rounded background, so they stay readable over a wallpaper.
- **More room in Full view.** Import, Export and Exit full view become small icon buttons, and the page title and spacing shrink, so the grid takes more of the window.

## v0.6.95 — Trackers: freeze, resize and align columns
Released October 23, 2026.

No database migration and no new Google permission.

- **Freeze columns.** Open a column's menu and choose **Freeze column**. Frozen columns come first and stay in view while you scroll sideways, so a long sheet keeps its Branch or Name visible. The first column stays frozen unless you unfreeze it. The frozen columns together are limited to about 700 px so the rest of the sheet stays usable.
- **Resize columns.** Drag the right edge of a column header (double-click it to reset), or choose **Narrow**, **Standard**, **Wide** or **Extra wide** in the column menu. Widths go from 60 to 800 px.
- **Align text.** Choose **Left**, **Center** or **Right** in the column menu. Numbers stay right-aligned and checkboxes centered unless you choose otherwise.
- **Labelled links.** In a Link column, type a short label before the address, such as `#1234 https://git.example.com/app/issues/1234`. The cell shows **#1234** and opens the ticket; pointing at it shows the address. Editing the cell shows the label and address again, a plain address works as before, and the CSV export writes the label and address.
- **Full text on hover.** Long text that is cut off in a cell now shows in full when you point at it.
- These settings belong to the tracker, so everyone who opens it sees the same layout. Only people who can edit the tracker can change them. Cells still show one line; the row panel shows the whole value.

## v0.6.94 — Trackers: Full view
Released October 23, 2026.

No database migration and no new Google permission.

- **Full view.** Open a tracker and click **Full view** (next to Export CSV). The top bar with Add client, Add task and the other page buttons is hidden, the left menu stays, and the grid uses the whole screen height so more rows show at once. **Exit full view** brings the top bar back. The choice is remembered in this browser, and leaving the tracker always shows the top bar again.
- **Room around the tracker.** The tracker pages sat flush against the left menu. They now have the same breathing space as other pages, and the grid height fits the screen so the page no longer scrolls just to reach the bottom.

## v0.6.93 — Collapsible left menu, colour fixes and a bundled font
Released October 23, 2026.

No database migration and no new Google permission.

### Collapsible left menu

- **More room for the page.** The panel button beside the logo collapses the left menu to a narrow strip of icons, and the same button opens it again. Hover an icon, or move to it with the keyboard, and a tooltip shows the module name. The unread count on Work Hub stays visible on its icon.
- **Remembered in this browser.** The choice is saved in the browser you used, not on your account, so a second computer starts with the menu open.
- **Still readable by screen readers.** The names stay in the page for screen readers, the current page is announced, and Escape closes a tooltip.
- **Small screens keep the existing layout.** Under 820 px wide the menu behaves as before and the button is hidden.

### Colours

- **Light and Gray looks.** Panels that stayed dark in these looks (the signed-in card, template cards, Action Center filters and activity badges, the archive note, drop-downs) now follow the chosen look, and grey helper text is darker so it can be read.
- **FSD and Test Case creators** follow the look chosen in the app instead of the computer's light or dark setting. The document paper stays white.
- **Messages.** Confirmations are blue and errors are red, so a failure no longer looks like a success.
- **Default look.** Primary buttons such as **Add task** are a clearer blue with white text.
- **Document Hub history.** The Active and Archive tabs, Row and Tile switch and the page-size drop-down were white on the dark wallpaper looks. They now match the page.
- **Smallest text.** Labels and badges that were 8 to 10 px are now 11 px. The text inside Gantt bars stays at 10 px.

### Font

- **Inter is now bundled with the app** (Latin letters, weights 400 to 700, SIL Open Font License) and loaded from the app itself, with no outside font service. The app already named Inter but never loaded it, so computers without Inter installed fell back to their system font. Numbers line up in table columns. Characters outside Western European languages still use the system font.

## v0.6.92 — Trackers, and recipient suggestions in the email composer and Document Creation
Released October 23, 2026.

One database migration (schema v24, for Trackers) and no new Google permission.

### Trackers (new)

A new **Trackers** page for sheets you shape yourself, for the things that never fitted a fixed screen: site rollouts, permit lists, defect logs, client ticket lists.

**Needs database migration schema v24.** Apply it before using Trackers (see the upgrade guide). Everything else works without it, and the Trackers page says so if it is missing.

- **Your own columns and rows.** Start from a template (Site rollout, POS installation & BIR permits, Defect & enhancement log, Client ticket tracker) or a blank tracker, then add, rename, move and delete columns. Column types: text, long text, number, date, checkbox, select, multi-select, person, link, and the protected and connected types below. A column's type cannot be changed after it is made. Limits: 100 columns, 5,000 rows per tracker, 200 trackers per account.
- **A fast grid.** Click or use the arrow keys to move, Enter or typing to edit, Tab to move right, Space to tick a checkbox, Delete to clear a cell, and a panel for each row. Long lists stay quick: only the rows on screen are drawn, and a tracker at the 5,000-row limit loaded, scrolled, searched and sorted smoothly in testing.
- **Filter, sort, group and views.** Filter by any column, sort, group, hide columns, then **Save as view** to keep it as a tab. Search looks across every shown column (never Secret columns). **Export CSV** downloads exactly what is on screen.
- **Link a row to a task, optionally.** Rows stand alone, and you can link any row to a task. Connected columns then fill themselves and are never typed in: **Task status**, **Task due date**, **Task owner**, **Sign-off status** (DocHub, including subtasks) and **Drive files** (including subtasks). Unlink and they go blank. A Git issue is a plain **Link** column.
- **Secret columns for access details.** Values are encrypted with the integration master key, masked on screen, never sent back with the rows, never in the CSV export and never in the row's history. **Reveal** shows a value for 30 seconds and is recorded (who, when, which column) in the row's history. If the record cannot be saved, nothing is shown. Each Secret column is revealable by editors or by Administrators only. Deleting a Secret column deletes its stored values.
- **Import a sheet.** Paste from Excel or Google Sheets, or choose a CSV file (up to 5 MB), then check what each column becomes: it guesses dates, numbers, yes/no, links and choice lists, flags password-like headings as Secret, and reports unreadable values instead of dropping them silently. Import into an existing tracker or create a new one.
- **Safe to share.** Changes save row by row. If two people edit the same row, the second is told and sees the current values instead of overwriting. Each row has a history of who changed what. A tracker can be made private (only you), archived (read-only, restorable) and, once archived, deleted permanently.
- **Access.** Trackers is a new module. Administrators receive it after signing in again; other people need it assigned under Users & Permissions → Module access (new Contributors have it by default). Viewers can open trackers but not change them, and cannot reveal secrets.

### Recipient suggestions


- **Suggestions while you type in To, Cc and Bcc**, like Gmail. Type part of a name or address and the matching people appear. Use the arrow keys with Enter or Tab, or click, to add one. The line stays plain text, so pasting a list still works, and typing in the middle of a line only replaces the person under the cursor.
- **Where the suggestions come from:** people you have emailed (read from your Gmail Sent folder, most emailed first), people who emailed you (from the emails saved in Work Hub), the email addresses on your clients, and your active teammates. Each suggestion says where it came from. Automatic senders such as no-reply addresses are left out, and so is anyone already on the email.
- **Ready as the composer opens.** The Sent folder is read in the background when the composer opens and kept for 10 minutes, so suggestions are quick. Someone you have just emailed from the tracker is available straight away.
- **Private to you.** The list is built from your own mailbox, kept only in server memory (never saved in the database), and never shown to anyone else. It is dropped when you disconnect Gmail.

- **Emails for signatories in Document Creation.** The **Name** field of each DRF signatory and each Sign Off signatory suggests people as you type (from the same sources, including your teammates and your own name). Choosing a suggestion fills in the name and the **Email (DocHub only)** field. If you type a full name that is exactly one known person and the email is still empty, the email is filled in when you leave the field, with a note to check it. If nobody matches, the email stays empty. If the same name has two different addresses, nothing is guessed: both are offered to choose from.
- **Safe with hand-typed emails.** An email you typed yourself is never replaced. An email that was filled in for a name is removed again if you change the name to someone else, so a signing request cannot go to the wrong person by accident. Enter only takes a suggestion you picked with the arrow keys.

### Notes

- Only the recent Sent folder is read (the latest 120 sent emails), plus the last 500 saved emails. People you emailed longer ago, or Google Contacts and the company directory, are not included.
- If Gmail cannot be reached, suggestions still come from saved emails, clients and teammates, and the Sent folder is tried again after two minutes.

## v0.6.91 — Replies copy everyone on the email
Released October 23, 2026.

No database change and no new Google permission.

### Changed

- **Reply by email now works like Reply all.** The sender gets the reply, and everyone else who was on the original email is added to Cc automatically. You no longer have to type them in. Your own address, including an alias the email was delivered to, is left out, and nobody is listed twice.
- **Remove them in one click.** The composer says how many people were copied and shows **Reply to sender only**. The Cc line stays editable.
- **A "Reply-To" address is honoured.** If the sender asked for replies to go elsewhere (a help desk address, for example), the reply goes there.
- **Replying to an email you wrote** goes to the people you sent it to, not back to you.
- **Works for emails already in Work Hub.** The recipients are read from Gmail when you click Reply, so earlier emails are covered too. If Gmail cannot be reached, the reply opens with the sender only and a short note asks you to add anyone else to Cc yourself.

### Notes

- Everyone who is copied sees your reply. Blind-copy recipients of the original are not visible to you, so they are not added.
- The limit of 25 recipients per email still applies. If an email has more people on it, the composer asks you to remove some before sending.

## v0.6.90 — Send document emails from the tracker
Released October 23, 2026.

No database change. Each person who wants to send approves one extra Google permission, once.

### Added

- **Send an email from the tracker, from your own Gmail.** The email goes out from your real address and appears in your Gmail Sent folder, like any email you send yourself. Open it from **Email** on a file saved to a task or subtask, **Email signed PDF** on a fully signed document, **Reply by email** on a Work Hub message, or **New email** in Work Hub.
- **Attach from Google Drive or your computer.** The Drive list shows the files the tracker saved to tasks and subtasks (signed DRF and Sign Off PDFs, saved email attachments, generated documents), with search and a client filter. Attachments can total 12 MB, which keeps the email under Gmail's 25 MB limit. Program files such as `.exe` are refused up front, as Gmail refuses them.
- **Linked to the task or subtask.** Every email must be linked to at least one task or subtask. A private copy is kept in Work Hub, marked **Sent**, and appears in the conversation thread. A short note (recipient, subject and file names, never the message) is added to the task's activity so the team can see that the email went out. Blind-copy recipients are left out of the note.
- **10 seconds to undo.** After you press Send, a bar shows a countdown with **Undo** and **Send now**. Undo reopens the email so you can correct it. Keep the page open during the countdown; the browser asks before you close the tab while an email is waiting.
- **Replies stay in the conversation.** Replying from Work Hub keeps the email in the same Gmail thread, with the recipient, subject and quoted message filled in.
- **No double sends.** Each email carries a one-time reference, so a double click, a retry after a dropped connection, or a slow network cannot send it twice. If Google cannot confirm that an email was sent, the tracker says so and asks you to check your Gmail Sent folder rather than sending it again.
- **Optional signature.** A signature you type in the composer is added to new emails on that browser. Gmail does not add your Gmail signature to emails sent through the API.

### Setup

1. In your Google Cloud project, open **Google Auth Platform → Data Access** and add the scope `https://www.googleapis.com/auth/gmail.send`. Google lists it as a *sensitive* scope (`gmail.readonly`, which Work Hub already uses, is *restricted*).
2. Each person who will send opens **Work Hub → My integration settings** and chooses **Allow sending email**, then approves sending on Google's page and leaves every box ticked. This is needed once. Plain reconnects keep the permission.
3. People who only read email are not asked for anything new.

### Notes

- Sending uses each person's own Gmail account. There is no shared mailbox.
- It is for document emails: plain text, with attachments. There are no drafts, no scheduled sending and no HTML formatting.
- If your Google app is still in **Testing**, Google expires each connection after 7 days and people must reconnect. Publishing the app removes that limit.
- Files can only be attached if the tracker saved them to a task. A signed document with no linked task is saved to its Client / Project folder and cannot be attached from the list.

## v0.6.89 — Google Drive in Document Creation
Released October 23, 2026.

No database change. It uses the Google Drive connection from v0.6.87, so an account administrator must have connected Google Drive in **Settings → Integrations**.

### Added

- **Signed documents file themselves.** When DocHub shows a DRF or Sign Off document as fully signed, the signed PDF is saved to the shared Google Drive under **Client / Project / Task / Subtask**, following the task or subtask linked in DocHub options (for example, DRF Creation). It is also listed on that task under **Saved to Google Drive**, and a system comment records where it went. If no task is linked, it goes to the **Client / Project** folder. If neither a task nor a client is linked, or Drive is not connected, the document says why and nothing is lost.
- **Failed saves are retried.** A Google Drive problem never affects the signature. The save is retried by the background check a few times, and the document card shows a **Save to Google Drive** (or **Retry**) button. The same button files documents that were signed before this release. Only documents that become fully signed after this release are filed automatically.
- **Choose from Google Drive in DRF Creation.** Next to the COR upload, a picker lists the files the tracker saved to task and subtask folders (for example a COR saved from an email), with search and a client filter. The chosen file is used exactly like one chosen from the computer. It passes through the tracker to your browser and is not stored.
- **Save to Google Drive for generated documents.** After you generate a BRD, FSD or test case suite, a bar offers to file it under a task or subtask you choose.

### Notes

- The app can only see files it created (the narrow `drive.file` permission), so the picker lists files saved through the tracker. Files added to those folders by hand in Drive are not listed.
- Requirements Traceability exports are not filed to Drive yet.

## v0.6.88 — Save to Drive works on every message in an email thread
Released October 23, 2026.

No database change.

### Fixed

- **"Create a task from this email first" appeared even after a task was created.** A thread in Work Hub lists every message in it, each with its own attachments, but a task was linked only to the message that was open when it was created. An attachment on an older message in the same thread therefore saw no tasks. **Save to Drive** now offers the tasks, and their subtasks, created from any message in that thread. The same check applies when saving, so a different thread, or another user's copy of the thread, still cannot file into those tasks.
- The task list in the picker is now reloaded each time it opens, so a task created after the picker was first opened shows up without leaving the page.
- The empty-picker message now says that tasks made on the Tasks page are not linked to an email, and points to **Create a project task** in Work Hub.

## v0.6.87 — Save Gmail attachments to Google Drive task folders
Released October 23, 2026.

**Database migration required:** apply schema v23 before connecting Google Drive. It runs on Supabase and on plain PostgreSQL (Northflank).

### Added

- **One shared Google Drive per account.** An account administrator connects it in **Settings → Integrations → Google Drive — team folder**. It uses the account's existing Gmail OAuth client and callback address. In Google Cloud, only the Google Drive API needs to be enabled; no new redirect URI is needed.
- The app asks only for access to files and folders it creates (`drive.file`). It creates a **BA Client Ops Tracker** folder and, inside it, one folder per client, project, task and subtask. Share that folder with your team, or move it into a shared drive.
- **Save to Drive in Work Hub.** After you create a task from a Gmail message, each attachment has a **Save to Drive** button. Pick the task or one of its subtasks, and the file is copied from Gmail to `Client / Project / Task / Subtask` in Drive. The app keeps no copy.
- The task, or subtask, shows the file under **Saved to Google Drive** with an **Open in Drive** link, and the activity log records the save.
- An email that created several tasks lists all of them, with their subtasks. Archived work isn't offered. Saving the same file to the same task twice is refused.
- Folders follow the records: if a task is renamed, its folder is renamed. If a folder is deleted in Drive, it is created again on the next save.
- Only the email's owner can save its attachments, and only to tasks created from that email. Viewers cannot save. Drive links on tasks can only be written by the server, never by a browser save.

## v0.6.86 — Download Gmail attachments from Work Hub
Released October 23, 2026.

### Added

- Gmail attachments in **Work Hub** are now links. Click a file name in a message or its thread to download that file.
- The file is fetched from Gmail at the moment you click and passed straight to your browser. It is **not saved** in the database or on the server. If the email or the attachment has since been deleted in Gmail, Work Hub says so.
- Only the user whose mailbox the message came from can download its attachments. Every download checks the user, the account and Work Hub access first.
- Newly synced messages also show each file's size. Messages synced before this version download the same way; they just don't show a size.
- Files always download and never open inside the app. This also applies to HTML and image files, so a file sent by email cannot run inside the app.
- No new Gmail permission is needed. Gmail continues to use read-only access.

No database migration is needed.

## v0.6.85 — Readable BRD and FSD previews
Released October 21, 2026.

### Fixed

- The **BRD preview** was close to unreadable in the dark appearance and with wallpaper themes: headings, table cells, lists and the summary came out in pale grey on the white page (a contrast of about 1.1 to 1, where 4.5 to 1 is the minimum). The dark workspace's text colors were reaching the page that stands for the Word document.
- The BRD and FSD previews now keep dark text on white in every appearance (dark, light and the older appearance), every wallpaper theme and both operating-system color preferences. Table headers on the FSD preview in the older appearance with a wallpaper theme, the notes inside the "Partial draft" warning, and the Edit preview inputs, delete buttons and "Add" buttons on the BRD page are covered too.
- The Word exports are unchanged.

No database migration is needed.

## v0.6.84 — FSD and BRD generation survive unreadable AI replies
Released October 21, 2026.

### Fixed

- Generating an FSD preview could stop with "The AI returned an invalid document. Your draft is retained; retry with a smaller scope." The AI had finished, but its reply contained a formatting slip the app could not read — typically a line break or an unescaped quotation mark inside the text, which is more likely in long documents or when the sources quote on-screen messages.
- The app now repairs these slips when it can do so safely (line breaks and tabs inside text, quotation marks inside text, trailing commas, extra words or code fences around the document). If the reply still cannot be read, it asks the AI once more, with a reminder to return clean JSON, before showing an error. The BRD preview gets the same repair and retry. Source reviews and the older source-map step repair slips as well but do not retry.
- If both attempts fail, the message now says the reply could not be read and that trying again usually works, instead of suggesting a smaller scope. The draft and sources are kept as before.
- When a reply cannot be read, the server log records only its length and shape, never document text.

No database migration is needed.

## v0.6.83 — More Sign Off forms and configurable Waiting on
Released October 21, 2026.

### More Sign Off documents

- **Document Creation → Sign Off Document** now offers five forms: Production Deployment Form, **Go Live Sign Off** (the button was labelled "Sign Off Form"), and three new forms: **UAT Sign Off**, **UAT Deployment Approval** and **Training Sign Off**.
- The three new Word templates are styled like the existing two. UAT Sign Off and Training Sign Off use the Go Live layout (Prepared By and Date header, Name / (Date) signature lines). UAT Deployment Approval uses the Production layout (page-number header, stacked signature blocks with a Date line). All five share the iRipple logo, fonts, shaded labels and table borders.
- Everything on the new forms is editable before you generate: the detail values, the wording of every section (the standard wording from the supplied forms is pre-filled and can be restored), and the table rows. UAT has Summary of Tested Modules, High Priority Issues and Remaining Issues tables; Training has Training Activities Completed. Add or remove rows in the form; blank rows are left out of the document.
- Product Deployed uses the same product list as the other forms, and the version is typed in. UAT and Training take a start date and an optional end date, printed as `MM/DD/YYYY to MM/DD/YYYY`. UAT Deployment Approval has a Target Deployment Date, a Deployment type (suggested options or your own wording) and an Enhancement name shown under "CLIENT ENHANCEMENT".
- Each form starts with two iRipple and two client signatories and allows up to 20 per side. Attachments, DocHub preparation, filenames and Reset work as before. UAT Deployment Approval references start with `PAF-`; UAT and Training start with `SOF-`. Suggested filenames start with `UAT-`, `UAD-` and `TRN-`.
- **Settings → Templates** has a card for each new form to upload your own Word template, remove it, or restore the built-in one. Uploads are checked for the required mapping tags. Custom uploads for the new forms need `schema-v22`; the built-in templates work without it.
- Known limitation: section wording is plain text, so bold, underline and superscript emphasis from the supplied forms is not carried over (for example, Training Objectives uses "Barter™").

### Configurable "Waiting on" options

- Internal Admin → Platform settings → choose an account → **Task configuration** now has a **Waiting on options** list. Add, rename, reorder and remove options per account, the same way task statuses are managed.
- The first option is the default for new and reopened tasks. One option marks a task as done (Done by default). It can be renamed but not removed, and completing a task still sets it.
- Renaming an option moves every task that uses it to the new name when you save. An option that tasks still use can't be removed until they are moved.
- The task forms, task filter, Board view, Work Hub → Create task, Reports, the BA Assistant and email/Discord capture all use the account's list. Accounts that never change it keep the previous six options, so nothing changes until an admin edits the list.
- The Action Center "Waiting on Dev" card follows the Developer option (including a renamed one). If an account removes it, the card shows "Waiting on others".
- Users should reload their workspace after the list changes, as with status changes.

## v0.6.82 — Task board, effort tracking and fixes
Released October 20, 2026.

### Schedule and waiting-on for linked tasks

- Work Hub → GitHub/GitLab → Linked work → Create task now has a **Waiting on** field (default Me) and a **Task schedule** with optional start, due and follow-up dates, matching the main task form.
- A due date earlier than the start date is blocked in the form and rejected by the server. Omitted fields keep the previous behaviour (waiting on Me, no dates).

### Fix blank page after a deploy

- Fixes a blank page with "Expected a JavaScript-or-Wasm module script but the server responded with a MIME type of text/html" in browsers that had the site open or cached before a deploy. The browser kept an old `index.html` that pointed at asset files the new build no longer has, and the server answered those requests with the HTML page.
- `index.html` is now sent with `Cache-Control: no-cache`, so browsers check for a new version on every load. Hashed files under `/assets` are cached for a year, since their names change with each build.
- A missing file under `/assets` now returns 404 instead of the HTML page.
- A tab left open across a deploy reloads itself once when it can't load a code chunk.
- After this is deployed, a browser that is already stuck needs one hard refresh (Ctrl+Shift+R). No further cache clearing is needed after that.

### Task board and effort tracking

- **Board view for Tasks.** Switch the Tasks page between Table and Board. Group columns by status (from your configured task statuses) or by who the task is waiting on. Drag a card to another column, or use its Move menu, to change its status or waiting-on. Closed statuses and Done start collapsed. Cards show priority, due or follow-up date, client and project, subtask progress, comments, assignee and effort. The chosen layout is remembered per user.
- **Effort estimates.** Tasks and subtasks have an optional Estimate (hours) field. A main task without its own estimate uses the sum of its subtasks' estimates.
- **Time logging.** The task editor has an Effort section showing estimate, logged and remaining or over-estimate time, a breakdown by category, and a Log time form (date, hours in quarter-hour steps, category, optional note, and which subtask to log against). Quick +15m/+30m/+1h buttons fill the hours. Main tasks include time logged on their subtasks. People can remove their own entries; Administrators can remove any entry.
- **Effort report.** Reports has a new Effort panel for the selected range, client, project and user: hours logged, estimate vs actual, tasks with time but no estimate, hours by client (within vs over estimate), hours by category, hours by user against capacity (40h per week for now), the biggest overruns, and a CSV export of time entries.
- Time entries are written only through `POST /api/tasks/:taskId/time-entries` and `DELETE /api/tasks/:taskId/time-entries/:entryId`, which record the signed-in user as the author. Workspace saves keep the stored entries and validate estimates. Logging time does not cause save conflicts for other people editing the workspace.

### Security hardening

- Changing your email address or password in My profile now requires your current password, with a limit on wrong guesses.
- Sessions now expire on the server: 8 hours after sign-in, or 2 hours without activity (`SESSION_IDLE_TIMEOUT_MINUTES`). Expired sessions are cleaned up automatically.
- Failed sign-ins are limited per address and per user as well as per address-and-user, so one password tried against many users, or one user attacked from many addresses, is stopped.
- Internal Admin can only view data or change its own password and recovery email until the bootstrap password is replaced.
- Add baseline security headers: no content-type sniffing, no framing, referrer and permissions policies, and HSTS in production.
- Non-administrators no longer receive other users' email addresses and phone numbers.
- Evidence and DRF routes require a tenant workspace login like the rest of the workspace routes.
- Add `npm test` and run the authentication tests in CI.

**Database:** no new migration. Estimates and time entries are stored on the task record.

## v0.6.81 — Multiple tasks from one email
Released October 12, 2026.

- Create multiple distinct tasks from the same Work Hub email without signing out or closing the browser.
- Reject duplicate task titles for the same client/project, ignoring case and repeated whitespace.
- Keep the message and task form open after saving. Retain client, project and assignee; clear title and description for the next task.
- Prevent rapid duplicate clicks and preserve saved tasks if a subsequent refresh or message-badge update fails.

**Database:** no new migration. Full notes.

## v0.6.80 — Sign Off Document
Released October 11, 2026.

- Rename the module to Sign Off Document.
- Switch between Production Deployment Form and the supplied Go Live Sign Off Form.
- Edit retained narrative sections and add signatories beyond the initial two per side.
- Keep separate drafts and attachments while switching forms.

**Database:** schema v21 is needed for optional custom Go Live template management. Built-in generation uses the existing table. Full notes.

## v0.6.79 — FSD missing-input guidance
Released October 11, 2026.

- Name missing information and unavailable/failed sources before generation.
- Keep failed uploads visible so users can replace or retry them.
- Show contributing, partially used, skipped, irrelevant and excluded sources.
- Generate Anyway uses verified available content and retains TBD placeholders for unavailable information.

**Database:** no new migration. Full notes.

## v0.6.78 — Work Hub login and manual sync
Merged October 9, 2026.

- Sync connected integrations once at sign-in.
- Refresh now syncs all connected integrations; individual Sync buttons refresh one source.
- Remove timed/focus-driven Work Hub sync and automatic continuation.
- Preserve saved per-user pages until the relevant source is refreshed.

**Database:** no new migration for the sync change. Full notes. This supersedes the Work Hub polling described in v0.6.76/v0.6.77.

## Earlier updates

| Version | Main change | Database action |
| --- | --- | --- |
| v0.6.77 | Active-view refresh and reduced background reads | No new migration |
| v0.6.76 | GitHub / GitLab provider selection | Schema v20 for GitLab; v19 if GitHub is not installed |
| v0.6.75 | Personal GitHub Work Hub integration | Schema v19 |
| v0.6.74 | FSD custom features and supporting screenshots | No new migration |
| v0.6.73 | FSD readiness checklist and Generate Anyway | No new migration |
| v0.6.72 | DocHub native signatory reminders | No new migration |

The release archive contains the older version notes and verification reports. SMTP reminder delivery introduced in v0.6.70 was superseded by DocHub-native reminders in v0.6.72; SMTP remains applicable to password recovery.
