import type { ProductListing } from "../../content/products/types.ts";

/**
 * Shipped & Selling (#153): commercial products on the Projects page, rendered
 * to static HTML at build time by `scripts/render-case-studies.mjs`.
 *
 * Like the case study components, this file may import only `react`, sibling
 * modules, and `content/` by relative path with explicit extensions.
 */

/** Visible badge text; the accessible name repeats it with the product name. */
export const PRODUCT_BADGE_TEXT = "Live · For sale";

/** Labels read before each kind of proof point. */
const PROOF_LABELS: Record<NonNullable<ProductListing["proof"]>["kind"], string> = {
  quote: "Customer quote",
  users: "Users",
  rating: "Rating",
};

/** Formats `YYYY-MM` as e.g. "March 2026" without depending on the build machine's locale or time zone. */
export function formatLaunch(launched: string): string {
  const [year, month] = launched.split("-").map(Number);
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  return `${months[month - 1]} ${year}`;
}

/**
 * Checks product entries before they are rendered, so a typo cannot publish a
 * broken or unsafe purchase link. Each card shows at most one badge, so two
 * products may not share a `projectSlug`; that is reported instead of letting
 * one product's badge silently replace the other's.
 *
 * @param products Entries from `content/products/index.ts`.
 * @param projectSlugs Catalog project slugs a product may badge.
 * @returns Every problem found as `slug: message`; empty when all are valid.
 */
export function validateProducts(products: ProductListing[], projectSlugs: string[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  /** Product slug that already claimed each project card's badge. */
  const badgeOwners = new Map<string, string>();
  for (const product of products) {
    const id = product.slug || "(no slug)";
    const fail = (message: string) => problems.push(`${id}: ${message}`);
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(product.slug)) fail("slug must be lowercase words joined by hyphens.");
    if (seen.has(product.slug)) fail("slug is used twice.");
    seen.add(product.slug);
    for (const field of ["name", "pitch", "platform", "priceModel"] as const) {
      if (!product[field]?.trim()) fail(`${field} is required.`);
    }
    if (product.pitch.length > 140) fail("pitch must be 140 characters or fewer.");
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(product.launched)) fail("launched must be YYYY-MM.");
    let url: URL | null = null;
    try {
      url = new URL(product.purchaseUrl);
    } catch {
      url = null;
    }
    if (!url || url.protocol !== "https:" || !url.hostname) fail("purchaseUrl must be an https:// address.");
    if (product.projectSlug && !projectSlugs.includes(product.projectSlug)) fail(`projectSlug "${product.projectSlug}" is not a catalog project.`);
    if (product.projectSlug) {
      const owner = badgeOwners.get(product.projectSlug);
      if (owner) fail(`projectSlug "${product.projectSlug}" is already used by ${owner}; a project card can show only one product badge.`);
      else badgeOwners.set(product.projectSlug, id);
    }
    if (product.proof && !product.proof.text.trim()) fail("proof text is required when proof is set.");
  }
  return problems;
}

/**
 * The "Live · For sale" badge placed on a catalog project card.
 *
 * @param name Product name, so screen readers hear which product is for sale.
 */
export function ProductBadge({ name }: { name: string }) {
  return (
    <span className="rd-for-sale" role="note" aria-label={`${name}: live product, for sale`}>
      {PRODUCT_BADGE_TEXT}
    </span>
  );
}

/** One product card: name, pitch, facts, optional proof, and an outbound purchase link. */
function ProductCard({ product }: { product: ProductListing }) {
  const headingId = `product-${product.slug}`;
  return (
    <article className="rd-product" aria-labelledby={headingId}>
      <ProductBadge name={product.name} />
      <h3 id={headingId}>{product.name}</h3>
      <p>{product.pitch}</p>
      <dl className="rd-product-facts">
        <div><dt>Platform</dt><dd>{product.platform}</dd></div>
        <div><dt>Launched</dt><dd>{formatLaunch(product.launched)}</dd></div>
        <div><dt>Pricing</dt><dd>{product.priceModel}</dd></div>
      </dl>
      {product.proof ? (
        <p className="rd-product-proof"><span className="rd-product-proof-label">{PROOF_LABELS[product.proof.kind]}:</span> {product.proof.text}</p>
      ) : null}
      <a className="rd-btn rd-btn-gold" href={product.purchaseUrl} target="_blank" rel="noopener noreferrer">
        Get {product.name} on {product.platform}<span className="visually-hidden"> (opens in a new tab)</span>
      </a>
    </article>
  );
}

/**
 * The "Shipped & selling" section listing every live product, separate from
 * the project grid. Renders nothing when there are no products.
 */
export function ProductShowcase({ products }: { products: ProductListing[] }) {
  if (!products.length) return null;
  return (
    <section className="rd-products" aria-labelledby="products-heading">
      <div className="rd-eyebrow">Shipped &amp; selling</div>
      <h2 id="products-heading">Live products you can buy</h2>
      <div className="rd-product-list">
        {products.map((product) => <ProductCard key={product.slug} product={product} />)}
      </div>
    </section>
  );
}
