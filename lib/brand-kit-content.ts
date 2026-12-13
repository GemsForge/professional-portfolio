/**
 * Editable Brand kit content (#240): the types, the starting values, the
 * validation shared by the editor and the API, the computed contrast pairs, and
 * the two downloads (the brand book HTML and BRAND.md).
 *
 * The live brand guide is the BRAND Google Doc (`BRAND_GUIDE_DOC`, #369); the
 * saved kit feeds the studio's downloads and previews. Before a save it starts from the values mirrored from the Drive BRAND.md in
 * `lib/brand-guide.ts` (#159), which also still feeds the email templates.
 * Audience rules and platform treatments stay read-only here; they are written
 * into BRAND.md and the brand book from `lib/brand-guide.ts` as they are.
 *
 * Scope: there is one kit, the current GemsForge brand; do not add multiple or
 * per-client kits. The saved kit is a reference: nothing outside the Brand kit
 * reads it, so it does not restyle the studio, the site, or the email
 * templates (those still use `lib/brand-guide.ts`). Making it drive the app
 * needs new studio settings first.
 *
 * Kept free of framework imports so Node tests can check the rules directly.
 * Every value that reaches HTML or Markdown is escaped by the renderers below.
 */
import {
  BRAND_AUDIENCE_RULES,
  BRAND_AUDIENCE_TEST,
  BRAND_CONTACTS,
  BRAND_CONTACT_NOTE,
  BRAND_LOGO_RULES,
  BRAND_PALETTE,
  BRAND_PLATFORMS,
  BRAND_TYPE_AND_VOICE,
  contrastRatio,
} from "./brand-guide.ts";

/** Owner-only Brand kit API root; see `lib/brand-kit-server.ts`. */
export const BRAND_KIT_API = "/api/brand-kit";

/** WCAG 2.1 AA minimum contrast for body text. */
export const AA_CONTRAST = 4.5;

/** Upload limits: banners, images and fonts are embedded in the brand book, so they stay small. */
export const BRAND_LIMITS = {
  imageBytes: 3 * 1024 * 1024,
  fontBytes: 2 * 1024 * 1024,
  banners: 4,
  colors: 12,
  rules: 12,
  contacts: 10,
  customFonts: 6,
} as const;

/** Uploadable file types by extension; the extension is part of the stored asset id. */
export const BRAND_IMAGE_TYPES = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" } as const;
export const BRAND_FONT_TYPES = { woff2: "font/woff2", woff: "font/woff", ttf: "font/ttf", otf: "font/otf" } as const;
export type BrandImageExt = keyof typeof BRAND_IMAGE_TYPES;
export type BrandFontExt = keyof typeof BRAND_FONT_TYPES;

/** Asset ids are `<uuid>.<ext>`: the server names every upload, so ids never carry user text. */
const ASSET_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp|woff2|woff|ttf|otf)$/;

/** An uploaded image (logo or banner) and its alt text. */
export interface BrandImage { id: string; alt: string }
/** A banner: an uploaded image with a short label, such as "Email header". */
export interface BrandBanner extends BrandImage { label: string }
/** An uploaded font file, kept with the name it was uploaded as. */
export interface BrandFontFile { id: string; name: string }
/** One typeface role: a CSS family name, its fallback stack, and an optional uploaded file. */
export interface BrandFont { family: string; fallback: string; file: BrandFontFile | null }
/** The typeface roles a kit defines; `code` (added after the first release) covers code samples and hex values. */
export type BrandFontRole = "headings" | "body" | "code";
/** Font roles in display order, with the label the editor, BRAND.md and the brand book use. */
export const BRAND_FONT_ROLES: readonly { role: BrandFontRole; label: string }[] = [
  { role: "headings", label: "Headings" },
  { role: "body", label: "Body text" },
  { role: "code", label: "Code" },
];
/** Starting code font; kits saved before the code role existed get it on load. */
export const DEFAULT_CODE_FONT: BrandFont = { family: "Menlo", fallback: "Consolas, Courier New, monospace", file: null };
/**
 * Platforms an owner-added font type can be assigned to, from the platform
 * treatments. Kits save the stable `id`, so renaming a platform keeps assignments.
 */
export const BRAND_FONT_PLATFORMS: readonly { id: string; label: string }[] = BRAND_PLATFORMS.map((row) => ({ id: row.id, label: row.platform }));
/** Display names for saved platform ids, in platform order. */
export const brandPlatformLabels = (ids: readonly string[]) => BRAND_FONT_PLATFORMS.filter((item) => ids.includes(item.id)).map((item) => item.label);
/**
 * An owner-added font type (for example "Display" or "Captions"): a label,
 * the font, and the ids of the platforms it is used on (at least one, from
 * `BRAND_FONT_PLATFORMS`).
 */
export interface BrandCustomFont extends BrandFont { label: string; platforms: string[] }
/** One brand color and what it is for. */
export interface BrandKitColor { name: string; hex: string; role: string }
/** One contact address and what it is for. */
export interface BrandKitContact { address: string; role: string }

/** Everything the owner edits in the Brand kit. */
export interface BrandKitContent {
  identity: { name: string; tagline: string };
  logo: BrandImage | null;
  logoOnDark: BrandImage | null;
  banners: BrandBanner[];
  logoRules: string[];
  colors: BrandKitColor[];
  /** The three fixed roles, owner-added font types (`custom`, since #240), and notes. */
  type: { headings: BrandFont; body: BrandFont; code: BrandFont; custom: BrandCustomFont[]; notes: string };
  voice: string[];
  contacts: BrandKitContact[];
  contactNote: string;
}

/** The saved kit in R2: content plus when it was saved (also the optimistic-concurrency token). */
export interface BrandKitSaved { content: BrandKitContent; savedAt: string }
/** One immutable saved version, kept for History and Restore. */
export interface BrandKitVersion { versionId: string; savedAt: string; content: BrandKitContent; restoredFrom?: string }

/**
 * Starting values before the first save: today's BRAND.md mirror (#159).
 * No logo or banner files exist in storage yet, so those start empty.
 */
export const DEFAULT_BRAND_KIT: BrandKitContent = {
  identity: { name: "GemsForge", tagline: "" },
  logo: null,
  logoOnDark: null,
  banners: [],
  logoRules: [...BRAND_LOGO_RULES],
  colors: BRAND_PALETTE.map(({ name, hex, role }) => ({ name, hex, role })),
  type: {
    headings: { family: "Georgia", fallback: "serif", file: null },
    body: { family: "Avenir Next", fallback: "Arial, Helvetica, sans-serif", file: null },
    code: DEFAULT_CODE_FONT,
    custom: [],
    notes: BRAND_TYPE_AND_VOICE.body.replace(/^Avenir Next \(Arial or Helvetica fallback\)\.\s*/, ""),
  },
  voice: [...BRAND_TYPE_AND_VOICE.voice],
  contacts: BRAND_CONTACTS.map(({ address, role }) => ({ address, role })),
  contactNote: BRAND_CONTACT_NOTE,
};

/** Editor sections that own fields, used to open the section that holds an error. */
export type BrandEditSection = "logo" | "palette" | "type" | "contacts";

/** One field problem; `field` is a dotted path such as `colors.2.hex` or `banners.0.alt`. */
export interface BrandKitFieldError { field: string; message: string }

/** Section that holds a field path, so the editor can switch to it before focusing the field. */
export function brandSectionOf(field: string): BrandEditSection {
  if (field.startsWith("colors")) return "palette";
  if (field.startsWith("type") || field.startsWith("voice")) return "type";
  if (field.startsWith("contact")) return "contacts";
  return "logo";
}

/** DOM id for a field path; the editor gives each input this id so error links can focus it. */
export const brandFieldId = (field: string) => `brand-${field.replace(/\./g, "-")}`;

/** Content type for a stored asset id, from its extension; null for anything else. */
export function brandAssetType(id: string): string | null {
  if (!ASSET_ID.test(id)) return null;
  const ext = id.slice(id.lastIndexOf(".") + 1);
  return (BRAND_IMAGE_TYPES as Record<string, string>)[ext] ?? (BRAND_FONT_TYPES as Record<string, string>)[ext] ?? null;
}
/** True for a stored image id (PNG, JPEG or WebP). */
export const isBrandImageId = (id: unknown): id is string => typeof id === "string" && (brandAssetType(id) ?? "").startsWith("image/");
/** True for a stored font id (WOFF2, WOFF, TTF or OTF). */
export const isBrandFontId = (id: unknown): id is string => typeof id === "string" && (brandAssetType(id) ?? "").startsWith("font/");

/**
 * Checks an upload's first bytes against its claimed type so a renamed file
 * (or an SVG or HTML file posing as an image) is refused.
 *
 * @returns The extension to store it under, or null when the bytes match no allowed type.
 */
export function sniffBrandUpload(bytes: Uint8Array, kind: "image" | "font"): BrandImageExt | BrandFontExt | null {
  const ascii = (start: number, text: string) => [...text].every((char, index) => bytes[start + index] === char.charCodeAt(0));
  if (kind === "image") {
    if (bytes[0] === 0x89 && ascii(1, "PNG")) return "png";
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
    if (ascii(0, "RIFF") && ascii(8, "WEBP")) return "webp";
    return null;
  }
  if (ascii(0, "wOF2")) return "woff2";
  if (ascii(0, "wOFF")) return "woff";
  if (ascii(0, "OTTO")) return "otf";
  if ((bytes[0] === 0 && bytes[1] === 1 && bytes[2] === 0 && bytes[3] === 0) || ascii(0, "true")) return "ttf";
  return null;
}

/** Plain single-line text: trimmed, control characters removed. */
const line = (value: unknown) => (typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim() : "");
const HEX = /^#[0-9a-f]{6}$/i;
const EMAIL = /^[^\s@<>()"',;:]+@[^\s@<>()"',;:]+\.[a-z]{2,}$/i;
/** Family names and fallbacks go into CSS, so only letters, digits, spaces, hyphens, dots, apostrophes and commas are allowed. */
const FAMILY = /^[\p{L}\p{N} .'-]+$/u;
const FALLBACK = /^[\p{L}\p{N} .,'-]+$/u;

/**
 * Validates and normalizes Brand kit content from the editor or storage.
 * Hex colors are lowercased, text is trimmed to one line, and empty list rows
 * are dropped; every rule names the field it refers to.
 */
export function validateBrandKit(input: unknown): { ok: true; content: BrandKitContent } | { ok: false; errors: BrandKitFieldError[] } {
  const errors: BrandKitFieldError[] = [];
  const fail = (field: string, message: string) => { errors.push({ field, message }); };
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const obj = (value: unknown) => (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const text = (field: string, value: unknown, max: number, label: string, required = false) => {
    const clean = line(value);
    if (required && !clean) fail(field, `Enter ${label}.`);
    else if (clean.length > max) fail(field, `Keep ${label} under ${max} characters.`);
    return clean.slice(0, max);
  };
  const list = (field: string, value: unknown, max: number, label: string) => {
    const rows = (Array.isArray(value) ? value : []).map((item) => line(item)).filter(Boolean);
    if (rows.length > max) fail(field, `Keep ${label} to ${max} lines.`);
    rows.forEach((row, index) => { if (row.length > 240) fail(`${field}.${index}`, "Keep each line under 240 characters."); });
    return rows.slice(0, max);
  };
  const image = (field: string, value: unknown, label: string): BrandImage | null => {
    if (value === null || value === undefined) return null;
    const item = obj(value);
    if (!isBrandImageId(item.id)) { fail(field, `Upload the ${label} again.`); return null; }
    return { id: item.id, alt: text(`${field}.alt`, item.alt, 160, `alt text for the ${label}`, true) };
  };

  const identity = obj(raw.identity);
  const name = text("identity.name", identity.name, 80, "the brand name", true);
  const tagline = text("identity.tagline", identity.tagline, 160, "the tagline");

  const logo = image("logo", raw.logo, "logo");
  const logoOnDark = image("logoOnDark", raw.logoOnDark, "logo for dark backgrounds");
  const bannerRows = Array.isArray(raw.banners) ? raw.banners : [];
  if (bannerRows.length > BRAND_LIMITS.banners) fail("banners", `Keep to ${BRAND_LIMITS.banners} banners.`);
  const banners = bannerRows.slice(0, BRAND_LIMITS.banners).flatMap((value, index) => {
    const picture = image(`banners.${index}`, value, "banner");
    return picture ? [{ ...picture, label: text(`banners.${index}.label`, obj(value).label, 60, "the banner label") }] : [];
  });
  const logoRules = list("logoRules", raw.logoRules, BRAND_LIMITS.rules, "logo rules");

  const colorRows = Array.isArray(raw.colors) ? raw.colors : [];
  if (!colorRows.length) fail("colors", "Add at least one brand color.");
  if (colorRows.length > BRAND_LIMITS.colors) fail("colors", `Keep to ${BRAND_LIMITS.colors} colors.`);
  const colors = colorRows.slice(0, BRAND_LIMITS.colors).map((value, index) => {
    const item = obj(value);
    const hexRaw = line(item.hex);
    const hex = /^[0-9a-f]{6}$/i.test(hexRaw) ? `#${hexRaw}` : hexRaw;
    if (!HEX.test(hex)) fail(`colors.${index}.hex`, "Enter a six-digit hex color, such as #365e3c.");
    return {
      name: text(`colors.${index}.name`, item.name, 40, "a color name", true),
      hex: HEX.test(hex) ? hex.toLowerCase() : hex,
      role: text(`colors.${index}.role`, item.role, 160, "the color's role"),
    };
  });
  const seen = new Set<string>();
  colors.forEach((color, index) => {
    if (HEX.test(color.hex) && seen.has(color.hex)) fail(`colors.${index}.hex`, "This color is already in the palette.");
    seen.add(color.hex);
  });

  const typeRaw = obj(raw.type);
  const font = (role: BrandFontRole, value: unknown = typeRaw[role], field = `type.${role}`, label: string = role): BrandFont => {
    const item = obj(value);
    const family = text(`${field}.family`, item.family, 60, `the ${label} font family`, true);
    if (family && !FAMILY.test(family)) fail(`${field}.family`, "Use letters, digits, spaces, hyphens and apostrophes only.");
    const fallback = text(`${field}.fallback`, item.fallback, 120, "the fallback fonts");
    if (fallback && !FALLBACK.test(fallback)) fail(`${field}.fallback`, "List fallback fonts separated by commas, such as Arial, sans-serif.");
    let file: BrandFontFile | null = null;
    if (item.file !== null && item.file !== undefined) {
      const fileItem = obj(item.file);
      if (isBrandFontId(fileItem.id)) file = { id: fileItem.id, name: line(fileItem.name).slice(0, 120) || "Uploaded font" };
      else fail(`${field}.file`, "Upload the font file again.");
    }
    return { family, fallback, file };
  };
  // A kit saved before the code role existed has no `type.code`; it starts from the default code font.
  const code = typeRaw.code === undefined ? { ...DEFAULT_CODE_FONT } : font("code");
  // Owner-added font types; kits saved before they existed have none.
  const customRows = Array.isArray(typeRaw.custom) ? typeRaw.custom : [];
  if (customRows.length > BRAND_LIMITS.customFonts) fail("type.custom", `Keep to ${BRAND_LIMITS.customFonts} added font types.`);
  const labels = new Set<string>();
  const custom = customRows.slice(0, BRAND_LIMITS.customFonts).map((value, index): BrandCustomFont => {
    const item = obj(value);
    const field = `type.custom.${index}`;
    const label = text(`${field}.label`, item.label, 40, "a name for the font type", true);
    const key = label.toLowerCase();
    if (label && (labels.has(key) || BRAND_FONT_ROLES.some((role) => role.label.toLowerCase() === key))) fail(`${field}.label`, "Another font type already has this name.");
    labels.add(key);
    const chosen = Array.isArray(item.platforms) ? item.platforms.filter((name): name is string => typeof name === "string") : [];
    const platforms = BRAND_FONT_PLATFORMS.filter((item) => chosen.includes(item.id)).map((item) => item.id);
    if (!platforms.length) fail(`${field}.platforms`, "Choose at least one platform for this font type.");
    return { label, ...font("code", item, field, label || "added"), platforms };
  });
  const type = { headings: font("headings"), body: font("body"), code, custom, notes: text("type.notes", typeRaw.notes, 400, "the type notes") };
  const voice = list("voice", raw.voice, BRAND_LIMITS.rules, "voice guidelines");

  const contactRows = Array.isArray(raw.contacts) ? raw.contacts : [];
  if (contactRows.length > BRAND_LIMITS.contacts) fail("contacts", `Keep to ${BRAND_LIMITS.contacts} addresses.`);
  const contacts = contactRows.slice(0, BRAND_LIMITS.contacts).map((value, index) => {
    const item = obj(value);
    const address = line(item.address).toLowerCase();
    if (!EMAIL.test(address) || address.length > 120) fail(`contacts.${index}.address`, "Enter an email address, such as hello@gemsforge.com.");
    return { address, role: text(`contacts.${index}.role`, item.role, 240, "what this address is for", true) };
  });
  const contactNote = text("contactNote", raw.contactNote, 400, "the contact note");

  if (errors.length) return { ok: false, errors };
  return { ok: true, content: { identity: { name, tagline }, logo, logoOnDark, banners, logoRules, colors, type, voice, contacts, contactNote } };
}

/** Every asset id the content references, for existence checks and embedding. */
export function brandAssetIds(content: BrandKitContent): string[] {
  return [content.logo?.id, content.logoOnDark?.id, ...content.banners.map((banner) => banner.id), ...BRAND_FONT_ROLES.map(({ role }) => content.type[role].file?.id), ...content.type.custom.map((font) => font.file?.id)]
    .filter((id): id is string => !!id);
}

/** One text-on-background combination from the palette, with its WCAG contrast ratio. */
export interface BrandPair { text: BrandKitColor; background: BrandKitColor; ratio: number }

/**
 * Every ordered pair of distinct palette colors that reaches AA (4.5:1) for
 * text, strongest first. Pairs below 4.5:1 are not listed; the editor and the
 * downloads say that every other combination must not carry text.
 */
export function approvedBrandPairs(colors: readonly BrandKitColor[]): BrandPair[] {
  const valid = colors.filter((color) => HEX.test(color.hex));
  return valid.flatMap((text) => valid.filter((background) => background !== text && background.hex !== text.hex)
    .map((background) => ({ text, background, ratio: Math.round(contrastRatio(text.hex, background.hex) * 100) / 100 })))
    .filter((pair) => pair.ratio >= AA_CONTRAST)
    .sort((a, b) => b.ratio - a.ratio);
}

/** CSS font stack for a typeface role: the family (quoted) then its fallbacks. */
export const brandFontStack = (font: BrandFont) => [`"${font.family}"`, font.fallback].filter(Boolean).join(", ");

/** Escapes text for HTML element content and attribute values. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}
/** Escapes text for a Markdown table cell or line: backslashes, pipes, and the characters that start markup. */
function md(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/([*_`<>[\]])/g, "\\$1");
}

/** Readable date for the downloads, in UTC so it never shifts with the reader's time zone. */
const stamp = (iso: string) => new Date(iso).toLocaleString("en-US", { dateStyle: "long", timeStyle: "short", timeZone: "UTC" }) + " UTC";

/**
 * BRAND.md generated from the saved kit (#240): identity, logo and banners,
 * colors with computed text pairs, type, voice, contacts, then the read-only
 * audience rules and platform treatments from `lib/brand-guide.ts`.
 *
 * @param savedAt When the kit was saved, or null for the starting values.
 */
export function renderBrandMarkdown(content: BrandKitContent, savedAt: string | null, now = new Date().toISOString()): string {
  const out: string[] = [];
  const push = (...lines: string[]) => out.push(...lines);
  push(`# ${md(content.identity.name)} brand guide`, "");
  if (content.identity.tagline) push(md(content.identity.tagline), "");
  push(`_Generated from the GemsForge Studio Brand kit on ${stamp(now)}${savedAt ? `, from the kit saved ${stamp(savedAt)}` : ", from the starting values (not yet saved)"}. The live brand guide is the BRAND Google Doc in Drive › GemsForge Templates; this file is a copy._`, "");

  push("## Logo", "");
  if (content.logo) push(`- Primary logo: ${md(content.logo.alt)} (embedded in the brand book)`);
  if (content.logoOnDark) push(`- Logo for dark backgrounds: ${md(content.logoOnDark.alt)} (embedded in the brand book)`);
  if (!content.logo && !content.logoOnDark) push("- No logo file uploaded yet.");
  push("");
  if (content.logoRules.length) push("### Logo rules", "", ...content.logoRules.map((rule) => `- ${md(rule)}`), "");
  if (content.banners.length) push("### Banners", "", ...content.banners.map((banner) => `- ${md(banner.label || "Banner")}: ${md(banner.alt)}`), "");

  push("## Brand colors", "", "| Name | Hex | Role |", "| --- | --- | --- |", ...content.colors.map((color) => `| ${md(color.name)} | \`${color.hex}\` | ${md(color.role)} |`), "");
  const pairs = approvedBrandPairs(content.colors);
  push(`### Text pairs that pass WCAG 2.1 AA (${AA_CONTRAST}:1)`, "");
  if (pairs.length) push("| Text | Background | Contrast |", "| --- | --- | --- |", ...pairs.map((pair) => `| ${md(pair.text.name)} | ${md(pair.background.name)} | ${pair.ratio.toFixed(2)}:1 |`));
  else push("No two colors in this palette reach 4.5:1. Add a darker or lighter color before using the palette for text.");
  push("", "Any combination not listed falls below 4.5:1 and must not carry text.", "");

  push("## Type", "", ...BRAND_FONT_ROLES.map(({ role, label }) => {
    const font = content.type[role];
    return `- ${label}: ${md(font.family)}${font.fallback ? ` (fallback: ${md(font.fallback)})` : ""}${font.file ? `; font file ${md(font.file.name)}` : ""}`;
  }), ...content.type.custom.map((font) => `- ${md(font.label)} (${brandPlatformLabels(font.platforms).map(md).join(", ")}): ${md(font.family)}${font.fallback ? ` (fallback: ${md(font.fallback)})` : ""}${font.file ? `; font file ${md(font.file.name)}` : ""}`));
  if (content.type.notes) push(`- ${md(content.type.notes)}`);
  push("");
  if (content.voice.length) push("## Voice", "", ...content.voice.map((rule) => `- ${md(rule)}`), "");

  push("## Contact identities", "", "| Address | Use it for |", "| --- | --- |", ...content.contacts.map((contact) => `| ${md(contact.address)} | ${md(contact.role)} |`), "");
  if (content.contactNote) push(md(content.contactNote), "");

  push("## Branding by audience", "", md(BRAND_AUDIENCE_TEST), "", "| Category | Examples | Rule |", "| --- | --- | --- |",
    ...BRAND_AUDIENCE_RULES.map((rule) => `| ${md(rule.category)} | ${md(rule.examples)} | ${md(rule.rule)} |`), "");
  push("## Authoring by platform", "", "| Platform | Treatment | Check before sharing |", "| --- | --- | --- |",
    ...BRAND_PLATFORMS.map((row) => `| ${md(row.platform)} | ${md(row.treatment)} | ${md(row.check)} |`), "");
  return out.join("\n");
}

/** Relative luminance helper for picking readable book chrome from the palette. */
const luminanceOrder = (colors: readonly BrandKitColor[]) => [...colors].filter((color) => HEX.test(color.hex))
  .sort((a, b) => contrastRatio(b.hex, "#ffffff") - contrastRatio(a.hex, "#ffffff"));

/**
 * The downloadable brand book (#240): one self-contained HTML file with the
 * logo, banners and fonts embedded as data URIs, so it opens offline. Its print
 * stylesheet starts each section on a new page and keeps swatch colors, so
 * "Print → Save as PDF" gives the PDF version.
 *
 * Book text uses the darkest palette color on white when it reaches 7:1, and
 * near-black otherwise, so the book stays readable whatever the palette is.
 *
 * @param assets Data URIs for the content's asset ids (missing ones are left out).
 * @param savedAt When the kit was saved, or null for the starting values.
 */
export function renderBrandBook(content: BrandKitContent, assets: ReadonlyMap<string, string>, savedAt: string | null, now = new Date().toISOString()): string {
  const e = escapeHtml;
  const ordered = luminanceOrder(content.colors);
  const ink = ordered[0] && contrastRatio(ordered[0].hex, "#ffffff") >= 7 ? ordered[0].hex : "#1b1f1c";
  const accent = ordered.find((color) => color.hex !== ink && contrastRatio(color.hex, "#ffffff") >= AA_CONTRAST)?.hex ?? ink;
  const fontFace = (font: BrandFont) => {
    const uri = font.file ? assets.get(font.file.id) : undefined;
    return uri ? `@font-face{font-family:"${font.family}";src:url("${uri}");font-display:swap}` : "";
  };
  const img = (picture: BrandImage | null, className: string) => {
    const uri = picture ? assets.get(picture.id) : undefined;
    return picture && uri ? `<img class="${className}" src="${uri}" alt="${e(picture.alt)}">` : "";
  };
  const heading = brandFontStack(content.type.headings);
  const body = brandFontStack(content.type.body);
  const codeStack = brandFontStack(content.type.code);
  const pairs = approvedBrandPairs(content.colors);
  const rgb = (hex: string) => [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16)).join(", ");
  const name = e(content.identity.name);

  const sections: string[] = [];
  sections.push(`<header class="cover">
  ${img(content.logo, "cover-logo")}
  <p class="kicker">Brand book</p>
  <h1>${name}</h1>
  ${content.identity.tagline ? `<p class="tagline">${e(content.identity.tagline)}</p>` : ""}
  ${content.banners[0] ? img(content.banners[0], "cover-banner") : ""}
  <p class="meta">Generated ${e(stamp(now))}${savedAt ? ` from the kit saved ${e(stamp(savedAt))}` : " from the starting values (not yet saved)"} in GemsForge Studio.</p>
  <button class="print" type="button" onclick="window.print()">Print or save as PDF</button>
</header>`);

  sections.push(`<section><h2>Logo</h2>
  <div class="logos">
    ${content.logo ? `<figure class="tile light">${img(content.logo, "logo")}<figcaption>Primary logo, on light backgrounds</figcaption></figure>` : `<p class="muted">No logo uploaded yet.</p>`}
    ${content.logoOnDark ? `<figure class="tile dark" style="background:${ink}">${img(content.logoOnDark, "logo")}<figcaption>For dark backgrounds</figcaption></figure>` : ""}
  </div>
  ${content.logoRules.length ? `<h3>Rules</h3><ul>${content.logoRules.map((rule) => `<li>${e(rule)}</li>`).join("")}</ul>` : ""}
</section>`);

  if (content.banners.length) {
    sections.push(`<section><h2>Banners</h2>${content.banners.map((banner) => `<figure class="banner">${img(banner, "banner-img")}<figcaption>${e(banner.label || "Banner")}</figcaption></figure>`).join("")}</section>`);
  }

  sections.push(`<section><h2>Colors</h2>
  <ul class="swatches">${content.colors.map((color) => `<li><span class="chip" style="background:${color.hex}"></span><strong>${e(color.name)}</strong><code>${color.hex}</code><span class="muted">RGB ${rgb(color.hex)}</span>${color.role ? `<span>${e(color.role)}</span>` : ""}</li>`).join("")}</ul>
  <h3>Text pairs that pass WCAG 2.1 AA (${AA_CONTRAST}:1)</h3>
  ${pairs.length ? `<table><thead><tr><th scope="col">Sample</th><th scope="col">Text</th><th scope="col">Background</th><th scope="col">Contrast</th></tr></thead><tbody>${pairs.map((pair) => `<tr><td><span class="pair" style="color:${pair.text.hex};background:${pair.background.hex}">Aa sample</span></td><td>${e(pair.text.name)}</td><td>${e(pair.background.name)}</td><td>${pair.ratio.toFixed(2)}:1</td></tr>`).join("")}</tbody></table>` : `<p>No two colors in this palette reach 4.5:1.</p>`}
  <p class="muted">Any combination not listed falls below 4.5:1 and must not carry text.</p>
</section>`);

  const specimen = (label: string, font: BrandFont, stack: string, sample = "The quick brown fox jumps over the lazy dog. 0123456789") => `<div class="specimen"><p class="muted">${label}</p><p class="aa" style="font-family:${e(stack)}">Aa</p><p class="family">${e(font.family)}</p><p class="muted">Fallback: ${e(font.fallback || "none")}</p><p style="font-family:${e(stack)}">${e(sample)}</p></div>`;
  sections.push(`<section><h2>Type</h2><div class="specimens">${specimen("Headings", content.type.headings, heading)}${specimen("Body", content.type.body, body)}${specimen("Code", content.type.code, codeStack, "const accent = \"#365e3c\"; // 0O 1lI {}[]")}${content.type.custom.map((font) => specimen(`${e(font.label)} · ${brandPlatformLabels(font.platforms).map(e).join(", ")}`, font, brandFontStack(font))).join("")}</div>${content.type.notes ? `<p>${e(content.type.notes)}</p>` : ""}</section>`);

  if (content.voice.length) sections.push(`<section><h2>Voice</h2><ul class="voice">${content.voice.map((rule) => `<li>${e(rule)}</li>`).join("")}</ul></section>`);

  sections.push(`<section><h2>Contact identities</h2><table><thead><tr><th scope="col">Address</th><th scope="col">Use it for</th></tr></thead><tbody>${content.contacts.map((contact) => `<tr><th scope="row"><code>${e(contact.address)}</code></th><td>${e(contact.role)}</td></tr>`).join("")}</tbody></table>${content.contactNote ? `<p class="muted">${e(content.contactNote)}</p>` : ""}</section>`);

  sections.push(`<section><h2>Whose brand goes on it</h2><p>${e(BRAND_AUDIENCE_TEST)}</p><table><thead><tr><th scope="col">Category</th><th scope="col">Examples</th><th scope="col">Rule</th></tr></thead><tbody>${BRAND_AUDIENCE_RULES.map((rule) => `<tr><th scope="row">${e(rule.category)}</th><td>${e(rule.examples)}</td><td>${e(rule.rule)}</td></tr>`).join("")}</tbody></table></section>`);
  sections.push(`<section><h2>Platform treatments</h2><table><thead><tr><th scope="col">Platform</th><th scope="col">Treatment</th><th scope="col">Check before sharing</th></tr></thead><tbody>${BRAND_PLATFORMS.map((row) => `<tr><th scope="row">${e(row.platform)}</th><td>${e(row.treatment)}</td><td>${e(row.check)}</td></tr>`).join("")}</tbody></table></section>`);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${name} brand book</title>
<style>
${fontFace(content.type.headings)}${fontFace(content.type.body)}${fontFace(content.type.code)}${content.type.custom.map(fontFace).join("")}
:root{--ink:${ink};--accent:${accent};--muted:#4f5752;--line:#d9ddd8;--paper:#ffffff}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.6 ${body}}
main{max-width:960px;margin:0 auto;padding:48px 24px 72px}
h1,h2,h3{font-family:${heading};line-height:1.15;color:var(--ink)}
h1{font-size:clamp(40px,7vw,64px);margin:8px 0}
h2{font-size:32px;margin:0 0 20px;padding-bottom:8px;border-bottom:3px solid var(--accent)}
h3{font-size:20px;margin:28px 0 10px}
section{padding:40px 0;border-top:1px solid var(--line)}
.cover{padding-bottom:40px}
.cover-logo{display:block;max-width:160px;max-height:120px;margin-bottom:24px}
.kicker{margin:0;color:var(--accent);font-weight:700;letter-spacing:.12em;text-transform:uppercase;font-size:13px}
.tagline{font-size:20px;max-width:640px;margin:0 0 24px}
.cover-banner,.banner-img{display:block;width:100%;height:auto;border-radius:8px;border:1px solid var(--line)}
.meta,.muted{color:var(--muted);font-size:14px}
.print{margin-top:16px;min-height:44px;padding:0 18px;border:2px solid var(--accent);border-radius:6px;background:var(--accent);color:#fff;font:inherit;font-weight:700;cursor:pointer}
.logos{display:flex;flex-wrap:wrap;gap:16px}
.tile{margin:0;padding:32px;border:1px solid var(--line);border-radius:8px;min-width:220px;text-align:center}
.tile.dark figcaption{color:#fff}
.logo{max-width:180px;max-height:140px}
figure.banner{margin:0 0 24px}
figcaption{margin-top:8px;font-size:14px;color:var(--muted)}
.swatches{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:16px}
.swatches li{display:grid;gap:2px;padding:0 0 12px;border:1px solid var(--line);border-radius:8px;overflow:hidden}
.swatches li>*:not(.chip){padding:0 12px}
.chip{display:block;height:96px;margin-bottom:8px;border-bottom:1px solid var(--line)}
code{font-family:${codeStack};font-size:14px}
table{width:100%;border-collapse:collapse;font-size:15px}
th,td{padding:8px 10px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
.pair{display:inline-block;padding:4px 10px;border-radius:4px;border:1px solid var(--line);font-weight:700}
.specimens{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:24px}
.specimen{padding:20px;border:1px solid var(--line);border-radius:8px}
.specimen p{margin:4px 0}
.aa{font-size:88px;line-height:1}
.family{font-size:20px;font-weight:700}
.voice li{margin-bottom:6px}
@media print{
  @page{margin:16mm}
  *{-webkit-print-color-adjust:exact;print-color-adjust:exact}
  main{max-width:none;padding:0}
  section{break-before:page;border-top:0;padding-top:0}
  .print{display:none}
  tr,figure,.swatches li,.specimen{break-inside:avoid}
}
</style>
</head>
<body>
<main>
${sections.join("\n")}
</main>
</body>
</html>
`;
}
