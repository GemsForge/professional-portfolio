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
| **Source counts** | Section 1 exits 0 | 2026-12-18 | Pass (agent): live snapshot 21:45 UTC matched Notion projects 9, Notion goals 8, Gmail follow-ups 0, Cloudflare hosted 13 (12 Workers and Pages plus 1 external host); tasks 0 with no task sources set | PR #488 review |
| **New 💼 milestone** | Add one in Notion, refresh, it appears | 2026-12-18 | Pass (owner, reported in chat) | Owner |
| **Merged PR** | Merge a story PR, refresh, it appears | 2026-12-18 | Pass (owner, reported in chat) | Owner |
| **Deployment** | Deploy, refresh, the site shows it | 2026-12-18 | Pass (owner, reported in chat) | Owner |
| **Pinned highlight** | Pin one, refresh, it appears | 2026-12-18 | Pass (owner, reported in chat) | Owner |
| **Labeled follow-up** | Label a thread, refresh, the count goes up by 1 | 2026-12-18 | Pass (owner, reported in chat) | Owner |
| **Forced failure** | Revoke one source token, refresh, save the snapshot, run `--expect-stale <section>`, restore the token | 2026-12-18 | Local only (agent): stubbed Gmail 401 shows the old count with its last good time; `--expect-stale mail` passes. Live failure not run | PR #488 review |
| **Signed out** | Private window, open `/admin/dashboard`: refused | 2026-12-18 | Pass (agent): page redirects to Cloudflare Access sign-in; `/api/owner-dashboard` returns 401 | PR #488 review |
| **Other account** | Sign in with a non-owner account: refused | 2026-12-18 | Pass (owner, reported in chat) | Owner |
| **Keyboard** | Tab through every panel and control; focus is visible | 2026-12-18 | Pass (agent, local synthetic data): 60 tab stops, all with a visible focus ring | PR #488 review |
| **Phone** | 390 px wide: no sideways scroll, panels readable | 2026-12-18 | Pass (agent, local synthetic data): 0 px overflow, 0 serious axe findings, light and dark | PR #488 review |

**Forced failure example:** `node scripts/dashboard-source-check.mjs snapshot.json --expect-stale mail` passes when the mail card shows the old count with its last good time.
