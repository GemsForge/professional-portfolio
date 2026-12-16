// Native anchors on purpose: owner routes use full browser navigation, like SiteHeader and SiteFooter.
import type { ReactNode } from "react";
import { ThemeToggle } from "@/components/theme-toggle";
import {
  AVAILABLE_STUDIO_TOOLS,
  PLANNED_STUDIO_TOOLS,
  type StudioTool,
} from "@/lib/studio-tools";
import { STUDIO_ACTIONS_SLOT_ID, STUDIO_HOME_PATH } from "@/lib/studio-routes";
import { DEV_WIKI_LINK, SITE_NAV_LINKS } from "@/lib/site-nav";
import { STUDIO_HOME_ID, renderStudioNavInner, studioNavCurrentLabel } from "@/lib/studio-nav";
import { StudioToolStats } from "@/components/studio-tool-stats";
import { StudioNextActions } from "@/components/studio-next-actions";
import { StudioIcon } from "@/components/studio-icon";
import { BannerHeader, Card, Tag } from "@/components/studio-ui";
import "@/components/studio-nav.css";
import "@/components/studio-shell.css";


/** Small status label that tells the owner a destination is not live yet. */
function PlannedChip() {
  return <Tag tone="warn" className="studio-chip"><StudioIcon name="planned" className="studio-chip-icon" />Planned</Tag>;
}

/** Status label for a tool that works today. */
function AvailableChip() {
  return <Tag tone="ok" className="studio-chip"><StudioIcon name="available" className="studio-chip-icon" />Available</Tag>;
}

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

const STAT_TOOLS = ["project-assets", "wiki-uploader", "dev-wiki"] as const;
/** True for the available tools that have a live status line (see lib/studio-stats.ts). */
const isStatTool = (id: string): id is (typeof STAT_TOOLS)[number] => (STAT_TOOLS as readonly string[]).includes(id);

/**
 * Card for one tool on the studio home; planned cards link to their plan, not a live tool.
 * Link text names the tool so each link is distinct when read out of context.
 */
function StudioToolCard({ tool }: { tool: StudioTool }) {
  const planned = tool.status === "planned";
  const headingId = `studio-tool-${tool.id}`;
  return (
    <Card as="li" variant={planned ? "quiet" : "raised"} className={planned ? "studio-card is-planned" : "studio-card"}>
      <div className="studio-card-head">
        <span className="studio-card-icon"><StudioIcon name={tool.icon} /></span>
        {planned ? <PlannedChip /> : <AvailableChip />}
      </div>
      <h3 id={headingId}>{tool.label}</h3>
      <p>{tool.description}</p>
      {!planned && isStatTool(tool.id) ? <StudioToolStats toolId={tool.id} /> : null}
      <a className={planned ? "studio-card-link" : "gf-btn gf-btn--outline"} href={tool.href}>
        {planned ? null : <StudioIcon name={tool.icon} />}
        <span>{planned ? `See the ${tool.label} plan` : (tool.actionLabel ?? `Open ${tool.label}`)}</span>
        {planned ? <StudioIcon name="arrow" /> : null}
      </a>
    </Card>
  );
}

/**
 * Studio workspace home at `/admin`: one entry point to every owner tool.
 *
 * Panel layout (#235): the tool cards fill the main column, and "Needs your
 * attention" sits in a side panel that stays in view while scrolling, so
 * waiting work is never pushed below the fold by the card grid. Below 1280px
 * the side panel moves above the cards, keeping waiting work first.
 */
export function StudioHome() {
  return (
    <StudioShell activeId="home">
      <BannerHeader as="div" className="studio-intro" title="GemsForge Studio" titleLevel={1}
        lead="Start with anything waiting on you, then pick a tool. Planned tools are not live yet." />
      <div className="ws-grid ws-grid-aside studio-home-grid">
        <div className="ws-pane">
          <div className="studio-section" aria-labelledby="studio-available-heading">
            <h2 id="studio-available-heading">Your tools</h2>
            <ul className="studio-cards">
              {AVAILABLE_STUDIO_TOOLS.map((tool) => <StudioToolCard key={tool.id} tool={tool} />)}
            </ul>
          </div>
          {/* Shown only while some tool is still planned. */}
          {PLANNED_STUDIO_TOOLS.length ? (
            <div className="studio-section" aria-labelledby="studio-planned-heading">
              <h2 id="studio-planned-heading">Planned</h2>
              <p className="studio-section-note">These destinations hold the plan only. Nothing here changes the public site.</p>
              <ul className="studio-cards">
                {PLANNED_STUDIO_TOOLS.map((tool) => <StudioToolCard key={tool.id} tool={tool} />)}
              </ul>
            </div>
          ) : null}
        </div>
        <div className="studio-home-aside">
          <StudioNextActions />
        </div>
      </div>
    </StudioShell>
  );
}
