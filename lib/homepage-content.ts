import type { ContentAudit } from "./content-audit.ts";
/**
 * Editable homepage content (#158): the schema, validation, and rendering of
 * the homepage fields the owner may change from the studio Site content tool.
 *
 * Editable components: the profile header (name heading, role, focus line,
 * highlight lines, location, profile links, avatar image; #158; plus the top
 * bar handle, the stat counts, the photo greeting, and the highlight circles
 * under the header; #235) and which
 * project posts appear in the homepage grid (`hiddenPosts`; #93). Everything
 * else on the homepage stays in `content/pages/home.ts` and the project
 * catalog (`scripts/project-catalog.mts`).
 *
 * Each profile field fills one slot in the homepage (`components/pages/home.tsx`), written as
 * `<!--home:FIELD-->…<!--/home:FIELD-->`. The markup between the markers is the
 * built-in default; `applyHomepageContent` replaces it with escaped values.
 * `DEFAULT_HOMEPAGE_CONTENT` must render to exactly that default markup
 * (tests/site-content.test.mjs checks this), so a missing or unreadable
 * published version always falls back to the same page.
 *
 * Each project post is wrapped at build time (`scripts/prepare-pages.mjs`) in
 * `<!--post:SLUG-->…<!--/post:SLUG-->` (its grid tile) and
 * `<!--postview:SLUG-->…<!--/postview:SLUG-->` (its story in the post viewer).
 * Hiding a post removes both, so the grid and the viewer stay in step.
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

/** One profile stat, such as "7 projects": a short count and what it counts. */
export interface HomepageStat {
  /** The bold count, such as "7" or "10+". */
  value: string;
  /** What is counted, such as "projects". */
  label: string;
}

/** Built-in line icons a highlight circle can show instead of an image; paths are drawn on a 24 × 24 grid. */
export const CIRCLE_ICONS = {
  document: { label: "Document", paths: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"></path><path d="M14 3v5h5M9 13h6M9 17h6"></path>' },
  mail: { label: "Envelope", paths: '<rect x="3" y="5" width="18" height="14" rx="2"></rect><path d="m4 7 8 6 8-6"></path>' },
  link: { label: "Link", paths: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"></path><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"></path>' },
  briefcase: { label: "Briefcase", paths: '<rect x="3" y="7" width="18" height="13" rx="2"></rect><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M3 13h18"></path>' },
  code: { label: "Code", paths: '<path d="m8 8-4 4 4 4M16 8l4 4-4 4M14 5l-4 14"></path>' },
  star: { label: "Star", paths: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9z"></path>' },
  shield: { label: "Shield", paths: '<path d="M12 3 5 6v6c0 4.4 3 7.7 7 9 4-1.3 7-4.6 7-9V6z"></path>' },
  book: { label: "Book", paths: '<path d="M4 5a2 2 0 0 1 2-2h14v15H6a2 2 0 0 0-2 2z"></path><path d="M4 20a2 2 0 0 0 2 1h14"></path>' },
} as const;
export type CircleIcon = keyof typeof CIRCLE_ICONS;

/**
 * Ring colours for highlight circles. Each name maps to a CSS rule in
 * `static-source/assets/site.css` (`[data-ring=NAME]`), so colours follow the
 * light and dark themes instead of storing raw hex values.
 */
export const CIRCLE_RINGS = { accent: "Forest green", sage: "Sage", sand: "Sand", gold: "Gold", ink: "Ink" } as const;
export type CircleRing = keyof typeof CIRCLE_RINGS;

/** Fill colours behind a circle's image or icon (`[data-fill=NAME]` in site.css); icons switch to a readable stroke on each. */
export const CIRCLE_FILLS = { surface: "Light", muted: "Stone", mint: "Mint", forest: "Forest", paper: "Page colour" } as const;
export type CircleFill = keyof typeof CIRCLE_FILLS;

/**
 * Experience stories in the homepage highlight dialog (`data-highlight-view`
 * in `components/pages/home.tsx`). A circle may open one of them; otherwise it
 * follows its link. Story text itself stays in `content/pages/home.ts`.
 */
export const CIRCLE_STORIES = { adp: "ADP", gemsforge: "GemsForge", apprentice: "Apprenticeship", army: "Army National Guard" } as const;
export type CircleStory = keyof typeof CIRCLE_STORIES;

/** Built-in logos offered as circle covers, besides published media library images. */
export const CIRCLE_BUILT_IN_IMAGES = [
  { src: "/assets/experience-logos/adp.png", label: "ADP logo" },
  { src: "/assets/experience-logos/gemsforge.png", label: "GemsForge crest" },
  { src: "/assets/experience-logos/ust-step-it-up.png", label: "UST Step It Up logo" },
  { src: "/assets/experience-logos/army-national-guard.png", label: "Army National Guard seal" },
] as const;

/** One circle in the highlights row under the profile header (#235). */
export interface HomepageCircle {
  /** Visible name under the circle; it is also the link's accessible name. */
  label: string;
  /** Where the circle goes: a site path, `https://` URL, or `mailto:` address. */
  href: string;
  /** Experience story the circle opens in the dialog, or "" to follow the link. */
  story: CircleStory | "";
  /** Whether the circle shows `image` or `icon`; both are kept so switching back is lossless. */
  cover: "image" | "icon";
  /** Built-in `/assets/` image or published media library image; "" when unused. Decorative. */
  image: string;
  /** Built-in icon drawn when `cover` is "icon". */
  icon: CircleIcon;
  /** Ring colour name. */
  ring: CircleRing;
  /** Fill colour name. */
  fill: CircleFill;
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
  /** Handle shown as the homepage top bar's home link, such as "diamond.brown" (#235). */
  handle: string;
  /** Counts beside the name, such as projects and roles; résumé facts, never social engagement (#235). */
  stats: HomepageStat[];
  /** Message typed beside the photo when a visitor hovers or taps it (#235). */
  greeting: string;
  /** Highlight circles under the profile header, in display order (#235). */
  circles: HomepageCircle[];
  /**
   * Slugs of project posts left out of the homepage grid (#93), from
   * `HOMEPAGE_POSTS`. Optional so versions published before #93 stay valid;
   * missing means every post is shown. Validation always returns an array.
   */
  hiddenPosts?: string[];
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
export interface HomepageDraft extends ContentAudit {
  content: HomepageContent;
  savedAt: string;
}

/** A published (or restored) homepage version. */
export interface HomepageVersion extends ContentAudit {
  versionId: string;
  publishedAt: string;
  content: HomepageContent;
  /** Set when this version was created by restoring an earlier one. */
  restoredFrom?: string;
}

/** Profile header fields in the order the editor shows them; each one fills a `home:FIELD` slot. */
export const HOMEPAGE_FIELDS = ["name", "role", "focus", "highlights", "location", "links", "avatar", "handle", "stats", "greeting", "circles"] as const;

/**
 * Fields added after content was first stored (#235). Drafts, versions, and
 * content packages saved before then do not carry them, so a missing value
 * means the built-in default instead of an error.
 */
const LATER_FIELDS = ["handle", "stats", "greeting", "circles"] as const;

/** Every key the homepage content object may carry: the profile slots plus post visibility. */
const CONTENT_KEYS: readonly string[] = [...HOMEPAGE_FIELDS, "hiddenPosts"];

/**
 * Project posts in the homepage grid, in grid order, with the label the editor
 * shows. Must list exactly the `category: "project"` posts in
 * `scripts/project-catalog.mts` (tests/site-content.test.mjs checks the built
 * page has a slot for each), so the owner can only hide posts that exist.
 *
 * Kept separate from `PROJECT_REGISTRY` (`lib/project-registry.ts`) on purpose:
 * the registry is the stable list of media attachment folders, in its own
 * order, with a non-post `homepage` folder, and a project must stay there after
 * it leaves the grid so its stored images are not orphaned. This list follows
 * the grid instead, and the catalog cannot be imported here because it pulls
 * in build-only icon data. tests/site-content.test.mjs checks that every post
 * here has a registry folder and that the two slug sets stay in sync.
 */
export const HOMEPAGE_POSTS = [
  { slug: "auralogbook", label: "Aura Logbook" },
  { slug: "notion-api-shortcuts", label: "Notion API integration" },
  { slug: "dev-wiki", label: "GemsForge DevWiki" },
  { slug: "75-hard-automation", label: "75 Days of Discipline" },
  { slug: "hair-log", label: "Hair Care Log" },
  { slug: "dynamic-folder-structures", label: "Dynamic Folder Structures" },
  { slug: "apple-ecosystem", label: "Apple-native Operating System" },
] as const;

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
  handle: 40,
  statValue: 8,
  statLabel: 24,
  stats: 3,
  greeting: 40,
  circleLabel: 16,
  circles: 8,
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
  handle: "Top bar handle",
  stats: "Profile stats",
  greeting: "Photo greeting",
  circles: "Highlight circles",
};

/** Editor and validation label for the project post visibility group (#93). */
export const HIDDEN_POSTS_LABEL = "Project posts on the homepage";

/** The homepage as shipped in `content/pages/home.ts`; used before anything is published. */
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
  handle: "diamond.brown",
  stats: [
    { value: "7", label: "projects" },
    { value: "4", label: "roles" },
  ],
  greeting: "Hello World",
  circles: [
    { label: "ADP", href: "/work/enterprise-applications/", story: "adp", cover: "image", image: "/assets/experience-logos/adp.png", icon: "briefcase", ring: "accent", fill: "surface" },
    { label: "GemsForge", href: "/work/gemsforge-business-systems/", story: "gemsforge", cover: "image", image: "/assets/experience-logos/gemsforge.png", icon: "briefcase", ring: "accent", fill: "surface" },
    { label: "Apprentice", href: "/assets/diamond-brown-resume.pdf", story: "apprentice", cover: "image", image: "/assets/experience-logos/ust-step-it-up.png", icon: "briefcase", ring: "sand", fill: "surface" },
    { label: "Résumé", href: "/assets/diamond-brown-resume.pdf", story: "", cover: "icon", image: "", icon: "document", ring: "sage", fill: "mint" },
    { label: "Contact", href: "mailto:diamondbrown.tech@gmail.com", story: "", cover: "icon", image: "", icon: "mail", ring: "accent", fill: "forest" },
    { label: "Army Guard", href: "/about/", story: "army", cover: "image", image: "/assets/experience-logos/army-national-guard.png", icon: "shield", ring: "accent", fill: "muted" },
  ],
  hiddenPosts: [],
};

/** Matches an owner media library image URL and captures its record id. */
export const MEDIA_IMAGE_PATTERN = /^\/api\/media\/([a-f0-9-]{36})$/;
/** Built-in images that may be used as the avatar. */
const ASSET_IMAGE_PATTERN = /^\/assets\/[a-z0-9][a-z0-9/_-]*\.(?:jpe?g|png|webp)$/;
/** Markup characters and control characters are rejected rather than escaped, so the owner sees what will publish. */
const UNSAFE_TEXT = /[<>\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

/** Options for `validateHomepageContent`. */
export interface HomepageValidationOptions {
  /**
   * True when reading content that was already accepted and stored (a draft
   * or a published version), as opposed to a new save from the editor.
   * Stored content may name a project post that has since been renamed or
   * removed from `HOMEPAGE_POSTS`; those hidden slugs are dropped instead of
   * failing, so one stale slug cannot revert the published homepage to the
   * built default or block a restore. Every other rule stays strict.
   */
  stored?: boolean;
}

/**
 * Checks a homepage content object from an untrusted source (the editor or the
 * API). Unknown fields, missing fields, over-long text, markup, unsupported
 * links, and unsupported image sources are all reported with the field path;
 * text is trimmed in the returned content.
 *
 * @param input Parsed JSON, typically `{ name, role, … }`.
 * @param options `{ stored: true }` when reading stored drafts or versions; see `HomepageValidationOptions`.
 * @returns `{ ok: true, content }` when every field is valid, otherwise every error found.
 */
export function validateHomepageContent(input: unknown, options: HomepageValidationOptions = {}): HomepageValidation {
  const errors: HomepageFieldError[] = [];
  if (!isRecord(input)) return { ok: false, errors: [{ field: "content", message: "Send the homepage fields as an object." }] };
  for (const key of Object.keys(input)) {
    if (!CONTENT_KEYS.includes(key)) errors.push({ field: key, message: `“${key}” is not an editable homepage field.` });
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

  // Fields added in #235 fall back to the built-in default when absent (see LATER_FIELDS).
  const later = { ...Object.fromEntries(LATER_FIELDS.map((key) => [key, structuredClone(DEFAULT_HOMEPAGE_CONTENT[key])])), ...Object.fromEntries(LATER_FIELDS.filter((key) => input[key] !== undefined).map((key) => [key, input[key]])) };
  const handle = text("handle", later.handle, HOMEPAGE_FIELD_LABELS.handle, HOMEPAGE_LIMITS.handle);
  const greeting = text("greeting", later.greeting, HOMEPAGE_FIELD_LABELS.greeting, HOMEPAGE_LIMITS.greeting);
  const stats: HomepageStat[] = [];
  if (!Array.isArray(later.stats) || later.stats.length === 0) {
    errors.push({ field: "stats", message: "Add at least one stat." });
  } else if (later.stats.length > HOMEPAGE_LIMITS.stats) {
    errors.push({ field: "stats", message: `Use ${HOMEPAGE_LIMITS.stats} stats or fewer.` });
  } else {
    later.stats.forEach((stat, index) => {
      const row = isRecord(stat) ? stat : {};
      stats.push({
        value: text(`stats.${index}.value`, row.value, `Stat ${index + 1} count`, HOMEPAGE_LIMITS.statValue),
        label: text(`stats.${index}.label`, row.label, `Stat ${index + 1} label`, HOMEPAGE_LIMITS.statLabel),
      });
    });
  }

  const circles = validateCircles(later.circles, errors);

  const hiddenPosts = validateHiddenPosts(input.hiddenPosts, errors, options.stored ?? false);

  if (errors.length) return { ok: false, errors };
  return { ok: true, content: { name, role, focus, highlights, location, links, avatar: { src, alt }, handle, stats, greeting, circles, hiddenPosts } };
}

/**
 * Checks the highlight circles (#235): one to `HOMEPAGE_LIMITS.circles`, each
 * with a plain-text label, a supported link, a known story (or none), a cover
 * image when the cover is an image, and colour and icon names from the
 * built-in lists. Errors use paths such as `circles.2.image`.
 *
 * @param value The untrusted circle list.
 * @param errors Receives any problems found.
 * @returns The cleaned circles (callers check `errors`).
 */
function validateCircles(value: unknown, errors: HomepageFieldError[]): HomepageCircle[] {
  if (!Array.isArray(value) || value.length === 0) {
    errors.push({ field: "circles", message: "Add at least one highlight circle." });
    return [];
  }
  if (value.length > HOMEPAGE_LIMITS.circles) {
    errors.push({ field: "circles", message: `Use ${HOMEPAGE_LIMITS.circles} highlight circles or fewer.` });
    return [];
  }
  const oneOf = <T extends string>(list: Record<T, unknown>, raw: unknown, field: string, message: string): T => {
    if (typeof raw === "string" && Object.hasOwn(list, raw)) return raw as T;
    errors.push({ field, message });
    return Object.keys(list)[0] as T;
  };
  return value.map((entry, index) => {
    const row = isRecord(entry) ? entry : {};
    const name = `Circle ${index + 1}`;
    const rawLabel = typeof row.label === "string" ? row.label.trim() : "";
    if (!rawLabel) errors.push({ field: `circles.${index}.label`, message: `${name} label is required.` });
    else if (rawLabel.length > HOMEPAGE_LIMITS.circleLabel) errors.push({ field: `circles.${index}.label`, message: `${name} label must be ${HOMEPAGE_LIMITS.circleLabel} characters or fewer.` });
    else if (UNSAFE_TEXT.test(rawLabel)) errors.push({ field: `circles.${index}.label`, message: `${name} label must be plain text. Remove < and > and any markup.` });
    const href = typeof row.href === "string" ? row.href.trim() : "";
    const hrefError = linkError(href);
    if (hrefError) errors.push({ field: `circles.${index}.href`, message: `${name} link: ${hrefError}` });
    const story = row.story === "" || row.story === undefined ? "" : oneOf(CIRCLE_STORIES, row.story, `circles.${index}.story`, `${name}: choose a story from the list, or none.`);
    const cover = row.cover === "icon" ? "icon" : row.cover === "image" ? "image" : (errors.push({ field: `circles.${index}.cover`, message: `${name}: choose an image or an icon.` }), "icon");
    const image = typeof row.image === "string" ? row.image.trim() : "";
    if (cover === "image" && !ASSET_IMAGE_PATTERN.test(image) && !MEDIA_IMAGE_PATTERN.test(image)) {
      errors.push({ field: `circles.${index}.image`, message: `${name}: choose a cover image.` });
    }
    return {
      label: rawLabel,
      href,
      story,
      cover,
      image: cover === "image" || ASSET_IMAGE_PATTERN.test(image) || MEDIA_IMAGE_PATTERN.test(image) ? image : "",
      icon: oneOf(CIRCLE_ICONS, row.icon, `circles.${index}.icon`, `${name}: choose an icon from the list.`),
      ring: oneOf(CIRCLE_RINGS, row.ring, `circles.${index}.ring`, `${name}: choose a ring colour from the list.`),
      fill: oneOf(CIRCLE_FILLS, row.fill, `circles.${index}.fill`, `${name}: choose a fill colour from the list.`),
    };
  });
}

/**
 * Checks the hidden post list (#93): optional, each entry a known
 * `HOMEPAGE_POSTS` slug, and at least one post must stay visible so the grid
 * is never empty. Duplicates are dropped and the result follows grid order.
 *
 * For stored content, unknown slugs (a post renamed or removed since it was
 * hidden) are dropped silently. If that leaves every current post hidden,
 * which only happens when the one visible post was removed from the grid,
 * every post is shown again rather than serving an empty grid or failing.
 *
 * @param value The untrusted `hiddenPosts` value; `undefined` means none hidden.
 * @param errors Receives any problems found, keyed `hiddenPosts`.
 * @param stored True when reading stored content; see `HomepageValidationOptions.stored`.
 * @returns The cleaned slug list in grid order (empty when invalid; callers check `errors`).
 */
function validateHiddenPosts(value: unknown, errors: HomepageFieldError[], stored: boolean): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((slug) => typeof slug !== "string")) {
    errors.push({ field: "hiddenPosts", message: `${HIDDEN_POSTS_LABEL}: send the hidden posts as a list.` });
    return [];
  }
  const known = HOMEPAGE_POSTS.map((post) => post.slug as string);
  const unknown = value.filter((slug) => !known.includes(slug));
  if (unknown.length && !stored) {
    errors.push({ field: "hiddenPosts", message: `${HIDDEN_POSTS_LABEL}: “${unknown[0]}” is not a homepage project post.` });
    return [];
  }
  const hidden = known.filter((slug) => value.includes(slug));
  if (hidden.length === known.length) {
    if (stored) return [];
    errors.push({ field: "hiddenPosts", message: `${HIDDEN_POSTS_LABEL}: keep at least one project post visible.` });
  }
  return hidden;
}

/**
 * The hidden post list after the owner checks (`show`) or unchecks a post in
 * the editor (#93). The result is always in grid order without duplicates, so
 * the saved draft does not depend on the order the boxes were clicked.
 *
 * @param hidden Slugs hidden now.
 * @param slug The post whose box changed.
 * @param show True when the box was checked (show the post), false to hide it.
 * @returns The new hidden slug list in `HOMEPAGE_POSTS` order.
 */
export function togglePostHidden(hidden: readonly string[], slug: string, show: boolean): string[] {
  const next = show ? hidden.filter((item) => item !== slug) : [...hidden, slug];
  return HOMEPAGE_POSTS.map((post) => post.slug as string).filter((item) => next.includes(item));
}

/**
 * True when `slug` is the only post still shown, so its box must stay checked
 * (the server refuses hiding every post; see `validateHiddenPosts`).
 *
 * @param hidden Slugs hidden now.
 * @param slug The post whose box is being rendered.
 */
export function isLastVisiblePost(hidden: readonly string[], slug: string): boolean {
  const visible = HOMEPAGE_POSTS.filter((post) => !hidden.includes(post.slug));
  return visible.length === 1 && visible[0].slug === slug;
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

/**
 * True when two content objects would publish the same homepage. A missing
 * `hiddenPosts` (versions and drafts saved before #93) counts as `[]`, so an
 * older draft is not reported as changed after a post is unchecked and checked
 * again. Used for the editor's unsaved-changes state and by the unpublished-work
 * helpers below (`hasUnpublishedChanges`, `describeRestoreLoss`).
 */
export function sameHomepageContent(a: HomepageContent, b: HomepageContent): boolean {
  const normal = (content: HomepageContent) => JSON.stringify({ ...content, hiddenPosts: content.hiddenPosts ?? [] });
  return normal(a) === normal(b);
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
  return !!draft && !sameHomepageContent(draft.content, published?.content ?? DEFAULT_HOMEPAGE_CONTENT);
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
    // The whole home link, so its accessible name follows the name heading.
    handle: `<a class="site-handle" href="/" aria-label="${escapeHtml(content.name)} portfolio home">${escapeHtml(content.handle)}</a>`,
    stats: content.stats.map(({ value, label }) => `<li><strong>${escapeHtml(value)}</strong> ${escapeHtml(label)}</li>`).join(""),
    // creator-profile.js types data-hello-text when the photo is hovered or tapped.
    greeting: `<span class="sp-hello-text" data-hello-text="${escapeHtml(content.greeting)}"></span>`,
    circles: renderCircles(content.circles),
  };
}

/**
 * Renders the highlight circles. A circle with a story keeps `data-highlight-link`
 * so `creator-profile.js` opens the story dialog; others follow their link, and
 * other sites open in a new tab. The first email circle carries `id="contact"`,
 * the target of the top bar's Contact link. Covers are decorative, so the
 * visible label is each link's accessible name.
 */
function renderCircles(circles: HomepageCircle[]): string {
  const contactIndex = circles.findIndex((circle) => circle.href.startsWith("mailto:"));
  return circles.map((circle, index) => {
    const cover = circle.cover === "image"
      ? `<img src="${escapeHtml(circle.image)}" alt="" aria-hidden="true" width="512" height="512">`
      : `<svg aria-hidden="true" focusable="false" viewBox="0 0 24 24">${CIRCLE_ICONS[circle.icon].paths}</svg>`;
    const target = circle.href.startsWith("https://") ? ' target="_blank" rel="noopener noreferrer"' : "";
    const story = circle.story ? ` data-highlight-link="${circle.story}"` : "";
    return `<li${index === contactIndex ? ' id="contact"' : ""}><a href="${escapeHtml(circle.href)}"${target}${story}><span class="sp-highlight-ring" data-ring="${circle.ring}" data-fill="${circle.fill}">${cover}</span><span class="sp-highlight-label">${escapeHtml(circle.label)}</span></a></li>`;
  }).join("");
}

/**
 * Replaces each `<!--home:FIELD-->…<!--/home:FIELD-->` slot in the homepage
 * HTML with the rendered content, keeping the markers so the result can be
 * rendered again, then removes the grid tile and viewer story of every hidden
 * project post (#93). Content must already be validated.
 *
 * @throws When a profile slot, or a slot of a post being hidden, is missing,
 * so a homepage source change cannot silently drop editable fields.
 */
export function applyHomepageContent(html: string, content: HomepageContent): string {
  let result = html;
  for (const [field, markup] of Object.entries(renderHomepageSlots(content))) {
    const pattern = new RegExp(`(<!--home:${field}-->)[\\s\\S]*?(<!--/home:${field}-->)`);
    if (!pattern.test(result)) throw new Error(`The homepage has no ${field} slot.`);
    result = result.replace(pattern, (_match, open: string, close: string) => `${open}${markup}${close}`);
  }
  for (const slug of content.hiddenPosts ?? []) {
    for (const marker of ["post", "postview"]) {
      const pattern = new RegExp(`<!--${marker}:${slug}-->[\\s\\S]*?<!--/${marker}:${slug}-->`);
      if (!pattern.test(result)) throw new Error(`The homepage has no ${marker} slot for ${slug}.`);
      result = result.replace(pattern, "");
    }
  }
  return result;
}

/** True for plain objects (not arrays or null). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
