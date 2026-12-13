import type { Metadata } from "next";
import { StudioShell } from "@/components/studio-workspace";
import { OwnerDashboard } from "@/components/owner-dashboard";
import "../studio.css";

export const metadata: Metadata = {
  title: "Dashboard · GemsForge Studio",
  robots: { index: false, follow: false },
};

/**
 * Owner dashboard (#209): the scan-first review page, read from the stored
 * snapshot through `/api/owner-dashboard`. `build/sites-worker.ts` applies the
 * owner gate to every /admin route before this renders, and the API repeats
 * the owner check, so signed-out visitors get neither the page nor the data.
 */
export default function DashboardPage() {
  return (
    <StudioShell activeId="dashboard">
      {/* The title, short answer and refresh stamp sit in the dashboard's forest band (#375). */}
      <OwnerDashboard />
    </StudioShell>
  );
}
