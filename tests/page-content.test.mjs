import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { escapeHtml, fieldLabel, fillTemplate, fillTemplateForEditing, pageStorageId, sentinel, usablePageValues, validatePageValues } from '../lib/page-content.ts';
import { PUBLISHED_PAGE_CACHE_MS, pageContentRequest, publishedPageText } from '../lib/page-content-server.ts';
import { SITE_CONFIG } from '../lib/site-config.mjs';

/**
 * Page text editing (#257): generated templates, validation, owner-only API,
 * draft and public separation, publish, restore, and public rendering.
 */

/** In-memory stand-in for the R2 bucket with etag-conditional writes. */
class Bucket {
  data = new Map(); version = 0;
  async put(key, value, options = {}) { const old = this.data.get(key); const cond = options.onlyIf; if (cond instanceof Headers ? cond.get('If-None-Match') === '*' && old : cond && old?.etag !== cond.etagMatches) return null; const etag = String(++this.version); this.data.set(key, { text: value, etag }); return { etag }; }
  async get(key) { const item = this.data.get(key); return item ? { etag: item.etag, json: async () => JSON.parse(item.text) } : null; }
  async list({ prefix }) { return { objects: [...this.data.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false }; }
}

const site = 'https://www.gemsforge.com';
const API = '/api/site-content/pages';
const owner = { 'oai-authenticated-user-id': 'owner-site-id', 'oai-authenticated-user-email': SITE_CONFIG.ownerEmails[0], Origin: site };
const other = { 'oai-authenticated-user-id': 'other', 'oai-authenticated-user-email': 'other@example.com', Origin: site };
const pages = JSON.parse(await readFile(new URL('../lib/static-pages.json', import.meta.url), 'utf8'));
const templates = JSON.parse(await readFile(new URL('../lib/page-templates.json', import.meta.url), 'utf8'));
const about = templates.pages.find((page) => page.route === '/about/');
const eyebrow = about.fields.find((field) => field.key === 'hero.eyebrow');

function call(env, path, { method = 'GET', body, headers = owner } = {}) {
  const init = { method, headers: { ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) } };
  if (body) init.body = JSON.stringify(body);
  return pageContentRequest(new Request(site + path, init), env);
}
async function save(env, values, route = '/about/') {
  const stored = await env.BUCKET.get(`site-content/pages/${pageStorageId(route)}/draft.json`);
  const baseSavedAt = stored ? (await stored.json()).savedAt : null;
  return call(env, `${API}?route=${encodeURIComponent(route)}`, { method: 'PUT', body: { values, baseSavedAt } });
}

test('every template filled with its defaults is the built page, byte for byte', () => {
  assert.ok(templates.pages.length >= 9);
  for (const [route, { page, template }] of Object.entries(templates.routes)) {
    const fields = templates.pages.find((item) => item.route === page).fields;
    assert.equal(fillTemplate(template, fields), pages[route], route);
  }
  // Retired routes redirect, so they are not offered.
  assert.equal(templates.routes['/contacts/'], undefined);
  assert.equal(templates.routes['/portfolio/'].page, '/');
});

test('links, images, and the contact address are never editable fields', () => {
  for (const page of templates.pages) {
    for (const field of page.fields) {
      assert.doesNotMatch(field.key, /(^|\.)(href|src|image|email|id|icon|cardOrder)(\.|$)/, `${page.route} ${field.key}`);
      assert.ok(field.group && field.label && field.default, `${page.route} ${field.key}`);
    }
  }
});

test('fillTemplate escapes text and ignores unknown values', () => {
  const fields = [{ key: 'a', group: 'G', label: 'A', default: 'Tom & Jerry' }];
  assert.equal(fillTemplate(`<p title="${sentinel(0)}">${sentinel(0)}</p>`, fields), '<p title="Tom &amp; Jerry">Tom &amp; Jerry</p>');
  assert.equal(fillTemplate(`<p>${sentinel(0)}</p>`, fields, { a: '<script>"x"\'' , b: 'ignored' }), '<p>&lt;script&gt;&quot;x&quot;&#x27;</p>');
  assert.equal(escapeHtml('a'), 'a');
});

test('the edit-mode preview marks page text but never markup inside tags or the title', () => {
  const fields = [{ key: 'a', group: 'G', label: 'A', default: 'Hi & bye' }];
  const html = fillTemplateForEditing(`<head><title>${sentinel(0)}</title><meta content="${sentinel(0)}"></head><h1>${sentinel(0)}</h1><img alt="${sentinel(0)}">`, fields);
  assert.equal(html, '<head><title>Hi &amp; bye</title><meta content="Hi &amp; bye"></head><h1><span data-page-field="a">Hi &amp; bye</span></h1><img alt="Hi &amp; bye">');
  // Raw-text elements never get markup, and the state resets once they close.
  const raw = fillTemplateForEditing(`<script type="application/ld+json">{"n":"${sentinel(0)}"}</script><style>/* ${sentinel(0)} */</style><textarea>${sentinel(0)}</textarea><p>${sentinel(0)}</p>`, fields);
  assert.equal(raw, '<script type="application/ld+json">{"n":"Hi &amp; bye"}</script><style>/* Hi &amp; bye */</style><textarea>Hi &amp; bye</textarea><p><span data-page-field="a">Hi &amp; bye</span></p>');
  // On every real page, removing the markers gives back the filled page exactly.
  for (const page of templates.pages) {
    const { template } = templates.routes[page.route];
    const edit = fillTemplateForEditing(template, page.fields).replace(/<span data-page-field="[^"]*">([^<]*)<\/span>/g, '$1');
    assert.equal(edit, fillTemplate(template, page.fields), page.route);
  }
});

test('validation stores only changed text and rejects bad input', () => {
  const ok = validatePageValues({ 'hero.eyebrow': 'New eyebrow', 'hero.heading.0': about.fields.find((f) => f.key === 'hero.heading.0').default }, about.fields);
  assert.deepEqual(ok, { ok: true, values: { 'hero.eyebrow': 'New eyebrow' } });
  const bad = validatePageValues({ 'hero.eyebrow': '', 'hero.heading.0': 'a\nb', 'person.paragraphs.0': 'x'.repeat(700), nope: 'x' }, about.fields);
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.errors.map((error) => error.field).sort(), ['hero.eyebrow', 'hero.heading.0', 'nope', 'person.paragraphs.0']);
  // Stored records drop fields the page no longer has instead of failing.
  // Edge spaces are kept, since split text such as the Projects heading depends on them.
  assert.deepEqual(validatePageValues({ 'hero.eyebrow': ' Spaced ' }, about.fields), { ok: true, values: { 'hero.eyebrow': ' Spaced ' } });
  assert.equal(validatePageValues({ 'hero.eyebrow': '   ' }, about.fields).ok, false);
  assert.deepEqual(validatePageValues({ gone: 'x' }, about.fields, { stored: true }), { ok: true, values: {} });
  assert.equal(validatePageValues([], about.fields).ok, false);
});

test('usable stored values keep valid edits and report the rest', () => {
  const { values, dropped } = usablePageValues({ 'hero.eyebrow': 'Kept', 'hero.heading.0': '', gone: 'x' }, about.fields);
  assert.deepEqual(values, { 'hero.eyebrow': 'Kept' });
  assert.deepEqual(dropped.map((error) => error.field), ['hero.heading.0']);
  assert.equal(usablePageValues(null, about.fields).dropped.length, 1);
});

test('field labels read as sections and positions', () => {
  assert.deepEqual(fieldLabel('hero.heading.1'), { group: 'Hero', label: 'Heading · 2' });
  assert.deepEqual(fieldLabel('meta.title'), { group: 'Search and sharing', label: 'Page title' });
  assert.deepEqual(fieldLabel('gridLabel'), { group: 'Page', label: 'Grid label' });
  assert.equal(pageStorageId('/'), 'home');
  assert.equal(pageStorageId('/work/enterprise-applications/'), 'work--enterprise-applications');
});

test('only the owner can use the API, and writes must be same-origin', async () => {
  const env = { BUCKET: new Bucket() };
  assert.equal((await call(env, API, { headers: {} })).status, 401);
  assert.equal((await call(env, API, { headers: other })).status, 403);
  const list = await (await call(env, API)).json();
  assert.ok(list.pages.some((page) => page.route === '/about/' && page.fieldCount === about.fields.length));
  assert.equal((await call(env, `${API}?route=/nope/`)).status, 404);
  const crossSite = await call(env, `${API}?route=/about/`, { method: 'PUT', headers: { ...owner, Origin: 'https://evil.example' }, body: { values: {}, baseSavedAt: null } });
  assert.equal(crossSite.status, 403);
  assert.equal((await call({}, API)).status, 503);
});

test('drafts stay private until published, then visitors see escaped text', async () => {
  const env = { BUCKET: new Bucket() };
  assert.equal(await publishedPageText(env, '/about/'), null);
  const saved = await (await save(env, { 'hero.eyebrow': 'Hello <World>' })).json();
  assert.equal(saved.draft.values['hero.eyebrow'], 'Hello <World>');
  assert.equal(await publishedPageText(env, '/about/'), null, 'drafts are never public');

  const editPreview = await (await call(env, `${API}/preview?route=/about/&source=draft&mode=edit`)).text();
  assert.match(editPreview, /<span data-page-field="hero\.eyebrow">Hello &lt;World&gt;<\/span>/);
  const preview = await call(env, `${API}/preview?route=/about/&source=draft`);
  assert.match(preview.headers.get('Content-Security-Policy'), /frame-ancestors 'self'/);
  assert.match(await preview.text(), /Hello &lt;World&gt;/);

  // Publishing a stale draft is refused.
  assert.equal((await call(env, `${API}/publish?route=/about/`, { method: 'POST', body: { savedAt: 'old' } })).status, 409);
  const published = await (await call(env, `${API}/publish?route=/about/`, { method: 'POST', body: { savedAt: saved.draft.savedAt } })).json();
  assert.ok(published.published.versionId);
  const html = await publishedPageText(env, '/about/');
  assert.equal(html, pages['/about/'].replace(`>${escapeHtml(eyebrow.default)}<`, '>Hello &lt;World&gt;<'));
  // Other pages are untouched.
  assert.equal(await publishedPageText(env, '/contact/'), null);

  // Publishing the same text again adds no version.
  const again = await (await call(env, `${API}/publish?route=/about/`, { method: 'POST', body: { savedAt: saved.draft.savedAt } })).json();
  assert.equal(again.unchanged, true);
});

test('the editor gets drafts without removed fields, but keeps invalid values to flag', async () => {
  const env = { BUCKET: new Bucket() };
  await env.BUCKET.put('site-content/pages/about/draft.json', JSON.stringify({ savedAt: '2026-12-09T00:00:00.000Z', values: { gone: 'old', 'hero.eyebrow': 'Fine', 'hero.heading.0': 'a\nb' } }));
  const { draft } = await (await call(env, `${API}?route=/about/`)).json();
  assert.deepEqual(draft.values, { 'hero.eyebrow': 'Fine', 'hero.heading.0': 'a\nb' });
});

test('a save from a stale editor is refused instead of overwriting', async () => {
  const env = { BUCKET: new Bucket() };
  await save(env, { 'hero.eyebrow': 'First' });
  const stale = await call(env, `${API}?route=/about/`, { method: 'PUT', body: { values: { 'hero.eyebrow': 'Second' }, baseSavedAt: null } });
  assert.equal(stale.status, 409);
  const invalid = await call(env, `${API}?route=/about/`, { method: 'PUT', body: { values: { 'hero.eyebrow': '' }, baseSavedAt: null } });
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).errors[0].field, 'hero.eyebrow');
});

test('restore republishes an earlier version and makes it the draft', async () => {
  const env = { BUCKET: new Bucket() };
  const publish = async (text) => {
    const { draft } = await (await save(env, { 'hero.eyebrow': text })).json();
    return (await (await call(env, `${API}/publish?route=/about/`, { method: 'POST', body: { savedAt: draft.savedAt } })).json()).published;
  };
  const first = await publish('One');
  await new Promise((resolve) => setTimeout(resolve, 5));
  await publish('Two');
  const state = await (await call(env, `${API}?route=/about/`)).json();
  assert.equal(state.versions.length, 2);
  const stored = await env.BUCKET.get('site-content/pages/about/draft.json');
  const restored = await (await call(env, `${API}/restore?route=/about/`, { method: 'POST', body: { versionId: first.versionId, baseSavedAt: (await stored.json()).savedAt } })).json();
  assert.equal(restored.published.restoredFrom, first.versionId);
  assert.equal(restored.draft.values['hero.eyebrow'], 'One');
  assert.match(await publishedPageText(env, '/about/'), />One</);
  assert.equal((await call(env, `${API}/restore?route=/about/`, { method: 'POST', body: { versionId: '../x', baseSavedAt: null } })).status, 400);
});

test('the homepage text also fills its /portfolio/ alias', async () => {
  const env = { BUCKET: new Bucket() };
  const home = templates.pages.find((page) => page.route === '/');
  const field = home.fields.find((item) => item.key === 'meta.description');
  const { draft } = await (await save(env, { [field.key]: 'A new description' }, '/')).json();
  await call(env, `${API}/publish?route=%2F`, { method: 'POST', body: { savedAt: draft.savedAt } });
  assert.match(await publishedPageText(env, '/'), /content="A new description"/);
  assert.match(await publishedPageText(env, '/portfolio/'), /content="A new description"/);
});

test('published text is cached briefly and storage failures serve the built page', async () => {
  const bucket = new Bucket();
  const env = { BUCKET: bucket };
  await bucket.put('site-content/pages/about/published.json', JSON.stringify({ versionId: 'v', publishedAt: new Date().toISOString(), values: { 'hero.eyebrow': 'Cached' } }));
  const now = Date.now();
  assert.match(await publishedPageText(env, '/about/', now), />Cached</);
  await bucket.put('site-content/pages/about/published.json', JSON.stringify({ versionId: 'v2', publishedAt: new Date().toISOString(), values: { 'hero.eyebrow': 'Fresh' } }));
  assert.match(await publishedPageText(env, '/about/', now + 1000), />Cached</);
  assert.match(await publishedPageText(env, '/about/', now + PUBLISHED_PAGE_CACHE_MS), />Fresh</);

  const broken = { BUCKET: { get: async () => { throw new Error('R2 down'); } } };
  assert.equal(await publishedPageText(broken, '/about/'), null);
  // Malformed stored text is ignored rather than served.
  const bad = new Bucket();
  await bad.put('site-content/pages/about/published.json', JSON.stringify({ values: { 'hero.eyebrow': 5 } }));
  assert.equal(await publishedPageText({ BUCKET: bad }, '/about/'), null);
  // One invalid value is skipped; the other published edits still show.
  const mixed = new Bucket();
  await mixed.put('site-content/pages/about/published.json', JSON.stringify({ values: { 'hero.eyebrow': 'Still shown', 'person.paragraphs.0': 'x'.repeat(700), gone: 'old field' } }));
  const warn = console.warn; const warned = []; console.warn = (...args) => warned.push(args);
  try {
    const html = await publishedPageText({ BUCKET: mixed }, '/about/');
    assert.match(html, />Still shown</);
    assert.doesNotMatch(html, /x{700}/);
    assert.equal(warned.length, 1);
  } finally { console.warn = warn; }
});
