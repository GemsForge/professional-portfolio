# Reusable studio site template (#165)

This repository runs the GemsForge portfolio, and it is also the starting point for other studio sites. This guide covers:

- what a new site changes
- who owns each kind of data
- how to set up a new site safely

Architecture background is in `docs/studio-architecture.md` (#161, PR #195). Code and content promotion is covered in [release-flow.md](release-flow.md).

## Three layers, three owners

| Layer | Where it lives | Versioned by | Changed by |
| --- | --- | --- | --- |
| **Template defaults**: layout, components, schemas, owner studio, built-in page content | Code (`app/`, `components/`, `lib/`, `static-source/`) | Git | A PR to this repository (or the site's fork) |
| **Site configuration**: name, owner identities, production Worker, domains, canonical host, bucket, Access app, brand source | `lib/site-config.mjs` (`SITE_CONFIG` selects the active site; `GEMSFORGE_SITE` is this portfolio's example); staging values in GitHub variables (`STAGING_ENV_KEYS` in `scripts/deploy-target.mjs`) | Git | A PR. `validateSiteConfig` and `npm run test:deploy` must pass. |
| **Published content**: homepage fields, media, Wiki files | Each environment's R2 bucket | Studio versions and restore (#158) | The owner, in `/admin` |

Source-built defaults stay public until a site publishes its own content. A missing or invalid record always falls back to the built page.

Secrets never go in the configuration. That includes Cloudflare API tokens, Access service tokens, and passwords. `validateSiteConfig` rejects keys that look like secrets. Secrets belong in the GitHub `staging` and `production` environments, or in `wrangler secret put`.

## Inventory

**Reusable as-is:**

- the owner gate (Access JWT bridge and `isOwner`)
- the studio shell and tool registry
- media and Wiki storage
- the homepage editor (draft, preview, publish, restore)
- the deploy target and its staging-isolation checks
- the smoke check
- the release workflows

**Configured per site** (`lib/site-config.mjs`):

- owner emails (read by `OWNER_EMAILS` in `lib/media-server.ts`; local mock sign-in defaults to the first owner)
- production Worker, hosts, bucket, and Access team and audience (read by `PRODUCTION_TARGET` in `scripts/deploy-target.mjs`)
- canonical production host (must be one of the production hosts; used for canonical links, social previews, sitemap, and robots.txt)
- suggested staging host
- brand guide reference

**Still GemsForge-specific.** Each of these needs a later slice before a new site needs no code edits at all:

| Item | Where | Next step |
| --- | --- | --- |
| Public page copy and structure (home, about, contact, projects, case studies) | `static-source/`, `content/` | Move to editable surfaces (About, Contact, Site settings) with built defaults per site |
| Visual theme (signature greens, type) | `static-source/assets/redesign.css`, brand kit (#159) | Move tokens into site configuration once `GemsForge/ui` publishes a token contract |
| Project list and media folders | `lib/project-registry.ts` | Move into site configuration |
| Career identity (résumé, LinkedIn, GitHub) | Homepage defaults in `lib/homepage-content.ts` | Already editable per environment through #158; the built defaults remain GemsForge's |
| Production deploy workflow: environment URL and smoke-check host (`https://www.gemsforge.com`) | `.github/workflows/deploy-production.yml` | Read the production URL from the active site configuration in the deploy workflow; until then, edit these two values for a new site |
| `.openai/hosting.json` `project_id` | Retired Sites project | Not used for Cloudflare deployments; ignore it |

## Setting up a new site

1. **Fork or copy** the repository. Replace the GemsForge built defaults in `static-source/` and `content/` with neutral or client copy.
2. **Write the configuration.** Start from [templates/sample-site.config.json](templates/sample-site.config.json), a fictional site. Add the new site's object in `lib/site-config.mjs`, then point `SITE_CONFIG` at it. Keep `GEMSFORGE_SITE` as the portfolio's reference. Choose a `production.canonicalHost` from the site's production hosts. The page build validates the active configuration before writing generated pages. Run `npm run test:deploy` and `npm run test:metadata`.
3. **Create the Cloudflare resources**, in the site's own account, following [cloudflare-deployment.md](cloudflare-deployment.md):
   - the production R2 bucket
   - the custom domains
   - an Access application whose policy admits only `ownerEmails`
   - the separate staging Worker, bucket, and Access app from [staging-deployment.md](staging-deployment.md)

   `resolveDeployTarget` refuses a staging setup that reuses any production value.
4. **Add the GitHub environments** (`staging`, `production`) with their own tokens, and the deploy variables. Keep the production switches off until the first staging review.
5. **Seed content.** Nothing is copied automatically. Upload media and publish content in the staging studio, review it, then publish it in production. Once #164 merges, use its reviewed import.
6. **Verify:**
   - `npm run test:deploy`, `npm run test:admin`, `npm run lint`, and `npm run build`
   - after deploying: `node scripts/smoke-check.mjs https://<host> --target staging`
   - signed out, `/admin` and every owner API are refused
   - pages work at desktop and phone widths

**Rollback** follows [release-flow.md](release-flow.md#rollback). Code is rolled back with a Worker rollback and revert, content with a studio restore, and data with a pre-release export.

## Client work

- Final assets delivered to a client carry only the client's identity. GemsForge review framing never appears on a client's live site. That framing covers review copy, watermarks, the studio name, and the correspondence rules in the Drive `BRAND.md`.
- A client site's configuration, content, and media live in the client's own accounts. Client data is never copied into this portfolio's environments.
- The sample configuration is fictional (`*.example` domains, placeholder Access tags). This repository is public: never commit a real client's identifiers here.
