#!/usr/bin/env node
/**
 * Post-deploy smoke check for a deployed portfolio Worker (#162).
 *
 * Usage: node scripts/smoke-check.mjs <base-url> [--target staging|production] [--sha <commit>]
 *
 * Confirms that public pages load, `/__version` reports the expected
 * environment and commit, owner pages never answer an anonymous visitor with
 * content, and staging stays out of search indexes. Exits non-zero on the
 * first run that has any failure so the deploy workflow fails visibly.
 */
import { pathToFileURL } from "node:url";

/** Public pages that must load for an anonymous visitor. */
export const PUBLIC_PATHS = Object.freeze(["/", "/about/", "/portfolio/projects/"]);

/** Owner-only pages that must redirect to sign-in or refuse anonymous visitors. */
export const OWNER_PATHS = Object.freeze(["/admin/", "/admin/knowledge"]);

/**
 * Runs every check against a deployed host.
 *
 * @param {{ baseUrl: string, target?: string, sha?: string,
 *   fetchImpl?: typeof fetch }} options - `target` and `sha` are compared with
 *   `/__version` when given; `fetchImpl` lets tests supply responses.
 * @returns {Promise<{ name: string, ok: boolean, detail: string }[]>} One
 *   result per check, in the order they ran.
 */
export async function runSmokeChecks({ baseUrl, target, sha, fetchImpl = fetch }) {
  const base = new URL(baseUrl);
  const results = [];
  const record = (name, ok, detail) => results.push({ name, ok, detail });
  const get = (path) => fetchImpl(new URL(path, base), { redirect: "manual", headers: { "User-Agent": "gemsforge-smoke-check" } });

  for (const path of PUBLIC_PATHS) {
    try {
      const response = await get(path);
      const type = response.headers.get("content-type") || "";
      record(`public ${path}`, response.status === 200 && type.includes("text/html"), `${response.status} ${type}`);
      if (path === "/" && target === "staging") {
        const robots = response.headers.get("x-robots-tag") || "";
        record("staging is noindex", robots.includes("noindex"), robots || "no X-Robots-Tag header");
      }
    } catch (error) {
      record(`public ${path}`, false, error.message);
    }
  }

  try {
    const response = await get("/__version");
    const body = response.status === 200 ? await response.json() : {};
    record("version endpoint", response.status === 200, `${response.status} ${JSON.stringify(body)}`);
    if (target) record("serves expected target", body.target === target, `expected ${target}, got ${body.target}`);
    if (sha) record("serves expected commit", body.sha === sha, `expected ${sha}, got ${body.sha}`);
  } catch (error) {
    record("version endpoint", false, error.message);
  }

  for (const path of OWNER_PATHS) {
    try {
      // Follow trailing-slash redirects that stay on an owner path, so a
      // `/admin/` → `/admin` hop cannot hide an ungated page behind it.
      let response = await get(path);
      let location = response.headers.get("location") || "";
      for (let hop = 0; hop < 5 && isOwnerRedirect(response, location, base); hop += 1) {
        response = await get(new URL(location, base).pathname);
        location = response.headers.get("location") || "";
      }
      // A redirect to sign-in (Cloudflare Access or the sign-in bridge) or a
      // refusal is correct; anything else means owner content may be exposed.
      const gated = (response.status >= 300 && response.status < 400) || response.status === 401 || response.status === 403;
      record(`owner gate ${path}`, gated, `${response.status} ${location}`.trim());
    } catch (error) {
      record(`owner gate ${path}`, false, error.message);
    }
  }
  return results;
}

/**
 * Tells whether a response only redirects to another owner path on the same host.
 *
 * @param {Response} response - The response to inspect.
 * @param {string} location - Its `Location` header, possibly relative.
 * @param {URL} base - The host under test.
 * @returns {boolean} True for a same-host redirect to a path under `/admin`.
 */
function isOwnerRedirect(response, location, base) {
  if (response.status < 300 || response.status >= 400 || !location) return false;
  const next = new URL(location, base);
  return next.host === base.host && next.pathname.startsWith("/admin");
}

/**
 * Parses command-line arguments.
 *
 * @param {string[]} args - Arguments after the script path.
 * @returns {{ baseUrl: string, target?: string, sha?: string }} Parsed options.
 * @throws {Error} When the base URL is missing or not HTTPS, or a flag lacks a value.
 */
export function parseArgs(args) {
  const options = {};
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--target" || arg === "--sha") {
      const value = args[index + 1];
      if (!value || value.startsWith("--")) throw new Error(`${arg} requires a value.`);
      options[arg.slice(2)] = value;
      index += 1;
    } else if (!options.baseUrl) {
      options.baseUrl = arg;
    } else {
      throw new Error(`Unexpected argument: ${arg}`);
    }
  }
  if (!options.baseUrl || new URL(options.baseUrl).protocol !== "https:") {
    throw new Error("Usage: node scripts/smoke-check.mjs <https-base-url> [--target staging|production] [--sha <commit>]");
  }
  return options;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    const results = await runSmokeChecks(parseArgs(process.argv.slice(2)));
    for (const { name, ok, detail } of results) console.log(`${ok ? "PASS" : "FAIL"}  ${name}  (${detail})`);
    const failed = results.filter((result) => !result.ok).length;
    console.log(failed ? `${failed} smoke check(s) failed.` : "All smoke checks passed.");
    process.exitCode = failed ? 1 : 0;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
