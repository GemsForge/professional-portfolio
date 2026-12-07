/**
 * Owner-only booking link API (#168), following the #158 versioned-document
 * pattern (docs/studio-architecture.md, section 4). R2 layout under
 * `site-content/booking/`:
 * - `draft.json`: the owner's saved draft; never read on a public path.
 * - `published.json`: what the Contact page shows.
 * - `versions/<versionId>.json`: one immutable record per publish or restore.
 *
 * Routes (owner-only, `private, no-store`, `noindex`; writes must be same-origin):
 * - `GET  /api/site-content/booking`           draft, published, history, defaults
 * - `PUT  /api/site-content/booking`           `{ content, baseSavedAt }` save the draft (409 if it changed elsewhere,
 *   including a first save racing another first save)
 * - `POST /api/site-content/booking/publish`   `{ savedAt }` publish that exact draft
 * - `POST /api/site-content/booking/restore`   `{ versionId, baseSavedAt }` publish an earlier version again (409 if the
 *   draft changed elsewhere before publishing; `draftChanged: true` with a warning if it changed while publishing,
 *   when that newer draft is kept)
 * - `GET  /api/site-content/booking/preview?source=draft|published`  the real Contact page with that setting
 *
 * Turning the button off is publishing `enabled: false`; restore brings back
 * any earlier version. Visitors read only `published.json`, and any storage
 * or validation problem falls back to the built page, which has no button.
 */
import { BOOKING_API, DEFAULT_BOOKING_CONTENT, applyBookingContent, validateBookingContent, type BookingContent } from "./booking-content.ts";
import { isOwner } from "./media-server.ts";
import { draftUnchanged, nextSavedAt } from "./site-content-server.ts";

const PREFIX = "site-content/booking/";
const DRAFT_KEY = `${PREFIX}draft.json`;
const PUBLISHED_KEY = `${PREFIX}published.json`;
const VERSION_PREFIX = `${PREFIX}versions/`;
const VERSION_ID = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-[a-f0-9]{8}$/;
const HISTORY_LIMIT = 20;
const PRIVATE_HEADERS = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };

export interface BookingDraft { content: BookingContent; savedAt: string }
export interface BookingVersion { versionId: string; publishedAt: string; content: BookingContent; restoredFrom?: string }

/** Shown when the draft was saved, published, or restored elsewhere since the editor loaded it. */
const DRAFT_CHANGED = "The booking draft changed in another window. Reload to see it before saving.";
/**
 * Shown when a restore published its version but a draft saved elsewhere while
 * it ran was kept instead of being replaced by the restored content.
 */
const RESTORED_DRAFT_KEPT = "Restored and published. Visitors now see that version, but the booking draft changed in another window while restoring, so that newer draft was kept.";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: PRIVATE_HEADERS });

async function readJson<T>(bucket: R2Bucket, key: string): Promise<T | null> {
  const object = await bucket.get(key);
  return object ? object.json<T>() : null;
}

async function history(bucket: R2Bucket): Promise<BookingVersion[]> {
  const keys: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix: VERSION_PREFIX, cursor });
    keys.push(...page.objects.map((object) => object.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  const versions = await Promise.all(keys.sort().reverse().slice(0, HISTORY_LIMIT).map((key) => readJson<BookingVersion>(bucket, key)));
  return versions.filter((version) => version !== null) as BookingVersion[];
}

/** Writes an immutable version, then makes it live. */
async function publish(bucket: R2Bucket, content: BookingContent, restoredFrom?: string): Promise<BookingVersion> {
  const now = new Date();
  const versionId = `${now.toISOString().replace(/[:.]/g, "-")}-${crypto.randomUUID().slice(0, 8)}`;
  const version: BookingVersion = { versionId, publishedAt: now.toISOString(), content, ...(restoredFrom ? { restoredFrom } : {}) };
  const body = JSON.stringify(version);
  await bucket.put(`${VERSION_PREFIX}${versionId}.json`, body);
  await bucket.put(PUBLISHED_KEY, body);
  return version;
}

/** Context the worker passes in: the built Contact page. */
export interface BookingContext { contactHtml: string }

/** Handles every `/api/site-content/booking` request; see the module comment. */
export async function bookingRequest(request: Request, env: Cloudflare.Env, context: BookingContext): Promise<Response> {
  const bucket = env.BUCKET;
  if (!bucket) return json({ error: "Site content storage is unavailable." }, 503);
  if (!isOwner(request)) {
    return json({ error: "Only the portfolio owner can view or change the booking link." }, request.headers.get("oai-authenticated-user-id") ? 403 : 401);
  }
  const url = new URL(request.url);
  const action = url.pathname.slice(BOOKING_API.length).replace(/^\//, "");

  if (request.method === "GET" && action === "") {
    const [draft, published, versions] = await Promise.all([
      readJson<BookingDraft>(bucket, DRAFT_KEY), readJson<BookingVersion>(bucket, PUBLISHED_KEY), history(bucket),
    ]);
    return json({ draft, published, versions, defaults: DEFAULT_BOOKING_CONTENT });
  }
  if (request.method === "GET" && action === "preview") {
    const source = url.searchParams.get("source") === "published" ? "published" : "draft";
    const stored = source === "draft" ? (await readJson<BookingDraft>(bucket, DRAFT_KEY))?.content : (await readJson<BookingVersion>(bucket, PUBLISHED_KEY))?.content;
    const checked = validateBookingContent(stored ?? DEFAULT_BOOKING_CONTENT);
    const html = applyBookingContent(context.contactHtml, checked.ok ? checked.content : DEFAULT_BOOKING_CONTENT);
    return new Response(html, { headers: { ...PRIVATE_HEADERS, "Content-Type": "text/html; charset=utf-8" } });
  }

  if (request.headers.get("Origin") !== url.origin) return json({ error: "Please submit from this website." }, 403);
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return json({ error: "Send the request as JSON." }, 400);

  if (request.method === "PUT" && action === "") {
    const result = validateBookingContent(body.content);
    if (!result.ok) return json({ error: "Fix the highlighted fields and try again.", errors: result.errors }, 422);
    const object = await bucket.get(DRAFT_KEY);
    const currentSavedAt = object ? (await object.json<BookingDraft>()).savedAt : null;
    if (currentSavedAt !== (body.baseSavedAt ?? null)) return json({ error: DRAFT_CHANGED }, 409);
    // savedAt always moves forward, and the write requires the draft read above
    // (or still no draft, `If-None-Match: *`), so two saves racing cannot both win.
    const draft: BookingDraft = { content: result.content, savedAt: nextSavedAt(currentSavedAt) };
    const written = await bucket.put(DRAFT_KEY, JSON.stringify(draft), { onlyIf: draftUnchanged(object) });
    if (!written) return json({ error: DRAFT_CHANGED }, 409);
    return json({ saved: true, draft });
  }
  if (request.method === "POST" && action === "publish") {
    const draft = await readJson<BookingDraft>(bucket, DRAFT_KEY);
    if (!draft) return json({ error: "Save a draft before publishing." }, 409);
    if (draft.savedAt !== body.savedAt) return json({ error: "The draft changed since you reviewed it. Reload and preview it again." }, 409);
    const result = validateBookingContent(draft.content);
    if (!result.ok) return json({ error: "The saved draft is not valid.", errors: result.errors }, 422);
    return json({ published: await publish(bucket, result.content) });
  }
  if (request.method === "POST" && action === "restore") {
    const versionId = typeof body.versionId === "string" ? body.versionId : "";
    if (!VERSION_ID.test(versionId)) return json({ error: "Choose a version to restore." }, 400);
    // Restore replaces the draft, so like a save it must start from the draft the
    // editor loaded; the R2 object is kept for the conditional draft write below.
    const object = await bucket.get(DRAFT_KEY);
    const currentSavedAt = object ? (await object.json<BookingDraft>()).savedAt : null;
    if (currentSavedAt !== (body.baseSavedAt ?? null)) return json({ error: DRAFT_CHANGED }, 409);
    const old = await readJson<BookingVersion>(bucket, `${VERSION_PREFIX}${versionId}.json`);
    if (!old) return json({ error: "That version no longer exists." }, 404);
    const result = validateBookingContent(old.content);
    if (!result.ok) return json({ error: "That version is no longer valid.", errors: result.errors }, 422);
    const published = await publish(bucket, result.content, versionId);
    // The draft follows the restore only if no other window saved one while the
    // version was being published. The version is live by then, so that case
    // succeeds with a warning and keeps the newer draft instead of failing.
    const draft: BookingDraft = { content: result.content, savedAt: nextSavedAt(currentSavedAt, Date.parse(published.publishedAt)) };
    const written = await bucket.put(DRAFT_KEY, JSON.stringify(draft), { onlyIf: draftUnchanged(object) });
    if (!written) return json({ published, draft: null, draftChanged: true, warning: RESTORED_DRAFT_KEPT });
    return json({ published, draft });
  }
  return json({ error: "Method not allowed." }, 405);
}

/**
 * The Contact page visitors receive: the built page with the published
 * booking setting applied. Drafts are never read here, and any storage or
 * validation problem returns the built page, which has no booking button.
 */
export async function publishedContactPage(env: Cloudflare.Env, contactHtml: string): Promise<string> {
  try {
    if (!env.BUCKET) return contactHtml;
    const published = await readJson<BookingVersion>(env.BUCKET, PUBLISHED_KEY);
    if (!published) return contactHtml;
    const result = validateBookingContent(published.content);
    return result.ok ? applyBookingContent(contactHtml, result.content) : contactHtml;
  } catch {
    return contactHtml;
  }
}
