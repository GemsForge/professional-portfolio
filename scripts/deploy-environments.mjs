/**
 * Deployment environments for the portfolio Worker (issues #162 and #163).
 *
 * `vite.config.ts` reads the selected environment at build time and writes its
 * Worker name, custom domains, R2 bucket and Access identifiers into
 * `dist/server/wrangler.json`. `scripts/verify-deploy-config.mjs` then checks
 * that generated file against the same table before any `wrangler deploy`, so a
 * staging build can never target the production Worker or its bucket.
 *
 * Every value here is a public identifier, not a secret. Credentials (the
 * Cloudflare API token and account ID) live only in GitHub environment secrets.
 */

/** Environment variable that selects the build target. Unset means production. */
export const DEPLOY_ENV_VARIABLE = "PORTFOLIO_DEPLOY_ENV";

/** Cloudflare Access team shared by every environment. */
export const ACCESS_TEAM_DOMAIN = "https://gemsforge.cloudflareaccess.com";

/**
 * @typedef {object} DeployEnvironment
 * @property {"production" | "staging"} name Environment key, also the GitHub environment name.
 * @property {string} workerName Cloudflare Worker script name.
 * @property {string[]} hosts Custom domains the Worker serves.
 * @property {string} origin Public URL the smoke check and GitHub environment link use.
 * @property {string} bucket R2 bucket bound as `BUCKET`.
 * @property {string | null} accessAud Access application AUD tag, or null when it must come from `ACCESS_AUD`.
 * @property {boolean} workersDev Whether the `*.workers.dev` URL stays enabled.
 * @property {boolean} noindex Whether Worker responses ask search engines not to index them.
 * @property {string} branch Git branch whose pushes deploy this environment.
 */

/** @type {Readonly<Record<"production" | "staging", DeployEnvironment>>} */
export const DEPLOY_ENVIRONMENTS = Object.freeze({
  production: Object.freeze({
    name: "production",
    workerName: "gemsforge-portfolio",
    hosts: ["gemsforge.com", "www.gemsforge.com"],
    origin: "https://www.gemsforge.com",
    bucket: "gemsforge-portfolio",
    // Access application "gemsforge.com" (gemsforge.com/admin, www.gemsforge.com/admin).
    accessAud: "9ed3bdf469b8804850890ccc9723d3fabff2ffdf64d6ac7a69d71874011824ee",
    workersDev: true,
    noindex: false,
    branch: "main",
  }),
  staging: Object.freeze({
    name: "staging",
    workerName: "gemsforge-portfolio-staging",
    hosts: ["portfolio-staging.gemsforge.com"],
    origin: "https://portfolio-staging.gemsforge.com",
    bucket: "gemsforge-portfolio-staging",
    // Created during one-time staging setup; supplied by the GitHub `staging`
    // environment variable ACCESS_AUD so this file never guesses it.
    accessAud: null,
    workersDev: false,
    noindex: true,
    branch: "staging",
  }),
});

/**
 * Returns the environment selected by `PORTFOLIO_DEPLOY_ENV` (default production).
 *
 * @param {Record<string, string | undefined>} [env] Process environment to read.
 * @returns {DeployEnvironment & { accessAud: string }} The environment with its Access AUD resolved.
 * @throws {Error} For an unknown name, or staging without a valid `ACCESS_AUD`.
 */
export function resolveDeployEnvironment(env = process.env) {
  const key = (env[DEPLOY_ENV_VARIABLE] || "production").trim();
  const target = DEPLOY_ENVIRONMENTS[key];
  if (!target) {
    throw new Error(`${DEPLOY_ENV_VARIABLE} must be one of ${Object.keys(DEPLOY_ENVIRONMENTS).join(", ")}; got "${key}".`);
  }
  const accessAud = target.accessAud ?? (env.ACCESS_AUD || "").trim();
  if (!/^[0-9a-f]{64}$/.test(accessAud)) {
    throw new Error(`The ${target.name} build needs ACCESS_AUD: the 64-character Audience tag of its Cloudflare Access application.`);
  }
  return { ...target, accessAud };
}

/**
 * Builds the Worker settings `vite.config.ts` passes to the Cloudflare plugin.
 *
 * @param {DeployEnvironment & { accessAud: string }} target Resolved environment.
 * @param {string | undefined} sha Source commit recorded as `DEPLOY_SHA` ("local" when absent).
 * @returns {{ name: string, routes: { pattern: string, custom_domain: true }[], workers_dev: boolean, vars: Record<string, string>, bucket: string }}
 */
export function workerSettings(target, sha) {
  return {
    name: target.workerName,
    routes: target.hosts.map((pattern) => ({ pattern, custom_domain: true })),
    workers_dev: target.workersDev,
    vars: {
      ACCESS_TEAM_DOMAIN,
      ACCESS_AUD: target.accessAud,
      DEPLOY_ENVIRONMENT: target.name,
      DEPLOY_SHA: /^[0-9a-f]{40}$/.test(sha ?? "") ? sha : "local",
    },
    bucket: target.bucket,
  };
}
