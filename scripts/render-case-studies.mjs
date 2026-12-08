import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

/**
 * Folders compiled for the case studies: the components with their `index.ts`
 * registry, and the content files they render (#136). Output keeps the
 * repo-relative layout so imports between the two folders still resolve.
 */
const SOURCE_DIRS = ["components/case-studies", "content/case-studies"];
/** Build cache root for the compiled modules; inside the repo so `react` resolves from node_modules. */
const CACHE_ROOT = path.resolve("node_modules/.cache");

/**
 * Creates a fresh build folder for one render, `<CACHE_ROOT>/<prefix>-XXXXXX`.
 * Each call gets its own folder because `node --test` runs test files in
 * parallel processes: a shared folder let one run delete files another run
 * was still writing or importing (ENOTEMPTY on rmdir in CI). A new folder also
 * gives the compiled modules new import URLs, so no stale module is reused.
 *
 * @param {string} prefix Folder name prefix, e.g. "case-studies".
 * Callers remove the folder once its modules are imported (static imports are
 * resolved by then, so rendering needs no files on disk).
 *
 * @returns {Promise<string>} Absolute path of the new folder, holding an ESM `package.json`.
 */
async function freshBuildDir(prefix) {
  await mkdir(CACHE_ROOT, { recursive: true });
  const dir = await mkdtemp(path.join(CACHE_ROOT, `${prefix}-`));
  await writeFile(path.join(dir, "package.json"), '{"type":"module"}\n');
  return dir;
}

/** Formats diagnostics as `path(line,col): error TSxxxx: message`, relative to the repo. */
function formatDiagnostics(diagnostics) {
  return ts.formatDiagnostics(diagnostics, {
    getCanonicalFileName: (fileName) => fileName,
    getCurrentDirectory: () => process.cwd(),
    getNewLine: () => "\n",
  });
}

/** Lists the `.ts`/`.tsx` files in the case study folders as absolute paths. */
async function caseStudySourceFiles() {
  const files = [];
  for (const dir of SOURCE_DIRS) {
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
 * type-checking and compiling the components and content.
 *
 * @param {Record<string, import("./project-catalog.mts").ProjectDefinition>} projects Catalog projects keyed by slug.
 * @returns {Promise<Map<string, string>>} Document HTML keyed by route, e.g. `/portfolio/projects/dev-wiki/`.
 */
export async function renderCaseStudyPages(projects) {
  const outDir = await freshBuildDir("case-studies");
  let CASE_STUDIES;
  try {
    compileCaseStudies(await caseStudySourceFiles(), outDir);
    ({ CASE_STUDIES } = await import(pathToFileURL(path.join(outDir, "components/case-studies/index.js")).href));
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
  const pages = new Map();
  for (const [slug, Component] of Object.entries(CASE_STUDIES)) {
    const project = projects[slug];
    if (!project) throw new Error(`Case study "${slug}" has no project in scripts/project-catalog.mts.`);
    // React 19 hoists a preload for every eager <img>; static pages keep their original loading behavior.
    const html = stripImagePreloads(renderToStaticMarkup(createElement(Component, { project, projects })));
    pages.set(`/portfolio/projects/${slug}/`, `<!doctype html>${html}`);
  }
  return pages;
}

/** Folders compiled for the Shipped & Selling products (#153), kept apart from the case study cache. */
const PRODUCT_DIRS = ["components/products", "content/products"];

/**
 * Renders the Projects page product section and the card badges from
 * `content/products/index.ts` (#153), after type-checking the product
 * components and data with the same rules as the case studies.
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
  const outDir = await freshBuildDir("products");
  let showcaseModule;
  let list;
  try {
    compileCaseStudies(files, outDir);
    showcaseModule = await import(pathToFileURL(path.join(outDir, "components/products/product-showcase.js")).href);
    list = products ?? (await import(pathToFileURL(path.join(outDir, "content/products/index.js")).href)).PRODUCTS;
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
  const problems = showcaseModule.validateProducts(list, projectSlugs);
  if (problems.length) throw new Error(`content/products/index.ts has invalid products:\n${problems.join("\n")}`);
  const showcase = renderToStaticMarkup(createElement(showcaseModule.ProductShowcase, { products: list }));
  // validateProducts rejects duplicate projectSlug values, so each key below has exactly one product.
  const badges = new Map(list.filter((product) => product.projectSlug).map((product) => [
    product.projectSlug,
    renderToStaticMarkup(createElement(showcaseModule.ProductBadge, { name: product.name })),
  ]));
  return { showcase, badges };
}
