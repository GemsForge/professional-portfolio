/**
 * The owner studio's navigation and frame data, declared once for every studio page.
 *
 * - React studio pages (`components/studio-frame.tsx`) pass `studioNavGroups` to the
 *   `@gemsforge/ui` `AppShell` (sections variant), which draws the frame (#539).
 * - Manage Project Assets is a static page (`lib/image-manager.html`, filled in by
 *   `build/sites-worker.ts`), so it can't mount React. `renderStudioFrame` writes the
 *   same markup `AppShell` renders, with the library's own `gf-` classes, and
 *   `public/assets/studio-frame.js` runs its Menu drawer. `tests/studio-frame.test.mjs`
 *   renders the real `AppShell` and fails when the two differ, so check it after every
 *   `@gemsforge/ui` upgrade.
 *
 * The Studio's colours for the frame are in `components/studio-frame.css`.
 */
import { STUDIO_HOME_PATH } from "./studio-routes.ts";
import { DEV_WIKI_LINK, SITE_NAV_LINKS } from "./site-nav.ts";
import { AVAILABLE_STUDIO_TOOLS, PLANNED_STUDIO_TOOLS, type StudioTool } from "./studio-tools.ts";
import { studioIconSvg, type StudioIconName } from "./studio-icons.ts";

/** Id used for the studio home in `activeId`. */
export const STUDIO_HOME_ID = "home";
/** Accessible name of the side menu (and phone drawer). */
export const STUDIO_NAV_LABEL = "Studio workspace";
/** Text of the skip link, the first focus stop on every studio page. */
export const STUDIO_SKIP_LABEL = "Skip to content";
/** Classes both frames add to the `AppShell` root: `studio-page` holds the Studio colours, `studio-app` the frame. */
export const STUDIO_FRAME_CLASS = "studio-page studio-app";
/** Portfolio links for the top bar and, where the bar has no room, the side menu. */
export const STUDIO_SITE_LINKS = [...SITE_NAV_LINKS, DEV_WIKI_LINK] as const;

/** One link in the studio menu. */
export interface StudioNavItem {
  href: string;
  label: string;
  icon: StudioIconName;
  /** Extra class on the icon; `studio-icon-site` marks the group that only shows when the top bar has no room for these links. */
  iconClass?: string;
  /** The page being shown: gets `aria-current="page"`. */
  current?: boolean;
  /** Shows the visible "Planned" chip after the label. */
  planned?: boolean;
  /** Panel of Manage Project Assets this link opens in place (`data-workspace-step`). */
  step?: StudioTool["workspaceStep"];
}

/** A heading in the studio menu and the links under it. */
export interface StudioNavGroup {
  label: string;
  items: StudioNavItem[];
}

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);

/** Visible name of the current page, the last item of the top bar's breadcrumb. */
export function studioNavCurrentLabel(activeId: string): string {
  if (activeId === STUDIO_HOME_ID) return "Studio home";
  return [...AVAILABLE_STUDIO_TOOLS, ...PLANNED_STUDIO_TOOLS].find((tool) => tool.id === activeId)?.label ?? "Studio home";
}

/** The top bar's breadcrumb trail: Home, then the current tool; on the home itself, only its name. */
export function studioCrumbs(activeId: string): { label: string; href?: string }[] {
  const current = { label: studioNavCurrentLabel(activeId) };
  return activeId === STUDIO_HOME_ID ? [current] : [{ label: "Home", href: STUDIO_HOME_PATH }, current];
}

/**
 * The studio menu as `AppShell` groups, from the tool registry (`lib/studio-tools.ts`).
 * The Planned group only appears while some tool is planned. "Portfolio site" repeats the top
 * bar's portfolio links for widths where the bar has no room for them.
 *
 * @param activeId Tool id of the current page, or `"home"` for the studio home.
 */
export function studioNavGroups(activeId: string): StudioNavGroup[] {
  const tool = (entry: StudioTool): StudioNavItem => ({
    href: entry.href, label: entry.label, icon: entry.icon, current: entry.id === activeId,
    planned: entry.status === "planned", step: entry.workspaceStep,
  });
  return [
    { label: "Studio", items: [{ href: STUDIO_HOME_PATH, label: "Studio home", icon: "home", current: activeId === STUDIO_HOME_ID }] },
    { label: "Available tools", items: AVAILABLE_STUDIO_TOOLS.map(tool) },
    ...(PLANNED_STUDIO_TOOLS.length ? [{ label: "Planned", items: PLANNED_STUDIO_TOOLS.map(tool) }] : []),
    { label: "Portfolio site", items: STUDIO_SITE_LINKS.map(([href, label]): StudioNavItem => ({ href, label, icon: "portfolio", iconClass: "studio-icon studio-icon-site" })) },
    {
      label: "Account",
      items: [
        { href: "/", label: "View portfolio", icon: "portfolio" },
        { href: "/signout-with-chatgpt?return_to=%2F", label: "Sign out", icon: "signout" },
      ],
    },
  ];
}

/** Visible "Planned" status chip with its clock icon, as used by both frames. */
export const PLANNED_CHIP_HTML = `<span class="studio-chip studio-chip-planned">${studioIconSvg("planned", "studio-chip-icon")}Planned</span>`;

/** `AppShell`'s own menu and close icons, copied so the static frame looks the same. */
const shellIcon = (d: string) =>
  `<svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="${d}"></path></svg>`;

const navLink = ({ href, label, icon, iconClass, current, planned, step }: StudioNavItem) => [
  `<li><a href="${escapeHtml(href)}" class="gf-nav-link"${current ? ' aria-current="page"' : ""}${step ? ` data-workspace-step="${escapeHtml(step)}"` : ""}>`,
  `<span class="gf-shell__icon" aria-hidden="true"><span class="studio-icon-wrap">${studioIconSvg(icon, iconClass)}</span></span>`,
  `<span>${escapeHtml(label)}</span>${planned ? `<span class="studio-chip-wrap">${PLANNED_CHIP_HTML}</span>` : ""}</a></li>`,
].join("");

/**
 * The studio frame up to `<main>` for static pages: skip link, top bar (Menu button, brand,
 * breadcrumb, portfolio links and a slot where `theme.js` adds the theme toggle) and the
 * grouped menu. Put it inside a `gf-shell gf-shell--sections` root, before
 * `<main class="gf-shell__main">`. Every value is escaped.
 *
 * @param activeId Tool id of the current page, or `"home"` for the studio home.
 */
export function renderStudioFrame(activeId: string): string {
  const crumbs = studioCrumbs(activeId);
  const crumbItems = crumbs.map(({ label, href }, i) => `<li class="gf-breadcrumb__item">${i < crumbs.length - 1 && href
    ? `<a class="gf-breadcrumb__link" href="${escapeHtml(href)}">${escapeHtml(label)}</a>`
    : `<span class="gf-breadcrumb__text" aria-current="page">${escapeHtml(label)}</span>`}</li>`).join("");
  const groups = studioNavGroups(activeId).map((group, i) => [
    `<div class="gf-shell__group" role="group" aria-labelledby="studio-nav-g${i}">`,
    `<p class="gf-shell__heading" id="studio-nav-g${i}">${escapeHtml(group.label)}</p>`,
    `<ul class="gf-nav">${group.items.map(navLink).join("")}</ul></div>`,
  ].join("")).join("");
  return [
    `<a class="gf-skip" href="#main">${STUDIO_SKIP_LABEL}</a>`,
    `<header class="gf-shell__header">`,
    `<button type="button" class="gf-btn gf-btn--ghost gf-shell__menu" aria-expanded="false" aria-controls="studio-nav">${shellIcon("M3 5h14M3 10h14M3 15h14")}Menu</button>`,
    `<div class="gf-shell__brand"><a class="studio-brand" href="${STUDIO_HOME_PATH}"><img src="/assets/gemsforge-crest.webp" alt="" width="28" height="28"/><span>GemsForge Studio</span></a>`,
    `<nav class="gf-breadcrumb" aria-label="Breadcrumb"><ol class="gf-breadcrumb__list" role="list">${crumbItems}</ol></nav></div>`,
    `<div class="gf-shell__page-actions"></div>`,
    `<div class="gf-shell__actions"><nav class="studio-site-links" aria-label="Portfolio navigation"><ul>${STUDIO_SITE_LINKS.map(([href, label]) => `<li><a href="${escapeHtml(href)}">${escapeHtml(label)}</a></li>`).join("")}</ul></nav>`,
    `<div class="studio-theme-slot" data-theme-toggle-slot></div></div>`,
    `</header>`,
    `<nav id="studio-nav" class="gf-shell__nav" aria-label="${STUDIO_NAV_LABEL}">`,
    `<button type="button" class="gf-btn gf-btn--ghost gf-shell__close" aria-label="Close menu">${shellIcon("M5 5l10 10M15 5L5 15")}</button>`,
    groups,
    `</nav>`,
  ].join("");
}
