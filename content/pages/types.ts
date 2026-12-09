/**
 * Shared content shapes for the site pages (#255): home, about, contact, the
 * work pages, and the Projects index.
 *
 * Every word a visitor reads on a site page lives in a `content/pages/<page>.ts`
 * file; `components/pages/` only decides layout. Keeping text in typed objects
 * gives each page one editable content model, and type checking fails the
 * build on a missing or misspelled field.
 *
 * This module is type-only so the build-time renderer can import it anywhere.
 */
import type { ImageContent, Inline } from "../case-studies/types.ts";

export type { ImageContent, Inline };

/** Search and social preview text for one page. */
export interface PageMeta {
  /** Full `<title>`, e.g. `About Diamond · Diamond Brown`. */
  title: string;
  /** Meta description; also feeds the social preview tags. */
  description: string;
}

/**
 * Text broken over several lines with `<br>`, used for display headings whose
 * line breaks are part of the design.
 */
export type Lines = readonly string[];

/** A link or button with its visible label. */
export interface LinkContent {
  label: string;
  href: string;
}

/** A short heading with one paragraph, e.g. a capability or case section. */
export interface TitledText {
  title: string;
  text: Inline;
}

/** One headline figure with its explanation, rendered in an `.rd-impact` card. */
export interface ImpactCard {
  /** The figure shown large, e.g. `2 weeks → 3 days`. */
  figure: string;
  title: string;
  text: string;
}
