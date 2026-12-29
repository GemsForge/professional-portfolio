import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { DEFAULT_HOMEPAGE_CONTENT, applyHomepageContent } from "../lib/homepage-content.ts";
import { escapeHtml, fieldLabel, fillTemplate, imageAltSentinel, imageSentinel, imageSrcSentinel, itemSentinel, listSentinel, sectionSentinel, sentinel } from "../lib/page-content.ts";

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
export async function caseStudySourceFiles(dirs = SOURCE_DIRS) {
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
export const SITE_PAGE_DIRS = [...SOURCE_DIRS, "components/pages", "content/pages"];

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
 * Content keys whose strings are structure, not text: links, image paths, the
 * contact address (also the mailto link), ids,
 * class suffixes, filter values, and enum choices. They are never offered for
 * editing even when swapping them would only change text in the output.
 */
const NON_TEXT_KEYS = new Set(["href", "src", "image", "email", "id", "avatar", "story", "illustration", "tone", "value", "icon", "loading", "background", "ring", "fill", "cardOrder"]);

/**
 * Item keys when `value` is an editable list (#258): `[""]` for a non-empty
 * array of strings, or the shared keys of a non-empty array of flat objects
 * whose values are all strings under text keys. Anything else (lists with
 * links, icons, images, or nested lists) returns null and stays fixed.
 */
function listItemKeys(value) {
  if (!Array.isArray(value) || !value.length) return null;
  if (value.every((item) => typeof item === "string")) return [""];
  if (!value.every((item) => item && typeof item === "object" && !Array.isArray(item))) return null;
  const keys = Object.keys(value[0]);
  const sameKeys = (item) => Object.keys(item).length === keys.length && keys.every((key) => Object.hasOwn(item, key));
  const textOnly = (item) => Object.entries(item).every(([key, child]) => typeof child === "string" && !NON_TEXT_KEYS.has(key));
  return keys.length && value.every((item) => sameKeys(item) && textOnly(item)) ? keys : null;
}

/** Paths (as key arrays) of the editable-list candidates in a content object; their contents are not searched further. */
function listPaths(value, path = []) {
  if (listItemKeys(value)) return [path];
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, child]) => (NON_TEXT_KEYS.has(key) ? [] : listPaths(child, [...path, key])));
}

/** Paths (as key arrays) of the non-empty strings in a content object, skipping `NON_TEXT_KEYS` and the arrays in `skip`. */
function textPaths(value, path = [], skip = new Set()) {
  if (skip.has(path.join("."))) return [];
  if (typeof value === "string") return value.trim() ? [path] : [];
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, child]) => (NON_TEXT_KEYS.has(key) ? [] : textPaths(child, [...path, key], skip)));
}

/** Reads the value at `path`. */
const valueAt = (object, path) => path.reduce((node, key) => node[key], object);

/** A deep copy of `content` with the value at each path replaced by `replace(path)`. */
function withStrings(content, paths, replace) {
  const copy = structuredClone(content);
  for (const path of paths) {
    const parent = path.slice(0, -1).reduce((node, key) => node[key], copy);
    parent[path.at(-1)] = replace(path);
  }
  return copy;
}

/** A deep copy of `content` with `value` at the dot-separated `path`, creating objects on the way (for an optional image). */
function withValue(content, path, value) {
  const copy = structuredClone(content);
  const keys = path.split(".");
  let node = copy;
  for (const key of keys.slice(0, -1)) node = node[key] ??= {};
  node[keys.at(-1)] = value;
  return copy;
}

/** `content` with image `index`'s address and alt text replaced by their placeholders. */
const withImagePlaceholders = (content, image, index) => withValue(withValue(content, image.src, imageSrcSentinel(index)), image.alt, imageAltSentinel(index));

/** A media library address used only to check that an image template reproduces a render. */
const PROBE_IMAGE = { src: "/api/media/00000000-0000-4000-8000-000000000000", alt: "Probe image & \"alt\"" };

/**
 * The region of a page that differs between a render without an optional
 * image (`without`) and one with it (`withImage`), widened to whole tags:
 * what the page shows instead of the image, and the image's own markup.
 */
function findImageRegion(without, withImage) {
  let start = 0;
  while (start < without.length && without[start] === withImage[start]) start += 1;
  let endFromEnd = 0;
  while (endFromEnd < without.length - start && endFromEnd < withImage.length - start && without.at(-1 - endFromEnd) === withImage.at(-1 - endFromEnd)) endFromEnd += 1;
  // Both edges move outward until they sit between tags in both renders.
  while (start > 0 && !(inPageText(without, start) && inPageText(withImage, start))) start -= 1;
  while (endFromEnd > 0 && !(inPageText(without, without.length - endFromEnd) && inPageText(withImage, withImage.length - endFromEnd))) endFromEnd -= 1;
  return { start, endFromEnd, empty: without.slice(start, without.length - endFromEnd), filled: withImage.slice(start, withImage.length - endFromEnd) };
}

const VOID_ELEMENTS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);

/** True when every element opened in `markup` is closed in it, and none is closed that it did not open. */
function isBalanced(markup) {
  let depth = 0;
  for (const [, closing, name, selfClosing] of markup.matchAll(/<(\/?)([a-zA-Z][\w-]*)[^>]*?(\/?)>/g)) {
    if (selfClosing || VOID_ELEMENTS.has(name.toLowerCase())) continue;
    depth += closing ? -1 : 1;
    if (depth < 0) return false;
  }
  return depth === 0;
}

/**
 * Moves the chunk `[start, end)` of `html` to where it is a run of whole
 * elements. A removed chunk found by comparing two renders can be "rotated":
 * `<a>x</a>` taken out of `…</a><a>x</a><a>…` is just as well `a>x</a><`. Any
 * rotation removes the same text, so the nearest one that is a balanced run of elements (every
 * tag it opens is closed inside it) in normal page text is the real one.
 *
 * @returns {{ start: number, end: number } | null} Null when no rotation is a run of whole elements.
 */
function settleChunk(html, start, end) {
  const whole = (s, e) => html[s] === "<" && html[s + 1] !== "/" && html[e - 1] === ">" && inPageText(html, s) && inPageText(html, e) && isBalanced(html.slice(s, e));
  if (whole(start, end)) return { start, end };
  // Rotating left by one is valid while the character before the chunk equals its last; right, while its first equals the one after.
  for (let s = start, e = end; s > 0 && html[s - 1] === html[e - 1];) { s -= 1; e -= 1; if (whole(s, e)) return { start: s, end: e }; }
  for (let s = start, e = end; e < html.length && html[s] === html[e];) { s += 1; e += 1; if (whole(s, e)) return { start: s, end: e }; }
  return null;
}

/**
 * Finds what `full` has that `without` lacks, when that is one or two runs of
 * whole elements (#258): a section left out of a page disappears from the
 * page body and from its navigation.
 *
 * @returns {{ start: number, end: number }[] | null} The removed chunks as offsets in `full`, in page order; null if they cannot be found.
 */
function removedChunks(full, without) {
  const removed = full.length - without.length;
  if (removed <= 0) return null;
  let prefix = 0;
  while (prefix < without.length && full[prefix] === without[prefix]) prefix += 1;
  let suffix = 0;
  while (suffix < without.length - prefix && full[full.length - 1 - suffix] === without[without.length - 1 - suffix]) suffix += 1;
  // What `without` keeps between the two chunks; with nothing there, one chunk was removed.
  const middle = without.slice(prefix, without.length - suffix);
  const at = middle ? full.indexOf(middle, prefix) : prefix + removed;
  if (at < prefix || at - prefix > removed) return null;
  const chunks = [[prefix, at], [at + middle.length, full.length - suffix]].filter(([start, end]) => end > start).map(([start, end]) => settleChunk(full, start, end));
  return chunks.every(Boolean) ? chunks : null;
}

/**
 * The Work index's cards (#258): arranged like a created case study's
 * sections, so the owner can reorder and hide them while their text stays
 * editable. Each card's id is the address it links to, which is also the id
 * a created career page's card gets (its route; lib/page-content-server.ts),
 * so built and created cards can never share one.
 */
const SITE_PAGE_SECTIONS = { key: "cardOrder", group: "Work", label: "Work cards", path: "cards", name: "title", idFrom: "href", noun: "card" };

/** A section's stable id: its `id`, or the value of its `idFrom` field (e.g. the address a card links to). */
function sectionId(declared, section) {
  return declared.idFrom ? String(section[declared.idFrom] ?? "") : section.id;
}

/** Probe text for item `index`'s `sub` field while finding a list's pattern; never valid page text. */
const probeText = (index, sub) => `${index}.${sub}`;
const PROBE_PATTERN = /(\d+)\.([^]*)/g;

/** True when `position` in `html` is in normal page text: not inside a tag, comment, or raw-text element. */
function inPageText(html, position) {
  const before = html.slice(0, position);
  if (before.lastIndexOf("<") > before.lastIndexOf(">")) return false;
  if (before.lastIndexOf("<!--") > before.lastIndexOf("-->")) return false;
  for (const tag of ["title", "script", "style", "textarea"]) {
    if (before.lastIndexOf(`<${tag}`) > before.lastIndexOf(`</${tag}`)) return false;
  }
  return true;
}

/** Turns item `index`'s probe text in `part` into item placeholders; null if another item's text is there too. */
function toItemPattern(part, index) {
  let ok = true;
  const pattern = part.replace(PROBE_PATTERN, (_match, at, sub) => {
    if (Number(at) !== index) ok = false;
    return itemSentinel(sub);
  });
  return ok ? pattern : null;
}

/**
 * Finds how the list at `path` repeats (#258) by rendering the page with 0, 1,
 * 2, and 3 probe items: what differs between the renders is the list's
 * region, the second item's addition is the repeating part, and the region's
 * edges are moved until they sit in normal page text so the editor can mark
 * them. Returns null when the renders do not follow one repeating pattern
 * (for example a layout that counts items or styles the last one).
 *
 * @returns {{ start: number, endFromEnd: number, empty: string, head: string, each: string, tail: string } | null}
 *   Region offsets (identical for any item count) and the list parts, with probe text as item placeholders.
 */
function findListPattern(render, content, path, itemKeys) {
  const plain = itemKeys.length === 1 && itemKeys[0] === "";
  const items = (count) => Array.from({ length: count }, (_, index) => (plain ? probeText(index, "") : Object.fromEntries(itemKeys.map((sub) => [sub, probeText(index, sub)]))));
  let docs;
  try {
    docs = [0, 1, 2, 3].map((count) => render(withStrings(content, [path], () => items(count))));
  } catch {
    return null;
  }
  // The part every render shares at the start and end is outside the list.
  let start = 0;
  const shortest = Math.min(...docs.map((doc) => doc.length));
  while (start < shortest && docs.every((doc) => doc[start] === docs[0][start])) start += 1;
  let endFromEnd = 0;
  const fits = () => docs.every((doc) => doc.length - endFromEnd > start);
  while (fits() && docs.every((doc) => doc[doc.length - 1 - endFromEnd] === docs[0][docs[0].length - 1 - endFromEnd])) endFromEnd += 1;
  // Move the edges outward until both sit in normal page text (not mid-tag).
  while (start > 0 && !docs.every((doc) => inPageText(doc, start))) start -= 1;
  while (endFromEnd > 0 && !docs.every((doc) => inPageText(doc, doc.length - endFromEnd))) endFromEnd -= 1;
  const regions = docs.map((doc) => doc.slice(start, doc.length - endFromEnd));
  const [r0, r1, r2, r3] = regions;
  // The second item is an insertion into the one-item region; prefer a split where it starts a new element.
  const added = r2.length - r1.length;
  if (added <= 0) return null;
  let best = null;
  for (let split = r1.length; split >= 0; split -= 1) {
    if (!r2.startsWith(r1.slice(0, split)) || !r2.endsWith(r1.slice(split))) continue;
    const each = r2.slice(split, split + added);
    const candidate = { head: r1.slice(0, split), each, tail: r1.slice(split) };
    if (!best) best = candidate;
    if (each.startsWith("<") && !each.startsWith("</")) { best = candidate; break; }
  }
  if (!best) return null;
  const head = toItemPattern(best.head, 0);
  const each = toItemPattern(r2.slice(best.head.length, best.head.length + added), 1);
  const tail = toItemPattern(best.tail, -1);
  const empty = toItemPattern(r0, -1);
  if (head === null || each === null || tail === null || empty === null) return null;
  // The pattern must predict the three-item render exactly.
  const fill = (part, index) => part.replace(/([^]*)/g, (_match, sub) => probeText(index, sub));
  if (fill(head, 0) + fill(each, 1) + fill(each, 2) + tail !== r3) return null;
  // Markup that follows the list whatever its number of items (a parent's closing tag, the next
  // element's opening tag) belongs to the page, not the list. Leaving it out keeps the region to
  // whole elements, which the editor can replace in place.
  let shared = 0;
  while (shared < Math.min(tail.length, empty.length) && tail[tail.length - 1 - shared] === empty[empty.length - 1 - shared]) shared += 1;
  while (shared > 0 && !(inPageText(tail, tail.length - shared) && inPageText(empty, empty.length - shared))) shared -= 1;
  return { start, endFromEnd: endFromEnd + shared, empty: empty.slice(0, empty.length - shared), head, each, tail: tail.slice(0, tail.length - shared) };
}

/**
 * Renders every registered site page (components/pages/index.ts) to a
 * complete HTML document, after type-checking and compiling the components and
 * content. Compiles into its own temporary folder (see `withRenderDir`), so it
 * is safe to run alongside other renders.
 *
 * Also builds each page's editable template (#257, #258):
 * - **Lists** of plain text or simple text cards become repeatable patterns
 *   (`findListPattern`) with one list placeholder in the template, so items can
 *   be added, removed, and reordered.
 * - **Text**: a remaining string counts as editable only when rendering the
 *   page with that one string swapped for a sentinel changes nothing but that
 *   text, so strings used in logic, parsed as inline formatting, or not shown
 *   at all are left out automatically.
 *
 * @param {Record<string, import("./project-catalog.mts").ProjectDefinition>} projects Catalog projects keyed by slug.
 * @returns {Promise<Map<string, { html: string, template: string, fields: import("../lib/page-content.ts").PageField[], lists: import("../lib/page-content.ts").PageList[], layout?: { id: string, name: string } }>>}
 *   Per route: document HTML before the shared page transforms, the same document with placeholders, and the
 *   fields and lists in placeholder order. Entries with `layout` are layouts for Studio-created pages
 *   (`PAGE_LAYOUTS`), keyed by their stand-in route; they are templates only and must not be served.
 * @throws When a template filled with its defaults does not reproduce the page exactly.
 */
export async function renderSitePages(projects) {
  const sourceFiles = await caseStudySourceFiles(SITE_PAGE_DIRS);
  return withRenderDir("site-pages", async (outDir) => {
    compileCaseStudies(sourceFiles, outDir);
    const { SITE_PAGES, PAGE_LAYOUTS } = await import(pathToFileURL(path.join(outDir, "components/pages/index.js")).href);
    const pages = new Map();
    // Layouts for Studio-created pages (#258) are rendered like pages, at their stand-in route, and marked.
    const layouts = Object.entries(PAGE_LAYOUTS).map(([id, layout]) => [layout.route, { ...layout.entry, images: layout.images, sections: layout.sections, layout: { id, name: layout.name, card: layout.card, choice: layout.choice } }]);
    // Site pages whose repeated blocks the owner can arrange like sections (#258), by route.
    const arrangedPages = { "/work/": SITE_PAGE_SECTIONS };
    for (const [route, registered] of [...Object.entries(SITE_PAGES), ...layouts]) {
      const entry = arrangedPages[route] ? { ...registered, sections: arrangedPages[route] } : registered;
      const render = (content) => {
        let html = restoreHtmlComments(stripImagePreloads(renderToStaticMarkup(entry.render(content, projects))));
        // The homepage header slots render empty; their built-in defaults come from the Site content schema (#158),
        // the same values the editor starts from, so the page and the editor cannot disagree.
        if (route === "/") html = applyHomepageContent(html, DEFAULT_HOMEPAGE_CONTENT);
        return `<!doctype html>${html}`;
      };
      const html = render(entry.content);

      // Lists first: one that repeats cleanly is edited as a list, and its strings are not separate fields.
      const listCandidates = listPaths(entry.content).filter((path) => findListPattern(render, entry.content, path, listItemKeys(valueAt(entry.content, path))));
      const listKeys = new Set(listCandidates.map((path) => path.join(".")));

      // Images the owner can replace (#258), declared by a layout. An image's alt text belongs to it, not to the text fields.
      const declaredImages = entry.images ?? [];
      const editable = textPaths(entry.content, [], new Set([...listKeys, ...declaredImages.map((image) => image.alt)])).filter((path) => {
        const marker = sentinel(0);
        try {
          const probe = render(withStrings(entry.content, [path], () => marker));
          return probe.includes(marker) && probe.split(marker).join(escapeHtml(valueAt(entry.content, path))) === html;
        } catch {
          return false;
        }
      });
      const fields = editable.map((path) => {
        const key = path.join(".");
        return { key, ...fieldLabel(key), default: valueAt(entry.content, path) };
      });
      // With every text field as a placeholder, find each list's pattern again (so its parts carry those
      // placeholders too), then cut each list's region out of the page in favour of one list placeholder.
      let base = withStrings(entry.content, editable, (path) => sentinel(editable.indexOf(path)));
      // An image the layout always shows is a placeholder in its `<img>`; an optional one is a region, cut out below.
      declaredImages.forEach((image, index) => { if (!image.optional) base = withImagePlaceholders(base, image, index); });
      let template = render(base);
      /** The page with every placeholder, before any region is cut out; section offsets are measured in it. */
      const baseRender = template;
      const lists = [];
      const regions = [];
      const images = declaredImages.map((image, index) => {
        const slot = { key: image.key, group: "Images", label: image.label };
        if (!image.optional) {
          const src = imageSrcSentinel(index);
          const uses = template.split(src).length - 1;
          if (!uses || uses !== template.split(`src="${src}"`).length - 1) throw new Error(`The ${image.key} image on ${route} must be used only as an <img src>.`);
          return { ...slot, default: { src: valueAt(entry.content, image.src.split(".")), alt: valueAt(entry.content, image.alt.split(".")) } };
        }
        const region = findImageRegion(template, render(withImagePlaceholders(base, image, index)));
        if (!region.filled.includes(`src="${imageSrcSentinel(index)}"`)) throw new Error(`The optional ${image.key} image on ${route} does not render as an <img src>.`);
        regions.push({ start: region.start, end: template.length - region.endFromEnd, token: imageSentinel(index) });
        return { ...slot, default: null, filled: region.filled, empty: region.empty };
      });
      for (const path of listCandidates) {
        const key = path.join(".");
        const itemKeys = listItemKeys(valueAt(entry.content, path));
        const pattern = findListPattern(render, base, path, itemKeys);
        if (!pattern) throw new Error(`The ${key} list on ${route} stopped repeating cleanly once its text fields became placeholders.`);
        regions.push({ start: pattern.start, end: template.length - pattern.endFromEnd, token: listSentinel(lists.length) });
        lists.push({ key, ...fieldLabel(key), itemKeys, default: valueAt(entry.content, path), empty: pattern.empty, head: pattern.head, each: pattern.each, tail: pattern.tail });
      }
      regions.sort((a, b) => b.start - a.start);
      regions.forEach((region, i) => {
        const next = regions[i - 1];
        if (next && region.end > next.start) throw new Error(`Two editable regions overlap on ${route}.`);
        template = template.slice(0, region.start) + region.token + template.slice(region.end);
      });
      // Whole sections the owner can show, hide, and reorder (#258), declared by a layout. Each section's
      // markup in every place it appears (its navigation link, the section itself) becomes a part of its
      // own, and each run of parts one placeholder.
      const sectionSets = [];
      /** The content a new page of this layout shows: for a section layout, only the sections shown at first. */
      let shownContent = entry.content;
      if (entry.sections) {
        const { key, label, path: sectionsPath, name, shown = Infinity, group = "Sections", noun = "section" } = entry.sections;
        const all = valueAt(entry.content, sectionsPath.split("."));
        const inBase = valueAt(base, sectionsPath.split("."));
        const ids = all.map((section) => sectionId(entry.sections, section));
        if (new Set(ids).size !== ids.length || ids.some((id) => typeof id !== "string" || !id)) throw new Error(`Every section on ${route} needs its own id.`);
        const chunks = inBase.map((_section, index) => removedChunks(baseRender, render(withValue(base, sectionsPath, inBase.filter((_other, other) => other !== index)))));
        const regionCount = chunks[0]?.length;
        if (!regionCount || chunks.some((found) => found?.length !== regionCount)) throw new Error(`The sections on ${route} do not each render as the same whole elements.`);
        /** An offset in `baseRender` as an offset in `template`, now that the list and image regions before it are cut. */
        const inTemplate = (position) => {
          let shift = 0;
          for (const region of regions) {
            if (region.end <= position) shift += region.end - region.start - region.token.length;
            else if (region.start < position) throw new Error(`A section on ${route} starts or ends inside an editable region.`);
          }
          return position - shift;
        };
        const parts = all.map(() => []);
        for (let region = regionCount - 1; region >= 0; region -= 1) {
          chunks.forEach((found, index) => {
            if (index && chunks[index - 1][region].end !== found[region].start) throw new Error(`The sections on ${route} are not next to each other.`);
            parts[index][region] = template.slice(inTemplate(found[region].start), inTemplate(found[region].end));
          });
          template = template.slice(0, inTemplate(chunks[0][region].start)) + sectionSentinel(0, region) + template.slice(inTemplate(chunks.at(-1)[region].end));
        }
        sectionSets.push({
          key,
          group,
          label,
          noun,
          hiddenByDefault: ids.slice(shown),
          cards: all.map((section, index) => {
            const prefix = `${sectionsPath}.${index}.`;
            const nameField = `${prefix}${name}`;
            return { id: ids[index], name: section[name], ...(fields.some((field) => field.key === nameField) ? { nameField } : {}), prefix, parts: parts[index] };
          }),
        });
        shownContent = withValue(entry.content, sectionsPath, all.slice(0, shown));
      }
      const served = shownContent === entry.content ? html : render(shownContent);
      const shape = { fields, lists, images, sectionSets };
      if (fillTemplate(template, shape) !== served) throw new Error(`The editable template for ${route} does not reproduce the page.`);
      // Any arrangement of sections must give exactly what the component renders for those sections in that order.
      if (entry.sections) {
        const { key, path: sectionsPath } = entry.sections;
        const all = valueAt(entry.content, sectionsPath.split("."));
        const order = all.map((section) => sectionId(entry.sections, section)).reverse();
        for (const hidden of [[], [order[0], order.at(-2)]]) {
          const expected = render(withValue(entry.content, sectionsPath, [...all].reverse().filter((section) => !hidden.includes(sectionId(entry.sections, section)))));
          if (fillTemplate(template, shape, { [key]: { order, hidden } }) !== expected) throw new Error(`The section template for ${route} does not reproduce the page when sections are rearranged.`);
        }
      }
      // With an image chosen, the template must give exactly what the component renders for that image.
      declaredImages.forEach((image) => {
        const expected = render(withValue(withValue(shownContent, image.src, PROBE_IMAGE.src), image.alt, PROBE_IMAGE.alt));
        if (fillTemplate(template, shape, { [image.key]: PROBE_IMAGE }) !== expected) throw new Error(`The ${image.key} image template for ${route} does not reproduce the page.`);
      });
      pages.set(route, { html: served, template, fields, lists, ...(images.length ? { images } : {}), ...(sectionSets.length ? { sectionSets } : {}), ...(entry.layout ? { layout: entry.layout } : {}) });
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
