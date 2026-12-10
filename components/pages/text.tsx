import type { TextPageContent } from "../../content/pages/text.ts";
import { RichText } from "../case-studies/content-blocks.tsx";
import { PageDocument, type SitePageProps } from "./page-document.tsx";

/**
 * Layout for simple text pages created in Studio (#258), served at `/<slug>/`.
 * It reuses the About page's sections and classes without the portrait and
 * logo, so it needs no styles of its own: an opening, a dark block of
 * paragraphs with optional points, and a closing with one link.
 */
export function TextPage({ content }: SitePageProps<TextPageContent>) {
  const { hero, body, closing } = content;
  return (
    <PageDocument meta={content.meta}>
      <div className="wrap pagehero">
        <div className="eyebrow">{hero.eyebrow}</div>
        <h1>{hero.heading}</h1>
        <p className="lead">{hero.lead}</p>
      </div>
      <section className="dark">
        <div className="wrap about-grid">
          <div>
            <div className="eyebrow">{body.eyebrow}</div>
            <h2>{body.heading}</h2>
          </div>
          <div className="about-copy">
            {body.paragraphs.map((text, index) => <p key={index}>{text}</p>)}
            {/* With every point removed in Studio, the grid is not rendered. */}
            {body.points.length ? (
              <div className="capabilities">
                {body.points.map((item, index) => (
                  <div key={index}>
                    <h3>{item.title}</h3>
                    <p><RichText text={item.text} /></p>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      </section>
      <section>
        <div className="wrap">
          <h2>{closing.heading}</h2>
          <p className="lead">{closing.lead}</p>
          <a className="button" href={closing.action.href}>{closing.action.label}</a>
        </div>
      </section>
    </PageDocument>
  );
}
