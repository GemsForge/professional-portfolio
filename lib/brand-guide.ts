/**
 * GemsForge brand guide data for the owner Brand kit (#159).
 *
 * A read-only mirror of the company Drive `BRAND.md`, the brand's source of
 * truth until 13 Dec 2026. This file records which Drive version it mirrors
 * (`BRAND_SOURCE`). When BRAND.md changes, update it first, then update this
 * file and `BRAND_SOURCE` in one commit (the "reconcile" path documented in
 * README). Since 13 Dec 2026 (#369) the live brand guide is the Google Doc
 * **BRAND** (`BRAND_GUIDE_DOC`); BRAND.md is a superseded history copy. The
 * studio Brand kit holds the starting values below and offers downloads, but
 * writes to no Drive file, Gmail, Canva, or mail signature.
 *
 * Kept free of framework imports so Node tests can check the rules directly.
 */

/**
 * The live brand guide (#369): a Google Doc in Drive › GemsForge Templates that
 * agents edit with the Google Docs connector. Brand decisions are logged there.
 */
export const BRAND_GUIDE_DOC = {
  title: "BRAND",
  location: "Company Drive · GemsForge Templates",
  docId: "1IltdRiHmGQZbzRMXBiH0Hfmc56eP2eb7fiTCk2Jka5I",
  url: "https://docs.google.com/document/d/1IltdRiHmGQZbzRMXBiH0Hfmc56eP2eb7fiTCk2Jka5I/edit",
} as const;

/** Which Drive file and revision this mirror was reconciled against (BRAND.md, superseded 13 Dec 2026). */
export const BRAND_SOURCE = {
  title: "BRAND.md",
  location: "Company Drive · GemsForge Templates",
  driveFileId: "1xMygZi05o3lFTd0L5h7DCbK-k7YF7-Ht",
  /** Drive `modifiedTime` of the revision mirrored here. */
  modifiedTime: "2026-12-06T23:27:54.994Z",
  /** When this mirror was last compared with that revision. */
  reconciledOn: "2026-12-07",
  url: "https://drive.google.com/file/d/1xMygZi05o3lFTd0L5h7DCbK-k7YF7-Ht/view",
} as const;

/** One signature-greens palette color and its role. */
export interface BrandColor {
  name: string;
  hex: `#${string}`;
  role: string;
}

/** The confirmed studio palette, in BRAND.md order. */
export const BRAND_PALETTE: readonly BrandColor[] = [
  { name: "Deep green-black", hex: "#1f2a22", role: "Review frame, document headings, primary text" },
  { name: "Forest green", hex: "#365e3c", role: "Accent, borders, links, buttons" },
  { name: "Muted gray-green", hex: "#5f6b66", role: "Secondary text on light surfaces" },
  { name: "Off-white", hex: "#f4f4f2", role: "Soft panel and background" },
  { name: "White", hex: "#ffffff", role: "Main surface and text on dark surfaces" },
];

/**
 * The only text/background pairs the studio allows, with the stated ratio
 * (WCAG 2.1 AA needs 4.5:1). All come from BRAND.md except off-white on deep
 * green-black: the client email header's eyebrow line uses it (#160). It is the
 * inverse of BRAND.md's approved deep green-black on off-white pair, so it has
 * the same 13.5:1 ratio; tests recompute every ratio.
 */
export const BRAND_TEXT_PAIRS: readonly { text: string; background: string; ratio: number }[] = [
  { text: "#1f2a22", background: "#ffffff", ratio: 14.87 },
  { text: "#1f2a22", background: "#f4f4f2", ratio: 13.5 },
  { text: "#365e3c", background: "#ffffff", ratio: 7.44 },
  { text: "#5f6b66", background: "#ffffff", ratio: 5.55 },
  { text: "#5f6b66", background: "#f4f4f2", ratio: 5.04 },
  { text: "#ffffff", background: "#1f2a22", ratio: 14.87 },
  { text: "#f4f4f2", background: "#1f2a22", ratio: 13.5 },
  { text: "#ffffff", background: "#365e3c", ratio: 7.44 },
];

/** Pairings BRAND.md forbids outright. */
export const BRAND_TEXT_AVOID = ["Off-white text on white", "Muted gray-green text on forest green"] as const;

/** Logo rules from BRAND.md. */
export const BRAND_LOGO_RULES: readonly string[] = [
  "Use the supplied PNG without stretching or recoloring. Never invert it.",
  "Keep clear space of at least a quarter of the displayed logo width on every side.",
  "Use the 72px file at 48–72 CSS pixels and the 192px file for larger print; never enlarge beyond the source.",
  "Never show it smaller than 32 CSS pixels or 0.45 inches in print.",
  "On dark backgrounds, keep the original logo in its own white or off-white clear-space tile if legibility suffers.",
  "Alt text: “GemsForge diamond logo”, or empty alt only when adjacent text already names the brand.",
];

/** Type and voice rules from BRAND.md. */
export const BRAND_TYPE_AND_VOICE = {
  body: "Avenir Next (Arial or Helvetica fallback). Gmail layouts use Verdana to match Gmail typing.",
  headings: "Georgia for headings and accents.",
  voice: [
    "Sentence case; short, warm, direct sentences.",
    "Say what happened, what the client needs to do, and when.",
    "Use “I” for Diamond's work. Avoid jargon and stock sales language.",
  ],
} as const;

/** The three audience categories that decide whose branding appears. */
export type BrandAudience = "correspondence" | "review" | "final";

/** One audience rule from BRAND.md's "Branding by audience" table. */
export interface AudienceRule {
  id: BrandAudience;
  category: string;
  examples: string;
  rule: string;
}

/** Correspondence, review copies, and final client assets, in BRAND.md order. */
export const BRAND_AUDIENCE_RULES: readonly AudienceRule[] = [
  { id: "correspondence", category: "Correspondence", examples: "Client email, proposal, invoice, status update, handoff note", rule: "GemsForge branding only." },
  { id: "review", category: "Preview or review copy", examples: "Email packet, page mockup, design review", rule: "GemsForge header, notes, and footer around the client's work. Preserve the client work exactly as it will ship." },
  { id: "final", category: "Final client asset", examples: "Customer guide, PDF, graphic", rule: "Client branding only; remove all GemsForge marks." },
];

/** BRAND.md's one-line test for choosing the audience rule. */
export const BRAND_AUDIENCE_TEST = "If the client reviews it, put GemsForge's name on the review copy. If the client's customer uses it, export a separate client-only asset.";

/** One contact address and its role. */
export interface ContactIdentity {
  address: string;
  role: string;
}

/** The four contact-address roles from BRAND.md's "Contact identity" table. */
export const BRAND_CONTACTS: readonly ContactIdentity[] = [
  { address: "diamond@gemsforge.com", role: "Diamond's direct client correspondence, proposals, invoices, and personal sign-off." },
  { address: "hello@gemsforge.com", role: "General information and contact inquiries." },
  { address: "forgekeeper@gemsforge.com", role: "Public-facing studio identity." },
  { address: "diamondbrown.tech@gmail.com", role: "Professional portfolio, résumés, and technology career materials." },
];

/** BRAND.md's caution about send-as addresses, shown beside the contact table. */
export const BRAND_CONTACT_NOTE = "At the December 6 check, Gmail listed only forgekeeper@gemsforge.com as a send-as address. Verify the From and Reply-To addresses and the live signatures before sending.";

/** One platform treatment row, summarized from BRAND.md's "Authoring by platform" table. */
export interface PlatformTreatment {
  /** Stable key saved with Brand kit font types (#240); keep it when the platform is renamed. */
  id: string;
  platform: string;
  treatment: string;
  check: string;
}

/** Platform treatments are applied after the audience rule; they are not separate brands. */
export const BRAND_PLATFORMS: readonly PlatformTreatment[] = [
  { id: "gmail", platform: "Gmail", treatment: "Signature-greens master for styled milestone, status, and self-recap email; Verdana body, Georgia banner headline. End at the sign-off and let Gmail add its live signature once.", check: "Fields and links replaced, subject, recipient, mobile reading (phone width still unverified), and one live signature." },
  { id: "notion", platform: "Notion pages and technical docs", treatment: "Rich visual annotations: short headings, callouts, columns, and Mermaid diagrams instead of long plain text.", check: "Scannable paragraphs, color never the only signal, and existing structure and properties kept." },
  { id: "apple-mail", platform: "Apple Mail", treatment: "Same palette and voice, composed for Apple Mail's rendering; add the Apple Mail signature once.", check: "Signature matches this guide, logo and links display, no second signature." },
  { id: "canva", platform: "Canva", treatment: "Studio palette and logo for GemsForge graphics and review frames; client brand only on final customer graphics.", check: "Export at intended size: legible type, margins, contrast, and no GemsForge mark in a final client asset." },
  { id: "apple-pages", platform: "Apple Pages", treatment: "Studio palette for proposals, invoices, reports, and handoff notes, with real heading styles and restrained green accents.", check: "Headings, page breaks, tables, links, and page numbers before export; PDF for fixed copies." },
  { id: "google-sheets", platform: "Google Sheets", treatment: "Palette used sparingly for title and header; labels carry meaning without color. Client brand when the sheet is a client deliverable.", check: "Column names, formulas, sharing access, print layout, and contrast." },
];

/**
 * WCAG relative-luminance contrast ratio between two `#rrggbb` colors, used
 * by tests to confirm the ratios copied from BRAND.md.
 *
 * @returns The ratio, e.g. 14.87 for `#1f2a22` on `#ffffff`.
 */
export function contrastRatio(foreground: string, background: string): number {
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16) / 255)
      .map((channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [light, dark] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}
