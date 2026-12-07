/**
 * Editable homepage content (#158): the schema, validation, and rendering of
 * the homepage fields the owner may change from the studio Site content tool.
 *
 * Only the profile header is editable in this first slice: the name heading,
 * role, focus line, highlight lines, location, profile links, and avatar
 * image. Everything else on the homepage stays in `static-source/index.html`.
 *
 * Each field fills one slot in `static-source/index.html`, written as
 * `<!--home:FIELD-->…<!--/home:FIELD-->`. The markup between the markers is the
 * built-in default; `applyHomepageContent` replaces it with escaped values.
 * `DEFAULT_HOMEPAGE_CONTENT` must render to exactly that default markup
 * (tests/site-content.test.mjs checks this), so a missing or unreadable
 * published version always falls back to the same page.
 *
 * Kept free of worker and framework imports so the owner editor, the worker,
 * and Node tests share one set of rules.
 */

/** A labelled link in the profile link row. */
export interface HomepageLink {
  /** Visible link text. */
  label: string;
  /** Site path (`/…`), `https://` URL, or `mailto:` address. */
  href: string;
}

/** The avatar image and its required alternative text. */
export interface HomepageImage {
  /** A built-in `/assets/…` image or an owner media library image (`/api/media/<id>`). */
  src: string;
  /** Alternative text read by assistive technology. */
  alt: string;
}

/** Every editable homepage field. All text is plain text; no markup is allowed. */
export interface HomepageContent {
  /** The page's `<h1>`. */
  name: string;
  /** Bold role line under the stats. */
  role: string;
  /** Muted skills or focus line. */
  focus: string;
  /** Short proof lines, one paragraph each. */
  highlights: string[];
  /** Muted location and availability line. */
  location: string;
  /** Profile link row (résumé, GitHub, LinkedIn, …). */
  links: HomepageLink[];
  /** Profile photo. */
  avatar: HomepageImage;
}

/** One validation problem, keyed by a field path such as `links.1.href`. */
export interface HomepageFieldError {
  field: string;
  message: string;
}

/** Result of `validateHomepageContent`: cleaned content, or every problem found. */
export type HomepageValidation =
  | { ok: true; content: HomepageContent }
  | { ok: false; errors: HomepageFieldError[] };

/** Owner-only API for homepage content; see `lib/site-content-server.ts`. */
export const SITE_CONTENT_API = "/api/site-content/homepage";

/** A saved draft. */
export interface HomepageDraft {
  content: HomepageContent;
  savedAt: string;
}

/** A published (or restored) homepage version. */
export interface HomepageVersion {
  versionId: string;
  publishedAt: string;
  content: HomepageContent;
  /** Set when this version was created by restoring an earlier one. */
  restoredFrom?: string;
}

/** Field names in the order the editor shows them; also the list of supported fields. */
export const HOMEPAGE_FIELDS = ["name", "role", "focus", "highlights", "location", "links", "avatar"] as const;

/** Character and item limits enforced on save, publish, and restore. */
export const HOMEPAGE_LIMITS = {
  name: 60,
  role: 120,
  focus: 160,
  highlight: 160,
  highlights: 6,
  location: 120,
  linkLabel: 40,
  links: 5,
  href: 300,
  alt: 200,
} as const;

/** Human labels used in validation messages and the editor. */
export const HOMEPAGE_FIELD_LABELS: Record<(typeof HOMEPAGE_FIELDS)[number], string> = {
  name: "Name heading",
  role: "Role line",
  focus: "Focus line",
  highlights: "Highlight lines",
  location: "Location line",
  links: "Profile links",
  avatar: "Profile photo",
};

/** The homepage as shipped in `static-source/index.html`; used before anything is published. */
export const DEFAULT_HOMEPAGE_CONTENT: HomepageContent = {
  name: "Diamond Brown",
  role: "Software Engineer Analyst @ ADP",
  focus: "Full-stack · React · TypeScript · C#/.NET · SQL",
  highlights: [
    "U.S. Secret clearance · Army National Guard since 2013",
    "Cut dev onboarding from two weeks to three days.",
    "Led a frontend accessibility refactor toward WCAG.",
  ],
  location: "Atlanta · open to remote or hybrid",
  links: [
    { label: "Résumé", href: "/assets/diamond-brown-resume.pdf" },
    { label: "github.com/GemsForge", href: "https://github.com/GemsForge" },
    { label: "LinkedIn", href: "https://www.linkedin.com/in/diamond-brown/" },
  ],
  avatar: { src: "/assets/profile-avatar-320.jpg", alt: "Diamond Brown smiling at the camera." },
};

/** Matches an owner media library image URL and captures its record id. */
export const MEDIA_IMAGE_PATTERN = /^\/api\/media\/([a-f0-9-]{36})$/;
/** Built-in images that may be used as the avatar. */
const ASSET_IMAGE_PATTERN = /^\/assets\/[a-z0-9][a-z0-9/_-]*\.(?:jpe?g|png|webp)$/;
/** Markup characters and control characters are rejected rather than escaped, so the owner sees what will publish. */
const UNSAFE_TEXT = /[<>\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

/**
 * Checks a homepage content object from an untrusted source (the editor or the
 * API). Unknown fields, missing fields, over-long text, markup, unsupported
 * links, and unsupported image sources are all reported with the field path;
 * text is trimmed in the returned content.
 *
 * @param input Parsed JSON, typically `{ name, role, … }`.
 * @returns `{ ok: true, content }` when every field is valid, otherwise every error found.
 */
export function validateHomepageContent(input: unknown): HomepageValidation {
  const errors: HomepageFieldError[] = [];
  if (!isRecord(input)) return { ok: false, errors: [{ field: "content", message: "Send the homepage fields as an object." }] };
  for (const key of Object.keys(input)) {
    if (!(HOMEPAGE_FIELDS as readonly string[]).includes(key)) errors.push({ field: key, message: `“${key}” is not an editable homepage field.` });
  }

  const text = (field: string, value: unknown, label: string, max: number) => {
    if (typeof value !== "string" || !value.trim()) {
      errors.push({ field, message: `${label} is required.` });
      return "";
    }
    const trimmed = value.trim();
    if (trimmed.length > max) errors.push({ field, message: `${label} must be ${max} characters or fewer.` });
    if (UNSAFE_TEXT.test(trimmed)) errors.push({ field, message: `${label} must be plain text. Remove < and > and any markup.` });
    return trimmed;
  };

  const name = text("name", input.name, HOMEPAGE_FIELD_LABELS.name, HOMEPAGE_LIMITS.name);
  const role = text("role", input.role, HOMEPAGE_FIELD_LABELS.role, HOMEPAGE_LIMITS.role);
  const focus = text("focus", input.focus, HOMEPAGE_FIELD_LABELS.focus, HOMEPAGE_LIMITS.focus);
  const location = text("location", input.location, HOMEPAGE_FIELD_LABELS.location, HOMEPAGE_LIMITS.location);

  const highlights: string[] = [];
  if (!Array.isArray(input.highlights) || input.highlights.length === 0) {
    errors.push({ field: "highlights", message: "Add at least one highlight line." });
  } else if (input.highlights.length > HOMEPAGE_LIMITS.highlights) {
    errors.push({ field: "highlights", message: `Use ${HOMEPAGE_LIMITS.highlights} highlight lines or fewer.` });
  } else {
    input.highlights.forEach((line, index) => highlights.push(text(`highlights.${index}`, line, `Highlight line ${index + 1}`, HOMEPAGE_LIMITS.highlight)));
  }

  const links: HomepageLink[] = [];
  if (!Array.isArray(input.links) || input.links.length === 0) {
    errors.push({ field: "links", message: "Add at least one profile link." });
  } else if (input.links.length > HOMEPAGE_LIMITS.links) {
    errors.push({ field: "links", message: `Use ${HOMEPAGE_LIMITS.links} profile links or fewer.` });
  } else {
    input.links.forEach((link, index) => {
      const row = isRecord(link) ? link : {};
      const label = text(`links.${index}.label`, row.label, `Link ${index + 1} text`, HOMEPAGE_LIMITS.linkLabel);
      const href = typeof row.href === "string" ? row.href.trim() : "";
      const hrefError = linkError(href);
      if (hrefError) errors.push({ field: `links.${index}.href`, message: `Link ${index + 1} address: ${hrefError}` });
      links.push({ label, href });
    });
  }

  const avatarInput = isRecord(input.avatar) ? input.avatar : {};
  const src = typeof avatarInput.src === "string" ? avatarInput.src.trim() : "";
  if (!ASSET_IMAGE_PATTERN.test(src) && !MEDIA_IMAGE_PATTERN.test(src)) {
    errors.push({ field: "avatar.src", message: "Choose a profile photo from the media library or upload one." });
  }
  const alt = text("avatar.alt", avatarInput.alt, "Profile photo alt text", HOMEPAGE_LIMITS.alt);

  if (errors.length) return { ok: false, errors };
  return { ok: true, content: { name, role, focus, highlights, location, links, avatar: { src, alt } } };
}

/**
 * Explains why a link address is not allowed, or returns null when it is.
 * Allowed: site paths (`/about/`, not `//host` or `/\host`), `https://` URLs, and `mailto:` addresses.
 */
export function linkError(href: string): string | null {
  if (!href) return "add an address.";
  if (href.length > HOMEPAGE_LIMITS.href) return `keep it under ${HOMEPAGE_LIMITS.href} characters.`;
  if (/\s/.test(href) || UNSAFE_TEXT.test(href) || /["'`]/.test(href)) return "remove spaces, quotes, and markup.";
  // Browsers read "\" as "/", so "/\host" would leave the site like "//host".
  if (href.includes("\\")) return "remove backslashes.";
  if (href.startsWith("/")) return href.startsWith("//") ? "use https:// for links to other sites." : null;
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return "use a site path such as /about/, an https:// address, or mailto:.";
  }
  if (url.protocol === "https:") return url.hostname ? null : "add the site name after https://.";
  if (url.protocol === "mailto:") return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(url.pathname) ? null : "use a full email address after mailto:.";
  return "only site paths, https:// addresses, and mailto: links are allowed.";
}

/** Outcome of an editor API call: response data, or a message and any field errors. */
export interface ApiResult<T> {
  data?: T;
  error?: string;
  errors?: HomepageFieldError[];
}

/** Shown when a request never reaches the site (offline, dropped connection). */
export const NETWORK_ERROR = "Could not reach the site. Check your connection and try again. Your edits are still here.";

/**
 * Sends an editor API request and never throws: a failed connection, an error
 * status, or a body that is not JSON all come back as `{ error }`, so the
 * editor can always show a message and re-enable its buttons.
 *
 * @param fetchImpl Injected for tests; defaults to the browser `fetch`.
 */
export async function requestJson<T>(url: string, init?: RequestInit, fetchImpl: typeof fetch = (...args) => fetch(...args)): Promise<ApiResult<T>> {
  let response: Response;
  try {
    response = await fetchImpl(url, init);
  } catch {
    return { error: NETWORK_ERROR };
  }
  const body = await response.json().catch(() => ({})) as T & { error?: string; errors?: HomepageFieldError[] };
  if (response.ok) return { data: body };
  return { error: body.error || "Something went wrong. Please try again.", errors: body.errors };
}

/** Editor state the unpublished-work helpers compare. */
export interface EditorWork {
  /** Working copy differs from the saved draft. */
  dirty: boolean;
  /** The last saved private draft, or null when none has been saved. */
  draft: Pick<HomepageDraft, "content"> | null;
  /** The version visitors see now, or null when nothing is published (the built-in content is live). */
  published: Pick<HomepageVersion, "content"> | null;
  /**
   * The draft's photo is an unpublished media library image in the Homepage
   * folder, for example one unpublished in Project assets after it went live.
   * Publishing again makes it visible, so there is still something to publish.
   * Callers leave this false for project-folder drafts, which publish refuses.
   */
  photoUnpublished?: boolean;
}

/** True when a saved draft exists and differs from what visitors see now. */
function draftDiffersFromLive({ draft, published }: EditorWork): boolean {
  return !!draft && JSON.stringify(draft.content) !== JSON.stringify(published?.content ?? DEFAULT_HOMEPAGE_CONTENT);
}

/**
 * True when there is something to publish: unsaved edits, or a saved draft
 * that differs from the live page, or a photo that is no longer published.
 * Publish is disabled otherwise, so the history repeats the live version
 * only to bring back its photo.
 */
export function hasUnpublishedChanges(work: EditorWork): boolean {
  return work.dirty || draftDiffersFromLive(work) || !!work.photoUnpublished;
}

/**
 * Names the work restoring an earlier version would throw away, for the
 * confirmation prompt, or returns null when nothing would be lost. Restore
 * replaces the draft with the restored version, so unsaved edits and a draft
 * that differs from the live page are both lost.
 */
export function describeRestoreLoss(work: EditorWork): string | null {
  const draft = draftDiffersFromLive(work);
  if (work.dirty && draft) return "your unsaved changes and your saved draft";
  if (work.dirty) return "your unsaved changes";
  return draft ? "your saved draft" : null;
}

/** Escapes text for HTML element content and double-quoted attributes. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] as string);
}

/** Renders the inner markup of every homepage slot from validated content. */
export function renderHomepageSlots(content: HomepageContent): Record<(typeof HOMEPAGE_FIELDS)[number], string> {
  return {
    name: escapeHtml(content.name),
    role: escapeHtml(content.role),
    focus: escapeHtml(content.focus),
    highlights: content.highlights.map((line) => `<p>${escapeHtml(line)}</p>`).join(""),
    location: escapeHtml(content.location),
    // Other sites open in a new tab without access to this page; site paths and email stay in place.
    links: content.links
      .map(({ label, href }) => `<a href="${escapeHtml(href)}"${href.startsWith("https://") ? ' target="_blank" rel="noopener noreferrer"' : ""}>${escapeHtml(label)}</a>`)
      .join(""),
    // Fixed dimensions keep the layout stable; CSS crops any aspect ratio to the circle.
    avatar: `<img class="sp-avatar" src="${escapeHtml(content.avatar.src)}" alt="${escapeHtml(content.avatar.alt)}" width="320" height="320" fetchpriority="high">`,
  };
}

/**
 * Replaces each `<!--home:FIELD-->…<!--/home:FIELD-->` slot in the homepage
 * HTML with the rendered content, keeping the markers so the result can be
 * rendered again. Content must already be validated.
 *
 * @throws When a slot is missing, so a homepage source change cannot silently drop editable fields.
 */
export function applyHomepageContent(html: string, content: HomepageContent): string {
  let result = html;
  for (const [field, markup] of Object.entries(renderHomepageSlots(content))) {
    const pattern = new RegExp(`(<!--home:${field}-->)[\\s\\S]*?(<!--/home:${field}-->)`);
    if (!pattern.test(result)) throw new Error(`The homepage has no ${field} slot.`);
    result = result.replace(pattern, (_match, open: string, close: string) => `${open}${markup}${close}`);
  }
  return result;
}

/** True for plain objects (not arrays or null). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
