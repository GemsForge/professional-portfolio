import type { Metadata } from "next";
import { StudioShell } from "@/components/studio-workspace";
import { StudioSettings } from "@/components/studio-settings";
import "../studio.css";

export const metadata: Metadata = {
  title: "Settings · GemsForge Studio",
  robots: { index: false, follow: false },
};

/**
 * Owner-only Studio Settings (#238): the Studio theme, site
 * configurations, identity, studio preferences, and connected projects.
 * `build/sites-worker.ts` applies the owner gate before this renders, and
 * `lib/studio-theme-server.ts` checks the owner again on every theme request.
 */
export default function SettingsPage() {
  return (
    <StudioShell activeId="settings">
      <div className="studio-intro">
        <p className="eyebrow">Owner workspace</p>
        <h1>Settings</h1>
        <p className="lead">Choose the Studio theme, set studio preferences, and find every setting for this site in one place.</p>
      </div>
      <StudioSettings />
    </StudioShell>
  );
}
