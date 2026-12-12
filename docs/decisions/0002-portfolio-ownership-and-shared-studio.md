# Portfolio ownership and the shared Studio plan (#319)

- **Status:** decided by the owner, 12 Dec 2026: ownership, the sharing direction, and #580 as the first step.
- **Story:** #319. The owner decided in the GemsForge API project on 12 Dec 2026, after the GemsForge API gap review ([review](https://claude.ai/artifact/TYZ8nK1imjdaapsFrxKLB6)).

## Decision
1. **The portfolio owns itself.** This repository stays the source of truth for gemsforge.com and its Studio. GemsForgeAPI doesn't absorb the website or its editors.
2. **The Studio's personal tools will be shared as one service, not copied.** The website and GemsForge (the owner's personal operating system) both use the same running tools and the same data. Neither keeps its own copy.

## What is shared and what stays
| Studio part | Today (`staging`, 12 Dec 2026) | Plan |
|---|---|---|
| Website editors: site and page content, project assets, booking, content promotion | `lib/page-content*`, `lib/site-content-server.ts`, `lib/booking-*`, `lib/content-promotion-server.ts`, `lib/media-server.ts` (about 4,000 lines) | Stay here. They only make sense for this site. |
| Personal tools: owner dashboard, inbox, knowledge wiki, brand kit, templates | `lib/owner-dashboard*` (~2,600), `lib/messenger-*` (~1,400), `lib/knowledge-*` and its components (~1,900), `lib/brand-*` and its components (~1,600), `lib/email-templates.ts` (~300) | Candidates to share as a service. They depend on Cloudflare (R2 `BUCKET`, Cloudflare Access, about 20 secrets), not on the website. |

## Options considered
| Option | Result |
|---|---|
| Shared package installed in both apps | Each app runs its own copy with its own storage, so data drifts apart. Rejected. |
| Embedded app (one app shown inside the other) | Owner sign-in through Cloudflare Access doesn't carry cleanly into an embedded frame. Rejected. |
| **One service, used by both (chosen direction)** | One copy of the code and data. The website and GemsForge link to it or call its API. |

## Consequences
- No extraction starts without its own story. A full extraction (new repository and Worker, Access app, storage move, secrets, tests) is roughly 6 to 10 stories.
- GemsForgeAPI keeps the owner's personal data local-first. Any shared service must not make a third-party service the only copy of that data.
- **First step: GemsForge/GemsForgeAPI#580** (owner, 12 Dec 2026). The dashboard reads and writes GemLife through its API, so GemLife is the data source and the dashboard is a client. That needs #581 (hosting GemLife) first. No separate story makes GemLife read the dashboard snapshot, because that would create a loop and a second copy of the data.
