import type { ContactContent } from "../../content/pages/contact.ts";
import { HtmlComment, Lines, PageDocument, Slot } from "./page-document.tsx";

/**
 * Layout for `/contact/`. All text comes from content/pages/contact.ts.
 *
 * The empty `booking` and `inquiry` slots are filled by the Worker: the
 * booking button when scheduling is set up, and the contact form (#167) only
 * when the owner inbox is configured.
 */
export function ContactPage({ content }: { content: ContactContent }) {
  const { hero, invitation } = content;
  const mailto = `mailto:${hero.email}`;
  return (
    <PageDocument meta={content.meta}>
      <div className="wrap pagehero">
        <div className="contact-intro">
          <div className="eyebrow">{hero.eyebrow}</div>
          <h1><Lines lines={hero.heading} /></h1>
          <p className="lead">{hero.lead}</p>
          <p><a href={mailto}>{hero.email}</a></p>
        </div>
      </div>
      <section id="contact" className="contact">
        <div className="wrap contact-inner">
          <div>
            <div className="eyebrow">{invitation.eyebrow}</div>
            <h2>{invitation.heading}</h2>
            <p>{invitation.text}</p>
            <div className="actions">
              <a className="button" href={mailto}>{invitation.emailLabel}</a>
              <Slot name="booking" />
              {invitation.socials.map((social) => (
                <a key={social.href} className="button secondary social-link" href={social.href} target="_blank" rel="noopener noreferrer" aria-label={social.ariaLabel}>
                  <img className="social-icon" src={`/assets/social/${social.icon}`} alt="" aria-hidden="true" />
                  {social.label}
                </a>
              ))}
            </div>
            <HtmlComment text="inquiry" />
            <HtmlComment text="/inquiry" />
          </div>
          <a href={invitation.resume.href} className="button secondary" download>{invitation.resume.label}</a>
        </div>
      </section>
    </PageDocument>
  );
}

/** Layout for the legacy `/contacts/` page, which sends visitors to `/contact/`. */
export function LegacyContactsPage({ content }: { content: ContactContent }) {
  const { legacy } = content;
  return (
    <PageDocument meta={legacy.meta}>
      <div className="wrap pagehero">
        <h1>{legacy.heading}</h1>
        <p>{legacy.before}<a href={legacy.link.href}>{legacy.link.label}</a>{legacy.after}</p>
      </div>
    </PageDocument>
  );
}
