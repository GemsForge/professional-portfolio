/**
 * Owner-only homepage content API and public homepage rendering (#158).
 *
 * Storage lives in the existing R2 `BUCKET` under `site-content/homepage/`:
 * - `draft.json`: the owner's saved draft. Never served to visitors.
 * - `versions/<versionId>.json`: one immutable record per publish or restore.
 * - `published.json`: a copy of the version visitors see.
 *
 * Publishing never happens on save. Restoring copies an earlier version into a
 * new version (and the draft); it changes only homepage content, never media
 * files or code. A media library avatar is published together with the
 * homepage version that uses it, and is never unpublished by a restore.
 *
 * Routes (all owner-only; writes also require a same-origin request):
 * - `GET    /api/site-content/homepage`          draft, published version, history, defaults
 * - `PUT    /api/site-content/homepage`          save the draft `{ content }`
 * - `POST   /api/site-content/homepage/publish`  publish the saved draft
 * - `POST   /api/site-content/homepage/restore`  publish `{ versionId }` again
 * - `GET    /api/site-content/homepage/preview?source=draft|published`  the real homepage with that content
 */
import { isOwner } from "./media-server.ts";
import {
  DEFAULT_HOMEPAGE_CONTENT,
  MEDIA_IMAGE_PATTERN,
  applyHomepageContent,
  validateHomepageContent,
  SITE_CONTENT_API,
  type HomepageContent,
  type HomepageDraft,
  type HomepageFieldError,
  type HomepageVersion,
} from "./homepage-content.ts";

export { SITE_CONTENT_API } from "./homepage-content.ts";

const PREFIX = "site-content/homepage/";
const DRAFT_KEY = `${PREFIX}draft.json`;
const PUBLISHED_KEY = `${PREFIX}published.json`;
const VERSION_PREFIX = `${PREFIX}versions/`;
/** Version ids sort by publish time: `2026-12-07T15-04-05-123Z-1a2b3c4d`. */
const VERSION_ID = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-[a-f0-9]{8}$/;
/** How many earlier versions the editor lists for restore. */
const HISTORY_LIMIT = 20;
/** Media records written by `lib/media-server.ts`. */
const mediaRecordKey = (id: string) => `portfolio/records/${id}.json`;

/** Context the worker supplies: the built homepage HTML that previews render into. */
export interface SiteContentContext {
  homeHtml: string;
}

const PRIVATE_HEADERS = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };
function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: PRIVATE_HEADERS });
}
function invalid(errors: HomepageFieldError[]) {
  return json({ error: "Fix the highlighted fields and try again.", errors }, 400);
}
async function readJson<T>(bucket: R2Bucket, key: string): Promise<T | null> {
  const object = await bucket.get(key);
  return object ? object.json<T>() : null;
}

/** Newest-first list of published versions, without their content. */
async function history(bucket: R2Bucket) {
  const keys: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix: VERSION_PREFIX, cursor });
    keys.push(...page.objects.map((object) => object.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  const recent = keys.sort().reverse().slice(0, HISTORY_LIMIT);
  const versions = await Promise.all(recent.map((key) => readJson<HomepageVersion>(bucket, key)));
  return versions
    .filter((version): version is HomepageVersion => !!version)
    .map(({ versionId, publishedAt, restoredFrom, content }) => ({ versionId, publishedAt, restoredFrom, name: content.name }));
}

/**
 * Confirms a media library avatar still exists and is an image, then publishes
 * it so visitors can load it. Built-in `/assets/` images need no check.
 *
 * @returns A field error when the image is missing or not an image, otherwise null.
 */
async function prepareAvatar(bucket: R2Bucket, content: HomepageContent): Promise<HomepageFieldError | null> {
  const id = MEDIA_IMAGE_PATTERN.exec(content.avatar.src)?.[1];
  if (!id) return null;
  const meta = await bucket.get(mediaRecordKey(id));
  if (!meta) return { field: "avatar.src", message: "That profile photo was removed from the media library. Choose another." };
  const record = await meta.json<{ published?: boolean; contentType?: string; kind?: string }>();
  const isImage = record.kind ? record.kind === "image" : (record.contentType || "").startsWith("image/");
  if (!isImage) return { field: "avatar.src", message: "Choose an image for the profile photo." };
  if (!record.published) {
    const saved = await bucket.put(mediaRecordKey(id), JSON.stringify({ ...record, published: true }), { onlyIf: { etagMatches: meta.etag } });
    if (!saved) return { field: "avatar.src", message: "The profile photo changed elsewhere. Try again." };
  }
  return null;
}

/** Writes a new version and makes it the published homepage. */
async function publish(bucket: R2Bucket, content: HomepageContent, restoredFrom?: string): Promise<HomepageVersion> {
  const now = new Date();
  const versionId = `${now.toISOString().replace(/[:.]/g, "-")}-${crypto.randomUUID().slice(0, 8)}`;
  const version: HomepageVersion = { versionId, publishedAt: now.toISOString(), content, ...(restoredFrom ? { restoredFrom } : {}) };
  const body = JSON.stringify(version);
  await bucket.put(`${VERSION_PREFIX}${versionId}.json`, body);
  await bucket.put(PUBLISHED_KEY, body);
  return version;
}

/** Handles every `/api/site-content/homepage` request; see the module comment for routes. */
export async function siteContentRequest(request: Request, env: Cloudflare.Env, context: SiteContentContext): Promise<Response> {
  const bucket = env.BUCKET;
  if (!bucket) return json({ error: "Site content storage is unavailable." }, 503);
  if (!isOwner(request)) {
    return json({ error: "Only the portfolio owner can view or change site content." }, request.headers.get("oai-authenticated-user-id") ? 403 : 401);
  }
  const url = new URL(request.url);
  const action = url.pathname.slice(SITE_CONTENT_API.length).replace(/^\//, "");

  if (request.method === "GET" && action === "") {
    const [draft, published, versions] = await Promise.all([
      readJson<HomepageDraft>(bucket, DRAFT_KEY),
      readJson<HomepageVersion>(bucket, PUBLISHED_KEY),
      history(bucket),
    ]);
    return json({ draft, published, versions, defaults: DEFAULT_HOMEPAGE_CONTENT });
  }

  if (request.method === "GET" && action === "preview") {
    const source = url.searchParams.get("source") === "published" ? "published" : "draft";
    const stored = source === "draft"
      ? (await readJson<HomepageDraft>(bucket, DRAFT_KEY))?.content
      : (await readJson<HomepageVersion>(bucket, PUBLISHED_KEY))?.content;
    const html = applyHomepageContent(context.homeHtml, stored ?? DEFAULT_HOMEPAGE_CONTENT);
    // Previews may only be framed by the studio editor on this site.
    return new Response(html, {
      headers: { ...PRIVATE_HEADERS, "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "frame-ancestors 'self'" },
    });
  }

  if (request.headers.get("Origin") !== url.origin) return json({ error: "Please submit from this website." }, 403);

  if (request.method === "PUT" && action === "") {
    const body = await request.json().catch(() => null) as { content?: unknown } | null;
    const result = validateHomepageContent(body?.content);
    if (!result.ok) return invalid(result.errors);
    const draft: HomepageDraft = { content: result.content, savedAt: new Date().toISOString() };
    await bucket.put(DRAFT_KEY, JSON.stringify(draft));
    return json({ saved: true, draft });
  }

  if (request.method === "POST" && action === "publish") {
    const draft = await readJson<HomepageDraft>(bucket, DRAFT_KEY);
    if (!draft) return json({ error: "Save a draft before publishing." }, 409);
    const result = validateHomepageContent(draft.content);
    if (!result.ok) return invalid(result.errors);
    const avatarError = await prepareAvatar(bucket, result.content);
    if (avatarError) return invalid([avatarError]);
    return json({ published: await publish(bucket, result.content) });
  }

  if (request.method === "POST" && action === "restore") {
    const body = await request.json().catch(() => null) as { versionId?: unknown } | null;
    const versionId = typeof body?.versionId === "string" ? body.versionId : "";
    if (!VERSION_ID.test(versionId)) return json({ error: "Choose a version to restore." }, 400);
    const earlier = await readJson<HomepageVersion>(bucket, `${VERSION_PREFIX}${versionId}.json`);
    if (!earlier) return json({ error: "That version no longer exists." }, 404);
    const result = validateHomepageContent(earlier.content);
    if (!result.ok) return invalid(result.errors);
    const avatarError = await prepareAvatar(bucket, result.content);
    if (avatarError) return invalid([avatarError]);
    const published = await publish(bucket, result.content, versionId);
    // The draft follows the restore so the editor shows what is now live.
    const draft: HomepageDraft = { content: result.content, savedAt: published.publishedAt };
    await bucket.put(DRAFT_KEY, JSON.stringify(draft));
    return json({ published, draft });
  }

  return json({ error: "Method not allowed." }, 405);
}

/**
 * The homepage HTML visitors receive: the built page with the published
 * content applied. Drafts are never read here. Any storage or content problem
 * falls back to the built page, so an outage cannot take the homepage down.
 */
export async function publishedHomepage(env: Cloudflare.Env, homeHtml: string): Promise<string> {
  try {
    if (!env.BUCKET) return homeHtml;
    const published = await readJson<HomepageVersion>(env.BUCKET, PUBLISHED_KEY);
    if (!published) return homeHtml;
    const result = validateHomepageContent(published.content);
    return result.ok ? applyHomepageContent(homeHtml, result.content) : homeHtml;
  } catch {
    return homeHtml;
  }
}
