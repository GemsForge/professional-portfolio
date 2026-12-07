import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { BOOKING_API, DEFAULT_BOOKING_CONTENT, SIGNATURE_BOOKING_URL, applyBookingContent, isGoogleBookingUrl, validateBookingContent } from '../lib/booking-content.ts';
import { bookingRequest, publishedContactPage } from '../lib/booking-server.ts';

/**
 * Booking link (#168): owner-only settings, URL validation, draft/public
 * separation, publish, disable, restore, and the email fallback.
 */

/** In-memory R2 stand-in with etag-conditional writes. */
class Bucket {
  data = new Map(); version = 0;
  async put(key, value, options = {}) { const old = this.data.get(key); if (options.onlyIf && old?.etag !== options.onlyIf.etagMatches) return null; const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value; const etag = String(++this.version); this.data.set(key, { bytes, etag }); return { etag }; }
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

  const restored = await call(env, '/restore', { method: 'POST', body: { versionId: first.versionId } });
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
  assert.match(worker, /if\(route==='\/contact\/'\) return publishedContactPage\(env,page\)/);
});
