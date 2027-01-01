import assert from "node:assert/strict";
import { test } from "node:test";
import { policy, pushExclusions, validateSubject } from "./commit-policy.mjs";

test("accepts issue-linked conventional subjects", () => {
  assert.deepEqual(validateSubject("feat(build): PORT-3 add project board"), []);
  assert.deepEqual(validateSubject("chore(ci): PORT-3 maintain portfolio commit policy"), []);
  assert.deepEqual(validateSubject("docs(build): PORT-3 document project workflow"), []);
});

test("rejects malformed subjects and unknown scopes", () => {
  assert.notDeepEqual(validateSubject("feature(ui): PORT-3 missing supported type"), []);
  assert.match(validateSubject("feat(ui): PORT-3 add support").join(" "), /Unknown scope/);
});

test("the project key form passes; another key, a bad key and an expired #issue fail", () => {
  assert.deepEqual(validateSubject("fix(ci): PORT-123 repair a check"), []);
  for (const reference of ["AURA-123", "ABCD-123", "port-123", "POR-123", "PORT-0", "PORT123"]) {
    assert.ok(validateSubject(`fix(ci): ${reference} repair a check`).length, reference);
  }
  assert.match(validateSubject("fix(ci): AURA-123 repair a check")[0], /key is PORT/);
  assert.deepEqual(validateSubject("fix(ci): #123 repair a check", policy, { date: "2026-12-31" }), []);
  assert.deepEqual(validateSubject("fix(ci): #123 repair a check", policy, { date: "2027-01-01" }),
    ["Use the project key: PORT-123, not #123."]);
});

test("allows any valid scope for documentation commits", () => {
  assert.deepEqual(validateSubject("docs(agents): PORT-79 update agent guidance"), []);
  assert.deepEqual(validateSubject("docs(governance): PORT-79 update workflow policy"), []);
});

test("push validation always excludes default-branch history", () => {
  const defaultBranch = "a".repeat(40);
  const previousHead = "b".repeat(40);
  assert.deepEqual(pushExclusions({ before: previousHead }, defaultBranch), [defaultBranch, previousHead]);
  assert.deepEqual(pushExclusions({ before: "0".repeat(40) }, defaultBranch), [defaultBranch]);
  assert.deepEqual(pushExclusions({ before: defaultBranch }, defaultBranch), [defaultBranch]);
});

test("push validation tolerates an unavailable pre-rewrite head", () => {
  const defaultBranch = "a".repeat(40);
  const previousHead = "b".repeat(40);
  assert.deepEqual(pushExclusions({ before: previousHead }, defaultBranch, () => false), [defaultBranch]);
  assert.deepEqual(pushExclusions({ before: previousHead }, defaultBranch, () => true), [defaultBranch, previousHead]);
});
