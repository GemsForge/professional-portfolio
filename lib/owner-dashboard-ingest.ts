/**
 * Signed snapshot ingest for the owner dashboard (#210, phase 1).
 *
 * Apps Script posts each refreshed snapshot here after `refreshDashboard()`.
 * The route is reachable without owner sign-in (Apps Script has no session),
 * so every request must prove it holds the shared secret:
 *
 * - `X-Dashboard-Timestamp`: Unix time in seconds when the push was signed.
 * - `X-Dashboard-Signature`: lowercase hex HMAC-SHA256, keyed with the
 *   `DASHBOARD_INGEST_SECRET` Worker secret, over `<timestamp>.<raw body>`.
 *
 * Rejected, with nothing stored: a missing secret (503), a non-POST (405), a
 * body over {@link MAX_INGEST_BYTES} (413), a missing or malformed signature
 * (401), a timestamp more than {@link MAX_SKEW_SECONDS} from now (401), a
 * timestamp not newer than the last accepted push, which blocks replays (409),
 * a push that lost a race with another one (409, via a conditional R2 write),
 * and JSON that fails `validateSnapshot` (422). An optional `config` field
 * carries the Sheet mappings for the Worker refresh (#211); it is validated
 * and saved to `owner/dashboard/config.json`, unless the Worker's last read
 * of the Sheet itself succeeded (#212), in which case the pushed copy is
 * ignored so it cannot replace the fuller Sheet read. While `DASHBOARD_WORKER_REFRESH`
 * is `on`, the Worker-owned sections already saved are kept and only the
 * Google sections are taken from the push; once the Worker also reads Google
 * (#212), it owns calendar, mail and documents too and the push adds nothing. Responses never echo stored
 * data. The endpoint is temporary: it goes away once the Worker reads Google
 * itself (#212).
 */
import { OWNER_DASHBOARD_API, validateSnapshot } from "./owner-dashboard.ts";
import { validateConfig } from "./owner-dashboard-sources.ts";
import { googleConfigured, type GoogleEnv } from "./owner-dashboard-google.ts";
import { CONFIG_KEY, INGEST_TIMESTAMP_META, SNAPSHOT_KEY, STATE_KEY, WORKER_SECTIONS, workerRefreshOn } from "./owner-dashboard-keys.ts";

export { INGEST_TIMESTAMP_META, SNAPSHOT_KEY };

/** Path Apps Script posts to. */
export const OWNER_DASHBOARD_INGEST_API = `${OWNER_DASHBOARD_API}/ingest`;
/** Largest accepted body. Today's snapshot is well under 64 KB. */
export const MAX_INGEST_BYTES = 256 * 1024;
/** Allowed clock difference between Apps Script and the Worker (5 minutes). */
export const MAX_SKEW_SECONDS = 300;

const HEADERS = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };
const reply = (body: unknown, status: number) => Response.json(body, { status, headers: HEADERS });
const TOO_LARGE = Symbol("too large");

/** Reads the body as text, stopping at `limit` bytes even when no Content-Length is sent. */
async function readBody(request: Request, limit: number): Promise<string | typeof TOO_LARGE> {
  const declared = Number(request.headers.get("Content-Length"));
  if (Number.isFinite(declared) && declared > limit) return TOO_LARGE;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { await reader.cancel().catch(() => undefined); return TOO_LARGE; }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(bytes);
}

/** Lowercase hex HMAC-SHA256 of `message` keyed with `secret`. Exported for tests and the runbook. */
export async function signIngest(secret: string, timestamp: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${body}`));
  return [...new Uint8Array(mac)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Constant-time comparison of two equal-format strings, so timing does not leak how much of a signature matched. */
function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** True when the Worker's last configuration Sheet read succeeded (#212), per its saved refresh state. */
async function sheetReadOk(bucket: R2Bucket): Promise<boolean> {
  const object = await bucket.get(STATE_KEY);
  const state = object ? await object.json<{ google?: { configReadAt?: string | null; error?: string | null } }>().catch(() => null) : null;
  return Boolean(state?.google?.configReadAt) && !state?.google?.error;
}

/**
 * Handles `POST /api/owner-dashboard/ingest`. `now` is injectable for tests.
 * On success the snapshot replaces the stored one and the response is
 * `{ ok: true, refreshedAt }`.
 */
export async function ownerDashboardIngest(
  request: Request,
  env: { BUCKET?: R2Bucket; DASHBOARD_INGEST_SECRET?: string; DASHBOARD_WORKER_REFRESH?: string } & GoogleEnv,
  now: () => number = Date.now,
): Promise<Response> {
  if (request.method !== "POST") return reply({ error: "Send the snapshot with POST." }, 405);
  const secret = env.DASHBOARD_INGEST_SECRET;
  if (!secret || !env.BUCKET) return reply({ error: "Snapshot ingest is not set up." }, 503);

  const body = await readBody(request, MAX_INGEST_BYTES);
  if (body === TOO_LARGE) return reply({ error: "The snapshot is too large." }, 413);

  const timestamp = request.headers.get("X-Dashboard-Timestamp") ?? "";
  const signature = (request.headers.get("X-Dashboard-Signature") ?? "").toLowerCase();
  if (!/^\d{9,11}$/.test(timestamp) || !/^[0-9a-f]{64}$/.test(signature)) return reply({ error: "The push is not signed." }, 401);
  if (Math.abs(now() / 1000 - Number(timestamp)) > MAX_SKEW_SECONDS) return reply({ error: "The push is too old or from the future." }, 401);
  // Check the signature before parsing, so unsigned input is never parsed.
  if (!sameText(await signIngest(secret, timestamp, body), signature)) return reply({ error: "The signature does not match." }, 401);

  // Replay guard: a push must be newer than the last accepted one.
  const current = await env.BUCKET.head(SNAPSHOT_KEY);
  const last = Number(current?.customMetadata?.[INGEST_TIMESTAMP_META] ?? 0);
  if (Number(timestamp) <= last) return reply({ error: "This push was already received or is older than the saved one." }, 409);

  let raw: unknown;
  try { raw = JSON.parse(body); } catch { return reply({ error: "The snapshot is not valid JSON." }, 422); }
  const check = validateSnapshot(raw);
  if (!check.ok) return reply({ error: `The snapshot was rejected: ${check.error}` }, 422);
  // Optional Sheet mappings for the Worker refresh (#211), sent alongside the snapshot.
  const pushedConfig = (raw as { config?: unknown }).config;
  const config = pushedConfig === undefined ? null : validateConfig(pushedConfig);
  if (config && !config.ok) return reply({ error: `The configuration was rejected: ${config.error}` }, 422);

  // While the Worker refreshes its own sections (#211), keep those and take only the Google ones from the push.
  let snapshot = check.snapshot;
  if (workerRefreshOn(env) && current) {
    const stored = await env.BUCKET.get(SNAPSHOT_KEY);
    const saved = stored ? validateSnapshot(await stored.json<unknown>().catch(() => null)) : null;
    if (saved?.ok) {
      const sections = { ...snapshot.sections };
      // With Google access set (#212), the Worker refreshes calendar, mail and documents itself.
      const owned = googleConfigured(env) ? [...WORKER_SECTIONS, "calendar", "mail", "documents"] as const : WORKER_SECTIONS;
      for (const name of owned) {
        if (saved.snapshot.sections[name]) sections[name] = saved.snapshot.sections[name];
      }
      snapshot = { refreshedAt: snapshot.refreshedAt, sections };
    }
  }

  // Store the validated form, not the raw body, so unknown sections are dropped.
  // The write is conditional on the object the replay check read (its etag, or
  // "no object yet"), so when two pushes race, the loser's write fails instead
  // of replacing a newer snapshot with an older one.
  const stored = await env.BUCKET.put(SNAPSHOT_KEY, JSON.stringify(snapshot), {
    onlyIf: current ? { etagMatches: current.etag } : new Headers({ "If-None-Match": "*" }),
    httpMetadata: { contentType: "application/json" },
    customMetadata: { [INGEST_TIMESTAMP_META]: timestamp },
  });
  if (!stored) return reply({ error: "Another push was saved at the same time. The next refresh will try again." }, 409);
  // While the Worker's own Sheet reads succeed (#212), they win over the pushed copy;
  // until the first good read, or while reads fail, the push keeps the mappings current.
  if (config?.ok && !(googleConfigured(env) && await sheetReadOk(env.BUCKET))) await env.BUCKET.put(CONFIG_KEY, JSON.stringify(config.config), { httpMetadata: { contentType: "application/json" } });
  return reply({ ok: true, refreshedAt: check.snapshot.refreshedAt }, 200);
}
