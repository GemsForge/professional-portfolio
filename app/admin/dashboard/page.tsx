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
      {/* Compact intro: the dashboard is scan-first and fits one screen (owner, 10 Dec 2026), so title and lead share a line on desktops. */}
      <div className="studio-intro studio-intro-compact dash-intro">
        <h1>Work at a glance</h1>
        <p className="lead">What needs you, what moved, and what is running. Each number links to its source.</p>
      </div>
      <OwnerDashboard />
    </StudioShell>
  );
}
