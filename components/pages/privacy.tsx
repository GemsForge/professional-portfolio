import type { PrivacyContent } from "../../content/pages/privacy.ts";
import { RichText } from "../case-studies/content-blocks.tsx";
import { PageDocument, type SitePageProps } from "./page-document.tsx";
import { BackLink, Picture, SafetyPoints } from "./updates.tsx";

/**
 * Layout for `/privacy/`, the GemsForge Updates privacy policy (#554). It
 * shares the look of `/updates/`, which links here. All text comes from
 * content/pages/privacy.ts.
 */
export function PrivacyPage({ content }: SitePageProps<PrivacyContent>) {
  const { hero, summary, uses, sections, help } = content;
  return (
    <PageDocument meta={content.meta}>
      <div className="wrap pagehero updates-hero">
        <BackLink link={hero.all} />
        <Picture image={hero.logo} />
        <div>
          <h1>{hero.heading}</h1>
          <p>{hero.lead}</p>
        </div>
      </div>
      <div className="updates-product privacy">
        <div className="wrap">
          <h2>{summary.heading}</h2>
          <p>{summary.text}</p>
          <SafetyPoints points={summary.points} />
          <h2>{uses.heading}</h2>
          <ul className="privacy-uses">
            {uses.items.map((item, index) => (
              <li key={index}>
                <h3>{item.title}</h3>
                <p><RichText text={item.text} /></p>
              </li>
            ))}
          </ul>
          <div className="privacy-answers">
            {sections.map((section, index) => (
              <div key={index}>
                <h2>{section.title}</h2>
                <p><RichText text={section.text} /></p>
                {section.link ? <p><a href={section.link.href} target="_blank" rel="noopener">{section.link.label}</a></p> : null}
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="wrap updates-help">
        <p>{help.text} <a href={help.action.href}>{help.action.label}</a></p>
      </div>
    </PageDocument>
  );
}
