# Deploying this repository to Cloudflare

This runbook covers deployment of the Professional Portfolio to the owner's
Cloudflare account. Production runs as the `gemsforge-portfolio` Worker at
`https://www.gemsforge.com` and `https://gemsforge.com`. Staging (#162) runs as
the separate `gemsforge-portfolio-staging` Worker at
`https://portfolio-staging.gemsforge.com`.

## Environments

`scripts/deploy-environments.mjs` is the single table of deploy targets. The
build reads `PORTFOLIO_DEPLOY_ENV` (unset means `production`) and writes that
environment's Worker name, custom domains, R2 bucket and Access identifiers
into `dist/server/wrangler.json`.

| | Production | Staging |
| --- | --- | --- |
| Git branch | `main` | `staging` |
| Worker | `gemsforge-portfolio` | `gemsforge-portfolio-staging` |
| Domains | `gemsforge.com`, `www.gemsforge.com` | `portfolio-staging.gemsforge.com` |
| R2 bucket (`BUCKET`) | `gemsforge-portfolio` | `gemsforge-portfolio-staging` |
| Access application | `gemsforge.com` (AUD in the table) | `portfolio-staging` (AUD from the `staging` environment variable `ACCESS_AUD`) |
| `workers.dev` URL | on | off |
| Search indexing | allowed | `X-Robots-Tag: noindex, nofollow` |
| Deploys | automatic on an approved release merge to `main` (#163) | automatic on push to `staging` (#162) |

Every Worker response carries `X-Deploy-Environment` and `X-Deploy-Sha`
(`lib/deploy-headers.ts`), so anyone can confirm which commit an environment
serves: `curl -sI https://portfolio-staging.gemsforge.com/ | grep -i x-deploy`.

## How it is wired

- `vite.config.ts` holds the Worker configuration that the Cloudflare Vite
  plugin writes into `dist/server/wrangler.json` at build time: the Worker
  name, the `gemsforge.com` / `www.gemsforge.com` custom domains, the
  `BUCKET` R2 binding (bucket `gemsforge-portfolio`), `nodejs_compat`, and the
  non-secret Cloudflare Access identifiers `ACCESS_TEAM_DOMAIN` and
  `ACCESS_AUD`.
- `npm run build` also writes `.wrangler/deploy/config.json`, which points
  `wrangler deploy` at the generated `dist/server/wrangler.json`. Do not keep a
  hand-written `wrangler.json`/`wrangler.toml` at the repository root; change
  `vite.config.ts` instead.
- `build/sites-worker.ts` is the Worker entry point. In production every
  request passes through the Cloudflare Access bridge in
  `lib/cloudflare-access.ts`, which strips spoofed
  `oai-authenticated-user-*` headers and re-derives them from a verified
  Access JWT so the owner-only checks keep working.
- `.openai/hosting.json` still supplies the binding names (`r2: "BUCKET"`,
  `d1: null`) read by `vite.config.ts`. Keep it; its `project_id` refers to
  the retired Sites project and is not used for Cloudflare deployments.

## Source of truth

- GitHub `main` is the source of truth for portfolio code and content.
- `staging` is the integration branch. Feature PRs target it; every commit
  on it deploys to staging.
- `main` is the production branch. It changes only through a release PR from
  a staging commit that deployed and passed its smoke check
  (`.github/workflows/release-guard.yml`).
- `.github/workflows/deploy.yml` deploys staging from `staging` and
  production from `main`, each behind readiness gates. The manual production
  sequence below remains the fallback when the workflow is disabled.
- Deploy only a clean checkout of a confirmed GitHub `main` commit. Do not
  deploy a feature branch or a working tree with unrelated local edits, and
  record the deployed `main` SHA in the delivery report.

## One-time account setup

Already complete for the current production site; repeat only when rebuilding
the account or moving to a new one.

1. Sign Wrangler in to the owner's Cloudflare account:
   `npx wrangler login`, then confirm with `npx wrangler whoami`.
2. Create the R2 bucket if it does not exist:
   `npx wrangler r2 bucket create gemsforge-portfolio`. Uploaded images and
   Wiki files live only in this bucket; they are not part of the code and must
   be migrated separately (for example from the former Sites bucket).
3. Add `gemsforge.com` as a zone in the same account. Remove any existing DNS
   records for `gemsforge.com` and `www.gemsforge.com` (such as the old Sites
   CNAMEs) so `wrangler deploy` can attach the Worker custom domains.
4. In Cloudflare Zero Trust, create a self-hosted Access application that
   protects the owner paths (admin, media and knowledge management) and allows
   only the owner's identity. Its team domain and Audience (AUD) tag must
   match `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` in `vite.config.ts`.

## Manual production deployment (fallback)

Use this only while `PRODUCTION_DEPLOY_ENABLED` is off or the workflow is
unavailable.


1. Confirm the requested changes are merged into GitHub `main`. Record the
   full commit SHA and review the changed files.
2. Check out that commit in a clean working tree:
   `git fetch origin && git switch main && git pull --ff-only`, then
   `git status` must show no local changes.
3. Install dependencies with `npm run install:ci` (Node.js 22.13+).
4. Build: `npm run build`. This runs `scripts/prepare-pages.mjs`, then builds
   the Worker into `dist/server/` and static assets into `dist/client/`.
   Confirm `dist/server/wrangler.json` lists the expected name, routes and
   `BUCKET` binding.
5. Deploy: `npx wrangler deploy`. Wrangler reads the generated config through
   `.wrangler/deploy/config.json`. A successful run prints the uploaded
   version ID and the `gemsforge.com` / `www.gemsforge.com` routes.
6. Confirm the deployment: `npx wrangler deployments list` shows the new
   version as active.
7. Verify production in a browser:
   - `https://www.gemsforge.com` shows the expected changes.
   - Opening an owner page redirects to Cloudflare Access sign-in, and after
     signing in the owner workspace loads.
   - Existing media still loads from R2.
   If the browser shows the previous version, check the active deployment
   first, then account for browser/CDN caching.

## Staging (#162)

### One-time setup

Each step changes the owner's Cloudflare account or GitHub settings, so it
needs the owner's explicit go-ahead. None of them touches production.

1. Cloudflare R2: create the bucket `gemsforge-portfolio-staging`.
2. Cloudflare Zero Trust: create a self-hosted Access application named
   `portfolio-staging` for `portfolio-staging.gemsforge.com/admin` that allows
   only the owner's identity (the same policy as the `gemsforge.com` app).
   Copy its Audience (AUD) tag.
3. Cloudflare API token: create a token limited to the owner's account with
   *Workers Scripts: Edit*, *Workers R2 Storage: Edit*, *Workers Routes: Edit*
   and, on the `gemsforge.com` zone, *Workers Routes: Edit* and *DNS: Edit*
   (needed to attach the custom domain). Store it only in GitHub.
4. GitHub: create the `staging` branch from `main`.
5. GitHub: create the `staging` environment, limited to the `staging` branch
   (Deployment branches: selected branches). Manual runs must therefore use
   *Use workflow from: staging*. Add the secrets
   `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` and the variable
   `ACCESS_AUD` (step 2).
6. GitHub repository variables: add `staging` to `ALLOWED_BASE_BRANCHES`
   (`main,staging`) so feature PRs may target it, then set
   `STAGING_DEPLOY_ENABLED=true`. Until this variable is `true`, the Deploy
   workflow ends with a notice and deploys nothing.
7. Optional: protect `staging` like `main` (PR required, checks must pass).

The first deploy attaches the `portfolio-staging.gemsforge.com` custom domain
and creates its DNS record.

### Day-to-day flow

1. Open the feature PR against `staging`. CI, commit policy and GemsForge
   policy run as for `main`.
2. After review, merge it. The push to `staging` starts **Deploy**, which:
   installs, lints, runs `npm run test:deploy`, builds with
   `PORTFOLIO_DEPLOY_ENV=staging`, refuses any config that is not exactly the
   staging Worker (`scripts/verify-deploy-config.mjs`), runs
   `wrangler deploy`, records the source SHA and Worker version in the run
   summary, and runs `scripts/smoke-deploy.mjs staging`.
3. Review the change at `https://portfolio-staging.gemsforge.com`, including
   owner sign-in at `/admin`.

A failed step fails the run visibly. Nothing in the workflow can deploy
production.

### Redeploy a reviewed branch

Actions, **Deploy**, *Run workflow* from `staging`, choose `staging`, and
enter the branch, tag or commit. Use
this only for work that has passed PR checks; the next push to `staging`
replaces it.

### Smoke checks

`node scripts/smoke-deploy.mjs staging --sha <commit>` checks, as an
anonymous visitor: the home page serves that commit, `/admin` stops at
Cloudflare Access, the owner media API returns 401/403, the public media and
Wiki lists answer from R2, and a static asset loads. It only reads the site.

### Data seeding

The staging bucket starts empty, so public media and Wiki lists are empty.
Upload test images and Wiki files through the staging studio. Never copy
client or private owner data into staging, and do not bulk-copy the
production bucket.

### Rollback

- Code: `npx wrangler rollback --name gemsforge-portfolio-staging` (list
  versions with `npx wrangler deployments list --name
  gemsforge-portfolio-staging`), or revert the commit on `staging` and let
  the workflow redeploy.
- State: rolling back a Worker does not undo R2 writes or, once D1 is added
  (#161), database migrations. Migrations must be forward-safe and reviewed
  with a backup before they run.

## Production releases (#163)

### One-time setup

Needs the owner's explicit go-ahead; it changes how production is released.

1. GitHub: create the `production` environment. Deployment branches: `main`
   only. Required reviewer: the owner (each production run waits for this
   approval). Add the secrets `CLOUDFLARE_API_TOKEN` and
   `CLOUDFLARE_ACCOUNT_ID` (the same scoped token as staging, or a separate
   one).
2. Branch protection on `main`: add **Release guard** (and the existing CI
   and policy checks) as required status checks.
3. Repository variables, last: `PRODUCTION_ASSETS_READY=true` once the
   production R2 bucket, Access application and domains are confirmed, and
   `PRODUCTION_DEPLOY_ENABLED=true` to switch from manual to automatic
   production deploys. Either one off makes the workflow skip production with
   a notice.

### Release flow

1. Confirm staging: the latest **Deploy** run for `staging` passed and the
   owner reviewed `https://portfolio-staging.gemsforge.com`.
2. Open a release issue, then cut the release branch from that exact
   deployed commit:

   ```sh
   git fetch origin staging main
   sha=$(git rev-parse origin/staging)
   git switch -c chore/<issue>-release-$(date +%Y%m%d) "$sha"
   git push -u origin HEAD
   git log --oneline origin/main.."$sha"   # the changes being released
   ```

3. Open the PR into `main` titled `chore(build): #<issue> release staging to
   production`. In the body, record the staging SHA, the staging Deploy run
   and its smoke result, and the change list.
4. **Release guard** passes only if the PR head is on `staging` and has a
   successful staging deployment. Do not add commits to the release branch.
5. The owner approves and merges. The push to `main` starts **Deploy** for
   production; the owner approves the `production` environment, then it
   builds, verifies the config, deploys, records the SHA and Worker version,
   and smoke checks `https://www.gemsforge.com`.

Fixes, including urgent ones, go through `staging` first so they are verified
before release.

### Redeploy

Actions, **Deploy**, *Run workflow* from `main`, choose `production`. It
always deploys the current `main`.

### Owner-edited content

Git merges move code, not data. Content the owner edits in the studio (and,
after #161, D1 records) is promoted separately through #164's reviewed
export, diff, import-as-draft and publish flow. Never bulk-copy the staging
bucket or database to production.

## Rollback

If a production deploy fails its smoke check, the run fails and names the
live version. Roll back code first, then fix forward through staging.

`npx wrangler rollback` restores the previous Worker version (list versions
with `npx wrangler deployments list`). Rollback affects code only; R2 data is
unchanged.

## Boundaries

- Never put credentials in source, command-line arguments, logs or this
  document. `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` are public identifiers, not
  secrets; any real secret must be set with `npx wrangler secret put`.
- Do not rename the `BUCKET` binding, change the bucket name, or remove
  storage configuration during ordinary deployments.
- Do not change the Access application, DNS, custom domains, or delete
  production data as part of an ordinary deployment.
- Use `npx wrangler tail gemsforge-portfolio` to read live logs when a
  deployment misbehaves.
