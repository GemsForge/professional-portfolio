import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkSnapshot } from "../scripts/dashboard-source-check.mjs";

// Synthetic snapshot only: no real projects, mail or sites.
const snapshot = () => ({
  refreshedAt: "2026-12-18T15:00:00.000Z",
  sections: {
    projects: { value: { projects: [{ name: "Sample A" }, { name: "Sample B" }] }, updatedAt: "2026-12-18T15:00:00.000Z", error: null },
    tasks: { value: { dueTasks: [{ title: "Sample task" }] }, updatedAt: "2026-12-18T15:00:00.000Z", error: null },
    mail: { value: { followUpCount: 3 }, updatedAt: "2026-12-18T09:00:00.000Z", error: "HTTP 401 Unauthorized" },
    cloudflare: { value: { sites: [{}, {}, {}], downCount: 0 }, updatedAt: "2026-12-18T15:00:00.000Z", error: null },
  },
});

test("matching counts pass", () => {
  const { failures, rows } = checkSnapshot(snapshot(), { notionProjects: 2, notionDueTasks: 1, gmailFollowUps: 3, cloudflareSites: 3 });
  assert.deepEqual(failures, []);
  assert.equal(rows.find((r) => r.check === "gmailFollowUps").error, "HTTP 401 Unauthorized");
});

test("a mismatch fails with both numbers", () => {
  const { failures } = checkSnapshot(snapshot(), { cloudflareSites: 4 });
  assert.equal(failures.length, 1);
  assert.match(failures[0], /shows 3, source shows 4/);
});

test("expected counts that aren't an object fail instead of crashing", () => {
  assert.match(checkSnapshot(snapshot(), null).failures[0], /must be a JSON object/);
  assert.match(checkSnapshot(snapshot(), [3]).failures[0], /must be a JSON object/);
});

test("unknown check names are reported", () => {
  assert.match(checkSnapshot(snapshot(), { nope: 1 }).failures[0], /Unknown check "nope"/);
});

test("stale check passes for a failed section that kept its old value", () => {
  assert.deepEqual(checkSnapshot(snapshot(), {}, { expectStale: "mail" }).failures, []);
});

test("stale check fails for a healthy section or a lost value", () => {
  assert.match(checkSnapshot(snapshot(), {}, { expectStale: "projects" }).failures[0], /isn't stale/);
  const lost = snapshot();
  lost.sections.mail.value = null;
  assert.match(checkSnapshot(lost, {}, { expectStale: "mail" }).failures[0], /lost its last good value/);
});

test("the command exits 0 on a match and 1 on a mismatch", () => {
  const dir = mkdtempSync(join(tmpdir(), "source-check-"));
  const snap = join(dir, "snapshot.json");
  writeFileSync(snap, JSON.stringify(snapshot()));
  const good = join(dir, "good.json");
  writeFileSync(good, JSON.stringify({ cloudflareSites: 3 }));
  const bad = join(dir, "bad.json");
  writeFileSync(bad, JSON.stringify({ cloudflareSites: 9 }));
  execFileSync(process.execPath, ["scripts/dashboard-source-check.mjs", snap, good], { stdio: "pipe" });
  assert.throws(() => execFileSync(process.execPath, ["scripts/dashboard-source-check.mjs", snap, bad], { stdio: "pipe" }), (e) => e.status === 1);
});
