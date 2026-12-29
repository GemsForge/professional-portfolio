import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { aiWorkspaceContent as workspace, budgetTrackerContent as tracker, updatesContent } from "../content/pages/updates.ts";
import { SITE_PAGE_DIRS, caseStudySourceFiles, compileCaseStudies, withRenderDir } from "../scripts/render-case-studies.mjs";
import { siteSource } from "./site-page-source.mjs";

/** Renders a page with other content, for states the published text isn't in. */
const renderWith = (component, content) => withRenderDir("updates-test", async (outDir) => {
  compileCaseStudies(await caseStudySourceFiles(SITE_PAGE_DIRS), outDir);
  const pages = await import(pathToFileURL(path.join(outDir, "components/pages/updates.js")).href);
  return renderToStaticMarkup(createElement(pages[component], { content, projects: {} }));
});

test("the landing page gives every product a card that opens its page, and lists the latest versions", async () => {
  const html = await siteSource("/updates/");
  // Trackers link to #budget-tracker from their menu, so the id must stay.
  assert.match(html, /<article id="budget-tracker"/);
  for (const { release, link } of updatesContent.products) {
    assert.ok(html.includes(`<strong>${release.version}</strong>`));
    assert.ok(html.includes(`<a class="button" href="${link.href}">`));
    assert.ok(await siteSource(link.href), link.href);
  }
  for (const { title, version } of updatesContent.latest.items) assert.ok(html.includes(title) && html.includes(version), title);
  const dates = updatesContent.latest.items.map(({ date }) => Date.parse(date));
  assert.deepEqual(dates, [...dates].sort((a, b) => b - a), "newest first");
  for (const { name, release } of updatesContent.products) {
    assert.equal(updatesContent.latest.items.find(({ version }) => version.startsWith(name)).version, `${name} ${release.version}`);
  }
});

test("the landing page shows the newest five updates and keeps older ones behind a button", async () => {
  const { latest } = updatesContent;
  const [item] = latest.items;
  const withItems = (count) => renderWith("UpdatesPage", { ...updatesContent, latest: { ...latest, items: Array.from({ length: count }, (_, n) => ({ ...item, title: `Update ${n + 1}.` })) } });
  const [shown, older] = (await withItems(7)).split('<details class="updates-older">');
  assert.ok(shown.includes("Update 5.") && !shown.includes("Update 6."));
  assert.ok(older.includes(`<summary><span>${latest.more}</span><span>${latest.less}</span></summary>`));
  assert.ok(older.includes("Update 6.") && older.includes("Update 7."));
  assert.ok(!(await withItems(5)).includes("<details"));
});

test("the landing page says why the installer asks for Google access, and links to the privacy policy", async () => {
  const html = await siteSource("/updates/");
  const { heading, text, points, link } = updatesContent.access;
  // Google looks for the app's name and its reason on this page.
  assert.match(text, /GemsForge Updates/);
  // Both permissions on Google's screen, and how far the first one reaches.
  assert.match(text, /changing Apps Script projects, and connecting to a service/);
  assert.match(points.map((point) => point.text).join(" "), /no permission to open your spreadsheet.*covers all your Apps Script projects/);
  for (const words of [heading, text, ...points.flatMap((point) => [point.title, point.text])]) assert.ok(html.includes(words), words);
  assert.equal(link.href, "/privacy/");
  assert.ok(html.includes(`<a href="${link.href}">${link.label}</a>`));
});

test("the tracker's page shows its version, steps and changes, and links back", async () => {
  const html = await siteSource("/updates/budget-tracker/");
  assert.ok(html.includes(`<strong>${tracker.release.version}</strong>`));
  assert.match(html, /<a href="\/updates\/"><svg.*?<\/svg>All updates<\/a>/);
  assert.equal(html.match(/class="updates-step-picture"/g).length, tracker.steps.items.length + 1);
  // The installer fails until this setting is on, so it comes before the steps.
  const { setup } = tracker.steps;
  const link = html.indexOf(`<a href="${setup.link.href}" target="_blank" rel="noopener">`);
  assert.ok(link > 0 && link < html.indexOf('class="updates-steps"'));
  assert.ok(html.includes(setup.label));
  // With several accounts signed in, the installer can open as the wrong one, so this is read first.
  const tip = html.indexOf(tracker.steps.tip.text);
  assert.ok(tip > 0 && tip < html.indexOf(setup.label));
  const images = [tracker.image, tracker.changes.image, tracker.steps.setup.image, ...tracker.steps.items.map((step) => step.image)];
  for (const { src } of images) assert.ok(existsSync(new URL(`../static-source${src}`, import.meta.url)), src);
  for (const { title } of tracker.changes.items) assert.ok(html.includes(title), title);
});

test("the AI Workspace page shows its version, steps and changes, without the tracker's Google parts", async () => {
  const html = await siteSource("/updates/ai-workspace/");
  assert.ok(html.includes(`<strong>${workspace.release.version}</strong>`));
  assert.equal(html.match(/class="updates-step-picture"/g).length, workspace.steps.items.length);
  assert.ok(html.includes(workspace.steps.extra.text));
  assert.ok(!html.includes(workspace.installer.closed) && !html.includes(workspace.steps.closed));
  // The step that tells clients which version to look for must match the newest one.
  assert.ok(workspace.steps.items.at(-1).text.includes(workspace.release.version));
  const images = [workspace.image, workspace.changes.image, ...workspace.steps.items.map((step) => step.image)];
  for (const { src } of images) assert.ok(existsSync(new URL(`../static-source${src}`, import.meta.url)), src);
  for (const { title } of workspace.changes.items) assert.ok(html.includes(title), title);
  // The privacy policy covers only the tracker's installer, so this page must not present it as its own.
  assert.ok(!html.includes('href="/privacy/"'));
  assert.ok(!html.includes('class="updates-setup"'));
});

test("the AI Workspace downloads are the installers of the version on the page", async () => {
  const html = await siteSource("/updates/ai-workspace/");
  const { downloads } = workspace.installer;
  // How each kind of installer starts: a Windows program and a Mac package.
  const starts = { ".exe": "MZ", ".pkg": "xar!" };
  assert.deepEqual(downloads.map(({ href }) => path.extname(href)).sort(), Object.keys(starts).sort());
  for (const { label, href } of downloads) {
    assert.ok(href.startsWith(`/downloads/ai-workspace/${workspace.release.version}/`), href);
    assert.match(html, new RegExp(`<a class="button" href="${href}" download="">${label}</a>`));
    const file = readFileSync(new URL(`../public${href}`, import.meta.url));
    assert.ok(file.toString("latin1").startsWith(starts[path.extname(href)]), href);
    assert.ok(file.length < 25 * 1024 * 1024, "Cloudflare serves files up to 25 MiB");
  }
});

test("the update button appears only with an installer link", async () => {
  const withLink = (href) => ({ ...tracker, installer: { ...tracker.installer, href } });
  const closed = await renderWith("ProductUpdatePage", withLink(null));
  assert.ok(!closed.includes(tracker.installer.label));
  assert.ok(closed.includes(tracker.installer.closed));
  // Without the installer the steps can't be followed yet, so the page says so before the first one.
  const note = closed.indexOf(tracker.steps.closed);
  assert.ok(note > closed.indexOf(tracker.steps.heading) && note < closed.indexOf(tracker.steps.setup.label));
  const open = await renderWith("ProductUpdatePage", withLink("https://example.com/install"));
  assert.match(open, /<a class="button" href="https:\/\/example\.com\/install" target="_blank" rel="noopener">Update my tracker<\/a>/);
  assert.ok(!open.includes(tracker.installer.closed));
  assert.ok(!open.includes(tracker.steps.closed));
});
