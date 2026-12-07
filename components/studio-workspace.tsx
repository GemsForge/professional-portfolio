// Native anchors on purpose: owner routes use full browser navigation, like SiteHeader and SiteFooter.
import type { ReactNode } from "react";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import {
  AVAILABLE_STUDIO_TOOLS,
  PLANNED_STUDIO_TOOLS,
  STUDIO_ISSUE_BASE,
  type StudioTool,
} from "@/lib/studio-tools";
import { STUDIO_HOME_PATH } from "@/lib/studio-routes";
import { renderStudioNavInner } from "@/lib/studio-nav";
import { StudioToolStats } from "@/components/studio-tool-stats";
import { StudioNextActions } from "@/components/studio-next-actions";
import { StudioIcon } from "@/components/studio-icon";
import "@/components/studio-nav.css";


/** Small status label that tells the owner a destination is not live yet. */
function PlannedChip() {
  return <span className="studio-chip studio-chip-planned"><StudioIcon name="planned" className="studio-chip-icon" />Planned</span>;
}

/** Status label for a tool that works today. */
function AvailableChip() {
  return <span className="studio-chip studio-chip-live"><StudioIcon name="available" className="studio-chip-icon" />Available</span>;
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
 * Page frame for owner studio routes: the site header, the studio navigation
 * beside the page content, and the site footer. Pages supply their own `<h1>`.
 */
export function StudioShell({ activeId, children }: {
  /** Tool id of the current page, or "home". */
  activeId: string;
  children: ReactNode;
}) {
  return (
    <>
      <SiteHeader pathname={STUDIO_HOME_PATH} />
      <div className="wrap studio-page">
        <div className="studio-layout">
          <StudioNav activeId={activeId} />
          <main id="main" className="studio-main">{children}</main>
        </div>
      </div>
      <SiteFooter />
      <script src="/assets/studio-nav.js" defer />
    </>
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
    <li className={planned ? "studio-card is-planned" : "studio-card"}>
      <div className="studio-card-head">
        <span className="studio-card-icon"><StudioIcon name={tool.icon} /></span>
        {planned ? <PlannedChip /> : <AvailableChip />}
      </div>
      <h3 id={headingId}>{tool.label}</h3>
      <p>{tool.description}</p>
      {!planned && isStatTool(tool.id) ? <StudioToolStats toolId={tool.id} /> : null}
      <a className={planned ? "studio-card-link" : "studio-button studio-button-secondary"} href={tool.href}>
        {planned ? null : <StudioIcon name={tool.icon} />}
        <span>{planned ? `See the ${tool.label} plan` : (tool.actionLabel ?? `Open ${tool.label}`)}</span>
        {planned ? <StudioIcon name="arrow" /> : null}
      </a>
    </li>
  );
}

/** Studio workspace home at `/admin`: one entry point to every owner tool. */
export function StudioHome() {
  return (
    <StudioShell activeId="home">
      <div className="studio-intro">
        <p className="eyebrow">Owner workspace</p>
        <h1>Studio workspace</h1>
        <p className="lead">
          Start with anything waiting on you, then pick a tool. Planned tools are not live yet.
        </p>
      </div>
      <StudioNextActions />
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
    </StudioShell>
  );
}

/**
 * Placeholder page for a planned studio tool. It states plainly that the tool
 * is not available, lists the planned first slice, links the tracking story,
 * and offers a way back to the studio home. It has no forms and calls no API.
 */
export function PlannedStudioToolPage({ tool }: { tool: StudioTool }) {
  return (
    <StudioShell activeId={tool.id}>
      <div className="studio-intro">
        <p className="eyebrow">Owner workspace</p>
        <h1>{tool.label}</h1>
        <p className="lead">{tool.description}</p>
      </div>
      <div className="studio-notice" role="note">
        <p><strong>Not available yet.</strong> This page is a placeholder. It does not edit or publish anything.</p>
      </div>
      {tool.plannedScope?.length ? (
        <div className="studio-section" aria-labelledby="studio-scope-heading">
          <h2 id="studio-scope-heading">Planned first slice</h2>
          <ul className="studio-scope">
            {tool.plannedScope.map((item) => <li key={item}>{item}</li>)}
          </ul>
        </div>
      ) : null}
      <nav className="studio-actions" aria-label="Planned tool links">
        <a className="studio-card-link" href={STUDIO_HOME_PATH}>Back to studio home</a>
        {tool.issue ? (
          <a className="studio-card-link" href={`${STUDIO_ISSUE_BASE}${tool.issue}`}>
            Read story #{tool.issue} on GitHub
          </a>
        ) : null}
      </nav>
    </StudioShell>
  );
}
