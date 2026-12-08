"use client";

// Native anchors on purpose: owner routes use full browser navigation, like the rest of the studio.
/* eslint-disable @next/next/no-html-link-for-pages */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { WorkspaceOutline, type WorkspaceSection } from "@/components/workspace-outline";
import { useStudioActionsSlot } from "@/hooks/use-studio-actions-slot";
import { DEFAULT_HOMEPAGE_CONTENT, SITE_CONTENT_API, requestJson, type HomepageContent } from "@/lib/homepage-content";
import { SITE_NAV_LINKS } from "@/lib/site-nav";
import { DEFAULT_SITE_THEME_CONTENT, SITE_THEMES, SITE_THEME_API, renderSiteThemeCss, siteTheme, siteThemePublishBlocker, type SiteThemeContent, type SiteThemeId } from "@/lib/site-theme";
import type { SiteThemeDraft, SiteThemeVersion } from "@/lib/site-theme-server";
import { AVAILABLE_STUDIO_TOOLS } from "@/lib/studio-tools";

const JSON_HEADERS = { Accept: "application/json", "Content-Type": "application/json" };
/** Id of the theme form; the top bar's Save draft button submits it with `form=`. */
const FORM_ID = "site-theme-form";
/** Id of the pane the outline switches. */
const PANE_ID = "settings-pane";

type SectionId = "theme" | "configurations" | "identity" | "preferences" | "projects";
const SECTIONS: readonly WorkspaceSection<SectionId>[] = [
  { id: "theme", label: "Site theme" },
  { id: "configurations", label: "Configurations" },
  { id: "identity", label: "Site identity" },
  { id: "preferences", label: "Studio preferences" },
  { id: "projects", label: "Connected projects" },
];

/** Studio tools that configure what visitors see; listed under Configurations. */
const CONFIGURATION_TOOL_IDS = ["booking", "site-content", "content-promotion", "brand-kit", "templates", "project-assets"];

/** Aura Logbook's theme ids (AuraLogbook.Api InterfaceThemeValues) and the portfolio theme each maps to, if any. */
const AURA_THEMES: readonly { id: string; portfolio?: SiteThemeId }[] = [
  { id: "Aurora" }, { id: "Earth" }, { id: "Ocean", portfolio: "ocean" },
  { id: "Sunset", portfolio: "sunset" }, { id: "Amethyst", portfolio: "amethyst" }, { id: "Midnight", portfolio: "midnight" },
];

/**
 * Studio Settings (#238) in the #235 panel layout: an outline of sections,
 * the chosen section in the pane, and the live site theme in the side panel.
 *
 * Site theme follows the Booking contract (#168): Save keeps a private draft,
 * the preview shows the real homepage with it, and Publish makes that exact
 * draft live for every visitor; it is disabled while the choice is unsaved.
 * Draft state, History, Save draft and Publish sit in the studio top bar while
 * the Site theme section is open. The other sections are read-only links and a
 * per-device appearance preference.
 */
export function StudioSettings() {
  const [section, setSection] = useState<SectionId>("theme");
  const [content, setContent] = useState<SiteThemeContent>(DEFAULT_SITE_THEME_CONTENT);
  const [draft, setDraft] = useState<SiteThemeDraft | null>(null);
  const [published, setPublished] = useState<SiteThemeVersion | null>(null);
  const [versions, setVersions] = useState<SiteThemeVersion[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(true);
  const [previewKey, setPreviewKey] = useState(0);
  const historyRef = useRef<HTMLDialogElement>(null);
  const previewRef = useRef<HTMLIFrameElement>(null);

  // Live preview: every pick repaints this Studio page and the preview frame at
  // once, before any save. Leaving or reloading Settings shows the published theme again.
  useEffect(() => {
    applyLiveTheme(content.theme);
    applyLiveTheme(content.theme, previewRef.current?.contentDocument);
  }, [content.theme]);
  const actionsSlot = useStudioActionsSlot();

  const load = useCallback(async () => {
    const { data, error } = await requestJson<{ draft: SiteThemeDraft | null; published: SiteThemeVersion | null; versions: SiteThemeVersion[] }>(SITE_THEME_API, { headers: { Accept: "application/json" }, cache: "no-store" });
    if (data) {
      setDraft(data.draft);
      setPublished(data.published);
      setVersions(data.versions);
      setContent(data.draft?.content ?? data.published?.content ?? DEFAULT_SITE_THEME_CONTENT);
    } else setMessage(error ?? "Could not load the site theme.");
    setBusy(false);
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => (active ? load() : null));
    return () => { active = false; };
  }, [load]);

  /** Saves the chosen theme as the private draft and refreshes the preview. */
  const save = async () => {
    setBusy(true);
    const { data, error } = await requestJson<{ draft: SiteThemeDraft }>(SITE_THEME_API, {
      method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ content, baseSavedAt: draft?.savedAt ?? null }),
    });
    setBusy(false);
    if (!data) { setMessage(error ?? "Could not save."); return; }
    setDraft(data.draft);
    setContent(data.draft.content);
    setPreviewKey((key) => key + 1);
    setMessage("Draft saved. Visitors still see the published theme.");
  };

  /** Why Publish is disabled (its `aria-describedby` hint), or null. */
  const publishBlocked = siteThemePublishBlocker(content, draft);

  /** Publishes the saved draft the preview shows. */
  const publishDraft = async () => {
    if (publishBlocked || !draft) return;
    setBusy(true);
    const { data, error } = await requestJson<{ published: SiteThemeVersion }>(`${SITE_THEME_API}/publish`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ savedAt: draft.savedAt }) });
    setMessage(data ? `Published. Visitors now see the ${siteTheme(data.published.content.theme).label} theme (allow up to 30 seconds).` : error ?? "Could not publish.");
    if (data) applyLiveTheme(data.published.content.theme);
    await load();
    setPreviewKey((key) => key + 1);
  };

  /** Republishes an earlier version; refused (409) if the draft changed in another window. */
  const restore = async (versionId: string) => {
    setBusy(true);
    const { data, error } = await requestJson<{ published: SiteThemeVersion; draftChanged?: boolean; warning?: string }>(`${SITE_THEME_API}/restore`, {
      method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ versionId, baseSavedAt: draft?.savedAt ?? null }),
    });
    setMessage(data ? (data.draftChanged ? data.warning ?? "Restored and published; a newer draft was kept." : "Restored and published.") : error ?? "Could not restore.");
    if (data) applyLiveTheme(data.published.content.theme);
    await load();
    setPreviewKey((key) => key + 1);
  };

  const live = siteTheme(published?.content.theme);
  const draftState = draft ? `Draft saved ${new Date(draft.savedAt).toLocaleString()}` : "No draft yet";

  // Theme actions belong to the Site theme section only, so other sections leave the top bar empty.
  const actions = section === "theme" ? (
    <div className="ws-actions">
      <p className="ws-draft-state">{draftState}</p>
      <button type="button" className="ws-bar-button" onClick={() => historyRef.current?.showModal()}>History</button>
      <button type="submit" form={FORM_ID} className="ws-bar-button" disabled={busy}>Save draft</button>
      <button type="button" className="ws-bar-button ws-bar-primary" disabled={busy || !!publishBlocked}
        aria-describedby={publishBlocked ? "theme-publish-hint" : undefined} onClick={() => void publishDraft()}>Publish</button>
    </div>
  ) : null;

  return (
    <div className="ws-editor settings">
      {actions ? (actionsSlot ? createPortal(actions, actionsSlot) : actions) : null}
      <div className="ws-grid ws-pane-grid">
        <WorkspaceOutline label="Settings sections" sections={SECTIONS} current={section} controls={PANE_ID} onSelect={setSection} />
        <div id={PANE_ID} className="ws-pane">
          {section === "theme" ? (
            <section className="settings-card" aria-labelledby="theme-heading">
              {/* Heading and color buttons share one row; one line below describes the pick. */}
              <form id={FORM_ID} className="theme-picker" noValidate onSubmit={(event) => { event.preventDefault(); void save(); }}>
                <h2 id="theme-heading">Site theme</h2>
                <fieldset className="theme-choices" aria-describedby="theme-choice-description">
                  <legend className="sr-only">Site theme</legend>
                  {SITE_THEMES.map((theme) => (
                    <label key={theme.id} className="theme-choice">
                      <input className="sr-only" type="radio" name="site-theme" value={theme.id} checked={content.theme === theme.id}
                        onChange={() => setContent({ theme: theme.id })} />
                      <ThemeChip id={theme.id} live={theme.id === live.id} />
                      <span className="theme-choice-name">{theme.label}{theme.id === live.id ? <span className="sr-only"> (live)</span> : null}</span>
                    </label>
                  ))}
                </fieldset>
              </form>
              <p className="home-hint" id="theme-choice-description">
                {siteTheme(content.theme).description}{" "}
                {/* The Studio repaints on every pick, so say plainly that visitors are not affected yet. */}
                {content.theme !== live.id ? `Previewing in Studio only: visitors see ${live.label} until you publish.` : "Live for visitors."}
              </p>
              <p className="home-status" role="status" aria-live="polite">{message}</p>
              {publishBlocked ? <p className="home-hint" id="theme-publish-hint">{publishBlocked}</p> : null}
              <h3 className="sr-only" id="theme-preview-heading">Homepage preview</h3>
              {/* Loads the published page once; picks repaint it in place (same origin), so the preview is instant. */}
              <div className="home-frame"><iframe ref={previewRef} key={previewKey} title={`Homepage preview in the ${siteTheme(content.theme).label} theme`}
                src={`${SITE_THEME_API}/preview?source=published`} onLoad={(event) => applyLiveTheme(content.theme, event.currentTarget.contentDocument)} /></div>
            </section>
          ) : null}
          {section === "configurations" ? <ConfigurationsSection /> : null}
          {section === "identity" ? <IdentitySection /> : null}
          {section === "preferences" ? <PreferencesSection /> : null}
          {section === "projects" ? <ProjectsSection live={live.id} /> : null}
        </div>
        <aside className="ws-aside" aria-labelledby="live-theme-heading">
          <h2 id="live-theme-heading">Live site theme</h2>
          <div className="theme-live"><ThemeSwatch id={live.id} /><strong>{live.label}</strong></div>
          <p className="home-hint">{published ? `Published ${new Date(published.publishedAt).toLocaleString()}.` : "Built-in default. Nothing published yet."}</p>
          <a className="studio-card-link" href="/" target="_blank" rel="noopener">View the site</a>
        </aside>
      </div>
      <dialog ref={historyRef} className="home-history ws-history" aria-labelledby="theme-history-heading">
        <div className="ws-history-head">
          <h2 id="theme-history-heading">Published themes</h2>
          <button type="button" className="home-remove" onClick={() => historyRef.current?.close()}>Close</button>
        </div>
        {versions.length ? (
          <ol>
            {versions.map((version) => (
              <li key={version.versionId}>
                <span>{new Date(version.publishedAt).toLocaleString()}: {siteTheme(version.content.theme).label}</span>
                <button type="button" className="studio-button studio-button-secondary" disabled={busy || version.versionId === published?.versionId} onClick={() => void restore(version.versionId)}>
                  {version.versionId === published?.versionId ? "Live" : "Restore"}
                </button>
              </li>
            ))}
          </ol>
        ) : <p className="home-hint">Nothing published yet. Visitors see the built-in Forest theme.</p>}
      </dialog>
    </div>
  );
}

/**
 * Repaints a document with a theme: the same `<style id="site-theme">` the
 * worker sends, so no reload is needed. Used for this Studio page after a
 * publish or restore, and for the same-origin preview frame on every pick.
 * The default theme removes the style. A missing document (frame still
 * loading) is skipped; the frame's `onLoad` applies the theme then.
 *
 * @param id Theme to show.
 * @param doc Document to repaint; defaults to this Studio page.
 */
function applyLiveTheme(id: SiteThemeId, doc: Document | null | undefined = document) {
  if (!doc?.head) return;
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
 * A small dot marks the live theme; the name beside it (and "(live)" for
 * screen readers) carries the meaning, never the color alone.
 */
function ThemeChip({ id, live }: { id: SiteThemeId; live: boolean }) {
  const theme = siteTheme(id);
  const style = { "--chip-bg": theme.light.bg, "--chip-accent": theme.light.accent, "--chip-band": theme.band } as CSSProperties;
  return (
    <span className="theme-chip" style={style} aria-hidden="true">
      {live ? <span className="theme-chip-live" /> : null}
    </span>
  );
}

/** Four-stripe sample of a theme: page background, accent and feature band. Decorative; the name is always beside it. */
function ThemeSwatch({ id }: { id: SiteThemeId }) {
  const theme = siteTheme(id);
  return (
    <span className="theme-swatch" aria-hidden="true">
      <span style={{ background: theme.light.bg }} />
      <span style={{ background: theme.light.accent }} />
      <span style={{ background: theme.band }} />
      <span style={{ background: theme.gold }} />
    </span>
  );
}

/** Links to every studio tool that changes what visitors see. */
function ConfigurationsSection() {
  const tools = CONFIGURATION_TOOL_IDS.map((id) => AVAILABLE_STUDIO_TOOLS.find((tool) => tool.id === id)).filter((tool) => tool !== undefined);
  return (
    <section className="settings-card" aria-labelledby="configurations-heading">
      <h2 id="configurations-heading">Configurations</h2>
      <p className="home-hint">Each setting keeps its own draft, preview and publish history in its tool.</p>
      <ul className="settings-links">
        {tools.map((tool) => (
          <li key={tool.id}>
            <a href={tool.href}><strong>{tool.label}</strong></a>
            <span>{tool.description}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Read-only summary of who the site presents, from the published homepage; edited in Site content. */
function IdentitySection() {
  const [home, setHome] = useState<HomepageContent>(DEFAULT_HOMEPAGE_CONTENT);
  const [note, setNote] = useState("Loading the published homepage…");
  useEffect(() => {
    let active = true;
    void requestJson<{ published: { content: HomepageContent } | null }>(SITE_CONTENT_API, { headers: { Accept: "application/json" }, cache: "no-store" }).then(({ data }) => {
      if (!active) return;
      if (data?.published) { setHome(data.published.content); setNote(""); } else setNote("Showing the built-in homepage text; nothing is published, or it could not be loaded.");
    });
    return () => { active = false; };
  }, []);
  return (
    <section className="settings-card" aria-labelledby="identity-heading">
      <h2 id="identity-heading">Site identity</h2>
      {note ? <p className="home-hint" role="status">{note}</p> : null}
      <dl className="settings-facts">
        <div><dt>Name</dt><dd>{home.name}</dd></div>
        <div><dt>Role</dt><dd>{home.role}</dd></div>
        <div><dt>Location</dt><dd>{home.location}</dd></div>
        <div><dt>Profile links</dt><dd>{home.links.map((link) => link.label).join(", ") || "None"}</dd></div>
        <div><dt>Site navigation</dt><dd>{SITE_NAV_LINKS.map(([, label]) => label).join(", ")}</dd></div>
      </dl>
      <a className="studio-card-link" href="/admin/site-content">Edit name, role and links in Site content</a>
    </section>
  );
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
 * Per-device studio preferences. Appearance is the same System / Light / Dark
 * choice as the top-bar toggle (stored under `gf-theme`), offered as a labelled
 * radio group; it never changes what visitors see.
 */
function PreferencesSection() {
  const appearance = useSyncExternalStore(subscribeAppearance, readAppearance, () => "system" as Appearance);
  return (
    <section className="settings-card" aria-labelledby="preferences-heading">
      <h2 id="preferences-heading">Studio preferences</h2>
      <fieldset className="settings-radios">
        <legend>Appearance on this device</legend>
        {(["system", "light", "dark"] as const).map((value) => (
          <label key={value}>
            <input type="radio" name="appearance" value={value} checked={appearance === value} onChange={() => applyAppearance(value)} />
            {value === "system" ? "Match this device" : value === "light" ? "Light" : "Dark"}
          </label>
        ))}
      </fieldset>
      <p className="home-hint">Saved in this browser only, and shared with the theme button in the top bar. Visitors are not affected.</p>
    </section>
  );
}

/** Sites Studio will manage later; read-only until a cross-project API exists. */
function ProjectsSection({ live }: { live: SiteThemeId }) {
  return (
    <section className="settings-card" aria-labelledby="projects-heading">
      <h2 id="projects-heading">Connected projects</h2>
      <ul className="settings-projects">
        <li>
          <h3>Professional Portfolio <span className="settings-tag">This site</span></h3>
          <p>Site theme: {siteTheme(live).label}. Managed here.</p>
        </li>
        <li>
          <h3>Aura Logbook <span className="settings-tag">Planned</span></h3>
          <p>Studio will supply Aura&apos;s theme selector later. Its themes and their portfolio match:</p>
          <ul className="settings-chips" aria-label="Aura Logbook themes">
            {AURA_THEMES.map((theme) => (
              <li key={theme.id}>{theme.id}{theme.portfolio ? ` → ${siteTheme(theme.portfolio).label}` : " (Aura only)"}</li>
            ))}
          </ul>
        </li>
      </ul>
    </section>
  );
}
