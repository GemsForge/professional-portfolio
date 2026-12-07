import type { Metadata } from "next";
import { StudioShell } from "@/components/studio-workspace";
import { EmailTemplateGenerator } from "@/components/email-template-generator";
import "../studio.css";

export const metadata: Metadata = {
  title: "Templates · GemsForge studio",
  robots: { index: false, follow: false },
};

/**
 * Owner-only Templates tool (#160): the "What I need from you" client email
 * generator. `build/sites-worker.ts` applies the owner gate to every /admin
 * route before this renders. The page has no API, sends nothing, and stores
 * nothing.
 */
export default function TemplatesPage() {
  return (
    <StudioShell activeId="templates">
      <div className="studio-intro">
        <p className="eyebrow">Owner workspace</p>
        <h1>Templates</h1>
        <p className="lead">Turn a saved message into a client-ready email. Fill the details, check the preview, then copy or download it for Gmail or Apple Mail.</p>
      </div>
      <EmailTemplateGenerator />
    </StudioShell>
  );
}
