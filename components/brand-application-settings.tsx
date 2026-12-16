"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button, FieldGroup, FormActions } from "@gemsforge/ui";
import { StudioCheck, StudioSelect } from "@/components/studio-form";
import { BRAND_APPLICATION_API, EMAIL_ROLES, MODE_ROLES, SURFACES, brandSurfaceProblem, type BrandApplication, type BrandSurface } from "@/lib/brand-application";
import { requestJson } from "@/lib/homepage-content";
import type { BrandKitColor, BrandKitContent } from "@/lib/brand-kit-content";

const LABELS: Record<BrandSurface, string> = {
  studio: "Studio theme", siteColors: "Public site colors", siteFonts: "Public site fonts", email: "Templates email colors",
};
interface ApplicationResponse {
  settings: BrandApplication;
  revision: string;
  savedAt: string | null;
  colors: BrandKitColor[];
  unavailable: boolean;
  problems: Record<BrandSurface, string | null>;
}

/**
 * Owner controls for applying a saved kit. Changes take effect together when saved.
 * The surface toggles, colour drop-downs and buttons are GemsForge UI library parts (#436).
 */
export function BrandApplicationSettings({ onStudioChange }: { onStudioChange: (enabled: boolean) => void }) {
  const [data, setData] = useState<ApplicationResponse | null>(null);
  const [draft, setDraft] = useState<BrandApplication | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    void requestJson<ApplicationResponse>(BRAND_APPLICATION_API, { cache: "no-store" }).then(({ data, error }) => {
      if (!active) return;
      if (data) { setData(data); setDraft(data.settings); onStudioChange(data.settings.enabled.studio); } else setMessage(error ?? "Could not load Brand kit settings.");
    });
    return () => { active = false; };
  }, [onStudioChange]);
  // Surface validation needs only the saved color list.
  const kit = data?.savedAt ? { colors: data.colors } as BrandKitContent : null;
  const problem = (surface: BrandSurface) => draft ? brandSurfaceProblem(surface, draft, kit) : null;
  const save = async () => {
    if (!draft || !data) return;
    for (const surface of SURFACES) {
      if (draft.enabled[surface] && problem(surface)) { setMessage(LABELS[surface] + ": " + problem(surface)); return; }
    }
    setBusy(true);
    const result = await requestJson<ApplicationResponse>(BRAND_APPLICATION_API, {
      method: "PUT", headers: { "Content-Type": "application/json", "X-Brand-Revision": data.revision }, body: JSON.stringify(draft),
    });
    setBusy(false);
    if (!result.data) { setMessage(result.error ?? "Could not save Brand kit settings."); return; }
    setData(result.data); setDraft(result.data.settings); onStudioChange(result.data.settings.enabled.studio);
    setMessage("Saved. Reload Studio to see the applied theme.");
  };
  const change = (group: "light" | "dark" | "email", role: string, value: string) => {
    setDraft((current) => current ? { ...current, [group]: { ...current[group], [role]: value } } : current);
    setMessage("");
  };
  return (
    <section className="settings-card" aria-labelledby="brand-application-heading">
      <h3 id="brand-application-heading">Brand kit</h3>
      <p>Choose which surfaces use the saved kit. <Link href="/admin/brand-kit">Open Brand kit</Link></p>
      {data && draft ? <>
        <p>Kit saved {data.savedAt ? <time dateTime={data.savedAt}>{new Date(data.savedAt).toLocaleString()}</time> : "never"}.</p>
        {SURFACES.map((surface) => <div key={surface}>
          <StudioCheck checked={draft.enabled[surface]} disabled={busy}
            onChange={(checked) => { setDraft({ ...draft, enabled: { ...draft.enabled, [surface]: checked } }); setMessage(""); }}>{LABELS[surface]}</StudioCheck>
          <p className="home-hint">{problem(surface) && (draft.enabled[surface] ? "Using built-in fallback until fixed. " : "")}{problem(surface) ?? (data.unavailable ? "Storage unavailable." : "Ready.")}</p>
        </div>)}
        {(["light", "dark", "email"] as const).map((group) => <FieldGroup key={group} disabled={busy} className="studio-field-group"
          legend={group === "email" ? "Email colors" : group === "light" ? "Light mode colors" : "Dark mode colors"}>
          {(group === "email" ? EMAIL_ROLES : MODE_ROLES).map((role) => <StudioSelect key={role} label={role}
            value={(draft[group] as Record<string, string>)[role]} onChange={(value) => change(group, role, value)}>
            <option value="">Choose a saved color</option>
            {data.colors.map((color, index) => <option key={index} value={color.name}>{color.name} · {color.hex}</option>)}
          </StudioSelect>)}
        </FieldGroup>)}
        <FormActions align="start">
          <Button disabled={busy} onPress={() => void save()}>Save Brand kit settings</Button>
          <Button variant="outline" disabled={busy} onPress={() => {
            if (!window.confirm("Reload settings and discard unsaved changes?")) return;
            setBusy(true);
            void requestJson<ApplicationResponse>(BRAND_APPLICATION_API, { cache: "no-store" }).then(({ data, error }) => {
              if (data) { setData(data); setDraft(data.settings); onStudioChange(data.settings.enabled.studio); setMessage("Settings reloaded."); }
              else setMessage(error ?? "Could not reload settings.");
            }).finally(() => setBusy(false));
          }}>Reload settings</Button>
        </FormActions>
      </> : null}
      <p role="status" className="home-status">{message}</p>
    </section>
  );
}
