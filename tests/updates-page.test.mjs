import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { updatesContent } from "../content/pages/updates.ts";
import { SITE_PAGE_DIRS, caseStudySourceFiles, compileCaseStudies, withRenderDir } from "../scripts/render-case-studies.mjs";
import { siteSource } from "./site-page-source.mjs";

/** Renders the page with other content, for states the published text isn't in. */
const renderWith = (content) => withRenderDir("updates-test", async (outDir) => {
  compileCaseStudies(await caseStudySourceFiles(SITE_PAGE_DIRS), outDir);
  const { UpdatesPage } = await import(pathToFileURL(path.join(outDir, "components/pages/updates.js")).href);
  return renderToStaticMarkup(createElement(UpdatesPage, { content, projects: {} }));
});
const [tracker] = updatesContent.products;

test("the updates page shows the tracker's version, steps and changes at its own address", async () => {
  const html = await siteSource("/updates/");
  // Trackers link to #budget-tracker from their menu, so the id must stay.
  assert.match(html, /<section[^>]* id="budget-tracker"/);
  assert.ok(html.includes(`<strong>${tracker.release.version}</strong>`));
  assert.equal(html.match(/class="updates-step-picture"/g).length, tracker.steps.items.length);
  const images = [tracker.image, tracker.changes.image, ...tracker.steps.items.map((step) => step.image)];
  for (const { src } of images) assert.ok(existsSync(new URL(`../static-source${src}`, import.meta.url)), src);
  for (const { title } of tracker.changes.items) assert.ok(html.includes(title), title);
});

test("the update button appears only with an installer link", async () => {
  const withLink = (href) => ({ ...updatesContent, products: [{ ...tracker, installer: { ...tracker.installer, href } }] });
  const closed = await renderWith(withLink(null));
  assert.ok(!closed.includes(tracker.installer.label));
  assert.ok(closed.includes(tracker.installer.closed));
  const open = await renderWith(withLink("https://example.com/install"));
  assert.match(open, /<a class="button" href="https:\/\/example\.com\/install" target="_blank" rel="noopener">Update my tracker<\/a>/);
  assert.ok(!open.includes(tracker.installer.closed));
});

test("a second product gets its own section and a link to jump to it", async () => {
  assert.ok(!(await siteSource("/updates/")).includes("updates-jump"));
  const html = await renderWith({ ...updatesContent, products: [tracker, { ...tracker, id: "sample-product", name: "Sample Product" }] });
  assert.match(html, /<a class="rd-chip" href="#sample-product">Sample Product<\/a>/);
  assert.match(html, /<section[^>]* id="sample-product"/);
});
