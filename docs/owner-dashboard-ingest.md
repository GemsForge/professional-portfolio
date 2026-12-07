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
`validateSnapshot` in `lib/owner-dashboard.ts` accepts.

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
    var body = JSON.stringify(snapshot);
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
