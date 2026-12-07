import type { Metadata } from "next";
import { StudioShell } from "@/components/studio-workspace";
import { OwnerInbox } from "@/components/owner-inbox";
import "../studio.css";

export const metadata: Metadata = {
  title: "Inbox · GemsForge studio",
  robots: { index: false, follow: false },
};

/**
 * Owner-only inbox (#167) for Contact form messages. `build/sites-worker.ts`
 * applies the owner gate to every /admin route before this renders, and the
 * inbox API (`lib/inquiry-server.ts`) checks the owner again on every request.
 */
export default function InboxPage() {
  return (
    <StudioShell activeId="inbox">
      <div className="studio-intro">
        <p className="eyebrow">Owner workspace</p>
        <h1>Inbox</h1>
        <p className="lead">Messages from the Contact page. Set a status and the next action, then reply from the GemsForge address. Nothing is sent from here.</p>
      </div>
      <OwnerInbox />
    </StudioShell>
  );
}
