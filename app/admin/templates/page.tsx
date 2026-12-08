import type { Metadata } from "next";
import { StudioShell } from "@/components/studio-workspace";
import { EmailTemplateGenerator } from "@/components/email-template-generator";
import { BRAND_CONTACTS, BRAND_SOURCE } from "@/lib/brand-guide";
import "../studio.css";

export const metadata: Metadata = {
  title: "Templates · GemsForge Studio",
  robots: { index: false, follow: false },
};

/**
 * Owner-only Templates tool (#160): the "What I need from you" client email
 * generator. `build/sites-worker.ts` applies the owner gate to every /admin
 * route before this renders. The page has no API, sends nothing, and stores
 * nothing.
 *
 * This server component reads the brand guide and passes the client form only
 * the sender address and BRAND.md revision it shows, so the full contact list
 * and Drive file ID stay out of the client JavaScript bundle.
 */
export default function TemplatesPage() {
  const senderAddress = BRAND_CONTACTS.find((contact) => contact.address.startsWith("diamond@"))?.address ?? "diamond@gemsforge.com";
  const brandRevision = { dateTime: BRAND_SOURCE.modifiedTime, label: BRAND_SOURCE.modifiedTime.slice(0, 10) };
  return (
    <StudioShell activeId="templates">
      <div className="studio-intro">
        <p className="eyebrow">Owner workspace</p>
        <h1>Templates</h1>
        <p className="lead">Turn a saved message into a client-ready email. Fill the details, check the preview, then copy or download it for Gmail or Apple Mail.</p>
      </div>
      <EmailTemplateGenerator senderAddress={senderAddress} brandRevision={brandRevision} />
    </StudioShell>
  );
}
