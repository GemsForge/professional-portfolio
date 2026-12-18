# Owner dashboard acceptance log (#175)

**Purpose:** dated evidence that the live Studio dashboard is accurate, private and resilient. The owner runs the live steps; each row gets a date, a result and a link to its evidence in the [Evidence folder](https://drive.google.com/drive/folders/1C6Bf80Yor7wVs9B9-ZZS9ftdLP0GJk_P).

**Privacy:** screenshots and snapshot files stay in Drive, never in Git. Crop out mail subjects, client names and account IDs.

```mermaid
flowchart LR
  A[Save snapshot JSON] --> B[Count each source by hand]
  B --> C[Run source check]
  C --> D[Log date, result, evidence link]
```

## 1. Source counts

**Steps:** in the signed-in dashboard, save the response of `/api/owner-dashboard` as `snapshot.json`. Count each source by hand into `expected.json`, then run:

```bash
node scripts/dashboard-source-check.mjs snapshot.json expected.json
```

**Example `expected.json`:** `{ "notionProjects": 4, "notionDueTasks": 2, "gmailFollowUps": 1, "cloudflareSites": 5 }`. Names come from `CHECKS` in the script.

## 2. Live steps

| Check | How | Date | Result | Evidence |
|---|---|---|---|---|
| **Source counts** | Section 1 exits 0 | | | |
| **New 💼 milestone** | Add one in Notion, refresh, it appears | | | |
| **Merged PR** | Merge a story PR, refresh, it appears | | | |
| **Deployment** | Deploy, refresh, the site shows it | | | |
| **Pinned highlight** | Pin one, refresh, it appears | | | |
| **Labeled follow-up** | Label a thread, refresh, the count goes up by 1 | | | |
| **Forced failure** | Revoke one source token, refresh, save the snapshot, run `--expect-stale <section>`, restore the token | | | |
| **Signed out** | Private window, open `/admin/dashboard`: refused | | | |
| **Other account** | Sign in with a non-owner account: refused | | | |
| **Keyboard** | Tab through every panel and control; focus is visible | | | |
| **Phone** | 390 px wide: no sideways scroll, panels readable | | | |

**Forced failure example:** `node scripts/dashboard-source-check.mjs snapshot.json --expect-stale mail` passes when the mail card shows the old count with its last good time.
