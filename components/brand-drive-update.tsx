import { BRAND_GUIDE_DOC } from "@/lib/brand-guide";

/**
 * Brand kit aside block (#369) that points to the live brand guide, the BRAND
 * Google Doc. It replaces the Drive write from #240: the studio no longer
 * overwrites any Drive file, so edits people and agents make in the Doc stay
 * safe. Downloads above still give a BRAND.md copy of the saved kit.
 */
export function BrandGuideLink() {
  return (
    <>
      <h2 id="brand-drive-heading">Live brand guide</h2>
      <p className="home-hint">The live guide and its decision log are the {BRAND_GUIDE_DOC.title} Google Doc in {BRAND_GUIDE_DOC.location}. Edit it there; this kit doesn&apos;t write to Drive.</p>
      <a className="brand-drive-link" href={BRAND_GUIDE_DOC.url} target="_blank" rel="noopener noreferrer">Open the {BRAND_GUIDE_DOC.title} Doc<span className="visually-hidden"> (opens Google Docs in a new tab)</span></a>
    </>
  );
}
