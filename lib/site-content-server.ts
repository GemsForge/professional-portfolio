import { contentOwner } from "./content-audit.ts";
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
 * - `PUT    /api/site-content/homepage`          save the draft `{ content, baseSavedAt }` (409 if it changed elsewhere)
 * - `POST   /api/site-content/homepage/publish`  publish the saved draft `{ savedAt }` (required; 409 if missing or stale); unchanged content is not republished
 * - `POST   /api/site-content/homepage/restore`  publish `{ versionId, baseSavedAt }` again (409 if the draft changed elsewhere
 *   before publishing; `draftChanged: true` with a warning if it changed while publishing, when the draft is left alone)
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

/** Shown when the draft was saved, published, or restored elsewhere since the editor loaded it. */
const DRAFT_CHANGED = "The draft changed in another tab or window. Copy any edits you want to keep, then reload to see the latest draft.";
/**
 * Shown when a restore published its version but a draft saved elsewhere while
 * it ran was kept instead of being replaced by the restored content.
 */
const RESTORED_DRAFT_KEPT = "Restored and published. Visitors now see that version, but the draft changed in another tab or window while restoring, so that newer draft was kept.";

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
 * Content promotion (#164) uses it to compare imported and published content.
 */
export function readStored(content: unknown) {
  return validateHomepageContent(content, { stored: true });
}

/**
 * Returns a stored draft or version with its content cleaned by `readStored`,
 * so the editor starts from what would actually publish. A record that fails
 * even the lenient check is returned unchanged for the editor to report on save.
 */
function cleanStored<T extends { content: HomepageContent }>(record: T | null): T | null {
  if (!record || ("unpublished" in record && record.unpublished)) return null;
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
    .map(({ versionId, publishedAt, restoredFrom }) => ({ versionId, publishedAt, restoredFrom }));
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
  const withAvatar = (await avatarLoadable(bucket, content)) ? content : { ...content, avatar: DEFAULT_HOMEPAGE_CONTENT.avatar };
  // A highlight circle whose media image can no longer load shows its icon instead (#235).
  const circles = await Promise.all(withAvatar.circles.map(async (circle) =>
    circle.cover === "image" && !(await mediaImageLoadable(bucket, circle.image)) ? { ...circle, cover: "icon" as const } : circle));
  return { ...withAvatar, circles };
}

/** True for a built-in `/assets/` image, or a media library image that exists, is an image, and is published. */
async function mediaImageLoadable(bucket: R2Bucket, src: string): Promise<boolean> {
  const id = MEDIA_IMAGE_PATTERN.exec(src)?.[1];
  if (!id) return true;
  const record = await readJson<MediaRecord>(bucket, mediaRecordKey(id));
  return !!record?.published && isImageRecord(record);
}

/**
 * Highlight circle covers from the media library must already be published
 * images (#235): unlike the profile photo, publishing the homepage never
 * publishes a circle's image, so a private draft cannot appear broken.
 *
 * @returns One field error per circle whose image visitors could not load.
 */
async function circleImageErrors(bucket: R2Bucket, content: HomepageContent): Promise<HomepageFieldError[]> {
  const checks = await Promise.all(content.circles.map(async (circle, index) =>
    circle.cover === "image" && !(await mediaImageLoadable(bucket, circle.image))
      ? { field: `circles.${index}.image`, message: `Circle ${index + 1}: that image is missing or not published. Publish it in Project assets, or choose another.` }
      : null));
  return checks.filter((error): error is HomepageFieldError => !!error);
}

/**
 * True when visitors can load the content's photo: a built-in `/assets/` image,
 * or a media library image that still exists, is an image, and is published.
 */
async function avatarLoadable(bucket: R2Bucket, content: HomepageContent): Promise<boolean> {
  const id = MEDIA_IMAGE_PATTERN.exec(content.avatar.src)?.[1];
  if (!id) return true;
  const record = await readJson<MediaRecord>(bucket, mediaRecordKey(id));
  return !!record?.published && isImageRecord(record);
}

/**
 * How long one Worker isolate reuses the published homepage content before
 * reading R2 again. Publishing or restoring clears it at once in the isolate
 * that handled the request; other isolates pick up the change within this
 * window, and a photo unpublished in Project assets falls back within it too.
 */
export const PUBLISHED_CACHE_MS = 30_000;
/** Published content (null when nothing is published) per bucket, with the time it was read. */
const publishedCache = new WeakMap<R2Bucket, { at: number; content: HomepageContent | null }>();
/**
 * Bumped by every `publish()` in this isolate. `publishedHomepage` caches what
 * it read only if no publish happened during the read, so a read that started
 * before a publish cannot store the old content as fresh.
 */
let publishGeneration = 0;

/**
 * R2 write condition that the draft is still the one just read: the same etag,
 * or still absent (`If-None-Match: *`) when there was none, so two first saves
 * cannot both succeed. Also used by content promotion imports (#164), which
 * replace the same draft, and by the booking draft (`lib/booking-server.ts`).
 */
export function draftUnchanged(current: R2Object | null): R2Conditional | Headers {
  return current ? { etagMatches: current.etag } : new Headers({ "If-None-Match": "*" });
}

/**
 * A savedAt for the next draft that is always later than the previous one, even
 * within the same millisecond, because the editor uses it to tell drafts apart.
 * Content promotion imports (#164) and the booking draft (`lib/booking-server.ts`)
 * use it too, so a stale editor tab cannot match a newer draft's savedAt.
 */
export function nextSavedAt(previous: string | null, now = Date.now()): string {
  const last = previous ? Date.parse(previous) : NaN;
  return new Date(Number.isNaN(last) ? now : Math.max(now, last + 1)).toISOString();
}

/** Writes a new version and makes it the published homepage. */
async function publish(bucket: R2Bucket, content: HomepageContent, updatedBy: string, restoredFrom?: string): Promise<HomepageVersion> {
  const now = new Date();
  const versionId = `${now.toISOString().replace(/[:.]/g, "-")}-${crypto.randomUUID().slice(0, 8)}`;
  const version: HomepageVersion = { versionId, publishedAt: now.toISOString(), content, updatedBy, ...(restoredFrom ? { restoredFrom } : {}) };
  const body = JSON.stringify(version);
  await bucket.put(`${VERSION_PREFIX}${versionId}.json`, body);
  await bucket.put(PUBLISHED_KEY, body);
  publishGeneration += 1;
  publishedCache.delete(bucket);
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
      : await publishedHomepageContent(bucket);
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
    const body = await request.json().catch(() => null) as { content?: unknown; baseSavedAt?: unknown } | null;
    const result = validateHomepageContent(body?.content);
    if (!result.ok) return invalid(result.errors);
    // The editor sends the savedAt of the draft it started from (null for none),
    // so a save made in another tab or window is not silently overwritten.
    const current = await bucket.get(DRAFT_KEY);
    const currentSavedAt = current ? (await current.json<HomepageDraft>()).savedAt : null;
    if ((body?.baseSavedAt ?? null) !== currentSavedAt) return json({ error: DRAFT_CHANGED }, 409);
    const draft: HomepageDraft = { content: result.content, savedAt: nextSavedAt(currentSavedAt), updatedBy: contentOwner(request) };
    const saved = await bucket.put(DRAFT_KEY, JSON.stringify(draft), { onlyIf: draftUnchanged(current) });
    if (!saved) return json({ error: DRAFT_CHANGED }, 409);
    return json({ saved: true, draft });
  }

  if (request.method === "POST" && action === "publish") {
    const body = await request.json().catch(() => null) as { savedAt?: unknown } | null;
    const draft = await readJson<HomepageDraft>(bucket, DRAFT_KEY);
    if (!draft) return json({ error: "Save a draft before publishing." }, 409);
    // Publish only the draft the owner is looking at, never one saved in another tab since.
    // `savedAt` is required, like `baseSavedAt` on save and restore: a request that leaves
    // it out (for example from an editor bundle older than this check) is refused, not trusted.
    if (typeof body?.savedAt !== "string" || body.savedAt !== draft.savedAt) return json({ error: DRAFT_CHANGED }, 409);
    const result = readStored(draft.content);
    if (!result.ok) return invalid(result.errors);
    const live = await readJson<HomepageVersion>(bucket, PUBLISHED_KEY);
    // Publishing what is already live would only add an identical version to the history,
    // unless its photo has since been unpublished: publishing again makes it visible again.
    const sameAsLive = JSON.stringify(result.content) === JSON.stringify(live?.content ?? DEFAULT_HOMEPAGE_CONTENT);
    if (!live?.unpublished && sameAsLive && (await avatarLoadable(bucket, result.content))) {
      return json({ published: live, unchanged: true });
    }
    const circleErrors = await circleImageErrors(bucket, result.content);
    if (circleErrors.length) return invalid(circleErrors);
    const avatarError = await prepareAvatar(bucket, result.content);
    if (avatarError) return invalid([avatarError]);
    return json({ published: await publish(bucket, result.content, contentOwner(request)) });
  }

  if (request.method === "POST" && action === "unpublish") {
    const body = await request.json().catch(() => null) as { versionId?: unknown } | null;
    const current = await bucket.get(PUBLISHED_KEY);
    const live = current ? await current.json<HomepageVersion>() : null;
    if (!current || !live || live.unpublished || body?.versionId !== live.versionId) return json({ error: "The published homepage changed. Reload and try again." }, 409);
    // Keep the draft and version history. A tombstone restores the built-in page.
    const saved = await bucket.put(PUBLISHED_KEY, JSON.stringify({ ...live, unpublished: true, updatedAt: new Date().toISOString(), updatedBy: contentOwner(request) }), { onlyIf: draftUnchanged(current) });
    if (!saved) return json({ error: "The published homepage changed. Reload and try again." }, 409);
    publishGeneration += 1;
    publishedCache.delete(bucket);
    return json({ unpublished: true });
  }

  if (request.method === "POST" && action === "restore") {
    const body = await request.json().catch(() => null) as { versionId?: unknown; baseSavedAt?: unknown } | null;
    const versionId = typeof body?.versionId === "string" ? body.versionId : "";
    if (!VERSION_ID.test(versionId)) return json({ error: "Choose a version to restore." }, 400);
    // Restore replaces the draft, so like a save it must start from the draft the
    // editor loaded: the owner confirmed losing that draft, not one saved elsewhere since.
    // The R2 object is kept so the final draft write can require it to be unchanged.
    const current = await bucket.get(DRAFT_KEY);
    const currentSavedAt = current ? (await current.json<HomepageDraft>()).savedAt : null;
    if ((body?.baseSavedAt ?? null) !== currentSavedAt) return json({ error: DRAFT_CHANGED }, 409);
    const earlier = await readJson<HomepageVersion>(bucket, `${VERSION_PREFIX}${versionId}.json`);
    if (!earlier) return json({ error: "That version no longer exists." }, 404);
    const result = readStored(earlier.content);
    if (!result.ok) return invalid(result.errors);
    const circleErrors = await circleImageErrors(bucket, result.content);
    if (circleErrors.length) return invalid(circleErrors);
    const avatarError = await prepareAvatar(bucket, result.content);
    if (avatarError) return invalid([avatarError]);
    const published = await publish(bucket, result.content, contentOwner(request), versionId);
    // The draft follows the restore so the editor shows what is now live, but only
    // if no other tab saved a draft while the version was being published. The
    // version is already live by then, so that case succeeds with a warning and
    // keeps the newer draft instead of failing.
    const draft: HomepageDraft = { content: result.content, savedAt: nextSavedAt(currentSavedAt, Date.parse(published.publishedAt)), updatedBy: contentOwner(request) };
    const saved = await bucket.put(DRAFT_KEY, JSON.stringify(draft), { onlyIf: draftUnchanged(current) });
    if (!saved) return json({ published, draft: null, draftChanged: true, warning: RESTORED_DRAFT_KEPT });
    return json({ published, draft });
  }

  return json({ error: "Method not allowed." }, 405);
}

/**
 * The homepage HTML visitors receive: the built page with the published
 * content applied (and the built-in portrait if its photo can no longer be
 * served). Drafts are never read here. The content is reused for
 * `PUBLISHED_CACHE_MS` so most visits skip R2. Hidden posts that no longer
 * exist are ignored (see `readStored`); any other storage or content problem
 * falls back to the built page, so an outage cannot take the homepage down.
 *
 * @param now Current time in milliseconds; injected by tests.
 */
export async function publishedHomepage(env: Cloudflare.Env, homeHtml: string, now = Date.now()): Promise<string> {
  try {
    const bucket = env.BUCKET;
    if (!bucket) return homeHtml;
    let cached = publishedCache.get(bucket);
    if (!cached || now - cached.at >= PUBLISHED_CACHE_MS) {
      const generation = publishGeneration;
      const published = await readJson<HomepageVersion>(bucket, PUBLISHED_KEY);
      const result = published && !published.unpublished ? readStored(published.content) : null;
      cached = { at: now, content: result?.ok ? await withLoadableAvatar(bucket, result.content) : null };
      // A publish during the read may have made this content stale: serve it to
      // this one visit, but do not cache it, so the next visit reads R2 again.
      if (generation === publishGeneration) publishedCache.set(bucket, cached);
    }
    return cached.content ? applyHomepageContent(homeHtml, cached.content) : homeHtml;
  } catch {
    return homeHtml;
  }
}

/** Returns the active published content, excluding an unpublished override. */
async function publishedHomepageContent(bucket: R2Bucket): Promise<HomepageContent | undefined> {
  const version = await readJson<HomepageVersion>(bucket, PUBLISHED_KEY);
  return version?.unpublished ? undefined : version?.content;
}
