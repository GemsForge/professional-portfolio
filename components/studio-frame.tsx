"use client";

// Native anchors on purpose: owner routes use full browser navigation, like SiteHeader and SiteFooter.
import type { ReactNode } from "react";
import { AppShell, Breadcrumb, type AppShellLinkProps } from "@gemsforge/ui";
import { StudioIcon } from "@/components/studio-icon";
import { ThemeToggle } from "@/components/theme-toggle";
import { useDashboardFullScreen } from "@/hooks/use-dashboard-full-screen";
import { PLANNED_CHIP_HTML, STUDIO_FRAME_CLASS, STUDIO_NAV_LABEL, STUDIO_SITE_LINKS, STUDIO_SKIP_LABEL, studioCrumbs, studioNavGroups } from "@/lib/studio-nav";
import { STUDIO_HOME_PATH } from "@/lib/studio-routes";
import { PLANNED_STUDIO_TOOLS } from "@/lib/studio-tools";

/** Tool id of the only page that offers full screen (#385). */
const DASHBOARD_ID = "dashboard";
const PLANNED_HREFS = new Set(PLANNED_STUDIO_TOOLS.map((tool) => tool.href));

/** A menu link; planned tools get the visible "Planned" chip after their label. */
function navLink({ children, ...props }: AppShellLinkProps) {
  return <a {...props}>{children}{PLANNED_HREFS.has(props.href) ? <span className="studio-chip-wrap" dangerouslySetInnerHTML={{ __html: PLANNED_CHIP_HTML }} /> : null}</a>;
}

/**
 * The owner studio's frame: the `@gemsforge/ui` `AppShell` in its sections variant (#539).
 * It gives every page the skip link, a sticky top bar (brand, breadcrumb, page actions,
 * portfolio links, theme toggle), the grouped side menu (a Menu drawer below 900px) and
 * `main`. A page puts its own actions in the top bar with the library's `AppShellActions`.
 *
 * A client component because the drawer, the actions slot and full screen need state;
 * `children` may still be server-rendered. The static Manage Project Assets page gets the
 * same markup from `renderStudioFrame` in `lib/studio-nav.ts`: keep the two in step.
 */
export function StudioFrame({ activeId, children }: {
  /** Tool id of the current page, or "home" for the studio home. */
  activeId: string;
  children: ReactNode;
}) {
  const dashboard = activeId === DASHBOARD_ID;
  const [fullScreen, setFullScreen] = useDashboardFullScreen(dashboard);
  return (
    <AppShell
      className={STUDIO_FRAME_CLASS}
      variant="sections"
      skipLabel={STUDIO_SKIP_LABEL}
      navLabel={STUDIO_NAV_LABEL}
      nav={studioNavGroups(activeId).map((group) => ({
        label: group.label,
        items: group.items.map(({ href, label, icon, iconClass, current }) => ({ href, label, current, icon: <StudioIcon name={icon} className={iconClass} /> })),
      }))}
      renderLink={navLink}
      brand={<>
        <a className="studio-brand" href={STUDIO_HOME_PATH}>
          {/* eslint-disable-next-line @next/next/no-img-element -- small static crest, same file the static frame uses */}
          <img src="/assets/gemsforge-crest.webp" alt="" width="28" height="28" />
          <span>GemsForge Studio</span>
        </a>
        <Breadcrumb items={studioCrumbs(activeId)} />
      </>}
      actions={<>
        <nav className="studio-site-links" aria-label="Portfolio navigation">
          <ul>{STUDIO_SITE_LINKS.map(([href, label]) => <li key={href}><a href={href}>{label}</a></li>)}</ul>
        </nav>
        <ThemeToggle />
      </>}
      fullScreenToggle={dashboard}
      fullScreen={fullScreen}
      onFullScreenChange={setFullScreen}
    >
      {children}
    </AppShell>
  );
}
