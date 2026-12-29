import assert from "node:assert/strict";
import { test } from "node:test";
import { privacyContent } from "../content/pages/privacy.ts";
import { siteSource } from "./site-page-source.mjs";

test("the privacy page shows every answer, and links to Google's controls and policy", async () => {
  const html = await siteSource("/privacy/");
  for (const { title } of [...privacyContent.summary.points, ...privacyContent.uses.items, ...privacyContent.sections]) assert.ok(html.includes(title), title);
  assert.ok(html.includes('href="https://myaccount.google.com/linkedapps"'));
  assert.ok(html.includes('href="https://developers.google.com/terms/api-services-user-data-policy"'));
});

test("the updates page links to the privacy page, as Google requires", async () => {
  assert.match(await siteSource("/updates/"), /<a href="\/privacy\/">Privacy<\/a>/);
});

test("the pages under /updates/ start with a link back to it", async () => {
  for (const path of ["/privacy/", "/updates/budget-tracker/"]) {
    const html = await siteSource(path);
    assert.match(html, /<p class="updates-back"><a href="\/updates\/"><svg aria-hidden="true".*?<\/svg>All updates<\/a>/, path);
    assert.ok(html.indexOf("updates-back") < html.indexOf("<h1"), path);
  }
});
