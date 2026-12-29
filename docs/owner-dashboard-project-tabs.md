# Main dashboard and project pages

**Purpose:** how Studio's `/admin/dashboard` chooses between the main view (Overview) and the nine project pages, what each view holds, and what is not connected yet. Built in #470 from the owner's picks (17 Dec 2026, approved mockup on #470).

## Choosing a page

- **Picker:** the **Project** drop-down in the dashboard band. Tab to it and use the arrow keys; screen readers hear "Project" and the current page. A choice changes the address, so Back, bookmarks and reloads keep working.
- **Bookmarks:** Overview opens at `/admin/dashboard`. A project page is `?project=<slug>`. Slugs ignore case, and an unknown slug, `overview` or an empty value falls back to Overview.
- **Older bookmarks:** `?project=aura-logbook` (#364) and `?project=ui-library` still open their pages. `aura` and `ui` are aliases for them.
- **Configuration:** [lib/owner-dashboard-projects.ts](../lib/owner-dashboard-projects.ts). Add a slug and source bindings, not layout code. The rules both views share live in [lib/owner-dashboard-pages.ts](../lib/owner-dashboard-pages.ts).

**How a page is chosen**

```mermaid
%% title: How a page is chosen
%% caption: The picker only changes the address; the page always reads ?project= from it.
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Comfortaa, Verdana, sans-serif","fontSize":"15px","background":"#ffffff","textColor":"#1f2a22","primaryColor":"#f4f4f2","primaryTextColor":"#1f2a22","primaryBorderColor":"#365e3c","secondaryColor":"#ffffff","secondaryTextColor":"#1f2a22","secondaryBorderColor":"#5f6b66","tertiaryColor":"#ffffff","tertiaryTextColor":"#1f2a22","tertiaryBorderColor":"#5f6b66","lineColor":"#365e3c","clusterBkg":"#ffffff","clusterBorder":"#5f6b66","titleColor":"#1f2a22","edgeLabelBackground":"#ffffff","nodeTextColor":"#1f2a22","cScale0":"#365e3c","cScaleLabel0":"#ffffff","cScale1":"#e3ede4","cScaleLabel1":"#1f2a22","cScale2":"#f4f4f2","cScaleLabel2":"#1f2a22","cScale3":"#e3ede4","cScaleLabel3":"#1f2a22","cScale4":"#f4f4f2","cScaleLabel4":"#1f2a22","cScale5":"#e3ede4","cScaleLabel5":"#1f2a22","cScale6":"#f4f4f2","cScaleLabel6":"#1f2a22","cScale7":"#e3ede4","cScaleLabel7":"#1f2a22","cScale8":"#f4f4f2","cScaleLabel8":"#1f2a22","cScale9":"#e3ede4","cScaleLabel9":"#1f2a22","cScale10":"#f4f4f2","cScaleLabel10":"#1f2a22","cScale11":"#e3ede4","cScaleLabel11":"#1f2a22","cScalePeer0":"#365e3c","cScalePeer1":"#365e3c","cScalePeer2":"#365e3c","cScalePeer3":"#365e3c","cScalePeer4":"#365e3c","cScalePeer5":"#365e3c","cScalePeer6":"#365e3c","cScalePeer7":"#365e3c","cScalePeer8":"#365e3c","cScalePeer9":"#365e3c","cScalePeer10":"#365e3c","cScalePeer11":"#365e3c","cScaleInv0":"#365e3c","cScaleInv1":"#365e3c","cScaleInv2":"#365e3c","cScaleInv3":"#365e3c","cScaleInv4":"#365e3c","cScaleInv5":"#365e3c","cScaleInv6":"#365e3c","cScaleInv7":"#365e3c","cScaleInv8":"#365e3c","cScaleInv9":"#365e3c","cScaleInv10":"#365e3c","cScaleInv11":"#365e3c"},"flowchart":{"curve":"linear","padding":14,"nodeSpacing":36,"rankSpacing":44,"htmlLabels":true,"wrappingWidth":300,"useMaxWidth":false},"themeCSS":".cluster-label, .cluster-label span, .titleText, .section text, b, strong { font-family: Georgia, 'Times New Roman', serif; } .cluster-label span { font-weight: 700; } .edgeLabel { color: #5f6b66; } .eventWrapper { filter: none; }","timeline":{"useMaxWidth":false,"padding":8}}}%%
flowchart TB
  A["<b>Pick a project</b><br/>Project drop-down in the band"]:::key --> B["<b>Address changes</b><br/>?project=slug, Back still works"]
  B --> C{"<b>Known slug or alias?</b>"}
  C -- yes --> D["<b>Project page</b><br/>only this project's parts"]
  C -- no --> E["<b>Overview</b><br/>all projects"]
  classDef key fill:#365e3c,stroke:#365e3c,color:#ffffff,font-weight:bold
  classDef done fill:#e3ede4,stroke:#365e3c,color:#1f2a22
  classDef todo fill:#fdf3c4,stroke:#5f6b66,color:#1f2a22,stroke-dasharray:5 3
  classDef muted fill:#ffffff,stroke:#5f6b66,color:#5f6b66
```

**Caption:** the picker only changes the address; the page always reads `?project=` from it.

**Example:** choosing "Dev Wiki" opens `/admin/dashboard?project=devwiki`; editing the address to `?project=nope` shows Overview.

## The nine project pages

| Slug | Page | Repository | Production branch |
|---|---|---|---|
| `portfolio` | Portfolio and Studio | GemsForge/professional-portfolio | `main` |
| `devwiki` | Dev Wiki | GemsForge/dev-wiki-api | `master` |
| `aura-logbook` | Aura Logbook | GemsForge/aura-logbook-api | `master` |
| `tax` | Tax Client Platform | GemsForge-LLC/tax-client-platform | `master` |
| `engine` | Dev Engine (platform) | GemsForge/platform | `master` |
| `ui-library` | UI Library | GemsForge/ui | `master` |
| `google` | Google Workspace | none | none |
| `gemlife` | GemsForge API / Gem Life Console | GemsForge/GemsForgeAPI | `master` |
| `manual` | Gem Life Manual | none | none |

- **No GemLife data:** the Gem Life page reads only its GitHub repository; it never reads or writes GemLife data (#337).
- **No repository:** Google Workspace and Gem Life Manual have none, so their GitHub parts say "Not set up" instead of showing zeros.

## What each view holds

- **Both views (band):** title, short answer, the long date, the latest refresh, **Refresh now**, the picker, the number tiles and the colour key. Then section links (the library `SectionNav`).
- **Overview sections:** Today (most urgent first, and where the chain breaks with who fixes it); This week (your day with a now line, Next up); Projects (stages, release lanes, merged PRs per day, in progress, stale work, goals, recent progress, hours); Dev engine (rule map, shared rules per repository, UI library); Mail and Drive (work folders, recent files, pages and recaps); Health (sources, stale data, limits and access, doc health, device sync, hosted projects with Cron Triggers).
- **Project page sections:** Today and chain breaks for this project only; Releases and hours; Planned next; Threads and PRs; Files. The Google Workspace page adds Google (Apps Script, secrets, booking, notebooks, Google Sites).
- **Project chain breaks:** a page lists its own repositories plus the shared sources it reads (`projectSections`): Gmail, Calendar and Drive on Google Workspace; the Notion task list, Time Log and Cloudflare where the project has them.
- **Mail to answer:** picked for both views, so every project page shows the same follow-up count as the Overview; Gmail is not split by project. When Gmail fails, the last count stays with the error.
- **Removed by the picks:** the numbered "waiting on you" cards, the Waiting on you, Client dates, Site health, Leads and AI footers panels, and the project tab strip. Waiting on you and leads still feed the Today list; client dates no longer do. The footers API stays for a later pick.

## Refresh and request budget

- **GitHub delivery:** the progress tick reads each configured repository with one budgeted GraphQL request. Five more repositories were added, so the tick reads the ones refreshed longest ago first; a repository the budget skips keeps its last details and is read on the next tick.
- **Release gap:** the workspace tick now compares staging with production for the five added repositories too.
- **Not read yet:** a repository with no saved record (the five added ones, until the budget reaches them) shows "Not read yet", never "nothing waits" or "0 planned". **Example:** a page whose only repository is unread says "GitHub has not read this project's repository yet".
- **Release PRs:** found by today's names, `chore/<KEY>-<issue>-release-<date>` branches and `chore(ci): <KEY>-<issue> release …` titles, as well as the older `#<issue>` form.
- **Merged PRs per day:** counts only repositories with a full merge list and names the rest; days step by calendar day in Eastern time.
- **Budget:** both stay within the Worker's 45-request run budget ([lib/dashboard-sources](../lib/dashboard-sources)); the golden request record in `tests/fixtures/dashboard-sources-golden.json` shows exactly which reads were added.

## Not connected yet

**Rule:** a pick with no data source shows "Not connected" or "Not set up" and names what it needs. It never shows sample data or a zero. The list is `MISSING_SOURCES` in [lib/owner-dashboard-pages.ts](../lib/owner-dashboard-pages.ts):

- **Nothing left:** #511 connected the last five picks, so the list is empty until a new pick is added.
- **Connected on #508:** the PRs opened count on the merged PRs tile, shared skills in platform, proof the rules are used and components built now read GitHub (see `docs/owner-dashboard-refresh.md`, "Dev engine picks"). The plan for the rest, per source with its request cost, is on #508; #509, #510 and #511 connect them.
- **Connected on #509:** Apps Script projects, raw secret files in Drive (names and links only), Drive cleanup, labels in use, threads that look unanswered and inbox mail with no label now read Drive and Gmail metadata (see `docs/owner-dashboard-refresh.md`, "Google Workspace picks"). The Google Workspace page's Google section gains Apps Script and raw secret file cards.
- **Connected on #510:** subscription renewals, booking, Gemini notebooks and each project's Drive folders now come from the configuration Sheet's optional Renewals, Booking and Notebooks tabs and a Project column on DriveFolders (see `docs/owner-dashboard-refresh.md`, "Lists on the configuration Sheet").
- **Connected on #511:** mail volume (a sample of the newest 500 Gmail inbox messages), Script property names (never values) on Google Workspace, the scheduled agents tile, card and Your day line (the GemsForge/platform schedule file), and each project page's Claude threads (Claude Code and Codex session counts from the Mac reporter). See `docs/owner-dashboard-refresh.md`, "Picks the owner decided".

**Example:** before its source is read, the "Scheduled agents" card reads "Not set up: add agents/automations/schedules.json to GemsForge/platform (PLAT-282)." A connected Sheet list without its tab, such as Subscription renewals, says "Not set up: add a Renewals tab to the configuration Sheet with the columns Service, Plan, RenewalDate".
