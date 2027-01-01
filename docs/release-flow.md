# Release flow: feature → staging → production

The portfolio follows the tax client site's lifecycle
(`GemsForge-LLC/tax-client-platform`, `docs/deployment/release-flow.md`),
with `main` as the production branch (#179, #162, #163). Everyday work merges
into `staging` and never touches the live site. Production changes only when a
**release PR into `main`** merges.

```mermaid
flowchart LR
  F["feat/N-… · fix/N-… branch"] -- "PR + checks" --> S["staging"]
  S -- "Deploy staging Worker (automatic)" --> SS["portfolio-staging.gemsforge.com"]
  S -- "release PR from chore/PORT-N-release-…" --> M["main"]
  M -- "Deploy production Worker (automatic)" --> P["gemsforge.com"]
```

| Branch | Meaning | What deploys it |
| --- | --- | --- |
| `feat/N-…`, `fix/N-…`, `ci/N-…` | Work in progress | Optional: **Deploy staging Worker → Run workflow** on the branch |
| `staging` (default branch) | Approved for staging; the next release | Automatic on every push or merge |
| `main` | Live | Automatic when a release PR merges; **Run workflow** on `main` redeploys |

## Day to day

1. Create an issue, then branch `type/N-short-description` from `staging`.
   `staging` is the default branch, as on the tax site (#234), so new
   branches and PRs start from it unless you choose otherwise.
2. Open the PR into `staging`. CI and the policy checks run.
3. After review and QA, merge. The staging site updates on its own. Check it
   (see [staging-deployment.md](staging-deployment.md)).

## Release to production

### From the Owner Dashboard (#399)

- **Where:** Studio › Dashboard › **Release gap** panel › **Release to production…**.
- **What it shows:** each mapped repository with commits on `staging` that production lacks, read live, with `staging`'s check state. Failing or running checks can't be ticked.
- **What it does:** after **Release N repositories**, the Worker dispatches GemsForge/platform's `release-to-production.yml` with `owner/repo@<staging sha>`. That workflow opens the release issue, the `chore/PORT-<issue>-release-<date>` branch and the PR (with the `Staging SHA:` line this repository's release check needs), waits for checks and merges with a merge commit. Merging into `main` deploys production as below.
- **Secrets:** Worker secret `GITHUB_RELEASE_TOKEN` (fine-grained, GemsForge/platform only, Actions read and write) and platform repository secret `RELEASE_TOKEN`. Without the first, the dialog names it and starts nothing.
- **Example:** the dialog shows *professional-portfolio: 3 commits, checks passed*; confirming releases exactly that `staging` commit, and the dialog then shows **Released** with a link to the run.

### By hand

1. Open a release issue, for example
   `chore(ci): PORT-N release staging to production`.
2. Pick the staging commit to ship. It must be the commit whose staging run
   passed. Cut the release branch from exactly that commit and push it:

   ```bash
   git fetch origin
   git switch -c chore/PORT-N-release-2026-12-08 origin/staging
   git push -u origin HEAD
   ```

3. Open the PR into `main`. Its body needs `Closes #N` and a line naming the
   commit:

   ```text
   Closes #N

   Staging SHA: <full 40-character commit>
   Staging run: <link to the passing Deploy staging Worker run>
   ```

   The **Release check** workflow fails the PR when that line is missing, the
   PR head is not that commit, or the commit is not on `staging`. Do not add
   commits to a release branch. Fix forward on `staging` and cut a new one.
4. If the release adds a file under `migrations/`, run **Actions → Back up
   inbox database** with **Branch: `main`** and **Environment: production**
   first, and keep the run link (#234, #244). It must run from `main`: the
   `production` environment only allows `main`, so a run from `staging` is
   refused. The first release after #234 is the exception, because the
   workflow is not on `main` until it merges; for that release, rely on D1
   Time Travel.
5. Check the staging site one last time, then merge the release PR. **This
   deploys production.** The run lints and tests, builds, confirms the build
   names only the production Worker, domains, bucket and Access app, applies
   pending inbox database migrations (skipped while the inbox is off), deploys,
   smoke-checks `https://www.gemsforge.com` against the merged commit, and
   records the commit and Worker version in the run summary.
6. Bring `staging` level with `main` if a merge commit was added: open a PR
   from a `chore/PORT-N-sync-staging` branch cut from `main` into `staging`.

## Safety switches

- `CF_PRODUCTION_DEPLOY_ENABLED` and `CF_PRODUCTION_ASSETS_READY` are
  repository variables. Both must be `true` for the production run to do
  anything; set either to `false` to stop production deploys entirely.
  While they are off, deploy by hand as described in
  [cloudflare-deployment.md](cloudflare-deployment.md).
- `CF_STAGING_DEPLOY_ENABLED` does the same for staging.
- `ALLOWED_BASE_BRANCHES` is `main,staging`, so PRs may target either.
  Everyday work targets `staging`; only release PRs target `main`.
- The GitHub `production` environment holds the production
  `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. It allows deployments
  from `main` only. Staging uses its own `staging` environment and token.
- Requiring passing checks and a review before a release PR can merge is a
  branch-protection setting on `main`. It is not yet configured and needs a
  separately approved change.

### Current setup (2026-12-07, owner-approved)

- GitHub `production` environment: deployments from `main` only; secrets
  `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` set. The token,
  `gemsforge-portfolio-production`, was created by the owner with the same
  permissions as the staging token (see
  [staging-deployment.md](staging-deployment.md), step 2). A separate token
  per environment lets either be revoked alone.
- `CF_PRODUCTION_ASSETS_READY` and `CF_PRODUCTION_DEPLOY_ENABLED` are `true`.
  The first production run happens when this workflow first reaches `main`
  through a release PR, so merging that PR deploys the live site.

### Checks on demand

- **Actions → Smoke check → Run workflow** re-runs the post-deploy smoke check
  against staging or production, optionally against a commit, without
  deploying (#234). Use it after a Cloudflare change or a rollback.

## Rollback

- **Code**: Cloudflare → Workers → `gemsforge-portfolio` → Deployments →
  roll back, or `npx wrangler rollback`. Then revert the release merge on
  `main` (with the production gates off, or the revert redeploys the same
  code you rolled back to) so `main` matches what is live.
- **Data**: a rollback changes code only. R2 objects such as uploaded images
  and Wiki files are not touched. The deploys apply inbox D1 migrations
  (`migrations/`) before deploying (#234), and a rollback does not undo them:
  write every migration so the previous release still runs (additive, and
  `IF NOT EXISTS` so a re-run is harmless), and run **Back up inbox
  database** before a release that migrates.
- **Failed run**: a failure at or before **Deploy** leaves the live site
  untouched; the run summary then shows the version as `not deployed`. The
  Deploy step fails whenever Wrangler fails or reports no Worker version
  (#199), so a Wrangler error such as `Authentication failed [code: 9106]`
  (usually a wrong or truncated `CLOUDFLARE_API_TOKEN`) stops the run there.
  Fix the cause, then **Re-run failed jobs**. A failure in the smoke check
  means the new version is live; check it, then roll back as above if it is
  wrong.

## Content is not code

Merging code moves code. Owner-edited content (images, Wiki files, homepage
content under `site-content/homepage/` (#158), and later studio and brand data)
lives in each environment's own storage and is not promoted by a release. A
homepage version published on staging changes only the staging site; after the
release that ships the editor, publish the content again in the production
studio. Staging content is never copied to production
automatically.

### Promoting reviewed content (#164)

Use **Studio → Content promotion** (`/admin/content-promotion`):

1. **Export.** On staging, publish and review the homepage, then select
   **Download the published homepage**. The JSON package holds text, links, and
   media references only. It contains no secrets, account ids, Access settings,
   or files.
2. **Compare.** On production, choose the package. The server checks:
   - the format version
   - that the package came from the other environment
   - the homepage field rules (no markup, safe links only)
   - that no link points at a staging host
   - that every library photo exists and is published in production
   - that the package was exported by a portfolio owner (`exportedBy` must be
     one of the owner emails `isOwner` accepts, `OWNER_EMAILS` in
     `lib/media-server.ts`); the reviewer is always an owner, because only
     owners can open the tool

   It then shows a field-by-field diff against the live homepage. Nothing is
   written.
3. **Import as draft.** The package becomes the production homepage draft. An
   import record lists the source environment, version, and commit, plus the
   reviewer, the time, and the live version it replaces. Visitors still see the
   old homepage. If the draft changed after the comparison (including a first
   draft saved in another tab while importing), the import is refused (409)
   and writes nothing. The record is written before the draft, and removed
   again if the draft cannot be written, so every listed import reached the
   draft.
4. **Preview and publish** in Site content, as with any draft.
5. **Roll back** by restoring the version named in the import record
   (`replacesVersionId`) in Site content. This is a content restore; the
   Worker is not rolled back.

The import history shows **Published here as** once a version with exactly
the imported content is published (after the import, among up to 100 versions
published since the oldest listed import). If you edit the imported draft
before publishing, it shows **Not published unchanged yet**, because the live
page is no longer the reviewed package.

#### Rolling back a first publish

If the destination had never published a homepage, the import record has
`replacesVersionId: null` and there is no version to restore: rolling back
means returning to the built page (the `content/pages/home.ts` defaults).

To go back to the built page after publishing the import, delete
`site-content/homepage/published.json` from that environment's R2 bucket
(Cloudflare dashboard → R2 → the bucket bound as `BUCKET`, or
`npx wrangler r2 object delete <bucket>/site-content/homepage/published.json --remote`).
The worker serves the built page whenever that object is missing, within
`PUBLISHED_CACHE_MS` (30 seconds). Version history and the draft are kept, so
the imported version can still be restored later. This removes only the live
pointer; confirm the bucket and environment before running it.

Without storage access, re-enter the built-in values in Site content and
publish them; the result renders the same page as the built one. Publishing
the built-in content *before* an import is not possible: while nothing is
published, the editor treats it as already live and does not publish it.

Media files are not copied between environments. If a package uses a
staging-only photo, compare rejects it, because library ids differ per
environment. To promote that change anyway, publish it on staging with a
built-in photo, then export, import, and choose or upload the production photo
in Site content before publishing.

### Code, content, and data recovery are separate

| Problem | Recovery |
| --- | --- |
| Bad code release | Worker rollback and revert (see [Rollback](#rollback)) |
| Bad published content | Restore an earlier version in Site content; for an import, restore its `replacesVersionId` |
| Bad inbox migration (D1) | Restore the **Back up inbox database** artifact (`backup.sql`) or use D1 Time Travel; migrations are forward-safe so the previous Worker still runs |
