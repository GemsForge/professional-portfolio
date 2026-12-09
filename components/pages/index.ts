import { aboutContent } from "../../content/pages/about.ts";
import { contactContent } from "../../content/pages/contact.ts";
import { homeContent } from "../../content/pages/home.ts";
import { projectsContent } from "../../content/pages/projects.ts";
import { workDetailContent, workIndexContent } from "../../content/pages/work.ts";
import { AboutPage } from "./about.tsx";
import { ContactPage, LegacyContactsPage } from "./contact.tsx";
import { HomePage } from "./home.tsx";
import { sitePage, type SitePageEntry } from "./page-document.tsx";
import { ProjectsPage } from "./projects.tsx";
import { WorkDetailPage, WorkIndexPage } from "./work.tsx";

/**
 * Site pages keyed by route (#255), each with the content object it renders.
 * `scripts/prepare-pages.mjs` renders every entry to static HTML and serves
 * `/` at `/portfolio/` too. Case studies under `/portfolio/projects/<slug>/`
 * are registered separately in components/case-studies/index.ts.
 */
export const SITE_PAGES: Record<string, SitePageEntry> = {
  "/": sitePage(homeContent, HomePage),
  "/about/": sitePage(aboutContent, AboutPage),
  "/contact/": sitePage(contactContent, ContactPage),
  "/contacts/": sitePage(contactContent, LegacyContactsPage),
  "/portfolio/projects/": sitePage(projectsContent, ProjectsPage),
  "/work/": sitePage(workIndexContent, WorkIndexPage),
  ...Object.fromEntries(Object.entries(workDetailContent).map(([route, content]) => [route, sitePage(content, WorkDetailPage)])),
};
