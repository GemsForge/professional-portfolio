# Staging deployment

The portfolio has an isolated staging site that updates automatically when
work merges into the `staging` branch (#162). It follows the tax client site's
lifecycle (`GemsForge-LLC/tax-client-platform`, `docs/deployment/staging.md`
and `release-flow.md`), adapted so `main` stays the production branch.
Releases from `staging` to production are covered in
[release-flow.md](release-flow.md).

```mermaid
flowchart LR
  F["ci/N-… or feat/N-… branch"] -- "PR + checks" --> S["staging branch"]
  S -- "Deploy staging Worker (automatic)" --> SS["portfolio-staging.gemsforge.com"]
  S -- "release PR (#163)" --> M["main"]
  M -- "Deploy production Worker (gated)" --> P["gemsforge.com"]
```

## How it is wired

- `scripts/deploy-target.mjs` picks the Worker resources. With no
  `DEPLOY_TARGET`, a build targets production exactly as before. With
  `DEPLOY_TARGET=staging` it reads the staging Worker name, host, R2 bucket
  and Access Audience from the environment, and fails the build if any of
  them matches production.
- `vite.config.ts` writes the resolved values into
  `dist/server/wrangler.json`, along with `DEPLOY_TARGET` and `DEPLOY_SHA`.
- The Worker answers `/__version` with `{ target, sha }` and marks every
  staging response `X-Robots-Tag: noindex, nofollow`.
- `.github/workflows/deploy-staging.yml` runs on every push to `staging` and
  by hand (**Actions → Deploy staging Worker → Run workflow** on a reviewed
  branch). It runs lint and tests, builds for staging, confirms the generated
  config names only staging resources, applies pending inbox D1 migrations
  through `scripts/d1-migrations.mjs` (skipped while `INQUIRIES_DB_ID` is
  unset; #234), deploys, runs
  `scripts/smoke-check.mjs`, and writes the commit and Worker version to the
  run summary.

## One-time setup

Done on 2026-12-07 with owner approval. The first deploy (run
[47754362199](https://github.com/GemsForge/professional-portfolio/actions/runs/47754362199))
passed its smoke checks on the second attempt: a brand-new custom domain can
take a few minutes to get DNS and a certificate, longer than the smoke check's
retries, so rerun the failed job if the very first run reports `fetch failed`.
Repeat
only when rebuilding the account; each step changes a Cloudflare resource, a
GitHub setting or a secret and needs explicit approval.

1. **Cloudflare resources** in the owner's account (the one holding the
   `gemsforge.com` zone):
   - R2 bucket `gemsforge-portfolio-staging` (created).
   - Zero Trust → Access application `gemsforge-portfolio-staging` for
     `portfolio-staging.gemsforge.com/admin`, using the shared reusable
     **Owner only** policy (created). It mirrors the production application,
     which also covers only `/admin`; the Worker's own owner gate protects the
     owner APIs. Its Audience (AUD) tag is in `CF_STAGING_ACCESS_AUD`.
     The policy admits `forgekeeper@gemsforge.com` and members of the
     Cloudflare account; the Worker then accepts only the addresses in
     `ownerEmails` in `lib/site-config.mjs` (#190, #165), so keep the two in step.
   - The Worker and its custom domain are created by the first deploy.
2. **API token** (created by the owner as `gemsforge-portfolio-staging`): in
   Cloudflare → My Profile → API Tokens, start from the **Edit Cloudflare
   Workers** template, limit the account policy to the owner's account, and
   limit the zone policy to `gemsforge.com` with Workers Routes edit, DNS edit
   and Zone read. Add **Account → D1 → Edit**: since #234 the deploy applies
   inbox database migrations, and **Back up inbox database** exports the
   database, so a token without it fails those steps once `INQUIRIES_DB_ID`
   is set. Save it straight into GitHub as the `staging` environment's
   `CLOUDFLARE_API_TOKEN` secret with
   `gh secret set CLOUDFLARE_API_TOKEN -e staging` (it prompts without echoing).
   Do not paste it anywhere else. Production has its own token with the same
   permissions, so either can be revoked alone.
3. **GitHub `staging` environment** (created):
   - Variables: `CF_STAGING_WORKER_NAME=gemsforge-portfolio-staging`,
     `STAGING_ALLOWED_HOST=portfolio-staging.gemsforge.com`,
     `CF_STAGING_R2_BUCKET_NAME=gemsforge-portfolio-staging`,
     `CF_STAGING_ACCESS_AUD`.
   - Secrets: `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` (both set).
   - Deployment branches: `staging`, `feat/*`, `fix/*`, `ci/*`.
4. **Branch**: `staging` exists, and the `ALLOWED_BASE_BRANCHES` repository
   variable is `main,staging`.
5. **Switch**: the repository variable `CF_STAGING_DEPLOY_ENABLED` is `true`.
   Set it to `false` to stop staging deploys.

## Day to day

1. Branch from `staging` as `<type>/PORT-<issue>-<description>`; open the PR into
   `staging`. CI and policy checks run.
2. After review and QA, merge. The staging site deploys on its own; open the
   run summary for the commit and Worker version.
3. Check `https://portfolio-staging.gemsforge.com`: public pages, the owner
   sign-in, a non-owner being denied, media and the knowledge pages, at
   desktop and phone widths.

## Data

Staging has its own R2 bucket and starts empty. Never copy private owner data
or client data into it. Seed only sample or already-public images through the
staging admin. Homepage content (#158) also starts empty, so staging shows the
built-in homepage until a version is published in the staging studio; that
version never reaches production. Promoting owner-edited content between
environments is #164.

## Smoke check by hand

```bash
node scripts/smoke-check.mjs https://portfolio-staging.gemsforge.com --target staging
```

Add `--sha <commit>` to confirm the deployed commit. Without a local
checkout, use **Actions → Smoke check → Run workflow** with `staging`.

## Rollback

- **Code**: Cloudflare → Workers → `gemsforge-portfolio-staging` →
  Deployments → roll back, or `npx wrangler rollback --name
  gemsforge-portfolio-staging`. You can also revert the merge on `staging`,
  which redeploys.
- **Data**: rolling back the Worker does not change R2 objects, and the inbox
  D1 migrations the deploy applied are not undone; write them so older code
  still runs. **Actions → Back up inbox database → staging** exports the
  database first (#234).
- **Turn staging off**: set `CF_STAGING_DEPLOY_ENABLED` to `false`.

## If a run fails

- *Staging build is missing: …*: an environment variable from step 3 is
  unset.
- *Staging must not reuse the production …*: a staging setting points at a
  production resource; fix the variable. Do not work around this guard.
- Smoke check failures name the check: an owner page answering 200 means the
  Access application or owner gate is wrong; a commit mismatch means the new
  version is not serving yet or the deploy failed.
