# Owner dashboard snapshot ingest (#210)

Phase 1 of the owner dashboard keeps the existing Apps Script refresh and
sends each snapshot it builds to the studio. Apps Script signs every push
with a shared secret. The Worker stores a push only when its signature,
timestamp and contents all check out. This endpoint is temporary: it goes
away once the Worker reads Google itself (#212).

## Contract

`POST /api/owner-dashboard/ingest`

| Header | Value |
| --- | --- |
| `Content-Type` | `application/json` |
| `X-Dashboard-Timestamp` | Unix time in seconds when the push was signed |
| `X-Dashboard-Signature` | Lowercase hex HMAC-SHA256 of `<timestamp>.<raw body>`, keyed with the shared secret |

The body is the snapshot, `{ refreshedAt, sections }`, in the shape that
`validateSnapshot` in `lib/owner-dashboard.ts` accepts. It may also carry
`config`: the Sheet mappings the Worker refresh needs (see below). They are
validated by `validateConfig` in `lib/owner-dashboard-sources.ts` and saved to
`owner/dashboard/config.json`; the Sheet stays the source of truth.

| Response | Meaning |
| --- | --- |
| 200 `{ ok, refreshedAt }` | Stored. The studio page shows it on the next load. |
| 401 | Unsigned, wrong signature, or a timestamp more than 5 minutes from the Worker's clock |
| 409 | Not newer than the last accepted push (replay, or an out-of-order retry) |
| 413 | Body over 256 KB |
| 422 | Signed, but not valid JSON or not a valid snapshot |
| 405 / 503 | Not a POST / the secret or the bucket is not configured |

A rejected push changes nothing. The stored snapshot keeps the timestamp of
the last accepted push in R2 metadata (`ingestTimestamp`). Implementation:
`lib/owner-dashboard-ingest.ts`; tests: `tests/owner-dashboard-ingest.test.mjs`.

## Setting the shared secret (owner)

Use one secret per environment. Never paste it into chat, an issue, a commit
or the configuration Sheet.

1. Create the secret and copy it to the clipboard without printing it:

   ```bash
   openssl rand -hex 32 | tr -d '\n' | pbcopy
   ```

2. Store it on the Worker. When prompted, paste it:

   ```bash
   npx wrangler secret put DASHBOARD_INGEST_SECRET --name <worker name>
   ```

   The staging Worker name is the `CF_STAGING_WORKER_NAME` repository
   variable.
3. In the Apps Script project, open **Project Settings → Script properties**
   and add:
   - `DASHBOARD_INGEST_SECRET`: paste the same value
   - `DASHBOARD_INGEST_URL`: `https://<environment host>/api/owner-dashboard/ingest`
4. Clear the clipboard: `pbcopy < /dev/null`.

To rotate the secret, repeat all four steps. Until both sides match, pushes
are rejected with 401 and the studio keeps the last good snapshot.

## Apps Script change

Add this function to the Drive source of record, and call
`pushSnapshotToStudio_(snapshot)` once at the end of `refreshDashboard()`,
after the Sheet snapshot is saved. A failed push is logged and never throws,
so the Sheet and the Google Site keep working unchanged.

```javascript
/**
 * Sends the refreshed snapshot to the studio dashboard (#210).
 * Signs `<timestamp>.<body>` with HMAC-SHA256 using the DASHBOARD_INGEST_SECRET
 * script property. Never throws: a failed push is only logged.
 */
function pushSnapshotToStudio_(snapshot) {
  try {
    var props = PropertiesService.getScriptProperties();
    var secret = props.getProperty('DASHBOARD_INGEST_SECRET');
    var url = props.getProperty('DASHBOARD_INGEST_URL');
    if (!secret || !url) return;
    // Mappings for the Worker refresh (#211); the Sheet stays the source of truth.
    var config = readConfig_(configBook_());
    var body = JSON.stringify(Object.assign({}, snapshot, { config: {
      notionProjectSource: DASHBOARD.projectSource,
      sourceLinks: { projects: DASHBOARD.sourceLinks.projects, tasks: DASHBOARD.sourceLinks.tasks, cloudflare: DASHBOARD.sourceLinks.cloudflare },
      projects: config.projects, taskSources: config.taskSources, highlights: config.highlights
    } }));
    var timestamp = String(Math.floor(Date.now() / 1000));
    var mac = Utilities.computeHmacSha256Signature(timestamp + '.' + body, secret, Utilities.Charset.UTF_8);
    var signature = mac.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
    var response = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      payload: body,
      headers: { 'X-Dashboard-Timestamp': timestamp, 'X-Dashboard-Signature': signature },
      muteHttpExceptions: true,
    });
    if (response.getResponseCode() !== 200) {
      console.warn('Studio push rejected: ' + response.getResponseCode() + ' ' + response.getContentText().slice(0, 200));
    }
  } catch (error) {
    console.warn('Studio push failed: ' + error);
  }
}
```

## Checking it on staging

1. Run `refreshDashboard()` once from the Apps Script editor.
2. Check the execution log has no "Studio push" warning.
3. Open `/admin/dashboard` on staging. The banner shows the new refresh
   time, and the numbers match the Google Site.

## Worker refresh (#211)

The Worker can read Notion, GitHub and Cloudflare itself, so those tokens
live with the site. It is off until you switch it on, and Apps Script keeps
feeding every section until then.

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
- While the switch is on, an Apps Script push keeps the Worker's projects,
  tasks, cloudflare and activity sections and takes only calendar, mail and
  documents.

Turning it on (owner):

1. Push once from Apps Script with the `config` field above, so the Worker has
   the mappings.
2. Set the read-only tokens as Worker secrets on the target Worker, the same
   way as the ingest secret (`npx wrangler secret put <NAME> --name <worker>`):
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

To switch it off, set the variable to `off` (or delete it) and deploy. Apps
Script then feeds every section again on its next push.

## Google access (#212)

The Worker reads Google itself with one read-only grant, so Apps Script can
retire. Slice A reads the configuration Sheet, slice B the calendars and
work folders, and slice C the Gmail follow-up count. The ingest endpoint and
the Apps Script push go last (slice D).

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
3. Optional but needed before Apps Script retires: add a `Settings` tab to the
   Sheet with `Key` and `Value` columns, holding the values Apps Script keeps
   in code (`NotionProjectSource`, `ProjectsLink`, `TasksLink`,
   `CloudflareLink`). Until then, the Worker keeps the ones from the last push.
4. Check it: run the `cloudflare` group with the console snippet above. A
   result without `errors.config` means the Sheet was read.

How it runs (`lib/owner-dashboard-google.ts`):

- Once all four secrets are set, the Cloudflare tick also reads the Sheet:
  one token exchange, one tab list and one batch read (3 requests). A tick
  with no saved mappings reads it too, so the Worker no longer needs a first
  push.
- It reads the same tabs as `readConfig_` (Projects, NotionTasks, Calendars,
  DriveFolders, Highlights), keeps only `Enabled = yes` rows, and saves them
  to `owner/dashboard/config.json`. While those reads succeed, an Apps Script
  push no longer replaces that file; before the first good read, or while
  reads fail, the pushed mappings are still saved.
- The same tick then refreshes **calendar** (one request per page of each enabled
  calendar, usually one, 13 weeks back to 7 days ahead, as `loadCalendar_`) and
  **documents** (one request per enabled folder, its three newest files, as
  `loadDocuments_`). An unreadable calendar or folder fails only its section,
  with its label in the note.
- It also refreshes **mail** (two requests, as `loadMail_`): the number of
  threads under the Gmail label `Dashboard/Follow-up`. It reads label
  totals only, never messages. A missing label fails the section with
  "Create Gmail label Dashboard/Follow-up." and keeps the last count. While
  `DASHBOARD_WORKER_REFRESH` is `on`, a push keeps the Worker's calendar,
  mail and documents.
- If the grant expires or is revoked, the run keeps the saved mappings,
  refreshes everything else, and Recent progress lists "Configuration Sheet"
  as a partial source. Calendar, mail and documents keep their last good values
  and show the same note. The refresh result says "Google access has expired or
  was revoked. Run the consent helper again." Repeat steps 1–2 for the
  refresh token only.
- To revoke access: myaccount.google.com › Security › Third-party
  connections › GemsForge Owner Dashboard › Delete all connections.
