/** Owner-selected uses of the saved Brand kit (#243). All mappings use exact color names. */
import { brandFontStack, isBrandFontId, type BrandKitContent } from "./brand-kit-content.ts";
import { contrastRatio, renderCustomSiteThemeCss } from "./site-theme.ts";

export const BRAND_APPLICATION_API = "/api/studio/brand-application";
export const PUBLIC_BRAND_FONT = "/api/public/brand-font/";
export const MODE_ROLES = ["background", "surface", "text", "muted", "accent", "focus"] as const;
export const EMAIL_ROLES = ["header", "canvas", "text", "accent", "onDark"] as const;
export const SURFACES = ["studio", "siteColors", "siteFonts", "email"] as const;
type ModeRole = typeof MODE_ROLES[number];
type EmailRole = typeof EMAIL_ROLES[number];
export type BrandSurface = typeof SURFACES[number];
type ModeMap = Record<ModeRole, string>;
export interface BrandApplication {
  enabled: Record<BrandSurface, boolean>;
  light: ModeMap;
  dark: ModeMap;
  email: Record<EmailRole, string>;
}

/** Initial suggestions use existing names. Dark roles require an explicit owner choice. */
export function defaultBrandApplication(): BrandApplication {
  return {
    enabled: { studio: false, siteColors: false, siteFonts: false, email: false },
    light: { background: "Off-white", surface: "White", text: "Deep green-black", muted: "Muted gray-green", accent: "Forest green", focus: "Forest green" },
    dark: { background: "", surface: "", text: "", muted: "", accent: "", focus: "" },
    email: { header: "Deep green-black", canvas: "White", text: "Deep green-black", accent: "Forest green", onDark: "White" },
  };
}

/** Checks the complete set of colors used on one surface, including both appearance modes. */
export function brandSurfaceProblem(surface: BrandSurface, settings: BrandApplication, kit: BrandKitContent | null): string | null {
  if (!kit) return "No readable saved Brand kit.";
  if (surface === "siteFonts") return null;
  const color = (name: string) => {
    const matches = kit.colors.filter((entry) => entry.name === name);
    return matches.length === 1 ? matches[0].hex : undefined;
  };
  const check = (pairs: [string, string, string][], mapping: Record<string, string>, prefix: string) => {
    for (const [label, fg, bg] of pairs) {
      const a = color(mapping[fg]), b = color(mapping[bg]);
      if (!a || !b || !/^#[0-9a-f]{6}$/i.test(a) || !/^#[0-9a-f]{6}$/i.test(b)) return prefix + label + ": a mapped color is missing.";
      const ratio = contrastRatio(a, b);
      if (ratio < 4.5) return prefix + label + ": " + ratio.toFixed(2) + ":1 is below 4.5:1.";
    }
    return null;
  };
  if (surface === "email") return check([
    ["text on canvas", "text", "canvas"], ["accent on canvas", "accent", "canvas"],
    ["on-dark text on header", "onDark", "header"], ["eyebrow on header", "onDark", "header"],
    ["on-dark text on accent", "onDark", "accent"],
  ], settings.email, "Email ");
  const pairs: [string, string, string][] = [];
  for (const fg of ["text", "muted", "accent", "focus"]) {
    for (const bg of ["background", "surface"]) pairs.push([fg + " on " + bg, fg, bg]);
  }
  return check(pairs, settings.light, "Light ") ?? check(pairs, settings.dark, "Dark ");
}

/** Accepts only the known boolean switches and bounded color names, then validates enabled surfaces. */
export function validateBrandApplication(input: unknown, kit: BrandKitContent | null): { value?: BrandApplication; error?: string } {
  if (!input || typeof input !== "object") return { error: "Invalid Brand kit settings." };
  const value = input as BrandApplication;
  if (!value.enabled || SURFACES.some((key) => typeof value.enabled[key] !== "boolean")) return { error: "Invalid surface switches." };
  for (const [mapping, roles] of [[value.light, MODE_ROLES], [value.dark, MODE_ROLES], [value.email, EMAIL_ROLES]] as const) {
    if (!mapping || roles.some((role) => typeof (mapping as Record<string, unknown>)[role] !== "string" || (mapping as Record<string, string>)[role].length > 80)) return { error: "Invalid color mapping." };
  }
  for (const surface of SURFACES) {
    if (value.enabled[surface]) {
      const problem = brandSurfaceProblem(surface, value, kit);
      if (problem) return { error: surface + ": " + problem };
    }
  }
  // Copy only recognized keys before storing owner input.
  const pick = <K extends string>(source: Record<K, string>, keys: readonly K[]) => Object.fromEntries(keys.map((key) => [key, source[key]])) as Record<K, string>;
  return { value: { enabled: Object.fromEntries(SURFACES.map((key) => [key, value.enabled[key]])) as BrandApplication["enabled"],
    light: pick(value.light, MODE_ROLES), dark: pick(value.dark, MODE_ROLES), email: pick(value.email, EMAIL_ROLES) } };
}

/** Resolves names only after the entire surface passes validation. */
export function activeBrandSurface(surface: BrandSurface, settings: BrandApplication, kit: BrandKitContent | null): kit is BrandKitContent {
  return !!settings.enabled[surface] && !brandSurfaceProblem(surface, settings, kit);
}

/** Renders safe CSS from validated kit values. Uploaded fonts use the read-only font endpoint. */
export function renderBrandApplicationCss(settings: BrandApplication, kit: BrandKitContent | null, studio: boolean): string {
  if (!kit) return "";
  const colors = activeBrandSurface(studio ? "studio" : "siteColors", settings, kit);
  const fonts = !studio && activeBrandSurface("siteFonts", settings, kit);
  let css = "";
  if (colors) {
    const resolve = (map: ModeMap) => Object.fromEntries(MODE_ROLES.map((key) => [key, kit.colors.find((c) => c.name === map[key])!.hex])) as Record<ModeRole, string>;
    css += renderCustomSiteThemeCss(resolve(settings.light), resolve(settings.dark), studio);
  }
  if (fonts) {
    for (const role of ["headings", "body"] as const) {
      const font = kit.type[role];
      const uploaded = font.file && isBrandFontId(font.file.id);
      const family = uploaded ? '"gf-brand-' + role + '",' + (font.fallback || "sans-serif") : brandFontStack(font);
      if (uploaded) css += '@font-face{font-family:"gf-brand-' + role + '";src:url("' + PUBLIC_BRAND_FONT + font.file!.id + '");font-display:swap;}';
      css += 'html:root{' + (role === "headings" ? "--heading-font:" : "--font:") + family + ';}';
      if (role === "headings") css += 'html:root body.rd{--rd-heading:' + family + ';}';
      css += role === "headings" ? 'html:root :is(h1,h2,h3,h4,h5,h6){font-family:' + family + ';}' : 'html:root body{font-family:' + family + ';}';
    }
  }
  return css;
}
