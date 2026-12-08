/**
 * Owner-only Brand kit API (#240). R2 layout under `brand-kit/`:
 * - `kit.json`: the saved kit (`{ content, savedAt }`); the studio's source of truth for the brand.
 * - `versions/<versionId>.json`: one immutable record per save or restore; History shows the last 20.
 * - `assets/<uuid>.<ext>`: uploaded logos, banners (PNG, JPEG, WebP) and fonts (WOFF2, WOFF, TTF, OTF).
 *
 * Routes (owner-only, `private, no-store`, `noindex`; writes must be same-origin):
 * - `GET  /api/brand-kit`               saved kit (or null), history, starting values
 * - `PUT  /api/brand-kit`               `{ content, baseSavedAt }` save (409 if it was saved elsewhere)
 * - `POST /api/brand-kit/restore`       `{ versionId, baseSavedAt }` make an earlier version the kit again
 * - `POST /api/brand-kit/assets`        multipart `file` + `kind` (`image` | `font`); returns `{ asset: { id, name, bytes } }`
 * - `GET  /api/brand-kit/assets/<id>`   one uploaded file, `nosniff`
 * - `GET  /api/brand-kit/book`          brand book HTML download (`?view=1` opens it inline for printing)
 * - `GET  /api/brand-kit/brand.md`      BRAND.md download
 * - `GET  /api/brand-kit/drive`         whether Drive updates are set up, and the last update
 * - `POST /api/brand-kit/drive`         `{ baseSavedAt, overwriteModifiedTime? }` replace BRAND.md in Drive with the saved kit
 *
 * Drive updates use a Google service account (`GOOGLE_DRIVE_SERVICE_ACCOUNT`
 * secret) that the BRAND.md file is shared with as Editor; see
 * docs/brand-kit-drive.md. Before writing, the file's Drive `modifiedTime` is
 * compared with the last one this studio wrote (or mirrored, before the first
 * update). If someone edited BRAND.md in Drive since, the update stops with a
 * 409 until the owner confirms; the retry sends the Drive `modifiedTime` they
 * confirmed (`overwriteModifiedTime`), so an edit made after that asks again.
 * Drive keeps the replaced revision.
 *
 * Uploads are named by the server and checked by their first bytes, so SVG,
 * HTML or renamed files are refused. Downloads use the saved kit, or the
 * starting values before the first save. Nothing here is public.
 */
import {
  BRAND_FONT_TYPES,
  BRAND_IMAGE_TYPES,
  BRAND_KIT_API,
  BRAND_LIMITS,
  DEFAULT_BRAND_KIT,
  brandAssetIds,
  brandAssetType,
  renderBrandBook,
  renderBrandMarkdown,
  sniffBrandUpload,
  validateBrandKit,
  type BrandKitContent,
  type BrandKitSaved,
  type BrandKitVersion,
} from "./brand-kit-content.ts";
import { BRAND_SOURCE } from "./brand-guide.ts";
import { DriveError, driveAccessToken, driveFileInfo, parseServiceAccount, replaceDriveFile } from "./google-drive.ts";
import { isOwner } from "./media-server.ts";
import { draftUnchanged, nextSavedAt } from "./site-content-server.ts";

const PREFIX = "brand-kit/";
const KIT_KEY = `${PREFIX}kit.json`;
const VERSION_PREFIX = `${PREFIX}versions/`;
const ASSET_PREFIX = `${PREFIX}assets/`;
const DRIVE_KEY = `${PREFIX}drive.json`;
const VERSION_ID = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-[a-f0-9]{8}$/;
const HISTORY_LIMIT = 20;
const PRIVATE_HEADERS = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };
/** Shown when another window saved or restored the kit after this editor loaded it. */
const KIT_CHANGED = "The Brand kit was saved in another window. Reload to see it before saving.";

/** The last time the studio replaced BRAND.md in Drive. */
export interface BrandDriveUpdate {
  fileId: string;
  /** Drive `modifiedTime` returned by that write; a different value later means someone edited the file in Drive. */
  modifiedTime: string;
  updatedAt: string;
  /** `savedAt` of the kit that was written. */
  savedAt: string;
}

/** Drive file the studio writes: `BRAND_DRIVE_FILE_ID` if set, otherwise the BRAND.md the kit started from. */
const driveFileId = (env: Cloudflare.Env) => env.BRAND_DRIVE_FILE_ID?.trim() || BRAND_SOURCE.driveFileId;

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: PRIVATE_HEADERS });

async function readJson<T>(bucket: R2Bucket, key: string): Promise<T | null> {
  const object = await bucket.get(key);
  return object ? object.json<T>() : null;
}

/** Saved versions, newest first; the version id starts with its timestamp, so key order is time order. */
async function history(bucket: R2Bucket): Promise<Omit<BrandKitVersion, "content">[]> {
  const keys: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix: VERSION_PREFIX, cursor });
    keys.push(...page.objects.map((object) => object.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  const versions = await Promise.all(keys.sort().reverse().slice(0, HISTORY_LIMIT).map((key) => readJson<BrandKitVersion>(bucket, key)));
  return versions.filter((version): version is BrandKitVersion => version !== null)
    .map(({ versionId, savedAt, restoredFrom }) => ({ versionId, savedAt, ...(restoredFrom ? { restoredFrom } : {}) }));
}

/** Asset ids the content uses that are not in storage, so a save never points at a missing file. */
async function missingAssets(bucket: R2Bucket, content: BrandKitContent): Promise<string[]> {
  const ids = brandAssetIds(content);
  const found = await Promise.all(ids.map((id) => bucket.get(`${ASSET_PREFIX}${id}`)));
  return ids.filter((_, index) => !found[index]);
}

/**
 * Writes the kit only if storage still holds the copy read as `object` (or
 * still none), then records the version. Returns null when another window won.
 */
async function writeKit(bucket: R2Bucket, object: R2Object | null, previousSavedAt: string | null, content: BrandKitContent, restoredFrom?: string): Promise<BrandKitSaved | null> {
  const saved: BrandKitSaved = { content, savedAt: nextSavedAt(previousSavedAt) };
  const written = await bucket.put(KIT_KEY, JSON.stringify(saved), { onlyIf: draftUnchanged(object) });
  if (!written) return null;
  const versionId = `${saved.savedAt.replace(/[:.]/g, "-")}-${crypto.randomUUID().slice(0, 8)}`;
  const version: BrandKitVersion = { versionId, savedAt: saved.savedAt, content, ...(restoredFrom ? { restoredFrom } : {}) };
  await bucket.put(`${VERSION_PREFIX}${versionId}.json`, JSON.stringify(version));
  return saved;
}

/** Base64 data URI for an embedded asset; chunked so large files do not overflow `String.fromCharCode`. */
function dataUri(contentType: string, bytes: Uint8Array): string {
  let binary = "";
  for (let start = 0; start < bytes.length; start += 0x8000) binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  return `data:${contentType};base64,${btoa(binary)}`;
}

/** The kit the downloads use: the saved one if it still validates, otherwise the starting values. */
async function currentKit(bucket: R2Bucket): Promise<{ content: BrandKitContent; savedAt: string | null }> {
  const saved = await readJson<BrandKitSaved>(bucket, KIT_KEY);
  const checked = saved ? validateBrandKit(saved.content) : null;
  return checked?.ok ? { content: checked.content, savedAt: saved!.savedAt } : { content: DEFAULT_BRAND_KIT, savedAt: null };
}

/** File name for downloads, from the brand name: lowercase letters, digits and hyphens only. */
const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "brand";

/** Handles every `/api/brand-kit` request; see the module comment for routes. */
export async function brandKitRequest(request: Request, env: Cloudflare.Env): Promise<Response> {
  const bucket = env.BUCKET;
  if (!bucket) return json({ error: "Brand kit storage is unavailable." }, 503);
  if (!isOwner(request)) {
    return json({ error: "Only the portfolio owner can view or change the Brand kit." }, request.headers.get("oai-authenticated-user-id") ? 403 : 401);
  }
  const url = new URL(request.url);
  const action = url.pathname.slice(BRAND_KIT_API.length).replace(/^\//, "");

  if (request.method === "GET") {
    if (action === "") {
      const [kit, versions] = await Promise.all([readJson<BrandKitSaved>(bucket, KIT_KEY), history(bucket)]);
      return json({ kit, versions, defaults: DEFAULT_BRAND_KIT });
    }
    if (action === "drive") {
      const key = parseServiceAccount(env.GOOGLE_DRIVE_SERVICE_ACCOUNT);
      const fileId = driveFileId(env);
      return json({
        configured: Boolean(key),
        serviceAccount: key?.client_email ?? null,
        fileId,
        url: `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view`,
        lastUpdate: await readJson<BrandDriveUpdate>(bucket, DRIVE_KEY),
      });
    }
    if (action.startsWith("assets/")) {
      const id = action.slice("assets/".length);
      const contentType = brandAssetType(id);
      const object = contentType ? await bucket.get(`${ASSET_PREFIX}${id}`) : null;
      if (!contentType || !object) return json({ error: "That file is not in the Brand kit." }, 404);
      return new Response(object.body, { headers: { ...PRIVATE_HEADERS, "Content-Type": contentType, "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox" } });
    }
    if (action === "book" || action === "brand.md") {
      const { content, savedAt } = await currentKit(bucket);
      if (action === "brand.md") {
        return new Response(renderBrandMarkdown(content, savedAt), {
          headers: { ...PRIVATE_HEADERS, "Content-Type": "text/markdown; charset=utf-8", "Content-Disposition": 'attachment; filename="BRAND.md"' },
        });
      }
      const assets = new Map<string, string>();
      for (const id of brandAssetIds(content)) {
        const object = await bucket.get(`${ASSET_PREFIX}${id}`);
        if (object) assets.set(id, dataUri(brandAssetType(id)!, new Uint8Array(await new Response(object.body).arrayBuffer())));
      }
      const inline = url.searchParams.get("view") === "1";
      return new Response(renderBrandBook(content, assets, savedAt), {
        headers: {
          ...PRIVATE_HEADERS,
          "Content-Type": "text/html; charset=utf-8",
          // The book's only script is its Print button; nothing loads from the network.
          "Content-Security-Policy": "default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'",
          "Content-Disposition": inline ? "inline" : `attachment; filename="${slug(content.identity.name)}-brand-book.html"`,
        },
      });
    }
    return json({ error: "Not found." }, 404);
  }

  if (request.headers.get("Origin") !== url.origin) return json({ error: "Please submit from this website." }, 403);

  if (request.method === "POST" && action === "assets") {
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    const kind = form?.get("kind") === "font" ? "font" : form?.get("kind") === "image" ? "image" : null;
    if (!kind || !file || typeof file === "string") return json({ error: "Choose a file to upload." }, 400);
    const limit = kind === "image" ? BRAND_LIMITS.imageBytes : BRAND_LIMITS.fontBytes;
    if (file.size > limit) return json({ error: `Keep ${kind === "image" ? "images" : "font files"} under ${limit / 1024 / 1024} MB.` }, 413);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const ext = sniffBrandUpload(bytes, kind);
    if (!ext) {
      return json({ error: kind === "image" ? "Upload a PNG, JPEG or WebP image. SVG files are not accepted." : "Upload a WOFF2, WOFF, TTF or OTF font file." }, 415);
    }
    const id = `${crypto.randomUUID()}.${ext}`;
    const contentType = (BRAND_IMAGE_TYPES as Record<string, string>)[ext] ?? (BRAND_FONT_TYPES as Record<string, string>)[ext];
    await bucket.put(`${ASSET_PREFIX}${id}`, bytes, { httpMetadata: { contentType } });
    return json({ asset: { id, name: file.name.slice(0, 120), bytes: bytes.length } }, 201);
  }

  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return json({ error: "Send the request as JSON." }, 400);

  if (request.method === "PUT" && action === "") {
    const result = validateBrandKit(body.content);
    if (!result.ok) return json({ error: "Fix the highlighted fields and try again.", errors: result.errors }, 422);
    const missing = await missingAssets(bucket, result.content);
    if (missing.length) return json({ error: "An uploaded file is missing. Upload it again, then save." }, 422);
    const object = await bucket.get(KIT_KEY);
    const currentSavedAt = object ? (await object.json<BrandKitSaved>()).savedAt : null;
    if (currentSavedAt !== (body.baseSavedAt ?? null)) return json({ error: KIT_CHANGED }, 409);
    const saved = await writeKit(bucket, object, currentSavedAt, result.content);
    return saved ? json({ saved }) : json({ error: KIT_CHANGED }, 409);
  }

  if (request.method === "POST" && action === "restore") {
    const versionId = typeof body.versionId === "string" ? body.versionId : "";
    if (!VERSION_ID.test(versionId)) return json({ error: "Choose a version to restore." }, 400);
    const object = await bucket.get(KIT_KEY);
    const currentSavedAt = object ? (await object.json<BrandKitSaved>()).savedAt : null;
    if (currentSavedAt !== (body.baseSavedAt ?? null)) return json({ error: KIT_CHANGED }, 409);
    const old = await readJson<BrandKitVersion>(bucket, `${VERSION_PREFIX}${versionId}.json`);
    if (!old) return json({ error: "That version no longer exists." }, 404);
    const result = validateBrandKit(old.content);
    if (!result.ok) return json({ error: "That version is no longer valid.", errors: result.errors }, 422);
    const saved = await writeKit(bucket, object, currentSavedAt, result.content, versionId);
    return saved ? json({ saved }) : json({ error: KIT_CHANGED }, 409);
  }

  if (request.method === "POST" && action === "drive") {
    const key = parseServiceAccount(env.GOOGLE_DRIVE_SERVICE_ACCOUNT);
    if (!key) return json({ error: "Drive updates are not set up yet. See docs/brand-kit-drive.md." }, 503);
    const saved = await readJson<BrandKitSaved>(bucket, KIT_KEY);
    if (!saved) return json({ error: "Save the Brand kit first, then update BRAND.md." }, 409);
    if (saved.savedAt !== (body.baseSavedAt ?? null)) return json({ error: KIT_CHANGED }, 409);
    const checked = validateBrandKit(saved.content);
    if (!checked.ok) return json({ error: "The saved Brand kit is no longer valid. Save it again first." }, 422);
    const fileId = driveFileId(env);
    const last = await readJson<BrandDriveUpdate>(bucket, DRIVE_KEY);
    // The change time this studio last knew; null for a file it never wrote or mirrored.
    const known = last?.fileId === fileId ? last.modifiedTime : fileId === BRAND_SOURCE.driveFileId ? BRAND_SOURCE.modifiedTime : null;
    try {
      const token = await driveAccessToken(key);
      const info = await driveFileInfo(token, fileId);
      if (info.modifiedTime !== known && body.overwriteModifiedTime !== info.modifiedTime) {
        return json({
          error: known
            ? "BRAND.md was edited in Drive since the studio last wrote it. Replace it anyway? Drive keeps the earlier version."
            : "The studio has not written this BRAND.md before. Replace its contents? Drive keeps the earlier version.",
          driveChanged: true,
          driveModifiedTime: info.modifiedTime,
        }, 409);
      }
      const written = await replaceDriveFile(token, fileId, renderBrandMarkdown(checked.content, saved.savedAt), "text/markdown");
      const update: BrandDriveUpdate = { fileId, modifiedTime: written.modifiedTime, updatedAt: new Date().toISOString(), savedAt: saved.savedAt };
      // Drive is already updated; a failed record write must not report failure, but the next update may ask to confirm.
      const recorded = await bucket.put(DRIVE_KEY, JSON.stringify(update)).then(() => true, () => false);
      return json(recorded ? { lastUpdate: update } : { lastUpdate: update, warning: "BRAND.md was updated, but the studio could not record it. The next update may ask you to confirm." });
    } catch (error) {
      if (error instanceof DriveError) return json({ error: error.message }, error.status);
      throw error;
    }
  }

  return json({ error: "Method not allowed." }, 405);
}
