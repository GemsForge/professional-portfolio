// Intentional: use browser navigation because client-side route transitions are failing.
/* eslint-disable @next/next/no-html-link-for-pages */
import Image from "next/image";
import { ThemeToggle } from "@/components/theme-toggle";
import { SITE_NAV_LINKS as links } from "@/lib/site-nav";

/**
 * Renders the single site-wide header and primary navigation with native
 * anchors so route changes do not depend on client-side router hydration.
 *
 * The pathname is supplied by the catch-all route so nested project pages can
 * keep Projects active and wiki pages can return to the portfolio.
 *
 * Shared SiteHeader markup (#291, Figma 5:220): `site-header`, `site-handle`
 * (36px ringed avatar + name) and `site-header-links`. The profile home and
 * the static pages (scripts/site-redesign.mjs) render the same classes, and
 * site.css styles them once.
 */
export function SiteHeader({ pathname, handbookReader = false }: {
  /** Route used to determine the active primary navigation item. */
  pathname: string;
  /** Shows a Portfolio return link on public knowledge pages. */
  handbookReader?: boolean;
}) {
  const isActive = (href: string) =>
    href === "/"
      ? pathname === "/" || pathname === "/portfolio/"
      : href === "/portfolio/projects/"
        ? pathname.startsWith("/portfolio/projects/")
        : pathname === href;

  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <header className="site-header">
        <nav className="site-header-inner" aria-label="Portfolio navigation">
          <a className="site-handle" href="/" aria-label="Diamond Brown portfolio home">
            <Image className="avatar avatar-36 avatar-ring" src="/assets/profile-avatar-320.jpg" alt="" width={36} height={36} />
            <span>diamond.brown</span>
          </a>
          <div className="site-header-links">
            {links.map(([href, label]) => (
              <a key={href} href={href} aria-current={isActive(href) ? "page" : undefined}>
                {label}
              </a>
            ))}
            <a href={handbookReader || pathname.startsWith("/knowledge") ? "/" : "/knowledge"}>
              {handbookReader || pathname.startsWith("/knowledge") ? "Portfolio" : "Dev Wiki"}
            </a>
            <ThemeToggle />
          </div>
        </nav>
      </header>
    </>
  );
}
