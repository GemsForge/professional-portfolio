# Owner dashboard Worker refresh (#211, #212, #269)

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
- **Refresh now** (top bar) runs the Notion, GitHub and Cloudflare groups on
  demand, then reloads. Any section that failed is named in the status line.
  It is the button form of the console snippet below and works on staging.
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
  My Tasks), then GitHub (Project stage counts and merged PRs), then Cloudflare
  (deployments, 24-hour Worker errors and an uptime check). Each group
  refreshes every 15 minutes.
- A run stops at 45 outbound requests, under the Workers Free limit of 50. If
  a group needs more, its section shows "Refresh stopped at the Workers
  subrequest limit." and keeps its last good value.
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
   for (const group of ['notion', 'github', 'cloudflare']) console.log(await (await fetch('/api/owner-dashboard/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ group }) })).json());
   ```

   Each result lists the request count and any section errors, never data.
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
  to `owner/dashboard/config.json`. A failed read keeps the saved file.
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

## Hours from the Time Log (#298)

The Hours panel shows weekly work hours from the GemsForge Time Log Sheet
(Drive › Development Utility). It is off until you name the Sheet.

It leads the main column's top row, beside Next up and Projects in motion: an
8-week column chart first, then this week's hours by project as chips.

The whole dashboard fits the screen on desktops (at least 1280 px wide): the
panel area takes the height left under the summary cards and each panel scrolls
inside itself, heading pinned. Narrower or shorter screens scroll the page as
before. To make room, the title and lead share a line, each summary card puts its
number beside its detail, and the refresh status in the top bar stays on one line
(cut short with its full text on hover), so the bar never wraps.

Turning it on (owner, once):

1. Add a row to the configuration Sheet's `Settings` tab: Key
   `TimeLogSheetId`, Value the part of the Time Log's URL after `/d/`.
2. Nothing else: the Worker reads it with the same read-only Google grant
   (`spreadsheets.readonly`), so there is no new secret or scope. The next
   Cloudflare tick (or "Refresh now") fills the panel.

How it runs (`loadHours` in `lib/owner-dashboard-google.ts`):

- On the Cloudflare tick, one batch read of the tabs `Blocks` (hours estimated
  from activity by the work recap) and `Manual log` (hours you log by hand).
  A Time Log without a `Manual log` tab is read again with `Blocks` alone (a
  second request).
- Each tab's header is the first row whose first cell is `Date`, so the
  title and subtitle rows above it are skipped. Rows without a `YYYY-MM-DD`
  date are ignored. Blocks use `Est. hours` and `Project`; the Manual log uses
  `Hours` (or End minus Start when it is blank), `Client / project` and
  `Billable?`.
- The section keeps the last 8 Monday-start weeks in New York time, this
  week's hours by project, and this week's billable hand-logged hours.
  Estimated and hand-logged hours are always shown apart, never added.
- Without `TimeLogSheetId` nothing is read and the panel says "Not set up";
  it does not count as a source needing attention. A failed read keeps the
  last good hours with a stale note, like every other section.

