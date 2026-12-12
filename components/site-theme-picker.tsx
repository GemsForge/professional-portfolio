"use client";

import { useEffect, useState, type ChangeEvent } from "react";
import { DEFAULT_SITE_THEME, SITE_THEMES, STUDIO_PATH_PREFIX, VISITOR_THEME_STORAGE_KEY, isSiteThemeId, type SiteThemeId } from "@/lib/site-theme";

/**
 * Visitor theme picker for React pages (#287): a small labelled select under
 * the footer navigation. Choosing a theme sets `data-visitor-theme` on `<html>`
 * (Forest removes it) and remembers it in this browser under `gf-site-theme`,
 * which the pre-paint boot script in `app/layout.tsx` reads on the next page.
 *
 * Renders nothing on the server, before hydration and in the Studio, so pages
 * without JavaScript never show a control that cannot work and Studio pages
 * keep the owner's theme. `static-source/assets/theme.js` adds the same
 * control to static pages.
 */
export function SiteThemePicker() {
  const [theme, setTheme] = useState<SiteThemeId | null>(null);

  useEffect(() => {
    if (window.location.pathname.startsWith(STUDIO_PATH_PREFIX)) return;
    const current = document.documentElement.dataset.visitorTheme;
    // Reads the boot script's result once after hydration; the select is client-only state.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTheme(isSiteThemeId(current) ? current : DEFAULT_SITE_THEME);
  }, []);

  if (!theme) return null;

  const choose = (event: ChangeEvent<HTMLSelectElement>) => {
    const next = isSiteThemeId(event.target.value) ? event.target.value : DEFAULT_SITE_THEME;
    const root = document.documentElement;
    try {
      if (next === DEFAULT_SITE_THEME) localStorage.removeItem(VISITOR_THEME_STORAGE_KEY);
      else localStorage.setItem(VISITOR_THEME_STORAGE_KEY, next);
    } catch { /* Storage can be blocked; the choice still applies to this page. */ }
    if (next === DEFAULT_SITE_THEME) delete root.dataset.visitorTheme;
    else root.dataset.visitorTheme = next;
    setTheme(next);
  };

  return (
    <div className="site-theme-picker">
      <label htmlFor="site-theme-select">Theme</label>
      <select id="site-theme-select" value={theme} onChange={choose}>
        {SITE_THEMES.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
      </select>
    </div>
  );
}
