import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { pageComponentGroups, replacePageComponent, componentSectionVisibility, IMAGE_ATTRIBUTE, PAGE_LIST_MAX, fillImageForEditing, fillSectionsForEditing, hiddenSectionPrefixes, layoutPrefix, layoutTemplate, cardArrangement, cardSetSentinel, cardsHtml, escapeHtml, fieldLabel, fillListForEditing, fillTemplate, fillTemplateForEditing, itemSentinel, listSentinel, pageStorageId, sameListItems, samePageValues, sentinel, usablePageValues, validatePageValues } from '../lib/page-content.ts';
import { PUBLISHED_PAGE_CACHE_MS, homepageWithCreatedProjects, isStoredPageRoute, pageContentRequest, createdProjectCard, publishedCreatedPages, publishedPageText, storedPageResponse } from '../lib/page-content-server.ts';
import { SITE_CONFIG } from '../lib/site-config.mjs';
import { PROJECT_FOCUS_LABELS, renderProjectCard } from '../scripts/project-catalog.mts';

/**
 * Page text editing (#257); editable lists, project card order, and pages
 * created from layouts (#258): generated templates,
 * validation, owner-only API, draft and public separation, publish, restore,
 * and public rendering.
 */

/** In-memory stand-in for the R2 bucket with etag-conditional writes. */
class Bucket {
  data = new Map(); version = 0;
  async put(key, value, options = {}) { const old = this.data.get(key); const cond = options.onlyIf; if (cond instanceof Headers ? cond.get('If-None-Match') === '*' && old : cond && old?.etag !== cond.etagMatches) return null; const etag = String(++this.version); this.data.set(key, { text: value, etag }); return { etag }; }
  async get(key) { const item = this.data.get(key); return item ? { etag: item.etag, json: async () => JSON.parse(item.text) } : null; }
  async delete(keys) { for (const key of [keys].flat()) this.data.delete(key); }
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
    assert.equal(fillTemplate(template, templates.pages.find((item) => item.route === page)), pages[route], route);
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
  const fields = { fields: [{ key: 'a', group: 'G', label: 'A', default: 'Tom & Jerry' }], lists: [] };
  assert.equal(fillTemplate(`<p title="${sentinel(0)}">${sentinel(0)}</p>`, fields), '<p title="Tom &amp; Jerry">Tom &amp; Jerry</p>');
  assert.equal(fillTemplate(`<p>${sentinel(0)}</p>`, fields, { a: '<script>"x"\'' , b: 'ignored' }), '<p>&lt;script&gt;&quot;x&quot;&#x27;</p>');
  assert.equal(escapeHtml('a'), 'a');
});

test('the edit-mode preview marks page text but never markup inside tags or the title', () => {
  const fields = { fields: [{ key: 'a', group: 'G', label: 'A', default: 'Hi & bye' }], lists: [] };
  const html = fillTemplateForEditing(`<head><title>${sentinel(0)}</title><meta content="${sentinel(0)}"></head><h1>${sentinel(0)}</h1><img alt="${sentinel(0)}">`, fields);
  assert.equal(html, '<head><title>Hi &amp; bye</title><meta content="Hi &amp; bye"></head><h1><span data-page-field="a">Hi &amp; bye</span></h1><img alt="Hi &amp; bye">');
  // Raw-text elements never get markup, and the state resets once they close.
  const raw = fillTemplateForEditing(`<script type="application/ld+json">{"n":"${sentinel(0)}"}</script><style>/* ${sentinel(0)} */</style><textarea>${sentinel(0)}</textarea><p>${sentinel(0)}</p>`, fields);
  assert.equal(raw, '<script type="application/ld+json">{"n":"Hi &amp; bye"}</script><style>/* Hi &amp; bye */</style><textarea>Hi &amp; bye</textarea><p><span data-page-field="a">Hi &amp; bye</span></p>');
  // On every real page, removing the markers gives back the filled page exactly.
  for (const page of templates.pages) {
    const { template } = templates.routes[page.route];
    const edit = fillTemplateForEditing(template, page)
      .replace(/<span data-page-field="[^"]*"(?: data-page-item="\d+" data-page-sub="[^"]*")?>([^<]*)<\/span>/g, '$1')
      .replace(/<!--\/?page-list:[^>]*-->/g, '');
    assert.equal(edit, fillTemplate(template, page), page.route);
  }
});

test('validation stores only changed text and rejects bad input', () => {
  const ok = validatePageValues({ 'hero.eyebrow': 'New eyebrow', 'person.eyebrow': about.fields.find((f) => f.key === 'person.eyebrow').default }, about);
  assert.deepEqual(ok, { ok: true, values: { 'hero.eyebrow': 'New eyebrow' } });
  const bad = validatePageValues({ 'hero.eyebrow': '', 'person.eyebrow': 'a\nb', 'meta.description': 'x'.repeat(700), nope: 'x' }, about);
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.errors.map((error) => error.field).sort(), ['hero.eyebrow', 'meta.description', 'nope', 'person.eyebrow']);
  // Stored records drop fields the page no longer has instead of failing.
  // Edge spaces are kept, since split text such as the Projects heading depends on them.
  assert.deepEqual(validatePageValues({ 'hero.eyebrow': ' Spaced ' }, about), { ok: true, values: { 'hero.eyebrow': ' Spaced ' } });
  assert.equal(validatePageValues({ 'hero.eyebrow': '   ' }, about).ok, false);
  assert.deepEqual(validatePageValues({ gone: 'x' }, about, { stored: true }), { ok: true, values: {} });
  assert.equal(validatePageValues([], about).ok, false);
});

test('usable stored values keep valid edits and report the rest', () => {
  const { values, dropped } = usablePageValues({ 'hero.eyebrow': 'Kept', 'person.eyebrow': '', gone: 'x' }, about);
  assert.deepEqual(values, { 'hero.eyebrow': 'Kept' });
  assert.deepEqual(dropped.map((error) => error.field), ['person.eyebrow']);
  assert.equal(usablePageValues(null, about).dropped.length, 1);
});

/** A page with one plain list (`tags`) and one card list (`cards`), as the build would describe them. */
const listPage = {
  fields: [{ key: 'label', group: 'G', label: 'Label', default: 'Tags' }],
  lists: [
    { key: 'tags', group: 'G', label: 'Tags', itemKeys: [''], default: ['One', 'Two'], empty: '', head: `<li>${itemSentinel('')}</li>`, each: `<li>${itemSentinel('')}</li>`, tail: '' },
    { key: 'cards', group: 'G', label: 'Cards', itemKeys: ['title', 'text'], default: [{ title: 'T', text: 'X' }], empty: '<p>None</p>', head: `<h3>${itemSentinel('title')}</h3><p>${itemSentinel('text')}</p>`, each: `<hr/><h3>${itemSentinel('title')}</h3><p>${itemSentinel('text')}</p>`, tail: '' },
  ],
};
const listTemplate = `<ul aria-label="${sentinel(0)}">${listSentinel(0)}</ul><div>${listSentinel(1)}</div>`;

test('every generated list is plain text or text cards, apart from the page fields', () => {
  const lists = templates.pages.flatMap((page) => page.lists.map((list) => ({ page, list })));
  assert.ok(lists.length >= 10);
  for (const { page, list } of lists) {
    const where = `${page.route} ${list.key}`;
    assert.ok(list.group && list.label && list.default.length, where);
    assert.doesNotMatch(list.key, /(^|\.)(href|src|image|email|id|icon|cardOrder)(\.|$)/, where);
    // A list's strings are edited as items, never also as separate fields.
    assert.ok(!page.fields.some((field) => field.key.startsWith(`${list.key}.`)), where);
    for (const item of list.default) {
      if (list.itemKeys.length === 1 && list.itemKeys[0] === '') assert.equal(typeof item, 'string', where);
      else assert.deepEqual(Object.keys(item).sort(), [...list.itemKeys].sort(), where);
    }
    // The region the editor redraws holds whole elements only, for any number of items: markup
    // that merely follows the list stays in the page template.
    for (const items of [[], list.default.slice(0, 1), list.default]) {
      const region = fillListForEditing(list, items, page, {});
      const opened = (region.match(/<(?!\/|!--|br\b|hr\b|img\b)[a-z]/g) ?? []).length;
      assert.equal(opened, (region.match(/<\//g) ?? []).length, `${where} with ${items.length} items`);
    }
    // An emptied list leaves no wrapper behind (#258: the row is not rendered).
    if (list.head.startsWith('<') && !list.each.startsWith('<br')) assert.equal(list.empty, '', where);
    assert.match(list.head + list.each, //, where);
  }
});

test('lists fill with any number of items, in order, escaped', () => {
  assert.equal(fillTemplate(listTemplate, listPage), '<ul aria-label="Tags"><li>One</li><li>Two</li></ul><div><h3>T</h3><p>X</p></div>');
  const html = fillTemplate(listTemplate, listPage, {
    tags: ['Two', '<b>', 'One'],
    cards: [{ title: 'A', text: '1' }, { title: 'B & C', text: '2' }],
  });
  assert.equal(html, '<ul aria-label="Tags"><li>Two</li><li>&lt;b&gt;</li><li>One</li></ul><div><h3>A</h3><p>1</p><hr/><h3>B &amp; C</h3><p>2</p></div>');
  // No items: the list's empty form, which may differ from an empty run of items.
  assert.equal(fillTemplate(listTemplate, listPage, { tags: [], cards: [] }), '<ul aria-label="Tags"></ul><div><p>None</p></div>');
  // A value of the wrong kind for its key falls back to the default.
  assert.equal(fillTemplate(listTemplate, listPage, { tags: 'x', label: ['y'] }), fillTemplate(listTemplate, listPage));
});

test('the edit-mode preview marks list items and wraps each list so it can be redrawn', () => {
  const values = { tags: ['A', 'B & C'] };
  const html = fillTemplateForEditing(listTemplate, listPage, values);
  const tags = '<li><span data-page-field="tags" data-page-item="0" data-page-sub="">A</span></li><li><span data-page-field="tags" data-page-item="1" data-page-sub="">B &amp; C</span></li>';
  const cards = '<h3><span data-page-field="cards" data-page-item="0" data-page-sub="title">T</span></h3><p><span data-page-field="cards" data-page-item="0" data-page-sub="text">X</span></p>';
  assert.equal(html, `<ul aria-label="Tags"><!--page-list:tags-->${tags}<!--/page-list:tags--></ul><div><!--page-list:cards-->${cards}<!--/page-list:cards--></div>`);
  // Redrawing one list gives exactly what sits between its comments.
  assert.equal(fillListForEditing(listPage.lists[0], values.tags, listPage, values), tags);
  assert.equal(fillListForEditing(listPage.lists[1], [], listPage, values), '<p>None</p>');
  // On a real page too, for a list with one more item than built in.
  const projects = templates.pages.find((page) => page.route === '/portfolio/projects/');
  const chips = projects.lists.find((list) => list.key === 'featured.chips');
  const more = { 'featured.chips': [...chips.default, 'New chip'] };
  const preview = fillTemplateForEditing(templates.routes[projects.route].template, projects, more);
  const region = preview.split('<!--page-list:featured.chips-->')[1].split('<!--/page-list:featured.chips-->')[0];
  assert.equal(region, fillListForEditing(chips, more['featured.chips'], projects, more));
  assert.equal(region.match(/data-page-item=/g).length, chips.default.length + 1);
  assert.match(region, /data-page-item="6" data-page-sub="">New chip<\/span><\/li><\/ul>$/);
});

test('list validation stores only changed lists and names the item at fault', () => {
  const check = (values, options) => validatePageValues(values, listPage, options);
  // Unchanged lists store nothing; key order inside a card does not count as a change.
  assert.deepEqual(check({ tags: ['One', 'Two'], cards: [{ text: 'X', title: 'T' }] }), { ok: true, values: {} });
  // Reordering, removing every item, and adding are all changes.
  assert.deepEqual(check({ tags: ['Two', 'One'] }), { ok: true, values: { tags: ['Two', 'One'] } });
  assert.deepEqual(check({ tags: [] }), { ok: true, values: { tags: [] } });
  assert.deepEqual(check({ cards: [{ title: 'T', text: 'X' }, { title: 'N', text: 'New' }] }).values.cards.length, 2);

  const errorFields = (values) => check(values).errors.map((error) => error.field).sort();
  assert.deepEqual(errorFields({ tags: 'One' }), ['tags']);
  assert.deepEqual(errorFields({ tags: Array(PAGE_LIST_MAX + 1).fill('x') }), ['tags']);
  assert.deepEqual(errorFields({ tags: ['ok', '', 'a\nb', 5, { title: 'x' }] }), ['tags.1', 'tags.2', 'tags.3', 'tags.4']);
  assert.deepEqual(errorFields({ cards: [{ title: 'T', text: '' }, 'text', { title: 'T', text: 'X', href: '/x' }, { title: 'T' }] }), ['cards.0.text', 'cards.1', 'cards.2', 'cards.3.text']);
  // A text field cannot take a list.
  assert.deepEqual(errorFields({ label: ['x'] }), ['label']);

  // Stored values keep each valid list and report each bad one, without hiding the other edits.
  const { values, dropped } = usablePageValues({ tags: ['Kept'], cards: [{ title: '' }], label: 'Kept too', gone: ['x'] }, listPage);
  assert.deepEqual(values, { tags: ['Kept'], label: 'Kept too' });
  assert.deepEqual(dropped.map((error) => error.field).sort(), ['cards.0.text', 'cards.0.title']);

  assert.ok(sameListItems([{ title: 'a', text: 'b' }], [{ text: 'b', title: 'a' }]));
  assert.ok(!sameListItems(['a', 'b'], ['b', 'a']));
  assert.ok(samePageValues({ tags: ['a'], label: 'x' }, { label: 'x', tags: ['a'] }));
  assert.ok(!samePageValues({ tags: ['a'] }, { tags: ['a', 'b'] }));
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
  await env.BUCKET.put('site-content/pages/about/draft.json', JSON.stringify({ savedAt: '2026-12-09T00:00:00.000Z', values: { gone: 'old', 'hero.eyebrow': 'Fine', 'person.eyebrow': 'a\nb' } }));
  const { draft } = await (await call(env, `${API}?route=/about/`)).json();
  assert.deepEqual(draft.values, { 'hero.eyebrow': 'Fine', 'person.eyebrow': 'a\nb' });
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
  await mixed.put('site-content/pages/about/published.json', JSON.stringify({ values: { 'hero.eyebrow': 'Still shown', 'meta.description': 'x'.repeat(700), gone: 'old field' } }));
  const warn = console.warn; const warned = []; console.warn = (...args) => warned.push(args);
  try {
    const html = await publishedPageText({ BUCKET: mixed }, '/about/');
    assert.match(html, />Still shown</);
    assert.doesNotMatch(html, /x{700}/);
    assert.equal(warned.length, 1);
  } finally { console.warn = warn; }
});

test('a list edit is saved, previewed, published, and restored like text', async () => {
  const env = { BUCKET: new Bucket() };
  const heading = about.lists.find((list) => list.key === 'hero.heading');
  const capabilities = about.lists.find((list) => list.key === 'person.capabilities');
  assert.ok((await (await call(env, API)).json()).pages.some((page) => page.route === '/about/' && page.listCount === about.lists.length));

  // A bad item is refused with the item's own error key.
  const bad = await save(env, { 'hero.heading': ['Fine', ''] });
  assert.equal(bad.status, 400);
  assert.deepEqual((await bad.json()).errors.map((error) => error.field), ['hero.heading.1']);

  // One more heading line, and the capability cards reversed with the first removed.
  const cards = capabilities.default.slice(1).reverse();
  const values = { 'hero.heading': [...heading.default, 'A <third> line'], 'person.capabilities': cards };
  const { draft } = await (await save(env, values)).json();
  assert.deepEqual(draft.values, values);
  assert.equal(await publishedPageText(env, '/about/'), null, 'drafts are never public');
  const editPreview = await (await call(env, `${API}/preview?route=/about/&source=draft&mode=edit`)).text();
  assert.match(editPreview, /<!--page-list:hero\.heading-->.*<span data-page-field="hero\.heading" data-page-item="2" data-page-sub="">A &lt;third&gt; line<\/span><!--\/page-list:hero\.heading-->/);

  const { published } = await (await call(env, `${API}/publish?route=/about/`, { method: 'POST', body: { savedAt: draft.savedAt } })).json();
  const html = await publishedPageText(env, '/about/');
  assert.equal(html, fillTemplate(templates.routes['/about/'].template, about, values));
  assert.match(html, /<br\/>A &lt;third&gt; line</);
  const titles = (text) => [...text.matchAll(/<h3>([^<]*)<\/h3>/g)].map((match) => match[1]);
  assert.deepEqual(titles(html.split('class="capabilities"')[1]).slice(0, cards.length), cards.map((card) => escapeHtml(card.title)));
  assert.ok(!html.includes(`<h3>${escapeHtml(capabilities.default[0].title)}</h3>`));

  // Back to the built-in lists, then restore the version with the list edits.
  await new Promise((resolve) => setTimeout(resolve, 5));
  const reset = await (await save(env, { 'hero.heading': heading.default })).json();
  assert.deepEqual(reset.draft.values, {});
  await call(env, `${API}/publish?route=/about/`, { method: 'POST', body: { savedAt: reset.draft.savedAt } });
  assert.equal(await publishedPageText(env, '/about/'), null);
  const restored = await (await call(env, `${API}/restore?route=/about/`, { method: 'POST', body: { versionId: published.versionId, baseSavedAt: reset.draft.savedAt } })).json();
  assert.deepEqual(restored.draft.values, values);
  assert.equal(await publishedPageText(env, '/about/'), html);
});

test('the editor gets an invalid stored list to flag, and visitors get the built-in one', async () => {
  const env = { BUCKET: new Bucket() };
  const stored = { 'hero.heading': ['Fine', ''], 'person.heading': 'not a list', 'hero.eyebrow': 'Kept' };
  await env.BUCKET.put('site-content/pages/about/draft.json', JSON.stringify({ savedAt: '2026-12-09T00:00:00.000Z', values: stored }));
  await env.BUCKET.put('site-content/pages/about/published.json', JSON.stringify({ versionId: 'v', publishedAt: '2026-12-09T00:00:00.000Z', values: stored }));
  const { draft } = await (await call(env, `${API}?route=/about/`)).json();
  assert.deepEqual(draft.values, { 'hero.heading': ['Fine', ''], 'hero.eyebrow': 'Kept' });
  const warn = console.warn; console.warn = () => {};
  try {
    assert.equal(await publishedPageText(env, '/about/'), fillTemplate(templates.routes['/about/'].template, about, { 'hero.eyebrow': 'Kept' }));
  } finally { console.warn = warn; }
});

/** Project card slugs in the order they appear in a page. */
const cardSlugs = (html) => [...html.matchAll(/<article class="project[^"]*"[^>]*><a href="\/portfolio\/projects\/([a-z0-9-]+)\//g)].map(([, slug]) => slug);
const projectsPage = templates.pages.find((page) => page.route === '/portfolio/projects/');
const projectCards = projectsPage.cardSets[0];
const allCards = projectCards.cards.map((card) => card.id);

test('the Projects page cards are one arrangeable set in built order', () => {
  assert.deepEqual(templates.pages.filter((page) => page.cardSets).map((page) => page.route), ['/portfolio/projects/']);
  assert.equal(projectCards.key, 'cardOrder');
  assert.deepEqual(allCards, cardSlugs(pages['/portfolio/projects/']));
  assert.ok(allCards.length >= 7);
  for (const card of projectCards.cards) {
    assert.ok(card.name, card.id);
    assert.deepEqual(cardSlugs(card.html), [card.id]);
    assert.ok(card.html.endsWith('</article>'), card.id);
  }
  // The template holds the placeholder, not the cards.
  const { template } = templates.routes['/portfolio/projects/'];
  assert.ok(template.includes(cardSetSentinel(0)));
  assert.deepEqual(cardSlugs(template), []);
});

test('cards fill in the arranged order without the hidden ones', () => {
  const { template } = templates.routes['/portfolio/projects/'];
  const [first, second, ...rest] = allCards;
  const arranged = { cardOrder: { order: [second, first, ...rest], hidden: [rest[0]] } };
  const html = fillTemplate(template, projectsPage, arranged);
  assert.deepEqual(cardSlugs(html), [second, first, ...rest.slice(1)]);
  // Nothing else on the page changes: putting the cards back gives the built page.
  const grid = (text) => text.slice(text.indexOf('<div class="projects rd-grid">'), text.indexOf('</section>', text.indexOf('<div class="projects rd-grid">')));
  assert.equal(html.replace(grid(html), ''), pages['/portfolio/projects/'].replace(grid(pages['/portfolio/projects/']), ''));

  // Stored arrangements are fitted to today's cards: unknown ids are dropped, and a card added since is shown last.
  const fitted = cardArrangement(projectCards, { cardOrder: { order: ['gone', second, first], hidden: ['gone', first] } });
  assert.deepEqual(fitted, { order: [second, first, ...rest], hidden: [first] });
  assert.deepEqual(cardArrangement(projectCards, { cardOrder: 'nope' }), { order: allCards, hidden: [] });
  assert.equal(cardsHtml(projectCards, [second]), projectCards.cards[1].html);

  // The edit-mode preview wraps the cards so the editor can redraw them, and never marks text inside a card.
  const edit = fillTemplateForEditing(template, projectsPage, arranged);
  const region = edit.split('<!--page-list:cardOrder-->')[1].split('<!--/page-list:cardOrder-->')[0];
  assert.equal(region, cardsHtml(projectCards, [second, first, ...rest.slice(1)]));
  assert.doesNotMatch(region, /data-page-field/);
});

test('card arrangements must list every card once and keep one shown', () => {
  const check = (value, options) => validatePageValues({ cardOrder: value }, projectsPage, options);
  const reversed = [...allCards].reverse();
  assert.deepEqual(check({ order: allCards, hidden: [] }), { ok: true, values: {} });
  assert.deepEqual(check({ order: reversed, hidden: [] }), { ok: true, values: { cardOrder: { order: reversed, hidden: [] } } });
  assert.deepEqual(check({ order: allCards, hidden: [allCards[1]] }).values.cardOrder.hidden, [allCards[1]]);
  for (const bad of [
    allCards,
    { order: allCards },
    { order: allCards.slice(1), hidden: [] },
    { order: [...allCards.slice(1), allCards[1]], hidden: [] },
    { order: [...allCards.slice(1), 'nope'], hidden: [] },
    { order: allCards, hidden: ['nope'] },
    { order: allCards, hidden: allCards },
  ]) {
    const result = check(bad);
    assert.equal(result.ok, false, JSON.stringify(bad));
    assert.deepEqual(result.errors.map((error) => error.field), ['cardOrder']);
  }
  // Stored arrangements survive catalog changes, but still cannot hide everything.
  assert.deepEqual(check({ order: ['gone', ...reversed.slice(1)], hidden: ['gone'] }, { stored: true }).values.cardOrder, { order: [...reversed.slice(1), reversed[0]], hidden: [] });
  assert.equal(check({ order: allCards, hidden: allCards }, { stored: true }).ok, false);
  assert.ok(samePageValues({ cardOrder: { order: allCards, hidden: ['b', 'a'] } }, { cardOrder: { hidden: ['a', 'b'], order: allCards } }));
  assert.ok(!samePageValues({ cardOrder: { order: allCards, hidden: [] } }, { cardOrder: { order: reversed, hidden: [] } }));
});

test('a card arrangement is saved, published, and restored; hidden projects stay online', async () => {
  const env = { BUCKET: new Bucket() };
  const route = '/portfolio/projects/';
  const hiddenSlug = allCards[2];
  const cardOrder = { order: [allCards[1], allCards[0], ...allCards.slice(2)], hidden: [hiddenSlug] };
  assert.equal((await save(env, { cardOrder: { order: allCards, hidden: allCards } }, route)).status, 400);

  const { draft } = await (await save(env, { cardOrder }, route)).json();
  assert.deepEqual(draft.values, { cardOrder });
  assert.equal(await publishedPageText(env, route), null, 'drafts are never public');
  const preview = await (await call(env, `${API}/preview?route=${encodeURIComponent(route)}&source=draft&mode=edit`)).text();
  assert.match(preview, /<!--page-list:cardOrder--><article class="project/);

  const { published } = await (await call(env, `${API}/publish?route=${encodeURIComponent(route)}`, { method: 'POST', body: { savedAt: draft.savedAt } })).json();
  const shown = cardOrder.order.filter((slug) => slug !== hiddenSlug);
  assert.deepEqual(cardSlugs(await publishedPageText(env, route)), shown);
  // The hidden project's own page is untouched, and so is the homepage.
  assert.ok(pages[`/portfolio/projects/${hiddenSlug}/`]);
  assert.equal(await publishedPageText(env, `/portfolio/projects/${hiddenSlug}/`), null);
  assert.equal(await publishedPageText(env, '/'), null);

  // Back to the built-in arrangement, then restore the rearranged version.
  await new Promise((resolve) => setTimeout(resolve, 5));
  const reset = await (await save(env, { cardOrder: { order: allCards, hidden: [] } }, route)).json();
  assert.deepEqual(reset.draft.values, {});
  await call(env, `${API}/publish?route=${encodeURIComponent(route)}`, { method: 'POST', body: { savedAt: reset.draft.savedAt } });
  assert.equal(await publishedPageText(env, route), null);
  await call(env, `${API}/restore?route=${encodeURIComponent(route)}`, { method: 'POST', body: { versionId: published.versionId, baseSavedAt: reset.draft.savedAt } });
  assert.deepEqual(cardSlugs(await publishedPageText(env, route)), shown);
});

const career = templates.layouts.career;
const create = (env, body, headers = owner) => call(env, `${API}/create`, { method: 'POST', body, headers });
const pageApi = (route, action = '') => `${API}${action ? `/${action}` : ''}?route=${encodeURIComponent(route)}`;

test('the career layout is a template whose every string is a prompt to replace', () => {
  assert.equal(career.name, 'Career page');
  assert.equal(layoutPrefix(career), '/work/');
  assert.ok(career.fields.length >= 12 && career.lists.length === 2);
  for (const field of career.fields) assert.ok(field.default, field.key);
  // A layout is never a served page, a sitemap entry, or an editable page of its own.
  assert.equal(pages[career.route], undefined);
  assert.ok(!templates.builtRoutes.includes(career.route));
  assert.ok(!templates.pages.some((page) => page.route === career.route));
  assert.deepEqual(templates.builtRoutes, Object.keys(pages).sort());
  // Its stand-in route is swapped whole for the new page's route.
  const template = layoutTemplate(career, '/work/acme/');
  assert.ok(!template.includes('layout-page-slug'));
  assert.match(template, /rel="canonical" href="https:\/\/www\.gemsforge\.com\/work\/acme\/"/);
  // Same markup as a code-defined career page: the same elements in the same order.
  const shape = (html) => [...html.replace(/<article>.*?<\/article>|<h4>.*?<\/h4><p>.*?<\/p>/g, '').matchAll(/<(main|section|aside|div class="[^"]*")/g)].map((match) => match[1]);
  const built = pages['/work/enterprise-applications/'];
  assert.deepEqual(shape(fillTemplate(template, career).split('<main')[1]), shape(built.split('<main')[1]).filter((tag) => !tag.includes('employer-logo')));
});

test('only addresses shaped like a created page are looked up', () => {
  assert.ok(isStoredPageRoute('/work/acme/'));
  assert.ok(isStoredPageRoute('/work/acme-platform-2/'));
  for (const route of ['/work/', '/work/acme', '/work/acme/more/', '/work/Acme/', '/work/a--b/', '/about/', '/api/media/', '/admin/work/x/']) assert.ok(!isStoredPageRoute(route), route);
});

test('creating a page checks the owner, the address, and the name', async () => {
  const env = { BUCKET: new Bucket() };
  const good = { layout: 'career', slug: 'acme', name: 'Acme' };
  assert.equal((await create(env, good, {})).status, 401);
  assert.equal((await create(env, good, other)).status, 403);
  assert.equal((await create(env, good, { ...owner, Origin: 'https://evil.example' })).status, 403);
  const fieldsOf = async (body) => { const response = await create(env, body); return [response.status, ...(await response.json()).errors.map((error) => error.field)]; };
  assert.deepEqual(await fieldsOf({}), [400, 'layout', 'slug', 'name']);
  assert.deepEqual(await fieldsOf({ ...good, layout: 'nope' }), [400, 'layout']);
  for (const slug of ['', 'Acme', 'a b', '-a', 'a-', 'a--b', '../x', 'a/b', 'x'.repeat(61)]) assert.deepEqual(await fieldsOf({ ...good, slug }), [400, 'slug'], slug);
  for (const name of ['', '   ', 'x'.repeat(81), 'a\nb']) assert.deepEqual(await fieldsOf({ ...good, name }), [400, 'name'], name);
  // Code-defined pages keep their addresses.
  assert.deepEqual(await fieldsOf({ ...good, slug: 'enterprise-applications' }), [409, 'slug']);

  const created = await create(env, { ...good, name: '  Acme  ' });
  assert.equal(created.status, 201);
  assert.deepEqual((({ route, layout, name }) => ({ route, layout, name }))((await created.json()).created), { route: '/work/acme/', layout: 'career', name: 'Acme' });
  assert.deepEqual(await fieldsOf(good), [409, 'slug']);

  const list = await (await call(env, API)).json();
  assert.deepEqual(list.layouts, [
    { id: 'career', name: 'Career page', prefix: '/work/' },
    { id: 'case-study', name: 'Case study', prefix: '/portfolio/projects/', choice: { key: 'focus', label: 'Focus', options: { ...PROJECT_FOCUS_LABELS } } },
    { id: 'text', name: 'Text page', prefix: '/' },
  ]);
  assert.deepEqual(list.pages.at(-1), { route: '/work/acme/', name: 'Acme', fieldCount: career.fields.length, listCount: 2, layout: 'career' });
  assert.equal(list.pages.filter((page) => page.layout).length, 1);
});

test('a created page goes online when published, offline when unpublished, and away when deleted', async () => {
  const env = { BUCKET: new Bucket() };
  const route = '/work/acme/';
  await create(env, { layout: 'career', slug: 'acme', name: 'Acme' });
  const state = await (await call(env, pageApi(route))).json();
  assert.equal(state.created.layout, 'career');
  assert.equal(state.page.route, route);
  assert.deepEqual([state.draft, state.published, state.versions], [null, null, []]);
  assert.equal(await storedPageResponse(env, route), null, 'not online before publishing');

  const values = { heading: 'Platform work at <Acme>', 'impact.cards': [{ figure: '3x', title: 'Faster', text: 'Builds went from 30 to 10 minutes.' }], sections: [] };
  const { draft } = await (await save(env, values, route)).json();
  assert.equal(await storedPageResponse(env, route), null, 'drafts are never public');
  const preview = await (await call(env, `${pageApi(route, 'preview')}&source=draft&mode=edit`)).text();
  assert.match(preview, /<h1><span data-page-field="heading">Platform work at &lt;Acme&gt;<\/span><\/h1>/);

  const { published } = await (await call(env, pageApi(route, 'publish'), { method: 'POST', body: { savedAt: draft.savedAt } })).json();
  assert.ok(published.versionId);
  const live = await storedPageResponse(env, route);
  assert.equal(live.status, 200);
  assert.match(live.headers.get('Content-Type'), /text\/html/);
  const html = await live.text();
  assert.equal(html, fillTemplate(layoutTemplate(career, route), career, values));
  assert.match(html, /<h1>Platform work at &lt;Acme&gt;<\/h1>/);
  assert.match(html, /og:url" content="https:\/\/www\.gemsforge\.com\/work\/acme\/"/);
  assert.doesNotMatch(html, /layout-page-slug|[-]|<h4>/);
  assert.equal((html.match(/<article>/g) ?? []).length, 1);
  // It is not a built page, and other addresses of the same shape stay not found.
  assert.equal(await publishedPageText(env, route), null);
  assert.equal(await storedPageResponse(env, '/work/other/'), null);

  // Unpublishing takes it offline and keeps the draft and history; publishing puts it back.
  assert.equal((await call(env, pageApi(route, 'unpublish'), { method: 'POST', headers: { ...owner, Origin: 'https://evil.example' } })).status, 403);
  assert.equal((await call(env, pageApi(route, 'unpublish'), { method: 'POST' })).status, 200);
  assert.equal(await storedPageResponse(env, route), null);
  const offline = await (await call(env, pageApi(route))).json();
  assert.equal(offline.published, null);
  assert.deepEqual(offline.draft.values, values);
  assert.equal(offline.versions.length, 1);
  await call(env, pageApi(route, 'publish'), { method: 'POST', body: { savedAt: draft.savedAt } });
  assert.equal((await storedPageResponse(env, route)).status, 200);

  // Deleting removes the page and everything stored for it.
  assert.equal((await call(env, pageApi(route, 'delete'), { method: 'POST' })).status, 200);
  assert.equal(await storedPageResponse(env, route), null);
  assert.equal((await call(env, pageApi(route))).status, 404);
  assert.deepEqual([...env.BUCKET.data.keys()], ['site-content/stored-pages.json']);
  assert.ok(!(await (await call(env, API)).json()).pages.some((page) => page.route === route));
  // The address is free again.
  assert.equal((await create(env, { layout: 'career', slug: 'acme', name: 'Acme again' })).status, 201);
});

test('code-defined pages cannot be deleted or shadowed', async () => {
  const env = { BUCKET: new Bucket() };
  assert.equal((await call(env, pageApi('/about/', 'delete'), { method: 'POST' })).status, 400);
  assert.equal((await call(env, pageApi('/about/', 'unpublish'), { method: 'POST' })).status, 409);
  // Even a hand-edited list cannot put a created page on a built address or use a missing layout.
  await env.BUCKET.put('site-content/stored-pages.json', JSON.stringify({ pages: [
    { route: '/work/enterprise-applications/', layout: 'career', name: 'Shadow', createdAt: '' },
    { route: '/work/ghost/', layout: 'gone', name: 'Ghost', createdAt: '' },
  ] }));
  await env.BUCKET.put('site-content/pages/work--enterprise-applications/published.json', JSON.stringify({ versionId: 'v', publishedAt: '', values: { heading: 'Shadowed' } }));
  await env.BUCKET.put('site-content/pages/work--ghost/published.json', JSON.stringify({ versionId: 'v', publishedAt: '', values: {} }));
  assert.equal(await storedPageResponse(env, '/work/enterprise-applications/'), null);
  assert.equal(await storedPageResponse(env, '/work/ghost/'), null);
  assert.equal((await call(env, pageApi('/work/enterprise-applications/'))).status, 200);
  assert.equal((await (await call(env, pageApi('/work/enterprise-applications/'))).json()).created, null);
});

test('a storage outage gives created-page addresses a plain 503 and leaves the rest alone', async () => {
  const broken = { BUCKET: { get: async () => { throw new Error('R2 down'); } } };
  const response = await storedPageResponse(broken, '/work/acme/');
  assert.equal(response.status, 503);
  assert.match(await response.text(), /temporarily unavailable/);
  assert.equal(await storedPageResponse(broken, '/about/'), null);
  assert.equal(await storedPageResponse(broken, '/work/enterprise-applications/'), null);
  assert.equal(await storedPageResponse({}, '/work/acme/'), null);
});

test('a published created page gets a Work index card and a sitemap entry, and loses both when unpublished', async () => {
  const env = { BUCKET: new Bucket() };
  const work = pages['/work/'];
  // An untouched Work index is served as built.
  assert.equal(await workIndexWithCreatedPages(env, work), work);
  assert.deepEqual(await publishedCreatedPages(env), []);

  const publishPage = async (slug, values) => {
    const route = `/work/${slug}/`;
    await create(env, { layout: 'career', slug, name: slug });
    const { draft } = await (await save(env, values, route)).json();
    return call(env, pageApi(route, 'publish'), { method: 'POST', body: { savedAt: draft.savedAt } });
  };
  await create(env, { layout: 'career', slug: 'draft-only', name: 'Draft only' });
  await publishPage('acme', { eyebrow: 'Acme / 2024', heading: 'Platform <work> at Acme', lead: 'Led "the" rebuild & launch.', tags: 'Go · Postgres' });
  // The lists are cached per isolate; a later time reads them again, as another isolate would.
  const later = Date.now() + 60_000;
  assert.deepEqual((await publishedCreatedPages(env, later)).map((page) => page.route), ['/work/acme/']);

  const html = await workIndexWithCreatedPages(env, work, later);
  // The created card follows the built cards, inside the grid.
  const lastBuilt = work.lastIndexOf('</article>') + '</article>'.length;
  assert.equal(html.slice(0, lastBuilt), work.slice(0, lastBuilt));
  const card = html.slice(lastBuilt, html.length - (work.length - lastBuilt));
  assert.equal((card.match(/<article class="project">/g) ?? []).length, 1);
  assert.match(card, /<a href="\/work\/acme\/" class="project-visual" tabindex="-1" aria-hidden="true"><svg viewBox="[^"]+" aria-hidden="true" focusable="false">/);
  assert.match(card, /<div class="project-meta">Acme \/ 2024<\/div><h3>Platform &lt;work&gt; at Acme<\/h3><p>Led &quot;the&quot; rebuild &amp; launch\.<\/p><div class="tags">Go · Postgres<\/div>/);
  assert.match(card, /<a class="worklink" href="\/work\/acme\/">Read about this role<span class="sr-only">: Platform &lt;work&gt; at Acme<\/span><\/a><\/article>$/);
  assert.doesNotMatch(card, /draft-only|[-]|role="img"/);
  assert.match(card, /^<article class="project">/);
  // Everything else is untouched.
  assert.equal(html.replace(card, ''), work);

  // Republishing new text updates the card; fields left alone use the layout's text.
  const { draft } = await (await save(env, { heading: 'New headline' }, '/work/acme/')).json();
  await call(env, pageApi('/work/acme/', 'publish'), { method: 'POST', body: { savedAt: draft.savedAt } });
  const updated = await workIndexWithCreatedPages(env, work, later + 60_000);
  assert.match(updated, /<h3>New headline<\/h3>/);
  assert.ok(updated.includes(`<p>${career.fields.find((field) => field.key === 'lead').default}</p>`));

  // Unpublishing and deleting both remove the card and the sitemap entry.
  await call(env, pageApi('/work/acme/', 'unpublish'), { method: 'POST' });
  assert.deepEqual(await publishedCreatedPages(env, later + 120_000), []);
  assert.equal(await workIndexWithCreatedPages(env, work, later + 120_000), work);
  await call(env, pageApi('/work/acme/', 'publish'), { method: 'POST', body: { savedAt: draft.savedAt } });
  assert.equal((await publishedCreatedPages(env, later + 180_000)).length, 1);
  await call(env, pageApi('/work/acme/', 'delete'), { method: 'POST' });
  assert.deepEqual(await publishedCreatedPages(env, later + 240_000), []);
});

test('the Work index and sitemap survive a storage outage and ignore unusable list entries', async () => {
  const work = pages['/work/'];
  const broken = { BUCKET: { get: async () => { throw new Error('R2 down'); } } };
  assert.deepEqual(await publishedCreatedPages(broken), []);
  assert.equal(await workIndexWithCreatedPages(broken, work), work);
  assert.equal(await workIndexWithCreatedPages({}, work), work);
  const env = { BUCKET: new Bucket() };
  const published = { at: '', card: { meta: '', title: 'x', text: '', tags: '' } };
  await env.BUCKET.put('site-content/stored-pages.json', JSON.stringify({ pages: [
    { route: '/work/enterprise-applications/', layout: 'career', name: 'Shadow', createdAt: '', published },
    { route: '/about/"><script>/', layout: 'career', name: 'Bad', createdAt: '', published },
    { route: '/work/ghost/', layout: 'gone', name: 'Ghost', createdAt: '', published },
  ] }));
  assert.deepEqual(await publishedCreatedPages(env), []);
  assert.equal(await workIndexWithCreatedPages(env, work), work);
});

const caseStudy = templates.layouts['case-study'];
const textLayout = templates.layouts.text;
const publishNew = async (env, body, values = {}) => {
  const { created } = await (await create(env, body)).json();
  const { draft } = await (await save(env, values, created.route)).json();
  await call(env, pageApi(created.route, 'publish'), { method: 'POST', body: { savedAt: draft.savedAt } });
  return created.route;
};
/** Stylesheets and scripts a page loads, in order. */
const assetsOf = (html) => [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"|<script src="([^"]+)"/g)].map((match) => match[1] ?? match[2]);
/** Class names used inside `<main>`, each once. */
const classesIn = (html) => [...new Set([...html.split('<main')[1].split('</main>')[0].matchAll(/class="([^"]+)"/g)].flatMap((match) => match[1].split(' ')))].sort();

test('the case study and text layouts are templates built from the existing page components', () => {
  assert.equal(layoutPrefix(caseStudy), '/portfolio/projects/');
  assert.equal(layoutPrefix(textLayout), '/');
  for (const layout of [caseStudy, textLayout]) {
    for (const field of layout.fields) assert.ok(field.default, field.key);
    assert.ok(!templates.builtRoutes.includes(layout.route) && pages[layout.route] === undefined);
    assert.doesNotMatch(fillTemplate(layoutTemplate(layout, `${layoutPrefix(layout)}acme/`), layout), /layout-page-slug|[-]/);
  }
  // A created case study is the standard case study page: same assets, and no class the built ones do not use.
  const built = pages['/portfolio/projects/hair-log/'];
  const study = fillTemplate(layoutTemplate(caseStudy, '/portfolio/projects/acme/'), caseStudy);
  assert.deepEqual(assetsOf(study), assetsOf(built));
  for (const name of classesIn(study)) assert.ok(classesIn(built).includes(name), name);
  for (const part of ['class="case-banner"', 'class="case-nav"', '<article class="case-content">', '<nav class="next-project" aria-label="Project navigation"><a href="/portfolio/projects/">All projects</a></nav>']) assert.ok(study.includes(part), part);
  assert.match(study, /<title>New project · Diamond Brown<\/title>/);
  assert.match(study, /<a href="#overview">Overview<\/a><a href="#problem">Problem<\/a><a href="#approach">Approach<\/a><a href="#outcome">Outcome<\/a>/);
  // Four sections show at first; four spares carry their own text too.
  assert.deepEqual(caseStudy.lists.map((list) => list.key), [0, 1, 2, 3, 4, 5, 6, 7].map((index) => `sections.${index}.blocks`));
  assert.doesNotMatch(study, /section-5|New section/);
  // The name fills the title, the breadcrumb, and the heading from one field.
  const renamed = fillTemplate(layoutTemplate(caseStudy, '/portfolio/projects/acme/'), caseStudy, { 'project.name': 'Acme <CLI>' });
  assert.equal(renamed.split('Acme &lt;CLI&gt;').length - 1, study.split('New project').length - 1);
  assert.ok(renamed.split('Acme &lt;CLI&gt;').length - 1 >= 3);

  // A text page uses only About's classes, without its portrait and logo.
  const about = pages['/about/'];
  const text = fillTemplate(layoutTemplate(textLayout, '/now/'), textLayout);
  assert.deepEqual(assetsOf(text), assetsOf(about));
  for (const name of classesIn(text)) assert.ok(classesIn(about).includes(name), name);
  assert.doesNotMatch(text.split('<main')[1].split('</main>')[0], /<img/);
  assert.deepEqual(textLayout.lists.map((list) => list.key), ['body.paragraphs', 'body.points']);
  // With every point removed, the grid is gone, as on About.
  assert.doesNotMatch(fillTemplate(textLayout.template, textLayout, { 'body.points': [] }), /class="capabilities"/);
  assert.deepEqual([caseStudy.card.index, templates.layouts.career.card.index, textLayout.card], ['/portfolio/projects/', '/work/', undefined]);
});

test('top-level addresses the site uses are never treated as created pages', async () => {
  for (const route of ['/now/', '/speaking-2027/', '/portfolio/projects/acme/']) assert.ok(isStoredPageRoute(route), route);
  for (const name of ['api', 'admin', 'knowledge', 'assets', 'portfolio', 'work', 'about', 'contact', 'contacts', '_next', 'cdn-cgi']) {
    assert.ok(templates.reservedSegments.includes(name), name);
    assert.ok(!isStoredPageRoute(`/${name}/`), name);
  }
  for (const route of ['/', '/now', '/now/more/', '/Now/', '/portfolio/projects/', '/portfolio/projects/a/b/', '/favicon.ico/']) assert.ok(!isStoredPageRoute(route), route);
  const env = { BUCKET: new Bucket() };
  const text = { layout: 'text', name: 'Now' };
  for (const slug of ['admin', 'api', 'knowledge', 'assets', 'sitemap']) {
    const response = await create(env, { ...text, slug });
    assert.equal(response.status, 409, slug);
    assert.match((await response.json()).error, /reserved/);
  }
  // Built addresses are refused as taken, and a reserved word is fine below another prefix.
  assert.equal((await create(env, { ...text, slug: 'about' })).status, 409);
  assert.equal((await create(env, { layout: 'career', slug: 'admin', name: 'Admin tools' })).status, 201);
  // A storage outage gives a 503 only where a created page could be; app and API addresses fall through.
  const broken = { BUCKET: { get: async () => { throw new Error('R2 down'); } } };
  assert.equal((await storedPageResponse(broken, '/now/')).status, 503);
  for (const route of ['/admin/', '/knowledge/', '/api/', '/portfolio/']) assert.equal(await storedPageResponse(broken, route), null, route);
});

test('a text page is served at the top level and listed in the sitemap only', async () => {
  const env = { BUCKET: new Bucket() };
  const route = await publishNew(env, { layout: 'text', slug: 'now', name: 'Now' }, { 'hero.heading': 'What I am doing now', 'body.paragraphs': ['Building <things>.'], 'body.points': [] });
  assert.equal(route, '/now/');
  const later = Date.now() + 60_000;
  const html = await (await storedPageResponse(env, route, later)).text();
  assert.match(html, /<h1>What I am doing now<\/h1>/);
  assert.match(html, /<div class="about-copy"><p>Building &lt;things&gt;\.<\/p><\/div>/);
  assert.match(html, /rel="canonical" href="https:\/\/www\.gemsforge\.com\/now\/"/);
  const [listed] = await publishedCreatedPages(env, later);
  assert.deepEqual([listed.route, listed.published.card], ['/now/', undefined]);
  assert.equal((await (await call(env, pageApi(route))).json()).created.index, null);
  // No index page changes for it.
  assert.equal(await workIndexWithCreatedPages(env, pages['/work/'], later), pages['/work/']);
  assert.equal(await publishedPageText(env, '/portfolio/projects/', later), null);
});

test('a published case study joins the Projects page cards and can be arranged, hidden, and removed', async () => {
  const env = { BUCKET: new Bucket() };
  const projectsRoute = '/portfolio/projects/';
  const good = { layout: 'case-study', slug: 'acme-cli', name: 'Acme CLI' };
  // The focus is required and must be one of the catalog's.
  for (const choice of [undefined, '', 'nope', 'constructor']) {
    const response = await create(env, { ...good, choice });
    assert.deepEqual([response.status, (await response.json()).errors.map((error) => error.field)], [400, ['choice']], String(choice));
  }
  assert.equal((await create(env, { ...good, slug: 'hair-log', choice: 'automation' })).status, 409);
  const values = { 'project.name': 'Acme CLI', 'project.preTitle': 'Command-line tool · Shipped', 'project.description': 'A CLI that scaffolds services.', 'project.primaryTools': 'Go · Cobra ·  · Docker' };
  const route = await publishNew(env, { ...good, choice: 'automation' }, values);
  assert.equal(route, '/portfolio/projects/acme-cli/');
  let now = Date.now();
  const projectsPage = async () => publishedPageText(env, projectsRoute, (now += 60_000));

  // Its card is the catalog card markup, placed after the catalog cards.
  const [stored] = await publishedCreatedPages(env, (now += 60_000));
  assert.equal(stored.choice, 'automation');
  const card = createdProjectCard(stored);
  assert.equal(card, renderProjectCard({
    slug: 'acme-cli', name: 'Acme CLI', preTitle: values['project.preTitle'], description: values['project.description'], image: caseStudy.card.image,
    technologies: [{ label: 'Go' }, { label: 'Cobra' }, { label: 'Docker' }], focus: 'automation', cardLinkLabel: 'Explore Acme CLI',
  }));
  const built = pages[projectsRoute];
  const withCard = await projectsPage();
  const lastBuilt = projectCards.cards.at(-1).html;
  assert.equal(withCard, built.replace(lastBuilt, lastBuilt + card));
  // Card text is escaped, and an unknown stored focus leaves the card unfiltered rather than broken.
  const unsafe = createdProjectCard({ ...stored, choice: '"><script>', published: { at: '', card: { meta: '<b>', title: 'A & "B"', text: '<i>', tags: '<u> · ok' } } });
  assert.doesNotMatch(unsafe, /<b>|<i>|<u>|<script>/);
  assert.match(unsafe, /data-filter=""[^]*<h3>A &amp; &quot;B&quot;<\/h3>[^]*Explore A &amp; &quot;B&quot;<\/a>/);

  // The Projects page editor sees it as one more card.
  const state = await (await call(env, pageApi(projectsRoute))).json();
  const ids = state.page.cardSets[0].cards.map((item) => item.id);
  assert.deepEqual(ids, [...projectCards.cards.map((item) => item.id), 'acme-cli']);
  assert.deepEqual(state.page.cardSets[0].cards.at(-1), { id: 'acme-cli', name: 'Acme CLI', html: card });
  assert.equal((await (await call(env, pageApi(route))).json()).created.index, projectsRoute);

  // Moved first, then hidden: the card leaves the grid while the page stays online and in the sitemap.
  const arrange = async (cardOrder) => {
    const { draft } = await (await save(env, { cardOrder }, projectsRoute)).json();
    return call(env, pageApi(projectsRoute, 'publish'), { method: 'POST', body: { savedAt: draft.savedAt } });
  };
  const first = ['acme-cli', ...ids.slice(0, -1)];
  assert.equal((await arrange({ order: first, hidden: [] })).status, 200);
  const movedFirst = await projectsPage();
  assert.ok(movedFirst.indexOf(card) < movedFirst.indexOf(projectCards.cards[0].html) && movedFirst.includes(lastBuilt));
  await arrange({ order: first, hidden: ['acme-cli'] });
  assert.ok(!(await projectsPage()).includes('/portfolio/projects/acme-cli/'));
  assert.equal((await storedPageResponse(env, route, (now += 60_000))).status, 200);
  assert.equal((await publishedCreatedPages(env, (now += 60_000))).length, 1);

  // Unpublishing removes the card for good; the stored arrangement is fitted to the cards that remain.
  await arrange({ order: first, hidden: [] });
  await call(env, pageApi(route, 'unpublish'), { method: 'POST' });
  // (null means the Worker serves the built page as it is.)
  assert.equal((await projectsPage()) ?? built, built);
  // With the created card gone, the stored order is the built one again, so nothing is left to apply.
  assert.equal((await (await call(env, pageApi(projectsRoute))).json()).published.values.cardOrder, undefined);
  // A new save that still names the removed card is refused.
  assert.equal((await save(env, { cardOrder: { order: first, hidden: [] } }, projectsRoute)).status, 400);
});

/** The Work index as the Worker serves it: the page text with created career cards in its card set, or the built page. */
const workIndexWithCreatedPages = async (env, html, now = Date.now()) => (await publishedPageText(env, '/work/', now)) ?? html;

const mediaId = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const mediaSrc = (n) => `/api/media/${mediaId(n)}`;
/** Puts a media library record in the bucket, as lib/media-server.ts stores them. */
const addMedia = (env, n, record) => env.BUCKET.put(`portfolio/records/${mediaId(n)}.json`, JSON.stringify({ id: mediaId(n), kind: 'image', contentType: 'image/png', alt: 'Library alt', published: true, ...record }));

test('layout images are placeholders that reproduce the component with any library image', () => {
  const [project] = caseStudy.images;
  assert.deepEqual(project, { key: 'project.image', group: 'Images', label: 'Project image', default: { src: '/assets/collaboration.png', alt: 'Illustration of people working together on a project.' } });
  // Its alt text belongs to the image, not to the text fields.
  assert.ok(!caseStudy.fields.some((field) => /image/i.test(field.key)));
  const chosen = { src: mediaSrc(1), alt: 'A <terminal> & "prompt"' };
  const study = fillTemplate(caseStudy.template, caseStudy, { 'project.image': chosen });
  assert.ok(study.includes(`<img src="${mediaSrc(1)}" alt="A &lt;terminal&gt; &amp; &quot;prompt&quot;" width="330" height="330"/>`));
  assert.ok(!study.includes('/assets/collaboration.png'));
  assert.equal(fillTemplate(caseStudy.template, caseStudy).split('/assets/collaboration.png').length, 2);

  // On a career page a chosen picture takes the illustration's place; without one the drawing stays.
  const career = templates.layouts.career;
  const [visual] = career.images;
  assert.deepEqual([visual.key, visual.default], ['visual.image', null]);
  assert.match(visual.empty, /^<svg[^]*<\/svg>$/);
  const plain = fillTemplate(career.template, career);
  assert.ok(plain.includes(`<div class="project-visual">${visual.empty}<span class="visual-label">`));
  const withPicture = fillTemplate(career.template, career, { 'visual.image': chosen });
  assert.ok(withPicture.includes(`<div class="project-visual"><img src="${mediaSrc(1)}" alt="A &lt;terminal&gt; &amp; &quot;prompt&quot;" loading="lazy"/><span class="visual-label">`));
  assert.equal(withPicture.replace(/<img src="\/api[^>]*>/, visual.empty), plain);
  for (const html of [study, plain, withPicture]) assert.doesNotMatch(html, /[-]/);

  // The edit preview marks each image so the editor can swap it in place; visitors never get the marker.
  const editing = fillTemplateForEditing(caseStudy.template, caseStudy, { 'project.image': chosen });
  assert.ok(editing.includes(`<img src="${mediaSrc(1)}" ${IMAGE_ATTRIBUTE}="project.image" alt=`));
  assert.ok(!study.includes(IMAGE_ATTRIBUTE));
  const editingCareer = fillTemplateForEditing(career.template, career, { 'visual.image': chosen });
  assert.ok(editingCareer.includes(`<!--page-list:visual.image-->${fillImageForEditing(visual, career, { 'visual.image': chosen })}<!--/page-list:visual.image-->`));
  assert.equal(fillImageForEditing(visual, career, {}), visual.empty);
  assert.match(fillImageForEditing(visual, career, { 'visual.image': chosen }), new RegExp(`^<img src="${mediaSrc(1)}" ${IMAGE_ATTRIBUTE}="visual\\.image" alt=`));
});

test('an image can only be the layout\'s own or one from the media library', () => {
  const check = (value, page = caseStudy) => validatePageValues({ [page.images[0].key]: value }, page);
  const alt = 'A picture';
  assert.deepEqual(check({ src: mediaSrc(1), alt }), { ok: true, values: { 'project.image': { src: mediaSrc(1), alt } } });
  // Choosing the layout's own image stores nothing; its alt text can still be changed.
  assert.deepEqual(check(caseStudy.images[0].default), { ok: true, values: {} });
  assert.deepEqual(check({ src: '/assets/collaboration.png', alt }).values, { 'project.image': { src: '/assets/collaboration.png', alt } });
  for (const src of ['https://evil.example/x.png', '//evil.example/x.png', '/assets/systems.png', '/api/media/../secret', `${mediaSrc(1)}?x=1`, `${mediaSrc(1)}" onerror="alert(1)`, 'javascript:alert(1)', 'data:image/png;base64,AAAA', '']) {
    assert.equal(check({ src, alt }).ok, false, src);
  }
  for (const bad of ['text', null, [], { src: mediaSrc(1) }, { src: mediaSrc(1), alt: '' }, { src: mediaSrc(1), alt: '   ' }, { src: mediaSrc(1), alt: 'a\nb' }, { src: mediaSrc(1), alt: 'x'.repeat(501) }]) {
    assert.equal(check(bad).ok, false, JSON.stringify(bad));
  }
  // An optional image has no layout image to fall back on, so only a library image is accepted.
  const career = templates.layouts.career;
  assert.equal(check({ src: mediaSrc(1), alt }, career).ok, true);
  assert.equal(check({ src: '/assets/collaboration.png', alt }, career).ok, false);
  // Code-defined pages have no image slots, and a stored value that stopped being valid is dropped on its own.
  assert.equal(validatePageValues({ 'project.image': { src: mediaSrc(1), alt } }, about).ok, false);
  assert.deepEqual(usablePageValues({ 'project.image': { src: 'https://evil.example/x.png', alt }, 'project.name': 'Kept' }, caseStudy).values, { 'project.name': 'Kept' });
  assert.ok(samePageValues({ a: { src: mediaSrc(1), alt } }, { a: { alt, src: mediaSrc(1) } }));
  assert.ok(!samePageValues({ a: { src: mediaSrc(1), alt } }, { a: { src: mediaSrc(1), alt: 'Other' } }));
});

test('a chosen image must be a published library image, and shows on the page and its card', async () => {
  const env = { BUCKET: new Bucket() };
  const route = '/portfolio/projects/acme-cli/';
  await create(env, { layout: 'case-study', slug: 'acme-cli', name: 'Acme CLI', choice: 'automation' });
  const image = (n, alt = 'The CLI running') => ({ 'project.name': 'Acme CLI', 'project.image': { src: mediaSrc(n), alt } });
  const imageError = async (response) => { const body = await response.json(); return [response.status, body.errors?.[0]?.field, body.errors?.[0]?.message]; };
  await addMedia(env, 2, { published: false });
  await addMedia(env, 3, { kind: 'document', contentType: 'application/pdf' });
  // Missing, draft, and non-image records are all refused when saving.
  for (const [n, reason] of [[9, /no longer in the media library/], [2, /not published in Project assets/], [3, /no longer in the media library/]]) {
    const [status, field, message] = await imageError(await save(env, image(n), route));
    assert.deepEqual([status, field], [400, 'project.image'], String(n));
    assert.match(message, reason);
  }
  await addMedia(env, 1, {});
  const { draft } = await (await save(env, image(1), route)).json();
  assert.deepEqual(draft.values['project.image'], { src: mediaSrc(1), alt: 'The CLI running' });
  // Unpublished in Project assets after the save: publishing is refused, and nothing goes online.
  await addMedia(env, 1, { published: false });
  const [status, field] = await imageError(await call(env, pageApi(route, 'publish'), { method: 'POST', body: { savedAt: draft.savedAt } }));
  assert.deepEqual([status, field], [400, 'project.image']);
  assert.equal(await storedPageResponse(env, route), null);

  await addMedia(env, 1, {});
  assert.equal((await call(env, pageApi(route, 'publish'), { method: 'POST', body: { savedAt: draft.savedAt } })).status, 200);
  let now = Date.now();
  const html = await (await storedPageResponse(env, route, (now += 60_000))).text();
  assert.ok(html.includes(`<img src="${mediaSrc(1)}" alt="The CLI running" width="330" height="330"/>`));
  assert.ok(!html.includes(IMAGE_ATTRIBUTE));
  // Its Projects card shows the same picture.
  const [stored] = await publishedCreatedPages(env, (now += 60_000));
  assert.equal(stored.published.card.image, mediaSrc(1));
  assert.ok(createdProjectCard(stored).includes(`<img src="${mediaSrc(1)}" alt="" loading="lazy">`));
  assert.ok((await publishedPageText(env, '/portfolio/projects/', (now += 60_000))).includes(`<img src="${mediaSrc(1)}" alt="" loading="lazy">`));
  // A hand-edited list cannot put any other address on a card.
  assert.ok(createdProjectCard({ ...stored, published: { at: '', card: { ...stored.published.card, image: 'https://evil.example/x.png' } } }).includes(`<img src="${caseStudy.card.image}" alt=""`));

  // The edit preview carries the marker and the chosen picture.
  const preview = await (await call(env, `${pageApi(route, 'preview')}&source=draft&mode=edit`)).text();
  assert.ok(preview.includes(`<img src="${mediaSrc(1)}" ${IMAGE_ATTRIBUTE}="project.image" alt="The CLI running"`));

  // Going back to the layout's picture clears the stored choice and the card image.
  const back = await (await save(env, { 'project.name': 'Acme CLI' }, route)).json();
  await call(env, pageApi(route, 'publish'), { method: 'POST', body: { savedAt: back.draft.savedAt } });
  const [reset] = await publishedCreatedPages(env, (now += 60_000));
  assert.equal(reset.published.card.image, undefined);
  assert.ok((await (await storedPageResponse(env, route, (now += 60_000))).text()).includes('<img src="/assets/collaboration.png"'));

  // A career page's picture replaces the drawing on the page and on its Work card.
  const careerRoute = '/work/acme/';
  await create(env, { layout: 'career', slug: 'acme', name: 'Acme' });
  const saved = await (await save(env, { heading: 'Acme', 'visual.image': { src: mediaSrc(1), alt: 'Dashboard' } }, careerRoute)).json();
  await call(env, pageApi(careerRoute, 'publish'), { method: 'POST', body: { savedAt: saved.draft.savedAt } });
  const careerHtml = await (await storedPageResponse(env, careerRoute, (now += 60_000))).text();
  assert.ok(careerHtml.includes(`<div class="project-visual"><img src="${mediaSrc(1)}" alt="Dashboard" loading="lazy"/>`));
  assert.doesNotMatch(careerHtml.split('<main')[1], /<svg/);
  const work = await workIndexWithCreatedPages(env, pages['/work/'], (now += 60_000));
  assert.ok(work.includes(`<a href="/work/acme/" class="project-visual" tabindex="-1" aria-hidden="true"><img src="${mediaSrc(1)}" alt="" loading="lazy"></a>`));
});

const sectionSet = caseStudy.sectionSets[0];
const sectionIds = sectionSet.cards.map((section) => section.id);
/** The section ids a filled case study shows, read from its "On this page" links and from its sections. */
const sectionsShown = (html) => [[...html.split('class="case-nav"')[1].split('</aside>')[0].matchAll(/<a href="#([\w-]+)">/g)].map((match) => match[1]), [...html.matchAll(/<section id="([\w-]+)">/g)].map((match) => match[1])];

test('a case study has spare sections that can be shown, hidden, and reordered', () => {
  assert.deepEqual([sectionSet.key, sectionSet.noun, sectionSet.hiddenByDefault], ['sectionOrder', 'section', ['section-5', 'section-6', 'section-7', 'section-8']]);
  assert.deepEqual(sectionIds, ['overview', 'problem', 'approach', 'outcome', 'section-5', 'section-6', 'section-7', 'section-8']);
  sectionSet.cards.forEach((section, index) => {
    assert.deepEqual([section.prefix, section.nameField, section.parts.length], [`sections.${index}.`, `sections.${index}.nav`, 2]);
    assert.match(section.parts[0], new RegExp(`^<a href="#${section.id}">[^<]*</a>$`));
    assert.match(section.parts[1], new RegExp(`^<section id="${section.id}">[^]*</section>$`));
  });
  const fill = (values) => fillTemplate(caseStudy.template, caseStudy, values);
  const first = ['overview', 'problem', 'approach', 'outcome'];
  assert.deepEqual(sectionsShown(fill({})), [first, first]);
  assert.deepEqual(cardArrangement(sectionSet, {}), { order: sectionIds, hidden: sectionSet.hiddenByDefault });

  // Adding a section shows a spare where it was moved to, in the links and in the page, with its own text.
  const order = ['overview', 'section-5', 'problem', 'outcome', 'approach', 'section-6', 'section-7', 'section-8'];
  const hidden = ['problem', 'section-6', 'section-7', 'section-8'];
  const shown = ['overview', 'section-5', 'outcome', 'approach'];
  const html = fill({ sectionOrder: { order, hidden }, 'sections.4.nav': 'Results & <numbers>', 'sections.4.title': 'What we measured', 'sections.4.blocks': ['One.', 'Two.'], 'sections.1.title': 'Kept while hidden' });
  assert.deepEqual(sectionsShown(html), [shown, shown]);
  assert.ok(html.includes('<a href="#section-5">Results &amp; &lt;numbers&gt;</a>'));
  assert.ok(html.includes('<section id="section-5"><h2>What we measured</h2><p>One.</p><p>Two.</p></section>'));
  // A hidden section leaves nothing behind, not even its edited text.
  assert.doesNotMatch(html, /Kept while hidden|The problem|[-]/);
  // Everything shown, and a single section, both fill cleanly.
  assert.deepEqual(sectionsShown(fill({ sectionOrder: { order: sectionIds, hidden: [] } }))[1], sectionIds);
  assert.deepEqual(sectionsShown(fill({ sectionOrder: { order: sectionIds, hidden: sectionIds.slice(1) } })), [['overview'], ['overview']]);

  // The editor leaves a hidden section's text out of its panels, by these prefixes.
  assert.deepEqual(hiddenSectionPrefixes(caseStudy, {}), ['sections.4.', 'sections.5.', 'sections.6.', 'sections.7.']);
  assert.deepEqual(hiddenSectionPrefixes(caseStudy, { sectionOrder: { order, hidden } }), ['sections.1.', 'sections.5.', 'sections.6.', 'sections.7.']);
  assert.deepEqual(hiddenSectionPrefixes(about, {}), []);

  // The edit preview marks both places, and each can be drawn again on its own with the lists inside it.
  const editing = fillTemplateForEditing(caseStudy.template, caseStudy, { sectionOrder: { order, hidden } });
  for (const region of [0, 1]) {
    const drawn = fillSectionsForEditing(sectionSet, region, caseStudy, { sectionOrder: { order, hidden } });
    assert.ok(editing.includes(`<!--page-list:sectionOrder#${region}-->${drawn}<!--/page-list:sectionOrder#${region}-->`), String(region));
  }
  assert.ok(editing.includes('<section id="section-5"><h2><span data-page-field="sections.4.title">New section heading</span></h2><!--page-list:sections.4.blocks-->'));
  assert.ok(!fill({}).includes('page-list'));
});

test('a section arrangement is validated like a card arrangement and keeps one section shown', () => {
  const check = (value, options) => validatePageValues({ sectionOrder: value }, caseStudy, options);
  const order = [...sectionIds].reverse();
  assert.deepEqual(check({ order, hidden: ['overview'] }), { ok: true, values: { sectionOrder: { order, hidden: ['overview'] } } });
  // The starting arrangement stores nothing.
  assert.deepEqual(check({ order: sectionIds, hidden: sectionSet.hiddenByDefault }), { ok: true, values: {} });
  for (const bad of [{ order: sectionIds, hidden: sectionIds }, { order: sectionIds.slice(1), hidden: [] }, { order: [...sectionIds, 'extra'], hidden: [] }, { order: sectionIds, hidden: ['nope'] }, { order: [...sectionIds.slice(1), 'problem'], hidden: [] }, 'overview', ['overview'], null]) {
    const result = check(bad);
    assert.equal(result.ok, false, JSON.stringify(bad));
    assert.match(result.errors[0].message, /^Sections: Sections on this page/);
  }
  assert.match(check({ order: sectionIds, hidden: sectionIds }).errors[0].message, /keep at least one section shown/);
  // A stored arrangement is fitted to today's sections: unknown ids go, and a spare it never listed stays hidden.
  const stored = check({ order: ['gone', 'problem', 'overview', 'approach', 'outcome'], hidden: ['gone'] }, { stored: true });
  assert.deepEqual(stored.values.sectionOrder, { order: ['problem', 'overview', 'approach', 'outcome', 'section-5', 'section-6', 'section-7', 'section-8'], hidden: sectionSet.hiddenByDefault });
  // Other layouts and code-defined pages have no sections to arrange.
  assert.equal(validatePageValues({ sectionOrder: { order: [], hidden: [] } }, about).ok, false);
  assert.equal(templates.layouts.career.sectionSets, undefined);
});

test('a created case study is served with the sections its owner arranged', async () => {
  const env = { BUCKET: new Bucket() };
  const route = '/portfolio/projects/acme-cli/';
  await create(env, { layout: 'case-study', slug: 'acme-cli', name: 'Acme CLI', choice: 'automation' });
  const state = await (await call(env, pageApi(route))).json();
  assert.deepEqual(state.page.sectionSets[0].cards.map((section) => section.id), sectionIds);
  const order = ['outcome', 'overview', 'section-5', 'problem', 'approach', 'section-6', 'section-7', 'section-8'];
  const hidden = ['problem', 'approach', 'section-6', 'section-7', 'section-8'];
  assert.equal((await save(env, { sectionOrder: { order, hidden: order } }, route)).status, 400);
  const { draft } = await (await save(env, { 'project.name': 'Acme CLI', sectionOrder: { order, hidden }, 'sections.4.nav': 'Numbers', 'sections.4.title': 'By the numbers' }, route)).json();
  assert.equal((await call(env, pageApi(route, 'publish'), { method: 'POST', body: { savedAt: draft.savedAt } })).status, 200);
  const html = await (await storedPageResponse(env, route, Date.now() + 60_000)).text();
  assert.deepEqual(sectionsShown(html), [['outcome', 'overview', 'section-5'], ['outcome', 'overview', 'section-5']]);
  assert.ok(html.includes('<a href="#section-5">Numbers</a>') && html.includes('<section id="section-5"><h2>By the numbers</h2>'));
  assert.doesNotMatch(html, /page-list|[-]/);
  const preview = await (await call(env, `${pageApi(route, 'preview')}&source=draft&mode=edit`)).text();
  assert.ok(preview.includes('<!--page-list:sectionOrder#0--><a href="#outcome">'));
});

test('published created case studies get a homepage tile that follows the Projects card order', async () => {
  const env = { BUCKET: new Bucket() };
  const home = pages['/'];
  assert.ok(home.includes('<!--post:apple-ecosystem-->') && home.includes('<!--/post:apple-ecosystem--><!--created-posts--><!--/created-posts--></div>'));
  assert.ok(pages['/portfolio/'].includes('<!--created-posts--><!--/created-posts-->'));
  let now = Date.now();
  // Nothing created: the page is returned as it is.
  assert.equal(await homepageWithCreatedProjects(env, home, now), home);
  const publishStudy = async (slug, name, extra = {}) => {
    await create(env, { layout: 'case-study', slug, name, choice: 'automation' });
    const route = `/portfolio/projects/${slug}/`;
    const { draft } = await (await save(env, { 'project.name': name, ...extra }, route)).json();
    assert.equal((await call(env, pageApi(route, 'publish'), { method: 'POST', body: { savedAt: draft.savedAt } })).status, 200);
  };
  await create(env, { layout: 'career', slug: 'acme', name: 'Acme' });
  await create(env, { layout: 'case-study', slug: 'draft-only', name: 'Draft only', choice: 'automation' });
  await addMedia(env, 1, {});
  await publishStudy('acme-cli', 'Acme <CLI>', { 'project.image': { src: mediaSrc(1), alt: 'CLI' } });
  await publishStudy('beta-app', 'Beta app');
  const tiles = (html) => [...html.split('<!--created-posts-->')[1].split('<!--/created-posts-->')[0].matchAll(/<a class="creator-post-tile tile-created" href="([^"]+)"/g)].map((match) => match[1]);
  const filled = await homepageWithCreatedProjects(env, home, (now += 60_000));
  // Only published case studies, in creation order; never career pages or unpublished drafts.
  assert.deepEqual(tiles(filled), ['/portfolio/projects/acme-cli/', '/portfolio/projects/beta-app/']);
  assert.ok(filled.includes(`<a class="creator-post-tile tile-created" href="/portfolio/projects/acme-cli/" aria-label="Open project: Acme &lt;CLI&gt;. Kind of project · Status. One or two sentences on what this project is and who it is for."><img src="${mediaSrc(1)}" alt="" width="720" height="720" loading="lazy"><span class="sp-tile-bar">Acme &lt;CLI&gt;</span></a>`));
  assert.ok(filled.includes(`href="/portfolio/projects/beta-app/" aria-label="Open project: Beta app. `) && filled.includes(`<img src="${caseStudy.card.image}" alt="" width="720"`));
  // A plain link: the profile script opens post views only for data-post-link tiles.
  assert.doesNotMatch(filled.split('<!--created-posts-->')[1].split('<!--/created-posts-->')[0], /data-post-link/);
  // Everything outside the slot is the built page.
  assert.equal(filled.replace(/<!--created-posts-->[^]*<!--\/created-posts-->/, '<!--created-posts--><!--/created-posts-->'), home);

  // Reordering and hiding cards on the Projects page reorders and hides the tiles.
  const state = await (await call(env, pageApi('/portfolio/projects/'))).json();
  const ids = state.page.cardSets[0].cards.map((card) => card.id);
  const order = [...ids.filter((id) => id !== 'acme-cli' && id !== 'beta-app'), 'beta-app', 'acme-cli'];
  const { draft } = await (await save(env, { cardOrder: { order, hidden: [] } }, '/portfolio/projects/')).json();
  await call(env, pageApi('/portfolio/projects/', 'publish'), { method: 'POST', body: { savedAt: draft.savedAt } });
  assert.deepEqual(tiles(await homepageWithCreatedProjects(env, home, (now += PUBLISHED_PAGE_CACHE_MS + 1))), ['/portfolio/projects/beta-app/', '/portfolio/projects/acme-cli/']);
  const hide = await (await save(env, { cardOrder: { order, hidden: ['beta-app'] } }, '/portfolio/projects/')).json();
  await call(env, pageApi('/portfolio/projects/', 'publish'), { method: 'POST', body: { savedAt: hide.draft.savedAt } });
  assert.deepEqual(tiles(await homepageWithCreatedProjects(env, home, (now += PUBLISHED_PAGE_CACHE_MS + 1))), ['/portfolio/projects/acme-cli/']);

  // Unpublishing removes the tile; storage that cannot be read leaves the built page.
  assert.equal((await call(env, pageApi('/portfolio/projects/acme-cli/', 'unpublish'), { method: 'POST' })).status, 200);
  assert.equal(await homepageWithCreatedProjects(env, home, (now += 60_000)), home);
  assert.equal(await homepageWithCreatedProjects({ BUCKET: { get: async () => { throw new Error('down'); }, list: async () => { throw new Error('down'); } } }, home, (now += 60_000)), home);
});

test('the Work index cards, created ones included, can be reordered and hidden with their text still editable', async () => {
  const workPage = templates.pages.find((page) => page.route === '/work/');
  const [set] = workPage.sectionSets;
  const builtIds = ['/portfolio/projects/auralogbook/', '/portfolio/projects/apple-ecosystem/', '/portfolio/projects/dynamic-folder-structures/', '/portfolio/projects/notion-api-shortcuts/'];
  assert.deepEqual([set.key, set.group, set.label, set.noun, set.hiddenByDefault], ['cardOrder', 'Work', 'Work cards', 'card', []]);
  assert.deepEqual(set.cards.map((card) => [card.id, card.nameField]), builtIds.map((id, index) => [id, `cards.${index}.title`]));
  const entry = templates.routes['/work/'];
  const cardHrefs = (html) => [...html.matchAll(/<a class="worklink" href="([^"]+)"/g)].map((match) => match[1]);
  assert.equal(fillTemplate(entry.template, workPage), pages['/work/']);
  const reordered = fillTemplate(entry.template, workPage, { cardOrder: { order: [...builtIds].reverse(), hidden: [builtIds[1]] }, 'cards.0.title': 'Edited <title>' });
  assert.deepEqual(cardHrefs(reordered), [builtIds[3], builtIds[2], builtIds[0]]);
  assert.ok(reordered.includes('<h3>Edited &lt;title&gt;</h3>'));
  assert.equal(validatePageValues({ cardOrder: { order: builtIds, hidden: builtIds } }, workPage).errors[0].message, 'Work: Work cards: keep at least one card shown.');

  // A created career page's card joins the set and is arranged like the others.
  const env = { BUCKET: new Bucket() };
  await create(env, { layout: 'career', slug: 'acme', name: 'Acme' });
  const { draft } = await (await save(env, { heading: 'Acme role' }, '/work/acme/')).json();
  await call(env, pageApi('/work/acme/', 'publish'), { method: 'POST', body: { savedAt: draft.savedAt } });
  const state = await (await call(env, pageApi('/work/'))).json();
  assert.deepEqual(state.page.sectionSets[0].cards.map((card) => card.id), [...builtIds, '/work/acme/']);
  assert.equal(state.page.sectionSets[0].cards.at(-1).name, 'Acme role');
  const order = ['/work/acme/', ...builtIds];
  const saved = await (await save(env, { cardOrder: { order, hidden: [builtIds[0]] } }, '/work/')).json();
  assert.equal((await call(env, pageApi('/work/', 'publish'), { method: 'POST', body: { savedAt: saved.draft.savedAt } })).status, 200);
  let now = Date.now() + PUBLISHED_PAGE_CACHE_MS + 60_000;
  assert.deepEqual(cardHrefs(await publishedPageText(env, '/work/', now)), ['/work/acme/', builtIds[1], builtIds[2], builtIds[3]]);
  // The editor preview marks the region so a change redraws it in place.
  const preview = await (await call(env, `${pageApi('/work/', 'preview')}&source=draft&mode=edit`)).text();
  assert.ok(preview.includes('<!--page-list:cardOrder#0--><article class="project"><a href="/work/acme/"'));
  // Unpublishing the created page drops its card; the saved order still applies to the rest.
  await call(env, pageApi('/work/acme/', 'unpublish'), { method: 'POST' });
  assert.deepEqual(cardHrefs(await publishedPageText(env, '/work/', (now += PUBLISHED_PAGE_CACHE_MS + 60_000))), [builtIds[1], builtIds[2], builtIds[3]]);
});

test('built-in component overrides can be unpublished and republished with owner audit', async () => {
  const env = { BUCKET: new Bucket() };
  const route = '/about/';
  const saved = await (await save(env, { [eyebrow.key]: 'Synthetic profile' }, route)).json();
  assert.equal(saved.draft.updatedBy, owner['oai-authenticated-user-id']);
  const live = await (await call(env, pageApi(route, 'publish'), { method: 'POST', body: { savedAt: saved.draft.savedAt } })).json();
  assert.equal(live.published.updatedBy, owner['oai-authenticated-user-id']);
  assert.ok((await publishedPageText(env, route)).includes('Synthetic profile'));
  assert.equal((await call(env, pageApi(route, 'unpublish'), { method: 'POST', headers: other, body: { versionId: live.published.versionId } })).status, 403);
  assert.equal((await call(env, pageApi(route, 'unpublish'), { method: 'POST', body: { versionId: 'stale' } })).status, 409);
  assert.equal((await call(env, pageApi(route, 'unpublish'), { method: 'POST', body: { versionId: live.published.versionId } })).status, 200);
  assert.equal(await publishedPageText(env, route), null);
  const state = await (await call(env, pageApi(route))).json();
  assert.equal(state.published, null);
  assert.equal(state.draft.updatedBy, owner['oai-authenticated-user-id']);
  assert.equal(state.versions.length, 1);
  const again = await (await call(env, pageApi(route, 'publish'), { method: 'POST', body: { savedAt: saved.draft.savedAt } })).json();
  assert.ok(again.published);
  assert.ok((await publishedPageText(env, route)).includes('Synthetic profile'));
});

test('selective publication keeps unrelated drafts private and rejects stale or unauthorized requests', async () => {
  const env = { BUCKET: new Bucket() };
  const groups = pageComponentGroups(about);
  const first = groups.find(group => group.keys.includes(eyebrow.key));
  const second = groups.find(group => group.id !== first.id && group.keys.some(key => about.fields.some(field => field.key === key)));
  const secondKey = second.keys.find(key => about.fields.some(field => field.key === key));
  const { draft } = await (await save(env, { [eyebrow.key]: 'First public', [secondKey]: 'Private second' })).json();
  const path = pageApi('/about/', 'component');
  const body = { group: first.id, mode: 'publish', savedAt: draft.savedAt, versionId: null };
  assert.equal((await call(env, path, { method: 'POST', body, headers: other })).status, 403);
  const response = await call(env, path, { method: 'POST', body });
  assert.equal(response.status, 200);
  const { published } = await response.json();
  assert.equal(published.values[eyebrow.key], 'First public');
  assert.equal(published.values[secondKey], undefined);
  assert.equal((await call(env, path, { method: 'POST', body })).status, 409);
  const reset = await call(env, path, { method: 'POST', body: { group: first.id, mode: 'unpublish', versionId: published.versionId } });
  assert.equal(reset.status, 200);
  assert.equal((await reset.json()).published.values[eyebrow.key], undefined);
  assert.deepEqual((await (await call(env, pageApi('/about/'))).json()).draft.values, draft.values);
  assert.deepEqual(replacePageComponent({ a: 'live', b: 'live' }, { a: 'new', b: 'private' }, { id: 'a', label: 'A', keys: ['a'] }), { a: 'new', b: 'live' });
});

test('created-page unpublish retains a private audit event across republishing', async () => {
  const env = { BUCKET: new Bucket() };
  const route = '/work/audit-example/';
  await create(env, { layout: 'career', slug: 'audit-example', name: 'Example' });
  const { draft } = await (await save(env, { heading: 'Example heading' }, route)).json();
  const publish = () => call(env, pageApi(route, 'publish'), { method: 'POST', body: { savedAt: draft.savedAt } });
  const { published } = await (await publish()).json();
  await call(env, pageApi(route, 'unpublish'), { method: 'POST' });
  assert.equal(await storedPageResponse(env, route), null);
  const auditKeys = [...env.BUCKET.data.keys()].filter(key => key.includes('/audit/'));
  assert.equal(auditKeys.length, 1);
  const audit = await (await env.BUCKET.get(auditKeys[0])).json();
  assert.equal(audit.action, 'unpublish');
  assert.equal(audit.versionId, published.versionId);
  assert.equal(audit.by, 'owner-site-id');
  assert.ok(Number.isFinite(Date.parse(audit.at)));
  await publish();
  assert.ok(await env.BUCKET.get(auditKeys[0]));
});

test('selective section visibility preserves other sections and their order', () => {
  const layout = templates.layouts['case-study'];
  const group = pageComponentGroups(layout).find(item => item.id.startsWith('section:'));
  const set = layout.sectionSets[0];
  const id = set.cards[0].id;
  const result = componentSectionVisibility(layout, group, {}, null);
  assert.ok(result[set.key].hidden.includes(id));
  assert.deepEqual(result[set.key].order, set.cards.map(card => card.id));
});
