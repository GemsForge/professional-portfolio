import type { Metadata } from "next";
import { StudioShell } from "@/components/studio-workspace";
import { BookingEditor } from "@/components/booking-editor";
import "../studio.css";

export const metadata: Metadata = {
  title: "Booking link · GemsForge studio",
  robots: { index: false, follow: false },
};

/**
 * Owner-only Booking link tool (#168). `build/sites-worker.ts` applies the
 * owner gate before this renders, and `lib/booking-server.ts` checks the
 * owner again on every request.
 */
export default function BookingPage() {
  return (
    <StudioShell activeId="booking">
      <div className="studio-intro">
        <p className="eyebrow">Owner workspace</p>
        <h1>Booking link</h1>
        <p className="lead">Add a Book a call button to the Contact page. It stays hidden until you publish it, and Email Diamond remains beside it as the fallback.</p>
      </div>
      <BookingEditor />
    </StudioShell>
  );
}
