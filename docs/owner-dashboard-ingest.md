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
