/**
 * Site configuration for the reusable studio site template (#165).
 *
 * Everything that makes this deployment *GemsForge's* site — name, owner
 * identities, production Worker, domains, bucket, and Access application —
 * lives in one validated object. Core code (`scripts/deploy-target.mjs`,
 * `lib/media-server.ts`) reads it instead of hard-coding values, so a new
 * site changes this file (or supplies its own config) without editing layout
 * or server code.
 *
 * Ownership (see docs/site-template.md):
 * - **Template defaults** are code: layout, schemas, built-in page content.
 * - **Site configuration** is this file, versioned in Git and changed by PR.
 * - **Published content** lives in each environment's R2 bucket and is
 *   versioned by the studio (#158), never by this file.
 *
 * Rules enforced by {@link validateSiteConfig}:
 * - Only non-secret identifiers. Tokens, API keys, and passwords go through
 *   GitHub environment secrets or `wrangler secret put`, never here.
 * - Staging is configured per environment (`STAGING_ENV_KEYS` in
 *   `scripts/deploy-target.mjs`) and must never reuse a production value.
 */

/** Bare hostname, for example `www.example.com`. */
export const HOST_PATTERN = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/;
const EMAIL_PATTERN = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/;
const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,62}$/;
/** Key names that suggest a secret was pasted into configuration. */
const SECRET_KEY = /token|secret|password|api[_-]?key|private[_-]?key|credential/i;

/**
 * @typedef {object} ProductionConfig
 * @property {string} workerName Cloudflare Worker name.
 * @property {readonly string[]} hosts Custom domains the Worker serves.
 * @property {string} bucketName R2 bucket bound as `BUCKET`.
 * @property {string} accessTeamDomain Cloudflare Access team URL (https).
 * @property {string} accessAud Access application audience tag (public identifier, not a secret).
 *
 * @typedef {object} SiteConfig
 * @property {string} id Slug used for resource names, for example `gemsforge-portfolio`.
 * @property {string} name Human name of the site.
 * @property {readonly string[]} ownerEmails Identities allowed into `/admin`; keep in step with the Access policy.
 * @property {ProductionConfig} production Production deployment identifiers.
 * @property {{ hostSuggestion: string }} staging Suggested staging host; real values come from `STAGING_ENV_KEYS`.
 * @property {{ title: string, driveFileId?: string }} brandSource Where the site's authoritative brand guide lives.
 */

/** @type {Readonly<SiteConfig>} The GemsForge portfolio deployment. */
export const GEMSFORGE_SITE = Object.freeze({
  id: "gemsforge-portfolio",
  name: "Diamond Brown · GemsForge portfolio",
  ownerEmails: Object.freeze(["diamondbrown79@gmail.com", "forgekeeper@gemsforge.com"]),
  production: Object.freeze({
    workerName: "gemsforge-portfolio",
    hosts: Object.freeze(["gemsforge.com", "www.gemsforge.com"]),
    bucketName: "gemsforge-portfolio",
    accessTeamDomain: "https://gemsforge.cloudflareaccess.com",
    accessAud: "9ed3bdf469b8804850890ccc9723d3fabff2ffdf64d6ac7a69d71874011824ee",
  }),
  staging: Object.freeze({ hostSuggestion: "portfolio-staging.gemsforge.com" }),
  brandSource: Object.freeze({ title: "GemsForge Templates/BRAND.md", driveFileId: "1xMygZi05o3lFTd0L5h7DCbK-k7YF7-Ht" }),
});

/**
 * Checks a site configuration (for example a new site's config before its
 * first deploy). Never throws.
 *
 * @param {unknown} config Parsed configuration object.
 * @returns {string[]} Problems found; empty when the configuration is usable.
 */
export function validateSiteConfig(config) {
  const errors = [];
  const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
  if (!isObject(config)) return ["Configuration must be an object."];

  /** Walks every key so a pasted secret is caught wherever it sits. */
  const findSecrets = (value, path) => {
    if (!isObject(value)) return;
    for (const [key, inner] of Object.entries(value)) {
      if (SECRET_KEY.test(key)) errors.push(`${path}${key}: secrets do not belong in site configuration; use environment secrets.`);
      findSecrets(inner, `${path}${key}.`);
    }
  };
  findSecrets(config, "");

  if (typeof config.id !== "string" || !SLUG_PATTERN.test(config.id)) errors.push("id: use a lowercase slug such as my-studio-site.");
  if (typeof config.name !== "string" || !config.name.trim()) errors.push("name: required.");

  const emails = Array.isArray(config.ownerEmails) ? config.ownerEmails : [];
  if (!emails.length) errors.push("ownerEmails: list at least one owner identity.");
  emails.forEach((email, index) => {
    if (typeof email !== "string" || email !== email.trim().toLowerCase() || !EMAIL_PATTERN.test(email)) {
      errors.push(`ownerEmails.${index}: use a lowercase email address.`);
    }
  });

  const production = isObject(config.production) ? config.production : {};
  if (typeof production.workerName !== "string" || !SLUG_PATTERN.test(production.workerName)) errors.push("production.workerName: use a lowercase Worker name.");
  const hosts = Array.isArray(production.hosts) ? production.hosts : [];
  if (!hosts.length) errors.push("production.hosts: list at least one domain.");
  hosts.forEach((host, index) => {
    if (typeof host !== "string" || !HOST_PATTERN.test(host)) errors.push(`production.hosts.${index}: use a bare hostname.`);
  });
  if (typeof production.bucketName !== "string" || !SLUG_PATTERN.test(production.bucketName)) errors.push("production.bucketName: use a lowercase R2 bucket name.");
  if (typeof production.accessTeamDomain !== "string" || !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(production.accessTeamDomain)) {
    errors.push("production.accessTeamDomain: use https://<team>.cloudflareaccess.com.");
  }
  if (typeof production.accessAud !== "string" || !/^[a-f0-9]{64}$/.test(production.accessAud)) errors.push("production.accessAud: use the 64-character Access audience tag.");

  const stagingHost = isObject(config.staging) ? config.staging.hostSuggestion : undefined;
  if (typeof stagingHost !== "string" || !HOST_PATTERN.test(stagingHost)) errors.push("staging.hostSuggestion: use a bare hostname.");
  else if (hosts.includes(stagingHost)) errors.push("staging.hostSuggestion: must differ from every production host.");

  const brand = isObject(config.brandSource) ? config.brandSource : {};
  if (typeof brand.title !== "string" || !brand.title.trim()) errors.push("brandSource.title: name the authoritative brand guide.");
  return errors;
}
