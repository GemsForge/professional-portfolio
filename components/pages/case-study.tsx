import type { CaseStudyLayoutContent } from "../../content/pages/case-study.ts";
import { CaseStudyDocument, CaseStudyHero } from "../case-studies/case-study-shell.tsx";
import { CaseStudyArticle } from "../case-studies/content-blocks.tsx";
import type { SitePageProps } from "./page-document.tsx";

/**
 * Layout for case studies created in Studio (#258), served under
 * `/portfolio/projects/<slug>/`. It is the standard case study page (document,
 * hero, "On this page" navigation, article) built from the same components as
 * the code-defined ones, with the hero read from `content.project` instead of
 * the project catalog. It has no owner-managed gallery slot and links back to
 * the Projects page only, because a created page has no catalog neighbours.
 */
export function CaseStudyLayoutPage({ content }: SitePageProps<CaseStudyLayoutContent>) {
  const { project } = content;
  return (
    <CaseStudyDocument project={project} description={content.description}>
      <div className="wrap">
        <CaseStudyHero project={project} breadcrumb="short" ownership={project.ownership} />
        <CaseStudyArticle sections={content.sections}>
          <nav className="next-project" aria-label="Project navigation">
            <a href="/portfolio/projects/">All projects</a>
          </nav>
        </CaseStudyArticle>
      </div>
    </CaseStudyDocument>
  );
}
