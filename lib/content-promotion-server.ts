/**
 * Owner-only content promotion API (#164). See `lib/content-package.ts` for
 * the package format and its invariants.
 *
 * Routes (all owner-only, `private, no-store`, `noindex`):
 * - `GET  /api/content-promotion/homepage/export`   the published homepage as a package (attachment)
 * - `POST /api/content-promotion/homepage/compare`  `{ package }` → validation errors and the field diff; writes nothing
 * - `POST /api/content-promotion/homepage/import`   `{ package, baseSavedAt }` → owner-only draft + import record
 * - `GET  /api/content-promotion/homepage/imports`  recent import records, each with the version that published it
 *
 * Import writes only `site-content/homepage/draft.json` (the same draft the
 * #158 editor previews and publishes) and an audit record. It never writes
 * `published.json`, versions, or media, so production is unchanged until the
 * owner previews and publishes the draft. Rolling back is a restore of the
 * record's `replacesVersionId`, with no Worker rollback. When nothing was
 * published before (`replacesVersionId: null`), rolling back means returning
 * to the built page; see docs/release-flow.md, "Promoting reviewed content".
 *
 * Import order: the audit record and content copy are written in sequence, then the
 * draft is replaced under the editor's own conditional write
 * (`draftUnchanged`), so an import can never leave a draft with no record. If
 * the draft write loses a race (409) or fails, the audit objects are removed
 * again on a best-effort basis. A cleanup failure can leave an orphaned
 * record, so storage failures still need inspection before retrying.
 *
 * Identity: `isOwner` admits only verified owner emails, so the reviewer is
 * always an owner, and a package is accepted only when its `exportedBy` is
 * one of the same `OWNER_EMAILS`.
 */
import {
  MAX_PACKAGE_BYTES,
  PROMOTION_API,
  buildContentPackage,
  diffHomepageContent,
  environmentOf,
  packageFileName,
  validateContentPackage,
  type ContentPackage,
  type Destination,
  type ImportRecord,
} from "./content-package.ts";
import { MEDIA_IMAGE_PATTERN, sameHomepageContent, type HomepageDraft, type HomepageFieldError, type HomepageVersion } from "./homepage-content.ts";
import { OWNER_EMAILS, isOwner } from "./media-server.ts";
import { draftUnchanged, nextSavedAt, readStored } from "./site-content-server.ts";

/** Same keys as `lib/site-content-server.ts`; the tests assert they match. */
export const HOMEPAGE_PREFIX = "site-content/homepage/";
const DRAFT_KEY = `${HOMEPAGE_PREFIX}draft.json`;
const PUBLISHED_KEY = `${HOMEPAGE_PREFIX}published.json`;
const VERSION_PREFIX = `${HOMEPAGE_PREFIX}versions/`;
const IMPORT_PREFIX = `${HOMEPAGE_PREFIX}imports/`;
/** The exact imported draft, kept apart from the records so listing stays one key per import. */
const IMPORT_CONTENT_PREFIX = `${HOMEPAGE_PREFIX}import-content/`;
const HISTORY_LIMIT = 20;
/**
 * Most published versions read when matching imports to the version that
 * published them. Only versions published at or after the oldest listed
 * import are read, oldest first, so this bounds the request without missing a
 * publish unless more than this many versions followed that import.
 */
const PUBLISHED_SCAN_LIMIT = 100;

const PRIVATE_HEADERS = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };

/** Draft written by an import: a normal #158 draft plus where it came from. */
export interface ImportedDraft extends HomepageDraft {
  importedFrom: { importId: string; source: ContentPackage["source"]; reviewer: string };
}

/** Deployment facts the worker passes in (`DEPLOY_TARGET`, `DEPLOY_SHA`). */
export interface PromotionContext {
  deployTarget?: string;
  deploySha?: string;
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return Response.json(body, { status, headers: { ...PRIVATE_HEADERS, ...headers } });
}

async function readJson<T>(bucket: R2Bucket, key: string): Promise<T | null> {
  const object = await bucket.get(key);
  return object ? object.json<T>() : null;
}

/** Every key under a prefix, sorted ascending (import and version keys sort by time). */
async function keysUnder(bucket: R2Bucket, prefix: string): Promise<string[]> {
  const keys: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix, cursor });
    keys.push(...page.objects.map((object) => object.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return keys.sort();
}

/** Reads the given keys, dropping any that vanished meanwhile. */
async function readAll<T>(bucket: R2Bucket, keys: string[]): Promise<T[]> {
  const records = await Promise.all(keys.map((key) => readJson<T>(bucket, key)));
  return records.filter((record) => record !== null) as T[];
}

/** Turns an ISO time into the key-safe form used at the start of import and version ids. */
const timeKey = (iso: string) => iso.replace(/[:.]/g, "-");

/**
 * Pairs each import with the first version published at or after it whose
 * content is the imported content, compared after the same normalisation the
 * editor applies when reading storage (`readStored`, `sameHomepageContent`).
 * An import that was edited before publishing has no match, by design: the
 * live page is then not the reviewed package.
 */
async function withPublishedAs(bucket: R2Bucket, imports: ImportRecord[]): Promise<ImportRecord[]> {
  if (!imports.length) return [];
  const oldest = timeKey(imports[imports.length - 1].importedAt);
  const versionKeys = (await keysUnder(bucket, VERSION_PREFIX)).filter((key) => key.slice(VERSION_PREFIX.length) >= oldest);
  const versions = await readAll<HomepageVersion>(bucket, versionKeys.slice(0, PUBLISHED_SCAN_LIMIT));
  const cleanVersions = versions.map((version) => ({ version, clean: readStored(version.content) }));
  const drafts = await Promise.all(imports.map((record) => readJson<ImportedDraft>(bucket, `${IMPORT_CONTENT_PREFIX}${record.importId}.json`)));
  return imports.map((record, index) => {
    const imported = drafts[index] ? readStored(drafts[index]!.content) : null;
    const match = imported?.ok && cleanVersions.find(({ version, clean }) =>
      version.publishedAt >= record.importedAt && clean.ok && sameHomepageContent(clean.content, imported.content));
    return { ...record, publishedAs: match ? match.version.versionId : null };
  });
}

/**
 * Media ids are per environment: a referenced library image must already
 * exist in this bucket, be an image, and be published. Built-in `/assets/`
 * images are part of the code and exist everywhere.
 */
async function mediaErrors(bucket: R2Bucket, pkg: ContentPackage): Promise<HomepageFieldError[]> {
  const id = MEDIA_IMAGE_PATTERN.exec(pkg.content.avatar.src)?.[1];
  if (!id) return [];
  const record = await readJson<{ published?: boolean; kind?: string; contentType?: string }>(bucket, `portfolio/records/${id}.json`);
  const image = record && (record.kind ? record.kind === "image" : (record.contentType || "").startsWith("image/"));
  if (record?.published && image) return [];
  return [{ field: "avatar.src", message: "The profile photo is not a published image on this site. Upload and publish it here first, or choose a photo from this site's library before exporting." }];
}

/** Request body, size-capped before parsing. */
async function readBody(request: Request): Promise<{ value?: Record<string, unknown>; error?: Response }> {
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_PACKAGE_BYTES * 2) return { error: json({ error: "That package is too large." }, 413) };
  try {
    const value = JSON.parse(text);
    if (typeof value === "object" && value && !Array.isArray(value)) return { value };
  } catch { /* fall through */ }
  return { error: json({ error: "Send the package as JSON." }, 400) };
}

/** Validates a package and checks its media against this environment. */
async function checkPackage(bucket: R2Bucket, input: unknown, destination: Destination) {
  if (new TextEncoder().encode(JSON.stringify(input ?? null)).length > MAX_PACKAGE_BYTES) {
    return { ok: false as const, errors: [{ field: "package", message: "That package is too large." }] };
  }
  const result = validateContentPackage(input, destination);
  if (!result.ok) return result;
  const errors = await mediaErrors(bucket, result.pkg);
  // Only a package an owner exported may be promoted; the reviewer is already an owner (`isOwner`).
  if (!OWNER_EMAILS.has(result.pkg.exportedBy.trim().toLowerCase())) {
    errors.unshift({ field: "exportedBy", message: `${result.pkg.exportedBy} is not a portfolio owner. Only packages exported by an owner can be imported; export it again while signed in as an owner.` });
  }
  return errors.length ? { ok: false as const, errors } : result;
}

/** Handles every `/api/content-promotion/homepage` request; see the module comment. */
export async function contentPromotionRequest(request: Request, env: Cloudflare.Env, context: PromotionContext = {}): Promise<Response> {
  const bucket = env.BUCKET;
  if (!bucket) return json({ error: "Site content storage is unavailable." }, 503);
  if (!isOwner(request)) {
    return json({ error: "Only the portfolio owner can export or import site content." }, request.headers.get("oai-authenticated-user-id") ? 403 : 401);
  }
  const url = new URL(request.url);
  const action = url.pathname.slice(PROMOTION_API.length).replace(/^\//, "");
  const destination: Destination = { environment: environmentOf(context.deployTarget), host: url.hostname.toLowerCase() };
  const reviewer = (request.headers.get("oai-authenticated-user-email") || "").trim().toLowerCase();

  if (request.method === "GET" && action === "export") {
    const published = await readJson<HomepageVersion>(bucket, PUBLISHED_KEY);
    if (!published) return json({ error: "Nothing is published here yet, so there is nothing to export." }, 404);
    const pkg = buildContentPackage({
      content: published.content,
      versionId: published.versionId,
      publishedAt: published.publishedAt,
      source: { environment: destination.environment, host: destination.host, sha: context.deploySha || null },
      exportedBy: reviewer,
    });
    return json(pkg, 200, { "Content-Disposition": `attachment; filename="${packageFileName(pkg)}"` });
  }

  if (request.method === "GET" && action === "imports") {
    const importKeys = (await keysUnder(bucket, IMPORT_PREFIX)).reverse().slice(0, HISTORY_LIMIT);
    const imports = await readAll<ImportRecord>(bucket, importKeys);
    return json({ imports: await withPublishedAs(bucket, imports), environment: destination.environment });
  }

  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
  if (request.headers.get("Origin") !== url.origin) return json({ error: "Please submit from this website." }, 403);
  const body = await readBody(request);
  if (body.error) return body.error;
  const checked = await checkPackage(bucket, body.value!.package, destination);

  if (action === "compare") {
    const published = await readJson<HomepageVersion>(bucket, PUBLISHED_KEY);
    if (!checked.ok) return json({ ok: false, errors: checked.errors, environment: destination.environment }, 422);
    return json({
      ok: true,
      environment: destination.environment,
      source: checked.pkg.source,
      publishedVersionId: published?.versionId ?? null,
      diff: diffHomepageContent(published?.content ?? null, checked.pkg.content),
    });
  }

  if (action === "import") {
    if (!checked.ok) return json({ error: "Fix the package problems before importing.", errors: checked.errors }, 422);
    const [draftObject, published] = await Promise.all([bucket.get(DRAFT_KEY), readJson<HomepageVersion>(bucket, PUBLISHED_KEY)]);
    const current = draftObject ? await draftObject.json<HomepageDraft>() : null;
    const baseSavedAt = body.value!.baseSavedAt ?? null;
    // Same rule as the editor: never replace a draft the owner has not seen.
    if ((current?.savedAt ?? null) !== baseSavedAt) {
      return json({ error: "The homepage draft changed since you compared. Compare again before importing." }, 409);
    }
    // Always later than the draft it replaces, so a stale editor tab's savedAt cannot match it.
    // `importedAt` stays the real clock time, which `withPublishedAs` compares with publish times.
    const importedAt = new Date().toISOString();
    const savedAt = nextSavedAt(current?.savedAt ?? null, Date.parse(importedAt));
    const importId = `${timeKey(importedAt)}-${crypto.randomUUID().slice(0, 8)}`;
    const draft: ImportedDraft = {
      content: checked.pkg.content,
      savedAt,
      importedFrom: { importId, source: checked.pkg.source, reviewer },
    };
    const record: ImportRecord = {
      importId,
      importedAt,
      reviewer,
      source: checked.pkg.source,
      destination: destination.environment,
      replacesVersionId: published?.versionId ?? null,
      draftSavedAt: draft.savedAt,
    };
    // Audit first, then the draft under the editor's condition (the same etag,
    // or still absent for a first draft). Write audit objects in sequence so a
    // rejected write cannot finish after cleanup and leave an orphaned record.
    // Cleanup is best effort and never hides the original storage failure.
    const auditKeys = [`${IMPORT_PREFIX}${importId}.json`, `${IMPORT_CONTENT_PREFIX}${importId}.json`];
    const discardAudit = () => bucket.delete(auditKeys).catch(() => undefined);
    let written: R2Object | null;
    try {
      await bucket.put(auditKeys[0], JSON.stringify(record));
      await bucket.put(auditKeys[1], JSON.stringify(draft));
      written = await bucket.put(DRAFT_KEY, JSON.stringify(draft), { onlyIf: draftUnchanged(draftObject) });
    } catch (error) {
      await discardAudit();
      throw error;
    }
    if (!written) {
      await discardAudit();
      return json({ error: "The homepage draft changed since you compared. Compare again before importing." }, 409);
    }
    return json({ imported: true, draft, record }, 201);
  }

  return json({ error: "Not found." }, 404);
}
