#!/usr/bin/env node
/**
 * Owner dashboard source check (#175).
 *
 * Compares the counts in a saved dashboard snapshot (the JSON the Studio
 * dashboard reads from `/api/owner-dashboard`) with counts the owner read
 * from each source by hand, and reports each section's update time and error.
 *
 * Usage:
 *   node scripts/dashboard-source-check.mjs <snapshot.json> [expected.json] [--expect-stale <section>]
 *
 * `expected.json` maps a check name from {@link CHECKS} to the number the
 * owner counted, for example `{ "gmailFollowUps": 3, "cloudflareSites": 4 }`.
 * Checks it leaves out are reported but not compared.
 *
 * `--expect-stale <section>` passes only when that section failed on the last
 * refresh but kept its last good value and an `updatedAt` older than the
 * snapshot's `refreshedAt`: the stale state the dashboard must show.
 *
 * Exits 0 when every comparison passes, 1 on a mismatch, 2 on bad input.
 */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const field = (value, key) => (value && typeof value === "object" && !Array.isArray(value) ? value[key] : undefined);
const length = (value) => (Array.isArray(value) ? value.length : null);
const number = (value) => (typeof value === "number" && Number.isFinite(value) ? value : null);

/** Every count the check can read: its source, snapshot section and how to count it. */
export const CHECKS = {
  notionProjects: { source: "Notion", section: "projects", count: (v) => length(field(v, "projects")) },
  notionDueTasks: { source: "Tasks", section: "tasks", count: (v) => length(field(v, "dueTasks")) },
  notionGoals: { source: "Notion", section: "goals", count: (v) => length(field(v, "goals")) },
  notionRecentPages: { source: "Notion", section: "notionPages", count: (v) => length(field(v, "pages")) },
  gmailFollowUps: { source: "Gmail", section: "mail", count: (v) => number(field(v, "followUpCount")) },
  cloudflareSites: { source: "Cloudflare", section: "cloudflare", count: (v) => length(field(v, "sites")) },
  cloudflareDown: { source: "Cloudflare", section: "cloudflare", count: (v) => number(field(v, "downCount")) },
  hostedProjects: { source: "Cloudflare", section: "hosted", count: (v) => length(field(v, "projects")) },
};

/**
 * Builds the report rows for a snapshot. Pure, so tests can call it.
 * @param {{ refreshedAt?: string | null, sections?: Record<string, { value: unknown, updatedAt: string | null, error: string | null }> }} snapshot
 * @param {Record<string, number>} [expected]
 * @param {{ expectStale?: string }} [options]
 * @returns {{ rows: { check: string, source: string, section: string, actual: number | null, expected: number | null, ok: boolean, updatedAt: string | null, error: string | null }[], failures: string[] }}
 */
export function checkSnapshot(snapshot, expected = {}, options = {}) {
  const failures = [];
  const sections = field(snapshot, "sections");
  if (!sections || typeof sections !== "object") return { rows: [], failures: ["The snapshot has no sections."] };
  if (!expected || typeof expected !== "object" || Array.isArray(expected)) return { rows: [], failures: ["The expected counts must be a JSON object."] };
  for (const name of Object.keys(expected)) if (!CHECKS[name]) failures.push(`Unknown check "${name}". Known: ${Object.keys(CHECKS).join(", ")}.`);

  const rows = Object.entries(CHECKS).map(([check, spec]) => {
    const part = sections[spec.section] ?? { value: null, updatedAt: null, error: "Missing from snapshot" };
    const actual = spec.count(part.value);
    const want = check in expected ? expected[check] : null;
    const ok = want === null || actual === want;
    if (!ok) failures.push(`${check}: dashboard shows ${actual ?? "nothing"}, source shows ${want}.`);
    return { check, source: spec.source, section: spec.section, actual, expected: want, ok, updatedAt: part.updatedAt ?? null, error: part.error ?? null };
  });

  if (options.expectStale) {
    const name = options.expectStale;
    const part = sections[name];
    const refreshedAt = Date.parse(field(snapshot, "refreshedAt") ?? "");
    const updatedAt = Date.parse(part?.updatedAt ?? "");
    if (!part) failures.push(`Stale check: section "${name}" is missing.`);
    else if (!part.error) failures.push(`Stale check: "${name}" has no error, so it isn't stale.`);
    else if (part.value === null || part.value === undefined) failures.push(`Stale check: "${name}" lost its last good value.`);
    else if (!Number.isFinite(updatedAt)) failures.push(`Stale check: "${name}" has no last good time.`);
    else if (Number.isFinite(refreshedAt) && updatedAt >= refreshedAt) failures.push(`Stale check: "${name}" updatedAt isn't older than refreshedAt.`);
  }
  return { rows, failures };
}

function main(argv) {
  const args = [...argv];
  const staleAt = args.indexOf("--expect-stale");
  const expectStale = staleAt >= 0 ? args.splice(staleAt, 2)[1] : undefined;
  const [snapshotPath, expectedPath] = args;
  if (!snapshotPath || (staleAt >= 0 && !expectStale)) {
    console.error("Usage: node scripts/dashboard-source-check.mjs <snapshot.json> [expected.json] [--expect-stale <section>]");
    return 2;
  }
  let snapshot, expected = {};
  try {
    snapshot = JSON.parse(readFileSync(snapshotPath, "utf8"));
    if (expectedPath) expected = JSON.parse(readFileSync(expectedPath, "utf8"));
  } catch (error) {
    console.error(`Could not read input: ${error.message}`);
    return 2;
  }
  const { rows, failures } = checkSnapshot(snapshot, expected, { expectStale });
  console.log(`Snapshot refreshed ${field(snapshot, "refreshedAt") ?? "unknown"} · checked ${new Date().toISOString()}`);
  console.table(rows.map((r) => ({ check: r.check, source: r.source, dashboard: r.actual, source_count: r.expected ?? "-", ok: r.ok ? "yes" : "NO", updated: r.updatedAt ?? "-", error: r.error ?? "" })));
  for (const failure of failures) console.error(`FAIL ${failure}`);
  console.log(failures.length ? `${failures.length} check(s) failed.` : "All checks passed.");
  return failures.length ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exitCode = main(process.argv.slice(2));
