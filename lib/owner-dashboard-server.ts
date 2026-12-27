/**
 * Owner-only dashboard read API (#209).
 *
 * The dashboard snapshot is one R2 object, `owner/dashboard/snapshot.json`, in
 * the site's `BUCKET`. No public route reads the `owner/` prefix: media and
 * knowledge routes only read their own prefixes by id. The Worker fills the
 * object itself (#211, #212); the Apps Script push and its signed ingest
 * endpoint (#210) were removed in #212. This module reads it and runs the
 * on-demand refresh below.
 *
 * Route (owner-only, `private, no-store`, `noindex`):
 * - `GET /api/owner-dashboard` → `{ snapshot, leads }`, or `snapshot: null` before
 *   the first refresh. `leads` (#269) is a section read live from the inquiries
 *   database on every request (open Messenger conversations), so it is never
 *   older than the page load; without the database it carries "Not configured". A stored object that fails validation is reported as an
 *   error instead of being shown, so a broken write never renders as zeros.
 *
 * Signed out answers 401 and a signed-in non-owner 403, with no data.
 * - `POST /api/owner-dashboard/refresh` (#211): owner-only, same-origin; runs one
 *   source group now instead of waiting for the cron. At most one on-demand run
 *   every two minutes (#439), so clicks can't stack heavy runs on the Workers
 *   Free CPU limit.
 * - `POST /api/owner-dashboard/devices` (#300): the Mac's device sync report,
 *   authenticated by the owner's `DEVICE_SYNC_TOKEN` bearer token instead of a
 *   browser sign-in (see `owner-dashboard-devices.ts`). The GET above returns
 *   the last report as `devices`.
 * - `/api/owner-dashboard/release` and `/release/run` (#399): owner-only release
 *   preview, dispatch and run status (see `owner-dashboard-release.ts`). The
 *   repositories are the ones the saved Release gap section tracks.
 * - `/api/owner-dashboard/goals` (PORT-337): owner-only; lists the GemLife projects a
 *   goal can belong to and the goals that can be edited, and saves or edits one goal in GemLife (see `owner-dashboard-goals.ts`).
 * - `/api/owner-dashboard/footers` (PORT-312): owner-only AI footer cleanup
 *   status and "Clean up now" (see `owner-dashboard-footers.ts`).
 */
import { MESSENGER_URL, OWNER_DASHBOARD_API, validateSnapshot, type LeadsValue, type Section } from "./owner-dashboard.ts";
import { STATUS_LABELS } from "./inquiry-content.ts";
import { openConversations } from "./messenger-server.ts";
import { isOwner } from "./media-server.ts";
import { integrationRegisterRequest } from "./integration-register-server.ts";
import { SNAPSHOT_KEY } from "./owner-dashboard-keys.ts";
import { DEVICE_SYNC_API, deviceIngestRequest, type DeviceEnv } from "./owner-dashboard-devices.ts";
import { getDevices } from "./dashboard-sources/devices.ts";
import { REFRESH_GROUPS, groupForTime, refreshGroup, type RefreshEnv } from "./owner-dashboard-refresh.ts";
import { releaseRequest, trackedRepos, type ReleaseEnv } from "./owner-dashboard-release.ts";
import { footersRequest, type FooterEnv } from "./owner-dashboard-footers.ts";
import { OWNER_DASHBOARD_GOALS_API, goalsRequest } from "./owner-dashboard-goals.ts";

export { SNAPSHOT_KEY };

const PRIVATE_HEADERS = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: PRIVATE_HEADERS });

/** Dashboard API settings: the refresh ones plus the inquiries database for Leads (#269). */
export interface OwnerDashboardEnv extends RefreshEnv, DeviceEnv, ReleaseEnv, FooterEnv { INQUIRIES_DB?: D1Database }

/**
 * Live Leads section (#269). A missing database reads as "Not configured"
 * and a failed query as an error with no value, so the page never shows a
 * count it did not read.
 */
async function loadLeads(env: OwnerDashboardEnv, now: Date): Promise<Section> {
  if (!env.INQUIRIES_DB) return { value: null, updatedAt: null, error: "Not configured" };
  try {
    const open = await openConversations(env.INQUIRIES_DB);
    const value: LeadsValue = { ...open, conversations: open.conversations.map((row) => ({ ...row, status: STATUS_LABELS[row.status] ?? row.status })), sourceUrl: MESSENGER_URL };
    return { value, updatedAt: now.toISOString(), error: null };
  } catch {
    return { value: null, updatedAt: null, error: "The Messenger database could not be read." };
  }
}

/** Owner-only release routes (#399); every response is private and uncached. */
export const OWNER_DASHBOARD_RELEASE_API = `${OWNER_DASHBOARD_API}/release`;

/** Owner-only AI footer cleanup routes (PORT-312); every response is private and uncached. */
export const OWNER_DASHBOARD_FOOTERS_API = `${OWNER_DASHBOARD_API}/footers`;

/** Owner-only on-demand refresh of one source group (#211), for staging and for testing tokens. */
export const OWNER_DASHBOARD_REFRESH_API = `${OWNER_DASHBOARD_API}/refresh`;

/**
 * Empty R2 marker for the last on-demand refresh (#439). Its `customMetadata.at`
 * is read with `head()`, so the check parses no JSON and costs almost no CPU.
 * Only the on-demand route reads or writes it; the cron never does.
 */
export const MANUAL_REFRESH_KEY = "owner/dashboard/manual-refresh";
/**
 * Gap between on-demand refreshes (#439). On 16 Dec 2026 one Refresh now click
 * ran all five groups back to back (200 to 650 ms CPU each); with the cron
 * beside it, Cloudflare then held every request to the Workers Free 10 ms CPU
 * limit and the dashboard showed Error 1102. One run per two minutes keeps an
 * on-demand burst no bigger than a cron tick.
 */
export const MANUAL_REFRESH_COOLDOWN_MS = 120_000;

/**
 * `POST /api/owner-dashboard/refresh` with `{ "group": "notion" | "github" | "cloudflare" | "progress" | "workspace" | "next" }`.
 * `next` (#439) is the group the cron runs next, which is the one refreshed
 * longest ago. Owner-only and same-origin; answers the run summary (request
 * count and per-section errors), never the data itself. Within two minutes of
 * the last on-demand run it answers 429 with `error` and `retryAfter`
 * (seconds) and runs nothing.
 */
async function refreshRequest(request: Request, url: URL, env: OwnerDashboardEnv, now: Date): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Start a refresh with POST." }, 405);
  if (request.headers.get("Origin") !== url.origin) return json({ error: "Please start the refresh from this website." }, 403);
  const body = await request.json().catch(() => null) as { group?: unknown } | null;
  const group = body?.group === "next" ? groupForTime(now.getTime() + 300_000) : REFRESH_GROUPS.find((name) => name === body?.group);
  if (!group) return json({ error: `Choose a group: ${REFRESH_GROUPS.join(", ")}, or next.` }, 400);
  if (env.BUCKET) {
    const last = Date.parse((await env.BUCKET.head(MANUAL_REFRESH_KEY))?.customMetadata?.at ?? "");
    const wait = Number.isNaN(last) ? 0 : last + MANUAL_REFRESH_COOLDOWN_MS - now.getTime();
    if (wait > 0) {
      const retryAfter = Math.ceil(wait / 1000);
      return Response.json(
        { error: `A refresh ran less than two minutes ago. Try again in ${retryAfter} seconds.`, retryAfter },
        { status: 429, headers: { ...PRIVATE_HEADERS, "Retry-After": String(retryAfter) } },
      );
    }
    await env.BUCKET.put(MANUAL_REFRESH_KEY, "", { customMetadata: { at: now.toISOString() } });
  }
  return json(await refreshGroup(group, env));
}

/** Answers `/api/owner-dashboard`; every response is private and uncached. */
export async function ownerDashboardRequest(request: Request, env: OwnerDashboardEnv, now = new Date()): Promise<Response> {
  // The Mac's reporter has no browser sign-in; its route checks the device token instead (#300).
  if (new URL(request.url).pathname === DEVICE_SYNC_API) return deviceIngestRequest(request, env, now);
  if (!isOwner(request)) {
    return json({ error: "Only the portfolio owner can view the dashboard." }, request.headers.get("oai-authenticated-user-id") ? 403 : 401);
  }
  const url = new URL(request.url);
  // The register shares the dashboard owner gate and keeps its own R2 object.
  if (url.pathname === `${OWNER_DASHBOARD_API}/integrations`) return integrationRegisterRequest(request, env.BUCKET);
  if (url.pathname === OWNER_DASHBOARD_REFRESH_API) return refreshRequest(request, url, env, now);
  if (url.pathname === OWNER_DASHBOARD_FOOTERS_API) return footersRequest(request, env, fetch, now);
  if (url.pathname === OWNER_DASHBOARD_GOALS_API) return goalsRequest(request, env, fetch, now);
  if (url.pathname === OWNER_DASHBOARD_RELEASE_API || url.pathname === `${OWNER_DASHBOARD_RELEASE_API}/run`) {
    const saved = env.BUCKET ? await env.BUCKET.get(SNAPSHOT_KEY) : null;
    const raw = saved ? await saved.json<unknown>().catch(() => null) : null;
    const gap = (raw as { sections?: { releaseGap?: { value?: unknown } } } | null)?.sections?.releaseGap?.value ?? null;
    return releaseRequest(request, env, trackedRepos(gap), fetch, now);
  }
  if (url.pathname !== OWNER_DASHBOARD_API) return json({ error: "Not found." }, 404);
  if (request.method !== "GET") return json({ error: "The dashboard is read-only." }, 405);
  if (!env.BUCKET) return json({ error: "Dashboard storage is unavailable." }, 503);
  const object = await env.BUCKET.get(SNAPSHOT_KEY);
  const leads = await loadLeads(env, now);
  const devices = await getDevices(env.BUCKET);
  if (!object) return json({ snapshot: null, leads, devices });
  const raw = await object.json<unknown>().catch(() => undefined);
  const check = validateSnapshot(raw);
  if (!check.ok) return json({ error: `The stored dashboard snapshot is not readable: ${check.error}` }, 502);
  return json({ snapshot: check.snapshot, leads, devices });
}
