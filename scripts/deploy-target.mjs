/**
 * Chooses the Cloudflare resources a build deploys to (#162).
 *
 * Production stays the default so a plain `npm run build` and `wrangler deploy`
 * behave exactly as before. Setting `DEPLOY_TARGET=staging` switches the Worker
 * name, custom domain, R2 bucket, and Cloudflare Access application to the
 * values supplied through the environment (the GitHub `staging` environment in
 * CI). Staging must never reuse a production resource, so the resolver refuses
 * any staging value that matches production instead of deploying over it.
 *
 * Every function is pure so tests can exercise it without running a build.
 */

import { SITE_CONFIG } from "../lib/site-config.mjs";

/** Resources of the live site, from the active `SITE_CONFIG` in `lib/site-config.mjs`. Changing them moves production. */
export const PRODUCTION_TARGET = productionTargetFor(SITE_CONFIG);

/**
 * The production deploy target for a site configuration (#165): the
 * identifiers come from `lib/site-config.mjs`, so a new site changes its
 * config, not this script.
 *
 * @param {import("../lib/site-config.mjs").SiteConfig} site
 */
export function productionTargetFor(site) {
  return Object.freeze({
    target: "production",
    workerName: site.production.workerName,
    hosts: Object.freeze([...site.production.hosts]),
    bucketName: site.production.bucketName,
    accessTeamDomain: site.production.accessTeamDomain,
    accessAud: site.production.accessAud,
  });
}

/** Environment variables a staging build must provide, mapped to target fields. */
export const STAGING_ENV_KEYS = Object.freeze({
  workerName: "CF_STAGING_WORKER_NAME",
  host: "STAGING_ALLOWED_HOST",
  bucketName: "CF_STAGING_R2_BUCKET_NAME",
  accessAud: "CF_STAGING_ACCESS_AUD",
});

const HOST_PATTERN = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/;

/**
 * Resolves the deployment target from environment variables.
 *
 * @param {Record<string, string | undefined>} env - Usually `process.env`.
 * @param {import("../lib/site-config.mjs").SiteConfig} [site] - Site whose production values staging must not reuse; defaults to the active `SITE_CONFIG`.
 *   `DEPLOY_TARGET` selects `production` (default) or `staging`. A staging
 *   build also needs every key in {@link STAGING_ENV_KEYS}; the Access team
 *   domain may be overridden with `CF_STAGING_ACCESS_TEAM_DOMAIN`.
 *   `DEPLOY_SHA` (or `GITHUB_SHA`) is recorded so the Worker can report the
 *   commit it serves.
 * @returns {{ target: "production" | "staging", workerName: string,
 *   hosts: readonly string[], bucketName: string, accessTeamDomain: string,
 *   accessAud: string, deploySha: string }} The resources to deploy to.
 * @throws {Error} When the target is unknown, a staging value is missing or
 *   malformed, or a staging value matches a production resource.
 */
export function resolveDeployTarget(env = {}, site = SITE_CONFIG) {
  const production = site === SITE_CONFIG ? PRODUCTION_TARGET : productionTargetFor(site);
  const target = (env.DEPLOY_TARGET || "production").trim().toLowerCase();
  const deploySha = (env.DEPLOY_SHA || env.GITHUB_SHA || "").trim();
  if (target === "production") return { ...production, deploySha };
  if (target !== "staging") {
    throw new Error(`Unknown DEPLOY_TARGET '${target}'. Use 'production' or 'staging'.`);
  }

  const missing = Object.values(STAGING_ENV_KEYS).filter((key) => !env[key]?.trim());
  if (missing.length) {
    throw new Error(`Staging build is missing: ${missing.join(", ")}.`);
  }
  const value = (field) => env[STAGING_ENV_KEYS[field]].trim();
  const host = value("host").toLowerCase();
  if (!HOST_PATTERN.test(host)) {
    throw new Error(`${STAGING_ENV_KEYS.host} must be a bare hostname such as portfolio-staging.gemsforge.com.`);
  }
  const staging = {
    target: "staging",
    workerName: value("workerName"),
    hosts: Object.freeze([host]),
    bucketName: value("bucketName"),
    accessTeamDomain: (env.CF_STAGING_ACCESS_TEAM_DOMAIN || production.accessTeamDomain).trim(),
    accessAud: value("accessAud"),
    deploySha,
  };

  // Refuse to point staging at anything the live site uses.
  const collisions = [];
  if (staging.workerName === production.workerName) collisions.push("Worker name");
  if (production.hosts.includes(host)) collisions.push("hostname");
  if (staging.bucketName === production.bucketName) collisions.push("R2 bucket");
  if (staging.accessAud === production.accessAud) collisions.push("Access application");
  if (collisions.length) {
    throw new Error(`Staging must not reuse the production ${collisions.join(", ")}.`);
  }
  return staging;
}

/**
 * Builds the Worker settings the Cloudflare Vite plugin writes into
 * `dist/server/wrangler.json` for a resolved target.
 *
 * @param {ReturnType<typeof resolveDeployTarget>} target - From {@link resolveDeployTarget}.
 * @param {string | null} r2Binding - R2 binding name from `.openai/hosting.json`, or null.
 * @returns {{ name: string, vars: Record<string, string>,
 *   routes: { pattern: string, custom_domain: true }[],
 *   r2_buckets: { binding: string, bucket_name: string }[] }} Worker config fields.
 */
export function workerConfigFor(target, r2Binding) {
  return {
    name: target.workerName,
    // Non-secret identifiers only; real secrets go through `wrangler secret put`.
    vars: {
      ACCESS_TEAM_DOMAIN: target.accessTeamDomain,
      ACCESS_AUD: target.accessAud,
      DEPLOY_TARGET: target.target,
      ...(target.deploySha ? { DEPLOY_SHA: target.deploySha } : {}),
    },
    routes: target.hosts.map((pattern) => ({ pattern, custom_domain: true })),
    r2_buckets: r2Binding ? [{ binding: r2Binding, bucket_name: target.bucketName }] : [],
  };
}

const D1_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Owner inbox bindings (#167) for the environment being built. Both values are
 * non-secret identifiers set as GitHub environment variables, so staging and
 * production each point at their own database and Turnstile widget:
 * - `INQUIRIES_DB_ID`: the D1 database ID from `wrangler d1 create`. The binding
 *   names it `gemsforge-inquiries-<target>` (from `DEPLOY_TARGET`), matching the
 *   database the setup guide creates.
 * - `TURNSTILE_SITE_KEY`: the widget's public site key.
 * Missing values add nothing, which keeps the inbox switched off. A malformed
 * database ID throws so a deploy never binds the wrong thing. The Turnstile
 * secret and hash salt are Worker secrets and never pass through here.
 *
 * @param {Record<string, string | undefined>} env - Build environment, usually `process.env`.
 * @returns {{ d1_databases: { binding: string, database_name: string, database_id: string }[], vars: Record<string, string> }}
 */
export function inquiryConfigFor(env = {}) {
  const target = (env.DEPLOY_TARGET || "production").trim().toLowerCase() === "staging" ? "staging" : "production";
  const id = (env.INQUIRIES_DB_ID ?? "").trim().toLowerCase();
  const siteKey = (env.TURNSTILE_SITE_KEY ?? "").trim();
  if (id && !D1_ID.test(id)) throw new Error("INQUIRIES_DB_ID must be the D1 database UUID from `wrangler d1 create`.");
  if (siteKey && !/^[0-9A-Za-z_-]{10,100}$/.test(siteKey)) throw new Error("TURNSTILE_SITE_KEY does not look like a Turnstile site key.");
  return {
    // The name matches the database created for this target (docs/owner-inbox.md), so
    // wrangler commands that read the generated config find the same database as its ID.
    d1_databases: id ? [{ binding: "INQUIRIES_DB", database_name: `gemsforge-inquiries-${target}`, database_id: id }] : [],
    vars: siteKey ? { TURNSTILE_SITE_KEY: siteKey } : {},
  };
}

/**
 * Local-only inbox database for `npm run dev` (#251). Miniflare keeps it in
 * `.wrangler/state` on this machine; it never reaches Cloudflare. The ID is a
 * fixed placeholder so the dev server and `scripts/seed-local-messenger.mjs`
 * open the same local file.
 */
export const LOCAL_INQUIRIES_DB = Object.freeze({
  binding: "INQUIRIES_DB",
  database_name: "gemsforge-inquiries-local",
  database_id: "00000000-0000-4000-8000-000000000251",
});

/**
 * Inbox database binding for the dev server: the configured one when
 * `INQUIRIES_DB_ID` is set, otherwise `LOCAL_INQUIRIES_DB`, so the Messenger
 * works locally without real data. Builds and deploys never call this.
 *
 * @param {Record<string, string | undefined>} env - Dev environment, usually `process.env`.
 * @returns {{ binding: string, database_name: string, database_id: string }[]}
 */
export function devInquiryDatabases(env = {}) {
  const configured = inquiryConfigFor(env).d1_databases;
  return configured.length ? configured : [{ ...LOCAL_INQUIRIES_DB }];
}

/**
 * Daily owner-inbox retention run (#167). Production has its own cron for it;
 * staging runs it from one Messenger tick a day (#327, `retentionTickDue`).
 */
export const INBOX_CRON = "17 3 * * *";
/** Owner dashboard source refresh (#211): one group per tick, each group every 15 minutes. */
export const DASHBOARD_REFRESH_CRON = "*/5 * * * *";
/** Messenger Gmail sync (#251) on every target; a no-op until that environment has the Messenger grant. */
export const MESSENGER_CRON = "*/10 * * * *";

/**
 * Cron triggers for a target. The Messenger Gmail sync runs everywhere, each
 * environment with its own grant. The dashboard refresh cron runs on production
 * only; staging refreshes on demand (`POST /api/owner-dashboard/refresh`) with
 * its own tokens, so it never spends production's API quota. Staging has only
 * the Messenger cron (#327): the account shares the Workers Free limit of five
 * crons with the tax client's staging Worker, and staging runs the daily
 * retention from its Messenger tick instead.
 *
 * @param {"production" | "staging"} target - Resolved deploy target.
 * @returns {string[]} Cron expressions for `triggers.crons`.
 */
export function cronsFor(target) {
  return target === "production" ? [INBOX_CRON, DASHBOARD_REFRESH_CRON, MESSENGER_CRON] : [MESSENGER_CRON];
}

/**
 * Worker refresh switch (#211), from the `DASHBOARD_WORKER_REFRESH` GitHub
 * environment variable. Only `on` switches it on, and only for production;
 * anything else, or staging, leaves it off so Apps Script keeps every section.
 *
 * @param {"production" | "staging"} target - Resolved deploy target.
 * @param {Record<string, string | undefined>} env - Build environment, usually `process.env`.
 * @returns {Record<string, string>} Worker vars to merge.
 */
export function dashboardRefreshVarsFor(target, env = {}) {
  const value = (env.DASHBOARD_WORKER_REFRESH ?? "").trim().toLowerCase();
  if (value && value !== "on" && value !== "off") throw new Error("DASHBOARD_WORKER_REFRESH must be on or off.");
  return target === "production" && value === "on" ? { DASHBOARD_WORKER_REFRESH: "on" } : {};
}
