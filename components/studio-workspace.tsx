// Native anchors on purpose: owner routes use full browser navigation, like SiteHeader and SiteFooter.
import Image from "next/image";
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


/** Small status label that tells the owner a destination is not live yet. */
function PlannedChip() {
  return <span className="studio-chip studio-chip-planned">Planned</span>;
}

/** One navigation link; `aria-current` marks the page the owner is on. */
function StudioNavLink({ href, active, children }: { href: string; active: boolean; children: ReactNode }) {
  return (
    <li>
      <a className="studio-nav-link" href={href} aria-current={active ? "page" : undefined}>
        {children}
      </a>
    </li>
  );
}

/**
 * Owner workspace navigation shared by the studio home and planned-tool pages.
 *
 * Available tools and planned tools are separate labelled lists, and every
 * planned link carries a visible "Planned" chip so an unfinished tool is never
 * presented as live. All entries are native anchors in DOM order, so the
 * navigation is fully keyboard reachable without scripts.
 */
export function StudioNav({ activeId }: {
  /** Tool id of the current page, or "home" for the studio home. */
  activeId: string;
}) {
  return (
    <nav className="studio-nav" aria-label="Studio workspace">
      <a className="studio-brand" href={STUDIO_HOME_PATH}>
        <Image src="/assets/brandmark.png" alt="" width={32} height={32} />
        <span>GemsForge studio</span>
      </a>
      <ul className="studio-nav-list">
        <StudioNavLink href={STUDIO_HOME_PATH} active={activeId === "home"}>Studio home</StudioNavLink>
      </ul>
      <p className="studio-nav-heading" id="studio-nav-available">Available tools</p>
      <ul className="studio-nav-list" aria-labelledby="studio-nav-available">
        {AVAILABLE_STUDIO_TOOLS.map((tool) => (
          <StudioNavLink key={tool.id} href={tool.href} active={activeId === tool.id}>{tool.label}</StudioNavLink>
        ))}
      </ul>
      <p className="studio-nav-heading" id="studio-nav-planned">Planned</p>
      <ul className="studio-nav-list" aria-labelledby="studio-nav-planned">
        {PLANNED_STUDIO_TOOLS.map((tool) => (
          <StudioNavLink key={tool.id} href={tool.href} active={activeId === tool.id}>
            <span>{tool.label}</span> <PlannedChip />
          </StudioNavLink>
        ))}
      </ul>
      <ul className="studio-nav-list studio-nav-footer">
        <StudioNavLink href="/" active={false}>View portfolio</StudioNavLink>
        <StudioNavLink href="/signout-with-chatgpt?return_to=%2F" active={false}>Sign out</StudioNavLink>
      </ul>
    </nav>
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
    </>
  );
}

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
        <h3 id={headingId}>{tool.label}</h3>
        {planned ? <PlannedChip /> : <span className="studio-chip studio-chip-live">Available</span>}
      </div>
      <p>{tool.description}</p>
      <a className="studio-card-link" href={tool.href}>
        {planned ? `See the ${tool.label} plan` : `Open ${tool.label}`}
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
          Website, brand, template, media, and knowledge tools in one place. Tools marked
          Planned are not live yet; their pages explain what is coming.
        </p>
      </div>
      <div className="studio-section" aria-labelledby="studio-available-heading">
        <h2 id="studio-available-heading">Available now</h2>
        <ul className="studio-cards">
          {AVAILABLE_STUDIO_TOOLS.map((tool) => <StudioToolCard key={tool.id} tool={tool} />)}
        </ul>
      </div>
      <div className="studio-section" aria-labelledby="studio-planned-heading">
        <h2 id="studio-planned-heading">Planned</h2>
        <p className="studio-section-note">These destinations hold the plan only. Nothing here changes the public site.</p>
        <ul className="studio-cards">
          {PLANNED_STUDIO_TOOLS.map((tool) => <StudioToolCard key={tool.id} tool={tool} />)}
        </ul>
      </div>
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
        <p className="eyebrow">Planned tool</p>
        <h1>{tool.label}</h1>
        <p className="lead">{tool.description}</p>
      </div>
      <div className="studio-notice" role="note">
        <PlannedChip />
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
