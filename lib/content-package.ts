/**
 * Reviewed content promotion between environments (#164).
 *
 * Owner-edited content lives in each environment's own R2 bucket, so a Git
 * release never moves it (docs/release-flow.md, "Content is not code"). This
 * module defines the portable package that carries one published homepage
 * version from one environment to another, plus the field-level diff the
 * owner reviews before importing it. It is pure and isomorphic: the worker
 * (`lib/content-promotion-server.ts`) and the studio page both use it.
 *
 * Invariants:
 * - A package holds content only: no secrets, account ids, Access settings,
 *   contact delivery configuration, or media bytes.
 * - Importing never publishes. The package becomes an owner-only draft that
 *   is previewed and published with the normal #158 editor.
 * - Media ids are per environment, so every `/api/media/<id>` reference must
 *   already exist, published, in the destination (checked by the server).
 */
import {
  HIDDEN_POSTS_LABEL,
  HOMEPAGE_FIELD_LABELS,
  HOMEPAGE_POSTS,
  type HomepageContent,
  type HomepageFieldError,
  validateHomepageContent,
} from "./homepage-content.ts";

/** Package format version. Bump it on any incompatible change; older readers reject newer packages. */
export const CONTENT_PACKAGE_SCHEMA = "gemsforge.site-content/1";

/** Owner-only promotion API for the homepage surface. */
export const PROMOTION_API = "/api/content-promotion/homepage";

/** Largest package the import accepts, in bytes of JSON. */
export const MAX_PACKAGE_BYTES = 64 * 1024;

/** Deployment environments, as reported by `DEPLOY_TARGET` (`/__version`). */
export const ENVIRONMENTS = ["staging", "production"] as const;
export type Environment = (typeof ENVIRONMENTS)[number];

/** Matches the version ids written by `lib/site-content-server.ts`. */
const VERSION_ID = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-[a-f0-9]{8}$/;

/** Staging hosts; a link to one must never reach production content. */
const STAGING_HOST = /(^|\.)[a-z0-9-]*-staging\.gemsforge\.com$/;

/** Where a package came from. Recorded on the imported draft and in the import log. */
export interface PackageSource {
  environment: Environment;
  /** Host the package was exported from, for example `portfolio-staging.gemsforge.com`. */
  host: string;
  /** Worker commit that served the export (`DEPLOY_SHA`), when known. */
  sha: string | null;
  /** Published version that was exported. */
  versionId: string;
  publishedAt: string;
}

/** One exported, published homepage version. */
export interface ContentPackage {
  schema: typeof CONTENT_PACKAGE_SCHEMA;
  surface: "homepage";
  source: PackageSource;
  exportedAt: string;
  /** Owner email that exported it. */
  exportedBy: string;
  content: HomepageContent;
}

/** One changed field, as plain text the owner can read. */
export interface ContentDiffEntry {
  /** Field path, for example `links` or `avatar.src`. */
  field: string;
  /** Owner-facing name of the field. */
  label: string;
  before: string;
  after: string;
}

/** Audit record written for every import (`site-content/homepage/imports/<id>.json`). */
export interface ImportRecord {
  importId: string;
  importedAt: string;
  /** Owner email that reviewed and imported the package. */
  reviewer: string;
  source: PackageSource;
  /** Destination environment that received the draft. */
  destination: Environment;
  /** Published version live when the draft was imported: restore it to roll back. */
  replacesVersionId: string | null;
  /** The draft the import created. */
  draftSavedAt: string;
  /** Destination version that published this content, once found (filled in when listing). */
  publishedAs?: string | null;
}

/** Destination facts the package is checked against. */
export interface Destination {
  environment: Environment;
  host: string;
}

export type PackageValidation =
  | { ok: true; pkg: ContentPackage }
  | { ok: false; errors: HomepageFieldError[] };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Normalizes `DEPLOY_TARGET`; anything but `staging` is production, matching `/__version`. */
export function environmentOf(target: string | undefined): Environment {
  return target === "staging" ? "staging" : "production";
}

/** Builds the package for a published version. */
export function buildContentPackage(input: {
  content: HomepageContent;
  versionId: string;
  publishedAt: string;
  source: Omit<PackageSource, "versionId" | "publishedAt">;
  exportedBy: string;
  now?: Date;
}): ContentPackage {
  return {
    schema: CONTENT_PACKAGE_SCHEMA,
    surface: "homepage",
    source: { ...input.source, versionId: input.versionId, publishedAt: input.publishedAt },
    exportedAt: (input.now ?? new Date()).toISOString(),
    exportedBy: input.exportedBy,
    content: input.content,
  };
}

/**
 * Checks an untrusted package before it is compared or imported.
 *
 * Rejects an unsupported schema, a package from the destination itself, a
 * malformed source, content that fails the homepage rules (markup, unsafe
 * links, unknown fields), and links that point at the source host or any
 * staging host. Media existence is checked by the server, which can read
 * the destination bucket.
 *
 * @returns The package with validated, trimmed content, or every error found.
 */
export function validateContentPackage(input: unknown, destination: Destination): PackageValidation {
  const errors: HomepageFieldError[] = [];
  if (!isRecord(input)) return { ok: false, errors: [{ field: "package", message: "This is not a content package." }] };
  if (input.schema !== CONTENT_PACKAGE_SCHEMA) {
    return { ok: false, errors: [{ field: "schema", message: `Unsupported package format. Export it again from a site running ${CONTENT_PACKAGE_SCHEMA}.` }] };
  }
  if (input.surface !== "homepage") errors.push({ field: "surface", message: "Only homepage packages can be imported." });

  const source = isRecord(input.source) ? input.source : {};
  const environment = ENVIRONMENTS.find((env) => env === source.environment);
  if (!environment) errors.push({ field: "source.environment", message: "The package does not say which environment it came from." });
  else if (environment === destination.environment) errors.push({ field: "source.environment", message: `This package came from ${environment}. Import it into a different environment.` });
  const host = typeof source.host === "string" ? source.host.toLowerCase() : "";
  if (!/^[a-z0-9.-]+$/.test(host)) errors.push({ field: "source.host", message: "The package source host is missing." });
  if (typeof source.versionId !== "string" || !VERSION_ID.test(source.versionId)) errors.push({ field: "source.versionId", message: "The package does not name a published version." });
  if (typeof source.publishedAt !== "string" || Number.isNaN(Date.parse(source.publishedAt))) errors.push({ field: "source.publishedAt", message: "The package publish time is missing." });
  if (source.sha !== null && source.sha !== undefined && (typeof source.sha !== "string" || !/^[a-f0-9]{7,40}$/.test(source.sha))) {
    errors.push({ field: "source.sha", message: "The package commit is not a Git SHA." });
  }
  if (typeof input.exportedAt !== "string" || Number.isNaN(Date.parse(input.exportedAt))) errors.push({ field: "exportedAt", message: "The package export time is missing." });
  // Shape only here; the server also requires an owner email (`OWNER_EMAILS`), which this isomorphic module cannot import.
  if (typeof input.exportedBy !== "string" || !input.exportedBy.includes("@")) errors.push({ field: "exportedBy", message: "The package does not say who exported it." });

  const content = validateHomepageContent(input.content);
  if (!content.ok) errors.push(...content.errors);
  else {
    content.content.links.forEach((link, index) => {
      let linkHost = "";
      try { linkHost = new URL(link.href).hostname.toLowerCase(); } catch { return; }
      if (linkHost === host || STAGING_HOST.test(linkHost)) {
        errors.push({ field: `links.${index}.href`, message: `${link.label} points at ${linkHost}, which is another environment. Link to the production page instead.` });
      }
    });
  }

  if (errors.length || !content.ok || !environment) return { ok: false, errors };
  return {
    ok: true,
    pkg: {
      schema: CONTENT_PACKAGE_SCHEMA,
      surface: "homepage",
      source: {
        environment,
        host,
        sha: typeof source.sha === "string" ? source.sha : null,
        versionId: source.versionId as string,
        publishedAt: source.publishedAt as string,
      },
      exportedAt: input.exportedAt as string,
      exportedBy: input.exportedBy as string,
      content: content.content,
    },
  };
}

/** Renders one field as readable text for the diff; hidden posts (#93) are listed by their editor labels. */
function fieldText(content: HomepageContent, field: keyof HomepageContent | "avatar.src" | "avatar.alt"): string {
  switch (field) {
    case "hiddenPosts": return (content.hiddenPosts ?? []).map((slug) => HOMEPAGE_POSTS.find((post) => post.slug === slug)?.label ?? slug).join("\n");
    case "highlights": return content.highlights.join("\n");
    case "links": return content.links.map((link) => `${link.label} → ${link.href}`).join("\n");
    case "stats": return content.stats.map((stat) => `${stat.value} ${stat.label}`).join("\n");
    // One line per circle: label, link, story, cover, and colours, so any change shows.
    case "circles": return content.circles.map((circle) => `${circle.label} → ${circle.href}${circle.story ? ` (story: ${circle.story})` : ""} · ${circle.cover === "image" ? circle.image : `icon: ${circle.icon}`} · ring ${circle.ring}, fill ${circle.fill}`).join("\n");
    case "avatar.src": return content.avatar.src;
    case "avatar.alt": return content.avatar.alt;
    case "avatar": return "";
    default: return content[field];
  }
}

/**
 * Field-level comparison of the destination's live content with a package.
 * Only changed fields are returned, in homepage order; `before` is empty
 * when the destination has never published (it shows the built page).
 * `hiddenPosts` lists the posts left out of the grid; missing counts as none.
 */
export function diffHomepageContent(before: HomepageContent | null, after: HomepageContent): ContentDiffEntry[] {
  const fields = ["handle", "name", "stats", "role", "focus", "highlights", "location", "links", "avatar.src", "avatar.alt", "greeting", "circles", "hiddenPosts"] as const;
  const entries: ContentDiffEntry[] = [];
  for (const field of fields) {
    const was = before ? fieldText(before, field) : "";
    const now = fieldText(after, field);
    if (was === now) continue;
    const label = field === "avatar.src" ? "Profile photo" : field === "avatar.alt" ? "Profile photo alt text" : field === "hiddenPosts" ? `${HIDDEN_POSTS_LABEL} (hidden)` : HOMEPAGE_FIELD_LABELS[field];
    entries.push({ field, label, before: was, after: now });
  }
  return entries;
}

/** Download name for a package, for example `homepage-staging-2026-12-07.json`. */
export function packageFileName(pkg: ContentPackage): string {
  return `homepage-${pkg.source.environment}-${pkg.exportedAt.slice(0, 10)}.json`;
}
