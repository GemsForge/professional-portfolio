import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  DEFAULT_HOMEPAGE_CONTENT,
  HOMEPAGE_FIELDS,
  HOMEPAGE_POSTS,
  NETWORK_ERROR,
  applyHomepageContent,
  describeRestoreLoss,
  hasUnpublishedChanges,
  isLastVisiblePost,
  linkError,
  requestJson,
  sameHomepageContent,
  togglePostHidden,
  validateHomepageContent,
} from '../lib/homepage-content.ts';
import { PROJECT_REGISTRY } from '../lib/project-registry.ts';
import { PUBLISHED_CACHE_MS, publishedHomepage, siteContentRequest } from '../lib/site-content-server.ts';
import { PORTFOLIO_POSTS } from '../scripts/project-catalog.mts';
// Owner requests use the active site's first owner, so they pass for any site (#165).
import { SITE_CONFIG } from '../lib/site-config.mjs';
import { siteSource } from "./site-page-source.mjs";

/**
 * Homepage content editing (#158): validation, owner-only access, draft and
 * public separation, publish, restore, and the media library photo.
 */

/** In-memory stand-in for the R2 bucket with etag-conditional writes. */
class Bucket {
  data = new Map(); version = 0;
  async put(key, value, options = {}) { const old = this.data.get(key); const cond = options.onlyIf; if (cond instanceof Headers ? cond.get('If-None-Match') === '*' && old : cond && old?.etag !== cond.etagMatches) return null; const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value; const etag = String(++this.version); this.data.set(key, { bytes, etag }); return { etag }; }
  async get(key) { const item = this.data.get(key); return item ? { etag: item.etag, body: item.bytes, json: async () => JSON.parse(new TextDecoder().decode(item.bytes)) } : null; }
  async list({ prefix }) { return { objects: [...this.data.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false }; }
  async delete(keys) { for (const k of Array.isArray(keys) ? keys : [keys]) this.data.delete(k); }
}

const site = 'https://www.gemsforge.com';
const API = '/api/site-content/homepage';
const owner = { 'oai-authenticated-user-id': 'owner-site-id', 'oai-authenticated-user-email': SITE_CONFIG.ownerEmails[0], Origin: site };
const other = { 'oai-authenticated-user-id': 'other', 'oai-authenticated-user-email': 'other@example.com', Origin: site };
const homeSource = await siteSource('/');
const pages = JSON.parse(await readFile(new URL('../lib/static-pages.json', import.meta.url), 'utf8'));
const context = { homeHtml: pages['/'] };

function call(env, path, { method = 'GET', body, headers = owner } = {}) {
  const init = { method, headers: { ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) } };
  if (body) init.body = JSON.stringify(body);
  return siteContentRequest(new Request(site + path, init), env, context);
}
/** Saves a draft the way the editor does: based on the draft currently stored (#186 review). */
async function save(env, content) {
  const stored = await env.BUCKET.get('site-content/homepage/draft.json');
  const baseSavedAt = stored ? (await stored.json()).savedAt : null;
  return call(env, API, { method: 'PUT', body: { content, baseSavedAt } });
}
/** Restores a version the way the editor does: based on the draft currently stored. */
async function restore(env, versionId) {
  const stored = await env.BUCKET.get('site-content/homepage/draft.json');
  const baseSavedAt = stored ? (await stored.json()).savedAt : null;
  return call(env, `${API}/restore`, { method: 'POST', body: { versionId, baseSavedAt } });
}
/** Publishes the way the editor does: naming the savedAt of the draft currently stored. */
async function publishDraft(env) {
  const stored = await env.BUCKET.get('site-content/homepage/draft.json');
  const savedAt = stored ? (await stored.json()).savedAt : null;
  return call(env, `${API}/publish`, { method: 'POST', body: { savedAt } });
}
const edited = (patch = {}) => ({ ...structuredClone(DEFAULT_HOMEPAGE_CONTENT), ...patch });

test('the built-in content renders exactly the homepage source, so slots and defaults cannot drift', () => {
  assert.equal(applyHomepageContent(homeSource, DEFAULT_HOMEPAGE_CONTENT), homeSource);
  assert.equal(applyHomepageContent(pages['/'], DEFAULT_HOMEPAGE_CONTENT), pages['/']);
  for (const field of HOMEPAGE_FIELDS) {
    assert.equal((homeSource.match(new RegExp(`<!--home:${field}-->`, 'g')) || []).length, 1, `${field} slot`);
  }
  assert.deepEqual(validateHomepageContent(DEFAULT_HOMEPAGE_CONTENT), { ok: true, content: DEFAULT_HOMEPAGE_CONTENT });
});

test('applied content is escaped and keeps the homepage layout and its slot markers', () => {
  const html = applyHomepageContent(homeSource, edited({ name: 'Diamond "D" Brown & Co', links: [{ label: 'Email', href: 'mailto:hello@example.com' }, { label: 'Site', href: 'https://example.com/a?b=1&c=2' }] }));
  assert.match(html, /<h1 id="creator-name"><!--home:name-->Diamond &quot;D&quot; Brown &amp; Co<!--\/home:name--><\/h1>/);
  assert.match(html, /<a href="mailto:hello@example.com">Email<\/a><a href="https:\/\/example.com\/a\?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">Site<\/a>/);
  assert.equal(applyHomepageContent(html, DEFAULT_HOMEPAGE_CONTENT), homeSource, 'rendering again restores the defaults');
  assert.throws(() => applyHomepageContent('<main></main>', DEFAULT_HOMEPAGE_CONTENT), /no name slot/);
});

test('invalid links, unsupported fields, and unsafe markup are rejected with field paths', () => {
  const result = validateHomepageContent({
    ...edited(),
    script: 'x',
    role: '<script>alert(1)</script>',
    highlights: ['ok', ''],
    links: [{ label: 'Bad', href: 'javascript:alert(1)' }, { label: 'Proto', href: '//evil.example' }],
    avatar: { src: 'https://evil.example/a.png', alt: '' },
  });
  assert.equal(result.ok, false);
  const fields = result.errors.map((error) => error.field);
  for (const field of ['script', 'role', 'highlights.1', 'links.0.href', 'links.1.href', 'avatar.src', 'avatar.alt']) assert.ok(fields.includes(field), `${field} rejected`);
  assert.match(result.errors.find((error) => error.field === 'role').message, /plain text/);
  assert.equal(validateHomepageContent(edited({ highlights: Array(7).fill('x') })).ok, false);
  assert.equal(validateHomepageContent(edited({ name: 'x'.repeat(61) })).ok, false);
  assert.equal(linkError('/about/'), null);
  assert.equal(linkError('https://github.com/GemsForge'), null);
  assert.equal(linkError('mailto:diamond@example.com'), null);
  assert.match(linkError('http://example.com'), /only site paths/);
  assert.match(linkError('data:text/html,hi'), /only site paths/);
  assert.match(linkError('/a" onclick="x'), /quotes/);
  // Browsers treat "\\" like "/", so these would leave the site (review of #186).
  assert.match(linkError('/\\evil.example'), /backslashes/);
  assert.match(linkError('/about\\..\\x'), /backslashes/);
});

test('anonymous visitors and other users cannot read drafts, preview, or change content', async () => {
  const env = { BUCKET: new Bucket() };
  for (const path of [API, `${API}/preview`]) {
    assert.equal((await call(env, path, { headers: {} })).status, 401);
    assert.equal((await call(env, path, { headers: other })).status, 403);
  }
  assert.equal((await call(env, API, { method: 'PUT', body: { content: edited() }, headers: other })).status, 403);
  assert.equal((await call(env, `${API}/publish`, { method: 'POST', headers: { 'Origin': site } })).status, 401);
  assert.equal((await call(env, API, { method: 'PUT', body: { content: edited() }, headers: { ...owner, Origin: 'https://elsewhere.example' } })).status, 403);
  assert.equal(env.BUCKET.data.size, 0);
});

test('drafts stay private until published, and restore publishes an earlier version again', async () => {
  const env = { BUCKET: new Bucket() };
  assert.equal(await publishedHomepage(env, pages['/']), pages['/'], 'nothing published: built page');
  assert.equal((await call(env, `${API}/publish`, { method: 'POST' })).status, 409, 'publish needs a saved draft');

  const first = await save(env, edited({ role: 'First role' }));
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('cache-control'), 'private, no-store');
  assert.doesNotMatch(await publishedHomepage(env, pages['/']), /First role/, 'saving a draft does not publish');
  const preview = await call(env, `${API}/preview?source=draft`);
  assert.match(await preview.text(), /<!--home:role-->First role<!--\/home:role-->/);
  assert.equal(preview.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.equal(preview.headers.get('content-security-policy'), "frame-ancestors 'self'");

  const published = await (await publishDraft(env)).json();
  assert.match(await publishedHomepage(env, pages['/']), /<!--home:role-->First role<!--\/home:role-->/);

  await save(env, edited({ role: 'Second role' }));
  await publishDraft(env);
  await save(env, edited({ role: 'Unpublished idea' }));
  assert.match(await publishedHomepage(env, pages['/']), /Second role/);
  assert.doesNotMatch(await publishedHomepage(env, pages['/']), /Unpublished idea/);

  const state = await (await call(env, API)).json();
  assert.equal(state.versions.length, 2);
  assert.equal(state.draft.content.role, 'Unpublished idea');
  assert.equal(state.published.content.role, 'Second role');

  assert.equal((await call(env, `${API}/restore`, { method: 'POST', body: { versionId: '../../secret' } })).status, 400);
  const restored = await (await restore(env, published.published.versionId)).json();
  assert.equal(restored.published.restoredFrom, published.published.versionId);
  assert.equal(restored.draft.content.role, 'First role');
  assert.match(await publishedHomepage(env, pages['/']), /First role/);
  assert.equal((await (await call(env, API)).json()).versions.length, 3, 'restore adds a version instead of rewriting history');
});

test('invalid drafts are rejected and a broken published record falls back to the built page', async () => {
  const env = { BUCKET: new Bucket() };
  const response = await save(env, edited({ focus: '<b>bold</b>' }));
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.equal(body.errors[0].field, 'focus');
  assert.equal(env.BUCKET.data.size, 0);
  await env.BUCKET.put('site-content/homepage/published.json', JSON.stringify({ content: { name: '<script>' } }));
  assert.equal(await publishedHomepage(env, pages['/']), pages['/']);
  assert.equal(await publishedHomepage({}, pages['/']), pages['/']);
});

test('a media library photo is published with the homepage and must still exist', async () => {
  const env = { BUCKET: new Bucket() };
  const id = '11111111-2222-4333-8444-555555555555';
  await env.BUCKET.put(`portfolio/records/${id}.json`, JSON.stringify({ id, project: 'homepage', alt: 'Portrait', published: false, contentType: 'image/png', kind: 'image' }));
  const avatar = { src: `/api/media/${id}`, alt: 'Diamond at a desk.' };
  await save(env, edited({ avatar }));
  assert.equal((await (await env.BUCKET.get(`portfolio/records/${id}.json`)).json()).published, false, 'draft keeps the photo private');
  assert.equal((await publishDraft(env)).status, 200);
  assert.equal((await (await env.BUCKET.get(`portfolio/records/${id}.json`)).json()).published, true);
  assert.match(await publishedHomepage(env, pages['/']), new RegExp(`<img class="sp-avatar" src="/api/media/${id}" alt="Diamond at a desk."`));

  await env.BUCKET.delete(`portfolio/records/${id}.json`);
  await save(env, edited({ avatar, role: 'Changed' }));
  const missing = await publishDraft(env);
  assert.equal(missing.status, 400);
  assert.match((await missing.json()).errors[0].message, /removed from the media library/);
});

test('the worker serves published content on the homepage and keeps the API owner-only', async () => {
  const [worker, editor, hook] = await Promise.all([
    readFile(new URL('../build/sites-worker.ts', import.meta.url), 'utf8'),
    readFile(new URL('../components/homepage-editor.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../hooks/use-homepage-editor.ts', import.meta.url), 'utf8'),
  ]);
  assert.match(worker, /if\(route==='\/'\|\|route==='\/portfolio\/'\) return new Response\(await publishedHomepage\(env,await homepageWithCreatedProjects\(env,page\)\)/);
  assert.match(worker, /return siteContentRequest\(request,env,\{homeHtml:/);
  assert.doesNotMatch(editor + hook, /from "[^"]*site-content-server/, 'the client bundle never imports the server module');
  assert.doesNotMatch(editor, /dangerouslySetInnerHTML/);
});

test('a draft image from a project folder is refused instead of being published into its gallery', async () => {
  const env = { BUCKET: new Bucket() };
  const id = '22222222-2222-4333-8444-555555555555';
  await env.BUCKET.put(`portfolio/records/${id}.json`, JSON.stringify({ id, project: 'auralogbook', alt: 'Screen', published: false, contentType: 'image/png', kind: 'image' }));
  await save(env, edited({ avatar: { src: `/api/media/${id}`, alt: 'Screen.' } }));
  const response = await publishDraft(env);
  assert.equal(response.status, 400);
  assert.match((await response.json()).errors[0].message, /unpublished draft in a project folder/);
  assert.equal((await (await env.BUCKET.get(`portfolio/records/${id}.json`)).json()).published, false, 'the project draft stays private');
  assert.equal(await publishedHomepage(env, pages['/']), pages['/'], 'nothing was published');

  // An already published project image may be reused as-is.
  await env.BUCKET.put(`portfolio/records/${id}.json`, JSON.stringify({ id, project: 'auralogbook', alt: 'Screen', published: true, contentType: 'image/png', kind: 'image' }));
  assert.equal((await publishDraft(env)).status, 200);
});

test('the live homepage falls back to the built-in portrait when its photo is unpublished or deleted', async () => {
  const env = { BUCKET: new Bucket() };
  const id = '33333333-2222-4333-8444-555555555555';
  const key = `portfolio/records/${id}.json`;
  await env.BUCKET.put(key, JSON.stringify({ id, project: 'homepage', alt: 'Portrait', published: false, contentType: 'image/png', kind: 'image' }));
  await save(env, edited({ role: 'Photo role', avatar: { src: `/api/media/${id}`, alt: 'New photo.' } }));
  assert.equal((await publishDraft(env)).status, 200);
  const builtIn = '<img class="sp-avatar" src="/assets/profile-avatar-320.jpg" alt="Diamond Brown smiling at the camera."';
  assert.match(await publishedHomepage(env, pages['/']), new RegExp(`src="/api/media/${id}"`));

  const record = await (await env.BUCKET.get(key)).json();
  await env.BUCKET.put(key, JSON.stringify({ ...record, published: false }));
  // Media changes made in Project assets show once the 30-second cache expires.
  let html = await publishedHomepage(env, pages['/'], Date.now() + PUBLISHED_CACHE_MS);
  assert.ok(html.includes(builtIn), 'unpublished photo falls back');
  assert.match(html, /Photo role/, 'the rest of the published content stays');

  await env.BUCKET.delete(key);
  html = await publishedHomepage(env, pages['/'], Date.now() + 2 * PUBLISHED_CACHE_MS);
  assert.ok(html.includes(builtIn), 'deleted photo falls back');
  assert.doesNotMatch(html, /\/api\/media\//);
});

test('editor requests never throw, so a failed save or publish always re-enables the editor', async () => {
  const offline = async () => { throw new TypeError('Failed to fetch'); };
  assert.deepEqual(await requestJson('/api/site-content/homepage', { method: 'PUT' }, offline), { error: NETWORK_ERROR });
  const html = async () => new Response('<h1>Bad gateway</h1>', { status: 502 });
  assert.deepEqual(await requestJson('/x', undefined, html), { error: 'Something went wrong. Please try again.', errors: undefined });
  const invalidBody = async () => Response.json({ error: 'Fix the highlighted fields and try again.', errors: [{ field: 'name', message: 'Name heading is required.' }] }, { status: 400 });
  assert.equal((await requestJson('/x', undefined, invalidBody)).errors[0].field, 'name');
  assert.deepEqual(await requestJson('/x', undefined, async () => Response.json({ saved: true })), { data: { saved: true } });
  // The hook and editor only call the API through requestJson.
  const hook = await readFile(new URL('../hooks/use-homepage-editor.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(hook, /\bfetch\(/);
});

test('restore asks first only when it would replace unsaved edits or a draft that differs from the live page', async () => {
  const live = { content: edited({ role: 'Live role' }) };
  assert.ok(describeRestoreLoss({ dirty: true, draft: null, published: null }), 'unsaved edits');
  assert.ok(describeRestoreLoss({ dirty: false, draft: { content: edited({ role: 'Work in progress' }) }, published: live }), 'saved draft differs');
  assert.equal(describeRestoreLoss({ dirty: false, draft: { content: edited({ role: 'Live role' }) }, published: live }), null, 'draft matches the live page');
  assert.equal(describeRestoreLoss({ dirty: false, draft: null, published: live }), null, 'no draft');
  assert.equal(describeRestoreLoss({ dirty: false, draft: { content: edited() }, published: null }), null, 'draft matches the built-in page');
  const editor = await readFile(new URL('../components/homepage-editor.tsx', import.meta.url), 'utf8');
  assert.match(editor, /const lost = describeRestoreLoss\(\{ dirty, draft, published \}\);\s*if \(lost && !window\.confirm\(/);
  assert.doesNotMatch(editor, /onClick=\{\(\) => void editor\.restoreVersion/, 'restore buttons go through the confirmation');
});

test('a failed first load shows an error with a retry instead of a misleading form', async () => {
  const [editor, hook] = await Promise.all([
    readFile(new URL('../components/homepage-editor.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../hooks/use-homepage-editor.ts', import.meta.url), 'utf8'),
  ]);
  const errorView = editor.split('if (status === "error") {')[1]?.split('\n  }')[0] ?? '';
  assert.match(errorView, /role="alert"/);
  assert.match(errorView, /onClick=\{\(\) => void editor\.retry\(\)\}>Try again</);
  assert.doesNotMatch(errorView, /<form|Visitors see/, 'no form or publish state is shown without the saved state');
  assert.ok(editor.indexOf('if (status === "error")') < editor.indexOf('<form'), 'the error view returns before the form renders');
  assert.match(hook, /const retry = useCallback\(async \(\) => \{\s*setMessage\(""\);\s*setStatus\("loading"\);\s*apply\(await fetchEditorState\(\), true\);/);
});

test('a draft saved in another tab is not overwritten, and publish sends only the draft the owner saw', async () => {
  const env = { BUCKET: new Bucket() };
  const first = await (await save(env, edited({ role: 'Tab A' }))).json();
  // Tab B loaded the same draft, then tab A saves again.
  await save(env, edited({ role: 'Tab A again' }));
  const stale = await call(env, API, { method: 'PUT', body: { content: edited({ role: 'Tab B' }), baseSavedAt: first.draft.savedAt } });
  assert.equal(stale.status, 409);
  assert.match((await stale.json()).error, /changed in another tab or window/);
  assert.equal((await (await call(env, API)).json()).draft.content.role, 'Tab A again', 'the newer draft is kept');
  // A tab that never saw a draft cannot overwrite one either.
  assert.equal((await call(env, API, { method: 'PUT', body: { content: edited(), baseSavedAt: null } })).status, 409);
  // Publish names the draft it means; a newer one saved elsewhere is not published blindly.
  assert.equal((await call(env, `${API}/publish`, { method: 'POST', body: { savedAt: first.draft.savedAt } })).status, 409);
  assert.equal(await publishedHomepage(env, pages['/']), pages['/']);
  const current = (await (await call(env, API)).json()).draft;
  assert.equal((await call(env, `${API}/publish`, { method: 'POST', body: { savedAt: current.savedAt } })).status, 200);
});

test('publishing content that is already live adds no version', async () => {
  const env = { BUCKET: new Bucket() };
  await save(env, edited());
  const builtIn = await (await publishDraft(env)).json();
  assert.equal(builtIn.unchanged, true, 'the built-in content is already what visitors see');
  await save(env, edited({ role: 'New role' }));
  assert.equal((await publishDraft(env)).status, 200);
  const again = await (await publishDraft(env)).json();
  assert.equal(again.unchanged, true);
  const state = await (await call(env, API)).json();
  assert.equal(state.versions.length, 1);
  assert.deepEqual(Object.keys(state.versions[0]).sort(), ['publishedAt', 'versionId'], 'history rows carry no unused fields');
});

test('the published homepage is reused for 30 seconds, and a publish in this isolate shows at once', async () => {
  const env = { BUCKET: new Bucket() };
  let reads = 0;
  const get = env.BUCKET.get.bind(env.BUCKET);
  env.BUCKET.get = (key) => { if (key === 'site-content/homepage/published.json') reads += 1; return get(key); };
  const start = Date.now();
  await publishedHomepage(env, pages['/'], start);
  await publishedHomepage(env, pages['/'], start + PUBLISHED_CACHE_MS - 1);
  assert.equal(reads, 1, 'second visit inside the window skips R2');
  await save(env, edited({ role: 'Cached role' }));
  await publishDraft(env);
  assert.match(await publishedHomepage(env, pages['/'], start + 1), /Cached role/, 'publish clears the cache');
  // A change made by another isolate appears once the window passes.
  const record = JSON.parse(new TextDecoder().decode(env.BUCKET.data.get('site-content/homepage/published.json').bytes));
  await env.BUCKET.put('site-content/homepage/published.json', JSON.stringify({ ...record, content: edited({ role: 'Other isolate' }) }));
  assert.match(await publishedHomepage(env, pages['/'], start + 2), /Cached role/);
  assert.match(await publishedHomepage(env, pages['/'], start + 2 + PUBLISHED_CACHE_MS), /Other isolate/);
});

test('publish is offered only for real changes, and the restore prompt names exactly what would be lost', () => {
  const live = { content: edited({ role: 'Live' }) };
  const differs = { content: edited({ role: 'Draft' }) };
  assert.equal(hasUnpublishedChanges({ dirty: false, draft: { content: live.content }, published: live }), false);
  assert.equal(hasUnpublishedChanges({ dirty: false, draft: null, published: live }), false);
  assert.equal(hasUnpublishedChanges({ dirty: false, draft: differs, published: live }), true);
  assert.equal(hasUnpublishedChanges({ dirty: true, draft: null, published: live }), true);
  assert.equal(hasUnpublishedChanges({ dirty: false, draft: null, published: live, photoUnpublished: true }), true, 'publishing again brings back a hidden photo');
  assert.equal(describeRestoreLoss({ dirty: true, draft: null, published: live }), 'your unsaved changes', 'no saved draft is mentioned when there is none');
  assert.equal(describeRestoreLoss({ dirty: true, draft: { content: live.content }, published: live }), 'your unsaved changes');
  assert.equal(describeRestoreLoss({ dirty: true, draft: differs, published: live }), 'your unsaved changes and your saved draft');
  assert.equal(describeRestoreLoss({ dirty: false, draft: differs, published: live }), 'your saved draft');
  assert.equal(describeRestoreLoss({ dirty: false, draft: null, published: live }), null);
});

test('the editor focuses the error summary and the row that replaces a removed one', async () => {
  const editor = await readFile(new URL('../components/homepage-editor.tsx', import.meta.url), 'utf8');
  assert.match(editor, /useEffect\(\(\) => \{\s*if \(errors\.length\) summaryRef\.current\?\.focus\(\);\s*\}, \[errors\]\);/);
  assert.match(editor, /className="home-error-summary"[^>]*tabIndex=\{-1\} ref=\{summaryRef\}/);
  assert.match(editor, /focusAfterRender\(fieldId\(`highlights\.\$\{Math\.min\(index, content\.highlights\.length - 2\)\}`\)\)/);
  assert.match(editor, /focusAfterRender\(fieldId\(`links\.\$\{Math\.min\(index, content\.links\.length - 2\)\}\.label`\)\)/);
  assert.match(editor, /disabled=\{busy \|\| !publishable\}/);
  assert.match(editor, /Publishing makes it public again\./, 'a hidden photo is called out before it is re-shared (#187 review)');
  assert.match(editor, /aria-describedby=\{publishHint \? "home-publish-hint" : undefined\}/);
});

test('the workspace editor keeps actions in the top bar and routes errors to their section (#235)', async () => {
  const [editor, shell, routes, css] = await Promise.all([
    readFile(new URL('../components/homepage-editor.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/studio-workspace.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../lib/studio-routes.ts', import.meta.url), 'utf8'),
    readFile(new URL('../app/admin/studio.css', import.meta.url), 'utf8'),
  ]);
  assert.match(routes, /export const STUDIO_ACTIONS_SLOT_ID = "studio-topbar-actions";/);
  assert.match(shell, /<div className="studio-topbar-actions" id=\{STUDIO_ACTIONS_SLOT_ID\} \/>/, 'the shell renders the actions slot');
  assert.doesNotMatch(shell, /<SiteHeader|<SiteFooter|className="wrap/, 'studio pages fill the window without the public header, footer or wrapper');
  assert.match(shell, /<a className="skip" href="#main">Skip to content<\/a>/, 'the studio keeps a skip link');
  assert.match(editor, /actionsSlot \? createPortal\(actions, actionsSlot\) : actions/, 'actions fall back to the page when the slot is missing');
  assert.match(editor, /<button type="submit" form=\{FORM_ID\}/, 'Save in the top bar still submits and validates the form');
  assert.match(editor, /if \(errors\.length\) setSection\(sectionOf\(errors\[0\]\.field\)\);/, 'a failed save opens the first error section');
  assert.match(editor, /flushSync\(\(\) => setSection\(sectionOf\(error\.field\)\)\);\s*document\.getElementById\(fieldId\(error\.field\)\)\?\.focus\(\);/, 'summary links open the section, then focus the field');
  assert.match(editor, /<dialog ref=\{historyRef\}/, 'versions open in a modal dialog');
  assert.match(css, /\.ws-history:not\(\[open\]\)\{display:none\}/, 'the closed dialog stays hidden despite .home-history display:grid');
});


test('restore and first saves do not replace a draft saved in another tab (#187 review)', async () => {
  const env = { BUCKET: new Bucket() };
  await save(env, edited({ role: 'Live' }));
  const live = await (await publishDraft(env)).json();
  const seen = (await (await call(env, API)).json()).draft.savedAt;
  await save(env, edited({ role: 'Saved in tab A' }));
  // Tab B still shows the older draft, so its restore must not discard tab A's.
  const stale = await call(env, `${API}/restore`, { method: 'POST', body: { versionId: live.published.versionId, baseSavedAt: seen } });
  assert.equal(stale.status, 409);
  assert.match((await stale.json()).error, /changed in another tab or window/);
  assert.equal((await (await call(env, API)).json()).draft.content.role, 'Saved in tab A');
  assert.equal((await (await call(env, API)).json()).versions.length, 1, 'nothing was published');
  assert.equal((await restore(env, live.published.versionId)).status, 200);

  // Back-to-back saves get different savedAt values even within one millisecond.
  const a = await (await save(env, edited({ role: 'Quick 1' }))).json();
  const b = await (await save(env, edited({ role: 'Quick 2' }))).json();
  assert.ok(b.draft.savedAt > a.draft.savedAt);
});

test('two first saves that both saw no draft cannot both succeed', async () => {
  const env = { BUCKET: new Bucket() };
  // Hold each draft read until both tabs have read, so both pass the savedAt
  // check with no draft and only the conditional write can tell them apart.
  const get = env.BUCKET.get.bind(env.BUCKET);
  let reads = 0; let bothRead; const barrier = new Promise((resolve) => { bothRead = resolve; });
  env.BUCKET.get = async (key) => {
    const result = await get(key);
    if (key === 'site-content/homepage/draft.json') { if (++reads === 2) bothRead(); await barrier; }
    return result;
  };
  const [a, b] = await Promise.all([
    call(env, API, { method: 'PUT', body: { content: edited({ role: 'Tab A' }), baseSavedAt: null } }),
    call(env, API, { method: 'PUT', body: { content: edited({ role: 'Tab B' }), baseSavedAt: null } }),
  ]);
  assert.deepEqual([a.status, b.status], [200, 409]);
  assert.match((await b.json()).error, /changed in another tab or window/);
  env.BUCKET.get = get;
  assert.equal((await (await call(env, API)).json()).draft.content.role, 'Tab A', 'the first save is kept');
});

test('a draft saved while a restore publishes is kept, and the restore reports it', async () => {
  const env = { BUCKET: new Bucket() };
  await save(env, edited({ role: 'Live' }));
  const live = await (await publishDraft(env)).json();
  await save(env, edited({ role: 'Second' }));
  await publishDraft(env);
  // Another tab saves a draft after restore checked baseSavedAt but before it writes the draft.
  const put = env.BUCKET.put.bind(env.BUCKET);
  let raced = false;
  env.BUCKET.put = async (key, value, options) => {
    if (key === 'site-content/homepage/published.json' && !raced) { raced = true; await save(env, edited({ role: 'Saved in tab A' })); }
    return put(key, value, options);
  };
  const response = await restore(env, live.published.versionId);
  assert.equal(response.status, 200, 'the version was published, so restore still succeeds');
  const body = await response.json();
  assert.equal(body.draftChanged, true);
  assert.equal(body.draft, null);
  assert.match(body.warning, /Restored and published.*newer draft was kept/);
  assert.equal(body.published.restoredFrom, live.published.versionId);
  assert.ok(raced);
  const state = await (await call(env, API)).json();
  assert.equal(state.draft.content.role, 'Saved in tab A', 'the newer draft is not overwritten');
  assert.equal(state.published.content.role, 'Live', 'the restored version is live');
});

test('a published-content read that overlaps a publish is not cached', async () => {
  const env = { BUCKET: new Bucket() };
  await save(env, edited({ role: 'Old role' }));
  await publishDraft(env);
  const start = Date.now() + 10 * PUBLISHED_CACHE_MS;
  // The visitor's read gets the old record, then stalls until a publish has finished.
  const get = env.BUCKET.get.bind(env.BUCKET);
  let release; const stalled = new Promise((resolve) => { release = resolve; });
  let gate = true; let reachedGate; const atGate = new Promise((resolve) => { reachedGate = resolve; });
  env.BUCKET.get = async (key) => {
    const result = await get(key);
    if (gate && key === 'site-content/homepage/published.json') { gate = false; reachedGate(); await stalled; }
    return result;
  };
  const visit = publishedHomepage(env, pages['/'], start);
  await atGate;
  await save(env, edited({ role: 'New role' }));
  assert.equal((await publishDraft(env)).status, 200);
  release();
  assert.match(await visit, /Old role/, 'the overlapping visit may still see what it read');
  assert.match(await publishedHomepage(env, pages['/'], start + 1), /New role/, 'the next visit is not served the stale read from cache');
});

test('publishing the live content again brings back a photo that was unpublished since (#187 review)', async () => {
  const env = { BUCKET: new Bucket() };
  const photo = '/api/media/0f6b1c2e-1111-4a2b-9c3d-123456789abc';
  await env.BUCKET.put('portfolio/records/0f6b1c2e-1111-4a2b-9c3d-123456789abc.json', JSON.stringify({ project: 'homepage', published: false, kind: 'image' }));
  const withPhoto = edited({ avatar: { ...DEFAULT_HOMEPAGE_CONTENT.avatar, src: photo } });
  await save(env, withPhoto);
  assert.equal((await publishDraft(env)).status, 200);
  // The owner hides the photo in Project assets; visitors see the built-in portrait.
  const record = JSON.parse(new TextDecoder().decode(env.BUCKET.data.get('portfolio/records/0f6b1c2e-1111-4a2b-9c3d-123456789abc.json').bytes));
  await env.BUCKET.put('portfolio/records/0f6b1c2e-1111-4a2b-9c3d-123456789abc.json', JSON.stringify({ ...record, published: false }));
  const again = await (await publishDraft(env)).json();
  assert.notEqual(again.unchanged, true, 'not treated as nothing to publish');
  const after = JSON.parse(new TextDecoder().decode(env.BUCKET.data.get('portfolio/records/0f6b1c2e-1111-4a2b-9c3d-123456789abc.json').bytes));
  assert.equal(after.published, true, 'the Homepage-folder photo is public again');
});

/**
 * Whether the live photo can still be loaded decides if republishing the live
 * content is a no-op (#202 review): a hidden Homepage-folder photo is
 * republished, a built-in `/assets/` photo never needs it, and a deleted media
 * image is refused rather than reported as already live.
 */
test('republishing live content depends on whether its photo can still be loaded (#202 review)', async () => {
  const versions = async (env) => (await (await call(env, API)).json()).versions.length;

  // A built-in photo is always loadable, so identical content is unchanged and adds no version.
  const assetEnv = { BUCKET: new Bucket() };
  await save(assetEnv, edited({ role: 'Asset role', avatar: { src: '/assets/profile-avatar-320.jpg', alt: 'Built-in portrait.' } }));
  assert.equal((await publishDraft(assetEnv)).status, 200);
  const assetAgain = await (await publishDraft(assetEnv)).json();
  assert.equal(assetAgain.unchanged, true, 'an /assets/ photo with identical content is unchanged');
  assert.equal(await versions(assetEnv), 1);

  // A Homepage-folder photo unpublished since is not loadable, so the same content publishes again.
  const id = '44444444-2222-4333-8444-555555555555';
  const key = `portfolio/records/${id}.json`;
  const hiddenEnv = { BUCKET: new Bucket() };
  await hiddenEnv.BUCKET.put(key, JSON.stringify({ id, project: 'homepage', alt: 'Portrait', published: false, contentType: 'image/png', kind: 'image' }));
  await save(hiddenEnv, edited({ role: 'Photo role', avatar: { src: `/api/media/${id}`, alt: 'Portrait.' } }));
  assert.equal((await publishDraft(hiddenEnv)).status, 200);
  const record = await (await hiddenEnv.BUCKET.get(key)).json();
  await hiddenEnv.BUCKET.put(key, JSON.stringify({ ...record, published: false }));
  const hiddenAgain = await publishDraft(hiddenEnv);
  assert.equal(hiddenAgain.status, 200);
  assert.notEqual((await hiddenAgain.json()).unchanged, true, 'a hidden photo is not reported unchanged');
  assert.equal(await versions(hiddenEnv), 2, 'the live content was published again');
  assert.equal((await (await hiddenEnv.BUCKET.get(key)).json()).published, true, 'the photo is public again');
  const visibleAgain = await (await publishDraft(hiddenEnv)).json();
  assert.equal(visibleAgain.unchanged, true, 'once visible again, the same content is unchanged');

  // A deleted media image is not loadable either: publishing is refused, not reported unchanged.
  await hiddenEnv.BUCKET.delete(key);
  const deleted = await publishDraft(hiddenEnv);
  const deletedBody = await deleted.json();
  assert.notEqual(deletedBody.unchanged, true, 'a deleted photo is not reported unchanged');
  assert.equal(deleted.status, 400);
  assert.ok(deletedBody.errors.some((error) => error.field === 'avatar.src'), 'the missing photo is named');
  assert.equal(await versions(hiddenEnv), 2, 'nothing new was published');
  assert.doesNotMatch(await publishedHomepage(hiddenEnv, pages['/'], Date.now() + PUBLISHED_CACHE_MS), /\/api\/media\//, 'visitors get the built-in portrait');
});

/* Editable project posts (#93): the owner chooses which project posts the homepage grid shows. */

test('every homepage project post is listed for the editor and has a tile and viewer slot', () => {
  const catalog = PORTFOLIO_POSTS.filter((post) => post.category === 'project').map((post) => post.slug);
  assert.deepEqual(HOMEPAGE_POSTS.map((post) => post.slug), catalog, 'editor list matches the grid order');
  for (const slug of catalog) {
    assert.match(pages['/'], new RegExp(`<!--post:${slug}--><a class="creator-post-tile tile-${slug}"`));
    assert.match(pages['/'], new RegExp(`<!--postview:${slug}--><article class="post-story" data-post-view="${slug}"`));
    assert.match(pages['/'], new RegExp(`<!--/postview:${slug}-->`));
  }
});

test('hidden posts must be known, leave one post visible, and come back in grid order', () => {
  assert.deepEqual(validateHomepageContent(edited({ hiddenPosts: undefined })).content.hiddenPosts, [], 'versions before #93 show every post');
  const ordered = validateHomepageContent(edited({ hiddenPosts: ['hair-log', 'auralogbook', 'hair-log'] }));
  assert.deepEqual(ordered.content.hiddenPosts, ['auralogbook', 'hair-log']);
  for (const hiddenPosts of [['not-a-post'], 'auralogbook', [1], HOMEPAGE_POSTS.map((post) => post.slug)]) {
    const result = validateHomepageContent(edited({ hiddenPosts }));
    assert.equal(result.ok, false, JSON.stringify(hiddenPosts));
    assert.deepEqual(result.errors.map((error) => error.field), ['hiddenPosts']);
  }
});

test('hiding a post removes its tile, feature tiles, and viewer story and nothing else', () => {
  const html = applyHomepageContent(pages['/'], validateHomepageContent(edited({ hiddenPosts: ['auralogbook'] })).content);
  assert.doesNotMatch(html, /data-post-link="auralogbook"|data-post-view="auralogbook"/);
  assert.doesNotMatch(html, /Quote post: at ADP/, 'the feature tile that follows the post goes with it');
  for (const { slug } of HOMEPAGE_POSTS.slice(1)) {
    assert.match(html, new RegExp(`data-post-link="${slug}"`));
    assert.match(html, new RegExp(`data-post-view="${slug}"`));
  }
  assert.equal(applyHomepageContent(pages['/'], DEFAULT_HOMEPAGE_CONTENT), pages['/'], 'nothing hidden by default');
});

test('post visibility is a draft until published, and restoring an earlier version shows the posts again', async () => {
  const env = { BUCKET: new Bucket() };
  // Publish a real change first: publishing content that is already live adds no version (#187).
  await save(env, edited({ role: 'First role' }));
  const before = await (await publishDraft(env)).json();
  await save(env, edited({ hiddenPosts: ['dev-wiki'] }));
  assert.match(await publishedHomepage(env, pages['/']), /data-post-view="dev-wiki"/, 'a saved draft does not hide the post');
  assert.doesNotMatch(await (await call(env, `${API}/preview?source=draft`)).text(), /data-post-view="dev-wiki"/, 'the draft preview hides it');
  await publishDraft(env);
  assert.doesNotMatch(await publishedHomepage(env, pages['/']), /data-post-(?:link|view)="dev-wiki"/);
  await restore(env, before.published.versionId);
  assert.match(await publishedHomepage(env, pages['/']), /data-post-view="dev-wiki"/);
  const rejected = await save(env, edited({ hiddenPosts: HOMEPAGE_POSTS.map((post) => post.slug) }));
  assert.equal(rejected.status, 400);
});

test('an older version without hidden posts does not count as different work before restore', () => {
  const { hiddenPosts, ...older } = DEFAULT_HOMEPAGE_CONTENT;
  assert.deepEqual(hiddenPosts, []);
  assert.equal(describeRestoreLoss({ dirty: false, draft: { content: DEFAULT_HOMEPAGE_CONTENT }, published: { content: older } }), null);
  assert.equal(describeRestoreLoss({ dirty: false, draft: { content: { ...DEFAULT_HOMEPAGE_CONTENT, hiddenPosts: ['hair-log'] } }, published: { content: older } }), 'your saved draft');
});

test('the last visible post cannot be unchecked, and the editor uses that rule', async () => {
  const slugs = HOMEPAGE_POSTS.map((post) => post.slug);
  const allButLast = slugs.slice(0, -1);
  const last = slugs.at(-1);
  assert.equal(isLastVisiblePost(allButLast, last), true, 'the only shown post is locked');
  for (const slug of allButLast) assert.equal(isLastVisiblePost(allButLast, slug), false, `${slug} is hidden, so it can be checked again`);
  assert.equal(isLastVisiblePost([], last), false, 'nothing is locked while several posts are shown');
  // Stale slugs in the list must not make the count wrong.
  assert.equal(isLastVisiblePost(['retired-post', ...slugs.slice(0, -2)], last), false, 'two posts still shown');
  const editor = await readFile(new URL('../components/homepage-editor.tsx', import.meta.url), 'utf8');
  assert.match(editor, /disabled=\{isLastVisiblePost\(hidden, post\.slug\)\}/);
  assert.match(editor, /onChange\(togglePostHidden\(hidden, post\.slug, event\.target\.checked\)\)/);
});

test('toggling posts always returns the hidden list in grid order', () => {
  const [first, second, third] = HOMEPAGE_POSTS.map((post) => post.slug);
  let hidden = togglePostHidden([], third, false);
  hidden = togglePostHidden(hidden, first, false);
  hidden = togglePostHidden(hidden, second, false);
  assert.deepEqual(hidden, [first, second, third], 'clicked third, first, second; saved in grid order');
  assert.deepEqual(togglePostHidden(hidden, second, true), [first, third]);
  assert.deepEqual(togglePostHidden(hidden, first, false), [first, second, third], 'no duplicates');
});

test('a stored version naming a post that no longer exists still publishes, renders, and restores', async () => {
  const env = { BUCKET: new Bucket() };
  await save(env, edited({ role: 'Live role', hiddenPosts: ['dev-wiki'] }));
  const first = await (await publishDraft(env)).json();
  // Simulate a post renamed after it was hidden: rewrite the stored version and published copy.
  for (const key of ['site-content/homepage/published.json', `site-content/homepage/versions/${first.published.versionId}.json`]) {
    const stored = await (await env.BUCKET.get(key)).json();
    stored.content.hiddenPosts = ['dev-wiki', 'retired-post'];
    await env.BUCKET.put(key, JSON.stringify(stored));
  }
  const html = await publishedHomepage(env, pages['/']);
  assert.notEqual(html, pages['/'], 'the published content is served, not the built default');
  assert.match(html, /<!--home:role-->Live role<!--\/home:role-->/);
  assert.doesNotMatch(html, /data-post-view="dev-wiki"/, 'known hidden posts stay hidden');

  const loaded = await (await call(env, API)).json();
  assert.deepEqual(loaded.published.content.hiddenPosts, ['dev-wiki'], 'the editor loads without the stale slug');

  await save(env, edited({ role: 'Newer role' }));
  await publishDraft(env);
  const restored = await restore(env, first.published.versionId);
  assert.equal(restored.status, 200);
  const body = await restored.json();
  assert.deepEqual(body.published.content.hiddenPosts, ['dev-wiki'], 'the restored version drops the stale slug');
  assert.match(await publishedHomepage(env, pages['/']), /<!--home:role-->Live role<!--\/home:role-->/);

  const saved = await save(env, edited({ hiddenPosts: ['retired-post'] }));
  assert.equal(saved.status, 400, 'saves from the editor stay strict');
});

test('stored content that would hide every remaining post shows every post instead', () => {
  const slugs = HOMEPAGE_POSTS.map((post) => post.slug);
  const stored = validateHomepageContent(edited({ hiddenPosts: [...slugs, 'retired-post'] }), { stored: true });
  assert.equal(stored.ok, true);
  assert.deepEqual(stored.content.hiddenPosts, []);
  assert.equal(validateHomepageContent(edited({ hiddenPosts: ['retired-post'] }), { stored: true }).ok, true);
  assert.equal(validateHomepageContent(edited({ hiddenPosts: 'dev-wiki' }), { stored: true }).ok, false, 'malformed lists are still rejected');
  assert.equal(validateHomepageContent(edited({ name: '' }), { stored: true }).ok, false, 'other fields stay strict');
});

test('unsaved-changes state treats a missing hidden post list as none hidden', async () => {
  const older = structuredClone(DEFAULT_HOMEPAGE_CONTENT);
  delete older.hiddenPosts;
  assert.equal(sameHomepageContent(older, { ...DEFAULT_HOMEPAGE_CONTENT, hiddenPosts: [] }), true, 'uncheck then re-check is not a change');
  assert.equal(sameHomepageContent(older, { ...DEFAULT_HOMEPAGE_CONTENT, hiddenPosts: ['hair-log'] }), false);
  const hook = await readFile(new URL('../hooks/use-homepage-editor.ts', import.meta.url), 'utf8');
  assert.match(hook, /const dirty = !sameHomepageContent\(content, baseline\);/);
});

test('homepage posts and the media registry name the same projects', () => {
  // The registry also keeps the non-post Homepage image folder; see the HOMEPAGE_POSTS comment.
  const notPosts = ['homepage'];
  const registry = PROJECT_REGISTRY.map((project) => project.slug).filter((slug) => !notPosts.includes(slug));
  assert.deepEqual([...registry].sort(), HOMEPAGE_POSTS.map((post) => post.slug).sort());
});

test('publish refuses a request that does not name the draft it is publishing (#187 review)', async () => {
  const env = { BUCKET: new Bucket() };
  await save(env, edited({ role: 'Reviewed role' }));
  assert.equal((await call(env, `${API}/publish`, { method: 'POST' })).status, 409, 'no body');
  assert.equal((await call(env, `${API}/publish`, { method: 'POST', body: {} })).status, 409, 'no savedAt');
  assert.equal((await call(env, `${API}/publish`, { method: 'POST', body: { savedAt: 42 } })).status, 409, 'savedAt that is not a string');
  assert.doesNotMatch(await publishedHomepage(env, pages['/']), /Reviewed role/, 'nothing was published');
  assert.equal((await publishDraft(env)).status, 200);
});

test('the editor warns when the photo may be hidden and rechecks the live page on return (#187 review)', async () => {
  const hook = await readFile(new URL('../hooks/use-homepage-editor.ts', import.meta.url), 'utf8');
  const editor = await readFile(new URL('../components/homepage-editor.tsx', import.meta.url), 'utf8');
  assert.match(hook, /const photoUnknown = !libraryLoaded && MEDIA_IMAGE_PATTERN\.test\(content\.avatar\.src\)/);
  assert.match(hook, /photoUnpublished: photoHidden \|\| photoUnknown/, 'an unknown photo keeps Publish available');
  assert.match(editor, /cannot tell whether the profile photo is hidden\. If it is, publishing makes it public again\./);
  assert.match(hook, /addEventListener\("visibilitychange", refreshLive\)/);
  assert.match(hook, /addEventListener\("focus", refreshLive\)/);
  const refresh = hook.slice(hook.indexOf('const refreshLive'), hook.indexOf('document.addEventListener("visibilitychange"'));
  assert.match(refresh, /setPublished\(data\.published\)/);
  assert.doesNotMatch(refresh, /setContent|setDraft/, 'returning to the tab keeps unsaved edits and the loaded draft');
});

test('the handle, stats, and photo greeting are editable and older content keeps the built-in values (#235)', () => {
  const html = applyHomepageContent(homeSource, edited({
    name: 'Gem & Co',
    handle: 'gem.forge',
    stats: [{ value: '10+', label: 'projects' }, { value: '5', label: 'roles' }, { value: '12', label: 'years served' }],
    greeting: 'Hi "there"',
  }));
  assert.match(html, /<!--home:handle--><a class="site-handle" href="\/" aria-label="Gem &amp; Co portfolio home">gem\.forge<\/a><!--\/home:handle-->/);
  assert.match(html, /<!--home:stats--><li><strong>10\+<\/strong> projects<\/li><li><strong>5<\/strong> roles<\/li><li><strong>12<\/strong> years served<\/li><!--\/home:stats-->/);
  assert.match(html, /<span class="sp-hello-text" data-hello-text="Hi &quot;there&quot;"><\/span>/);
  // Drafts, versions, and packages saved before these fields existed read as the defaults.
  const { handle, stats, greeting, ...older } = structuredClone(DEFAULT_HOMEPAGE_CONTENT);
  assert.deepEqual(validateHomepageContent(older, { stored: true }), { ok: true, content: DEFAULT_HOMEPAGE_CONTENT });
  assert.deepEqual(validateHomepageContent(older), { ok: true, content: DEFAULT_HOMEPAGE_CONTENT });
  const bad = validateHomepageContent(edited({ handle: '', stats: [{ value: '<b>', label: '' }], greeting: 'x'.repeat(41) }));
  assert.equal(bad.ok, false);
  for (const field of ['handle', 'stats.0.value', 'stats.0.label', 'greeting']) assert.ok(bad.errors.some((error) => error.field === field), `${field} rejected`);
  assert.equal(validateHomepageContent(edited({ stats: [] })).ok, false);
  assert.equal(validateHomepageContent(edited({ stats: Array(4).fill({ value: '1', label: 'x' }) })).ok, false);
});

test('highlight circles are editable: label, link, story, cover, and theme colours, with safe fallbacks (#235)', () => {
  const circles = [
    { label: 'Talks', href: 'https://example.com/talks', story: '', cover: 'icon', image: '', icon: 'star', ring: 'gold', fill: 'paper' },
    { label: 'ADP & Co', href: '/work/enterprise-applications/', story: 'adp', cover: 'image', image: '/assets/experience-logos/adp.png', icon: 'briefcase', ring: 'ink', fill: 'muted' },
    { label: 'Email', href: 'mailto:hi@example.com', story: '', cover: 'icon', image: '', icon: 'mail', ring: 'accent', fill: 'forest' },
  ];
  const html = applyHomepageContent(homeSource, edited({ circles }));
  const row = html.slice(html.indexOf('<!--home:circles-->'), html.indexOf('<!--/home:circles-->'));
  assert.match(row, /<li><a href="https:\/\/example\.com\/talks" target="_blank" rel="noopener noreferrer"><span class="sp-highlight-ring" data-ring="gold" data-fill="paper"><svg aria-hidden="true" focusable="false" viewBox="0 0 24 24">/);
  assert.match(row, /<a href="\/work\/enterprise-applications\/" data-highlight-link="adp"><span class="sp-highlight-ring" data-ring="ink" data-fill="muted"><img src="\/assets\/experience-logos\/adp\.png" alt="" aria-hidden="true"/);
  assert.match(row, /ADP &amp; Co<\/span>/);
  assert.match(row, /<li id="contact"><a href="mailto:hi@example\.com">/);
  assert.equal((row.match(/id="contact"/g) || []).length, 1);
  const bad = validateHomepageContent(edited({ circles: [
    { label: '<b>', href: 'javascript:x', story: 'nope', cover: 'image', image: 'https://evil.example/a.png', icon: 'skull', ring: '#ff0000', fill: 'url(x)' },
  ] }));
  assert.equal(bad.ok, false);
  for (const field of ['label', 'href', 'story', 'image', 'icon', 'ring', 'fill']) assert.ok(bad.errors.some((error) => error.field === `circles.0.${field}`), `${field} rejected`);
  assert.equal(validateHomepageContent(edited({ circles: [] })).ok, false);
  assert.equal(validateHomepageContent(edited({ circles: Array(9).fill(circles[0]) })).ok, false);
  const { circles: _omitted, ...older } = structuredClone(DEFAULT_HOMEPAGE_CONTENT);
  assert.deepEqual(validateHomepageContent(older, { stored: true }).content.circles, DEFAULT_HOMEPAGE_CONTENT.circles);
});

test('unpublishing homepage overrides keeps draft and history and allows republishing', async () => {
  const env = { BUCKET: new Bucket() };
  const content = { ...DEFAULT_HOMEPAGE_CONTENT, role: 'Synthetic role' };
  const saved = await (await call(env, API, { method: 'PUT', body: { content, baseSavedAt: null } })).json();
  assert.equal(saved.draft.updatedBy, owner['oai-authenticated-user-id']);
  const live = await (await call(env, API + '/publish', { method: 'POST', body: { savedAt: saved.draft.savedAt } })).json();
  assert.equal(live.published.updatedBy, owner['oai-authenticated-user-id']);
  assert.equal((await call(env, API + '/unpublish', { method: 'POST', body: { versionId: 'stale' } })).status, 409);
  assert.equal((await call(env, API + '/unpublish', { method: 'POST', body: { versionId: live.published.versionId } })).status, 200);
  const state = await (await call(env, API)).json();
  assert.equal(state.published, null);
  assert.equal(state.versions.length, 1);
  assert.equal(await publishedHomepage(env, context.homeHtml), context.homeHtml);
  assert.ok((await (await call(env, API + '/publish', { method: 'POST', body: { savedAt: saved.draft.savedAt } })).json()).published);
});
