// Intentional: use browser navigation because client-side route transitions are failing.
/* eslint-disable @next/next/no-html-link-for-pages */
import Image from "next/image";
import { SiteThemePicker } from "@/components/site-theme-picker";

/**
 * Renders the single site-wide footer navigation with native anchors so
 * navigation remains reliable without client-side router hydration.
 *
 * Keeps the Admin link and contextual Portfolio/Wiki toggle while matching the
 * creator-footer treatment used on the homepage. Interactive React pages also
 * get the visitor theme picker (#287) under the links; static pages get the
 * same control from `static-source/assets/theme.js`.
 *
 * Shared SiteFooter (#291, Figma 5:276): this is the full variant; static
 * pages get the compact variant (`site-footer-compact`) from
 * scripts/site-redesign.mjs. Both use the same classes in site.css.
 */
export function SiteFooter({ wikiMode = false }: { /** Marks Wiki views that link back to the Portfolio. */ wikiMode?: boolean }) {
  return (
    <footer className="site-footer">
      <div className="site-footer-inner">
        <div className="site-footer-brand">
          <Image className="avatar avatar-44 logo-on-light" src="/assets/brandmark.png" alt="" width={44} height={44} />
          <Image className="avatar avatar-44 logo-on-dark" src="/assets/gemsforge-logo-on-dark.png" alt="" width={44} height={44} />
          <span>© 2026 Diamond Brown · GemsForge</span>
        </div>
        <nav aria-label="Footer navigation">
          <a href="/portfolio/projects/">All project stories</a>
          <a href="/about/">About</a>
          <a href="/assets/diamond-brown-resume.pdf">Résumé</a>
          <a href="/admin/">Admin</a>
          <a href={wikiMode ? "/" : "/knowledge/"}>{wikiMode ? "Portfolio" : "Dev Wiki"}</a>
        </nav>
        <SiteThemePicker />
      </div>
    </footer>
  );
}
