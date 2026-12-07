/**
 * Covers the staging/production deployment target (#162): production stays the
 * default, staging needs its own resources, and the smoke check fails whenever
 * a deployed host misbehaves.
 *
 * These cases pin GemsForge's own resources, so every resolver call passes
 * `GEMSFORGE_SITE` explicitly (#165). They keep passing when a new site
 * points `SITE_CONFIG` at its own configuration.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { GEMSFORGE_SITE } from "../lib/site-config.mjs";
import {
  resolveDeployTarget as resolveForSite,
  workerConfigFor,
} from "../scripts/deploy-target.mjs";

/** Resolves against GemsForge's configuration, whatever the active site is. */
const resolveDeployTarget = (env) => resolveForSite(env, GEMSFORGE_SITE);
import { parseArgs, runSmokeChecks } from "../scripts/smoke-check.mjs";

const stagingEnv = {
  DEPLOY_TARGET: "staging",
  CF_STAGING_WORKER_NAME: "gemsforge-portfolio-staging",
  STAGING_ALLOWED_HOST: "portfolio-staging.gemsforge.com",
  CF_STAGING_R2_BUCKET_NAME: "gemsforge-portfolio-staging",
  CF_STAGING_ACCESS_AUD: "staging-aud",
  GITHUB_SHA: "abc123",
};

test("defaults to the unchanged production resources", () => {
  const config = workerConfigFor(resolveDeployTarget({}), "BUCKET");
  assert.equal(config.name, "gemsforge-portfolio");
  assert.deepEqual(config.routes.map((route) => route.pattern), ["gemsforge.com", "www.gemsforge.com"]);
  assert.deepEqual(config.r2_buckets, [{ binding: "BUCKET", bucket_name: "gemsforge-portfolio" }]);
  assert.equal(config.vars.ACCESS_AUD, GEMSFORGE_SITE.production.accessAud);
  assert.equal(config.vars.DEPLOY_TARGET, "production");
  assert.equal("DEPLOY_SHA" in config.vars, false);
});

test("staging uses only its own Worker, host, bucket and Access app", () => {
  const config = workerConfigFor(resolveDeployTarget(stagingEnv), "BUCKET");
  assert.equal(config.name, "gemsforge-portfolio-staging");
  assert.deepEqual(config.routes, [{ pattern: "portfolio-staging.gemsforge.com", custom_domain: true }]);
  assert.deepEqual(config.r2_buckets, [{ binding: "BUCKET", bucket_name: "gemsforge-portfolio-staging" }]);
  assert.equal(config.vars.ACCESS_AUD, "staging-aud");
  assert.equal(config.vars.DEPLOY_TARGET, "staging");
  assert.equal(config.vars.DEPLOY_SHA, "abc123");
});

test("staging fails when a setting is missing", () => {
  const env = { ...stagingEnv };
  delete env.CF_STAGING_R2_BUCKET_NAME;
  assert.throws(() => resolveDeployTarget(env), /missing: CF_STAGING_R2_BUCKET_NAME/);
});

test("staging refuses any production resource", () => {
  assert.throws(() => resolveDeployTarget({ ...stagingEnv, CF_STAGING_WORKER_NAME: "gemsforge-portfolio" }), /Worker name/);
  assert.throws(() => resolveDeployTarget({ ...stagingEnv, STAGING_ALLOWED_HOST: "www.gemsforge.com" }), /hostname/);
  assert.throws(() => resolveDeployTarget({ ...stagingEnv, CF_STAGING_R2_BUCKET_NAME: "gemsforge-portfolio" }), /R2 bucket/);
  assert.throws(() => resolveDeployTarget({ ...stagingEnv, CF_STAGING_ACCESS_AUD: GEMSFORGE_SITE.production.accessAud }), /Access application/);
});

test("rejects unknown targets and malformed hosts", () => {
  assert.throws(() => resolveDeployTarget({ DEPLOY_TARGET: "preview" }), /Unknown DEPLOY_TARGET/);
  assert.throws(() => resolveDeployTarget({ ...stagingEnv, STAGING_ALLOWED_HOST: "https://x.gemsforge.com/" }), /bare hostname/);
});

test("vite config reads the resolved target instead of hard-coded production values", async () => {
  const source = await readFile(new URL("../vite.config.ts", import.meta.url), "utf8");
  assert.match(source, /resolveDeployTarget\(process\.env\)/);
  assert.doesNotMatch(source, /bucket_name: "gemsforge-portfolio"/);
  assert.doesNotMatch(source, /pattern: "www\.gemsforge\.com"/);
});

/** Builds a fake fetch that answers from a path → response table. */
function fakeFetch(table) {
  return async (url) => {
    const path = new URL(url).pathname;
    const entry = table[path];
    if (!entry) return new Response("missing", { status: 404 });
    return entry();
  };
}

const html = (headers = {}) => () =>
  new Response("<html></html>", { status: 200, headers: { "content-type": "text/html; charset=utf-8", ...headers } });
const healthyStaging = {
  "/": html({ "x-robots-tag": "noindex, nofollow" }),
  "/about/": html(),
  "/portfolio/projects/": html(),
  "/__version": () => Response.json({ target: "staging", sha: "abc123" }),
  "/admin/": () => new Response(null, { status: 302, headers: { location: "https://gemsforge.cloudflareaccess.com/" } }),
  "/admin/knowledge": () => new Response(null, { status: 302, headers: { location: "/signin-with-chatgpt" } }),
};

test("smoke check passes a healthy staging host", async () => {
  const results = await runSmokeChecks({ baseUrl: "https://s.example.com", target: "staging", sha: "abc123", fetchImpl: fakeFetch(healthyStaging) });
  assert.deepEqual(results.filter((result) => !result.ok), []);
});

test("smoke check fails when owner content is public, the commit differs, or staging is indexable", async () => {
  const results = await runSmokeChecks({
    baseUrl: "https://s.example.com",
    target: "staging",
    sha: "def456",
    fetchImpl: fakeFetch({ ...healthyStaging, "/": html(), "/admin/": html() }),
  });
  const failed = results.filter((result) => !result.ok).map((result) => result.name);
  assert.deepEqual(failed.sort(), ["owner gate /admin/", "serves expected commit", "staging is noindex"]);
});

test("smoke check follows a trailing-slash hop before judging the owner gate", async () => {
  const slashHop = () => new Response(null, { status: 308, headers: { location: "/admin" } });
  const exposed = await runSmokeChecks({
    baseUrl: "https://s.example.com",
    fetchImpl: fakeFetch({ ...healthyStaging, "/admin/": slashHop, "/admin": html() }),
  });
  assert.equal(exposed.find((result) => result.name === "owner gate /admin/").ok, false);
  const gated = await runSmokeChecks({
    baseUrl: "https://s.example.com",
    fetchImpl: fakeFetch({ ...healthyStaging, "/admin/": slashHop, "/admin": healthyStaging["/admin/"] }),
  });
  assert.equal(gated.find((result) => result.name === "owner gate /admin/").ok, true);
});

test("smoke check requires an HTTPS base URL", () => {
  assert.throws(() => parseArgs([]), /Usage/);
  assert.throws(() => parseArgs(["http://s.example.com"]), /Usage/);
  assert.deepEqual(parseArgs(["https://s.example.com", "--target", "staging", "--sha", "abc"]), {
    baseUrl: "https://s.example.com",
    target: "staging",
    sha: "abc",
  });
});
