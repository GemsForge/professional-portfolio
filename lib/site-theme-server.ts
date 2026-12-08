/**
 * Owner-only site theme API (#238), following the #158/#168 versioned-document
 * pattern. R2 layout under `site-content/theme/`:
 * - `draft.json`: the owner's saved draft; never read on a public path.
 * - `published.json`: the theme visitors see.
 * - `versions/<versionId>.json`: one immutable record per publish or restore.
 *
 * Routes (owner-only, `private, no-store`, `noindex`; writes must be same-origin):
 * - `GET  /api/site-content/theme`          draft, published, history, defaults
 * - `PUT  /api/site-content/theme`          `{ content, baseSavedAt }` save the draft (409 if it changed elsewhere)
 * - `POST /api/site-content/theme/publish`  `{ savedAt }` publish that exact draft
 * - `POST /api/site-content/theme/restore`  `{ versionId, baseSavedAt }` publish an earlier version again
 * - `GET  /api/site-content/theme/preview?source=draft|published`  the real homepage with that theme
 *
 * Visitors read only `published.json` through `publishedSiteTheme`, which
 * falls back to the default theme on any storage or validation problem.
 */
import { DEFAULT_SITE_THEME, DEFAULT_SITE_THEME_CONTENT, SITE_THEME_API, applySiteTheme, validateSiteThemeContent, type SiteThemeContent, type SiteThemeId } from "./site-theme.ts";
import { isOwner } from "./media-server.ts";
import { draftUnchanged, nextSavedAt, publishedHomepage } from "./site-content-server.ts";

const PREFIX = "site-content/theme/";
const DRAFT_KEY = `${PREFIX}draft.json`;
const PUBLISHED_KEY = `${PREFIX}published.json`;
const VERSION_PREFIX = `${PREFIX}versions/`;
const VERSION_ID = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-[a-f0-9]{8}$/;
const HISTORY_LIMIT = 20;
const PRIVATE_HEADERS = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };

export interface SiteThemeDraft { content: SiteThemeContent; savedAt: string }
export interface SiteThemeVersion { versionId: string; publishedAt: string; content: SiteThemeContent; restoredFrom?: string }

const DRAFT_CHANGED = "The theme draft changed in another window. Reload to see it before saving.";
const RESTORED_DRAFT_KEPT = "Restored and published. Visitors now see that theme, but the theme draft changed in another window while restoring, so that newer draft was kept.";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: PRIVATE_HEADERS });

async function readJson<T>(bucket: R2Bucket, key: string): Promise<T | null> {
  const object = await bucket.get(key);
  return object ? object.json<T>() : null;
}

async function history(bucket: R2Bucket): Promise<SiteThemeVersion[]> {
  const keys: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix: VERSION_PREFIX, cursor });
    keys.push(...page.objects.map((object) => object.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  const versions = await Promise.all(keys.sort().reverse().slice(0, HISTORY_LIMIT).map((key) => readJson<SiteThemeVersion>(bucket, key)));
  return versions.filter((version) => version !== null) as SiteThemeVersion[];
}

/** Writes an immutable version, then makes it live and clears this isolate's cached theme. */
async function publish(bucket: R2Bucket, content: SiteThemeContent, restoredFrom?: string): Promise<SiteThemeVersion> {
  const now = new Date();
  const versionId = `${now.toISOString().replace(/[:.]/g, "-")}-${crypto.randomUUID().slice(0, 8)}`;
  const version: SiteThemeVersion = { versionId, publishedAt: now.toISOString(), content, ...(restoredFrom ? { restoredFrom } : {}) };
  const body = JSON.stringify(version);
  await bucket.put(`${VERSION_PREFIX}${versionId}.json`, body);
  await bucket.put(PUBLISHED_KEY, body);
  cached = null;
  return version;
}

/** Context the worker passes in: the built homepage, used for the preview. */
export interface SiteThemeContext { homeHtml: string }

/** Handles every `/api/site-content/theme` request; see the module comment. */
export async function siteThemeRequest(request: Request, env: Cloudflare.Env, context: SiteThemeContext): Promise<Response> {
  const bucket = env.BUCKET;
  if (!bucket) return json({ error: "Site content storage is unavailable." }, 503);
  if (!isOwner(request)) {
    return json({ error: "Only the portfolio owner can view or change the site theme." }, request.headers.get("oai-authenticated-user-id") ? 403 : 401);
  }
  const url = new URL(request.url);
  const action = url.pathname.slice(SITE_THEME_API.length).replace(/^\//, "");

  if (request.method === "GET" && action === "") {
    const [draft, published, versions] = await Promise.all([
      readJson<SiteThemeDraft>(bucket, DRAFT_KEY), readJson<SiteThemeVersion>(bucket, PUBLISHED_KEY), history(bucket),
    ]);
    return json({ draft, published, versions, defaults: DEFAULT_SITE_THEME_CONTENT });
  }
  if (request.method === "GET" && action === "preview") {
    const source = url.searchParams.get("source") === "published" ? "published" : "draft";
    const stored = source === "draft" ? (await readJson<SiteThemeDraft>(bucket, DRAFT_KEY))?.content : (await readJson<SiteThemeVersion>(bucket, PUBLISHED_KEY))?.content;
    const checked = validateSiteThemeContent(stored ?? DEFAULT_SITE_THEME_CONTENT);
    // The preview shows the homepage visitors get today, with only the theme swapped.
    const home = await publishedHomepage(env, context.homeHtml);
    const html = applySiteTheme(home, checked.ok ? checked.content.theme : DEFAULT_SITE_THEME);
    return new Response(html, { headers: { ...PRIVATE_HEADERS, "Content-Type": "text/html; charset=utf-8" } });
  }

  if (request.headers.get("Origin") !== url.origin) return json({ error: "Please submit from this website." }, 403);
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return json({ error: "Send the request as JSON." }, 400);

  if (request.method === "PUT" && action === "") {
    const result = validateSiteThemeContent(body.content);
    if (!result.ok) return json({ error: "Choose a supported theme and try again.", errors: result.errors }, 422);
    const object = await bucket.get(DRAFT_KEY);
    const currentSavedAt = object ? (await object.json<SiteThemeDraft>()).savedAt : null;
    if (currentSavedAt !== (body.baseSavedAt ?? null)) return json({ error: DRAFT_CHANGED }, 409);
    const draft: SiteThemeDraft = { content: result.content, savedAt: nextSavedAt(currentSavedAt) };
    const written = await bucket.put(DRAFT_KEY, JSON.stringify(draft), { onlyIf: draftUnchanged(object) });
    if (!written) return json({ error: DRAFT_CHANGED }, 409);
    return json({ saved: true, draft });
  }
  if (request.method === "POST" && action === "publish") {
    const draft = await readJson<SiteThemeDraft>(bucket, DRAFT_KEY);
    if (!draft) return json({ error: "Save a draft before publishing." }, 409);
    if (draft.savedAt !== body.savedAt) return json({ error: "The draft changed since you reviewed it. Reload and preview it again." }, 409);
    const result = validateSiteThemeContent(draft.content);
    if (!result.ok) return json({ error: "The saved draft is not valid.", errors: result.errors }, 422);
    return json({ published: await publish(bucket, result.content) });
  }
  if (request.method === "POST" && action === "restore") {
    const versionId = typeof body.versionId === "string" ? body.versionId : "";
    if (!VERSION_ID.test(versionId)) return json({ error: "Choose a version to restore." }, 400);
    const object = await bucket.get(DRAFT_KEY);
    const currentSavedAt = object ? (await object.json<SiteThemeDraft>()).savedAt : null;
    if (currentSavedAt !== (body.baseSavedAt ?? null)) return json({ error: DRAFT_CHANGED }, 409);
    const old = await readJson<SiteThemeVersion>(bucket, `${VERSION_PREFIX}${versionId}.json`);
    if (!old) return json({ error: "That version no longer exists." }, 404);
    const result = validateSiteThemeContent(old.content);
    if (!result.ok) return json({ error: "That version is no longer valid.", errors: result.errors }, 422);
    const published = await publish(bucket, result.content, versionId);
    const draft: SiteThemeDraft = { content: result.content, savedAt: nextSavedAt(currentSavedAt, Date.parse(published.publishedAt)) };
    const written = await bucket.put(DRAFT_KEY, JSON.stringify(draft), { onlyIf: draftUnchanged(object) });
    if (!written) return json({ published, draft: null, draftChanged: true, warning: RESTORED_DRAFT_KEPT });
    return json({ published, draft });
  }
  return json({ error: "Method not allowed." }, 405);
}

/** How long one worker isolate reuses the published theme before reading R2 again. */
export const SITE_THEME_CACHE_MS = 30_000;
let cached: { theme: SiteThemeId; at: number } | null = null;

/**
 * The theme visitors get. Read from `published.json` at most once per
 * `SITE_THEME_CACHE_MS` per isolate, so a publish reaches every visitor within
 * about 30 seconds without an R2 read on every page view. Drafts are never
 * read here, and any storage or validation problem returns the default theme.
 */
export async function publishedSiteTheme(env: Cloudflare.Env, now = Date.now()): Promise<SiteThemeId> {
  if (cached && now - cached.at < SITE_THEME_CACHE_MS) return cached.theme;
  let theme: SiteThemeId = DEFAULT_SITE_THEME;
  try {
    const published = env.BUCKET ? await readJson<SiteThemeVersion>(env.BUCKET, PUBLISHED_KEY) : null;
    const result = validateSiteThemeContent(published?.content ?? DEFAULT_SITE_THEME_CONTENT);
    if (result.ok) theme = result.content.theme;
  } catch {
    theme = DEFAULT_SITE_THEME;
  }
  cached = { theme, at: now };
  return theme;
}

/** Test hook: forgets the cached published theme. */
export function resetSiteThemeCache(): void {
  cached = null;
}
