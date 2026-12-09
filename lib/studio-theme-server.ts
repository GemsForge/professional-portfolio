/**
 * Owner-only Studio theme (#238): the palette GemsForge Studio uses, stored
 * once in R2 at `studio/theme.json` so it follows the owner across devices.
 * Visitors never read it; public pages keep the built-in look.
 *
 * Routes (owner-only, `private, no-store`, `noindex`; writes must be same-origin):
 * - `GET /api/studio/theme`  `{ theme, defaults }`
 * - `PUT /api/studio/theme`  `{ theme }` save and apply at once (no draft: only the owner sees it)
 */
import { DEFAULT_SITE_THEME, STUDIO_THEME_API, validateSiteThemeContent, type SiteThemeId } from "./site-theme.ts";
import { isOwner } from "./media-server.ts";

const KEY = "studio/theme.json";
const PRIVATE_HEADERS = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: PRIVATE_HEADERS });

/** Stored form of the Studio theme. */
export interface StudioThemeRecord { theme: SiteThemeId; savedAt: string }

/**
 * The saved Studio theme, read on every Studio page (owner traffic only, so
 * there is no cache and a change shows on the next page). Any storage or
 * validation problem returns the default theme.
 */
export async function savedStudioTheme(env: Cloudflare.Env): Promise<SiteThemeId> {
  try {
    const object = env.BUCKET ? await env.BUCKET.get(KEY) : null;
    if (!object) return DEFAULT_SITE_THEME;
    const record = await object.json<StudioThemeRecord>();
    const result = validateSiteThemeContent({ theme: record?.theme });
    return result.ok ? result.content.theme : DEFAULT_SITE_THEME;
  } catch {
    return DEFAULT_SITE_THEME;
  }
}

/** Handles every `/api/studio/theme` request; see the module comment. */
export async function studioThemeRequest(request: Request, env: Cloudflare.Env): Promise<Response> {
  const bucket = env.BUCKET;
  if (!bucket) return json({ error: "Studio storage is unavailable." }, 503);
  if (!isOwner(request)) {
    return json({ error: "Only the portfolio owner can view or change the Studio theme." }, request.headers.get("oai-authenticated-user-id") ? 403 : 401);
  }
  const url = new URL(request.url);
  if (url.pathname !== STUDIO_THEME_API) return json({ error: "Not found." }, 404);
  if (request.method === "GET") return json({ theme: await savedStudioTheme(env), defaults: { theme: DEFAULT_SITE_THEME } });
  if (request.method !== "PUT") return json({ error: "Method not allowed." }, 405);
  if (request.headers.get("Origin") !== url.origin) return json({ error: "Please submit from this website." }, 403);
  const body = await request.json().catch(() => null);
  const result = validateSiteThemeContent(body);
  if (!result.ok) return json({ error: "Choose a supported theme and try again.", errors: result.errors }, 422);
  const record: StudioThemeRecord = { theme: result.content.theme, savedAt: new Date().toISOString() };
  await bucket.put(KEY, JSON.stringify(record));
  return json({ saved: true, ...record });
}
