/**
 * Owner-only profile API (#238), stored once in R2 at `studio/profile.json`.
 * Visitors never read it: page editors copy its values into their own drafts,
 * which go live only when that page is published.
 *
 * Routes (owner-only, `private, no-store`, `noindex`; writes must be same-origin):
 * - `GET /api/studio/profile`  `{ profile }` (null until first saved)
 * - `PUT /api/studio/profile`  `{ profile }` validate and save
 */
import { OWNER_PROFILE_API, validateOwnerProfile, type OwnerProfile } from "./owner-profile.ts";
import { isOwner } from "./media-server.ts";

const KEY = "studio/profile.json";
const PRIVATE_HEADERS = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: PRIVATE_HEADERS });

/** Stored form of the owner profile. */
export interface OwnerProfileRecord { profile: OwnerProfile; savedAt: string }

/** The saved profile, or null when none is saved or the stored copy no longer validates. */
export async function savedOwnerProfile(env: Cloudflare.Env): Promise<OwnerProfileRecord | null> {
  const object = env.BUCKET ? await env.BUCKET.get(KEY) : null;
  if (!object) return null;
  const record = await object.json<OwnerProfileRecord>().catch(() => null);
  const result = validateOwnerProfile(record?.profile);
  return result.ok && record ? { profile: result.profile, savedAt: record.savedAt } : null;
}

/** Handles every `/api/studio/profile` request; see the module comment. */
export async function ownerProfileRequest(request: Request, env: Cloudflare.Env): Promise<Response> {
  const bucket = env.BUCKET;
  if (!bucket) return json({ error: "Studio storage is unavailable." }, 503);
  if (!isOwner(request)) {
    return json({ error: "Only the portfolio owner can view or change the profile." }, request.headers.get("oai-authenticated-user-id") ? 403 : 401);
  }
  const url = new URL(request.url);
  if (url.pathname !== OWNER_PROFILE_API) return json({ error: "Not found." }, 404);
  if (request.method === "GET") {
    const record = await savedOwnerProfile(env);
    return json({ profile: record?.profile ?? null, savedAt: record?.savedAt ?? null });
  }
  if (request.method !== "PUT") return json({ error: "Method not allowed." }, 405);
  if (request.headers.get("Origin") !== url.origin) return json({ error: "Please submit from this website." }, 403);
  const body = await request.json().catch(() => null) as { profile?: unknown } | null;
  const result = validateOwnerProfile(body?.profile);
  if (!result.ok) return json({ error: "Fix the highlighted fields and try again.", errors: result.errors }, 422);
  const record: OwnerProfileRecord = { profile: result.profile, savedAt: new Date().toISOString() };
  await bucket.put(KEY, JSON.stringify(record));
  return json({ saved: true, ...record });
}
