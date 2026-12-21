/**
 * Device ↔ cloud sync (#300): what the owner's Mac reports about local work
 * that has not reached the cloud yet.
 *
 * The Worker cannot see the Mac, so a local reporter
 * (`scripts/device-sync-reporter.mjs`, run by launchd every 15 minutes) POSTs
 * a status report to `POST /api/owner-dashboard/devices`. The request carries
 * `Authorization: Bearer <DEVICE_SYNC_TOKEN>`; the Worker compares it with its
 * own `DEVICE_SYNC_TOKEN` secret in constant time. Without that secret the
 * endpoint answers 503 and stores nothing. A report is validated (types,
 * lengths and list sizes), then saved whole to `owner/dashboard/devices.json`,
 * replacing the last one. The dashboard GET returns it as the `devices` section,
 * and the panel calls it stale after {@link DEVICE_STALE_MS}.
 *
 * Since #511 a report may carry `threads`: how many Claude Code and Codex sessions started in each
 * repository in the last 7 days. Counts and repository names only, never a session's title or text.
 */
import { OWNER_DASHBOARD_API, type Section } from "./owner-dashboard.ts";

/** Ingest route for the local reporter. */
export const DEVICE_SYNC_API = `${OWNER_DASHBOARD_API}/devices`;
/** R2 key of the last report; under the private `owner/` prefix. */
export const DEVICES_KEY = "owner/dashboard/devices.json";
/** A report older than this is shown as stale (one hour; the reporter runs every 15 minutes). */
export const DEVICE_STALE_MS = 60 * 60 * 1000;
/** Largest accepted request body. */
const MAX_BODY = 64 * 1024;

/** One git repository under ~/GitRepositories. `error` is set when git could not read it. */
export interface RepoStatus { name: string; branch: string; uncommitted: number; unpushed: number; behind: number; error: string }
/** One sync client (Google Drive for desktop, iCloud Drive, OneDrive). Counts are null when unknown. */
export interface SyncProvider { name: string; pending: number | null; failed: number | null; note: string }
/** Claude Code and Codex sessions started in one repository (GitHub `owner/name`, or a folder name). */
export interface ThreadRow { repo: string; claudeCode: number; codex: number }
/** Session counts over the last `days` days (#511); `other` is sessions outside any repository. */
export interface ThreadCounts { days: number; repos: ThreadRow[]; other: { claudeCode: number; codex: number } }
/** A validated report from the Mac. `threads` is null for a reporter older than #511 or with threads switched off. */
export interface DeviceReport { device: string; generatedAt: string; repos: RepoStatus[]; providers: SyncProvider[]; threads: ThreadCounts | null }

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown, max = 200) => (typeof value === "string" ? value.trim().slice(0, max) : "");
const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.min(Math.floor(value), 1_000_000) : 0);
const maybeCount = (value: unknown) => (value === null || value === undefined ? null : count(value));
const rows = (value: unknown, max: number) => (Array.isArray(value) ? value.filter(isRecord).slice(0, max) : []);

/** The `threads` part of a report (#511), or null when it is absent or not an object. Repository names must look like one. */
function threadCounts(raw: unknown): ThreadCounts | null {
  if (!isRecord(raw)) return null;
  const other = isRecord(raw.other) ? raw.other : {};
  return {
    days: Math.min(count(raw.days), 31) || 7,
    repos: rows(raw.repos, 200).map((row) => ({ repo: text(row.repo, 120), claudeCode: count(row.claudeCode), codex: count(row.codex) }))
      .filter((row) => /^[\w .-]+(?:\/[\w.-]+)?$/.test(row.repo) && !row.repo.split("/").some((piece) => /^\.+$/.test(piece.trim()))),
    other: { claudeCode: count(other.claudeCode), codex: count(other.codex) },
  };
}

/** Validates a report; unknown fields are dropped and every string and list is capped. */
export function validateDeviceReport(raw: unknown): { ok: true; report: DeviceReport } | { ok: false; error: string } {
  if (!isRecord(raw)) return { ok: false, error: "The report must be a JSON object." };
  const generatedAt = text(raw.generatedAt, 40);
  if (Number.isNaN(Date.parse(generatedAt))) return { ok: false, error: "generatedAt must be an ISO date." };
  return {
    ok: true,
    report: {
      device: text(raw.device, 80) || "Mac",
      generatedAt: new Date(generatedAt).toISOString(),
      repos: rows(raw.repos, 200).map((repo) => ({ name: text(repo.name, 120), branch: text(repo.branch, 120), uncommitted: count(repo.uncommitted), unpushed: count(repo.unpushed), behind: count(repo.behind), error: text(repo.error) })).filter((repo) => repo.name),
      providers: rows(raw.providers, 10).map((provider) => ({ name: text(provider.name, 60), pending: maybeCount(provider.pending), failed: maybeCount(provider.failed), note: text(provider.note) })).filter((provider) => provider.name),
      threads: threadCounts(raw.threads),
    },
  };
}

/** Compares two secrets without leaking where they differ: both are hashed, then every byte is compared. */
async function sameSecret(given: string, expected: string): Promise<boolean> {
  const digest = async (value: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  const [a, b] = await Promise.all([digest(given), digest(expected)]);
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) diff |= a[index] ^ b[index];
  return diff === 0;
}

/** Settings the ingest route needs. */
export interface DeviceEnv { BUCKET?: R2Bucket; DEVICE_SYNC_TOKEN?: string }

const HEADERS = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: HEADERS });

/**
 * `POST /api/owner-dashboard/devices`: saves one report from the local
 * reporter. Answers 401 without the right bearer token, 503 when the Worker
 * has no token or storage, 413 for a body over 64 KB (checked from Content-Length before reading, then in bytes) and 400 for an invalid
 * report. Never returns stored data.
 */
export async function deviceIngestRequest(request: Request, env: DeviceEnv, now = new Date()): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Send a device report with POST." }, 405);
  if (!env.DEVICE_SYNC_TOKEN || env.DEVICE_SYNC_TOKEN.length < 32) return json({ error: "Device sync is not set up." }, 503);
  const header = request.headers.get("Authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token || !(await sameSecret(token, env.DEVICE_SYNC_TOKEN))) return json({ error: "Not authorized." }, 401);
  if (!env.BUCKET) return json({ error: "Dashboard storage is unavailable." }, 503);
  // Refuse a declared oversize body before reading it, then check the bytes actually read (UTF-8, not characters).
  const declared = Number(request.headers.get("Content-Length"));
  if (Number.isFinite(declared) && declared > MAX_BODY) return json({ error: "The report is too large." }, 413);
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > MAX_BODY) return json({ error: "The report is too large." }, 413);
  const body = new TextDecoder().decode(bytes);
  let raw: unknown;
  try { raw = JSON.parse(body); } catch { return json({ error: "The report is not JSON." }, 400); }
  const check = validateDeviceReport(raw);
  if (!check.ok) return json({ error: check.error }, 400);
  await env.BUCKET.put(DEVICES_KEY, JSON.stringify({ report: check.report, receivedAt: now.toISOString() }), { httpMetadata: { contentType: "application/json" } });
  return json({ ok: true, receivedAt: now.toISOString() });
}

/**
 * The `devices` section for the dashboard: the last saved report, dated by
 * when the Worker received it. A missing report reads "Not set up"; an
 * unreadable one is an error with no value.
 */
export async function loadDevices(bucket: R2Bucket | undefined): Promise<Section> {
  if (!bucket) return { value: null, updatedAt: null, error: "Not set up" };
  const object = await bucket.get(DEVICES_KEY);
  if (!object) return { value: null, updatedAt: null, error: "Not set up" };
  const saved = await object.json<unknown>().catch(() => null);
  const check = isRecord(saved) ? validateDeviceReport(saved.report) : null;
  if (!check?.ok || !isRecord(saved) || Number.isNaN(Date.parse(text(saved.receivedAt, 40)))) return { value: null, updatedAt: null, error: "The saved device report is not readable." };
  return { value: check.report, updatedAt: text(saved.receivedAt, 40), error: null };
}

/** True when a report is missing or older than an hour. */
export const devicesStale = (part: Section, now: Date) => !part.updatedAt || now.getTime() - Date.parse(part.updatedAt) > DEVICE_STALE_MS;
