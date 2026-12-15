/**
 * Theme catalog (#238): named palettes for GemsForge Studio, chosen in
 * Studio → Settings (`lib/studio-theme-server.ts` stores the owner's choice
 * and the worker adds its CSS to Studio pages). Visitors can try the same
 * palettes from the footer picker (#287): their choice lives in their own
 * browser, applies to public pages only, and Forest stays the default.
 *
 * Pure and isomorphic: the worker renders the CSS and the Settings page
 * repaints with the same function when the owner picks a theme.
 *
 * Invariants:
 * - The light/dark choice (`gf-theme`) still applies, so every theme defines both modes.
 * - `forest` is the built-in default and today's look. It renders no CSS, so
 *   a storage problem or an unknown id always falls back to the built pages.
 * - Theme ids share Aura Logbook's names (Ocean, Sunset, Amethyst, Midnight)
 *   so a later cross-project theme catalog can map them one to one.
 * - Every palette keeps WCAG AA text contrast in both modes;
 *   `tests/site-theme.test.mjs` checks it with `contrastRatio`.
 * - Every mode also defines `danger`, `success`, `codeBg` and `codeInk` (#279,
 *   approved 10 Dec 2026), each AA on its surfaces, so error states and code
 *   blocks follow the theme instead of hard-coding Forest values.
 */

/** Owner API for the Studio theme. */
export const STUDIO_THEME_API = "/api/studio/theme";

/** Supported theme ids, in the order the studio lists them. */
export const SITE_THEME_IDS = ["forest", "ocean", "sunset", "amethyst", "midnight"] as const;

/** One supported theme id. */
export type SiteThemeId = (typeof SITE_THEME_IDS)[number];

/** The built-in theme: today's look, used for missing or unknown values. */
export const DEFAULT_SITE_THEME: SiteThemeId = "forest";

/** Colors for one mode (light or dark) of a theme. All values are `#rrggbb`. */
export interface SiteThemeModePalette {
  /** Page background (`--bg`, `--paper`, `--rd-bg`). */
  bg: string;
  /** Cards and raised panels (`--surface`, `--rd-surface`). */
  surface: string;
  /** Subtle fill (`--surface-2`). */
  surface2: string;
  /** Stronger fill, hover and selected rows (`--surface-3`). */
  surface3: string;
  /** Body text (`--ink`, `--rd-ink`). */
  ink: string;
  /** Secondary text (`--muted`, `--rd-muted`). */
  muted: string;
  /** Hairlines (`--line`, `--rd-line`). */
  line: string;
  /** Input and control borders (`--line-strong`). */
  lineStrong: string;
  /** Links and accent text (`--accent-text`). */
  accent: string;
  /** Focus ring (`--focus`); at least 3:1 against `bg`. */
  focus: string;
  /** Soft accent fill behind chips (`--rd-sage-soft`). */
  soft: string;
  /** Gold-family text for eyebrows (`--rd-gold-ink`). */
  goldInk: string;
  /** Error text, borders and icons (`--danger`); at least 4.5:1 on `bg` and every surface. Approved 10 Dec 2026 (#279). */
  danger: string;
  /** Success text and icons (`--success`); at least 4.5:1 on `bg` and every surface. Approved 10 Dec 2026 (#279). */
  success: string;
  /** Code block background (`--code-bg`): the band in light mode, `bg` darkened 30% in dark mode. */
  codeBg: string;
  /** Code block text (`--code-ink`); at least 4.5:1 on `codeBg`. */
  codeInk: string;
  /** "Triaged" status hue for Messenger and dashboard (#281 review): a blue kept apart from accent, success, gold ink, danger and muted, so the five statuses stay distinguishable in every theme. */
  info: string;
}

/** One named site theme. */
export interface SiteTheme {
  id: SiteThemeId;
  /** Name shown in Studio. */
  label: string;
  /** One sentence on the mood, shown under the name. */
  description: string;
  light: SiteThemeModePalette;
  dark: SiteThemeModePalette;
  /** Feature bands and hero blocks, dark in both modes (`--rd-forest`). */
  band: string;
  /** Text on the band (`--rd-on-forest`). */
  onBand: string;
  /** Secondary text on the band (`--rd-on-forest-muted`). */
  onBandMuted: string;
  /** Call-to-action and active-state accent on the band (`--rd-gold`). */
  gold: string;
  /** Legacy brand tokens used by older pages (`--forest`, `--green`, `--mint`). */
  brand: { forest: string; green: string; mint: string };
}

/** The theme catalog. `forest` mirrors the values in `static-source/assets/site.css` and `redesign.css`. */
export const SITE_THEMES: readonly SiteTheme[] = Object.freeze([
  {
    id: "forest",
    label: "Forest",
    description: "The GemsForge original: deep forest green, warm paper and gold.",
    light: { bg: "#f4f2e8", surface: "#fffef8", surface2: "#f5f3e9", surface3: "#e4e8db", ink: "#1e2823", muted: "#536158", line: "#d3d7cb", lineStrong: "#bdc8b8", accent: "#2f4e39", focus: "#90671d", soft: "#dfe6dc", goldInk: "#8a6526", danger: "#a3322a", success: "#2e6a3e", codeBg: "#1e2823", codeInk: "#f4f2e8", info: "#1f5aa6" },
    dark: { bg: "#121915", surface: "#1b241f", surface2: "#202b25", surface3: "#28352e", ink: "#e8e5da", muted: "#a3b1a7", line: "#2c3832", lineStrong: "#3d4c44", accent: "#a8d0ae", focus: "#e3c48a", soft: "#28352e", goldInk: "#e3c48a", danger: "#f4a69c", success: "#9fd3a8", codeBg: "#0d120f", codeInk: "#e8e5da", info: "#8fbfff" },
    band: "#1e2823", onBand: "#f4f2e8", onBandMuted: "#b8cdb4", gold: "#e3c48a",
    brand: { forest: "#294d38", green: "#355a3a", mint: "#b5d7b6" },
  },
  {
    id: "ocean",
    label: "Ocean",
    description: "Calm sea blues with a sand-gold accent.",
    light: { bg: "#eef3f5", surface: "#fbfdfe", surface2: "#f1f5f7", surface3: "#dbe6eb", ink: "#14232b", muted: "#4a5d68", line: "#cfdbe1", lineStrong: "#b3c5ce", accent: "#1d4e63", focus: "#8a5a14", soft: "#d9e7ed", goldInk: "#7d5a1e", danger: "#a3322a", success: "#2e6a3e", codeBg: "#14232b", codeInk: "#eef3f5", info: "#1f5aa6" },
    dark: { bg: "#0f171c", surface: "#172229", surface2: "#1c2930", surface3: "#24343c", ink: "#e3ecef", muted: "#9fb2bc", line: "#283a43", lineStrong: "#3a4f59", accent: "#9ccbe0", focus: "#e3c48a", soft: "#22343d", goldInk: "#e3c48a", danger: "#f4a69c", success: "#9fd3a8", codeBg: "#0b1014", codeInk: "#e3ecef", info: "#8fbfff" },
    band: "#14232b", onBand: "#eef3f5", onBandMuted: "#a9c6d3", gold: "#e3c48a",
    brand: { forest: "#1d4e63", green: "#24596e", mint: "#a9d3e3" },
  },
  {
    id: "sunset",
    label: "Sunset",
    description: "Warm terracotta and clay with an amber glow.",
    light: { bg: "#f7f1ea", surface: "#fffcf8", surface2: "#f8f2eb", surface3: "#eddfd2", ink: "#2b1d18", muted: "#67544b", line: "#e0d3c8", lineStrong: "#cdb9aa", accent: "#8a3b22", focus: "#7a5a12", soft: "#f0dfd3", goldInk: "#7d5a1e", danger: "#a3322a", success: "#2e6a3e", codeBg: "#2b1d18", codeInk: "#f7f1ea", info: "#1f5aa6" },
    dark: { bg: "#1a1311", surface: "#241a17", surface2: "#2a1f1b", surface3: "#352823", ink: "#f1e7df", muted: "#bba79c", line: "#3a2b25", lineStrong: "#4f3c34", accent: "#f0a98c", focus: "#e3c48a", soft: "#352823", goldInk: "#f0c27e", danger: "#f4a69c", success: "#9fd3a8", codeBg: "#120d0c", codeInk: "#f1e7df", info: "#8fbfff" },
    band: "#2b1d18", onBand: "#f7f1ea", onBandMuted: "#d9b8a6", gold: "#f0c27e",
    brand: { forest: "#8a3b22", green: "#9a4a2c", mint: "#f3c3ab" },
  },
  {
    id: "amethyst",
    label: "Amethyst",
    description: "Gemstone violet on soft lilac paper.",
    light: { bg: "#f3f0f6", surface: "#fdfbff", surface2: "#f4f1f7", surface3: "#e3dcec", ink: "#221b2b", muted: "#5c5368", line: "#d8d0e1", lineStrong: "#c0b5cd", accent: "#563580", focus: "#85601a", soft: "#e6def0", goldInk: "#7d5a1e", danger: "#a3322a", success: "#2e6a3e", codeBg: "#221b2b", codeInk: "#f3f0f6", info: "#1f5aa6" },
    dark: { bg: "#15111b", surface: "#1e1826", surface2: "#241d2d", surface3: "#2e2539", ink: "#ebe5f1", muted: "#afa4bd", line: "#322a3d", lineStrong: "#463c53", accent: "#c9adeb", focus: "#e3c48a", soft: "#2e2539", goldInk: "#e3c48a", danger: "#f4a69c", success: "#9fd3a8", codeBg: "#0f0c13", codeInk: "#ebe5f1", info: "#8fbfff" },
    band: "#221b2b", onBand: "#f3f0f6", onBandMuted: "#c2b3d6", gold: "#e3c48a",
    brand: { forest: "#563580", green: "#64408f", mint: "#d2bdec" },
  },
  {
    id: "midnight",
    label: "Midnight",
    description: "Ink navy and cool steel for a quieter, technical feel.",
    light: { bg: "#eef0f5", surface: "#fbfcff", surface2: "#f1f3f8", surface3: "#dde2ee", ink: "#161b2c", muted: "#4f5670", line: "#d1d6e3", lineStrong: "#b6bdd0", accent: "#27407a", focus: "#85601a", soft: "#dde3f0", goldInk: "#7d5a1e", danger: "#a3322a", success: "#2e6a3e", codeBg: "#161b2c", codeInk: "#eef0f5", info: "#1f5aa6" },
    dark: { bg: "#0d1020", surface: "#151a2e", surface2: "#1a2036", surface3: "#232a42", ink: "#e4e7f2", muted: "#a2a9c2", line: "#272e48", lineStrong: "#39415e", accent: "#a9bcf0", focus: "#e3c48a", soft: "#232a42", goldInk: "#e3c48a", danger: "#f4a69c", success: "#9fd3a8", codeBg: "#090b16", codeInk: "#e4e7f2", info: "#8fbfff" },
    band: "#161b2c", onBand: "#eef0f5", onBandMuted: "#aab4d4", gold: "#e3c48a",
    brand: { forest: "#27407a", green: "#2f4a8a", mint: "#b6c6ef" },
  },
] satisfies SiteTheme[]);

/** What the owner edits and publishes. */
export interface SiteThemeContent {
  theme: SiteThemeId;
}

/** Built-in setting: the default theme. */
export const DEFAULT_SITE_THEME_CONTENT: SiteThemeContent = Object.freeze({ theme: DEFAULT_SITE_THEME }) as SiteThemeContent;

/** One validation problem. */
export interface SiteThemeFieldError {
  field: "theme" | "content";
  message: string;
}

export type SiteThemeValidation =
  | { ok: true; content: SiteThemeContent }
  | { ok: false; errors: SiteThemeFieldError[] };

/** True for a supported theme id. */
export function isSiteThemeId(value: unknown): value is SiteThemeId {
  return typeof value === "string" && (SITE_THEME_IDS as readonly string[]).includes(value);
}

/** The catalog entry for an id; unknown ids resolve to the default theme. */
export function siteTheme(id: unknown): SiteTheme {
  return SITE_THEMES.find((theme) => theme.id === id) ?? SITE_THEMES[0];
}

/**
 * Checks a theme setting from an untrusted source. Unknown fields and
 * unsupported ids are rejected, so only catalog palettes can go live.
 */
export function validateSiteThemeContent(input: unknown): SiteThemeValidation {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { ok: false, errors: [{ field: "content", message: "Send the theme setting as an object." }] };
  }
  const record = input as Record<string, unknown>;
  const errors: SiteThemeFieldError[] = [];
  const unknown = Object.keys(record).filter((key) => key !== "theme");
  if (unknown.length) errors.push({ field: "content", message: `Unsupported fields: ${unknown.join(", ")}.` });
  if (!isSiteThemeId(record.theme)) errors.push({ field: "theme", message: `Choose one of the site themes: ${SITE_THEMES.map((theme) => theme.label).join(", ")}.` });
  if (errors.length) return { ok: false, errors };
  return { ok: true, content: { theme: record.theme as SiteThemeId } };
}

/** Site-wide tokens (`site.css`) for one mode. */
function siteTokens(mode: SiteThemeModePalette): string {
  return `--bg:${mode.bg};--paper:${mode.bg};--surface:${mode.surface};--surface-2:${mode.surface2};--surface-3:${mode.surface3};--ink:${mode.ink};--muted:${mode.muted};--line:${mode.line};--line-strong:${mode.lineStrong};--accent-text:${mode.accent};--focus:${mode.focus};--danger:${mode.danger};--success:${mode.success};--code-bg:${mode.codeBg};--code-ink:${mode.codeInk};--gold-ink:${mode.goldInk};--info:${mode.info}`;
}

/** Redesign-layer tokens (`redesign.css`, `body.rd`) for one mode. */
function redesignTokens(mode: SiteThemeModePalette): string {
  return `--rd-bg:${mode.bg};--rd-surface:${mode.surface};--rd-ink:${mode.ink};--rd-muted:${mode.muted};--rd-line:${mode.line};--rd-sage-soft:${mode.soft};--rd-gold-ink:${mode.goldInk}`;
}

/**
 * The theme rules for one palette, scoped under `root` (a selector for the
 * `<html>` element). Selectors mirror the stylesheets' own light, OS-dark and
 * chosen-dark rules with the extra `root` selector, so they win regardless of
 * where the style sits in the page.
 */
function themeRules(theme: SiteTheme, root: string, includeStudio: boolean): string[] {
  const { light, dark, brand } = theme;
  // Site-wide band tokens (#281) so `.dark` bands, quote tiles and the story dialog follow the theme outside `body.rd` too.
  const siteBand = `--band:${theme.band};--on-band:${theme.onBand};--on-band-muted:${theme.onBandMuted};--gold:${theme.gold}`;
  const band = `--rd-forest:${theme.band};--rd-on-forest:${theme.onBand};--rd-on-forest-muted:${theme.onBandMuted};--rd-gold:${theme.gold}`;
  const darkSite = `${siteTokens(dark)};color-scheme:dark`;
  // GemsForge Studio's top bar and nav (components/studio-nav.css) take the theme's band colors.
  const studio = `--studio-forest:${theme.band};--studio-forest-2:${brand.forest};--studio-on:${theme.onBand};--studio-on-muted:${theme.onBandMuted};--studio-gold:${theme.gold}`;
  return [
    ...(includeStudio ? [`${root} :is(.studio-nav,.studio-page){${studio}}`] : []),
    `${root}:root{${siteTokens(light)};--forest:${brand.forest};--green:${brand.green};--mint:${brand.mint};${siteBand}}`,
    `${root} body.rd{${redesignTokens(light)};${band}}`,
    `@media (prefers-color-scheme:dark){${root}:root:not([data-theme="light"]){${darkSite}}${root}:root:not([data-theme="light"]) body.rd{${redesignTokens(dark)}}}`,
    `${root}:root[data-theme="dark"]{${darkSite}}`,
    `${root}:root[data-theme="dark"] body.rd{${redesignTokens(dark)}}`,
  ];
}

/**
 * CSS that applies the owner's Studio theme on top of the built stylesheets,
 * or "" for the default theme. The worker adds it to Studio pages only.
 */
export function renderSiteThemeCss(id: unknown): string {
  const theme = siteTheme(id);
  if (theme.id === DEFAULT_SITE_THEME) return "";
  return themeRules(theme, "html", true).join("\n");
}

/**
 * Visitor theme picker (#287): the browser storage key that remembers a
 * visitor's footer choice. Separate from `gf-theme` (light/dark), so the two
 * choices combine. Read before first paint by `static-source/assets/theme.js`
 * and the boot script in `app/layout.tsx`.
 */
export const VISITOR_THEME_STORAGE_KEY = "gf-site-theme";

/**
 * Attribute the boot scripts set on `<html>` for a visitor's non-default theme
 * (`data-visitor-theme="ocean"`). It is distinct from the worker's
 * `data-site-theme` on Studio pages, and the boot scripts never set it under
 * `/admin`, so Studio pages always keep the owner's Studio theme.
 */
export const VISITOR_THEME_ATTRIBUTE = "data-visitor-theme";

/** Path prefix of the owner Studio, where the visitor theme never applies. */
export const STUDIO_PATH_PREFIX = "/admin";

/**
 * The visitor theme stylesheet (#287), generated into
 * `static-source/assets/site-themes.css` by `scripts/prepare-pages.mjs`: every
 * non-default theme's rules scoped under `html[data-visitor-theme="<id>"]`.
 * Forest emits nothing, so without a saved choice (or without JavaScript) the
 * built Forest look is untouched.
 */
export function renderVisitorThemesCss(): string {
  const header = "/* Generated from lib/site-theme.ts by scripts/prepare-pages.mjs (#287). Do not edit by hand. */";
  const rules = SITE_THEMES.filter((theme) => theme.id !== DEFAULT_SITE_THEME)
    .flatMap((theme) => themeRules(theme, `html[${VISITOR_THEME_ATTRIBUTE}="${theme.id}"]`, false));
  return `${header}\n${rules.join("\n")}\n`;
}

/**
 * Pre-paint boot script for React pages (`app/layout.tsx`): applies a stored
 * light/dark choice and, outside the Studio, a stored visitor theme. Unknown
 * or tampered values are ignored (Forest), and storage errors are caught.
 * `static-source/assets/theme.js` does the same for static pages.
 */
export function renderThemeBootScript(): string {
  const ids = JSON.stringify(SITE_THEME_IDS.filter((id) => id !== DEFAULT_SITE_THEME));
  return `try{var d=document.documentElement,t=localStorage.getItem("gf-theme");if(t==="light"||t==="dark")d.dataset.theme=t;var s=localStorage.getItem(${JSON.stringify(VISITOR_THEME_STORAGE_KEY)});if(${ids}.indexOf(s)>-1&&location.pathname.indexOf(${JSON.stringify(STUDIO_PATH_PREFIX)})!==0)d.setAttribute(${JSON.stringify(VISITOR_THEME_ATTRIBUTE)},s)}catch(e){}`;
}

/** WCAG relative luminance of a `#rrggbb` color. */
function luminance(hex: string): number {
  const channels = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16) / 255);
  const [r, g, b] = channels.map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two `#rrggbb` colors (1 to 21). */
export function contrastRatio(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/** Renders validated Brand kit roles using the same token rules as catalog themes. */
export function renderCustomSiteThemeCss(
  light: Record<"background" | "surface" | "text" | "muted" | "accent" | "focus", string>,
  dark: Record<"background" | "surface" | "text" | "muted" | "accent" | "focus", string>,
  studio: boolean,
): string {
  const values = [...Object.values(light), ...Object.values(dark)];
  if (values.some((value) => !/^#[0-9a-f]{6}$/i.test(value))) return "";
  const palette = (m: typeof light, base: SiteThemeModePalette): SiteThemeModePalette => ({
    ...base, bg: m.background, surface: m.surface, surface2: m.surface, surface3: m.surface,
    ink: m.text, muted: m.muted, line: m.muted, lineStrong: m.muted, accent: m.accent,
    focus: m.focus, soft: m.surface, goldInk: m.accent, codeBg: m.surface, codeInk: m.text,
  });
  const base = siteTheme(DEFAULT_SITE_THEME);
  const theme: SiteTheme = { ...base, light: palette(light, base.light), dark: palette(dark, base.dark),
    band: dark.background, onBand: dark.text, onBandMuted: dark.muted, gold: dark.accent,
    brand: { forest: dark.background, green: light.accent, mint: light.surface } };
  // A saved Brand kit overrides a visitor's previously selected theme in both modes.
  const rules = themeRules(theme, "html", studio);
  if (!studio) rules.push(...themeRules(theme, "html:root[data-visitor-theme]", false));
  return rules.join("\n");
}
