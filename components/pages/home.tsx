import type { HighlightStory, HomeContent } from "../../content/pages/home.ts";
import { PageDocument, Slot } from "./page-document.tsx";

/**
 * Layout for the social-profile homepage (`/` and its `/portfolio/` alias).
 * All text comes from content/pages/home.ts.
 *
 * - `Slot name="home:FIELD"` marks each owner-editable header field (#158).
 *   The slots render empty here; `renderSitePages` fills them with
 *   `DEFAULT_HOMEPAGE_CONTENT` (lib/homepage-content.ts), and the Worker swaps
 *   in the published Site content version at request time.
 * - The empty `#creator-post-grid` and `#post-stories` are filled at build
 *   time from the post catalog (scripts/prepare-pages.mjs).
 * - /assets/creator-profile.js drives the post, image, and highlight dialogs.
 *
 * Bump the `?v=` queries when site.css or creator-profile.js changes in a way
 * returning visitors must pick up immediately.
 */
const SITE_STYLESHEET = "/assets/site.css?v=experience-logos-20261113";
const PROFILE_SCRIPT = "/assets/creator-profile.js?v=profile-contact-highlight-20261113";

/** One story in the experience highlight dialog; hidden until creator-profile.js shows it. */
function Story({ story, index, total, closeLabel }: { story: HighlightStory; index: number; total: number; closeLabel: string }) {
  const metric = (item: HighlightStory["metrics"][number]) => (
    <div key={item.figure} className="sp-story-metric"><strong>{item.figure}</strong><span>{item.text}</span></div>
  );
  return (
    <article className="sp-story" data-highlight-view={story.id} aria-labelledby={`story-${story.id}`} hidden>
      <div className="sp-story-progress" aria-hidden="true">
        {Array.from({ length: total }, (_, step) => <span key={step} className={step === index ? "is-active" : undefined} />)}
      </div>
      <header className="sp-story-head">
        <span className={`sp-story-avatar avatar avatar-36 sp-story-avatar-${story.avatar}`}>
          <img src={story.logo.src} alt="" aria-hidden="true" width={story.logo.width} height={story.logo.height} />
        </span>
        <div><h2 id={`story-${story.id}-org`}>{story.org}</h2><p>{story.period}</p></div>
        <button type="button" className="sp-story-close" data-close-highlight="" aria-label={closeLabel}>×</button>
      </header>
      <div className="sp-story-body">
        <p className="eyebrow eyebrow-on-band sp-story-eyebrow">{story.eyebrow}</p>
        <h3 id={`story-${story.id}`}>{story.title}</h3>
        <p>{story.text}</p>
        {/* Several metrics share a row; a single metric stands alone. */}
        {story.metrics.length > 1 ? <div className="sp-story-metrics">{story.metrics.map(metric)}</div> : story.metrics.map(metric)}
        {/* With every bullet removed in Studio (#258), the list is not rendered. */}
        {story.bullets.length ? <ul>{story.bullets.map((bullet) => <li key={bullet}>{bullet}</li>)}</ul> : null}
      </div>
      <footer className="sp-story-foot">
        <a className="sp-story-cta" href={story.cta.href}>{story.cta.label}</a>
        <button type="button" className="sp-story-next" data-highlight-next="">{story.next} <span aria-hidden="true">›</span></button>
      </footer>
    </article>
  );
}

/** Profile homepage. */
export function HomePage({ content }: { content: HomeContent }) {
  const header = (
    // Shared SiteHeader and SiteFooter classes (#291); the profile hero below carries the photo, so the handle has no avatar here.
    <header className="site-header">
      <nav className="site-header-inner" aria-label="Portfolio navigation">
        <Slot name="home:handle" />
        <div className="site-header-links">{content.topLinks.map((link) => <a key={link.href} href={link.href}>{link.label}</a>)}</div>
      </nav>
    </header>
  );
  const footer = (
    <footer className="site-footer">
      <div className="site-footer-inner">
        <div className="site-footer-brand"><img className="avatar avatar-44 logo-on-light" src="/assets/brandmark.png" alt="" width="44" height="44" /><img className="avatar avatar-44 logo-on-dark" src="/assets/gemsforge-logo-on-dark.png" alt="" width="44" height="44" /><span>{content.footer.copyright}</span></div>
        <nav aria-label="Footer navigation">{content.footer.links.map((link) => <a key={link.label} href={link.href}>{link.label}</a>)}</nav>
      </div>
    </footer>
  );
  const dialogs = (
    <>
      <dialog id="post-dialog" className="post-dialog">
        <div className="post-dialog-shell">
          <button type="button" className="post-close" data-close-post="" aria-label={content.postDialog.closeLabel}>×</button>
          <div className="post-view-media" id="post-media" />
          <div className="post-view-story" id="post-story" tabIndex={-1}><div id="post-stories" /></div>
        </div>
      </dialog>
      {/* Shared image dialog look (#290); creator-profile.js drives it through these ids and data-close-post-image. */}
      <dialog id="post-image-dialog" className="image-dialog" aria-labelledby="post-image-dialog-title" aria-describedby="post-image-dialog-help">
        <div className="image-dialog-bar">
          <span id="post-image-dialog-title">{content.imageDialog.title}</span>
          <button type="button" className="image-dialog-close" data-close-post-image="">{content.imageDialog.closeLabel} <kbd>Esc</kbd></button>
        </div>
        <p className="image-dialog-help" id="post-image-dialog-help">{content.imageDialog.help}</p>
        <div className="image-dialog-viewport" role="region" tabIndex={0} aria-label={content.imageDialog.viewportLabel}><img id="post-image-dialog-preview" alt="" /></div>
      </dialog>
      <dialog id="highlight-dialog" className="sp-story-dialog" aria-label={content.storyDialog.label}>
        {content.stories.map((story, index) => <Story key={story.id} story={story} index={index} total={content.stories.length} closeLabel={content.storyDialog.closeLabel} />)}
      </dialog>
      {/* Keep primary destinations within thumb reach on phones; labels are exposed to assistive technology. */}
      <nav className="creator-mobile-nav" aria-label="Mobile navigation">
        <a href="#posts" aria-label={content.mobileNav.posts}><svg aria-hidden="true" viewBox="0 0 24 24"><rect x="3.5" y="3.5" width="7" height="7" rx="1" /><rect x="13.5" y="3.5" width="7" height="7" rx="1" /><rect x="3.5" y="13.5" width="7" height="7" rx="1" /><rect x="13.5" y="13.5" width="7" height="7" rx="1" /></svg></a>
        <a href="#highlights" aria-label={content.mobileNav.experience}><svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="8" r="3.5" /><path d="M5 20c.5-3.5 3.2-5.5 7-5.5s6.5 2 7 5.5" /></svg></a>
        <a href="/assets/diamond-brown-resume.pdf" aria-label={content.mobileNav.resume}><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6 3.5h8l4 4v13H6z" /><path d="M14 3.5v4h4M9 12h6M9 16h6" /></svg></a>
        <a href="#contact" aria-label={content.mobileNav.contact}><svg aria-hidden="true" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m4 7 8 6 8-6" /></svg></a>
      </nav>
    </>
  );
  return (
    <PageDocument
      meta={content.meta}
      siteStylesheet={SITE_STYLESHEET}
      bodyClassName="creator-page"
      header={header}
      footer={footer}
      mainClassName="sp-main"
      afterFooter={dialogs}
      bodyScripts={[PROFILE_SCRIPT]}
    >
      {/* Social-profile header. Every fact here comes from the résumé PDF. */}
      <section className="sp-profile" aria-labelledby="creator-name">
        {/* Decorative greeting: the blinking prompt hints at it; hover (or tap) draws the ring and types the message. */}
        <div className="sp-avatar-ring" data-avatar-greeting="">
          <Slot name="home:avatar" />
          <svg className="sp-avatar-draw" aria-hidden="true" focusable="false" viewBox="0 0 100 100"><circle className="sp-avatar-track" cx="50" cy="50" r="48.4" pathLength="100" /><circle className="sp-avatar-progress" cx="50" cy="50" r="48.4" pathLength="100" /></svg>
          <span className="sp-hello" aria-hidden="true">
            <span className="sp-hello-prompt">&gt;</span>
            <Slot name="home:greeting" />
            <span className="sp-hello-caret">_</span>
          </span>
        </div>
        <div className="sp-profile-body">
          <div className="sp-name-row">
            <h1 id="creator-name"><Slot name="home:name" /></h1>
          </div>
          {/* Stats are owner-edited résumé and catalog counts, never social engagement. */}
          <ul className="sp-stats" aria-label="Profile stats">
            <Slot name="home:stats" />
          </ul>
          <div className="sp-bio">
            <p className="sp-bio-role"><Slot name="home:role" /></p>
            <p className="sp-bio-muted"><Slot name="home:focus" /></p>
            <Slot name="home:highlights" />
            <p className="sp-bio-muted"><Slot name="home:location" /></p>
            <p className="sp-bio-links"><Slot name="home:links" /></p>
          </div>
        </div>
      </section>
      {/* Each circle links to a real page; circles with data-highlight-link also open a story. */}
      <section id="highlights" className="sp-highlights" aria-label="Experience highlights">
        <ul><Slot name="home:circles" /></ul>
      </section>
      <nav className="sp-sections" aria-label="Profile sections">
        {content.sections.map((link, index) => <a key={link.href} href={link.href} aria-current={index === 0 ? "true" : undefined}>{link.label}</a>)}
      </nav>
      <section id="posts" className="feed-section" aria-label="Posts">
        <div id="creator-post-grid" className="creator-post-grid" aria-label="Portfolio posts" />
      </section>
    </PageDocument>
  );
}
