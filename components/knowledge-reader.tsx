"use client";

// Intentional: use browser navigation because client-side route transitions are failing.
import { useEffect, useRef, useState } from "react";
import { Loading } from "@/components/ui-states";
import type { KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { KnowledgeMarkdown } from "@/components/knowledge-markdown";
import type { KnowledgeResource } from "@/lib/knowledge-types";
import { useStudioActionsSlot } from "@/hooks/use-studio-actions-slot";

/**
 * Height of the sticky site header plus the collapsed reader heading and page
 * tabs. Used for the contents observer and for page-change scrolling; update
 * it with `scroll-margin-top` in knowledge.css when that chrome changes height.
 */
const STICKY_READER_OFFSET_PX = 230;

/** Public Developer Wiki index, the public reader's breadcrumb target (a full page load on purpose). */
const PUBLIC_LIBRARY_HREF = "/knowledge/";

/**
 * Space the owner reader leaves above headings and the article when scrolling:
 * the GemsForge Studio top bar (`--studio-topbar-h`, taller below 1280px) plus
 * a 16px gap. Public pages use `STICKY_READER_OFFSET_PX`.
 */
function studioReaderOffset(): number {
  const app = document.querySelector<HTMLElement>(".studio-app");
  const topbar = app ? parseFloat(getComputedStyle(app).getPropertyValue("--studio-topbar-h")) : NaN;
  return (Number.isFinite(topbar) ? topbar : 56) + 16;
}

/**
 * Presents one library reference in the established reading view. Public mode
 * uses read-only public endpoints; the owner view keeps management APIs gated.
 *
 * The owner view renders inside the GemsForge Studio frame (#235): the route
 * wraps it in `<StudioShell activeId="dev-wiki">`, which supplies the `main`
 * landmark and breadcrumbs. A Markdown handbook is laid out as panels: a
 * vertical list of pages, the page itself, and a side panel with search and
 * contents; the view switch and downloads sit in the studio top bar. The public
 * view keeps the site header, compact sticky heading, View options menu and footer.
 */
export function KnowledgeReader({ id, publicMode = false }: {
  /** Stable library resource identifier. */
  id: string;
  /** Uses public read-only endpoints and the public directory as the return route. */
  publicMode?: boolean;
}) {
  const [resource, setResource] = useState<KnowledgeResource | null>(null);
  const [markdown, setMarkdown] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<"rendered" | "source">("rendered");
  const [page, setPage] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeContentsTitle, setActiveContentsTitle] = useState("");
  const pageTabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  // The studio top bar's actions slot (owner view); null until hydrated, so the actions render in place until then.
  const actionsSlot = useStudioActionsSlot();
  const studio = !publicMode;

  useEffect(() => {
    let active = true;
    const apiBase = publicMode ? "/api/public/knowledge" : "/api/knowledge";
    async function load() {
      try {
        const indexResponse = await fetch(apiBase, { cache: "no-store", headers: { Accept: "application/json" } });
        if (!indexResponse.ok) throw new Error("Could not open your library. Refresh the page and try again.");
        const index = await indexResponse.json() as { resources?: KnowledgeResource[] };
        const selected = index.resources?.find((entry) => entry.id === id);
        if (!selected) throw new Error("This reference is no longer available in your library.");
        let content = "";
        if (selected.contentType === "text/markdown") {
          const contentResponse = await fetch(`${apiBase}/${encodeURIComponent(selected.id)}`, { cache: "no-store" });
          if (!contentResponse.ok) throw new Error("Could not load this reference. Refresh the page and try again.");
          content = await contentResponse.text();
        }
        if (active) {
          setResource(selected);
          setMarkdown(content);
        }
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load this reference.");
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, [id, publicMode]);

  // Name the browser tab after the open reference; the route's static metadata cannot know it.
  useEffect(() => {
    if (resource) document.title = `${resource.title} · ${studio ? "GemsForge Studio" : "Developer Wiki"}`;
  }, [resource, studio]);

  /** Keeps downloads and previews on the reader's matching public or owner API. */
  function documentHref(resourceId: string, query = "") {
    const base = publicMode ? "/api/public/knowledge" : "/api/knowledge";
    return `${base}/${encodeURIComponent(resourceId)}${query}`;
  }

  const htmlPreviewUrl = resource?.contentType === "text/html"
    ? documentHref(resource.id, "?render=html")
    : undefined;
  /** Groups a generated Markdown handbook into one chapter and its Page sections. */
  const chapterHeading = markdown.match(/^#\s+(?!Page\b)(.+)$/im)?.[1]?.replace(/\s+#*$/, "").trim();
  const pageBreak = /(?=^#{1,6}\s+Page\b)/im;
  const rawPageSources = markdown.split(pageBreak).filter((part) => part.trim());
  const pageSources = rawPageSources.length > 1 && /^#\s+(?!Page\b).+\s*$/s.test(rawPageSources[0].trim())
    ? [`${rawPageSources[0].trim()}\n\n${rawPageSources[1].trim()}`, ...rawPageSources.slice(2)]
    : rawPageSources;
  /** The handbook's single chapter title, shown in the page tabs and pagination. */
  const chapterTitle = chapterHeading ?? "Chapter 1";
  const pages = pageSources.length ? pageSources : [markdown];
  const pageSource = pages[page] ?? pages[0] ?? markdown;
  const pageTabs = pages.map((source, index) => ({
    index,
    title: (source.match(/^#{1,6}\s+Page\b\s*:?[\s-]*(.+)$/im)?.[1] ?? source.match(/^#{2,6}\s+(.+)$/m)?.[1] ?? "Untitled page").replace(/^\d+\s*:\s*/, "").replace(/\s+#*$/, "").trim(),
  }));
  const tableOfContents = [...pageSource.matchAll(/^(#{2,6})\s+(.+)$/gm)].map((match) => ({
    level: match[1].length,
    title: match[2].replace(/\s+#*$/, "").trim(),
  }));
  useEffect(() => {
    const headings = [...document.querySelectorAll<HTMLElement>(".knowledge-reader-content h2, .knowledge-reader-content h3, .knowledge-reader-content h4, .knowledge-reader-content h5, .knowledge-reader-content h6")];
    if (!headings.length) return;
    const observer = new IntersectionObserver((entries) => {
      const visible = entries.filter((entry) => entry.isIntersecting).sort((left, right) => left.boundingClientRect.top - right.boundingClientRect.top);
      const title = visible[0]?.target.textContent?.trim();
      if (title) setActiveContentsTitle(title);
    }, { rootMargin: `-${studio ? studioReaderOffset() : STICKY_READER_OFFSET_PX}px 0px -55% 0px`, threshold: 0 });
    headings.forEach((heading) => observer.observe(heading));
    return () => observer.disconnect();
  }, [page, pageSource, tableOfContents, studio]);
  /** Finds matching handbook pages and a short context excerpt across the full document. */
  const searchResults = searchQuery.trim()
    ? pages.flatMap((source, index) => {
      const query = searchQuery.trim().toLowerCase();
      const plainText = source.replace(/[#*_`>\[\]()-]/g, " ").replace(/\s+/g, " ").trim();
      const matchIndex = plainText.toLowerCase().indexOf(query);
      return matchIndex < 0 ? [] : [{
        index,
        title: pageTabs[index]?.title ?? `Page ${index + 1}`,
        excerpt: `${matchIndex > 36 ? "…" : ""}${plainText.slice(Math.max(0, matchIndex - 36), matchIndex + query.length + 72)}…`,
      }];
    })
    : [];
  /** Scrolls a current-page contents entry to its rendered heading. */
  const navigateToContents = (title: string) => {
    const heading = [...document.querySelectorAll<HTMLElement>(".knowledge-reader-content h2, .knowledge-reader-content h3, .knowledge-reader-content h4, .knowledge-reader-content h5, .knowledge-reader-content h6")]
      .find((entry) => entry.textContent?.trim() === title);
    heading?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  /** Selects a page tab and returns the reader to the beginning of that page. */
  const navigateToPage = (nextPage: number) => {
    setPage(nextPage);
  };
  /**
   * Moves focus and selection through the handbook's tabs using the ARIA tab
   * pattern. Arrow Up and Down also work, for the studio's vertical page list.
   */
  const handlePageTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const lastIndex = pageTabs.length - 1;
    const nextIndex = event.key === "ArrowRight" || event.key === "ArrowDown" ? Math.min(lastIndex, index + 1)
      : event.key === "ArrowLeft" || event.key === "ArrowUp" ? Math.max(0, index - 1)
        : event.key === "Home" ? 0
          : event.key === "End" ? lastIndex
            : null;
    if (nextIndex === null) return;
    event.preventDefault();
    navigateToPage(nextIndex);
    pageTabRefs.current[nextIndex]?.focus();
  };
  useEffect(() => {
    if (!resource || view !== "rendered") return;
    const timer = window.setTimeout(() => {
      const article = document.querySelector<HTMLElement>(".knowledge-reader-content");
      if (!article) return;
      const offset = studio ? studioReaderOffset() : STICKY_READER_OFFSET_PX;
      window.scrollTo({ top: Math.max(0, article.getBoundingClientRect().top + window.scrollY - offset), behavior: "smooth" });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [page, resource, view, studio]);

  const kindLabel = resource?.contentType === "text/html" ? "HTML document" : resource?.contentType === "text/markdown" ? "Markdown document" : "Reference";
  const heading = resource?.title ?? (loading ? "Opening reference…" : "Reference unavailable");
  const isMarkdown = !loading && resource?.contentType === "text/markdown";

  // Reader pieces shared by the public page and the owner's studio panels.
  const status = <>
    {loading && <Loading label="Loading reference…" />}
    {error && <p className="note" role="alert">{error}</p>}
  </>;
  const htmlPreview = !loading && resource?.contentType === "text/html" && htmlPreviewUrl
    ? <iframe className="knowledge-html-preview" src={htmlPreviewUrl} title={`HTML preview: ${resource.title}`} sandbox="" referrerPolicy="no-referrer" />
    : null;
  const downloadOnly = !loading && resource && !["text/html", "text/markdown"].includes(resource.contentType)
    ? <p className="note">This reference is available as a download: <a href={documentHref(resource.id)}>Download original</a></p>
    : null;
  const source = <pre className="knowledge-source" tabIndex={0} aria-label="Markdown source"><code>{markdown}</code></pre>;
  const contents = <section className="knowledge-toc" aria-labelledby="toc-heading">
    <label className="knowledge-search-label" htmlFor="knowledge-search">Search this handbook</label>
    <input id="knowledge-search" className="knowledge-search" type="search" value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} placeholder="Search keywords…" />
    {searchQuery.trim() && <div className="knowledge-search-results" aria-live="polite">
      <p>{searchResults.length} matching page{searchResults.length === 1 ? "" : "s"}</p>
      {searchResults.map((result) => <button type="button" key={result.index} onClick={() => setPage(result.index)}><strong>{result.title}</strong><span>{result.excerpt}</span></button>)}
      {!searchResults.length && <span>No matching pages.</span>}
    </div>}
    <h2 id="toc-heading">Contents</h2>
    <ol>
      {tableOfContents.map((entry, index) => <li key={`${page}-${index}`} className={activeContentsTitle === entry.title ? "is-active" : ""} data-level={entry.level}><button type="button" onClick={() => { setActiveContentsTitle(entry.title); navigateToContents(entry.title); }}>{entry.title}</button></li>)}
    </ol>
  </section>;
  // Shared Tabs (#289): the Studio reader lists pages as vertical tabs; the public reader shows underline tabs on its band header.
  const pageTabList = <div role="tablist" className={studio ? "tabs tabs-vertical" : "tabs tabs-on-band"} aria-label="Handbook pages" aria-orientation={studio ? "vertical" : undefined}>
    {pageTabs.map((tab) => <button
      aria-controls="knowledge-page-panel"
      aria-selected={tab.index === page}
      className={tab.index === page ? "is-active" : ""}
      id={`knowledge-page-tab-${tab.index}`}
      key={tab.index}
      onClick={() => navigateToPage(tab.index)}
      onKeyDown={(event) => handlePageTabKeyDown(event, tab.index)}
      ref={(element) => { pageTabRefs.current[tab.index] = element; }}
      role="tab"
      tabIndex={tab.index === page ? 0 : -1}
      type="button"
    >{tab.index + 1}. {tab.title}</button>)}
  </div>;
  const article = <article aria-labelledby={`knowledge-page-tab-${page}`} className="knowledge-reader-content" id="knowledge-page-panel" role="tabpanel" tabIndex={0}><KnowledgeMarkdown source={pageSource} /></article>;
  const pagination = <nav className="knowledge-pagination" aria-label={`${chapterTitle} pages`}><button className="button secondary" type="button" onClick={() => navigateToPage(Math.max(0, page - 1))} disabled={page === 0}>Previous</button><span>{chapterTitle} · Page {page + 1} of {Math.max(1, pages.length)}</span><button className="button secondary" type="button" onClick={() => navigateToPage(Math.min(pages.length - 1, page + 1))} disabled={page >= pages.length - 1}>Next</button></nav>;

  if (studio) {
    // View switch and downloads, portalled into the GemsForge Studio top bar (#235).
    // "Download " is visually hidden on phones (`.ws-bar-optional`) but stays in each link's accessible name.
    const download = <span className="ws-bar-optional">Download </span>;
    const actions = resource ? <div className="ws-actions">
      {resource.contentType === "text/markdown" && <>
        <button type="button" className="ws-bar-button" onClick={() => setView(view === "rendered" ? "source" : "rendered")}>{view === "rendered" ? "View source" : "View page"}</button>
        <a className="ws-bar-button" href={documentHref(resource.id, "?format=html")}>{download}HTML</a>
        <a className="ws-bar-button" href={documentHref(resource.id)}>{download}Markdown</a>
      </>}
      {resource.contentType === "text/html" && <a className="ws-bar-button" href={documentHref(resource.id)}>{download}HTML</a>}
      {!["text/html", "text/markdown"].includes(resource.contentType) && <a className="ws-bar-button" href={documentHref(resource.id)}>{download}original</a>}
    </div> : null;
    return <div className="knowledge-page knowledge-reader knowledge-studio-reader">
      {actions && (actionsSlot ? createPortal(actions, actionsSlot) : actions)}
      <div className="studio-intro studio-intro-compact">
        <h1>{heading}</h1>
        {resource && <p className="lead">{resource.filename} · {kindLabel}</p>}
      </div>
      {status}
      {htmlPreview}
      {isMarkdown && (view === "rendered"
        // Pages | the page | search and contents.
        ? <div className="ws-grid ws-pane-grid reader-studio-grid">
          <nav className="reader-pages" aria-label={`${chapterTitle} pages`}>
            <h2>Pages</h2>
            {pageTabList}
          </nav>
          <div className="ws-pane knowledge-reader-main">
            {article}
            {pagination}
          </div>
          <aside className="ws-aside reader-contents" aria-label="Handbook navigation">{contents}</aside>
        </div>
        : source)}
      {downloadOnly}
    </div>;
  }

  return <>
    <SiteHeader pathname="/knowledge/" handbookReader />
    <main id="main" className="wrap knowledge-page knowledge-reader">
      {/* Keep the compact wiki heading from first render so the large title block never takes over the reader. */}
      <header className="reader-heading is-collapsed">
        <div className="reader-heading-copy">
          <p className="eyebrow">MY DEVELOPER NOTES · {kindLabel}</p>
          <h1>{heading}</h1>
          {resource && <p>{resource.filename}</p>}
        </div>
        <nav className="reader-collapsed-breadcrumb" aria-label="Collapsed breadcrumb">
          <a href={PUBLIC_LIBRARY_HREF}>Developer Wiki</a>
          <span aria-hidden="true">/</span>
          <span>{resource?.title ?? "Reference"}</span>
        </nav>
        {resource && <details className="reader-view-menu" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) event.currentTarget.open = false; }}>
          <summary className="button secondary">View options</summary>
          <div className="reader-view-options" role="group" aria-label="Reference view options">
            {resource.contentType === "text/markdown" && <>
              <button type="button" onClick={() => setView("rendered")} aria-pressed={view === "rendered"}>Render Markdown</button>
              <button type="button" onClick={() => setView("source")} aria-pressed={view === "source"}>Markdown source</button>
              <a href={documentHref(resource.id, "?format=html")}>Download HTML</a>
              <a href={documentHref(resource.id)}>Download Markdown</a>
            </>}
            {resource.contentType === "text/html" && <a href={documentHref(resource.id)}>Download HTML</a>}
            {!["text/html", "text/markdown"].includes(resource.contentType) && <a href={documentHref(resource.id)}>Download original</a>}
          </div>
        </details>}
      </header>
      {status}
      {htmlPreview}
      {isMarkdown && (view === "rendered"
        ? <div className="knowledge-reader-layout">
          <aside className="knowledge-reader-sidebar" aria-label="Handbook navigation">{contents}</aside>
          <section className="knowledge-reader-main">
            <nav className="knowledge-page-tabs-header" aria-label={`${chapterTitle} pages`}>{pageTabList}</nav>
            {article}
            {pagination}
          </section>
        </div>
        : source)}
      {downloadOnly}
    </main>
    <SiteFooter wikiMode />
  </>;
}
