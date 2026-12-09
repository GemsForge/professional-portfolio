import { workDetailContent, workIndexContent, type WorkDetailContent } from "../../content/pages/work.ts";
import { RichText } from "../case-studies/content-blocks.tsx";
import { Lines, PageDocument } from "./page-document.tsx";
import { WORK_ILLUSTRATIONS } from "./work-illustrations.tsx";

/** Layout for the `/work/` index. All text comes from content/pages/work.ts. */
export function WorkIndexPage() {
  const content = workIndexContent;
  return (
    <PageDocument meta={content.meta}>
      <div className="wrap pagehero">
        <div className="eyebrow">{content.eyebrow}</div>
        <h1><Lines lines={content.heading} /></h1>
        <p className="lead">{content.lead}</p>
      </div>
      <section style={{ paddingTop: 15 }}>
        <div className="wrap">
          <div className="projects">
            {content.cards.map((card) => (
              <article key={card.href} className="project">
                {/* The image repeats the card link, so it is hidden from assistive technology and the tab order. */}
                <a href={card.href} className="project-visual" tabIndex={-1} aria-hidden="true"><img src={card.image} alt="" loading="lazy" /></a>
                <div className="project-meta">{card.meta}</div>
                <h3>{card.title}</h3>
                <p>{card.text}</p>
                <div className="tags">{card.tags}</div>
                <a className="worklink" href={card.href}>{card.linkLabel}</a>
              </article>
            ))}
          </div>
        </div>
      </section>
    </PageDocument>
  );
}

/**
 * Shared layout for the career pages under `/work/<slug>/`: hero, optional
 * impact cards, illustration with its evidence note, case sections, and
 * closing actions.
 */
function WorkDetailPage({ content }: { content: WorkDetailContent }) {
  const Illustration = WORK_ILLUSTRATIONS[content.visual.illustration];
  const background = content.visual.background ? { background: content.visual.background } : undefined;
  return (
    <PageDocument meta={content.meta}>
      <div className="wrap note"><p>{content.note.text}<a href={content.note.link.href}>{content.note.link.label}</a></p></div>
      <div className="wrap">
        <div className="pagehero">
          <div className="breadcrumb"><a href="/">Home</a> / <a href="/work/">Work</a> / {content.breadcrumb}</div>
          {content.employerLogo ? (
            <div className={`pagehero-employer-logo pagehero-employer-logo--${content.employerLogo.tone}`}>
              <img src={content.employerLogo.image.src} alt={content.employerLogo.image.alt} width={content.employerLogo.image.width} height={content.employerLogo.image.height} />
            </div>
          ) : null}
          <div className="eyebrow">{content.eyebrow}</div>
          <h1>{content.heading}</h1>
          <p className="lead">{content.lead}</p>
          <div className="tags">{content.tags}</div>
        </div>
        {/* #131: lead with the résumé-backed wins before the role detail. */}
        {content.impact ? (
          <section className="rd-impact" aria-label={content.impact.label}>
            {content.impact.cards.map((card) => (
              <article key={card.title}>
                <p className="rd-impact-figure">{card.figure}</p>
                <h2>{card.title}</h2>
                <p>{card.text}</p>
              </article>
            ))}
          </section>
        ) : null}
        <div className="project-page">
          <div>
            <div className="project-visual" style={background}>
              <Illustration />
              <span className="visual-label">{content.visual.label}</span>
            </div>
            <aside className="evidence-note"><strong>{content.evidence.title}</strong>{content.evidence.text}</aside>
          </div>
          <div>
            <div className="case">
              {content.sections.flatMap((section) => [
                <h4 key={`${section.title}-h`}>{section.title}</h4>,
                <p key={`${section.title}-p`}><RichText text={section.text} /></p>,
              ])}
              <p className="artifact"><RichText text={content.artifact} /></p>
            </div>
            <div className="actions">
              {content.actions.map((action) => <a key={action.href} className="button secondary" href={action.href}>{action.label}</a>)}
            </div>
          </div>
        </div>
      </div>
    </PageDocument>
  );
}

/** One page component per career route, so the page registry stays a plain route map. */
export const WORK_DETAIL_PAGES = Object.fromEntries(
  Object.entries(workDetailContent).map(([route, content]) => [route, () => <WorkDetailPage content={content} />]),
);
