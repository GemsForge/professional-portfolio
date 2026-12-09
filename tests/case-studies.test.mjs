import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { PROJECTS } from "../scripts/project-catalog.mts";

/**
 * Case study pages are React components rendered to static HTML at build
 * time (#132). These checks keep the components as the single source: no HTML
 * templates remain, no raw HTML injection is used, and every page reflects the
 * project catalog.
 */
const pages = JSON.parse(await readFile("lib/static-pages.json", "utf8"));
const registry = await readFile("components/case-studies/index.ts", "utf8");
const componentFiles = (await readdir("components/case-studies")).filter((name) => /\.tsx?$/.test(name));

test("every catalog project has a registered case study component and generated page", () => {
  for (const slug of Object.keys(PROJECTS)) {
    assert.match(registry, new RegExp(`"?${slug}"?: \\w+CaseStudy`), `missing case study registration: ${slug}`);
    assert.ok(pages[`/portfolio/projects/${slug}/`], `missing generated page: ${slug}`);
  }
});

test("static-source keeps no case study HTML templates", async () => {
  const entries = await readdir("static-source/portfolio/projects", { withFileTypes: true });
  assert.deepEqual(entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name), []);
});

test("case study components render body content without raw HTML injection", async () => {
  for (const name of componentFiles) {
    const source = await readFile(`components/case-studies/${name}`, "utf8");
    assert.doesNotMatch(source, /dangerouslySetInnerHTML/, `${name} injects raw HTML`);
  }
});

test("generated case studies carry catalog content and the shared shell", () => {
  for (const project of Object.values(PROJECTS)) {
    const html = pages[`/portfolio/projects/${project.slug}/`];
    assert.ok(html.startsWith("<!doctype html>"), `${project.slug} is not a complete document`);
    assert.ok(html.includes(`<title>${project.name} · Diamond Brown</title>`), `${project.slug} title`);
    assert.ok(html.includes(`<h1>${project.name}</h1>`), `${project.slug} heading`);
    assert.ok(html.includes(project.preTitle.replace(/&/g, "&amp;")), `${project.slug} pre-title`);
    assert.match(html, /<body class="rd">/);
    assert.match(html, /<div class="rd-topbar">/);
    assert.equal((html.match(/<header/g) ?? []).length, 1, `${project.slug} renders one header`);
    assert.match(html, new RegExp(`<section data-project-gallery="${project.slug}" hidden(?:="")?></section><nav class="next-project"`));
    assert.match(html, /<script src="\/assets\/gallery\.js" defer(?:="")?><\/script>/);
    // React 19 would otherwise hoist a preload for every eager image.
    assert.doesNotMatch(html, /rel="preload" as="image"/);
    assert.doesNotMatch(html, /data-dependency-group=/, `${project.slug} left a dependency slot unrendered`);
  }
});

/* Content files (#136): page text lives in content/case-studies/, not in components. */
const { parseInline } = await import("../components/case-studies/inline-markup.ts");

test("inline markup parses formatting and links without HTML", () => {
  assert.deepEqual(parseInline("Plain text"), ["Plain text"]);
  assert.deepEqual(parseInline("A **bold *nested* word** and `code`"), [
    "A ",
    { kind: "strong", children: ["bold ", { kind: "em", children: ["nested"] }, " word"] },
    " and ",
    { kind: "code", text: "code" },
  ]);
  assert.deepEqual(parseInline("[Docs](https://example.com new-tab) and [home](/)"), [
    { kind: "link", href: "https://example.com", newTab: true, children: ["Docs"] },
    " and ",
    { kind: "link", href: "/", newTab: false, children: ["home"] },
  ]);
  assert.deepEqual(parseInline("A literal \\* star"), ["A literal * star"]);
});

test("inline markup rejects unclosed markers so bad content fails the build", () => {
  for (const bad of ["**open", "*open", "`open", "[label](", "[label](/x unknown)"]) {
    assert.throws(() => parseInline(bad), undefined, bad);
  }
});

test("every case study has a content file and components hold no page prose", async () => {
  for (const slug of Object.keys(PROJECTS)) {
    const content = await readFile(`content/case-studies/${slug}.ts`, "utf8");
    assert.match(content, /export const \w+Content: \w+Content = \{/, `${slug} content export`);
    assert.doesNotMatch(content, /<\/?(p|strong|em|a|code|div|span)\b/, `${slug} content contains raw HTML`);
    const component = await readFile(`components/case-studies/${slug}.tsx`, "utf8");
    assert.match(component, new RegExp(`from "\\.\\./\\.\\./content/case-studies/${slug}\\.ts"`), `${slug} reads its content file`);
    assert.doesNotMatch(component, /<p>[A-Z][^<{]{20,}/, `${slug} component still hard-codes a paragraph`);
  }
});

test("the build's case study compile step rejects mistyped content with its location", async () => {
  const { mkdir, mkdtemp, rm, writeFile } = await import("node:fs/promises");
  const path = await import("node:path");
  const { compileCaseStudies } = await import("../scripts/render-case-studies.mjs");
  // Inside the repo so the relative import resolves like a real content file's.
  await mkdir("node_modules/.cache", { recursive: true });
  const dir = await mkdtemp(path.resolve("node_modules/.cache/case-study-content-"));
  const types = path.relative(dir, path.resolve("content/case-studies/types.ts"));
  const write = async (name, block) => {
    const file = path.join(dir, name);
    await writeFile(file, `import type { CaseStudyContent } from ${JSON.stringify(types)};\nexport const content: CaseStudyContent = { description: "", sections: [{ id: "a", title: "A", blocks: [${block}] }] };\n`);
    return file;
  };
  try {
    // A valid file type-checks; a misspelled block type fails instead of rendering nothing.
    compileCaseStudies([await write("valid.ts", '"A paragraph."')]);
    const bad = await write("bad.ts", '{ type: "paragrph", text: "lost" }');
    assert.throws(() => compileCaseStudies([bad]), /bad\.ts\(\d+,\d+\): error TS2820/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

/**
 * Regression for #246: renders used fixed folders under node_modules/.cache/ and started by deleting them, so
 * the parallel `node --test` processes could delete modules another render was importing (staging CI, ENOENT on
 * product-showcase.js). Every render now compiles into a folder of its own and removes only that folder.
 */
test("concurrent renders keep their own compiled modules and clean them up", async () => {
  const { access, writeFile } = await import("node:fs/promises");
  const path = await import("node:path");
  const { withRenderDir } = await import("../scripts/render-case-studies.mjs");
  const exists = (file) => access(file).then(() => true, () => false);
  // Render A writes a module, then waits until render B has finished and cleaned up before reading it back.
  let finishB;
  const bDone = new Promise((resolve) => { finishB = resolve; });
  const dirs = [];
  const renderA = withRenderDir("case-studies", async (dir) => {
    dirs.push(dir);
    await writeFile(path.join(dir, "module.js"), "export default 'a';\n");
    await bDone;
    assert.ok(await exists(path.join(dir, "module.js")), "render B removed render A's module");
    return "a";
  });
  const renderB = withRenderDir("case-studies", async (dir) => {
    dirs.push(dir);
    return "b";
  }).finally(finishB);
  assert.deepEqual(await Promise.all([renderA, renderB]), ["a", "b"]);
  assert.notEqual(dirs[0], dirs[1], "each render gets its own folder");
  for (const dir of dirs) {
    assert.equal(path.dirname(dir), path.resolve("node_modules/.cache"), "folders stay where react resolves");
    assert.equal(await exists(dir), false, `${dir} was not removed`);
  }
  // A failing render still removes its folder.
  let failedDir;
  await assert.rejects(withRenderDir("products", async (dir) => { failedDir = dir; throw new Error("boom"); }), /boom/);
  assert.equal(await exists(failedDir), false, "a failed render left its folder behind");
});

test("case study and product renders running at the same time delete only their own folders and match each other", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const { syncBuiltinESMExports } = await import("node:module");
  const { renderCaseStudyPages, renderProductMarkup } = await import("../scripts/render-case-studies.mjs");
  // Record what the renderers create and delete; syncBuiltinESMExports makes their `node:fs/promises` imports see it.
  const { mkdtemp, rm } = fs.promises;
  const created = [];
  const removed = [];
  fs.promises.mkdtemp = async (...args) => { const dir = await mkdtemp(...args); created.push(dir); return dir; };
  fs.promises.rm = async (target, ...args) => { removed.push(path.resolve(target)); return rm(target, ...args); };
  syncBuiltinESMExports();
  let results;
  try {
    const slugs = Object.keys(PROJECTS);
    // Two of each render interleave at every await, as the parallel test processes did in CI.
    results = await Promise.all([
      renderCaseStudyPages(PROJECTS), renderCaseStudyPages(PROJECTS), renderProductMarkup(slugs), renderProductMarkup(slugs),
    ]);
  } finally {
    Object.assign(fs.promises, { mkdtemp, rm });
    syncBuiltinESMExports();
  }
  // Before #246 every render deleted the shared node_modules/.cache/case-studies or products folder.
  assert.equal(created.length, 4, "each render compiles into a folder of its own");
  assert.equal(new Set(created).size, 4);
  assert.deepEqual([...removed].sort(), [...created].sort(), "renders delete exactly the folders they created");
  const [pagesA, pagesB, productsA, productsB] = results;
  assert.deepEqual(pagesA, pagesB);
  assert.deepEqual(productsA, productsB);
  assert.deepEqual([...pagesA.keys()].sort(), Object.keys(PROJECTS).map((slug) => `/portfolio/projects/${slug}/`).sort());
});
