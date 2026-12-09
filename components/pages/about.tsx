import type { AboutContent } from "../../content/pages/about.ts";
import { RichText } from "../case-studies/content-blocks.tsx";
import { Lines, PageDocument } from "./page-document.tsx";

/** Layout for `/about/`. All text and images come from content/pages/about.ts. */
export function AboutPage({ content }: { content: AboutContent }) {
  const { hero, person, background } = content;
  return (
    <PageDocument meta={content.meta}>
      <div className="wrap pagehero about-hero">
        <div className="about-intro">
          <div className="eyebrow">{hero.eyebrow}</div>
          <h1><Lines lines={hero.heading} /></h1>
        </div>
        <figure className="about-portrait">
          {/* The portrait is the page's largest image, so it loads first. */}
          <img src={hero.portrait.src} alt={hero.portrait.alt} width={hero.portrait.width} height={hero.portrait.height} fetchPriority="high" decoding="async" />
        </figure>
      </div>
      <section id="about" className="dark">
        <div className="wrap about-grid">
          <div>
            <div className="eyebrow">{person.eyebrow}</div>
            <h2><Lines lines={person.heading} /></h2>
          </div>
          <div className="about-copy">
            {person.paragraphs.map((text, index) => <p key={index}>{text}</p>)}
            {/* With every capability removed in Studio (#258), the grid is not rendered. */}
            {person.capabilities.length ? (
              <div className="capabilities">
                {person.capabilities.map((item) => (
                  <div key={item.title}>
                    <h3>{item.title}</h3>
                    <p><RichText text={item.text} /></p>
                  </div>
                ))}
              </div>
            ) : null}
            <div className="gems">
              <img src={person.gemsforge.logo.src} alt={person.gemsforge.logo.alt} width={person.gemsforge.logo.width} height={person.gemsforge.logo.height} loading={person.gemsforge.logo.loading} />
              <div>
                <strong>{person.gemsforge.name}</strong>
                <p><Lines lines={person.gemsforge.tagline} /></p>
              </div>
            </div>
          </div>
        </div>
      </section>
      <section>
        <div className="wrap">
          <h2>{background.heading}</h2>
          <p className="lead">{background.lead}</p>
          {background.facts.map((fact) => <p key={fact}>{fact}</p>)}
          <a className="button" href={background.resume.href}>{background.resume.label}</a>
        </div>
      </section>
    </PageDocument>
  );
}
