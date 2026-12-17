# UI development workflow

This project follows the GemsForge React and TypeScript coding policy and the
Gem Life UI architecture notes.

## Boundaries

- `app/` owns route-level pages, document metadata, and application entry points.
- `components/` owns shared visual primitives, application patterns and cross-page composition. There is no third-party component kit; the shadcn layer was removed in #286 (see `docs/decisions/0001-remove-shadcn.md`). The GemsForge UI library (`@gemsforge/ui`, `@gemsforge/tokens`) is installed for the Studio (#429): see "GemsForge UI library" below.
- `hooks/` owns reusable client-side state and browser interaction logic.
- `lib/` owns data access, server integration, validation, and non-visual helpers.
- `public/` owns files served directly to the browser.
- `content/case-studies/` owns the text of each case study as typed data (`types.ts` defines the shapes). It holds no markup; inline formatting uses the small Markdown subset documented in `types.ts`.
- `content/products/` owns the Shipped & Selling product list (#153) as typed data; `types.ts` documents each field.
- `components/products/` owns the product section and the "Live · For sale" card badge. Same static rendering rules as `components/case-studies/` (rendered by `renderProductMarkup` in `scripts/render-case-studies.mjs`).
- `components/case-studies/` owns the case study layouts. They are React components rendered to static HTML at build time (`scripts/render-case-studies.mjs`), so they may import only `react`, each other and `content/case-studies/` by relative path with explicit `.ts`/`.tsx` extensions, and types from elsewhere; catalog data arrives as props.
- `static-source/` owns the remaining editable HTML pages and brand assets used by the site generator.
- `scripts/` owns build, installation, and source-generation tooling.
- `tests/` owns automated tests.

## Rendering model

Public portfolio pages are built once and served as finished HTML. This is a
deliberate choice, not a limitation of the stack.

- **Build time (`npm run build`, runs once):** `scripts/prepare-pages.mjs`
  reads `static-source/` pages and renders the case study components in
  `components/case-studies/` (via `scripts/render-case-studies.mjs`), applies
  the shared shell and metadata, and writes the result to
  `lib/static-pages.json`.
- **Request time (every visitor):** `build/sites-worker.ts` looks up the route
  in `lib/static-pages.json` and returns the stored HTML before any React route
  runs. Small scripts in `public/assets/` add interactivity in the browser.

Why: portfolio content changes only when the site is deployed, so rendering it
once makes pages load faster, gives search engines finished HTML, and needs no
API. A client-rendered app that calls a server for data on every visit (for
example, Aura Logbook's React client with its .NET API) is the right choice
when data changes per user or per request, such as a signed-in user's journal
entries. Owner tools that do need live data (`/admin/`, the Dev Wiki) use the
React routes in `app/` and the storage APIs in `lib/`.

Files ending in `.mjs` are build-time Node scripts and tests, not server code.
`.mts` files are TypeScript without JSX that Node runs directly by stripping
types; `.tsx` files hold React components.

## GemsForge UI library

The Studio can use the shared GemsForge components and tokens (GemsForge/ui). The Settings forms (Owner profile and Booking link) use them since #434; #430, #431 and #432 move the rest of the Studio over.

- **Where it comes from:** two packed packages in `vendor/gemsforge/` (`@gemsforge/tokens`, `@gemsforge/ui`), installed as `file:` dependencies. `npm ci` needs no registry sign-in or token.
- **Decided:** the packages are copied into this repository (`vendor/gemsforge/`), not installed from GitHub Packages. Owner decision, 15 Dec 2026, on the decision card "Choose how the portfolio gets the UI library packages" in the project thread "Make the AI Workspace dashboard update live" (recorded on #429).
- **Generated files (never edit by hand):** `design/tokens.css` (the tokens), `design/gemsforge-studio-dark.css` (the library's dark values under this site's dark switch) and `design/gemsforge-components.css` (the component classes, without the library's element reset).
- **How it loads:** `app/admin/studio.css` imports `design/gemsforge-ui.css`, which puts the generated files in cascade layers. This repository's own CSS always wins, so existing screens don't move. Public pages don't load it.
- **Use a component:** `import { Button } from "@gemsforge/ui";` in a Studio client component (a file that starts with `"use client"`).
- **Server-rendered files:** import `BannerHeader`, `Card` and `Tag` from `components/studio-ui.tsx` instead. The package has no `"use client"` marker, so a direct import in a server component fails with "createContext is not a function" (#454). **Example:** `components/studio-workspace.tsx` (the Studio home).
- **Decided:** Studio keeps its own side menu and top bar; the library `AppShell` is not used here. Owner decision, 16 Dec 2026, on the decision card "Keep Studio's own side menu, or swap it for the library frame?" in the project thread "Make the AI Workspace dashboard update live" (recorded on [#432](https://github.com/GemsForge/professional-portfolio/issues/432#issuecomment-7769176921)).
- **Forms template:** `@gemsforge/ui/forms` needs Zod 4; this repository is on Zod 3, so don't import it until Zod is upgraded. The plain form parts (`TextField`, `Field`, `FieldGroup`) don't need it.
- **Light and dark:** this site marks an explicit choice with `data-theme="light|dark"`; the library reads `data-mode`. The generated `design/gemsforge-studio-dark.css` gives library parts their dark values under `data-theme="dark"` (#434); the system setting is covered by the tokens file. Names both sides define (`--ink`, `--surface`, `--line`, …) keep this site's values.
- **Dashboard parts (#430):** the owner dashboard uses the library's `SectionHeading`, `StatTile`, `StatusCard`, `StatusKey`, `StatusPill` and `TimeBadge`. The page's `ok`, `warn` and `bad` tones map to the library's `ok`, `watch` and `broken` (`KIT_STATUS` in `components/owner-dashboard.tsx`). `quiet` ("Not connected") means no data, not a status, so it keeps the page's faint chip and a line under the key.
- **Studio form fields:** use `StudioTextField` and `StudioCheck` from `components/studio-form.tsx`, with the library's `FieldGroup`, `FormActions`, `ErrorSummary` and `Button`. `StudioTextField` wraps the library's `Field` around a `gf-input`, so the input keeps the id an `ErrorSummary` link focuses.

**Example:** `<StudioTextField id="profile-name" label="Name" value={name} error={errors.name} onChange={setName} />` renders the label, the input and, when `error` is set, the message with `id="profile-name-error"` tied to the input.

**Update the library** (after a GemsForge/ui release):

```bash
git -C ../ui checkout master && git -C ../ui pull && npm --prefix ../ui ci
node scripts/sync-gemsforge-ui.mjs --from ../ui   # packs, installs, regenerates the generated files
npm test                                          # tests/gemsforge-ui.test.mjs checks the result
```

**Example:** after GemsForge/ui releases `@gemsforge/ui` 0.3.0, the command replaces `vendor/gemsforge/gemsforge-ui-0.2.0.tgz` with `gemsforge-ui-0.3.0.tgz`, updates `package.json` and `package-lock.json`, and rewrites the generated files. Commit all of them in one story PR.

`node scripts/sync-gemsforge-ui.mjs --check` fails when a generated file no longer matches the installed package.

## Implementation sequence

1. Identify the user-facing screen and its feature boundary.
2. Define the data shape and state transitions before writing markup.
3. Compose existing primitives before creating a new component.
4. Extract a component when structure, semantics, behavior, or accessibility is reused.
5. Keep feature code declarative: data, labels, variants, intent, and handlers should be visible at the call site.
6. Keep server data, temporary UI state, and browser effects in their appropriate layers.
7. Validate semantics, keyboard behavior, responsive layout, lint, tests, and build output.
8. Commit the change using the repository's conventional commit policy.

## Component naming

Use names that describe user intent and responsibility. Prefer `PageHeader`,
`EmptyState`, `ImagePreview`, or `ProjectCard` over names that expose CSS or
layout mechanics. Shared components should expose typed props and own their
markup, visual states, semantics, and accessibility behavior.

## State guidance

- Derived values should remain derived rather than duplicated in state.
- Temporary form state belongs near the form or in a focused custom hook.
- Multi-step workflows should use a reducer when transitions become related.
- Effects are for synchronization with external systems, not ordinary rendering calculations.
- Add a state library only when cross-feature complexity justifies it.

## Review questions

- Does this belong in an existing layer?
- Is the component API expressing intent rather than implementation detail?
- Is markup or accessibility behavior duplicated?
- Can a future contributor find the data, state, and visual responsibilities quickly?
- Did the change preserve existing public routes, assets, and storage bindings?
- If the change alters architecture, the release lifecycle, or brand-dependent behavior, did the matching Dev Wiki article get a new last-verified date? (See "Dev Wiki references" below.)

## Dev Wiki references

The company Drive `Dev Wiki` folder (#166) has one index article per topic.
Each article starts with its owning source, a last-verified date, and a status
(planned, current, or historical). It links to the owning source and never
copies it, so the repository, Notion, and the Drive `BRAND.md` stay
authoritative.

| Topic | Update the article when a PR changes |
| --- | --- |
| 01 Product & roadmap | story order, product scope, or pricing |
| 02 Architecture | storage, the owner gate, Worker bindings, or `docs/studio-architecture.md` |
| 03 Site editor | homepage editing, preview, publish, restore, or content promotion |
| 04 Reusable template | `lib/site-config.mjs` or `docs/site-template.md` |
| 05 Brand authority | the brand kit mirror or anything that reads brand colors |
| 06 Client operations | client templates or care-plan guidance |
| 07 Messaging & booking | the Contact form, owner inbox, or booking button |
| 08 Deployment & quality | workflows, environments, or `docs/release-flow.md` |

**Maintenance rule:** a PR that changes architecture, the release lifecycle, or
brand-dependent behavior updates the matching article's last-verified date (and
status, if it changed) in the same delivery. Say so in the PR body. Private
owner and client details stay out of these articles.

See [Editable portfolio components](editable-components.md) for supported groups, publishing and recovery.
