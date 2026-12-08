import type { Metadata } from "next";
import { StudioShell } from "@/components/studio-workspace";
import { ContentPromotion } from "@/components/content-promotion";
import "../studio.css";

export const metadata: Metadata = {
  title: "Content promotion · GemsForge Studio",
  robots: { index: false, follow: false },
};

/**
 * Owner-only Content promotion tool (#164): moves a reviewed homepage version
 * between staging and production as a draft. `build/sites-worker.ts` applies
 * the owner gate before this renders, and `lib/content-promotion-server.ts`
 * checks the owner again on every request.
 */
export default function ContentPromotionPage() {
  return (
    <StudioShell activeId="content-promotion">
      <div className="studio-intro">
        <p className="eyebrow">Owner workspace</p>
        <h1>Content promotion</h1>
        <p className="lead">Content lives separately on staging and production, and releases move code only. Export the published homepage here, then review and import it on the other site as a draft.</p>
      </div>
      <ContentPromotion />
    </StudioShell>
  );
}
