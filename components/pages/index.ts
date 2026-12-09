import type { ComponentType } from "react";
import type { SitePageProps } from "./page-document.tsx";
import { AboutPage } from "./about.tsx";
import { ContactPage, LegacyContactsPage } from "./contact.tsx";
import { HomePage } from "./home.tsx";
import { ProjectsPage } from "./projects.tsx";
import { WORK_DETAIL_PAGES, WorkIndexPage } from "./work.tsx";

/**
 * Site page components keyed by route (#255). `scripts/prepare-pages.mjs`
 * renders each one to static HTML and serves `/` at `/portfolio/` too.
 * Case studies under `/portfolio/projects/<slug>/` are registered separately
 * in components/case-studies/index.ts.
 */
export const SITE_PAGES: Record<string, ComponentType<SitePageProps>> = {
  "/": HomePage,
  "/about/": AboutPage,
  "/contact/": ContactPage,
  "/contacts/": LegacyContactsPage,
  "/portfolio/projects/": ProjectsPage,
  "/work/": WorkIndexPage,
  ...WORK_DETAIL_PAGES,
};
