import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { BOOKING_API, DEFAULT_BOOKING_CONTENT, SIGNATURE_BOOKING_URL, applyBookingContent, bookingPublishBlocker, isGoogleBookingUrl, validateBookingContent } from '../lib/booking-content.ts';
import { bookingRequest, publishedContactPage } from '../lib/booking-server.ts';

/**
 * Booking link (#168): owner-only settings, URL validation, draft/public
 * separation, publish, disable, restore, and the email fallback.
 */

/** In-memory R2 stand-in with etag-conditional and `If-None-Match: *` (create-only) writes. */
class Bucket {
  data = new Map(); version = 0;
  async put(key, value, options = {}) { const old = this.data.get(key); const cond = options.onlyIf; if (cond instanceof Headers ? cond.get('If-None-Match') === '*' && old : cond && old?.etag !== cond.etagMatches) return null; const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value; const etag = String(++this.version); this.data.set(key, { bytes, etag }); return { etag }; }
  async get(key) { const item = this.data.get(key); return item ? { etag: item.etag, body: item.bytes, json: async () => JSON.parse(new TextDecoder().decode(item.bytes)) } : null; }
  async list({ prefix }) { return { objects: [...this.data.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false }; }
}

const site = 'https://www.gemsforge.com';
const owner = { 'oai-authenticated-user-id': 'owner', 'oai-authenticated-user-email': 'forgekeeper@gemsforge.com', Origin: site };
const pages = JSON.parse(await readFile(new URL('../lib/static-pages.json', import.meta.url), 'utf8'));
const contactHtml = pages['/contact/'];
const context = { contactHtml };
function call(env, path = '', { method = 'GET', body, headers = owner } = {}) {
  const init = { method, headers: { ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) } };
  if (body) init.body = JSON.stringify(body);
  return bookingRequest(new Request(site + BOOKING_API + path, init), env, context);
}
const on = { enabled: true, url: SIGNATURE_BOOKING_URL, label: 'Book a call' };

test('the built Contact page has an empty booking slot beside the email fallback, and the default is off', () => {
  assert.match(contactHtml, /Email Diamond<\/a>\s*<!--booking--><!--\/booking-->/);
  assert.equal(DEFAULT_BOOKING_CONTENT.enabled, false);
  assert.equal(applyBookingContent(contactHtml, DEFAULT_BOOKING_CONTENT), contactHtml);
  assert.equal(applyBookingContent('<p>no slot</p>', on), '<p>no slot</p>');
});

test('only Google Calendar booking pages over https are accepted, and labels are plain text', () => {
  for (const ok of [SIGNATURE_BOOKING_URL, 'https://calendar.google.com/calendar/appointments/schedules/AcZssZ1abc']) assert.equal(isGoogleBookingUrl(ok), true, ok);
  for (const bad of ['http://calendar.app.google/25pAaShqFkorw8r66', 'https://calendar.app.google.evil.com/x', 'https://evil.com/?calendar.app.google', 'javascript:alert(1)', 'https://user:pw@calendar.app.google/25pAaShqFkorw8r66', 'https://calendar.google.com/calendar/u/0/r', 'https://calendly.com/someone']) {
    assert.equal(isGoogleBookingUrl(bad), false, bad);
  }
  const bad = validateBookingContent({ enabled: 'yes', url: 'https://evil.com', label: '<b>x</b>', extra: 1 });
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.errors.map((e) => e.field).sort(), ['content', 'enabled', 'label', 'url']);
});

test('anonymous and non-owner users cannot read, preview, or change the setting, and cross-origin writes are refused', async () => {
  const env = { BUCKET: new Bucket() };
  for (const [path, method] of [['', 'GET'], ['/preview', 'GET'], ['', 'PUT'], ['/publish', 'POST'], ['/restore', 'POST']]) {
    const body = method === 'GET' ? undefined : {};
    assert.equal((await call(env, path, { method, body, headers: { Origin: site } })).status, 401, path);
    const other = await call(env, path, { method, body, headers: { 'oai-authenticated-user-id': 'x', 'oai-authenticated-user-email': 'other@example.com', Origin: site } });
    assert.equal(other.status, 403, path);
    assert.equal(other.headers.get('Cache-Control'), 'private, no-store');
  }
  assert.equal((await call(env, '', { method: 'PUT', body: { content: on, baseSavedAt: null }, headers: { ...owner, Origin: 'https://evil.example' } })).status, 403);
});

test('a draft stays private; publish shows the button, disable hides it, restore brings it back', async () => {
  const env = { BUCKET: new Bucket() };
  const save = async (content) => {
    const state = await (await call(env)).json();
    const res = await call(env, '', { method: 'PUT', body: { content, baseSavedAt: state.draft?.savedAt ?? null } });
    assert.equal(res.status, 200);
    return (await res.json()).draft;
  };
  const draft = await save(on);
  assert.equal(await publishedContactPage(env, contactHtml), contactHtml, 'drafts never reach visitors');
  const preview = await (await call(env, '/preview?source=draft')).text();
  assert.match(preview, /<a class="button booking-link" href="https:\/\/calendar\.app\.google\/25pAaShqFkorw8r66" target="_blank" rel="noopener noreferrer">Book a call<span class="visually-hidden"> \(opens the Google Calendar booking page in a new tab; if it is unavailable, use Email Diamond\)<\/span><\/a>/);

  const first = (await (await call(env, '/publish', { method: 'POST', body: { savedAt: draft.savedAt } })).json()).published;
  const live = await publishedContactPage(env, contactHtml);
  assert.match(live, /booking-link/);
  assert.match(live, /mailto:diamondbrown\.tech@gmail\.com/, 'email fallback stays');

  const off = await save({ ...on, enabled: false });
  await call(env, '/publish', { method: 'POST', body: { savedAt: off.savedAt } });
  assert.doesNotMatch(await publishedContactPage(env, contactHtml), /booking-link/, 'disabled hides the button');

  const restored = await call(env, '/restore', { method: 'POST', body: { versionId: first.versionId, baseSavedAt: off.savedAt } });
  assert.equal(restored.status, 200);
  assert.match(await publishedContactPage(env, contactHtml), /booking-link/);
  assert.equal((await (await call(env)).json()).versions.length, 3);
});

test('stale drafts, unpublished drafts, and broken records are refused or fall back safely', async () => {
  const env = { BUCKET: new Bucket() };
  assert.equal((await call(env, '/publish', { method: 'POST', body: { savedAt: 'x' } })).status, 409);
  await call(env, '', { method: 'PUT', body: { content: on, baseSavedAt: null } });
  assert.equal((await call(env, '', { method: 'PUT', body: { content: on, baseSavedAt: null } })).status, 409, 'a second window cannot overwrite');
  assert.equal((await call(env, '/publish', { method: 'POST', body: { savedAt: 'stale' } })).status, 409);
  assert.equal((await call(env, '', { method: 'PUT', body: { content: { ...on, url: 'https://evil.com' }, baseSavedAt: null } })).status, 422);
  await env.BUCKET.put('site-content/booking/published.json', JSON.stringify({ versionId: 'v', publishedAt: 'now', content: { enabled: true, url: 'javascript:alert(1)', label: 'x' } }));
  assert.equal(await publishedContactPage(env, contactHtml), contactHtml, 'an invalid stored record shows the built page');
  assert.equal(await publishedContactPage({}, contactHtml), contactHtml, 'no storage shows the built page');
});

test('the worker routes the booking API and applies it only to the Contact page', async () => {
  const worker = await readFile(new URL('../build/sites-worker.ts', import.meta.url), 'utf8');
  assert.match(worker, /bookingRequest\(request,env,\{contactHtml:\(pages as Record<string,string>\)\['\/contact\/'\]\}\)/);
  assert.match(worker, /if\(route==='\/contact\/'\) return new Response\(contactPageWithInquiryForm\(env,await publishedContactPage\(env,page\)\)/);
});

/** Saves `content` over whatever draft is stored now and returns the new draft. */
async function saveDraft(env, content) {
  const state = await (await call(env)).json();
  const res = await call(env, '', { method: 'PUT', body: { content, baseSavedAt: state.draft?.savedAt ?? null } });
  assert.equal(res.status, 200);
  return (await res.json()).draft;
}

test('a restore from a stale draft is refused, and a draft saved while restoring is kept with a warning', async () => {
  const env = { BUCKET: new Bucket() };
  const firstDraft = await saveDraft(env, on);
  const first = (await (await call(env, '/publish', { method: 'POST', body: { savedAt: firstDraft.savedAt } })).json()).published;
  const loaded = await saveDraft(env, { ...on, enabled: false });
  await call(env, '/publish', { method: 'POST', body: { savedAt: loaded.savedAt } });

  // Tab B saves a newer draft after tab A loaded `loaded`: A's restore must not replace it.
  await saveDraft(env, { ...on, label: 'Tab B' });
  const stale = await call(env, '/restore', { method: 'POST', body: { versionId: first.versionId, baseSavedAt: loaded.savedAt } });
  assert.equal(stale.status, 409);
  assert.match((await stale.json()).error, /changed in another window/);
  assert.doesNotMatch(await publishedContactPage(env, contactHtml), /booking-link/, 'nothing was published');
  assert.equal((await (await call(env)).json()).draft.content.label, 'Tab B');

  // Another window saves after restore checked baseSavedAt but before it writes the draft.
  const current = (await (await call(env)).json()).draft;
  const put = env.BUCKET.put.bind(env.BUCKET);
  let raced = false;
  env.BUCKET.put = async (key, value, options) => {
    if (key === 'site-content/booking/published.json' && !raced) { raced = true; await saveDraft(env, { ...on, label: 'Saved meanwhile' }); }
    return put(key, value, options);
  };
  const response = await call(env, '/restore', { method: 'POST', body: { versionId: first.versionId, baseSavedAt: current.savedAt } });
  assert.equal(response.status, 200, 'the version was published, so restore still succeeds');
  const body = await response.json();
  assert.ok(raced);
  assert.equal(body.draftChanged, true);
  assert.equal(body.draft, null);
  assert.match(body.warning, /Restored and published.*newer draft was kept/);
  assert.equal(body.published.restoredFrom, first.versionId);
  assert.match(await publishedContactPage(env, contactHtml), /booking-link/, 'the restored version is live');
  assert.equal((await (await call(env)).json()).draft.content.label, 'Saved meanwhile', 'the newer draft is not overwritten');
});

test('two first saves that both saw no draft cannot both succeed, and savedAt always increases', async () => {
  const env = { BUCKET: new Bucket() };
  // Hold each draft read until both requests have read, so both pass the savedAt
  // check with no draft and only the create-only write can tell them apart.
  const get = env.BUCKET.get.bind(env.BUCKET);
  let reads = 0; let bothRead; const barrier = new Promise((resolve) => { bothRead = resolve; });
  env.BUCKET.get = async (key) => {
    const result = await get(key);
    if (key === 'site-content/booking/draft.json') { if (++reads === 2) bothRead(); await barrier; }
    return result;
  };
  const [a, b] = await Promise.all([
    call(env, '', { method: 'PUT', body: { content: { ...on, label: 'Tab A' }, baseSavedAt: null } }),
    call(env, '', { method: 'PUT', body: { content: { ...on, label: 'Tab B' }, baseSavedAt: null } }),
  ]);
  assert.deepEqual([a.status, b.status], [200, 409]);
  env.BUCKET.get = get;
  const kept = (await (await call(env)).json()).draft;
  assert.equal(kept.content.label, 'Tab A', 'the first save is kept');
  const next = await saveDraft(env, { ...on, label: 'Quick' });
  const after = await saveDraft(env, { ...on, label: 'Quicker' });
  assert.ok(next.savedAt > kept.savedAt && after.savedAt > next.savedAt, 'each save gets a later savedAt, even within a millisecond');
});

test('Publish is disabled with an explained hint until the form is saved and previewed', async () => {
  const saved = { content: on, savedAt: '2026-12-07T00:00:00.000Z' };
  assert.match(bookingPublishBlocker(on, null), /Save a draft first/);
  assert.match(bookingPublishBlocker({ ...on, label: 'Edited' }, saved), /unsaved changes.*preview/);
  assert.equal(bookingPublishBlocker({ label: on.label, url: on.url, enabled: on.enabled }, saved), null, 'key order does not count as a change');
  const editor = await readFile(new URL('../components/booking-editor.tsx', import.meta.url), 'utf8');
  assert.match(editor, /disabled=\{busy \|\| !!publishBlocked\}\s+aria-describedby=\{publishBlocked \? "booking-publish-hint" : undefined\}/);
  assert.match(editor, /id="booking-publish-hint">\{publishBlocked\}/);
  const publishFn = editor.split('const publishDraft = async () => {')[1]?.split('\n  };')[0] ?? '';
  assert.match(publishFn, /if \(publishBlocked \|\| !draft\) return;/);
  assert.doesNotMatch(publishFn, /save\(\)/, 'publish never saves and publishes in one click');
  assert.match(editor, /body: JSON\.stringify\(\{ versionId, baseSavedAt: draft\?\.savedAt \?\? null \}\)/, 'restore names the draft it started from');
  assert.match(editor, /data\.draftChanged \? data\.warning/);
});

test('the booking editor uses the shared panel layout with top-bar actions (#235)', async () => {
  const editor = await readFile(new URL('../components/booking-editor.tsx', import.meta.url), 'utf8');
  assert.match(editor, /useStudioActionsSlot\(\)/);
  assert.match(editor, /actionsSlot \? createPortal\(actions, actionsSlot\) : actions/);
  assert.match(editor, /form=\{FORM_ID\}/);
  assert.match(editor, /className="ws-grid ws-grid-single"/);
  assert.match(editor, /<dialog ref=\{historyRef\}/);
});
