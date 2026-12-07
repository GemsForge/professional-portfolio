/**
 * Owner-only dashboard read API (#209).
 *
 * The dashboard snapshot is one R2 object, `owner/dashboard/snapshot.json`, in
 * the site's `BUCKET`. No public route reads the `owner/` prefix: media and
 * knowledge routes only read their own prefixes by id. Phase 1 fills the
 * object from Apps Script through the signed ingest endpoint (#210); later
 * phases fill it from the Worker itself (#211, #212). This module only reads.
 *
 * Route (owner-only, `private, no-store`, `noindex`):
 * - `GET /api/owner-dashboard` → `{ snapshot }`, or `{ snapshot: null }` before
 *   the first refresh. A stored object that fails validation is reported as an
 *   error instead of being shown, so a broken write never renders as zeros.
 *
 * Signed out answers 401 and a signed-in non-owner 403, with no data. The one
 * exception is `POST /api/owner-dashboard/ingest` (#210), which writes only and
 * is authenticated by signature in `owner-dashboard-ingest.ts`.
 */
import { OWNER_DASHBOARD_API, validateSnapshot } from "./owner-dashboard.ts";
import { isOwner } from "./media-server.ts";
import { OWNER_DASHBOARD_INGEST_API, SNAPSHOT_KEY, ownerDashboardIngest } from "./owner-dashboard-ingest.ts";

export { SNAPSHOT_KEY };

const PRIVATE_HEADERS = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: PRIVATE_HEADERS });

/** Answers `/api/owner-dashboard`; every response is private and uncached. */
export async function ownerDashboardRequest(request: Request, env: { BUCKET?: R2Bucket; DASHBOARD_INGEST_SECRET?: string }): Promise<Response> {
  // Apps Script has no owner session; the ingest route proves itself with an HMAC signature instead (#210).
  if (new URL(request.url).pathname === OWNER_DASHBOARD_INGEST_API) return ownerDashboardIngest(request, env);
  if (!isOwner(request)) {
    return json({ error: "Only the portfolio owner can view the dashboard." }, request.headers.get("oai-authenticated-user-id") ? 403 : 401);
  }
  const url = new URL(request.url);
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
