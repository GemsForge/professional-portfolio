"use client";

import { useEffect, useState, useSyncExternalStore, type CSSProperties } from "react";
import { FieldGroup } from "@gemsforge/ui";
import { BrandApplicationSettings } from "@/components/brand-application-settings";
import { StudioRadio } from "@/components/studio-form";
import { OwnerProfileSection } from "@/components/owner-profile-form";
import { ConfigurationsSection } from "@/components/settings-configurations";
import { WorkspaceOutline, type WorkspaceSection } from "@/components/workspace-outline";
import { requestJson } from "@/lib/homepage-content";
import { DEFAULT_SITE_THEME, SITE_THEMES, STUDIO_THEME_API, renderSiteThemeCss, siteTheme, type SiteThemeId } from "@/lib/site-theme";

const JSON_HEADERS = { Accept: "application/json", "Content-Type": "application/json" };
/** Id of the pane the outline switches. */
const PANE_ID = "settings-pane";

type SectionId = "profile" | "preferences" | "configurations" | "projects";
const SECTIONS: readonly WorkspaceSection<SectionId>[] = [
  { id: "profile", label: "Owner profile" },
  { id: "preferences", label: "Studio preferences" },
  { id: "configurations", label: "Configurations" },
  { id: "projects", label: "Connected projects" },
];

/** Aura Logbook's theme ids (AuraLogbook.Api InterfaceThemeValues) and the Studio theme each maps to, if any. */
const AURA_THEMES: readonly { id: string; studio?: SiteThemeId }[] = [
  { id: "Aurora" }, { id: "Earth" }, { id: "Ocean", studio: "ocean" },
  { id: "Sunset", studio: "sunset" }, { id: "Amethyst", studio: "amethyst" }, { id: "Midnight", studio: "midnight" },
];

/**
 * Studio Settings (#238) in the #235 panel layout: an outline of sections,
 * and the chosen section in a full-width pane (no side panel: the theme picker
 * in Studio preferences already shows the current theme).
 *
 * The Studio theme colors GemsForge Studio only; the public site keeps its
 * built-in look (site themes come later). Picking a theme repaints Studio at
 * once and saves it for the owner's account, so there is no draft or publish
 * step: nobody else sees it. A failed save puts the saved theme back.
 */
export function StudioSettings() {
  const [section, setSection] = useState<SectionId>("profile");
  const [theme, setTheme] = useState<SiteThemeId>(DEFAULT_SITE_THEME);
  const [saved, setSaved] = useState<SiteThemeId>(DEFAULT_SITE_THEME);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(true);
  const [brandStudio, setBrandStudio] = useState(false);
  const [loaded, setLoaded] = useState(false);

  // Every pick repaints this Studio page at once; the worker sends the saved theme on later pages.
  // Waits for the saved theme so the worker's colors are not swapped for the default while loading.
  useEffect(() => { if (loaded) applyLiveTheme(theme); }, [loaded, theme]);

  useEffect(() => {
    let active = true;
    void requestJson<{ theme: SiteThemeId }>(STUDIO_THEME_API, { headers: { Accept: "application/json" }, cache: "no-store" }).then(({ data, error }) => {
      if (!active) return;
      if (data) { setTheme(data.theme); setSaved(data.theme); setLoaded(true); } else setMessage(error ?? "Could not load the Studio theme.");
      setBusy(false);
    });
    return () => { active = false; };
  }, []);

  /** Applies and saves a pick; on failure Studio returns to the saved theme. */
  const choose = async (next: SiteThemeId) => {
    setTheme(next);
    setLoaded(true);
    setBusy(true);
    const { data, error } = await requestJson<{ theme: SiteThemeId }>(STUDIO_THEME_API, { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ theme: next }) });
    setBusy(false);
    if (data) { setSaved(data.theme); setMessage(`Saved. Studio uses ${siteTheme(data.theme).label} on every device.`); }
    else { setTheme(saved); setMessage(error ?? "Could not save the Studio theme."); }
  };

  return (
    <div className="ws-editor settings">
      <div className="ws-grid ws-pane-grid ws-pane-only">
        <WorkspaceOutline label="Settings sections" sections={SECTIONS} current={section} controls={PANE_ID} onSelect={setSection} />
        <div id={PANE_ID} className="ws-pane">
          {section === "preferences" ? (
            <section className="settings-card" aria-labelledby="preferences-heading">
              <h2 id="preferences-heading">Studio preferences</h2>
              {/* Label and color buttons share one row; one line below describes the pick. */}
              <div className="theme-picker">
                <h3 id="theme-heading">Studio theme</h3>
                <fieldset className="theme-choices" aria-labelledby="theme-heading" aria-describedby="theme-choice-description" disabled={busy || brandStudio}>
                  {SITE_THEMES.map((option) => (
                    <label key={option.id} className="theme-choice">
                      <input className="sr-only" type="radio" name="studio-theme" value={option.id} checked={theme === option.id}
                        onChange={() => void choose(option.id)} />
                      <ThemeChip id={option.id} />
                      <span className="theme-choice-name">{option.label}</span>
                    </label>
                  ))}
                </fieldset>
              </div>
              <p className="home-hint" id="theme-choice-description">{siteTheme(theme).description} Colors GemsForge Studio only; visitors keep the site&apos;s built-in look.</p>
              <p className="home-status" role="status" aria-live="polite">{message}</p>
              <BrandApplicationSettings onStudioChange={setBrandStudio} />
              <AppearancePreference />
            </section>
          ) : null}
          {section === "configurations" ? <ConfigurationsSection /> : null}
          {section === "profile" ? <OwnerProfileSection /> : null}
          {section === "projects" ? <ProjectsSection studio={saved} /> : null}
        </div>
      </div>
    </div>
  );
}

/**
 * Repaints the Studio with a theme: the same `<style id="site-theme">` the
 * worker sends on owner pages, so a pick shows at once without a reload.
 * The default theme removes the style.
 *
 * @param id Theme to show.
 * @param doc Document to repaint; defaults to this Studio page.
 */
function applyLiveTheme(id: SiteThemeId, doc: Document | null | undefined = document) {
  if (!doc?.head || doc.documentElement.hasAttribute("data-brand-studio")) return;
  const css = renderSiteThemeCss(id);
  let style = doc.getElementById("site-theme");
  if (!css) { style?.remove(); delete doc.documentElement.dataset.siteTheme; return; }
  if (!style) { style = doc.createElement("style"); style.id = "site-theme"; doc.head.appendChild(style); }
  style.textContent = css;
  doc.documentElement.dataset.siteTheme = id;
}

/**
 * Color button face for the theme picker: a circle split between the light
 * page color, the accent and the dark band, so the theme reads at a glance.
 * Decorative: the name beside it carries the meaning, never the color alone.
 */
function ThemeChip({ id }: { id: SiteThemeId }) {
  const theme = siteTheme(id);
  const style = { "--chip-bg": theme.light.bg, "--chip-accent": theme.light.accent, "--chip-band": theme.band } as CSSProperties;
  return <span className="theme-chip" style={style} aria-hidden="true" />;
}


type Appearance = "system" | "light" | "dark";
/** Shared with components/theme-toggle.tsx and static-source/assets/theme.js; System stores nothing. */
const APPEARANCE_KEY = "gf-theme";
const readAppearance = (): Appearance => {
  const chosen = document.documentElement.dataset.theme;
  return chosen === "light" || chosen === "dark" ? chosen : "system";
};
const subscribeAppearance = (notify: () => void) => {
  const observer = new MutationObserver(notify);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => observer.disconnect();
};
/** Stores the device appearance and applies it to `<html data-theme>`, which every toggle and stylesheet reads. */
function applyAppearance(next: Appearance) {
  const root = document.documentElement;
  try {
    if (next === "system") localStorage.removeItem(APPEARANCE_KEY); else localStorage.setItem(APPEARANCE_KEY, next);
  } catch { /* Storage can be blocked; the choice still applies to this page. */ }
  if (next === "system") delete root.dataset.theme; else root.dataset.theme = next;
}

/**
 * Per-device appearance, rendered inside Studio preferences. It is the same
 * System / Light / Dark choice as the top-bar toggle (stored under
 * `gf-theme`), offered as a labelled radio group; it never changes what
 * visitors see.
 */
function AppearancePreference() {
  const appearance = useSyncExternalStore(subscribeAppearance, readAppearance, () => "system" as Appearance);
  return (
    <>
      <FieldGroup legend="Appearance on this device" className="settings-radios">
        {(["system", "light", "dark"] as const).map((value) => (
          <StudioRadio key={value} name="appearance" value={value} checked={appearance === value} onChange={() => applyAppearance(value)}>
            {value === "system" ? "Match this device" : value === "light" ? "Light" : "Dark"}
          </StudioRadio>
        ))}
      </FieldGroup>
      <p className="home-hint">Saved in this browser only, and shared with the theme button in the top bar. Visitors are not affected.</p>
    </>
  );
}

/**
 * Sites Studio will manage later; read-only until a cross-project API exists.
 *
 * @param studio The Studio theme in use, shown for reference.
 */
function ProjectsSection({ studio }: { studio: SiteThemeId }) {
  return (
    <section className="settings-card" aria-labelledby="projects-heading">
      <h2 id="projects-heading">Connected projects</h2>
      <ul className="settings-projects">
        <li>
          <h3>Professional Portfolio <span className="settings-tag">This site</span></h3>
          <p>Studio theme: {siteTheme(studio).label}. The public site keeps its built-in look for now.</p>
        </li>
        <li>
          <h3>Aura Logbook <span className="settings-tag">Planned</span></h3>
          <p>Studio will supply Aura&apos;s theme selector later. Its themes and their Studio match:</p>
          <ul className="settings-chips" aria-label="Aura Logbook themes">
            {AURA_THEMES.map((theme) => (
              <li key={theme.id}>{theme.id}{theme.studio ? ` → ${siteTheme(theme.studio).label}` : " (Aura only)"}</li>
            ))}
          </ul>
        </li>
      </ul>
    </section>
  );
}
