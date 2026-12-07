/**
 * Owner-only dashboard read API (#209).
 *
 * The dashboard snapshot is one R2 object, `owner/dashboard/snapshot.json`, in
 * the site's `BUCKET`. No public route reads the `owner/` prefix: media and
 * knowledge routes only read their own prefixes by id. Phase 1 fills the
 * object from Apps Script through the signed ingest endpoint (#210); later
 * phases fill it from the Worker itself (#211, #212). This module reads it and
 * routes the two write paths below to their own checks.
 *
 * Route (owner-only, `private, no-store`, `noindex`):
 * - `GET /api/owner-dashboard` → `{ snapshot }`, or `{ snapshot: null }` before
 *   the first refresh. A stored object that fails validation is reported as an
 *   error instead of being shown, so a broken write never renders as zeros.
 *
 * Signed out answers 401 and a signed-in non-owner 403, with no data. The one
 * exception is `POST /api/owner-dashboard/ingest` (#210), which writes only and
 * is authenticated by signature in `owner-dashboard-ingest.ts`.
 * - `POST /api/owner-dashboard/refresh` (#211): owner-only, same-origin; runs one
 *   source group now instead of waiting for the cron.
 */
import { OWNER_DASHBOARD_API, validateSnapshot } from "./owner-dashboard.ts";
import { isOwner } from "./media-server.ts";
import { OWNER_DASHBOARD_INGEST_API, SNAPSHOT_KEY, ownerDashboardIngest } from "./owner-dashboard-ingest.ts";
import { REFRESH_GROUPS, refreshGroup, type RefreshEnv } from "./owner-dashboard-refresh.ts";

export { SNAPSHOT_KEY };

const PRIVATE_HEADERS = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: PRIVATE_HEADERS });

/** Answers `/api/owner-dashboard`; every response is private and uncached. */
/** Owner-only on-demand refresh of one source group (#211), for staging and for testing tokens. */
export const OWNER_DASHBOARD_REFRESH_API = `${OWNER_DASHBOARD_API}/refresh`;

/**
 * `POST /api/owner-dashboard/refresh` with `{ "group": "notion" | "github" | "cloudflare" }`.
 * Owner-only and same-origin; answers the run summary (request count and
 * per-section errors), never the data itself.
 */
async function refreshRequest(request: Request, url: URL, env: RefreshEnv): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Start a refresh with POST." }, 405);
  if (request.headers.get("Origin") !== url.origin) return json({ error: "Please start the refresh from this website." }, 403);
  const body = await request.json().catch(() => null) as { group?: unknown } | null;
  const group = REFRESH_GROUPS.find((name) => name === body?.group);
  if (!group) return json({ error: `Choose a group: ${REFRESH_GROUPS.join(", ")}.` }, 400);
  return json(await refreshGroup(group, env));
}

export async function ownerDashboardRequest(request: Request, env: RefreshEnv & { DASHBOARD_INGEST_SECRET?: string }): Promise<Response> {
  // Apps Script has no owner session; the ingest route proves itself with an HMAC signature instead (#210).
  if (new URL(request.url).pathname === OWNER_DASHBOARD_INGEST_API) return ownerDashboardIngest(request, env);
  if (!isOwner(request)) {
    return json({ error: "Only the portfolio owner can view the dashboard." }, request.headers.get("oai-authenticated-user-id") ? 403 : 401);
  }
  const url = new URL(request.url);
  if (url.pathname === OWNER_DASHBOARD_REFRESH_API) return refreshRequest(request, url, env);
  if (url.pathname !== OWNER_DASHBOARD_API) return json({ error: "Not found." }, 404);
  if (request.method !== "GET") return json({ error: "The dashboard is read-only." }, 405);
  if (!env.BUCKET) return json({ error: "Dashboard storage is unavailable." }, 503);
  const object = await env.BUCKET.get(SNAPSHOT_KEY);
  if (!object) return json({ snapshot: null });
  const raw = await object.json<unknown>().catch(() => undefined);
  const check = validateSnapshot(raw);
  if (!check.ok) return json({ error: `The stored dashboard snapshot is not readable: ${check.error}` }, 502);
  return json({ snapshot: check.snapshot });
}
