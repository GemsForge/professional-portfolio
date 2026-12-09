import type { Metadata } from "next";
import { StudioShell } from "@/components/studio-workspace";
import { BrandKit } from "@/components/brand-kit";
import "../studio.css";

export const metadata: Metadata = {
  title: "Brand kit · GemsForge Studio",
  robots: { index: false, follow: false },
};

/**
 * Owner-only Brand kit (#159, #240): the editable brand guide, saved through
 * the owner-only `/api/brand-kit` (`lib/brand-kit-server.ts`) and started from
 * the BRAND.md mirror in `lib/brand-guide.ts`. `build/sites-worker.ts` applies
 * the owner gate to every /admin route before this renders.
 */
export default function BrandKitPage() {
  return (
    <StudioShell activeId="brand-kit">
      <div className="studio-intro">
        <h1>Brand kit</h1>
        <p className="lead">Your logo, banners, colors, type, voice and contact identities. Save here, then download the brand book or BRAND.md.</p>
      </div>
      <BrandKit />
    </StudioShell>
  );
}
