/**
 * Studio theme (#238): the palette GemsForge Studio uses, stored once in R2
 * at `studio/theme.json` so it follows the owner across devices. Portfolio
 * pages keep the built-in look; the Dev Wiki follows it through a public,
 * read-only route that shares only the theme name (#308).
 *
 * Owner routes (`private, no-store`, `noindex`; writes must be same-origin):
 * - `GET /api/studio/theme`  `{ theme, defaults }`
 * - `PUT /api/studio/theme`  `{ theme }` save and apply at once (no draft: the theme name is the only public part)
 *
 * Public route (`public, max-age=60`, CORS for allowed Dev Wiki origins only):
 * - `GET /api/public/site-theme`  `{ theme }`
 */
import { DEFAULT_SITE_THEME, STUDIO_THEME_API, validateSiteThemeContent, type SiteThemeId } from "./site-theme.ts";
import { isOwner } from "./media-server.ts";

const KEY = "studio/theme.json";
const PRIVATE_HEADERS = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: PRIVATE_HEADERS });

/** Stored form of the Studio theme. */
export interface StudioThemeRecord { theme: SiteThemeId; savedAt: string }

/**
 * The saved Studio theme, read from R2 on every Studio page and every public
 * `/api/public/site-theme` request. The Worker keeps no cache, so a change
 * shows on the next Studio page; Dev Wiki browsers may keep the old name for
 * up to 60 seconds (`max-age=60`). Any storage or validation problem returns
 * the default theme.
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

/** Public, read-only address of the Studio theme name (#308). */
export const PUBLIC_SITE_THEME_API = "/api/public/site-theme";

/** Local Dev Wiki dev servers (GemsForge/dev-wiki-api `npm run dev`), always allowed. */
const LOCAL_DEV_WIKI_ORIGINS = ["http://localhost:5174", "http://127.0.0.1:5174"];

/**
 * Origins allowed to read the theme cross-origin: the local Dev Wiki servers
 * plus the comma-separated `DEV_WIKI_ORIGINS` Worker variable (the deployed
 * Dev Wiki's origin is added there, not in code).
 */
export function allowedSiteThemeOrigins(env: Cloudflare.Env): string[] {
  const configured = String((env as { DEV_WIKI_ORIGINS?: unknown }).DEV_WIKI_ORIGINS ?? "")
    .split(",").map(normalizedOrigin).filter((origin): origin is string => origin !== null);
  return [...LOCAL_DEV_WIKI_ORIGINS, ...configured];
}

/**
 * The browser `Origin` form of a configured entry (`https://host[:port]`), so
 * a trailing slash or path in `DEV_WIKI_ORIGINS` still matches. Entries that
 * are not http(s) URLs are ignored rather than failing the request.
 */
function normalizedOrigin(entry: string): string | null {
  const value = entry.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
  } catch {
    return null;
  }
}

/**
 * Handles `GET`/`OPTIONS /api/public/site-theme` (#308): shares only the
 * Studio theme's name, `{ theme }`, so the Dev Wiki (GemsForge/dev-wiki-api#99)
 * can follow the owner's one picker. Nothing else from the stored record is
 * returned, and changing the theme still goes through the owner-only
 * `/api/studio/theme`. CORS is granted only to allowed Dev Wiki origins;
 * other browsers' cross-origin reads are refused by the missing header.
 */
export async function publicSiteThemeRequest(request: Request, env: Cloudflare.Env): Promise<Response> {
  const origin = request.headers.get("Origin");
  const headers: Record<string, string> = { "Cache-Control": "public, max-age=60", "Vary": "Origin", "X-Robots-Tag": "noindex, nofollow" };
  if (origin && allowedSiteThemeOrigins(env).includes(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Methods"] = "GET, OPTIONS";
  }
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method !== "GET") return Response.json({ error: "Method not allowed." }, { status: 405, headers: { ...headers, Allow: "GET, OPTIONS" } });
  return Response.json({ theme: await savedStudioTheme(env) }, { headers });
}
