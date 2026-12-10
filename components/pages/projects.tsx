import type { ProjectsContent } from "../../content/pages/projects.ts";
import { HtmlComment, PageDocument, type SitePageProps } from "./page-document.tsx";

/**
 * Layout for `/portfolio/projects/`. Text comes from content/pages/projects.ts.
 *
 * Project cards render as `<article class="project">` placeholders that
 * `renderProjectCards` (scripts/project-catalog.mts) fills from the catalog,
 * so a card always matches its case study. The `products` marker is where the
 * build places the Shipped & Selling section (#153), above the filters.
 * The filters start hidden; /assets/projects-redesign.js reveals them.
 */
export function ProjectsPage({ content, projects }: SitePageProps<ProjectsContent>) {
  const { intro, featured } = content;
  for (const slug of content.cardOrder) {
    if (!projects[slug]) throw new Error(`content/pages/projects.ts lists unknown project "${slug}".`);
  }
  return (
    <PageDocument meta={content.meta} bodyClassName="rd">
      <div className="wrap">
        <section className="rd-intro" aria-labelledby="projects-heading">
          <div>
            <div className="rd-eyebrow">{intro.eyebrow}</div>
            <h1 id="projects-heading">{intro.heading.before}<em>{intro.heading.emphasis}</em>{intro.heading.after}</h1>
            <p>{intro.text}</p>
          </div>
          {/* Editable lists (#258) can be emptied in Studio; an empty one renders nothing rather than an empty box. */}
          {intro.counts.length ? (
            <dl className="rd-counts" aria-label={intro.countsLabel}>
              {intro.counts.map((count) => <div key={count.label}><dt>{count.label}</dt><dd>{count.count}</dd></div>)}
            </dl>
          ) : null}
        </section>
        <section className="rd-featured" aria-labelledby="featured-heading">
          <div className="rd-featured-copy">
            <div className="rd-eyebrow">{featured.eyebrow}</div>
            <h2 id="featured-heading">{featured.heading}</h2>
            <p>{featured.text}</p>
            {featured.chips.length ? (
              <ul className="rd-chips" aria-label={featured.chipsLabel}>
                {featured.chips.map((chip) => <li key={chip} className="rd-chip">{chip}</li>)}
              </ul>
            ) : null}
            <div className="rd-cta">
              <a className="rd-btn rd-btn-gold" href={featured.primary.href}>{featured.primary.label}</a>
              <a className="rd-btn rd-btn-ghost" href={featured.secondary.href}>{featured.secondary.label}</a>
            </div>
          </div>
          <div className="rd-phones" aria-hidden="true">
            {featured.phones.map((phone) => <figure key={phone.src} className="rd-phone"><img src={phone.src} alt={phone.alt} loading={phone.loading} /></figure>)}
          </div>
        </section>
        <HtmlComment text="products" />
        <div className="rd-rings" role="group" aria-label={content.filtersLabel} data-project-filters="" hidden>
          {content.filters.map((filter) => (
            <button key={filter.value} className="rd-ring" type="button" aria-pressed={filter.value === "all"} data-filter-value={filter.value}>
              <span className="rd-ring-mark" aria-hidden="true">{filter.mark}</span>
              {filter.label}
              <span className="rd-ring-count" data-filter-count="" />
            </button>
          ))}
        </div>
        <p className="rd-filter-status" data-filter-status="" aria-live="polite" />
        <section className="rd-grid-section" aria-label={content.gridLabel}>
          <div className="projects rd-grid">
            {content.cardOrder.map((slug) => (
              <article key={slug} className="project"><a href={`/portfolio/projects/${slug}/`} /></article>
            ))}
          </div>
        </section>
      </div>
    </PageDocument>
  );
}
