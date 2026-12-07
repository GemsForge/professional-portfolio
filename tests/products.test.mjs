import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PROJECTS, renderProjectCard } from "../scripts/project-catalog.mts";
import { renderProductMarkup } from "../scripts/render-case-studies.mjs";

/**
 * Shipped & Selling (#153): products come from content/products/, render as a
 * separate Projects page section and a card badge, and purchase links open
 * safely. Fixtures below are test data only, not real products.
 */
const slugs = Object.keys(PROJECTS);
const sample = {
  slug: "shortcut-kit",
  name: "Shortcut Kit",
  pitch: "Ready-made Apple Shortcuts for logging habits to Notion.",
  platform: "Gumroad",
  launched: "2026-03",
  priceModel: "One-time purchase",
  purchaseUrl: "https://example.com/shortcut-kit",
  projectSlug: "hair-log",
  proof: { kind: "rating", text: "4.8 average" },
};
const pages = JSON.parse(await readFile("lib/static-pages.json", "utf8"));

test("a product renders as its own section with every required fact and a safe purchase link", async () => {
  const { showcase } = await renderProductMarkup(slugs, [sample]);
  assert.match(showcase, /<section class="rd-products" aria-labelledby="products-heading">/);
  assert.match(showcase, /<h3 id="product-shortcut-kit">Shortcut Kit<\/h3>/);
  assert.match(showcase, /Ready-made Apple Shortcuts/);
  assert.match(showcase, /<dt>Platform<\/dt><dd>Gumroad<\/dd>/);
  assert.match(showcase, /<dt>Launched<\/dt><dd>March 2026<\/dd>/);
  assert.match(showcase, /<dt>Pricing<\/dt><dd>One-time purchase<\/dd>/);
  assert.match(showcase, /Rating:<\/span> 4.8 average/);
  const link = showcase.match(/<a [^>]*href="https:\/\/example.com\/shortcut-kit"[^>]*>(.*?)<\/a>/);
  assert.ok(link, "purchase link");
  assert.match(link[0], /target="_blank"/);
  assert.match(link[0], /rel="noopener noreferrer"/);
  assert.match(link[1], /Get Shortcut Kit on Gumroad<span class="visually-hidden"> \(opens in a new tab\)<\/span>/, "descriptive accessible name");
});

test("a linked project card gets a badge whose accessible name names the product", async () => {
  const { badges } = await renderProductMarkup(slugs, [sample]);
  const badge = badges.get("hair-log");
  assert.equal(badge, '<span class="rd-for-sale" role="note" aria-label="Shortcut Kit: live product, for sale">Live · For sale</span>');
  assert.match(renderProjectCard(PROJECTS["hair-log"], badge), /<div class="rd-post-body"><span class="rd-for-sale"/);
  assert.doesNotMatch(renderProjectCard(PROJECTS["dev-wiki"]), /rd-for-sale/, "other projects stay unmarked");
});

test("invalid products stop the build with every problem listed", async () => {
  const bad = { ...sample, slug: "Bad Slug", pitch: "", launched: "2026-13", purchaseUrl: "http://example.com", projectSlug: "nope" };
  await assert.rejects(renderProductMarkup(slugs, [bad, { ...sample, purchaseUrl: "javascript:alert(1)" }, sample]), (error) => {
    for (const text of ["slug must be lowercase", "pitch is required", "launched must be YYYY-MM", "purchaseUrl must be an https:// address", 'projectSlug "nope"', "shortcut-kit: slug is used twice"]) {
      assert.match(error.message, new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    }
    return true;
  });
});

test("with no products listed, the Projects page shows no section and no badges", async () => {
  const { showcase, badges } = await renderProductMarkup(slugs);
  assert.equal(showcase, "");
  assert.equal(badges.size, 0);
  const page = pages["/portfolio/projects/"];
  assert.doesNotMatch(page, /<!--products-->|rd-products|rd-for-sale/);
  assert.match(page, /<section class="rd-grid-section" aria-label="All projects">/);
});

test("product components follow the static rendering rules", async () => {
  const source = await readFile("components/products/product-showcase.tsx", "utf8");
  assert.doesNotMatch(source, /dangerouslySetInnerHTML/);
  assert.doesNotMatch(source, /from "(?!\.)(?!react)/, "imports only react and relative modules");
});
