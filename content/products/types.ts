/**
 * Commercial product listings (#153): GemsForge projects that are live and for
 * sale. Kept as typed data so the Projects page and its cards render products
 * from one place, never from page markup.
 *
 * Only publish what the owner has approved. Revenue figures and customer
 * identities are never listed here without an explicit owner decision.
 */

/** An approved proof point shown under a product, such as a short customer quote or a rating. */
export interface ProductProof {
  /** What kind of proof this is; decides the label read before the text. */
  kind: "quote" | "users" | "rating";
  /** Plain text, for example `4.8 average from 120 ratings` or a quote without its author's private details. */
  text: string;
}

/** One live product. Every field is plain text unless noted. */
export interface ProductListing {
  /** Stable id, lowercase words joined by hyphens, e.g. `shortcut-starter-kit`. */
  slug: string;
  /** Product name as sold. */
  name: string;
  /** One-line pitch, 140 characters or fewer. */
  pitch: string;
  /** Platform or storefront it is sold on, e.g. `Gumroad` or `App Store`. */
  platform: string;
  /** Launch month as `YYYY-MM`. */
  launched: string;
  /** How it is priced, e.g. `One-time purchase` or `Monthly subscription`; no revenue figures. */
  priceModel: string;
  /** Where to buy it. Must be an `https://` address; opens in a new tab without access to this page. */
  purchaseUrl: string;
  /** Optional catalog project slug (`scripts/project-catalog.mts`) whose card gets the "Live · For sale" badge. */
  projectSlug?: string;
  /** Optional approved proof point. */
  proof?: ProductProof;
}
