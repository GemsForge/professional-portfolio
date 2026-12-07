import type { ProductListing } from "./types.ts";

/**
 * Live GemsForge products (#153), in the order the Projects page lists them.
 *
 * Empty until the owner supplies the approved product list, storefront
 * links, and copy (see #153's dependencies). While it is empty the Projects
 * page shows no products section and no card badges. Field rules are in
 * `types.ts`; `validateProducts` in `components/products/product-showcase.tsx`
 * runs on every build and stops it on a bad entry.
 */
export const PRODUCTS: ProductListing[] = [];
