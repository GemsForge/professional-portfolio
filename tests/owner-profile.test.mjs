import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { SIGNATURE_BOOKING_URL } from '../lib/booking-content.ts';
import { DEFAULT_HOMEPAGE_CONTENT } from '../lib/homepage-content.ts';
import { OWNER_PROFILE_API, applyOwnerProfile, profileFromSite, validateOwnerProfile } from '../lib/owner-profile.ts';
import { ownerProfileRequest, savedOwnerProfile } from '../lib/owner-profile-server.ts';

/**
 * Owner profile (#238): set once in Settings, copied by Site content and
 * Booking link into their own drafts. Covers validation, the owner-only API,
 * and the editors that read it.
 */

/** In-memory R2 stand-in: plain puts and gets. */
class Bucket {
  data = new Map();
  async put(key, value) { this.data.set(key, value); return {}; }
  async get(key) { const value = this.data.get(key); return value === undefined ? null : { json: async () => JSON.parse(value) }; }
}

const site = 'https://www.gemsforge.com';
const owner = { 'oai-authenticated-user-id': 'owner', 'oai-authenticated-user-email': 'forgekeeper@gemsforge.com', Origin: site };
const good = profileFromSite(DEFAULT_HOMEPAGE_CONTENT, SIGNATURE_BOOKING_URL);
function call(env, { method = 'GET', body, headers = owner } = {}) {
  const init = { method, headers: { ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) } };
  if (body) init.body = JSON.stringify(body);
  return ownerProfileRequest(new Request(site + OWNER_PROFILE_API, init), env);
}

test('a profile follows the homepage and booking rules and rejects extra fields', () => {
  assert.deepEqual(validateOwnerProfile(good), { ok: true, profile: good });
  const bad = validateOwnerProfile({ ...good, name: '', links: [{ label: 'x', href: 'javascript:alert(1)' }], bookingUrl: 'http://example.com', css: 'x' });
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.errors.map((error) => error.field).sort(), ['bookingUrl', 'links.0.href', 'name', 'profile']);
  assert.equal(validateOwnerProfile({ ...good, role: '<b>x</b>' }).ok, false, 'plain text only');
});

test('applying a profile replaces only name, role, location and links', () => {
  const profile = { ...good, name: 'New Name', links: [{ label: 'GitHub', href: 'https://github.com/GemsForge' }] };
  const page = applyOwnerProfile(DEFAULT_HOMEPAGE_CONTENT, profile);
  assert.equal(page.name, 'New Name');
  assert.deepEqual(page.links, profile.links);
  assert.notEqual(page.links, profile.links, 'links are copied, not shared');
  assert.equal(page.focus, DEFAULT_HOMEPAGE_CONTENT.focus);
  assert.deepEqual(page.circles, DEFAULT_HOMEPAGE_CONTENT.circles);
});

test('the profile API is owner-only, same-origin for writes, and validates', async () => {
  const env = { BUCKET: new Bucket() };
  assert.equal((await call({})).status, 503);
  assert.equal((await call(env, { headers: {} })).status, 401);
  assert.equal((await call(env, { headers: { 'oai-authenticated-user-id': 'someone', 'oai-authenticated-user-email': 'x@example.com' } })).status, 403);
  assert.equal((await call(env, { method: 'PUT', body: { profile: good }, headers: { ...owner, Origin: 'https://evil.example' } })).status, 403);
  assert.equal((await call(env, { method: 'PUT', body: { profile: { ...good, bookingUrl: 'x' } } })).status, 422);
  assert.equal((await call(env, { method: 'POST', body: { profile: good } })).status, 405);
  assert.equal(env.BUCKET.data.size, 0, 'refused requests store nothing');
});

test('saving a profile stores it privately for the editors to read', async () => {
  const env = { BUCKET: new Bucket() };
  const empty = await call(env);
  assert.equal(empty.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(await empty.json(), { profile: null, savedAt: null });
  const saved = await (await call(env, { method: 'PUT', body: { profile: { ...good, name: '  Diamond  ' } } })).json();
  assert.equal(saved.profile.name, 'Diamond', 'text is trimmed');
  assert.equal((await savedOwnerProfile(env)).profile.name, 'Diamond');
  await env.BUCKET.put('studio/profile.json', JSON.stringify({ profile: { name: 'x' }, savedAt: '' }));
  assert.equal(await savedOwnerProfile(env), null, 'an invalid stored profile is ignored');
});

test('the worker routes the profile API and the page editors read the profile', async () => {
  const [worker, home, booking, settingsBooking, form] = await Promise.all([
    readFile(new URL('../build/sites-worker.ts', import.meta.url), 'utf8'),
    readFile(new URL('../components/homepage-editor.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/booking-editor.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/settings-configurations.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/owner-profile-form.tsx', import.meta.url), 'utf8'),
  ]);
  assert.match(worker, /url\.pathname === OWNER_PROFILE_API/);
  assert.match(home, /setContent\(\(current\) => applyOwnerProfile\(current, profile\)\)/, 'Site content fills name, role, location and links');
  for (const field of ['name', 'role', 'location']) assert.match(home, new RegExp(`update\\("${field}", value\\)\\} readOnly=\\{fromProfile\\}`), `${field} is locked to the profile`);
  for (const source of [booking, settingsBooking]) {
    assert.match(source, /setContent\(\(current\) => \(\{ \.\.\.current, url: profile\.bookingUrl \}\)\)/, 'booking takes its URL from the profile');
    assert.match(source, /readOnly=\{!!profile\}/);
  }
  assert.match(form, /profileFromSite\(page, url\)/, 'an unsaved profile starts from what the site shows');
});
