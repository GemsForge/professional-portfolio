import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { DEFAULT_HOMEPAGE_CONTENT, applyHomepageContent } from "../lib/homepage-content.ts";

/**
 * Folders compiled for the case studies: the components with their `index.ts`
 * registry, and the content files they render (#136). Output keeps the
 * repo-relative layout so imports between the two folders still resolve.
 */
const SOURCE_DIRS = ["components/case-studies", "content/case-studies"];
/**
 * Parent of every render's compiled-module folder. It sits inside the repo so
 * `react` resolves from `node_modules` when the compiled modules import it.
 */
const CACHE_ROOT = path.resolve("node_modules/.cache");

/**
 * Compiles into a folder that belongs to this call alone, runs `render`, then
 * removes the folder whether `render` succeeds or throws.
 *
 * Each call gets a fresh `mkdtemp` folder, so concurrent renders (the parallel
 * `node --test` processes, or several calls in one process) never delete or
 * overwrite each other's modules (#246). A shared fixed folder let one render's
 * `rm` remove files another render was still importing.
 *
 * @template T
 * @param {string} prefix Folder name prefix under `node_modules/.cache/`, e.g. `case-studies`.
 * @param {(outDir: string) => Promise<T>} render Receives the absolute folder path, already
 *   holding a `package.json` that marks the compiled `.js` files as ES modules.
 * @returns {Promise<T>} Whatever `render` returns.
 */
export async function withRenderDir(prefix, render) {
  await mkdir(CACHE_ROOT, { recursive: true });
  const outDir = await mkdtemp(path.join(CACHE_ROOT, `${prefix}-`));
  try {
    await writeFile(path.join(outDir, "package.json"), '{"type":"module"}\n');
    return await render(outDir);
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
}

/** Formats diagnostics as `path(line,col): error TSxxxx: message`, relative to the repo. */
function formatDiagnostics(diagnostics) {
  return ts.formatDiagnostics(diagnostics, {
    getCanonicalFileName: (fileName) => fileName,
    getCurrentDirectory: () => process.cwd(),
    getNewLine: () => "\n",
  });
}

/**
 * Lists the `.ts`/`.tsx` files in the given folders as absolute paths.
 * @param {string[]} [dirs] Repo-relative folders; defaults to the case study folders.
 */
async function caseStudySourceFiles(dirs = SOURCE_DIRS) {
  const files = [];
  for (const dir of dirs) {
    for (const name of await readdir(dir)) if (/\.tsx?$/.test(name)) files.push(path.resolve(dir, name));
  }
  return files;
}

/**
 * Type-checks the given files with the project's tsconfig and, when `outDir`
 * is given, emits them as ES modules in the same TypeScript pass. Type checking
 * matters because the build would otherwise render a mistyped field (e.g.
 * `type: "paragrph"`) as silently missing text.
 *
 * Emitted files keep their repo-relative paths under `outDir`, with relative
 * `.ts`/`.tsx` imports rewritten to `.js`, so the case study folders may only
 * import `react`, each other by relative path, and types from elsewhere.
 *
 * @param {string[]} rootNames Absolute paths of the files to check.
 * @param {string} [outDir] Where to write compiled modules; omit to only check.
 * @throws With every diagnostic and its file location when any check fails.
 */
export function compileCaseStudies(rootNames, outDir) {
  const configPath = ts.findConfigFile(process.cwd(), ts.sys.fileExists, "tsconfig.json");
  const { config, error } = ts.readConfigFile(configPath, ts.sys.readFile);
  if (error) throw new Error(formatDiagnostics([error]));
  const { options } = ts.parseJsonConfigFileContent(config, ts.sys, path.dirname(configPath));
  const program = ts.createProgram({
    rootNames,
    options: {
      ...options,
      incremental: false,
      noEmit: !outDir,
      outDir,
      // Only emitting needs a root; a check-only run may include files from elsewhere.
      rootDir: outDir ? process.cwd() : undefined,
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      rewriteRelativeImportExtensions: true,
      declaration: false,
      sourceMap: false,
    },
  });
  const diagnostics = ts.getPreEmitDiagnostics(program);
  if (diagnostics.length) throw new Error(`Case study content or components failed type checking:\n${formatDiagnostics(diagnostics)}`);
  if (!outDir) return;
  const emitted = program.emit();
  if (emitted.emitSkipped || emitted.diagnostics.length) {
    throw new Error(`Case study modules failed to compile:\n${formatDiagnostics(emitted.diagnostics)}`);
  }
}

/** Drops React 19's hoisted image preloads, matching attributes in any order. */
function stripImagePreloads(html) {
  return html.replace(/<link\b[^>]*>/g, (tag) => (/\brel="preload"/.test(tag) && /\bas="image"/.test(tag) ? "" : tag));
}

/**
 * Renders every registered case study to a complete HTML document, after
 * type-checking and compiling the components and content. Compiles into its
 * own temporary folder (see `withRenderDir`), so it is safe to run alongside
 * other renders in this or another process.
 *
 * @param {Record<string, import("./project-catalog.mts").ProjectDefinition>} projects Catalog projects keyed by slug.
 * @returns {Promise<Map<string, string>>} Document HTML keyed by route, e.g. `/portfolio/projects/dev-wiki/`.
 */
export async function renderCaseStudyPages(projects) {
  const sourceFiles = await caseStudySourceFiles();
  return withRenderDir("case-studies", async (outDir) => {
    compileCaseStudies(sourceFiles, outDir);
    const { CASE_STUDIES } = await import(pathToFileURL(path.join(outDir, "components/case-studies/index.js")).href);
    const pages = new Map();
    for (const [slug, Component] of Object.entries(CASE_STUDIES)) {
      const project = projects[slug];
      if (!project) throw new Error(`Case study "${slug}" has no project in scripts/project-catalog.mts.`);
      // React 19 hoists a preload for every eager <img>; static pages keep their original loading behavior.
      const html = stripImagePreloads(renderToStaticMarkup(createElement(Component, { project, projects })));
      pages.set(`/portfolio/projects/${slug}/`, `<!doctype html>${html}`);
    }
    return pages;
  });
}

/**
 * Folders compiled for the site pages (#255). The case study folders are
 * included because site pages reuse their `RichText` renderer and content types.
 */
const SITE_PAGE_DIRS = [...SOURCE_DIRS, "components/pages", "content/pages"];

/**
 * Turns the `<template data-comment="…">` placeholders that `HtmlComment`
 * renders (React cannot emit comments) into real `<!--…-->` markers for the
 * Worker and homepage editor. Exported for tests.
 *
 * @param {string} html Rendered markup.
 * @returns {string} Markup with every placeholder replaced by its comment.
 */
export function restoreHtmlComments(html) {
  return html.replace(/<template data-comment="([^"<>]*)"><\/template>/g, (_match, text) => `<!--${text}-->`);
}

/**
 * Renders every registered site page (components/pages/index.ts) to a
 * complete HTML document, after type-checking and compiling the components and
 * content. Compiles into its own temporary folder (see `withRenderDir`), so it
 * is safe to run alongside other renders.
 *
 * @param {Record<string, import("./project-catalog.mts").ProjectDefinition>} projects Catalog projects keyed by slug.
 * @returns {Promise<Map<string, string>>} Document HTML keyed by route, before the shared page transforms.
 */
export async function renderSitePages(projects) {
  const sourceFiles = await caseStudySourceFiles(SITE_PAGE_DIRS);
  return withRenderDir("site-pages", async (outDir) => {
    compileCaseStudies(sourceFiles, outDir);
    const { SITE_PAGES } = await import(pathToFileURL(path.join(outDir, "components/pages/index.js")).href);
    const pages = new Map();
    for (const [route, Component] of Object.entries(SITE_PAGES)) {
      let html = restoreHtmlComments(stripImagePreloads(renderToStaticMarkup(createElement(Component, { projects }))));
      // The homepage header slots render empty; their built-in defaults come from the Site content schema (#158),
      // the same values the editor starts from, so the page and the editor cannot disagree.
      if (route === "/") html = applyHomepageContent(html, DEFAULT_HOMEPAGE_CONTENT);
      pages.set(route, `<!doctype html>${html}`);
    }
    return pages;
  });
}

/** Folders compiled for the Shipped & Selling products (#153), into their own render folder. */
const PRODUCT_DIRS = ["components/products", "content/products"];

/**
 * Renders the Projects page product section and the card badges from
 * `content/products/index.ts` (#153), after type-checking the product
 * components and data with the same rules as the case studies. Compiles into
 * its own temporary folder (see `withRenderDir`), so it is safe to run
 * alongside other renders in this or another process.
 *
 * @param {string[]} projectSlugs Catalog project slugs a product may badge.
 * @param {import("../content/products/types.ts").ProductListing[]} [products] Overrides the catalog list (tests only).
 * @returns {Promise<{ showcase: string, badges: Map<string, string> }>} Section HTML (empty with no products)
 * and badge HTML keyed by project slug. `prepare-pages.mjs` places the section on `/portfolio/projects/` only,
 * and each badge on its project's card on every route with project cards (today only the Projects index).
 * @throws When a product entry is invalid (including two products sharing a `projectSlug`), listing every
 * problem, so a bad link or a dropped badge never publishes.
 */
export async function renderProductMarkup(projectSlugs, products) {
  const files = [];
  for (const dir of PRODUCT_DIRS) {
    for (const name of await readdir(dir)) if (/\.tsx?$/.test(name)) files.push(path.resolve(dir, name));
  }
  return withRenderDir("products", async (outDir) => {
    compileCaseStudies(files, outDir);
    const showcaseModule = await import(pathToFileURL(path.join(outDir, "components/products/product-showcase.js")).href);
    const list = products ?? (await import(pathToFileURL(path.join(outDir, "content/products/index.js")).href)).PRODUCTS;
    const problems = showcaseModule.validateProducts(list, projectSlugs);
    if (problems.length) throw new Error(`content/products/index.ts has invalid products:\n${problems.join("\n")}`);
    const showcase = renderToStaticMarkup(createElement(showcaseModule.ProductShowcase, { products: list }));
    // validateProducts rejects duplicate projectSlug values, so each key below has exactly one product.
    const badges = new Map(list.filter((product) => product.projectSlug).map((product) => [
      product.projectSlug,
      renderToStaticMarkup(createElement(showcaseModule.ProductBadge, { name: product.name })),
    ]));
    return { showcase, badges };
  });
}
