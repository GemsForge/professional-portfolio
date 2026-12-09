import type { Metadata } from "next";
import { StudioShell } from "@/components/studio-workspace";
import { OwnerMessenger } from "@/components/owner-messenger";
import "../studio.css";

export const metadata: Metadata = {
  title: "Messenger · GemsForge Studio",
  robots: { index: false, follow: false },
};

/**
 * Owner-only Messenger (#251, grown from the #167 inbox): Contact form and
 * email messages as one conversation per sender. The route stays
 * `/admin/inbox` so existing links keep working. `build/sites-worker.ts`
 * applies the owner gate to every /admin route before this renders, and the
 * Messenger and inbox APIs (`lib/messenger-server.ts`, `lib/inquiry-server.ts`)
 * check the owner again on every request.
 */
export default function InboxPage() {
  return (
    <StudioShell activeId="inbox">
      <div className="studio-intro">
        <h1>Messenger</h1>
        <p className="lead">Everyone who writes to you, from the Contact page or by email, as one conversation per person. Triage it, then reply plainly or with a template. Nothing is sent from here.</p>
      </div>
      <OwnerMessenger />
    </StudioShell>
  );
}
