/**
 * Covers the release PR rule (#163): a release branch promotes exactly the
 * staging commit named in its PR body, and only once that commit is on staging.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { isReleaseBranch, releaseProblems } from "../scripts/release-check.mjs";

const sha = "a".repeat(40);
const body = `Closes #190\n\nStaging SHA: ${sha}\n`;
const onStaging = (candidate) => candidate === sha;

test("only issue-numbered release branches are checked", () => {
  assert.equal(isReleaseBranch("chore/190-release-2026-12-07"), true);
  assert.equal(isReleaseBranch("ci/163-production-release-deploy"), false);
  assert.equal(isReleaseBranch("staging"), false);
  assert.deepEqual(releaseProblems({ headRef: "feat/12-x", headSha: "b".repeat(40), body: "", onStaging }), []);
});

test("accepts a release that promotes the recorded staging commit", () => {
  assert.deepEqual(releaseProblems({ headRef: "chore/190-release-2026-12-07", headSha: sha, body, onStaging }), []);
  const ticked = body.replace(sha, `\`${sha}\``);
  assert.deepEqual(releaseProblems({ headRef: "chore/190-release-2026-12-07", headSha: sha, body: ticked, onStaging }), []);
});

test("requires the staging commit line", () => {
  const problems = releaseProblems({ headRef: "chore/190-release-x", headSha: sha, body: "Closes #190", onStaging });
  assert.match(problems.join(), /Staging SHA/);
});

test("rejects extra commits on the release branch", () => {
  const problems = releaseProblems({ headRef: "chore/190-release-x", headSha: "c".repeat(40), body, onStaging });
  assert.match(problems.join(), /not the recorded staging commit/);
});

test("rejects a commit that never reached staging", () => {
  const problems = releaseProblems({ headRef: "chore/190-release-x", headSha: sha, body, onStaging: () => false });
  assert.match(problems.join(), /not on the staging branch/);
});
