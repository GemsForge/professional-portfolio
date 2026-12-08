/**
 * Primary portfolio links, shared by the public site header
 * (components/site-header.tsx) and the studio top bar (#235:
 * components/studio-workspace.tsx and `renderStudioTopbar` in
 * lib/studio-nav.ts), so the owner keeps the same way back to the portfolio
 * on studio pages. Each entry is `[href, label]`. The Dev Wiki link is not
 * listed here because the public header swaps it for "Portfolio" on wiki pages.
 */
export const SITE_NAV_LINKS = [
  ["/", "Home"],
  ["/portfolio/projects/", "Projects"],
  ["/about/", "About"],
  ["/assets/diamond-brown-resume.pdf", "Résumé"],
  ["/contact/", "Contact"],
] as const;

/** The owner Dev Wiki library; the studio top bar links to it after the portfolio links. */
export const DEV_WIKI_LINK = ["/knowledge", "Dev Wiki"] as const;
