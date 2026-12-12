/*
 * Theme for pages served as static HTML (they skip the React SiteHeader).
 * Runs in <head>: applies a stored light/dark choice before first paint, then
 * adds the same three-state (System / Light / Dark) toggle the React
 * ThemeToggle renders. Shares the "gf-theme" key with
 * components/theme-toggle.tsx and app/layout.tsx; System stores nothing.
 *
 * Visitor theme picker (#287): also applies a stored footer theme
 * ("gf-site-theme") as html[data-visitor-theme] before first paint, outside the
 * Studio only, and adds a small "Theme" select under the footer navigation.
 * The ids and labels copy SITE_THEMES in lib/site-theme.ts;
 * tests/site-theme.test.mjs checks they agree. Without JavaScript the picker
 * never appears and the page stays Forest.
 */
(function () {
  var KEY = "gf-theme";
  var SITE_THEME_KEY = "gf-site-theme";
  /** Footer picker options: [id, label]; Forest (the default) stores nothing. */
  var SITE_THEMES = [["forest", "Forest"], ["ocean", "Ocean"], ["sunset", "Sunset"], ["amethyst", "Amethyst"], ["midnight", "Midnight"]];
  var root = document.documentElement;
  var inStudio = typeof location !== "undefined" && location.pathname.indexOf("/admin") === 0;

  /** True for a stored value naming a non-default theme; anything else means Forest. */
  function isVisitorTheme(value) {
    for (var i = 1; i < SITE_THEMES.length; i++) if (SITE_THEMES[i][0] === value) return true;
    return false;
  }

  try {
    var stored = localStorage.getItem(KEY);
    if (stored === "light" || stored === "dark") root.dataset.theme = stored;
    var storedSite = localStorage.getItem(SITE_THEME_KEY);
    // The Studio always keeps the owner's Studio theme (#238), whatever a visitor picked.
    if (!inStudio && isVisitorTheme(storedSite)) root.dataset.visitorTheme = storedSite;
  } catch { /* Storage can be blocked; the OS setting and Forest still apply. */ }

  var media = window.matchMedia("(prefers-color-scheme: dark)");
  var LABELS = { system: "System", light: "Light", dark: "Dark" };
  var ICONS = {
    system: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>',
    light: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
    dark: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z"/></svg>'
  };

  /** The current setting: an explicit data-theme choice, else "system". */
  function mode() {
    var chosen = root.dataset.theme;
    return chosen === "light" || chosen === "dark" ? chosen : "system";
  }

  /** Copy of nextMode in lib/theme-mode.mts (system → opposite of OS → same as OS → system); tests/theme-toggle.test.mjs checks they agree. */
  function nextMode() {
    var opposite = media.matches ? "light" : "dark";
    var matching = media.matches ? "dark" : "light";
    var current = mode();
    if (current === "system") return opposite;
    return current === opposite ? matching : "system";
  }

  /** Shows the icon for the current setting and a label naming the next one. */
  function render(button) {
    var current = mode();
    var label = "Theme: " + LABELS[current] + (current === "system" ? " (" + (media.matches ? "dark" : "light") + ")" : "") + ". Switch to " + LABELS[nextMode()];
    button.innerHTML = ICONS[current];
    button.setAttribute("aria-label", label);
    button.title = label;
    button.dataset.themeMode = current;
  }

  /**
   * Adds the visitor theme select after the footer navigation (#287). Skipped
   * in the Studio, and when a picker is already there (React pages render
   * their own, components/site-theme-picker.tsx).
   */
  function addSiteThemePicker() {
    if (inStudio || document.querySelector(".site-theme-picker")) return;
    var nav = document.querySelector('footer nav[aria-label="Footer navigation"]');
    if (!nav || !nav.parentNode) return;
    var wrapper = document.createElement("div");
    wrapper.className = "site-theme-picker";
    var label = document.createElement("label");
    label.htmlFor = "site-theme-select";
    label.textContent = "Theme";
    var select = document.createElement("select");
    select.id = "site-theme-select";
    for (var i = 0; i < SITE_THEMES.length; i++) {
      var option = document.createElement("option");
      option.value = SITE_THEMES[i][0];
      option.textContent = SITE_THEMES[i][1];
      select.appendChild(option);
    }
    select.value = isVisitorTheme(root.dataset.visitorTheme) ? root.dataset.visitorTheme : "forest";
    select.addEventListener("change", function () {
      var next = isVisitorTheme(select.value) ? select.value : "forest";
      try {
        if (next === "forest") localStorage.removeItem(SITE_THEME_KEY);
        else localStorage.setItem(SITE_THEME_KEY, next);
      } catch { /* Applies to this page only. */ }
      if (next === "forest") delete root.dataset.visitorTheme;
      else root.dataset.visitorTheme = next;
    });
    wrapper.appendChild(label);
    wrapper.appendChild(select);
    nav.parentNode.insertBefore(wrapper, nav.nextSibling);
  }

  document.addEventListener("DOMContentLoaded", function () {
    addSiteThemePicker();
    if (document.querySelector(".sp-theme-toggle")) return;
    // Studio top bar (lib/studio-nav.ts renderStudioTopbar) gives the toggle its own slot; site headers use their link row.
    // Checked one at a time: a selector list would return the outer <nav> first, since it comes before the link row in the document.
    var links = document.querySelector("[data-theme-toggle-slot]") || document.querySelector("header .site-header-links") || document.querySelector("header nav .links") || document.querySelector("header nav");
    if (!links) return;
    var button = document.createElement("button");
    button.type = "button";
    button.className = "sp-theme-toggle";
    render(button);
    button.addEventListener("click", function () {
      var next = nextMode();
      try {
        if (next === "system") localStorage.removeItem(KEY);
        else localStorage.setItem(KEY, next);
      } catch { /* Applies to this page only. */ }
      if (next === "system") delete root.dataset.theme;
      else root.dataset.theme = next;
      render(button);
    });
    media.addEventListener("change", function () { render(button); });
    links.appendChild(button);
  });
})();
