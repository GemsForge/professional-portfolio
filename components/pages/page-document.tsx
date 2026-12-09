import { Fragment, type ComponentType, type ReactElement, type ReactNode } from "react";
import type { ProjectDefinition } from "../../scripts/project-catalog.mts";
import type { Lines as LinesContent, PageMeta } from "../../content/pages/types.ts";

/**
 * Shared building blocks for the site pages (#255).
 *
 * Like the case studies, site pages are rendered to static HTML at build time
 * by `scripts/render-case-studies.mjs` (`renderSitePages`) and then pass
 * through the shared transforms in `scripts/prepare-pages.mjs`. Components
 * therefore emit plain document markup with no client-side React state, and
 * import other modules only by relative path (types may come from anywhere).
 */

/** Catalog projects keyed by slug, in catalog order. */
export type CatalogProjects = Record<string, ProjectDefinition>;

/** Props every site page receives from the build. */
export interface SitePageProps<C> {
  /**
   * The page's text, normally its `content/pages/` object. The build also
   * renders pages with substitute text to find which strings are editable
   * in Site content (#257), so layouts must read text only from here.
   */
  content: C;
  /** Every catalog project, keyed by slug, in catalog order. */
  projects: CatalogProjects;
}

/** One registered site page: its content object and how to render it. */
export interface SitePageEntry {
  content: unknown;
  render(content: unknown, projects: CatalogProjects): ReactElement;
}

/** Pairs a page component with its content for the registry in index.ts, keeping the two type-checked together. */
export function sitePage<C>(content: C, Page: ComponentType<SitePageProps<C>>): SitePageEntry {
  return { content, render: (value, projects) => <Page content={value as C} projects={projects} /> };
}

/**
 * Emits an HTML comment such as `<!--booking-->` into the rendered page.
 *
 * React cannot render comments, so this renders an empty
 * `<template data-comment>` that `renderSitePages` rewrites to a real comment.
 * Use it only for build and Worker markers (the `home:FIELD` homepage fields,
 * the `booking`/`inquiry` contact slots, and the `products` slot), never for
 * notes to readers of the source; write those as JSX comments instead.
 */
export function HtmlComment({ text }: { text: string }) {
  return <template data-comment={text} />;
}

/**
 * Wraps `children` in a paired marker, `<!--name-->…<!--/name-->`, that the
 * Worker or homepage editor replaces. `children` is the default markup shown
 * until something fills the slot.
 */
export function Slot({ name, children }: { name: string; children?: ReactNode }) {
  return (
    <>
      <HtmlComment text={name} />
      {children}
      <HtmlComment text={`/${name}`} />
    </>
  );
}

/** Renders display lines separated by `<br>`. */
export function Lines({ lines }: { lines: LinesContent }) {
  return (
    <>
      {lines.map((line, index) => (
        <Fragment key={index}>{index ? <br /> : null}{line}</Fragment>
      ))}
    </>
  );
}

interface PageDocumentProps {
  meta: PageMeta;
  /** Base stylesheet URL; the homepage adds a cache-busting query. */
  siteStylesheet?: string;
  /** Classes for `<body>`. Non-profile pages also get `rd` from the shared shell. */
  bodyClassName?: string;
  /**
   * Header markup. Defaults to an empty `<header>` that `applySiteRedesign`
   * replaces with the shared top bar; only the profile home supplies its own.
   */
  header?: ReactNode;
  /** Footer markup; defaults to an empty `<footer>` replaced by the shared footer. */
  footer?: ReactNode;
  /** Classes for `<main id="main">`. */
  mainClassName?: string;
  /** Markup after the footer, e.g. the homepage dialogs and mobile nav. */
  afterFooter?: ReactNode;
  /** Deferred scripts loaded at the end of `<body>`. */
  bodyScripts?: string[];
  /** Page content rendered inside `<main id="main">`. */
  children: ReactNode;
}

/**
 * Full HTML document for one site page. The canonical link and social
 * preview tags are added from the route by `applySocialMetadata`
 * (scripts/site-metadata.mjs), so they always follow the site config.
 */
export function PageDocument({
  meta,
  siteStylesheet = "/assets/site.css",
  bodyClassName,
  header = <header />,
  footer = <footer />,
  mainClassName,
  afterFooter,
  bodyScripts = [],
  children,
}: PageDocumentProps) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <meta name="description" content={meta.description} />
        <meta name="theme-color" content="#1e2823" />
        <title>{meta.title}</title>
        <link rel="icon" type="image/png" href="/assets/brandmark.png" />
        <link rel="stylesheet" href={siteStylesheet} />
      </head>
      <body className={bodyClassName}>
        <a className="skip" href="#main">Skip to content</a>
        {header}
        <main id="main" className={mainClassName}>{children}</main>
        {footer}
        {afterFooter}
        {bodyScripts.map((src) => <script key={src} src={src} defer />)}
      </body>
    </html>
  );
}
