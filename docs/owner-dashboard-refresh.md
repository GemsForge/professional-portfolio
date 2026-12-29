# Owner dashboard Worker refresh (#211, #212, #269, #300, PORT-337)

The studio dashboard (`/admin/dashboard`) shows one snapshot,
`owner/dashboard/snapshot.json` in R2. The Worker is its only writer: it
reads Notion, GitHub, Cloudflare and Google itself. The Apps Script push and
its signed `POST /api/owner-dashboard/ingest` endpoint (#210) were removed in
#212. That path now needs an owner session like the rest of the API, so an
old push gets 401.

## Release gate (production)

Before the release PR that carries #212 into `main`, confirm both on the
production Worker. Without them, production has no writer once the push
endpoint is gone:

- the four Google secrets are set (see "Google access" below), and
- the `DASHBOARD_WORKER_REFRESH` production variable is `on`.

If the switch is on but a Google secret is missing, each cron run logs
"Google access is not set up" in Workers Logs, and calendar, mail and work
folders show "Google access is not set up." instead of looking current.

## Staying in sync (#269)

- **The page reloads itself.** An open, visible tab re-reads the snapshot every
  minute and again when it regains focus. A reload that fails keeps the data
  on screen and says so in the top bar.
- **Refresh now** (top bar) runs one group on demand: the one the cron runs
  next, which is the one refreshed longest ago. Then it reloads and names the
  group, or any section that failed. A second click within two minutes runs
  nothing and says how long to wait (#439). It works on staging.
- **Why only one group (#439):** on 16 Dec 2026 one click ran all five groups
  back to back, 200 to 650 ms CPU each. Beside the cron, that pushed the
  Worker past the Workers Free 10 ms CPU limit, and Cloudflare answered every
  dashboard request with Error 1102 for a few minutes. The two-minute gap is
  kept in the empty R2 object `owner/dashboard/manual-refresh`; the cron never
  reads it. To refresh more groups, wait two minutes between clicks, or name a
  group in the console snippet below.
- **The header names the oldest source.** When a source needs attention it
  reads, for example, "Refreshed Dec 9, 9:50 PM · 3 sources need attention ·
  oldest data Dec 8, 11:09 PM". If no run has finished for 20 minutes it
  says "no refresh since" with the age, and never "all sources current".
  Staging has no cron, so it shows this until you press Refresh now.
- **Incomplete cron runs are logged.** A skipped run or one with section
  errors writes "Owner dashboard: refresh incomplete" with the run summary
  to Workers Logs; a run that throws writes "Owner dashboard: refresh
  failed". Summaries hold section names and error text, never data.
- **Leads are live.** The Leads panel reads open Messenger conversations from
  the inquiries database on every load, not from the snapshot. Without
  `INQUIRIES_DB` it shows "Messenger is not set up yet."

The GitHub tick also counts open pull requests: one extra request per mapped
repository, inside the same 45-request budget.

## Retiring the Apps Script push (owner, once)

Do this after the Worker refresh below is on in production and the
dashboard matches the Google Site. Until then, a push only logs a "Studio
push rejected: 401" warning and changes nothing, so the order is safe.

1. In the Apps Script project, delete `pushSnapshotToStudio_` and its call at
   the end of `refreshDashboard()`.
2. In **Project Settings → Script properties**, delete
   `DASHBOARD_INGEST_SECRET` and `DASHBOARD_INGEST_URL`.
3. Delete the Worker secret on each environment:

   ```bash
   npx wrangler secret delete DASHBOARD_INGEST_SECRET --name <worker name>
   ```

The Google Site keeps working from Apps Script until you retire it
separately.

## Worker refresh (#211)

The Worker reads Notion, GitHub and Cloudflare itself, so those tokens live
with the site. The cron is off until you switch it on.

How it runs (`lib/owner-dashboard-refresh.ts`):

- One cron, `*/5 * * * *`, on production only (`cronsFor` in
  `scripts/deploy-target.mjs`). Each tick runs one group: Notion (projects and
  My Tasks, then the #508 Dev engine picks and the #509 Google Workspace picks), then GitHub (Project stage counts and merged PRs), then Cloudflare
  (deployments, 24-hour Worker errors and an uptime check), then progress
  (goal milestones and, without a Time Log, hours estimated from commits). Each
  group refreshes every 20 minutes. The progress group (#343) used to ride on
  the GitHub tick; with nine mapped repositories that tick used its whole
  budget, so Hours and goal progress never loaded.
- A run stops at 45 outbound requests, under the Workers Free limit of 50. If
  a group needs more, its section shows "Refresh stopped at the Workers
  subrequest limit." and keeps its last good value.
- The GitHub group (#343) saves each repository's Project id for a day and
  stops cleanly at the limit: the next run carries on from the repository it
  stopped at, and repositories not read yet keep their last good counts and
  pull requests. It only reports the limit when a run could read nothing.
- Hosted projects (#343): an account the Cloudflare token can't read is named
  on the panel by its site, and the other accounts still list. The fix is to
  give the token Workers Scripts Read and Pages Read on that account.
- Limits and access (#396): each mapped production site appears with the
  24-hour Worker request count already saved by Site health. A site with no
  Worker, or analytics the Cloudflare token could not read, says usage is
  unavailable instead of showing zero. The panel names the Site health update
  time; Cloudflare request quota remaining is not inferred from these counts.
- Each section fails on its own and keeps its last good value. A revoked token
  shows a stale note on that section only.
- `activity` is rebuilt after every run from what is saved.

Turning it on (owner):

1. Set up Google access (below), so the Worker can read the mappings from
   the configuration Sheet.
2. Set the read-only tokens as Worker secrets on the target Worker
   (`npx wrangler secret put <NAME> --name <worker>`):
   - `NOTION_TOKEN` and `NOTION_USER_ID`
   - `GITHUB_TOKEN`, plus `GITHUB_TOKEN_<OWNER>` for any owner it can't read
     (for example `GITHUB_TOKEN_OTHER_ORG`)
   - `CLOUDFLARE_TOKEN` (read-only, for every account in the Projects tab) and
     `CLOUDFLARE_ACCOUNT_ID` (fallback for rows without an account)
3. Check each group before switching on. Signed in as the owner, run in the
   browser console on `/admin/dashboard`:

   ```javascript
   const group = 'notion'; // then github, cloudflare, progress, workspace
   console.log(await (await fetch('/api/owner-dashboard/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ group }) })).json());
   ```

   Run one group at a time, two minutes apart (#439): a sooner call answers
   429 with how long to wait. Each result lists the request count and any
   section errors, never data.
   Compare the page with the Google Site.
4. For production, set the GitHub `production` environment variable
   `DASHBOARD_WORKER_REFRESH` to `on` and deploy. Staging never runs the cron;
   use step 3 there.

To switch it off, set the variable to `off` (or delete it) and deploy. The
page then keeps the last snapshot, with its refresh time, until you switch
it on again or run a group by hand.

## Google access (#212)

The Worker reads Google itself with one read-only grant: the configuration
Sheet, the calendars, the work folders and the Gmail follow-up count.

Google Cloud setup, already done (7 Dec 2026):

- Project `owner-dashboard-517023` in the gemsforge.com organization, with the
  Gmail, Calendar, Drive and Sheets APIs enabled.
- Consent screen "GemsForge Owner Dashboard", audience **Internal**. Internal
  apps skip Google's verification, and their refresh tokens don't expire
  after 7 days the way External "testing" ones do.
- Scopes, all read-only: `gmail.metadata` (labels and headers, never message
  bodies), `calendar.readonly`, `drive.metadata.readonly`,
  `spreadsheets.readonly`.
- OAuth client `owner-dashboard-consent`, type Desktop app. Google shows its
  secret only once, when it is created or added; it can't be downloaded
  later. Keep it as `~/Secrets/owner-dashboard-oauth.json` in the form
  `{"installed":{"client_id":"…","client_secret":"…"}}`, outside the
  repository. If it's lost, use **Add secret** on the client page and delete
  the old one.

Granting access (owner, once per environment):

1. Run the consent helper with the downloaded client file. It opens Google's
   consent page, waits for the answer on `127.0.0.1`, and copies the refresh
   token to the clipboard without printing it:

   ```bash
   node scripts/google-consent.mjs ~/Secrets/owner-dashboard-oauth.json
   ```

2. Store the four Worker secrets, pasting each when prompted. Use
   `--copy client-id` and `--copy client-secret` on the helper to put the
   client values on the clipboard the same way:

   ```bash
   npx wrangler secret put GOOGLE_REFRESH_TOKEN --name <worker name>
   npx wrangler secret put GOOGLE_CLIENT_ID --name <worker name>
   npx wrangler secret put GOOGLE_CLIENT_SECRET --name <worker name>
   npx wrangler secret put DASHBOARD_CONFIG_SHEET_ID --name <worker name>
   ```

   `DASHBOARD_CONFIG_SHEET_ID` is the part of the configuration Sheet's URL
   after `/d/`. Clear the clipboard afterwards: `pbcopy < /dev/null`.
3. Add a `Settings` tab to the Sheet with `Key` and `Value` columns, holding
   the values Apps Script keeps in code (`NotionProjectSource`,
   `ProjectsLink`, `TasksLink`, `CloudflareLink`). A key that is missing keeps
   the value already saved in `owner/dashboard/config.json`. On a fresh
   environment with nothing saved, the Sheet read still succeeds, but the
   Projects card fails on the Notion tick until `NotionProjectSource` is
   set.
4. Check it: run the `cloudflare` group with the console snippet above. A
   result without `errors.config` means the Sheet was read.

How it runs (`lib/owner-dashboard-google.ts`):

- Once all four secrets are set, the Cloudflare tick also reads the Sheet:
  one token exchange, one tab list and one batch read (3 requests). A tick
  with no saved mappings reads it too.
- It reads the same tabs as `readConfig_` (Projects, NotionTasks, Calendars,
  DriveFolders, Highlights), keeps only `Enabled = yes` rows, and saves them
  to `owner/dashboard/config.json`. A failed read keeps the saved file. The
  optional Settings tab and the #510 list tabs (Renewals, Booking, Notebooks)
  ride in the same batch read when they exist, so they cost no request.
- The same tick then refreshes **calendar** (one request per page of each enabled
  calendar, usually one, 13 weeks back to 7 days ahead, as `loadCalendar_`) and
  **documents** (one request per enabled folder, its three newest files, as
  `loadDocuments_`). An unreadable calendar or folder fails only its section,
  with its label in the note.
- It also refreshes **mail** (two requests, as `loadMail_`): the number of
  threads under the Gmail label `Dashboard/Follow-up`. It reads label
  totals only, never messages. A missing label fails the section with
  "Create Gmail label Dashboard/Follow-up." and keeps the last count. An emoji
  or symbol in front of the name is ignored, so "🏷️ Dashboard/Follow-up" counts (#269).
- If the grant expires or is revoked, the run keeps the saved mappings,
  refreshes everything else, and Recent progress lists "Configuration Sheet"
  as a partial source. Calendar, mail and documents keep their last good values
  and show the same note. The refresh result says "Google access has expired or
  was revoked. Run the consent helper again." Repeat steps 1–2 for the
  refresh token only.
- To revoke access: myaccount.google.com › Security › Third-party
  connections › GemsForge Owner Dashboard › Delete all connections.

## Status panels (#300)

Six more sections ride on the existing ticks, inside the same 45-request
budget. A section that runs over the budget keeps its last good value with
"Refresh stopped at the Workers subrequest limit." A section that has never
been written shows "not set up" on its panel, never a zero: its chip reads
"Not set up" (not "0 hosted", "0 projects" or "0 recent") and its note "…is
not set up yet". A failed section with no saved value reads "Unavailable";
a zero count shows only when the source was read and really has none. The header counts it only once
it has failed, so older snapshots don't report six sources needing attention.

| Section | Tick | Requests | Source |
| --- | --- | --- | --- |
| `goals` | Notion, then GitHub | Notion: 1 per 100 goals + 1 per In progress goal without a milestone + 1 write per changed goal. GitHub: 1 per milestone | Notion "GemsForge Goals" and GitHub milestones |
| `notionPages` | Notion | 1 | Notion search (100 most recently edited pages; kept if the owner edited them last) |
| `devtime` | Google (Cloudflare tick) when `TimeLogSheetId` is set, else GitHub | 1, or 1 per mapped repository (up to 3 when a repository has more than 100 commits in 30 days) | Time Log Sheet, or commit timestamps (bot commits left out) |
| `hosted` | Cloudflare | 2 per account | Workers scripts and Pages projects |
| `drive` | Google (Cloudflare tick) | 1 | Drive files ordered by "modified by me" |
| `recaps` | Google (Cloudflare tick) | 3 (list + two batches of 50) | Sent Gmail headers |

Title bands (#345): any configuration tab may have a title row, a one-line
description and blank spacer rows above its column names, like the budget
tracker. The reader takes the first row with two or more filled cells as the
column names and skips everything above it, so a title must stay in one cell
(merged across columns is fine).

Settings tab keys (all optional):

- `GoalsSource`: the goals data source ID. Default: "GemsForge Goals"
  (`44e4b010-fc9d-4cd0-870f-469f0b92afde`).
- `GoalsBoardLink`: the board the panel footer links to.
- `TimeLogSheetId`: the "GemsForge Time Log" Sheet ID (the part of its URL
  after `/d/`). Without it, dev time is estimated from commits. To switch the
  Time Log off, keep the `TimeLogSheetId` row and clear its value: the next
  Cloudflare tick clears the saved ID, Hours per project goes back to commit
  estimates on the GitHub tick, and the Time Log line in Device ↔ cloud sync
  reads "Not set up". Deleting the row instead keeps the last saved ID (#304).
- `DriveRootTarget` (#509): the most files and folders you want sitting
  directly in My Drive, a whole number. The Drive cleanup card compares the
  root count with it. A blank value means "No target set"; deleting the row
  keeps the last saved target.

**Goals.** Every goal with Status "In progress" is shown, with no cap. For
each one the panel shows its name, Scope, a progress bar, Next step and the
days since its row was last edited. A goal idle for 14 days or more is
marked Stalled. Progress is closed ÷ total issues in the goal's
"GitHub milestone" (pull requests excluded, up to 100 issues), read on the
GitHub tick. When that field is empty or links to a GitHub Project instead
of a milestone, progress comes from the page's to-do checklist. With neither,
no progress is shown (never 0%). Next step is the milestone's oldest open
issue. The Notion tick writes Progress and Next step back to the row, only
when they changed. **This needs a Notion token with update access to the
Goals database**; with a read-only token the panel still loads and says the
write-back failed. A write-back counts as an edit in Notion, so it resets
the idle days. That only happens when progress or the next step really
moved. The footer counts goals in Next and Blocked and links to the board.

**Dev time.** The owner's "GemsForge Time Log" Sheet already estimates hours
from commits, Claude sessions and sent mail with the same invoice hours
standard (60-minute gap, 15-minute lead-in). When `TimeLogSheetId` is set, the panel sums its `Blocks` tab
(`Date`, `Est. hours`, `Project`) per project for this week (from Monday,
New York time) and the last 30 days. Without it, the GitHub tick estimates
from each mapped repository's commits in the last 30 days for the table (up to 300 per
repository, bot commits left out), using the invoice hours standard: commits
under 60 minutes apart are one session, and each session gets a 15-minute
lead-in.
The panel, titled **Hours per project**, names which source it used. It sits
directly above Recent progress (whose activity grid is unchanged) and
follows its project filter: picking a project highlights that project's
hours row. On wider screens Projects in motion fills the left column and Hours sits above Recent progress on the right.

**8-week chart (#298).** Above the table, a small column chart shows total
hours for each of the last 8 weeks (Monday start, oldest first, this week
last), from the same source. The Time Log counts every `Blocks` row in those
weeks; the commit estimate reads commits from the chart's first Monday (still
up to 300 per repository). Each week's hours are in text for screen readers.

**One screen (#298).** On desktops (at least 1280 px wide) the panels take the
height left under the summary cards, and the main and side columns each scroll
on their own (both take keyboard focus). The title and lead share a line, each
summary card puts its number beside its detail, and the refresh status in the
top bar stays on one line (full text on hover). Smaller screens scroll the page.

**Scrolling.** Goals and Next up show their first two items (goals, or
days) and scroll the rest inside the card, so every card keeps a steady
height. A scrolling list is focusable so it can be scrolled by keyboard.

**Layout.** The main column is a two-column grid with no gaps: Goals
beside Next up (the combined agenda); Hosted projects (full width);
Projects in motion in the left column spanning two rows, with Hours per
project directly above Recent progress in the right column (one column on
phones).
Cards in a row stretch to the tallest one.

**Hosted projects.** Every Worker script and Pages project on each mapped
Cloudflare account (`CloudflareAccountId` in the Projects tab, else
`CLOUDFLARE_ACCOUNT_ID`). Type is API when the name contains `api` as a
word, else UI. Errors in 24 hours and up or down come from the same tick's
site checks, so only projects mapped in the Projects tab have them; the rest
show "—" and "Not checked" rather than a guess. The read-only token needs
**Workers Scripts: Read** and **Cloudflare Pages: Read**.

**Recent Drive files.** The ten files the owner modified most recently
directly inside the watched folders (DriveFolders tab rows with Enabled=yes),
in one request, metadata only. With no watched folder the section says so
instead of listing all of Drive.

**Recaps.** The latest sent email per project or client with "Recap" in the
subject. The `gmail.metadata` grant reads headers only and cannot search,
so the Worker lists the newest 100 sent messages and reads their Subject, To
and Date headers in two Gmail batch requests of 50 (Gmail rate-limits parts
of larger batches). A recap older than the last 100
sent emails is not found. The one-line summary is the subject's text, not
the body. The project is taken from the subject: in "Aura Logbook recap:
sync shipped" it is Aura Logbook, with "sync shipped" as the summary. A
subject such as "Weekly recap" alone uses the recipient's name.

**Next up (Calendar).** Next up and the Calendar are one panel, titled
Next up, beside Goals. It is an agenda: each day gets a date tile
(weekday, day number, month; today's is filled in the accent colour), and its
events show the time first with an accent bar. It lists events from the next 7 days, grouped by
day, with start and end times (or "All day") and a link to each event. It
uses the calendar read the Cloudflare tick already makes (now also asking
for each event's end time and link), so it costs no extra requests. Each day
also lists the Notion tasks due that day (dashed gold bar, "Due", source and
status); overdue tasks stay in the Tasks due card.

**Tasks due card.** The card now splits overdue tasks (due before today)
from those due this week (today to seven days ahead), names the Notion task
databases in its detail line, and opens a list of every counted task with
its database, status, due date and link (up to 50).

**Card footers and tags (#300).** Each card's routine "Updated …" note is small text at the card's base; a stale-data warning still shows at the top. In Next up, every item carries a kind tag (Meeting, or the event's category, versus a dashed-outline Task), and Notion statuses are colour-grouped: blocked in red, in progress in amber, not started outlined, done struck through. The Goals footer reads "Goals up next: N · Goals blocked: N" (goals whose Status is Next or Blocked).

**Tasks due (#300).** The card counts the open issues in each In progress goal's GitHub milestone (read on the GitHub tick, up to 25 per milestone) plus the Notion task lists enabled in the NotionTasks tab (Workshop Planning and Content Calendar). Its list groups stories under their goal and tasks under their Notion list; each row names its source (`owner/repo#n` or the list). A story takes its milestone's due date (read from the issue, no extra request), so it counts as overdue or this week like a Notion task; a story whose milestone has no due date says "No due date" and is counted apart. The Goals data source is never read as a task list, even if a NotionTasks row still names it.

**Hosted projects hosts (#300).** Each row shows its host's logo and name (16px SVGs in `public/assets/hosts/`). A Projects row with a `CloudflareWorker` is Cloudflare; otherwise the optional **HostProvider** column on the Projects tab names the host, either by name (`Azure Static Web Apps`, `Google Sites`) or by the CNAME target the hostname points at (`*.azurestaticapps.net`, `ghs.googlehosted.com`). For aura.gemsforge.com set HostProvider to `Azure Static Web Apps`; for dashboard.gemsforge.com set it to `Google Sites`. Those sites get a row with this tick's uptime check; deploys and error counts stay Cloudflare-only.

**Calendar week (#300).** Next up shows a Monday-to-Sunday week in New York time, every day listed (empty days say "Nothing scheduled"), with **Prev** and **Next** buttons. The Cloudflare tick reads last, this and next week's events into `calendar.week`, so the buttons move one week either side of this one. Timed events show start and end times; tasks due that week sit on their day.

## Device sync setup (#300)

The **Device ↔ cloud sync** panel shows what the Mac last reported: git repositories under `~/GitRepositories` with uncommitted files, unpushed commits or commits behind origin; and pending or failed uploads in Google Drive for desktop, iCloud Drive and OneDrive. The Worker can't see the Mac, so `scripts/device-sync-reporter.mjs` sends a report every 15 minutes. A report older than an hour shows as stale.

How it works:
- The reporter only reads. It runs `git status`, `git fetch --quiet` (turn off with `"fetch": false`) and `git rev-list` per repository. For each cloud folder it finds files changed in the last 7 days (Spotlight) and asks macOS for their upload state (a short Swift check; needs the Xcode command line tools).
- The report carries repository folder names, branch names and counts. It carries no file names, paths or contents.
- Since #511 it also carries `threads`: Claude Code and Codex sessions started per repository in the last 7 days, counts only (see "Picks the owner decided"). An older reporter sends none, and the project pages' Claude threads card says "Not set up".
- It POSTs to `POST /api/owner-dashboard/devices` with `Authorization: Bearer <token>`. The Worker compares the token with its `DEVICE_SYNC_TOKEN` secret (at least 32 characters) in constant time. It validates the report and saves it to `owner/dashboard/devices.json`. Without the secret the route answers 503 and stores nothing.

Setup (owner, one time):
1. Generate a token: `openssl rand -hex 32`. Add it as the Worker secret `DEVICE_SYNC_TOKEN` in staging and production.
2. Store the same token in the Mac's Keychain: `security add-generic-password -s gemsforge-device-sync -a "$USER" -w`, then paste the token when asked.
3. Create `~/.config/gemsforge/device-sync.json`:
   ```json
   {
     "endpoint": "https://www.gemsforge.com/api/owner-dashboard/devices",
     "reposRoot": "~/GitRepositories"
   }
   ```
4. Try it: `node scripts/device-sync-reporter.mjs --dry-run` prints the report without sending it.
5. Schedule it: copy `scripts/com.gemsforge.device-sync.plist` to `~/Library/LaunchAgents/`. Replace `NODE_PATH` (from `which node`) and `REPO_PATH`, then run `launchctl load ~/Library/LaunchAgents/com.gemsforge.device-sync.plist`. Logs go to `/tmp/gemsforge-device-sync.log`.

**Time Log behind (#300).** The same panel shows whether the business log, the "GemsForge Time Log" Sheet (the Settings tab's Time Log Sheet ID), is behind. The Worker checks it from the cloud, so it shows without the Mac reporter. On each Cloudflare tick it reads the Blocks, Manual log and Weekly tabs in one Sheets request. It takes the newest Date in Blocks and in Manual log, and the "Updated …" note on Weekly. On each GitHub tick it reads the newest commit of each mapped repository (one request each). The row is amber when the newest logged day is older than the newest commit day or more than 2 days old, and red after 7 days. It shows the last logged date, the last commit day and the Weekly note, and links the Sheet. This replaced the Excel workbook check.

**Value tooltips (#300).** Each KPI value, each panel's count chip and each status tag (calendar kind and status, Time Log, repository and sync-client tags) explains how it is worked out on hover, with a help cursor. The same text follows the value as visually hidden text, so screen readers read it too. A value that isn't there ("—", "Not set up", "Unavailable") has no tooltip.

## Dev engine picks (#508)

Four picks that #470 shipped as "Not connected" now read GitHub with the dashboard's existing token (`GITHUB_TOKEN`, or `GITHUB_TOKEN_<OWNER>`). No new scope or secret. They run **last on the Notion tick**, the tick with the most room, so a run that reaches the 45-request limit stops only these sections; each keeps its last value with "Refresh stopped at the Workers subrequest limit."

| Section | Card or tile | Read | Requests |
| --- | --- | --- | --- |
| `prsOpened` | PRs tile ("N opened since …") | GitHub search `is:pr created:>=<merge-list start>` with `repo:` qualifiers for the dashboard repositories, one search per owner, split under GitHub's 256-character limit; `total_count` only | 2 today |
| `rulesProof` | Proof the rules are used | GitHub search for PRs merged into `staging` in the last 7 days, newest 100 per owner (GemsForge, GemsForge-LLC); each body is scanned for its `Rules used:` line | 2 |
| `sharedSkills` | Shared skills in platform tile | Folders under `skills/` in GemsForge/platform on `staging` | 1 |
| `uiComponents` | UI library and components | Component contracts in GemsForge/ui (`packages/ui/contracts`) on `master` and `staging`, and the newest `@gemsforge/ui@` tag | 3 |

- **Budget:** 8 more requests on the Notion tick (6 to 14 in the golden record; about 10 to 15 rising to about 23 in production), one more for each rate-limit retry. The 45-request cap holds either way: the budget stops the read first.
- **Partial reads:** when PRs opened or rules proof can't read one owner (refused token, budget stop), the read counts as failed: the last full value stays, marked stale, with an error that names what was missed ("… Not read: GemsForge-LLC."), so it shows on "Where the chain breaks". With no last value, the partial one is kept with the same error and reads "at least N opened … (1 repo unread)".
- **Never 0 for unknown:** a repository or owner that could not be read is named ("1 repo unread", "Not scanned: …"); a pick never read shows "—" and "Not read yet".
- **What counts as a line:** `Rules used:` with its colon and at least a block version or an agent; prose that mentions the line and the unfilled template don't count. The tag is the newest release tag; prerelease tags (`-beta.1`) are skipped.
- **No bodies saved:** rules proof keeps only the parsed fields (rules version, role, skills, agent), counts and the links of the newest PRs without the line.
- **Components built:** a contract counts as built because GemsForge/ui's accessibility test makes every contract appear in a catalog story; closed stories are not counted. "Released" is the contract on `master`; the tag stands in for the package registry, whose read would need `read:packages`.
- **The other 15 picks:** #509 (Gmail and Drive), #510 (configuration Sheet) and #511 (picks that needed an owner decision) connected them, with a per-source table on #508.

**Example:** the tile reads "PRs merged since Sep 14 · 42 opened since Sep 13", and the card reads "38 of 40 pull requests merged into staging since Dec 11 have a Rules used line", with refine-story and verify-ui as the skills named most.

## Google Workspace picks (#509)

Six picks that #470 shipped as "Not connected" now read Drive and Gmail **metadata** with the dashboard's existing read-only Google grant (`drive.metadata.readonly`, `gmail.metadata`). No new scope or secret. They run **last on the Notion tick**, after the #508 GitHub picks, with one token exchange (or the token the tick already has).

| Section | Card or tile | Read | Requests |
| --- | --- | --- | --- |
| `appsScript` | Overview tile, Google Workspace "Apps Script projects" card | Drive list of standalone Apps Script files (owned or shared), newest 100; scripts bound to a Sheet or Doc aren't Drive files and aren't counted | 1 |
| `rawSecrets` | Overview tile, Google Workspace "Raw secret files in Drive" card | Drive list of files you own whose names contain `secret`, `password`, `passwd`, `credential`, `token`, `apikey`, `api key`, `private key`, `service account` or `.env` | 1 |
| `driveCleanup` | Overview "Drive cleanup status" card, Google Workspace "Loose files" tile | Ids of files and folders directly in My Drive, at most two pages of 1,000 | 1 to 2 |
| `mailLabels` | Overview "Labels in use" card | Gmail label list, then the inbox and up to 49 user labels' counts in one batch | 2 |
| `inboxThreads` | Overview "Threads that look unanswered" card, Google Workspace "Inbox mail with no label" tile | The newest 50 inbox threads, then each thread's label ids per message in one batch | 2 |

- **Budget:** 8 or 9 more requests on the Notion tick (14 to 22 in the golden record; about 23 rising to about 32 in production). The 45-request cap holds: the budget stops the read first, and a pick it stops keeps its last value with "Refresh stopped at the Workers subrequest limit."
- **No content:** Drive reads keep names, links and dates; Gmail reads keep label names, counts and label ids. Never a subject, snippet, body or attachment. Secret-looking files are listed by **name and link only**.
- **A sample, said as one:** `gmail.metadata` can't search, so unanswered and unlabelled come from the newest 50 inbox threads. The card says "A sample: the newest 50 of N inbox threads" and is exact only when the sample is the whole inbox.
- **Looks unanswered:** the thread's last message is in the inbox and isn't one you sent (Gmail's SENT label). **No label:** no message in the thread carries a user label.
- **Name matching:** Drive's `name contains` matches the start of words, so "mysecret" isn't found; each name is checked again, so "Secretary notes" isn't listed. The card names the words it checks.
- **Drive cleanup target:** the `DriveRootTarget` Settings key. Without it the card shows the count and "No target set".
- **Label counts:** the batch's parts are matched to labels by their `response-part-N` Content-ID, since Google may answer in any order. When some counts don't come back, the card says "At least N … Counts read for M of T labels"; when none come back, the read fails and the card keeps its last value.
- **Quota:** each batch is one budgeted request with the same 429 retry as every other Google read. A thread whose part fails is left out of the sample, so the card's "N of 50" says how many were read.
- **Never 0 for unknown, stale keeps its value:** a pick never read shows "—" on its tile and "Not set up" with "Appears after the next Notion refresh" on its card; a failed read keeps the last value with its error, "Stale" and the date of the last good count, and a refused grant shows on "Where the chain breaks". Without Google access, the Cloudflare tick flags all five sections "Google access is not set up."
- **Mail volume and Script property names:** connected on #511 without a new scope (see "Picks the owner decided" below). Renewals, booking, notebooks and project Drive folders come from the configuration Sheet (#510, below).

**Example:** the Overview tile reads "Raw secret files in Drive · 1 · Names that look like secrets; move them out", and the card reads "3 of the newest 50 inbox threads look unanswered … A sample: the newest 50 of 1,240 inbox threads."

## Lists on the configuration Sheet (#510)

Four picks that #470 shipped as "Not connected" now come from lists you keep on the configuration Sheet. The tabs are **optional** and ride in the Sheet batch the Cloudflare tick already makes: **no extra request**. Add the tab, fill in rows, and the next Cloudflare refresh shows them.

| Tab or column | Columns (header row) | Card | What it shows |
| --- | --- | --- | --- |
| `Renewals` tab | `Service`, `Plan`, `RenewalDate` | Overview "Subscription renewals" | Soonest first; within 30 days or past is flagged "Due soon" or "Check renewal" |
| `Booking` tab | `Page`, `Link`, `EventTitle` | Google Workspace "Booking" | Each booking page with its next bookings: events in the saved calendar week whose title starts with `EventTitle` |
| `Notebooks` tab | `Name`, `Link` | Google Workspace "Gemini notebooks" card and tile | Made of planned: a row with a link counts as made |
| `Project` column on DriveFolders | the project page slug, such as `portfolio`, `devwiki`, `tax` | Each project page's "Drive folder hierarchy" | Enabled folders whose `Project` names the page (an alias such as `ui` works too) |

- **Missing tab:** the card says "Not set up" and names the tab and its columns. Never sample rows. An **empty tab** shows "has no rows yet".
- **Dates:** `RenewalDate` accepts what the Sheet shows for a date: `2026-12-20`, `12/20/2026` (month first), `Dec 20, 2026` or `20 Dec 2026`, years 2000 to 2099. Anything else, such as "TBD", a day-first `20/12/2026` or an impossible `2/30/2026`, is listed as "date unknown" with the text quoted, never as a rolled-over date.
- **Long tabs:** each list tab is read up to 200 rows (the card keeps 100), so a long optional tab never stops the required mappings from loading.
- **Links:** only `https://` links are kept; any other link is dropped and the row shows without one.
- **Bookings:** Google offers no API for appointment pages, so pages are listed by hand. Matching uses the calendar week the Cloudflare tick already saved; before that week is read the card says "calendar week not read yet", never "no bookings".
- **Stale keeps its value:** a failed Sheet read keeps the last saved lists, marked stale, with the Sheet's error. Other ticks don't read the Sheet and leave the lists alone. Without Google access, the Cloudflare tick flags all three "Google access is not set up."
- **One read, one break (#522):** the three lists come from one Sheet read, so one failure is one row on "Where the chain breaks", such as "Configuration Sheet lists (Renewals, Booking, Notebooks)". A refused read is one row there and on Limits and access, "Configuration Sheet (Renewals, Booking, Notebooks)", with its setting. Lists that failed with different errors keep their own rows; a Google Workspace page names only Booking and Notebooks.
- **Project folders:** the Google Workspace page still shows every work folder. Other project pages show only folders tagged for them; with none, the card says to add the `Project` column.

**Example:** a Renewals row "Sample hosting · Pro · 12/20/2026" read on Dec 18 shows "renews Dec 20, in 2 days" with a "Due soon" chip; a Booking row "Discovery call · https://calendar.app.google/… · Discovery" shows "next: Dec 19, 10:00 AM" when the saved week holds "Discovery call with Sample Co".

## Picks the owner decided (#511)

The last five "Not connected" picks needed an owner decision on access. The owner answered all four on 21 Dec 2026 ([#511](https://github.com/GemsForge/professional-portfolio/issues/511)); `MISSING_SOURCES` is now empty.

| Section or source | Card or tile | Read | Requests |
| --- | --- | --- | --- |
| `mailVolume` | Overview "Mail volume" | The newest 500 inbox messages, then each one's date and labels in batches of 50 (`format=minimal`). Mail already archived out of the inbox isn't counted; sent mail and drafts aren't counted as received | 1 list + up to 10 batches, last on the Notion tick |
| `scriptProperties` | Google Workspace "Secrets: Script property names" | An optional `ScriptProperties` tab (`Project`, `Property`) on the configuration Sheet, written by the Apps Script project itself, names only | 0 (same Sheet batch) |
| `agentSchedules` | Overview "Scheduled agents on the newest rules" tile, "Scheduled agents" card, scheduled agents line under Your day | `agents/automations/schedules.json` on GemsForge/platform `staging` ([PLAT-282](https://github.com/GemsForge/platform/issues/282)), then the last commit of each prompt file in one GraphQL query | 2, on the Notion tick |
| device report `threads` | Each project page's "Claude threads" | The Mac reporter counts Claude Code and Codex sessions per repository over the last 7 days | 0 (the Mac pushes it) |

- **Decided, mail volume:** option B, keep `gmail.metadata`: the newest 500 inbox messages. The scope can't search by date, so the count is a sample. A day the newest 500 inbox messages don't reach in full shows as "Not counted", never 0. Only dates and label ids are read, never a subject, snippet or body.
- **Decided, scheduled agents, unknown versions:** when a prompt version can't be read, that agent is "not known", and the tile and card say "1 of 2 known" or "Prompt versions not known", never 0 (#532 review).
- **Decided, Script property names:** names only, never values. A cell that doesn't read like a property name (a space, a URL, over 64 characters, or a run of 20 or more letters and digits that mixes both, as a token does) is dropped before the configuration is saved. That check is a backstop, not the guarantee: a short value such as `hunter2` still reads like a name, so names-only rests on the Apps Script writing names only. The Worker fetches the whole tab range and keeps only the `Project` and `Property` columns. The Apps Script change that writes the tab is released with `apps-script-release`: test copy first, the original only on the owner's yes.
- **Decided, scheduled agents:** one schedule file in GemsForge/platform lists every scheduled agent, wherever it runs. An agent is **on the newest rules** when its saved prompt only loads its prompt file on each run (`readsLive`), or when its `appliedCommit` is the prompt file's last commit. Without `appliedCommit`, or when the version read fails, it shows as unknown, never as yes. Until the file exists, the card, tile and line say "Not set up" and name it.
- **Decided, threads:** Claude Code and Codex, shown separately, counts per repository only. The reporter reads each session file's folder and start time (Claude Code: the first line with a `cwd` in `~/.claude/projects/*/*.jsonl`, skipping subagent `agent-*.jsonl` files and sidechain lines; Codex: the `session_meta` line in `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`), maps the folder to its repository's GitHub `owner/name` (a worktree counts for its main repository), and sends counts. It reads up to the first 256 KB of a file and parses lines in memory until one has a folder, so an opening prompt may be parsed, but only the folder and time are kept. No title, prompt or reply leaves the Mac. A report over an hour old marks the card stale. claude.ai chats have no API and aren't counted; the card says so. Switch it off with `"threads": false` in the reporter config.
- **Budget:** 4 more requests on the Notion tick in the golden record (22 to 26); in production up to 13 more (2 for the agents, up to 11 for mail volume). The 45-request cap holds: mail volume runs last and stops cleanly at the limit, keeping its last value.

**Example:** with 500 inbox messages reaching back 9 days, Mail volume shows a bar per day for the last 7 days; with only 3 days reached, it shows bars for the 2 newest days and "Not counted: Sat, Dec 12, …, Wed, Dec 16".

## AI footers tile (PORT-312)

- **Not on the dashboard (#470):** the owner's picks of 17 Dec 2026 left this tile off. The route and its tests stay, so a later pick can show it again.
- **What it shows:** the newest finished run of `strip-ai-attribution.yml` in GemsForge/.github (GemsForge/.github#23). The count comes from that run's `ai-footer-cleanup` artifact: on a dry run every footer found is still waiting; on a cleanup run, found minus changed. It also shows the run time and links to the run.
- **How it reads:** live, on page load, through owner-only `GET /api/owner-dashboard/footers`. It isn't saved in the snapshot, so the tile never shows an older count than GitHub has. A failed read shows "Unavailable" and the reason, never a zero.
- **Clean up now:** owner-only, same-origin `POST /api/owner-dashboard/footers` dispatches the workflow on `main` with `dry_run=false` and `days=2`, like the nightly run. While a run is in progress the button is disabled and the route answers 409.
- **Secret (owner step):** add the Worker secret `PROJECTS_TOKEN` (the same classic token the workflow uses; owner decision, 12 Dec 2026, on #312) in staging and production. Without it the tile reads runs with the dashboard's `GITHUB_TOKEN`, says "Not set up" on the button and starts nothing.

**Example:** the nightly run found 89 footers and changed 87, so the tile reads "2 waiting", "Last run Dec 17, 2:25 PM" and links to that run.

## GemLife projects, goals and services (PORT-337)

- **Status:** built and **switched off**. GemLife's routes shipped in GemsForge/GemsForgeAPI#797 (26 Dec 2026), but no server hosts them yet (GemsForge/GemsForgeAPI#581), so nothing has been read or saved through the Tunnel. Tests use a stub; the contract was also checked against the real API on a temporary database copy (27 Dec 2026). Until the four secrets below are set, the dashboard reads Notion exactly as before.
- **What it does:** on the Notion tick, the Worker reads projects, goals and services from hosted GemLife and uses them for Projects by stage, Goals and a new Services panel. The Goals panel gets "Add a goal…" and "Edit a goal…" (PORT-541) buttons that save to GemLife.
- **Budget:** 3 requests per Notion tick (one per list), sent before the Notion reads so the 45-request limit never cuts them. A save or an edit is 1 request, outside the cron.

| Section | Tick | Requests | Source |
| --- | --- | --- | --- |
| `projects` | Notion | 1 | GemLife projects (joined with GitHub board stages as before) |
| `goals` | Notion, then progress | 1, then 1 per milestone | GemLife goals and GitHub milestones |
| `services` | Notion | 1 | GemLife services |

**How the dashboard reads and saves GemLife**

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Comfortaa, Verdana, sans-serif","fontSize":"15px","background":"#ffffff","textColor":"#1f2a22","primaryColor":"#f4f4f2","primaryTextColor":"#1f2a22","primaryBorderColor":"#365e3c","secondaryColor":"#ffffff","secondaryTextColor":"#1f2a22","secondaryBorderColor":"#5f6b66","tertiaryColor":"#ffffff","tertiaryTextColor":"#1f2a22","tertiaryBorderColor":"#5f6b66","lineColor":"#365e3c","clusterBkg":"#ffffff","clusterBorder":"#5f6b66","titleColor":"#1f2a22","edgeLabelBackground":"#ffffff","nodeTextColor":"#1f2a22","cScale0":"#365e3c","cScaleLabel0":"#ffffff","cScale1":"#e3ede4","cScaleLabel1":"#1f2a22","cScale2":"#f4f4f2","cScaleLabel2":"#1f2a22","cScale3":"#e3ede4","cScaleLabel3":"#1f2a22","cScale4":"#f4f4f2","cScaleLabel4":"#1f2a22","cScale5":"#e3ede4","cScaleLabel5":"#1f2a22","cScale6":"#f4f4f2","cScaleLabel6":"#1f2a22","cScale7":"#e3ede4","cScaleLabel7":"#1f2a22","cScale8":"#f4f4f2","cScaleLabel8":"#1f2a22","cScale9":"#e3ede4","cScaleLabel9":"#1f2a22","cScale10":"#f4f4f2","cScaleLabel10":"#1f2a22","cScale11":"#e3ede4","cScaleLabel11":"#1f2a22","cScalePeer0":"#365e3c","cScalePeer1":"#365e3c","cScalePeer2":"#365e3c","cScalePeer3":"#365e3c","cScalePeer4":"#365e3c","cScalePeer5":"#365e3c","cScalePeer6":"#365e3c","cScalePeer7":"#365e3c","cScalePeer8":"#365e3c","cScalePeer9":"#365e3c","cScalePeer10":"#365e3c","cScalePeer11":"#365e3c","cScaleInv0":"#365e3c","cScaleInv1":"#365e3c","cScaleInv2":"#365e3c","cScaleInv3":"#365e3c","cScaleInv4":"#365e3c","cScaleInv5":"#365e3c","cScaleInv6":"#365e3c","cScaleInv7":"#365e3c","cScaleInv8":"#365e3c","cScaleInv9":"#365e3c","cScaleInv10":"#365e3c","cScaleInv11":"#365e3c"},"flowchart":{"curve":"linear","padding":14,"nodeSpacing":36,"rankSpacing":44,"htmlLabels":true,"wrappingWidth":300,"useMaxWidth":false},"themeCSS":".cluster-label, .cluster-label span, .titleText, .section text, b, strong { font-family: Georgia, 'Times New Roman', serif; } .cluster-label span { font-weight: 700; } .edgeLabel { color: #5f6b66; } .eventWrapper { filter: none; }","timeline":{"useMaxWidth":false,"padding":8}}}%%
%% title: How the dashboard reads and saves GemLife
%% caption: The Worker is the only thing that talks to GemLife; the page only ever reads the snapshot.
flowchart LR
  cron["<b>Notion tick</b><br/>every 25 minutes"] --> worker["<b>Portfolio Worker</b><br/>refresh and goals route"]:::key
  form["<b>Add or edit a goal</b><br/>Owner Dashboard"] --> worker
  worker -- "Access and client tokens" --> life["<b>GemLife API</b><br/>behind Access and the Tunnel"]
  worker --> state["<b>Last good copy</b><br/>R2 state"]
  state --> snapshot["<b>Dashboard snapshot</b><br/>R2"]
  snapshot --> page["<b>Owner Dashboard</b><br/>Projects, Goals, Services"]
  classDef key fill:#365e3c,stroke:#365e3c,color:#ffffff,font-weight:bold
  classDef done fill:#e3ede4,stroke:#365e3c,color:#1f2a22
  classDef todo fill:#fdf3c4,stroke:#5f6b66,color:#1f2a22,stroke-dasharray:5 3
  classDef muted fill:#ffffff,stroke:#5f6b66,color:#5f6b66
```

**Caption:** the Worker is the only thing that talks to GemLife; the page only ever reads the snapshot.

- **Contract:** `GET /api/dashboard/projects`, `/goals` and `/services`, `POST /api/dashboard/goals` and `PATCH /api/dashboard/goals/{id}`, as described in `docs/Owner-Dashboard-API.md` in GemsForge/GemsForgeAPI. Rows use camelCase (`id`, `name`, `status`, `updatedAt`, and for goals `projectId`, `scope`, `nextStep`, `githubRepo`, `milestoneNumber`). Everything that depends on it is in `lib/owner-dashboard-gemlife.ts`.
- **Two locks:** Cloudflare Access checks the service token, then GemLife checks its own client token, which reaches the dashboard routes only. The error says which one refused: "GemLife refused the dashboard's Access token." or "… client token."
- **Joining repositories:** a project or goal that still carries the `notionPageId` the Notion import kept (#578) uses it as its id, so the configuration Sheet's Projects tab and the project pages keep matching without edits.
- **Last good copy:** each list fails on its own. A failed read keeps the last copy in R2 and the panel reads "Couldn’t refresh … Last good data: Dec 19, 10:00 AM." The rest of the tick still runs, and the progress tick leaves the date alone.
- **Before the first good read:** a list GemLife has never delivered has no copy to keep, so Projects and Goals stay on the Notion rows and only Services shows the GemLife error. **Example:** the secrets are set while GemLife is down: Goals still lists the Notion goals, and Services reads "GemLife returned HTTP 503". With the secrets removed, the Services panel leaves the page.
- **Matching Notion:** while both are read, Notion is only compared (names and statuses). The Goals panel's last line reads "GemLife has matched Notion since Dec 19" or "GemLife differs from Notion: 2 goals". That line is the evidence for removing the Notion projects and goals reads and `NOTION_TOKEN` after a week, which needs the owner's yes and its own change.
- **Privacy:** no GemLife address or token is saved, shown or logged. Errors name the problem without the address, redirects from Access are never followed, and links that point at GemLife are dropped from every row.
- **Saving a goal:** owner-only, same-origin `POST /api/owner-dashboard/goals`. The Worker checks the fields, checks the project is one GemLife listed, then sends one request to GemLife's validated route. Nothing writes SQL. A refused or unreachable save says so and keeps what was typed.
- **Editing a goal (PORT-541):** owner-only, same-origin `PATCH /api/owner-dashboard/goals` with the goal's id and the changed fields. Only those fields are sent, so an older copy here never overwrites a newer value in GemLife. An emptied optional field is cleared. **Example:** changing a goal from Next to In progress sends `{"status":"In progress"}` and nothing else.
- **Edits and the matching week:** changing a goal's name or status here makes GemLife differ from Notion, which restarts the week above until Notion has the same value.
- **Not yet:** goal progress and next step from GitHub are not written back to GemLife (the Notion write-back keeps running while Notion is read), and a GemLife goal without a milestone shows no progress.

**Secrets (owner step, once GemsForge/GemsForgeAPI#581 is live):** set these four Worker secrets on staging first, then production. All four must be set for GemLife to switch on.

- `GEMLIFE_API_URL`: the https address of the GemLife Tunnel hostname.
- `GEMLIFE_ACCESS_CLIENT_ID` and `GEMLIFE_ACCESS_CLIENT_SECRET`: the Cloudflare Access service token for the dashboard.
- `GEMLIFE_CLIENT_TOKEN`: the client token GemLife issues (`gfc_…`), with the `dashboard:read` and `dashboard:write` scopes and no others.

**Example:** with the secrets set, a tick reads 2 projects, 2 goals and 2 services from GemLife. The next tick finds GemLife stopped: Goals still lists "Launch the Studio" with "Couldn’t refresh GemLife goals. Showing the last saved data. Last good data: Dec 7, 10:00 AM.", while Tasks due and Notion pages show the new time.
