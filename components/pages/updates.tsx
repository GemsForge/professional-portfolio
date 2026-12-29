import type { ReactElement } from "react";
import type { ImageContent, LinkContent } from "../../content/pages/types.ts";
import type { LatestUpdate, ProductUpdateContent, SafetyPoint, UpdateIcon, UpdatesContent, UpdatesHelp } from "../../content/pages/updates.ts";
import { RichText } from "../case-studies/content-blocks.tsx";
import { PageDocument, type SitePageProps } from "./page-document.tsx";

/** Line drawings. Each repeats the title beside it, so they are hidden from screen readers. */
const ICONS: Record<UpdateIcon, ReactElement> = {
  code: <><path d="m8 7-5 5 5 5" /><path d="m16 7 5 5-5 5" /></>,
  back: <><path d="M4 12a8 8 0 1 0 2.5-5.8L4 8.5" /><path d="M4 4v4.5h4.5" /></>,
  shield: <><path d="M12 3 5 6v5c0 4.5 3 8 7 10 4-2 7-5.5 7-10V6z" /><path d="m9 12 2 2 4-4" /></>,
  lock: <><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></>,
  copy: <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M4 16V6a2 2 0 0 1 2-2h10" /><path d="m11 17 6-6" /></>,
  receipt: <><path d="M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2z" /><path d="M9 8h6M9 12h6" /></>,
  palette: <><path d="M12 3a9 9 0 1 0 0 18c1.5 0 2-1 1.6-2.2-.5-1.5.4-2.8 2-2.8H18a3 3 0 0 0 3-3c0-5.5-4-10-9-10z" /><path d="M7.5 12h.01M9.5 7.5h.01M14.5 7.5h.01" /></>,
  phone: <><rect x="7" y="2" width="10" height="20" rx="2" /><path d="M11 18h2" /></>,
  book: <><path d="M4 5c3-1 6-1 8 1 2-2 5-2 8-1v14c-3-1-6-1-8 1-2-2-5-2-8-1z" /><path d="M12 6v14" /></>,
};

function Icon({ name }: { name: UpdateIcon }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{ICONS[name]}</svg>;
}

/** One picture from the content file. */
export function Picture({ image }: { image: ImageContent }) {
  return <img src={image.src} alt={image.alt} width={image.width} height={image.height} loading={image.loading} decoding="async" />;
}

/** The way back to `/updates/`, first in the header of every page under it. */
export function BackLink({ link }: { link: LinkContent }) {
  return (
    <p className="updates-back">
      <a href={link.href}>
        <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M19 12H5" /><path d="m11 6-6 6 6 6" /></svg>
        {link.label}
      </a>
    </p>
  );
}

/** Short promises with icons, side by side. */
export function SafetyPoints({ points }: { points: SafetyPoint[] }) {
  return (
    <ul className="updates-safety">
      {points.map((point, index) => (
        <li key={index}>
          <Icon name={point.icon} />
          <div>
            <h3>{point.title}</h3>
            <p><RichText text={point.text} /></p>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** The version in large type, with its date. */
function Version({ release }: { release: ProductUpdateContent["release"] }) {
  return (
    <div className="updates-version">
      <strong>{release.version}</strong>
      <span>{release.label}<br />{release.date}</span>
    </div>
  );
}

function Help({ help }: { help: UpdatesHelp }) {
  return (
    <div className="wrap updates-help">
      <p>{help.text} <a href={help.action.href}>{help.action.label}</a></p>
      {help.privacy ? <p><a href={help.privacy.href}>{help.privacy.label}</a></p> : null}
    </div>
  );
}

/** Layout for `/updates/<product>/`: its newest version, the update button, the steps, and what changed (#549, #559). */
export function ProductUpdatePage({ content }: SitePageProps<ProductUpdateContent>) {
  const { hero, image, release, installer, steps, changes, safety, help } = content;
  const open = Boolean(installer.href || installer.downloads?.length);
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
      <section className="updates-product">
        <div className="wrap">
          <div className="updates-top">
            <div>
              <Version release={release} />
              <div className={installer.downloads?.length ? "updates-action updates-downloads" : "updates-action"}>
                {installer.downloads?.length ? (
                  <>
                    {installer.downloads.map((file) => <a key={file.href} className="button" href={file.href} download>{file.label}</a>)}
                    <span>{installer.note}</span>
                  </>
                ) : installer.href ? (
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
            <div className="updates-shot"><Picture image={image} /></div>
          </div>
          <h2>{steps.heading}</h2>
          {open ? null : (
            <p className="updates-closed">{steps.closed} <a href={installer.contact.href}>{installer.contact.label}</a></p>
          )}
          <p className="updates-tip"><strong>{steps.tip.title}</strong> {steps.tip.text}</p>
          {steps.setup ? (
            <div className="updates-setup">
              <div className="updates-step-picture"><Picture image={steps.setup.image} /></div>
              <div>
                <h3><span>{steps.setup.label}</span>{steps.setup.title}</h3>
                <p><RichText text={steps.setup.text} /></p>
                <a href={steps.setup.link.href} target="_blank" rel="noopener">{steps.setup.link.label}</a>
              </div>
            </div>
          ) : null}
          <ol className="updates-steps">
            {steps.items.map((step, index) => (
              <li key={index}>
                <div className="updates-step-picture"><Picture image={step.image} /></div>
                <h3><b aria-hidden="true">{index + 1}</b>{step.title}</h3>
                <p><RichText text={step.text} /></p>
              </li>
            ))}
          </ol>
          {steps.extra ? <p className="updates-extra"><strong>{steps.extra.title}</strong> {steps.extra.text}</p> : null}
          <h2>{changes.heading}</h2>
          <div className="updates-changes">
            <div className="updates-shot"><Picture image={changes.image} /></div>
            <div>
              <ul>
                {changes.items.map((item, index) => (
                  <li key={index}>
                    <h3>{item.title}</h3>
                    <p><RichText text={item.text} /></p>
                  </li>
                ))}
              </ul>
              <p>{changes.older}</p>
            </div>
          </div>
          <h2>{safety.heading}</h2>
          <SafetyPoints points={safety.points} />
        </div>
      </section>
      <Help help={help} />
    </PageDocument>
  );
}

/** How many of the latest updates show before the visitor asks for older ones. */
const NEWEST = 5;

function LatestUpdates({ items }: { items: LatestUpdate[] }) {
  return (
    <ul className="updates-latest">
      {items.map((item, index) => (
        <li key={index}>
          <Icon name={item.icon} />
          <div>
            <h3>{item.title}</h3>
            <p>{item.text}</p>
          </div>
          <p className="updates-when"><b>{item.version}</b><br />{item.date}</p>
        </li>
      ))}
    </ul>
  );
}

/**
 * Layout for `/updates/`, the landing page for every product's updates (#559):
 * a card for each product, the latest versions across all of them, then why the
 * installer asks for Google access. All text comes from content/pages/updates.ts.
 */
export function UpdatesPage({ content }: SitePageProps<UpdatesContent>) {
  const { hero, products, latest, access, help } = content;
  return (
    <PageDocument meta={content.meta}>
      <div className="wrap pagehero updates-hero">
        <Picture image={hero.logo} />
        <div>
          <h1>{hero.heading}</h1>
          <p>{hero.lead}</p>
        </div>
      </div>
      <section className="updates-product">
        <div className="wrap">
          {products.map((product) => (
            <article key={product.id} id={product.id} className="updates-card">
              <div className="updates-shot"><Picture image={product.image} /></div>
              <div>
                <h2>{product.name}</h2>
                <p>{product.lead}</p>
                <Version release={product.release} />
                <a className="button" href={product.link.href}>{product.link.label}</a>
              </div>
            </article>
          ))}
          <h2>{latest.heading}</h2>
          <LatestUpdates items={latest.items.slice(0, NEWEST)} />
          {latest.items.length > NEWEST ? (
            <details className="updates-older">
              <summary><span>{latest.more}</span><span>{latest.less}</span></summary>
              <LatestUpdates items={latest.items.slice(NEWEST)} />
            </details>
          ) : null}
          <div className="updates-access">
            <h2>{access.heading}</h2>
            <p>{access.text}</p>
            <SafetyPoints points={access.points} />
            <a href={access.link.href}>{access.link.label}</a>
          </div>
        </div>
      </section>
      <Help help={help} />
    </PageDocument>
  );
}
