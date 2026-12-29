# GemsForge Portfolio

Public portfolio: https://www.gemsforge.com  
Studio workspace (owner only): https://www.gemsforge.com/admin  
Manage Project Assets: https://www.gemsforge.com/admin/assets/

## Source

- `content/pages/`: the words on the home, Projects index, About, Contact, Updates, Privacy, and career (`/work/`) pages, one typed file per page (#255). Edit page text here.
- `components/pages/`: React/TypeScript layouts for those pages, built from a shared document shell (`page-document.tsx`); `index.ts` maps each route to its component.
- `static-source/assets/`: shared CSS, scripts, and brand assets, copied to `public/assets/` at build time.
- `content/case-studies/`: the words on each case study page (`/portfolio/projects/<slug>/`), one typed file per project. Edit text here; see "Editing case study content" below.
- `components/case-studies/`: React/TypeScript layouts for the case study pages, built from shared document, hero, section, and project-navigation primitives. Project name, pre-title, description, and banner image come from `scripts/project-catalog.mts`.
- `scripts/render-case-studies.mjs`: transpiles the case study and site page components with TypeScript and renders them to static HTML at build time.
- `scripts/prepare-pages.mjs`: generates the server's HTML map from the rendered site pages and case studies and applies the shared shell, metadata, and project gallery hooks.
- `build/sites-worker.ts`: the Cloudflare Worker entry point (Vinext); serves the portfolio and owner workspace behind the Cloudflare Access bridge.
- `lib/media-server.ts`: server-side owner authorization and persistent image APIs.
- `app/admin/page.tsx`, `components/studio-workspace.tsx`, and `lib/studio-tools.ts`: the owner studio workspace home at `/admin` and its navigation. `lib/studio-tools.ts` is the single list of studio tools and marks each one available or planned; planned tools have owner-only placeholder pages under `/admin/` and no editing behavior.
- `app/admin/site-content/page.tsx`, `components/homepage-editor.tsx`, and `hooks/use-homepage-editor.ts`: the owner **Site content** editor for the homepage profile header (#158) and which project posts the homepage grid shows (#93). `lib/homepage-content.ts` holds the editable field schema, validation, and rendering; `lib/site-content-server.ts` holds the owner-only API. See "Editing homepage content" below.
- `components/page-text-editor.tsx` and `hooks/use-page-text-editor.ts`: the **Page text** half of Site content (#257), which edits the text on every site page. `lib/page-content.ts` holds the shared field, validation, and template-filling rules; `lib/page-content-server.ts` holds the owner-only API and the published-text rendering. See "Editing page text" below.
- `lib/studio-routes.ts`: routing rules for every `/admin` path, applied by the worker after its owner gate.
- `components/studio-frame.tsx`, `components/studio-frame.css`, and `lib/studio-nav.ts`: the one studio frame (top bar, grouped menu, Menu drawer on phones), drawn by the shared `@gemsforge/ui` `AppShell`. Manage Project Assets is static, so the worker inserts the same markup there and `public/assets/studio-frame.js` runs its drawer.
- `lib/studio-stats.ts` and `hooks/use-studio-stats.ts`: read-only draft and published counts on the studio home cards, from the existing owner APIs.
- `lib/image-manager.html`: owner-only Manage Project Assets workflow shell, served at `/admin/assets/`.
- `app/admin/knowledge/page.tsx` and `components/knowledge-directory.tsx`: React/TypeScript owner-only library homepage and reference controls.
- `lib/knowledge-server.ts`: private R2 storage API for the owner library.
- `public/assets/image-manager.js`: owner image actions.
- `public/assets/gallery.js`: public project galleries.
- `tests/media.test.mjs`: authorization and draft/publish lifecycle tests.

The dashboard's **Limits and access** panel also includes the owner-maintained
[API integration register](docs/integration-register.md). Public defaults and
manually verified account allowances are displayed separately.

## Editing case study content

Each case study's text lives in `content/case-studies/<slug>.ts` as an ordered
list of `sections`. Each section has an `id`, an optional `nav` label for the
"On this page" menu, a `title`, and `blocks`. A plain string block is a
paragraph; other blocks (lists, tables, code, notes, figures) use the shapes in
`content/case-studies/types.ts`, which TypeScript checks during the build.
Inline text supports `**bold**`, `*emphasis*`, `` `code` ``, `[label](url)`,
and `[label](url new-tab)`. Run `npm run build` (or
`node scripts/prepare-pages.mjs`) to regenerate the pages, then deploy.
The project name, pre-title, lead, and banner image are shared with project
cards and stay in `scripts/project-catalog.mts`.

## Listing products for sale

The Projects page can show a **Shipped & selling** section for GemsForge products that are live and for sale (#153). Add each approved product to `PRODUCTS` in `content/products/index.ts`. Fields are documented in `content/products/types.ts`:

- `slug`, `name`, `pitch` (140 characters or fewer), `platform`, `launched` (`YYYY-MM`), `priceModel`, and `purchaseUrl` (`https://` only) are required.
- `projectSlug` (optional) adds a "Live · For sale" badge to that project's card. Each project can carry only one product badge, so the build stops if two products name the same `projectSlug`.
- `proof` (optional) shows one approved quote, user count, or rating.

The **Shipped & selling** section appears only on the Projects page (`/portfolio/projects/`). The badge follows the project card: `scripts/prepare-pages.mjs` applies it on every route that can render project cards (`/`, `/portfolio/`, and `/portfolio/projects/`) through `renderProjectCards` in `scripts/project-catalog.mts`. Today only the Projects page has project cards; the homepage and its `/portfolio/` alias show the creator post grid instead, so they show no badge. If project cards return to the homepage, their badges appear there with no further change.

The list starts empty, so the page shows nothing until products are added. Publish only owner-approved copy. Never list revenue figures or customer identities without an explicit owner decision. The build checks every entry and stops on a bad slug, date, or link. Purchase links open in a new tab with `rel="noopener noreferrer"`. Storefront links can go stale, so recheck them when a product moves.

## Brand kit

**Brand kit** (`/admin/brand-kit`, #159, editable since #240) is where the owner keeps the brand's editable values and downloads. **The live brand guide is the Google Doc [BRAND](https://docs.google.com/document/d/1IltdRiHmGQZbzRMXBiH0Hfmc56eP2eb7fiTCk2Jka5I/edit)** in Drive › GemsForge Templates (since 13 Dec 2026, #369; `BRAND_GUIDE_DOC` in `lib/brand-guide.ts`). The kit started from the company Drive `BRAND.md`, now a superseded history copy (`BRAND_SOURCE` records which revision).

- **Editable:** brand name and tagline, logo and dark-background logo, banners, logo rules, brand colors (with the AA contrast pairs computed from them), heading, body and code fonts plus up to six added font types assigned to platforms (optional uploaded font files), type notes, voice rules, and contact identities.
- **Read-only for now:** the audience rules, previews and platform treatments.
- **Saving:** owner-only, versioned with restore, and a stale window gets a conflict instead of overwriting. Data and uploads live in R2 under `brand-kit/` (`lib/brand-kit-server.ts`).
- **Downloads:** a self-contained brand book (print it to PDF) and a generated `BRAND.md`.
- **Live brand guide link:** the side panel links to the BRAND Google Doc. The Drive write from #240 ("Update BRAND.md in Drive") is retired (#369), so the studio never overwrites the Doc that people and agents edit. History and cleanup steps: [docs/brand-kit-drive.md](docs/brand-kit-drive.md).

The studio does not write Gmail templates, Canva, or mail signatures.

**Scope: one brand.** Studio Settings can apply the saved kit to the Studio theme, public site colors, public site fonts, and Templates email colors independently. All switches start off. Settings maps colors by name for light and dark modes and checks contrast before applying them. See [Brand kit application](docs/brand-kit-application.md) for the workflow and fallbacks. There is one GemsForge brand and no per-client kit.

Run `npm test` for the full suite (every `tests/*.test.mjs` file). Run `npm run test:admin` after brand changes; it covers validation, contrast pairs, both downloads, the API, and the retired Drive route (#369).

## Client email templates

**Templates** (`/admin/templates`, #160) writes the "What I need from you" client email in the studio. It:

- takes the client, project, checklist, and deadline fields, and checks each one (length, required lines, HTTPS links only, and no example checklist row left unedited)
- previews the email in a sandboxed frame at desktop and phone widths
- copies it as formatted email or plain text, or downloads the HTML

The template lives in `lib/email-templates.ts`. `WHAT_I_NEED_SOURCE` names the captured Gmail draft and the Drive generator it mirrors. Every color in the email is read from `BRAND_PALETTE` in `lib/brand-guide.ts` (`EMAIL_COLORS`), so a palette update reaches the email, and a test fails if the HTML contains any other color. The server page passes the form only the sender address and BRAND.md revision it displays; the client bundle does not include the brand guide's contact list.

Every value is escaped, so typed text cannot add markup, links, or attributes. The email has no signature block: Gmail adds the owner's signature on send. The generator keeps nothing: it does not save drafts, call an API, or send mail. The owner pastes the result into Gmail and sends it there.

To change the template, update the Drive capture first, then `lib/email-templates.ts`, then run `npm run test:admin`.

## Editing homepage content

Open **Site content** (`/admin/site-content`) from the studio. It edits the homepage profile header (the name heading, role, focus line, highlight lines, location, profile links, and profile photo) and which project posts appear in the homepage grid. Text is plain text; markup, unsupported fields, and links other than site paths, `https://` addresses, and `mailto:` are rejected with a message beside the field.

- **Save draft** stores a private draft. Visitors never see drafts, and the draft API and preview answer only the owner.
- **Preview** shows the saved draft on the real homepage at desktop or phone (375px) width.
- **Publish** makes the draft the homepage visitors see, as a new version. A draft photo from the library's **Homepage** folder is published with it.
- **Restore** publishes an earlier version again as a new version and replaces the draft with it. The editor asks first when that would replace unsaved edits or a draft that differs from the live page. Restore changes only homepage content, never media files or code.

The profile photo can be the built-in portrait, a published media library image, or an image in the library's **Homepage** folder, including a new upload (private until published). Unpublished drafts from project folders are not offered and are refused on publish, because publishing them would also add them to that project's gallery. If the live photo is later unpublished or deleted, visitors see the built-in portrait instead. If the editor cannot load the saved content, it shows the reason and a **Try again** button instead of the form. Content is stored in the R2 `BUCKET` under `site-content/homepage/`. Each field fills a `<!--home:FIELD-->` slot in the homepage (`components/pages/home.tsx`, defaults in `content/pages/home.ts`); the markup inside a slot is the default shown until a version is published, and the worker falls back to it if stored content cannot be read.

**Project posts on the homepage** (#93) has one checkbox per project post. Unchecking a post hides its grid tile (and any feature tile that follows it) and its story in the post viewer once the draft is published; the post's case study page, the Projects index, and the post's media stay online. At least one post must stay visible. Hiding is part of the same draft, preview, publish, and restore flow as the profile fields, so restoring an earlier version also restores which posts were shown. The build wraps each post in `<!--post:SLUG-->` and `<!--postview:SLUG-->` slots (`scripts/prepare-pages.mjs`); `HOMEPAGE_POSTS` in `lib/homepage-content.ts` must list the catalog's project posts in grid order, which `tests/site-content.test.mjs` checks. Versions published before #93 show every post. Recovery: if a post disappears unexpectedly, re-check it and publish, or restore the last version that showed it. Editing a post's own text, images, or walkthrough still happens in `scripts/project-catalog.mts`.

### Editing page text

In **Site content**, choose **Page text** and pick a page. The real page opens in an edit-mode preview: click any outlined text and type over it (Enter or Esc finishes; links and buttons don't navigate while editing). Text the page doesn't show, such as the search title and description, image descriptions, screen reader labels, and text in closed pop-ups, is listed beside it. Lists of plain text or simple text cards (heading lines, chips, bullets, capability and impact cards) can also gain, lose, and reorder items (#258): click an item on the page and use **Move up**, **Move down**, **Remove**, or **Add item after** in the bar above it, or open the list under **Lists** beside the page, which also covers lists the page doesn't show and lists with no items. The page redraws the list as you go; a list holds at most 24 items and resets as a whole (**Reset list**). Lists whose items carry links, icons, or images stay in code. Text edits published before #258 to a line that is now a list item (for example a heading line) are no longer applied: re-enter them in the list. On the **Projects** page, the **Cards** panel reorders the project cards and hides or shows them (#258): **↑** and **↓** move a card, and unchecking **Show** removes it from the grid. A hidden project keeps its own page, its homepage post, and its place in the list, so checking **Show** puts it back where it was; at least one card stays shown. The arrangement is part of the page's draft, so it saves, publishes, and restores with the page's text, and the filter counts follow the cards shown. A project added to the catalog after an arrangement was published appears at the end of the grid until it is moved. The homepage grid keeps its own order and hiding (#93). Recovery: if a card is missing or out of place, fix it in **Cards** and publish, **Reset cards**, or restore an earlier version. **New page** (#258) makes a page from an existing layout without code. There are three layouts, each built from the same components and styles as the code-defined pages:

- **Career page** at `/work/<address>/` (the layout of the pages under `/work/`).
- **Case study** at `/portfolio/projects/<address>/` (the standard case study page: hero, "On this page" navigation, and sections whose headings, navigation labels, and paragraphs are editable; it starts with four sections and can have up to eight). You also pick its **focus**, which is the Projects page filter its card appears under.
- **Text page** at `/<address>/` (About's sections without the portrait and logo). A top-level address cannot be a name the site itself uses, such as `admin`, `api`, `knowledge`, or `assets`.

Give the page a name (for the page list) and an address. The address and the focus cannot be changed later, and an address can never be one of a page or redirect defined in code. The page opens in the same click-to-edit editor with prompt text in every spot: replace the text, add or remove list items, then publish. A created page is online only while a version is published: **Unpublish** takes it offline and keeps its draft and history, and **Delete page** removes it with its draft and history (this cannot be undone).

While it is published, a created page is listed in `sitemap.xml`, and career pages and case studies also get a card on their index page. A career page's card is added after the built cards on the Work index (`/work/`), made from its eyebrow, headline, lead, and tags with the layout's illustration. A case study's card joins the Projects page cards (title, pre-title, description, and one tag per part of its tools line), where you can move or hide it in the **Cards** panel like any other card; hiding a card leaves the page online. Cards and sitemap entries disappear when the page is unpublished or deleted. For that reason `sitemap.xml` is rendered by the Worker (`renderSitemap` over the prepared routes plus published created pages) and is no longer a static file in `public/`, which would be served before the Worker runs.

**Sections.** A created case study has eight sections: four show at first and four are spares. In the editor's **Sections** panel you can reorder them, hide one you do not need, and show a spare to add a section; its "On this page" link moves, leaves, or arrives with it. A hidden section keeps its text, so showing it again brings the text back, and at least one section always stays shown. The arrangement is stored like the Projects card order (`sectionOrder`: every section id in order, plus the hidden ones). A layout declares its sections in `PAGE_LAYOUTS` (`sections`); the build leaves each section out of a render in turn to find its markup in every place it appears, stores those as parts (`PageSectionSet` in `lib/page-content.ts`), and fails if a rearranged template is not exactly what the component renders for those sections in that order. A section's anchor is fixed (`#overview`, `#section-5`, and so on) and does not follow its label.

**Images.** A case study's project image and a career page's illustration can be replaced in the editor's **Images** panel. The panel lists only pictures that are published in Project assets; there is no address box, so an image can only be the layout's own or one from the media library (`/api/media/<id>`), never another URL. Choosing a picture copies its description as the alt text, which you can reword for the page. On a career page the picture takes the illustration's place (reword the label under it and the evidence note, which still call it an illustration); on both layouts the page's index card shows the same picture. The server checks the library again on every save, publish, and restore, and refuses an image that has been deleted or is not published. One thing to know: if you unpublish or delete a picture in Project assets while a published page still uses it, that page shows a broken image until you choose another and publish. Layouts declare their replaceable images in `PAGE_LAYOUTS` (`images`); the build turns each into placeholders (`PageImage` in `lib/page-content.ts`) and fails if a template filled with a library image is not exactly what the component renders for that image.

Created pages are listed in R2 at `site-content/stored-pages.json` and stored like any other page's text. Layouts come from `PAGE_LAYOUTS` in `components/pages/index.ts`, with their prompt text in `content/pages/work.ts`, `content/pages/case-study.ts`, and `content/pages/text.ts`. A published case study also gets a tile at the end of the homepage post grid (and `/portfolio/`), showing its card image and title and linking straight to the page (created pages have no post view). The tiles follow the Projects page **Cards** panel: they keep its order, and hiding a created project's card there hides its homepage tile too. The Worker fills an empty `<!--created-posts-->` slot in the built grid (`homepageWithCreatedProjects`). The Work index cards can be reordered and hidden in the **Cards** panel too, created career pages included, while each built card's text stays editable on the page. A created career page's card joins that set after the built cards (its id is its route), and the Worker no longer fills a separate slot on `/work/`. Not yet included, and still tracked in #258: the richer case study blocks (tables, figures, code) in a created page. If storage is unreachable, code-defined pages are unaffected and an address that could be a created page shows a short "temporarily unavailable" page.

How it works: `renderSitePages` (`scripts/render-case-studies.mjs`) renders each page once per string with a placeholder in its place, keeps only strings whose placeholder appears and changes nothing else, and writes each page's template and fields to `lib/page-templates.json` (generated by `npm run prebuild`; the build fails if a template filled with its defaults is not the built page byte for byte). The owner's edit-mode preview (`mode=edit`) wraps each visible text run in a `data-page-field` span via `fillTemplateForEditing`; visitors never get those spans. The worker fills the template with the published text, HTML-escaped, before the homepage header and Contact booking/form slots are applied. With nothing published, or if R2 cannot be read, visitors get the built page. Text is stored in R2 under `site-content/pages/<page>/` (draft, published, and `versions/`), holding only fields that differ from the built-in text, so a later code change to an untouched string still shows. Fields that no longer exist are dropped when a stored version is read, and a stored value that no longer passes validation is skipped (and logged) without hiding the page's other edits; publishing or restoring such a version reports the field instead. Layouts must read text only from their `content` prop (see `sitePage` in `components/pages/page-document.tsx`) for this to find it.

Each environment keeps its own homepage content. A version published on staging (`portfolio-staging.gemsforge.com`) changes only staging, and a release to production moves code, not content: publish the same change again in the production studio. Promoting reviewed content between environments is #164. See [docs/release-flow.md](docs/release-flow.md#content-is-not-code).

## Owner inbox and Messenger

The Contact page can show a message form, and Gmail messages you label `Messenger` are read by a Worker cron through the Messenger's own Google grant. Both land in **Messenger** at `/admin/inbox` (#251) as one conversation per person, where statuses set themselves (New until you open it, Needs reply, Replied once you reply) and you reply from `forgekeeper@gemsforge.com` with **Send**, which sends through your Gmail in your Gmail "Reply" draft design. Contact-form senders get an immediate confirmation for their topic, emailed people get a one-time acknowledgment after 10 unopened minutes, and quick replies ("Message received", "Reply today", "Reviewing now") cover short acknowledgments by hand; both automatic ones are on by default and one switch turns them off. The "What I need from you" template can still be saved as a Gmail draft. No paid email service is used. The feature stays off until the D1 database and the Turnstile keys exist. Locally, `npm run dev` uses a throwaway database; `npm run dev:seed` fills it with sample conversations. Setup, retention, privacy rules, and recovery are in [docs/owner-inbox.md](docs/owner-inbox.md) (#167).

## Owner dashboard

`/admin/dashboard` is the scan-first owner view (#209), rebuilt from the owner's picks in #470: a band with the date, the latest refresh, Refresh now, a project picker and the key numbers, then Today, This week, Projects, Dev engine, Mail and Drive, and Health. The picker opens nine project pages (`?project=<slug>`); see [docs/owner-dashboard-project-tabs.md](docs/owner-dashboard-project-tabs.md). It is read-only and links each number to its source. It reads one snapshot, `owner/dashboard/snapshot.json` in the R2 `BUCKET`, through the owner-only `GET /api/owner-dashboard`. No public route reads that prefix. Until something writes the snapshot, the page says it is waiting for the first refresh. The Worker fills it by reading Notion, GitHub, Cloudflare and Google itself (#211, #212) on a production-only 5-minute rotation once `DASHBOARD_WORKER_REFRESH` is on; setup and the steps to retire the former Apps Script push are in [docs/owner-dashboard-refresh.md](docs/owner-dashboard-refresh.md). A source that failed keeps its last value and shows a stale note, never a zero. The rules are in `lib/owner-dashboard.ts` and tested in `tests/owner-dashboard.test.mjs`.

## Image workflow

Visit `/admin` (labeled **Admin** in the footer). Cloudflare Access redirects you to its sign-in page; sign in with the owner identity that the Access application allows. After sign-in, the Worker verifies the Access token and server authorization still allows only the owner emails listed in `ownerEmails` in `lib/site-config.mjs` (read by `OWNER_EMAILS` in `lib/media-server.ts`): `diamondbrown79@gmail.com` and `forgekeeper@gemsforge.com` (#190). Keep that list in step with the Access **Owner only** policy on production and staging; an address Access admits but the list lacks sees "This workspace is available only to the portfolio owner." every `/admin` route passes the same owner gate, and unknown ones answer a private 404. See [docs/cloudflare-deployment.md](docs/cloudflare-deployment.md) for the Access application setup. The studio workspace home links to every owner tool. Open **Project assets** (`/admin/assets/`). Older `/admin/?step=…` and `?folder=…` links redirect to `/admin/assets/` with the same query. The page separates portfolio attachments and the Wiki Page Uploader into two steps. Visitors can browse all public pages and published images without signing in.

Choose a project, upload a PNG/JPEG/WebP image (10 MB maximum), and add alt text and an optional caption. Uploads start as drafts. Review and select **Publish image** to make them visible in the project's gallery. **Unpublish** removes them from the gallery; previously cached image responses may remain available for up to 60 seconds. **Delete image** permanently deletes its stored data.

Images and metadata are stored in the provisioned R2 `BUCKET`, independently of code deployments. Do not change binding names or remove storage configuration during ordinary edits. Image bytes are not part of this source export. The code export is not a backup of uploaded images.

## Developer Wiki

The public `/knowledge/` page lists document metadata and reuses the existing Developer Wiki directory view. Wiki readers, original document downloads, and HTML previews are public read-only routes under `/knowledge/` and `/api/public/knowledge/`. Uploading, the saved-reference table, removal, and backups remain owner-only in the **Wiki Page Uploader** step on `/admin/assets/`; `/admin/knowledge/` and `/admin/handbooks` remain owner-gated. The shared footer link is labeled **Dev Wiki**. Files and titles are stored under a separate `owner-knowledge/` prefix in the existing R2 `BUCKET`. Uploaded knowledge files are not part of this source export.

## Development and publishing

### UI organization

This is a React and TypeScript project. UI work follows the reusable,
component-driven workflow documented in
[`docs/ui-development-workflow.md`](docs/ui-development-workflow.md): route
entry points live in `app/`, shared components and application patterns in
`components/`, stateful browser logic in `hooks/`, and
data/integration code in `lib/`.

Use [`docs/story-and-delivery-workflow.md`](docs/story-and-delivery-workflow.md)
for the required issue story structure, title and commit format, branch naming,
PR linking, labels, and checks.

This version adds a backend; the earlier Python static-server preview cannot run uploads or galleries.

Local mock sign-in defaults to the portfolio owner email. Set
`SITES_LOCAL_AUTH_EMAIL` before `npm run dev` only if you need to override it.
The mock sign-in is loopback-only; production authorization uses the identity
verified by Cloudflare Access.

Local development uses port `5173` by default. Both `npm run dev` and the local
worker preview started by `npm run start` read the same override: set `PORT` (or
`VITE_PORT` when `PORT` is not set) to a value from `1` through `65535`.
For example, `PORT=5199 npm run dev` serves the app at
`http://127.0.0.1:5199`. Hosted deployments retain their platform-assigned port.

The Studio's shared components come from the GemsForge UI library, vendored in `vendor/gemsforge/` (#429); see "GemsForge UI library" in [docs/ui-development-workflow.md](docs/ui-development-workflow.md).

Node.js 22.13+ is required. `npm run build` prepares static content then builds the Cloudflare Worker into `dist/`, and `npx wrangler deploy` publishes it to the owner's Cloudflare account. `npm run test:media` checks core storage and authorization behavior.

For the production deployment sequence, source-of-truth rules, rollback, and
post-deploy verification, see [the Cloudflare deployment runbook](docs/cloudflare-deployment.md). The
isolated staging site and its automatic deploys are covered in [the staging runbook](docs/staging-deployment.md), and
promoting staging to production in [the release flow](docs/release-flow.md).

No application credentials belong in source. Hosted owner sign-in is provided by Cloudflare Access; `lib/cloudflare-access.ts` derives the identity headers from the verified Access token. Only the owner workspace requires sign-in. Browser-level visual/accessibility and hosted owner-login walkthroughs remain to be verified.

For the Studio component inventory and publishing workflow, see [Editable portfolio components](docs/editable-components.md).
