import assert from "node:assert/strict";
import { test } from "node:test";
import { createStory, inferLabels, parseArgs, typeLabels } from "./create-github-story.mjs";
import { policy, validateSubject } from "./commit-policy.mjs";

/** Fake `gh` runner: JSON responses for API calls, a run URL for `workflow run`. */
function fakeGh(calls) {
  return (args, options = {}) => {
    calls.push({ args, options });
    if (args[0] === "workflow") return "https://github.com/o/r/actions/runs/42";
    if (args.includes("POST")) return { number: 7, html_url: "https://github.com/o/r/issues/7" };
    if (args[0] === "repo") return { defaultBranchRef: { name: "main" } };
    return {};
  };
}

test("dispatches metadata workflow as text output and returns its run URL", () => {
  const calls = [];
  const result = createStory({ title: "docs(ci): fix story script", milestone: "1", repo: "o/r", labels: [], assignees: [], blockedBy: [], blocking: [] }, fakeGh(calls));
  const workflowCall = calls.find((call) => call.args[0] === "workflow");
  assert.deepEqual(workflowCall.options, { json: false });
  assert.ok(workflowCall.args.includes("issue_number=7"));
  assert.deepEqual(result, { issueNumber: 7, issueURL: "https://github.com/o/r/issues/7", workflow: "sync-issue-metadata.yml", workflowRunURL: "https://github.com/o/r/actions/runs/42" });
  assert.ok(calls.some((call) => call.args.includes("title=docs(ci): #7 fix story script")));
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
      assert.deepEqual(validateSubject(title.replace(/^([^:]+):\s+/, "$1: #7 ")), []);
    }
  }
});

test("every inferred label exists in the repository label catalog", () => {
  // Snapshot of labels synced from GemsForge/.github labels.json (sync-labels.yml).
  // Update it when the catalog or commit policy changes, after confirming the label exists.
  const catalog = new Set(["build", "chore", "ci", "deps", "documentation", "feature", "fix", "refactor", "testing"]);
  for (const label of [...typeLabels.values(), ...policy.scopes]) assert.ok(catalog.has(label), `label '${label}' is not in the catalog`);
});
