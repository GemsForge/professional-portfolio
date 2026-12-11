/**
 * The owner studio navigation, rendered once as HTML so the React studio pages
 * (`components/studio-workspace.tsx`) and the static Manage Project Assets page
 * (`lib/image-manager.html`, filled in by `build/sites-worker.ts`) show the
 * identical menu from the same tool registry (`lib/studio-tools.ts`).
 *
 * Markup contract (styled by `components/studio-nav.css`, enhanced by
 * `public/assets/studio-nav.js`):
 * - `<details class="studio-menu" open>` wraps the lists. It is open by
 *   default, so without scripts every link is visible; the script collapses it
 *   on narrow screens and keeps it open on wide ones, where its summary is hidden.
 * - Available and planned tools are separate labelled lists; every planned link
 *   carries a visible "Planned" text chip.
 * - The current page's link has `aria-current="page"`.
 * - A "Portfolio site" group repeats the top bar's portfolio links; studio-nav.css shows it only
 *   under 700px, where the top bar drops its links row (#284).
 * - Links for steps of the asset manager carry `data-workspace-step` so that
 *   page can switch panels in place.
 */
import { STUDIO_ACTIONS_SLOT_ID, STUDIO_HOME_PATH } from "./studio-routes.ts";
import { DEV_WIKI_LINK, SITE_NAV_LINKS } from "./site-nav.ts";
import { AVAILABLE_STUDIO_TOOLS, PLANNED_STUDIO_TOOLS, type StudioTool } from "./studio-tools.ts";
import { studioIconSvg, type StudioIconName } from "./studio-icons.ts";

/** Id used for the studio home in `activeId`. */
export const STUDIO_HOME_ID = "home";

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);

/** Visible label of the current page, shown in the collapsed phone menu summary. */
export function studioNavCurrentLabel(activeId: string): string {
  if (activeId === STUDIO_HOME_ID) return "Studio home";
  return [...AVAILABLE_STUDIO_TOOLS, ...PLANNED_STUDIO_TOOLS].find((tool) => tool.id === activeId)?.label ?? "Studio home";
}

function link(href: string, label: string, icon: StudioIconName, active: boolean, extra = "", step?: string) {
  const current = active ? ' aria-current="page"' : "";
  const stepAttr = step ? ` data-workspace-step="${escapeHtml(step)}"` : "";
  return `<li><a class="studio-nav-link" href="${escapeHtml(href)}"${current}${stepAttr}>${studioIconSvg(icon)}<span class="studio-nav-label">${escapeHtml(label)}</span>${extra}</a></li>`;
}

/** Visible "Planned" status chip with its clock icon; also used by the React pages. */
export const PLANNED_CHIP_HTML = `<span class="studio-chip studio-chip-planned">${studioIconSvg("planned", "studio-chip-icon")}Planned</span>`;

const toolLink = (tool: StudioTool, activeId: string) =>
  link(tool.href, tool.label, tool.icon, tool.id === activeId,
    tool.status === "planned" ? ` ${PLANNED_CHIP_HTML}` : "",
    tool.workspaceStep);

/**
 * Returns the inner HTML of the studio `<nav>`: brand link, phone menu
 * disclosure, and the tool lists. Every value is escaped.
 *
 * @param activeId Tool id of the current page, or `"home"` for the studio home.
 */
export function renderStudioNavInner(activeId: string): string {
  return [
    `<a class="studio-brand" href="${STUDIO_HOME_PATH}"><img src="/assets/gemsforge-crest.webp" alt="" width="32" height="32"><span>GemsForge Studio</span></a>`,
    `<details class="studio-menu" open>`,
    `<summary class="studio-menu-summary"><span class="studio-menu-label">Studio menu</span><span class="studio-menu-current">${escapeHtml(studioNavCurrentLabel(activeId))}</span></summary>`,
    `<ul class="studio-nav-list">${link(STUDIO_HOME_PATH, "Studio home", "home", activeId === STUDIO_HOME_ID)}</ul>`,
    `<p class="studio-nav-heading" id="studio-nav-available">Available tools</p>`,
    `<ul class="studio-nav-list" aria-labelledby="studio-nav-available">${AVAILABLE_STUDIO_TOOLS.map((tool) => toolLink(tool, activeId)).join("")}</ul>`,
    // The Planned group only appears while some tool is still planned.
    PLANNED_STUDIO_TOOLS.length ? `<p class="studio-nav-heading" id="studio-nav-planned">Planned</p>` : "",
    PLANNED_STUDIO_TOOLS.length ? `<ul class="studio-nav-list" aria-labelledby="studio-nav-planned">${PLANNED_STUDIO_TOOLS.map((tool) => toolLink(tool, activeId)).join("")}</ul>` : "",
    // Phone copy of the top bar's portfolio links (#284): under 700px the top bar hides its links row, so they live here, two taps away.
    `<p class="studio-nav-heading studio-nav-portfolio" id="studio-nav-portfolio">Portfolio site</p>`,
    `<ul class="studio-nav-list studio-nav-portfolio" aria-labelledby="studio-nav-portfolio">${[...SITE_NAV_LINKS, DEV_WIKI_LINK].map(([href, label]) => `<li><a class="studio-nav-link" href="${escapeHtml(href)}"><span class="studio-nav-label">${escapeHtml(label)}</span></a></li>`).join("")}</ul>`,
    `<ul class="studio-nav-list studio-nav-footer">${link("/", "View portfolio", "portfolio", false)}${link("/signout-with-chatgpt?return_to=%2F", "Sign out", "signout", false)}</ul>`,
    `</details>`,
  ].join("");
}

/**
 * Returns the studio top bar (#235) for static pages: skip link, studio brand,
 * breadcrumb, an empty page-actions slot, the portfolio links, and a slot
 * where `theme.js` adds the theme toggle. Mirrors `StudioTopbar` in components/studio-workspace.tsx;
 * styles are in components/studio-shell.css. Every value is escaped.
 *
 * @param activeId Tool id of the current page, or `"home"` for the studio home.
 */
export function renderStudioTopbar(activeId: string): string {
  const crumbs = [
    activeId === STUDIO_HOME_ID ? "" : `<li><a href="${STUDIO_HOME_PATH}">Home</a></li>`,
    `<li aria-current="page">${escapeHtml(studioNavCurrentLabel(activeId))}</li>`,
  ].join("");
  return [
    `<header class="studio-topbar">`,
    `<a class="skip" href="#main">Skip to content</a>`,
    `<a class="studio-topbar-brand" href="${STUDIO_HOME_PATH}"><img src="/assets/gemsforge-crest.webp" alt="" width="28" height="28"><span>GemsForge Studio</span></a>`,
    `<nav class="studio-crumbs" aria-label="Breadcrumb"><ol>${crumbs}</ol></nav>`,
    `<div class="studio-topbar-actions" id="${STUDIO_ACTIONS_SLOT_ID}"></div>`,
    `<nav class="studio-site-links" aria-label="Portfolio navigation"><ul>${[...SITE_NAV_LINKS, DEV_WIKI_LINK].map(([href, label]) => `<li><a href="${href}">${escapeHtml(label)}</a></li>`).join("")}</ul></nav>`,
    `<div class="studio-topbar-theme" data-theme-toggle-slot></div>`,
    `</header>`,
  ].join("");
}

/** Returns the complete studio `<nav>` element for static pages. */
export function renderStudioNav(activeId: string): string {
  return `<nav class="studio-nav" aria-label="Studio workspace">${renderStudioNavInner(activeId)}</nav>`;
}
