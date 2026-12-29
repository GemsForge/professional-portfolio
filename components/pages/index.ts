import { aboutContent } from "../../content/pages/about.ts";
import { caseStudyBlueprint } from "../../content/pages/case-study.ts";
import { contactContent } from "../../content/pages/contact.ts";
import { homeContent } from "../../content/pages/home.ts";
import { privacyContent } from "../../content/pages/privacy.ts";
import { projectsContent } from "../../content/pages/projects.ts";
import { textPageBlueprint } from "../../content/pages/text.ts";
import { aiWorkspaceContent, budgetTrackerContent, updatesContent } from "../../content/pages/updates.ts";
import { workDetailBlueprint, workDetailContent, workIndexContent } from "../../content/pages/work.ts";
import { AboutPage } from "./about.tsx";
import { CaseStudyLayoutPage } from "./case-study.tsx";
import { ContactPage, LegacyContactsPage } from "./contact.tsx";
import { HomePage } from "./home.tsx";
import { sitePage, type SitePageEntry } from "./page-document.tsx";
import { PrivacyPage } from "./privacy.tsx";
import { ProjectsPage } from "./projects.tsx";
import { TextPage } from "./text.tsx";
import { ProductUpdatePage, UpdatesPage } from "./updates.tsx";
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
  "/privacy/": sitePage(privacyContent, PrivacyPage),
  "/updates/": sitePage(updatesContent, UpdatesPage),
  "/updates/ai-workspace/": sitePage(aiWorkspaceContent, ProductUpdatePage),
  "/updates/budget-tracker/": sitePage(budgetTrackerContent, ProductUpdatePage),
  "/work/": sitePage(workIndexContent, WorkIndexPage),
  ...Object.fromEntries(Object.entries(workDetailContent).map(([route, content]) => [route, sitePage(content, WorkDetailPage)])),
};

/** A layout the owner can make new pages from in Studio (#258). */
export interface PageLayoutEntry {
  /** Name shown in Studio's "New page" form. */
  name: string;
  /**
   * Route the layout is built at. Its last segment is a stand-in: the Worker
   * swaps the whole route for the new page's own (`/work/<slug>/`), so the
   * part before the stand-in is where pages of this layout live.
   */
  route: string;
  /** The layout's component with its starting text. */
  entry: SitePageEntry;
  /**
   * Set when published pages of this layout get a card on an index page:
   * which page (`/work/` or `/portfolio/projects/`), the field keys the card's
   * text comes from, for an image card the image it shows, and the page image
   * (`images`) that replaces it once the owner has chosen one. Layouts without
   * a card are listed in the sitemap only.
   */
  card?: { index: string; fields: { meta: string; title: string; text: string; tags: string }; image?: string; imageSlot?: string };
  /**
   * Images the owner can replace with one from the media library, by the
   * content paths of the image's address and alt text. `optional` marks an
   * image the layout does not show until one is chosen (its component renders
   * something else instead, such as an illustration).
   */
  images?: { key: string; label: string; src: string; alt: string; optional?: boolean }[];
  /**
   * A content array of whole sections the owner can show, hide, and reorder:
   * `path` is the array, `name` the item field that names a section in the
   * editor, and `shown` how many (from the start) a new page shows. The rest
   * are spares. Each item needs a unique `id`.
   */
  sections?: { key: string; label: string; path: string; name: string; shown: number };
  /**
   * A choice made once in the "New page" form. `focus` is the Projects page
   * filter a case study belongs to; the build supplies its options from the
   * project catalog.
   */
  choice?: "focus";
}

/**
 * Layouts for pages created in Studio, keyed by layout id. The build renders
 * each one into an editable template (never a served page), so a new page is
 * the same markup and styles as a code-defined page of that layout. Layout ids
 * are stored with each created page: rename one only with a migration.
 */
export const PAGE_LAYOUTS: Record<string, PageLayoutEntry> = {
  career: {
    name: "Career page",
    route: "/work/layout-page-slug/",
    entry: sitePage(workDetailBlueprint, WorkDetailPage),
    card: { index: "/work/", fields: { meta: "eyebrow", title: "heading", text: "lead", tags: "tags" }, imageSlot: "visual.image" },
    images: [{ key: "visual.image", label: "Picture in place of the illustration", src: "visual.image.src", alt: "visual.image.alt", optional: true }],
  },
  "case-study": {
    name: "Case study",
    route: "/portfolio/projects/layout-page-slug/",
    entry: sitePage(caseStudyBlueprint, CaseStudyLayoutPage),
    card: {
      index: "/portfolio/projects/",
      fields: { meta: "project.preTitle", title: "project.name", text: "project.description", tags: "project.primaryTools" },
      image: caseStudyBlueprint.project.image,
      imageSlot: "project.image",
    },
    images: [{ key: "project.image", label: "Project image", src: "project.image", alt: "project.imageAlt" }],
    sections: { key: "sectionOrder", label: "Sections on this page", path: "sections", name: "nav", shown: 4 },
    choice: "focus",
  },
  // A text page lives at the top level, so its address is also checked against reserved names.
  text: { name: "Text page", route: "/layout-page-slug/", entry: sitePage(textPageBlueprint, TextPage) },
};
