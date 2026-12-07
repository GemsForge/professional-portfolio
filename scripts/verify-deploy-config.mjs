#!/usr/bin/env node
/**
 * Pre-deploy guard (#162/#163): checks the generated `dist/server/wrangler.json`
 * against `scripts/deploy-environments.mjs` before `wrangler deploy` runs.
 *
 * Usage: `node scripts/verify-deploy-config.mjs <production|staging> [path]`
 * with `DEPLOY_SHA` (or `GITHUB_SHA`) set in CI. Exits 1 and lists every mismatch, so a staging
 * build can never reach the production Worker, domains or bucket (and the
 * reverse), and a build stamped with the wrong commit is never deployed.
 */
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { DEPLOY_ENVIRONMENTS } from "./deploy-environments.mjs";

/**
 * Lists the differences between a generated Wrangler config and an environment.
 *
 * @param {Record<string, any>} config Parsed `dist/server/wrangler.json`.
 * @param {"production" | "staging"} name Expected environment.
 * @param {string | undefined} sha Expected `DEPLOY_SHA`; skipped when absent.
 * @returns {string[]} Human-readable problems; empty when the config matches.
 */
export function deployConfigProblems(config, name, sha) {
  const target = DEPLOY_ENVIRONMENTS[name];
  if (!target) return [`Unknown environment "${name}".`];
  const problems = [];
  if (config.name !== target.workerName) problems.push(`Worker name is "${config.name}", expected "${target.workerName}".`);

  const hosts = (config.routes ?? []).map((route) => (typeof route === "string" ? route : route.pattern)).sort();
  if (JSON.stringify(hosts) !== JSON.stringify([...target.hosts].sort())) {
    problems.push(`Routes are [${hosts.join(", ")}], expected [${[...target.hosts].sort().join(", ")}].`);
  }
  if ((config.routes ?? []).some((route) => typeof route === "string" || route.custom_domain !== true)) {
    problems.push("Every route must be a custom domain.");
  }

  const buckets = (config.r2_buckets ?? []).map((bucket) => `${bucket.binding}=${bucket.bucket_name}`);
  if (JSON.stringify(buckets) !== JSON.stringify([`BUCKET=${target.bucket}`])) {
    problems.push(`R2 bindings are [${buckets.join(", ")}], expected [BUCKET=${target.bucket}].`);
  }
  if (Boolean(config.workers_dev) !== target.workersDev) problems.push(`workers_dev is ${Boolean(config.workers_dev)}, expected ${target.workersDev}.`);

  const vars = config.vars ?? {};
  if (vars.DEPLOY_ENVIRONMENT !== target.name) problems.push(`DEPLOY_ENVIRONMENT is "${vars.DEPLOY_ENVIRONMENT}", expected "${target.name}".`);
  if (target.accessAud && vars.ACCESS_AUD !== target.accessAud) problems.push(`ACCESS_AUD does not match the ${target.name} Access application.`);
  if (!/^[0-9a-f]{64}$/.test(vars.ACCESS_AUD ?? "")) problems.push("ACCESS_AUD is missing or malformed.");
  if (sha && vars.DEPLOY_SHA !== sha) problems.push(`DEPLOY_SHA is "${vars.DEPLOY_SHA}", expected "${sha}".`);

  // Never let one environment's identifiers leak into another's build.
  for (const other of Object.values(DEPLOY_ENVIRONMENTS)) {
    if (other.name === target.name) continue;
    if (config.name === other.workerName) problems.push(`Config targets the ${other.name} Worker.`);
    if (hosts.some((host) => other.hosts.includes(host))) problems.push(`Config routes ${other.name} domains.`);
    if (buckets.includes(`BUCKET=${other.bucket}`)) problems.push(`Config binds the ${other.name} bucket.`);
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [name, path = "dist/server/wrangler.json"] = process.argv.slice(2);
  const config = JSON.parse(await readFile(path, "utf8"));
  const problems = deployConfigProblems(config, name, process.env.DEPLOY_SHA ?? process.env.GITHUB_SHA);
  if (problems.length) {
    console.error(`Refusing to deploy ${path} to ${name}:\n- ${problems.join("\n- ")}`);
    process.exit(1);
  }
  console.log(`${path} matches ${name}: Worker ${config.name}, ${config.routes.map((r) => r.pattern).join(", ")}, bucket ${config.r2_buckets[0].bucket_name}, SHA ${config.vars.DEPLOY_SHA}.`);
}
