import test from "node:test";
import assert from "node:assert/strict";
import { isRulesInventory, rulesState, rulesVersion } from "../lib/shared-rules.ts";
import { loadSharedRules } from "../lib/owner-dashboard-shared-rules.ts";
import { Budget } from "../lib/owner-dashboard-sources.ts";

const now = new Date("2026-12-15T15:00:00Z");
const content = version => Response.json({ encoding: "base64", content: Buffer.from(`<!-- gemsforge:agents-block:start v${version} -->`).toString("base64") });
const repo = (name, owner, branch = "main") => ({ full_name: name, owner: { login: owner }, default_branch: branch });

test("managed version markers and numeric comparison", () => {
  assert.equal(rulesVersion("GemsForge engine v0.9.1"), "0.9.1");
  assert.equal(rulesVersion("example v99.1.2"), null);
  assert.equal(rulesState({ state: "installed", version: "0.9.9" }, "0.18.0"), "behind");
  assert.equal(rulesState({ state: "not installed", version: null }, "0.18.0"), "not installed");
  assert.equal(rulesState({ state: "installed", version: "1.0.0" }, null), "unknown");
});

test("inventory distinguishes missing files, branches and refused reads, and links install PRs", async () => {
  const calls = [];
  const fetcher = async url => {
    calls.push(url);
    const path = new URL(url).pathname;
    if (path === "/user") return Response.json({ login: "GemsForge" });
    if (path === "/user/repos") return Response.json([repo("GemsForge/example", "GemsForge")]);
    if (path === "/orgs/GemsForge-LLC/repos") return Response.json([]);
    if (path.includes("/platform/contents/")) return content("0.18.0");
    if (path.includes("/example/contents/")) return new Response("", { status: 404 });
    if (path.endsWith("/branches/staging")) return new Response("", { status: 404 });
    if (path.endsWith("/branches/main")) return Response.json({});
    if (path.endsWith("/pulls")) return Response.json([{ title: "Install shared agent rules", html_url: "https://github.com/GemsForge/example/pull/12" }]);
    throw new Error("Unexpected request");
  };
  const budget = new Budget();
  const data = await loadSharedRules(fetcher, budget, { GITHUB_TOKEN: "synthetic" }, null, now);
  assert.ok(isRulesInventory(data));
  assert.equal(data.reference, "0.18.0");
  assert.equal(data.repos[0].staging.state, "no branch");
  assert.equal(data.repos[0].live.state, "not installed");
  assert.equal(data.repos[0].installPr, "https://github.com/GemsForge/example/pull/12");
  assert.ok(calls.length <= 12);
  const again = await loadSharedRules(fetcher, new Budget(), { GITHUB_TOKEN: "synthetic" }, data, now);
  assert.deepEqual(again.repos, data.repos, "fresh rows are not re-read");
});

test("pagination and failed access remain explicit and rotation respects the budget", async () => {
  const fetcher = async url => {
    const parsed = new URL(url);
    if (parsed.pathname === "/user") return Response.json({ login: "GemsForge" });
    if (parsed.pathname === "/user/repos") return Response.json(Array.from({ length: 100 }, (_, i) => repo(`GemsForge/repo-${i}`, "GemsForge")));
    if (parsed.pathname.startsWith("/orgs/")) return new Response("", { status: 403 });
    if (parsed.pathname.includes("/platform/contents/")) return content("0.18.0");
    return new Response("", { status: 403 });
  };
  const budget = new Budget();
  const data = await loadSharedRules(fetcher, budget, { GITHUB_TOKEN: "synthetic" }, null, now);
  assert.equal(data.owners.GemsForge.page, 2);
  assert.ok(data.owners["GemsForge-LLC"].error);
  assert.ok(data.repos.some(r => r.staging.state === "unavailable"));
  assert.ok(budget.used <= 12);
  assert.ok(data.repos.some(r => !r.checkedAt));
  assert.equal(isRulesInventory({ repos: [] }), false);
});
