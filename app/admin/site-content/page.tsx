import type { Metadata } from "next";
import { StudioShell } from "@/components/studio-workspace";
import { HomepageEditor } from "@/components/homepage-editor";
import "../studio.css";

export const metadata: Metadata = {
  title: "Site content · GemsForge studio",
  robots: { index: false, follow: false },
};

/**
 * Owner-only Site content tool (#158): edits the homepage profile header with
 * a private draft, preview, publish, and restore. `build/sites-worker.ts`
 * applies the owner gate before this renders, and the editor's API
 * (`lib/site-content-server.ts`) checks the owner again on every request.
 */
export default function SiteContentPage() {
  return (
    <StudioShell activeId="site-content">
      <div className="studio-intro">
        <p className="eyebrow">Owner workspace</p>
        <h1>Site content</h1>
        <p className="lead">Edit the homepage profile header. Save a draft, preview it, then publish when it is ready. Visitors only ever see the published version.</p>
      </div>
      <HomepageEditor />
    </StudioShell>
  );
}
