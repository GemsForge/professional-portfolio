#!/usr/bin/env node
/**
 * Post-deploy smoke check (#162/#163) for a deployed portfolio environment.
 *
 * Usage: `node scripts/smoke-deploy.mjs <production|staging> [--sha <40-hex>] [--origin <https-url>]`
 *
 * Checks, from an anonymous visitor's point of view:
 * 1. The home page answers 200 and is stamped with the expected environment
 *    and commit (`lib/deploy-headers.ts`). Retried while the new version and
 *    any new custom domain propagate.
 * 2. `/admin` is stopped at the Cloudflare Access edge (redirect to sign-in).
 * 3. The owner media API refuses an anonymous admin listing (401/403).
 * 4. Public media and Wiki listings answer 200 JSON, proving the R2 binding.
 * 5. A static asset is served.
 * Exits 1 with every failed check; writes nothing to the site.
 */
import { fileURLToPath } from "node:url";
import { DEPLOY_ENVIRONMENTS } from "./deploy-environments.mjs";

/** @typedef {{ name: string, ok: boolean, detail: string }} SmokeResult */

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** True when a redirect location points at Cloudflare Access sign-in. */
export function isAccessRedirect(location, origin) {
  if (!location) return false;
  const target = new URL(location, origin);
  return target.hostname.endsWith(".cloudflareaccess.com") || target.pathname.startsWith("/cdn-cgi/access/");
}

/**
 * Runs every smoke check against `origin`.
 *
 * @param {{ origin: string, environment: string, sha?: string, fetchImpl?: typeof fetch, attempts?: number, delayMs?: number }} options
 * @returns {Promise<SmokeResult[]>} One result per check, in order.
 */
export async function runSmokeChecks({ origin, environment, sha, fetchImpl = fetch, attempts = 10, delayMs = 15000 }) {
  const get = (path) => fetchImpl(new URL(path, origin), { redirect: "manual", headers: { "Cache-Control": "no-cache", "User-Agent": "gemsforge-deploy-smoke" } });
  /** @type {SmokeResult[]} */
  const results = [];

  // 1. Home page serves the new version. Retry: custom domains and versions take a moment.
  let detail = "no response";
  let ok = false;
  for (let attempt = 1; attempt <= attempts && !ok; attempt += 1) {
    try {
      const response = await get("/");
      const env = response.headers.get("x-deploy-environment");
      const served = response.headers.get("x-deploy-sha");
      ok = response.status === 200 && env === environment && (!sha || served === sha);
      detail = `HTTP ${response.status}, environment ${env ?? "none"}, SHA ${served ?? "none"}`;
    } catch (error) {
      detail = `request failed: ${error.message}`;
    }
    if (!ok && attempt < attempts) await sleep(delayMs);
  }
  results.push({ name: "Home page serves this deployment", ok, detail });

  const check = async (name, path, test) => {
    try {
      const response = await get(path);
      const outcome = await test(response);
      results.push({ name, ok: outcome === true, detail: outcome === true ? `HTTP ${response.status}` : `HTTP ${response.status}: ${outcome}` });
    } catch (error) {
      results.push({ name, ok: false, detail: `request failed: ${error.message}` });
    }
  };
  const jsonArray = (key) => async (response) => {
    if (response.status !== 200) return "expected 200";
    const body = await response.json().catch(() => null);
    return Array.isArray(body?.[key]) || `expected a JSON "${key}" list`;
  };

  await check("Owner studio is behind Cloudflare Access", "/admin", (response) =>
    ([301, 302, 303, 307, 308].includes(response.status) && isAccessRedirect(response.headers.get("location"), origin)) || "expected a redirect to Access sign-in");
  await check("Owner media API refuses anonymous visitors", "/api/media?admin=1", (response) =>
    [401, 403].includes(response.status) || "expected 401 or 403");
  await check("Public media list reads R2", "/api/media", jsonArray("attachments"));
  await check("Public Wiki list reads R2", "/api/public/knowledge", jsonArray("resources"));
  await check("Static assets are served", "/favicon.svg", (response) => response.status === 200 || "expected 200");
  return results;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [environment, ...rest] = process.argv.slice(2);
  const option = (flag) => { const index = rest.indexOf(flag); return index >= 0 ? rest[index + 1] : undefined; };
  const target = DEPLOY_ENVIRONMENTS[environment];
  if (!target) {
    console.error(`Usage: smoke-deploy.mjs <${Object.keys(DEPLOY_ENVIRONMENTS).join("|")}> [--sha <sha>] [--origin <url>]`);
    process.exit(2);
  }
  const origin = option("--origin") ?? target.origin;
  const results = await runSmokeChecks({ origin, environment, sha: option("--sha") });
  const lines = results.map((result) => `${result.ok ? "PASS" : "FAIL"}  ${result.name} (${result.detail})`);
  console.log(`Smoke check: ${origin}\n${lines.join("\n")}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    const { appendFile } = await import("node:fs/promises");
    await appendFile(process.env.GITHUB_STEP_SUMMARY, `\n### Smoke check: ${origin}\n\n| Result | Check | Detail |\n| --- | --- | --- |\n${results.map((r) => `| ${r.ok ? "✅ Pass" : "❌ Fail"} | ${r.name} | ${r.detail} |`).join("\n")}\n`);
  }
  if (results.some((result) => !result.ok)) process.exit(1);
}
