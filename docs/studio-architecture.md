# Owner studio architecture (#161)

This note sets one model for the editable portfolio and the brand kit studio, so new owner tools follow it instead of each inventing its own storage, routes, and publish rules.

- **Status:** proposed for architecture review. Nothing here changes bindings, auth, data, or deployment.
- **Verified against:** `staging` at `1734d8c` (December 7, 2026), the Capital Tax Pro client admin source, the GemsForge `platform`, `ui`, and `repo-template` repositories, and the Drive `GemsForge Templates/BRAND.md` revision recorded in `lib/brand-guide.ts` (lands with PR #193; not yet on `staging`).
- **Related docs:**
  - [decisions/0002-portfolio-ownership-and-shared-studio.md](decisions/0002-portfolio-ownership-and-shared-studio.md): what the portfolio owns and how the personal tools will be shared (#319)
  - [release-flow.md](release-flow.md) and [staging-deployment.md](staging-deployment.md): code promotion
  - [cloudflare-deployment.md](cloudflare-deployment.md): hosting
  - [ui-development-workflow.md](ui-development-workflow.md): UI layers

## 1. What runs today

| Concern | Current implementation | Evidence |
| --- | --- | --- |
| Application | One Cloudflare Worker (Vinext, React/TypeScript). Public pages are prebuilt into `lib/static-pages.json`; owner tools are React pages under `app/admin/`. | `build/sites-worker.ts`, `scripts/prepare-pages.mjs` |
| Owner gate | Cloudflare Access protects `/admin`. The worker turns a verified Access JWT into the owner identity on every request, and every owner API checks `isOwner` itself. | `lib/cloudflare-access.ts`, `lib/media-server.ts` (`isOwner`), `lib/studio-routes.ts` |
| Storage | One R2 binding, `BUCKET`. No D1 (`.openai/hosting.json` has `"d1": null`). The Drizzle D1 scaffold in `db/` is unused. | `.openai/hosting.json`, `db/index.ts` |
| Media | `portfolio/images/<id>` (bytes) and `portfolio/records/<id>.json` (alt, caption, project, `published`). Unpublished media is served only to the owner. Edits use `etagMatches` and return 409 on conflict. | `lib/media-server.ts` |
| Knowledge (Wiki) | `owner-knowledge/records/` and `owner-knowledge/files/`. Owner uploads, plus a separate read-only public API. | `lib/knowledge-server.ts` |
| Homepage content (#158) | `site-content/homepage/draft.json`, `published.json`, and `versions/<versionId>.json` (immutable). The server validates fields, previews the real page, publishes, and restores. If storage fails, the built page is served. | `lib/site-content-server.ts`, `lib/homepage-content.ts` |
| Brand kit (#159) | Read-only view of a typed mirror of Drive `BRAND.md`. `BRAND_SOURCE` records the Drive file id and revision. | `lib/brand-guide.ts` (lands with PR #193; not yet on `staging`) |
| Email templates (#160) | Client-side generator. It validates, escapes, previews in a sandbox, then copies or exports. It stores and sends nothing. | `lib/email-templates.ts` (PR #194) |
| Environments | Production Worker `gemsforge-portfolio`, plus staging Worker `gemsforge-portfolio-staging` at `portfolio-staging.gemsforge.com`. Each has its own R2 bucket and Access app. | [staging-deployment.md](staging-deployment.md), [release-flow.md](release-flow.md) |
| Shared repos | `GemsForge/platform`, `GemsForge/ui`, and `GemsForge/repo-template` hold only a README and `.github` workflow files. There is no runtime package to import. | Remote default branches, December 7, 2026 |

## 2. Comparison with the Capital Tax Pro client admin

The client admin was read from source on a feature branch (December 6, 2026), not from its live deployment. Behaviors there may be staged rather than live. Because this repository is public, only patterns are recorded here, not client infrastructure names.

| Client admin pattern | Portfolio decision |
| --- | --- |
| Separate Vite React app mounted at `/admin/`, hash routing, Worker checks Access before serving it | **Adapt.** Keep the Vinext Worker and its `/admin/*` React pages with `StudioShell`; no second build or shell. Keep the double gate (Access, then a handler check). |
| Access JWT verified in the Worker against the team keys and audience; never trusts a plain email header | **Already matching.** `lib/cloudflare-access.ts` derives identity from a verified JWT. |
| Layers: `pages/` (no data), `features/<area>/` (state + API), `components/ui/`, one `api/client.ts` that alone calls `fetch`, typed module per server area | **Adopt the boundary, in the existing layers.** Owner data goes through typed helpers in `lib/` (for example `requestJson`, which never throws) and per-feature hooks in `hooks/`; presentational components stay in `components/`. |
| Local state only: a query hook with abort, reducers for forms, no Redux | **Adopt.** Matches [ui-development-workflow.md](ui-development-workflow.md). |
| Custom validation against a defaults document, with length/list caps and a body-size cap; defaults fill fields missing from older versions | **Already matching** (`validateHomepageContent`, `DEFAULT_HOMEPAGE_CONTENT`). Keep custom validators; add no schema library without a separate decision. |
| Content in D1: one draft row, published rows trimmed to the last 10, restore republishes an old row as new | **Same flow, different store** (decision D1). The portfolio keeps the last 20 versions in R2 and never deletes them on publish. |
| Live preview fed by `postMessage` into the real page | **Defer.** The portfolio previews the real built page from the server (`?source=draft`) after a save. Consider `postMessage` only if save-then-preview proves too slow. |
| Email templates in D1 with draft/active/archived status, import/export, and test sends | **Not yet.** #160 keeps templates in code with no send (D6). Stored templates would use the section 4 surface contract. |
| Settings as a D1 key/value table with a public allowlist | **Later surface.** Site settings become a validated document surface, not free key/value. |
| Media: R2 bytes plus D1 records | The portfolio keeps media records as R2 JSON with ETag-guarded updates. |
| Staging and production Workers with separate state, production gated by readiness variables | **Already matching** (#162, #163). |
| No automated D1 backup; settings and templates have no version history | **Avoid the gap.** Every editable surface here gets versions and restore. Add a backup export before #164 (question 4). |


## 3. Decisions

### D1. Storage: stay on R2 JSON documents now; add D1 with the first query-shaped feature

**Decision.** Page content, template versions, and publication state use the pattern #158 already ships:

- versioned JSON documents in the existing `BUCKET`
- one prefix per editable surface (`site-content/<surface>/`)
- `draft.json`, `published.json`, and immutable `versions/<versionId>.json`

D1 gets added only when a feature needs relational queries, filtering, or retention rules over many small records. The first such feature is the owner inbox (#167). D1 then arrives as its own reviewed binding change with a migration and backup plan.

**Why this fits now:**

- **No binding change.** #158 is already live on staging with this layout, and both environments already have a bucket. Adding D1 would be a production binding, migration, and backup change made before any feature needs it.
- **The access pattern is document-shaped.** One owner edits one surface at a time. Reads are "the published document for this surface" and "the last 20 versions", which a prefix list covers. No editable surface needs joins.
- **Concurrency is covered.** R2 reads are strongly consistent after a write. Conditional writes (`onlyIf: { etagMatches }`) give optimistic locking. Media already returns 409 this way; the homepage `baseSavedAt` draft guard is in the open #158 follow-up (`feat/158-homepage-copy-editor`), not yet on `staging`.
- **The fallback is cheap.** A missing or invalid document falls back to the built page, so a storage problem never takes the public site down.

**Known limits, and when they change the decision:**

- **Publish is two writes:** the version, then `published.json`. If the second write fails, live stays on the previous version and one orphan version remains. That is safe but untidy. If a surface ever needs multi-document atomic publish (for example, a settings change that must land with a page change), that surface moves to D1 transactions.
- **History listing reads up to 20 objects.** That is acceptable per surface. A cross-surface audit log or search is a D1 trigger.
- **Triggers for adding D1:**
  - the inbox (#167)
  - booking records if booking goes native (#168)
  - any cross-surface query
  - more than a few hundred versions per surface

**Implications for whichever store is used:**

- **Migration:** none for R2. The key layout is the contract (section 4). D1 migrations must be forward-safe: the previous Worker version must still run against the new schema, because [Worker rollback does not undo data](release-flow.md#rollback).
- **Caching:** draft and owner responses are `private, no-store`. Public pages are `public, max-age=0, must-revalidate`. On `staging`, published content is read per request. The open #158 follow-up adds a live-content cache; any cache must be cleared on publish and restore.
- **Backups:** R2 versions are the content history. No bucket-level backup is scheduled yet. Before enabling object lifecycle rules or bulk deletes, export the `site-content/` prefix. With D1, run `wrangler d1 export` before every release that migrates.
- **Rollback:** content rollback is **restore** (it publishes an earlier version as a new version), never a delete. Code rollback is a Worker rollback. The two are independent.

### D2. Owner authorization and draft visibility

- Every `/admin` page and every owner API is owner-only twice:
  - Cloudflare Access at the edge
  - an `isOwner` check in the handler
- A route is never public because it is unlisted.
- **Drafts are never read on a public path.** Public rendering reads `published.json` only. Draft preview is an owner API (`/api/site-content/<surface>/preview?source=draft`) and responds `private, no-store` with `noindex`.
- **Public and owner reads use separate endpoints.** Examples are `/api/public/knowledge` versus `/api/knowledge`, and media `?admin=1`. A shared endpoint must filter on `published` before responding.
- **Errors do not leak.** The response is 401 when signed out and 403 when signed in as someone else. A non-owner gets 404 for unpublished media.

See section 6 for the per-route table.

### D3. Brand guide: Drive `BRAND.md` is the single source of truth

- The Drive guide is authoritative. Update it first; the studio mirrors it.
- `lib/brand-guide.ts` is a typed, dated mirror. `BRAND_SOURCE` stores the Drive file id, modified time, and `reconciledOn`, and the brand kit page displays them. A reviewer can see which revision the studio shows.
- **Update path:**
  1. Edit Drive.
  2. In one commit, update `lib/brand-guide.ts` and `BRAND_SOURCE`.
  3. Run `npm run test:admin`. It recomputes contrast and checks audience and contact roles.
  4. Get the PR reviewed.
- **The studio cannot write the guide.** It has no Drive write path, and none is planned. If owner editing of brand data is added later, it must be one of:
  - **(a) Propose-only.** The studio produces a diff that the owner applies in Drive.
  - **(b) Reviewed one-way sync.** Drive moves to the studio by a scripted import, the result shows the Drive revision it came from, and a revision mismatch blocks publish.

  Two-way sync is out of scope. It would create two competing masters.
- **Conflict process.** If the studio mirror and Drive disagree, Drive wins. Open a story, refresh the mirror, and record the new revision. A test failure on the mirror never justifies editing Drive to match code.

### D4. Shared versus portfolio-specific UI and theme

| Shared contract (future `GemsForge/ui` or `platform`) | Portfolio-specific |
| --- | --- |
| Brand tokens: signature-greens palette, approved contrast pairs, type scale (from `lib/brand-guide.ts`) | Public site redesign CSS (`static-source/.../redesign.css`) and project case studies |
| Accessible form controls, error summary, status messages, sandboxed preview frame | `StudioShell`, studio nav, and tool registry (`lib/studio-tools.ts`) |
| Content document contract (section 4) and owner-API response shape | Homepage slot markers (`<!--home:FIELD-->`, `<!--post:SLUG-->`) and the static build |
| Email table layout and escaping rules | Career and portfolio contact identity (kept apart from client correspondence and from the owner sign-in identity) |

The studio applies the confirmed signature-greens palette and the guide's audience and platform rules:

- client correspondence
- review copy
- final client asset

### D5. Shared repositories

- `GemsForge/platform` and `GemsForge/ui` are the **future** homes of the left-hand column above. Until a versioned package is published there, the portfolio keeps these contracts in its own `lib/` and `components/`, and nothing imports from those repositories.
- **Extraction rule:** move a contract only after two consumers (portfolio and one client site) use the same shape. Publish it as a versioned package, and switch consumers in separate PRs.
- `GemsForge/repo-template` supplies workflow and policy conventions only, never runtime UI.

### D6. Email and send boundary

Email generation sits behind the owner gate, with:

- structured, validated fields
- escaping
- a sandboxed preview
- copy and export

The studio never sends mail and never injects a signature, because Gmail adds the owner's signature. Sending, if ever added, is its own story with an explicit confirm step and an audit record.

## 4. Portable contracts

The contracts below apply to every editable surface. The homepage (#158) already matches them, pending the #158 follow-up (PR #187, `feat/158-homepage-copy-editor`): the `baseSavedAt` guard on draft PUT and `savedAt` on publish are not yet on `staging`.

```ts
/** An approved field schema for one editable surface (homepage, about, contact, settings…). */
interface SurfaceSchema<C> {
  surface: string;                 // R2 prefix segment: site-content/<surface>/
  defaults: C;                     // source-built content; the public fallback
  validate(input: unknown): { ok: true; content: C } | { ok: false; errors: { field: string; message: string }[] };
  apply(builtHtml: string, content: C): string; // slot-marker replacement, escaped
}
interface Draft<C> { content: C; savedAt: string }          // draft.json
interface Version<C> {                                      // versions/<versionId>.json, immutable
  versionId: string;               // <ISO time with - separators>-<8 hex>
  publishedAt: string;
  content: C;
  restoredFrom?: string;
}
/** Media is referenced by URL `/api/media/<id>`, never copied into content. */
type MediaRef = `/api/media/${string}`;
```

- **Owner API per surface.** These are owner-only, `private, no-store`, and use the same server-side validation:
  - `GET` returns the draft, published version, history, and defaults
  - `PUT` saves the draft, using `baseSavedAt` for optimistic locking
  - `POST /publish` publishes, using `savedAt`
  - `POST /restore` restores, using `versionId`
  - `GET /preview?source=draft|published` previews
- **Media references.** A surface may reference only published media, or draft media from its own media folder. Its own draft media is published with the surface version. A reference that later becomes unloadable falls back to the default (see `withLoadableAvatar`).
- **Templates** (#160 onward) are code-defined. Each template has a source record (`WHAT_I_NEED_SOURCE`) and validated fields. If owner-edited template text is added, it becomes a surface under `site-content/templates/<id>/` with the same draft, version, and restore contract.
- **Brand tokens** are read from `lib/brand-guide.ts` and are not stored in R2 (decision D3).

## 5. Content flows

```mermaid
flowchart LR
  V[Visitor] -->|GET /| W[Worker]
  W -->|read published.json| R2[(R2 BUCKET)]
  W -->|missing or invalid| B[Built page fallback]
  O[Owner via Access] -->|PUT draft| API[Owner API: isOwner]
  API -->|validate, then write draft.json| R2
  O -->|preview ?source=draft| API
  API -->|real page with the draft applied, no-store| O
  O -->|POST publish| API
  API -->|1. versions/id.json, 2. published.json| R2
  O -->|POST restore versionId| API
  API -->|new version copied from old, then published.json and draft.json| R2
```

| Path | What happens | Undo |
| --- | --- | --- |
| Read | Visitors get the built page with `published.json` applied. Drafts are never read. | n/a |
| Draft | Server-validated. Visible only to the owner. A save based on an older draft is refused with 409 once the #158 follow-up lands. | Edit again |
| Preview | The real built page with the draft or published content applied. Owner-only, `no-store`. | n/a |
| Publish | Writes a new immutable version, then `published.json`. | Restore |
| Restore | Copies an older version into a **new** version and publishes it. History is never rewritten. | Restore again |
| Rollback (content) | Same as restore. Content is per environment; [#164](https://github.com/GemsForge/professional-portfolio/issues/164) covers promotion between environments. | Restore |
| Rollback (code) | Worker rollback plus a revert on `main` ([release-flow.md](release-flow.md#rollback)). It does not change R2 data. | Redeploy |

## 6. Route and API authorization

| Route or API | Who | Drafts visible? | Cache |
| --- | --- | --- | --- |
| `/`, `/portfolio/`, public pages | Anyone | No (published only) | `public, max-age=0, must-revalidate` |
| `/admin/**` (React studio pages, asset manager) | Owner (Access + `ownerPageGate`); unknown `/admin` paths return 404 | Yes | `private, no-store`, `noindex` |
| `/api/site-content/**` | Owner (`isOwner`): 401 signed out, 403 for other users | Yes | `private, no-store`, `noindex` |
| `/api/media` `GET` | Anyone: published only. `?admin=1` requires the owner. | Owner only | Published: `public, max-age=60`. Draft: `private, no-store` |
| `/api/media` `POST`, `PATCH`, `DELETE` | Owner | n/a | `no-store` |
| `/api/knowledge/**` | Owner | Yes | `no-store` |
| `/api/public/knowledge/**` | Anyone, read-only | No | per handler |
| `/__version` | Anyone | No | `no-store` |
| Future surfaces (`/api/site-content/<surface>`) | Owner, using the same handler pattern | Yes | `private, no-store` |

Every new owner API needs a direct test proving that a signed-out request gets 401 and another user gets 403. The site-content tests show the pattern.

## 7. Lifecycles

**Code** ([release-flow.md](release-flow.md)):

1. Issue branch, then PR. The CI policy check and QA (Codex review) run.
2. Merge to `staging`. GitHub deploys `portfolio-staging.gemsforge.com` automatically (#162).
3. Staging smoke test and owner review.
4. Release PR from an issue-numbered branch to `main`.
5. A human approves and merges it.
6. Production deploys automatically, behind the `production` environment and the `CF_PRODUCTION_*` switches (#163).
7. Smoke test, monitor, then roll back if needed.

**Content.** Git moves code, not R2 or D1 records:

- Each environment has its own content.
- Content published on staging stays on staging.
- After a release ships an editor, the owner publishes the content in production.
- [#164](https://github.com/GemsForge/professional-portfolio/issues/164) defines reviewed export, diff, import-as-draft, preview, and publish between environments. Import always lands as a **draft**, never directly published.

**Data migrations** (when D1 arrives) are reviewed on their own:

- forward-safe
- backed up before the release
- never undone by a Worker rollback

## 8. Sequence and dependencies

```mermaid
flowchart TD
  S157[#157 studio home ✓] --> S158[#158 homepage editor]
  S158 --> S93[#93 post visibility, PR #188]
  S158 --> SAbout[About page fields]
  SAbout --> SContact[Contact fields]
  SContact --> SSettings[Site settings: nav, footer, metadata]
  S93 --> SProjects[Project card fields]
  S159[#159 brand kit, PR #193] --> S160[#160 email templates, PR #194]
  S162[#162 staging deploy ✓] --> S163[#163 production promotion]
  S158 --> S164[#164 content promotion]
  S163 --> S164
  S160 --> S167[#167 owner inbox: adds D1]
  S164 --> S165[#165 reusable site template]
  S167 --> S168[#168 booking link]
```

| Story | First vertical slice (verifiable without publishing to production) |
| --- | --- |
| #158 homepage editor | Edit one field, save the draft, preview the real page, and publish on **staging** |
| #93 post visibility | Hide one post in a draft, preview it, and confirm the hidden slugs are removed only from the preview |
| Next: About | Schema for the about intro and headshot, using the #158 handler pattern under `site-content/about/` |
| Next: Contact | Public contact identity fields only; client correspondence addresses stay in the brand guide |
| Next: Site settings | Nav labels, footer text, and metadata; validated, with the built defaults as fallback |
| #159 brand kit | Read-only view with the Drive revision shown; a contrast test |
| #160 email templates | Generate one template, preview it in a sandbox, copy and export it; it never sends |
| #164 content promotion | Export staging homepage versions, diff them against production, and import as a production **draft** |
| #167 inbox | D1 binding proposal with a schema, retention period, backup, and forward-safe migration, reviewed before any code |

## 9. Checks and safe rollout

**Automated (each slice):**

- schema validation tests: required fields, limits, escaping, and unknown keys rejected
- owner-API tests: 401 and 403, `no-store`, 409 on a stale draft
- a preview-never-public test
- `npm run build`
- for documentation, link checks on this note

**Manual (staging):**

- Sign in through Access, then edit, save, preview, and publish.
- Open the public page in a private window and confirm it shows only published content.
- Restore an older version.
- Check keyboard and screen-reader behavior and phone width.
- Confirm a signed-out request to the owner API is refused.

**Rollout:**

1. Merge to `staging`, which deploys automatically.
2. Owner review on staging.
3. Release PR to `main`.
4. Production deploy.
5. Publish content in production.

**Rollback:**

- Content problems: restore.
- Code problems: Worker rollback plus a revert.
- D1 changes: restore from the pre-release export, using a forward-safe migration.

## 10. Open questions for the owner

1. Confirm D1 waits for #167 rather than being added now for page content.
2. Confirm the brand-editing model if it is ever needed: (a) propose-only, or (b) reviewed one-way sync.
3. Choose the next editable surface after the homepage: About, or Site settings.
4. Decide whether to schedule an R2 backup export of `site-content/` before #164 lands.
