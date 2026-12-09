import type { Metadata } from "next";
import { StudioShell } from "@/components/studio-workspace";
import { SiteContentWorkspace } from "@/components/site-content-workspace";
import "../studio.css";

export const metadata: Metadata = {
  title: "Site content · GemsForge Studio",
  robots: { index: false, follow: false },
};

/**
 * Owner-only Site content tool: edits the homepage profile header (#158) and
 * the text on every site page (#257), each with a private draft, preview,
 * publish, and restore. `build/sites-worker.ts`
 * applies the owner gate before this renders, and the editors'
 * APIs (`lib/site-content-server.ts`, `lib/page-content-server.ts`) check the
 * owner again on every request.
 */
export default function SiteContentPage() {
  return (
    <StudioShell activeId="site-content">
      <div className="studio-intro">
        <h1>Site content</h1>
        <p className="lead">Edit the homepage profile header or the text on any page. Save a draft, preview it, then publish when it is ready. Visitors only ever see the published version.</p>
      </div>
      <SiteContentWorkspace />
    </StudioShell>
  );
}
