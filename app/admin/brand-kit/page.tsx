import type { Metadata } from "next";
import { StudioShell } from "@/components/studio-workspace";
import { BrandKit } from "@/components/brand-kit";
import "../studio.css";

export const metadata: Metadata = {
  title: "Brand kit · GemsForge studio",
  robots: { index: false, follow: false },
};

/**
 * Owner-only Brand kit (#159): a read-only mirror of the company Drive
 * BRAND.md (`lib/brand-guide.ts`). `build/sites-worker.ts` applies the owner
 * gate to every /admin route before this renders; the page has no API.
 */
export default function BrandKitPage() {
  return (
    <StudioShell activeId="brand-kit">
      <div className="studio-intro">
        <p className="eyebrow">Owner workspace</p>
        <h1>Brand kit</h1>
        <p className="lead">The current GemsForge identity and which treatment each audience gets. Read-only: the company Drive BRAND.md is the source.</p>
      </div>
      <BrandKit />
    </StudioShell>
  );
}
