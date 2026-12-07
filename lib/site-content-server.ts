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
 * files or code. A draft avatar from the media library's Homepage folder is
 * published together with the homepage version that uses it; drafts from
 * project folders are refused. Restore never unpublishes media, and the
 * public page falls back to the built-in portrait if the photo is removed.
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

/**
 * Validates content read back from storage (a draft or a published version).
 * Unlike a save, a hidden post slug that is no longer a homepage post is
 * dropped rather than rejected, so renaming or removing a post cannot revert
 * the public homepage, block a restore, or stop the editor loading (#93).
 */
function readStored(content: unknown) {
  return validateHomepageContent(content, { stored: true });
}

/**
 * Returns a stored draft or version with its content cleaned by `readStored`,
 * so the editor starts from what would actually publish. A record that fails
 * even the lenient check is returned unchanged for the editor to report on save.
 */
function cleanStored<T extends { content: HomepageContent }>(record: T | null): T | null {
  if (!record) return null;
  const result = readStored(record.content);
  return result.ok ? { ...record, content: result.content } : record;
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

/** Media library folder whose draft images the homepage may publish (see lib/project-registry.ts). */
const HOMEPAGE_MEDIA_FOLDER = "homepage";

/** Fields of a media record that decide whether it can be the profile photo. */
type MediaRecord = { project?: string; published?: boolean; contentType?: string; kind?: string };
const isImageRecord = (record: MediaRecord) => (record.kind ? record.kind === "image" : (record.contentType || "").startsWith("image/"));

/**
 * Confirms a media library avatar still exists and is an image, then makes
 * sure visitors can load it. Built-in `/assets/` images need no check.
 *
 * Only drafts in the Homepage folder are published here. A draft from a
 * project folder is refused, because publishing it would also add it to that
 * project's public gallery; the owner publishes it there first.
 *
 * @returns A field error when the image cannot be used, otherwise null.
 */
async function prepareAvatar(bucket: R2Bucket, content: HomepageContent): Promise<HomepageFieldError | null> {
  const id = MEDIA_IMAGE_PATTERN.exec(content.avatar.src)?.[1];
  if (!id) return null;
  const meta = await bucket.get(mediaRecordKey(id));
  if (!meta) return { field: "avatar.src", message: "That profile photo was removed from the media library. Choose another." };
  const record = await meta.json<MediaRecord>();
  if (!isImageRecord(record)) return { field: "avatar.src", message: "Choose an image for the profile photo." };
  if (record.published) return null;
  if (record.project !== HOMEPAGE_MEDIA_FOLDER) {
    return { field: "avatar.src", message: "That image is an unpublished draft in a project folder. Publish it in Project assets first, or upload the photo here." };
  }
  const saved = await bucket.put(mediaRecordKey(id), JSON.stringify({ ...record, published: true }), { onlyIf: { etagMatches: meta.etag } });
  return saved ? null : { field: "avatar.src", message: "The profile photo changed elsewhere. Try again." };
}

/**
 * Returns content whose avatar visitors can load: a media library photo that
 * was later unpublished, deleted, or replaced by a non-image falls back to the
 * built-in portrait, so the live homepage never shows a broken image.
 */
async function withLoadableAvatar(bucket: R2Bucket, content: HomepageContent): Promise<HomepageContent> {
  const id = MEDIA_IMAGE_PATTERN.exec(content.avatar.src)?.[1];
  if (!id) return content;
  const record = await readJson<MediaRecord>(bucket, mediaRecordKey(id));
  return record?.published && isImageRecord(record) ? content : { ...content, avatar: DEFAULT_HOMEPAGE_CONTENT.avatar };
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
    return json({ draft: cleanStored(draft), published: cleanStored(published), versions, defaults: DEFAULT_HOMEPAGE_CONTENT });
  }

  if (request.method === "GET" && action === "preview") {
    const source = url.searchParams.get("source") === "published" ? "published" : "draft";
    const stored = source === "draft"
      ? (await readJson<HomepageDraft>(bucket, DRAFT_KEY))?.content
      : (await readJson<HomepageVersion>(bucket, PUBLISHED_KEY))?.content;
    const clean = stored ? readStored(stored) : null;
    // Unreadable stored content previews as saved, matching what the editor shows.
    const html = applyHomepageContent(context.homeHtml, clean?.ok ? clean.content : stored ?? DEFAULT_HOMEPAGE_CONTENT);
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
    const result = readStored(draft.content);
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
    const result = readStored(earlier.content);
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
 * content applied (and the built-in portrait if its photo can no longer be
 * served). Drafts are never read here. Hidden posts that no longer exist are
 * ignored (see `readStored`); any other storage or content problem falls back
 * to the built page, so an outage cannot take the homepage down.
 */
export async function publishedHomepage(env: Cloudflare.Env, homeHtml: string): Promise<string> {
  try {
    if (!env.BUCKET) return homeHtml;
    const published = await readJson<HomepageVersion>(env.BUCKET, PUBLISHED_KEY);
    if (!published) return homeHtml;
    const result = readStored(published.content);
    if (!result.ok) return homeHtml;
    return applyHomepageContent(homeHtml, await withLoadableAvatar(env.BUCKET, result.content));
  } catch {
    return homeHtml;
  }
}
