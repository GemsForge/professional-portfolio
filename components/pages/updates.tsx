import type { ReactElement } from "react";
import type { ImageContent } from "../../content/pages/types.ts";
import type { ProductUpdate, SafetyIcon, SafetyPoint, UpdatesContent } from "../../content/pages/updates.ts";
import { RichText } from "../case-studies/content-blocks.tsx";
import { PageDocument, type SitePageProps } from "./page-document.tsx";

/** Line drawings for the safety points. They repeat the point's title, so they are hidden from screen readers. */
const SAFETY_ICONS: Record<SafetyIcon, ReactElement> = {
  code: <><path d="m8 7-5 5 5 5" /><path d="m16 7 5 5-5 5" /></>,
  back: <><path d="M4 12a8 8 0 1 0 2.5-5.8L4 8.5" /><path d="M4 4v4.5h4.5" /></>,
  shield: <><path d="M12 3 5 6v5c0 4.5 3 8 7 10 4-2 7-5.5 7-10V6z" /><path d="m9 12 2 2 4-4" /></>,
  lock: <><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></>,
  copy: <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M4 16V6a2 2 0 0 1 2-2h10" /><path d="m11 17 6-6" /></>,
};

/** One picture from the content file. */
export function Picture({ image }: { image: ImageContent }) {
  return <img src={image.src} alt={image.alt} width={image.width} height={image.height} loading={image.loading} decoding="async" />;
}

/** Short promises with icons, side by side. `heading` keeps the page's heading levels in order. */
export function SafetyPoints({ points, heading: Heading = "h4" }: { points: SafetyPoint[]; heading?: "h3" | "h4" }) {
  return (
    <ul className="updates-safety">
      {points.map((point, index) => (
        <li key={index}>
          <svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{SAFETY_ICONS[point.icon]}</svg>
          <div>
            <Heading>{point.title}</Heading>
            <p><RichText text={point.text} /></p>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** One product's section: its newest version, the update button, the steps, and what changed. */
function ProductSection({ product }: { product: ProductUpdate }) {
  const { release, installer, steps, changes, safety } = product;
  return (
    <section className="updates-product" id={product.id} aria-labelledby={`${product.id}-name`}>
      <div className="wrap">
        <div className="updates-top">
          <div>
            <h2 id={`${product.id}-name`}>{product.name}</h2>
            <p>{product.lead}</p>
            <div className="updates-version">
              <strong>{release.version}</strong>
              <span>{release.label}<br />{release.date}</span>
            </div>
            <div className="updates-action">
              {installer.href ? (
                <>
                  <a className="button" href={installer.href} target="_blank" rel="noopener">{installer.label}</a>
                  <span>{installer.note}</span>
                </>
              ) : (
                <>
                  <a className="button" href={installer.contact.href}>{installer.contact.label}</a>
                  <span>{installer.closed}</span>
                </>
              )}
            </div>
          </div>
          <div className="updates-shot"><Picture image={product.image} /></div>
        </div>
        <h3>{steps.heading}</h3>
        <ol className="updates-steps">
          {steps.items.map((step, index) => (
            <li key={index}>
              <div className="updates-step-picture"><Picture image={step.image} /></div>
              <h4><b aria-hidden="true">{index + 1}</b>{step.title}</h4>
              <p><RichText text={step.text} /></p>
            </li>
          ))}
        </ol>
        <h3>{changes.heading}</h3>
        <div className="updates-changes">
          <div className="updates-shot"><Picture image={changes.image} /></div>
          <div>
            <ul>
              {changes.items.map((item, index) => (
                <li key={index}>
                  <h4>{item.title}</h4>
                  <p><RichText text={item.text} /></p>
                </li>
              ))}
            </ul>
            <p>{changes.older}</p>
          </div>
        </div>
        <h3>{safety.heading}</h3>
        <SafetyPoints points={safety.points} />
      </div>
    </section>
  );
}

/**
 * Layout for `/updates/`, where clients see the newest version of a GemsForge
 * product and how to get it (#549). Each product has its own section and
 * address. All text comes from content/pages/updates.ts.
 */
export function UpdatesPage({ content }: SitePageProps<UpdatesContent>) {
  const { hero, products, help, privacy } = content;
  return (
    <PageDocument meta={content.meta}>
      <div className="wrap pagehero updates-hero">
        <Picture image={hero.logo} />
        <div>
          <h1>{hero.heading}</h1>
          <p>{hero.lead}</p>
        </div>
        {/* With one product there is nothing to choose between. */}
        {products.length > 1 ? (
          <nav className="updates-jump" aria-label="Products">
            {products.map((product) => <a key={product.id} className="rd-chip" href={`#${product.id}`}>{product.name}</a>)}
          </nav>
        ) : null}
      </div>
      {products.map((product) => <ProductSection key={product.id} product={product} />)}
      <div className="wrap updates-help">
        <p>{help.text} <a href={help.action.href}>{help.action.label}</a></p>
        <p><a href={privacy.href}>{privacy.label}</a></p>
      </div>
    </PageDocument>
  );
}
