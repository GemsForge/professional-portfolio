import type { Metadata } from "next";
import { StudioShell } from "@/components/studio-workspace";
import { StudioSettings } from "@/components/studio-settings";
import "../studio.css";

export const metadata: Metadata = {
  title: "Settings · GemsForge Studio",
  robots: { index: false, follow: false },
};

/**
 * Owner-only Studio Settings (#238): the owner profile, the Studio theme, site
 * configurations, studio preferences, and connected projects.
 * `build/sites-worker.ts` applies the owner gate before this renders, and
 * `lib/studio-theme-server.ts` and `lib/owner-profile-server.ts` check the owner again on every request.
 */
export default function SettingsPage() {
  return (
    <StudioShell activeId="settings">
      <div className="studio-intro">
        <p className="eyebrow eyebrow-muted">Owner workspace</p>
        <h1>Settings</h1>
        <p className="lead">Set your owner profile once for every page, choose the Studio theme, and manage the booking link and other settings.</p>
      </div>
      <StudioSettings />
    </StudioShell>
  );
}
