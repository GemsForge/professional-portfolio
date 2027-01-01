import assert from "node:assert/strict";
import { test } from "node:test";
import { createStory, inferLabels, parseArgs, typeLabels } from "./create-github-story.mjs";
import { policy, validateSubject } from "./commit-policy.mjs";

/** Fake `gh` runner: JSON for REST calls, and the dispatch's answer as text (run details, or empty for no content). */
function fakeGh(calls, dispatchAnswer = JSON.stringify({ workflow_run_id: 42, run_url: "https://api.github.com/repos/o/r/actions/runs/42", html_url: "https://github.com/o/r/actions/runs/42" })) {
  return (args, options = {}) => {
    calls.push({ args, options });
    if (args[1]?.endsWith("/dispatches")) return dispatchAnswer;
    if (args.includes("POST")) return { number: 7, html_url: "https://github.com/o/r/issues/7" };
    if (args[1] === "repos/o/r") return { default_branch: "main" };
    return {};
  };
}

test("dispatches the metadata workflow through REST and returns its run URL", () => {
  const calls = [];
  const result = createStory({ title: "docs(ci): fix story script", milestone: "1", repo: "o/r", labels: [], assignees: [], blockedBy: [], blocking: [] }, fakeGh(calls));
  const workflowCall = calls.find((call) => call.args[1]?.endsWith("/dispatches"));
  assert.equal(workflowCall.args[1], "repos/o/r/actions/workflows/sync-issue-metadata.yml/dispatches");
  assert.deepEqual(workflowCall.options, { json: false });
  for (const field of ["ref=main", "inputs[issue_number]=7", "return_run_details=true"]) assert.ok(workflowCall.args.includes(field), field);
  assert.deepEqual(result, { issueNumber: 7, issueURL: "https://github.com/o/r/issues/7", workflow: "sync-issue-metadata.yml", workflowRunURL: "https://github.com/o/r/actions/runs/42" });
  assert.ok(calls.some((call) => call.args.includes("title=docs(ci): PORT-7 fix story script")));
});

test("uses REST only, so cloud sessions that refuse GraphQL and gh porcelain can run it (#526)", () => {
  const calls = [];
  createStory({ title: "docs(ci): fix story script", milestone: "1", repo: "o/r", labels: [], assignees: [], blockedBy: [], blocking: [] }, fakeGh(calls));
  assert.deepEqual(calls.map((call) => call.args[0]), ["api", "api", "api", "api"]);
  assert.ok(calls.every((call) => !call.args.some((arg) => /graphql/i.test(arg))));
  assert.ok(calls.some((call) => call.args[1] === "repos/o/r" && call.args.length === 2), "reads the default branch from the repository");
});

test("a dispatch answered with no content still succeeds, without a run URL", () => {
  const result = createStory({ title: "docs(ci): fix story script", milestone: "1", repo: "o/r", labels: [], assignees: [], blockedBy: [], blocking: [] }, fakeGh([], ""));
  assert.deepEqual(result, { issueNumber: 7, issueURL: "https://github.com/o/r/issues/7", workflow: "sync-issue-metadata.yml" });
});

test("GITHUB_DEFAULT_BRANCH skips the repository read", () => {
  const calls = [];
  process.env.GITHUB_DEFAULT_BRANCH = "staging";
  try { createStory({ title: "docs(ci): fix story script", milestone: "1", repo: "o/r", labels: [], assignees: [], blockedBy: [], blocking: [] }, fakeGh(calls)); }
  finally { delete process.env.GITHUB_DEFAULT_BRANCH; }
  assert.ok(!calls.some((call) => call.args[1] === "repos/o/r"));
  assert.ok(calls.find((call) => call.args[1]?.endsWith("/dispatches")).args.includes("ref=staging"));
});

test("infers type and scope labels from commit-policy titles", () => {
  assert.deepEqual(inferLabels("fix(build): repair theme toggle", ["enhancement"]), ["fix", "build", "enhancement"]);
  assert.deepEqual(inferLabels("fix(deps): bump vite"), ["fix", "deps"]);
  assert.deepEqual(inferLabels("chore(ci): maintain commit policy"), ["chore", "ci"]);
  assert.deepEqual(inferLabels("docs(build): describe sign-in"), ["documentation", "build"]);
});

test("rejects malformed titles and types or scopes outside the commit policy", () => {
  assert.throws(() => inferLabels("feature(build): invalid"), /Unknown story type 'feature'/);
  assert.throws(() => inferLabels("ci(ci): invalid"), /Unknown story type 'ci'/);
  assert.throws(() => inferLabels("fix(ui): invalid"), /Unknown story scope 'ui'\. Allowed scopes: ci, deps, build\./);
  assert.throws(() => inferLabels("docs(api): invalid"), /Unknown story scope 'api'/);
  assert.throws(() => inferLabels("fix build: invalid"), /type\(scope\)/);
  assert.throws(() => inferLabels("fix(build): Capitalized description"), /commit policy/);
});

test("validates the title before requiring a milestone", () => {
  assert.throws(() => parseArgs(["--title", "fix(ui): repair toggle"]), /Allowed scopes: ci, deps, build/);
  assert.throws(() => parseArgs(["--title", "fix(build): repair toggle"]), /--milestone is required/);
});

test("every policy type and scope is accepted and maps to a label", () => {
  for (const type of policy.types) {
    assert.ok(typeLabels.has(type), `no label for type '${type}'`);
    for (const scope of policy.scopes) {
      const title = `${type}(${scope}): do the thing`;
      assert.deepEqual(inferLabels(title), [...new Set([typeLabels.get(type), scope])]);
      // The numbered title the script creates must pass the commit policy unchanged.
      assert.deepEqual(validateSubject(title.replace(/^([^:]+):\s+/, "$1: PORT-7 ")), []);
    }
  }
});

test("every inferred label exists in the repository label catalog", () => {
  // Snapshot of labels synced from GemsForge/.github labels.json (sync-labels.yml).
  // Update it when the catalog or commit policy changes, after confirming the label exists.
  const catalog = new Set(["build", "chore", "ci", "deps", "documentation", "feature", "fix", "refactor", "testing"]);
  for (const label of [...typeLabels.values(), ...policy.scopes]) assert.ok(catalog.has(label), `label '${label}' is not in the catalog`);
});

test("a failure after the issue exists names it, so a rerun doesn't create a duplicate (#526)", () => {
  const failing = (args, options) => {
    if (args[1]?.endsWith("/dispatches")) throw new Error("HTTP 403");
    return fakeGh([])(args, options);
  };
  assert.throws(() => createStory({ title: "docs(ci): fix story script", milestone: "1", repo: "o/r", labels: [], assignees: [], blockedBy: [], blocking: [] }, failing),
    /^Error: Created #7 \(https:\/\/github\.com\/o\/r\/issues\/7\), but a later step failed: HTTP 403 Don't run the script again/);
});
