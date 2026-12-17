// Native anchors on purpose: owner routes use full browser navigation, like SiteHeader and SiteFooter.
import type { ReactNode } from "react";
import { ThemeToggle } from "@/components/theme-toggle";
import { STUDIO_ACTIONS_SLOT_ID, STUDIO_HOME_PATH } from "@/lib/studio-routes";
import { DEV_WIKI_LINK, SITE_NAV_LINKS } from "@/lib/site-nav";
import { STUDIO_HOME_ID, renderStudioNavInner, studioNavCurrentLabel } from "@/lib/studio-nav";
import { StudioNextActions } from "@/components/studio-next-actions";
import { StudioToday } from "@/components/studio-today";
import "@/components/studio-nav.css";
import "@/components/studio-shell.css";


/**
 * Owner workspace navigation shared by every studio page.
 *
 * The markup comes from `renderStudioNavInner` in `lib/studio-nav.ts`, the same
 * renderer the worker uses for Manage Project Assets, so both pages show an
 * identical menu. It contains only static, escaped registry data. Available and
 * planned tools are separate labelled lists, planned links carry a visible
 * "Planned" chip, and `public/assets/studio-nav.js` collapses the menu on phones.
 */
export function StudioNav({ activeId }: {
  /** Tool id of the current page, or "home" for the studio home. */
  activeId: string;
}) {
  return (
    <nav
      className="studio-nav"
      aria-label="Studio workspace"
      // studio-nav.js may collapse the <details> menu before hydration on
      // phones; that open state is the only expected difference, so React's
      // innerHTML comparison is not a real mismatch.
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: renderStudioNavInner(activeId) }}
    />
  );
}

/**
 * Sticky studio top bar: skip link, studio brand, a breadcrumb naming the
 * current tool, the page-actions slot, the portfolio links (the same list as
 * the public site header, plus the Dev Wiki), and the theme toggle. It replaces the
 * public site header on studio pages so the workspace can fill the window.
 * `renderStudioTopbar` in lib/studio-nav.ts renders the same markup for the
 * static Manage Project Assets page; keep the two in step.
 */
function StudioTopbar({ activeId }: { activeId: string }) {
  const home = activeId === STUDIO_HOME_ID;
  return (
    <header className="studio-topbar">
      <a className="skip" href="#main">Skip to content</a>
      <a className="studio-topbar-brand" href={STUDIO_HOME_PATH}>
        {/* eslint-disable-next-line @next/next/no-img-element -- small static crest, same file the nav renderer uses */}
        <img src="/assets/gemsforge-crest.webp" alt="" width="28" height="28" />
        <span>GemsForge Studio</span>
      </a>
      <nav className="studio-crumbs" aria-label="Breadcrumb">
        <ol>
          {home ? null : <li><a href={STUDIO_HOME_PATH}>Home</a></li>}
          <li aria-current="page">{studioNavCurrentLabel(activeId)}</li>
        </ol>
      </nav>
      <div className="studio-topbar-actions" id={STUDIO_ACTIONS_SLOT_ID} />
      <nav className="studio-site-links" aria-label="Portfolio navigation">
        <ul>
          {[...SITE_NAV_LINKS, DEV_WIKI_LINK].map(([href, label]) => <li key={href}><a href={href}>{label}</a></li>)}
        </ul>
      </nav>
      <ThemeToggle />
    </header>
  );
}

/**
 * Full-window app frame for owner studio routes (#235): a sticky top bar, the
 * studio navigation as a full-height sidebar (an icon rail at mid widths, a
 * collapsible menu on phones), and the page content beside it. There is no
 * site header, footer or max-width wrapper, so tools use the whole screen.
 * Pages supply their own `<h1>`.
 */
export function StudioShell({ activeId, children }: {
  /** Tool id of the current page, or "home". */
  activeId: string;
  children: ReactNode;
}) {
  return (
    <div className="studio-page studio-app">
      <StudioTopbar activeId={activeId} />
      <div className="studio-body">
        <StudioNav activeId={activeId} />
        <main id="main" className="studio-main">{children}</main>
      </div>
      <script src="/assets/studio-nav.js" defer />
    </div>
  );
}

/**
 * Studio home at `/admin` (#459): the Today page the owner picked on 16 Dec 2026, with the header counts,
 * the day strip and the project stage board, then "Needs your attention" for waiting uploads. The tools
 * that used to fill this page as cards stay one click away in the side menu.
 */
export function StudioHome() {
  return (
    <StudioShell activeId="home">
      <div className="studio-today">
        <StudioToday />
        <div className="studio-today-part">
          <StudioNextActions />
        </div>
      </div>
    </StudioShell>
  );
}
