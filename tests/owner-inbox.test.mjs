/**
 * Owner inbox (#167): validation, spam and abuse controls,
 * persistence, retention, and that the public API never returns stored data.
 * Reading and answering messages is in tests/messenger.test.mjs.
 * D1 is stood in for by Node's built-in SQLite running the real migrations in order.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { CONSENT_VERSION, applyInquiryForm, monthsBefore, validateSubmission } from '../lib/inquiry-content.ts';
import { inquiryConfigFor } from '../scripts/deploy-target.mjs';
import { contactPageWithInquiryForm, inquiryPublicRequest, purgeExpiredInquiries } from '../lib/inquiry-server.ts';
import { STUDIO_TOOLS } from '../lib/studio-tools.ts';
import { isStudioAppRoute } from '../lib/studio-routes.ts';
import { fakeD1 } from './fake-d1.mjs';
import { siteSource } from "./site-page-source.mjs";

const site = 'https://www.gemsforge.com';

const configured = (db = fakeD1()) => ({ INQUIRIES_DB: db, TURNSTILE_SITE_KEY: '0x4AAAAAAAtestkey', TURNSTILE_SECRET_KEY: 'test-secret', INQUIRY_HASH_SALT: 'test-salt' });
const turnstile = (success) => async () => Response.json({ success });
const valid = { name: 'Ada Client', email: 'Ada@Example.com', topic: 'A client project', message: 'I would like a small site rebuilt.', consent: true, website: '', turnstileToken: 'token' };

function submit(env, body = valid, { headers = { Origin: site }, ip = '203.0.113.9', now, verify = turnstile(true) } = {}) {
  const request = new Request(`${site}/api/inquiries`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, ...headers }, body: JSON.stringify(body) });
  return inquiryPublicRequest(request, env, now, verify);
}

test('validation trims, caps, and names every invalid field; the honeypot is detected', () => {
  const bad = validateSubmission({ name: '', email: 'nope', topic: 'Other', message: 'short', consent: false });
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.errors.map((e) => e.field), ['name', 'email', 'topic', 'message', 'consent']);
  const good = validateSubmission({ ...valid, name: '  Ada  ', message: 'Line one\r\nline two is here' });
  assert.equal(good.ok, true);
  assert.equal(good.submission.name, 'Ada');
  assert.equal(good.submission.email, 'ada@example.com');
  assert.equal(good.submission.message, 'Line one\nline two is here');
  assert.equal(good.honeypot, false);
  assert.equal(validateSubmission({ ...valid, website: 'http://spam' }).honeypot, true);
  assert.equal(validateSubmission({ ...valid, message: 'x'.repeat(4001) }).ok, false);
  assert.equal(validateSubmission({ ...valid, name: 'Ada\u0007' }).ok, false);
});

test('the feature stays off until every setting exists', async () => {
  const response = await submit({ INQUIRIES_DB: fakeD1() });
  assert.equal(response.status, 503);
  const page = '<p>x</p><!--inquiry--><!--/inquiry-->';
  assert.equal(contactPageWithInquiryForm({}, page), page);
  assert.match(contactPageWithInquiryForm(configured(), page), /data-inquiry-form/);
});

test('a valid submission is stored with consent and an audit event, and the reply contains no stored data', async () => {
  const env = configured();
  const response = await submit(env);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(Object.keys(body).sort(), ['message', 'ok']);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  const row = env.INQUIRIES_DB.sqlite.prepare('SELECT * FROM inquiries').get();
  assert.equal(row.email, 'ada@example.com');
  assert.equal(row.status, 'new');
  assert.equal(row.consent_version, CONSENT_VERSION);
  assert.ok(row.consent_at);
  const rate = env.INQUIRIES_DB.sqlite.prepare('SELECT key_hash FROM inquiry_rate').get();
  assert.match(rate.key_hash, /^[a-f0-9]{64}$/);
  assert.ok(!JSON.stringify(env.INQUIRIES_DB.sqlite.prepare('SELECT * FROM inquiry_rate').all()).includes('203.0.113.9'), 'no IP address is stored');
});

test('cross-origin, failed Turnstile, honeypot, and over-limit submissions store nothing', async () => {
  const env = configured();
  const count = () => env.INQUIRIES_DB.sqlite.prepare('SELECT COUNT(*) AS n FROM inquiries').get().n;
  assert.equal((await submit(env, valid, { headers: { Origin: 'https://evil.example' } })).status, 403);
  assert.equal((await submit(env, valid, { verify: turnstile(false) })).status, 400);
  assert.equal((await submit(env, { ...valid, turnstileToken: '' })).status, 400);
  assert.equal((await submit(env, valid, { verify: async () => { throw new Error('down'); } })).status, 400, 'Turnstile outage fails closed');
  const trap = await submit(env, { ...valid, website: 'filled' });
  assert.equal(trap.status, 200, 'bots get the normal reply');
  assert.equal((await submit(env, { ...valid, consent: false })).status, 422);
  assert.equal(count(), 0);
  for (let i = 0; i < 5; i += 1) assert.equal((await submit(env)).status, 200);
  assert.equal((await submit(env)).status, 429);
  assert.equal((await submit(env, valid, { ip: '198.51.100.4' })).status, 200, 'the limit is per sender');
  assert.equal(count(), 6);
});

test('retention removes spam after 30 days, closed after 24 months, and rate hashes after a day', async () => {
  const env = configured();
  const day = 86_400_000;
  const start = new Date('2026-01-01T00:00:00Z');
  for (const [i, name] of ['Old spam', 'New spam', 'Old closed', 'Recent closed', 'Open'].entries()) {
    await submit(env, { ...valid, name }, { ip: `192.0.2.${i}`, now: start });
  }
  const mark = (name, status, at) => env.INQUIRIES_DB.sqlite.prepare('UPDATE inquiries SET status = ?, status_changed_at = ? WHERE name = ?').run(status, at.toISOString(), name);
  mark('Old spam', 'spam', start);
  mark('New spam', 'spam', new Date(start.getTime() + 20 * day));
  mark('Old closed', 'closed', start);
  mark('Recent closed', 'closed', new Date(start.getTime() + 400 * day));
  const names = () => env.INQUIRIES_DB.sqlite.prepare('SELECT name FROM inquiries ORDER BY name').all().map((r) => r.name);
  // Day 40: only spam marked more than 30 days ago is gone.
  assert.equal((await purgeExpiredInquiries(env.INQUIRIES_DB, new Date(start.getTime() + 40 * day))).deleted, 1);
  assert.deepEqual(names(), ['New spam', 'Old closed', 'Open', 'Recent closed']);
  // Day 731 (2028-01-02): closed more than 24 months ago is gone too; the one closed on day 400 stays.
  assert.equal((await purgeExpiredInquiries(env.INQUIRIES_DB, new Date(start.getTime() + 731 * day))).deleted, 2);
  assert.deepEqual(names(), ['Open', 'Recent closed']);
  assert.equal(env.INQUIRIES_DB.sqlite.prepare('SELECT COUNT(*) AS n FROM inquiry_rate').get().n, 0);
});

test('closed retention counts calendar months, including leap years and short months', () => {
  assert.equal(monthsBefore(new Date('2028-12-31T00:00:00Z'), 24), '2026-12-31T00:00:00.000Z');
  assert.equal(monthsBefore(new Date('2029-01-01T03:17:00Z'), 24), '2027-01-01T03:17:00.000Z', 'closed 2027-01-01 is kept until 2029-01-01');
  assert.equal(monthsBefore(new Date('2028-02-29T00:00:00Z'), 24), '2026-02-28T00:00:00.000Z');
  assert.equal(monthsBefore(new Date('2026-03-31T00:00:00Z'), 1), '2026-02-28T00:00:00.000Z');
});

test('deploy config binds the inbox database and site key only when both are set correctly', () => {
  assert.deepEqual(inquiryConfigFor({}), { d1_databases: [], vars: {} });
  const id = '0f1e2d3c-4b5a-4968-8776-a5b4c3d2e1f0';
  const config = inquiryConfigFor({ INQUIRIES_DB_ID: id, TURNSTILE_SITE_KEY: '0x4AAAAAAAtestkey' });
  assert.deepEqual(config.d1_databases, [{ binding: 'INQUIRIES_DB', database_name: 'gemsforge-inquiries-production', database_id: id }]);
  assert.equal(inquiryConfigFor({ INQUIRIES_DB_ID: id, DEPLOY_TARGET: 'staging' }).d1_databases[0].database_name, 'gemsforge-inquiries-staging', 'the name matches the database the setup guide creates');
  assert.deepEqual(config.vars, { TURNSTILE_SITE_KEY: '0x4AAAAAAAtestkey' });
  assert.throws(() => inquiryConfigFor({ INQUIRIES_DB_ID: 'not-a-uuid' }), /INQUIRIES_DB_ID/);
  assert.throws(() => inquiryConfigFor({ TURNSTILE_SITE_KEY: 'bad key!' }), /TURNSTILE_SITE_KEY/);
});

test('the form is accessible, escaped, and sits after the Email Diamond link', async () => {
  const contact = await siteSource('/contact/');
  assert.ok(contact.indexOf('<!--inquiry-->') > contact.indexOf('Email Diamond'), 'email stays the first, fallback option');
  const html = applyInquiryForm(contact, 'key"><script>');
  for (const id of ['inquiry-name', 'inquiry-email', 'inquiry-topic', 'inquiry-message', 'inquiry-consent']) {
    assert.match(html, new RegExp(`<label for="${id}">`), `${id} has a visible label`);
  }
  assert.match(html, /role="status" aria-live="polite"/);
  assert.match(html, /class="inquiry-trap" aria-hidden="true"[\s\S]*tabindex="-1"/);
  assert.doesNotMatch(html, /key"><script>/, 'the site key is escaped');
  assert.equal(applyInquiryForm('<p>no slot</p>', 'k'), '<p>no slot</p>');
});

test('the inbox is an owner studio tool with a private route', () => {
  const tool = STUDIO_TOOLS.find((t) => t.id === 'inbox');
  assert.equal(tool?.href, '/admin/inbox');
  assert.equal(tool?.status, 'available');
  assert.equal(tool?.issue, 251, 'the inbox grew into the Messenger (#251)');
  assert.ok(isStudioAppRoute('/admin/inbox'));
});

test('the worker routes the inbox APIs before public pages and runs retention on a cron', async () => {
  const worker = await readFile(new URL('../build/sites-worker.ts', import.meta.url), 'utf8');
  assert.ok(worker.indexOf('url.pathname === INQUIRY_API') < worker.indexOf("const builtPage = (pages"));
  assert.ok(worker.indexOf('url.pathname === OWNER_MESSENGER_API') < worker.indexOf("const builtPage = (pages"));
  assert.match(worker, /route==='\/contact\/'\) return new Response\(contactPageWithInquiryForm\(env,await publishedContactPage\(env,page\)\)/);
  assert.match(worker, /async scheduled\([\s\S]*cleanUpInbox\(env\)/);
  const vite = await readFile(new URL('../vite.config.ts', import.meta.url), 'utf8');
  // Crons come from cronsFor (#211). Production has the daily retention cron; staging runs it from one Messenger tick (#327).
  assert.match(vite, /triggers: \{ crons: cronsFor\(resolvedTarget\.target\) \}/);
  const { cronsFor } = await import('../scripts/deploy-target.mjs');
  assert.ok(cronsFor('production').includes('17 3 * * *'));
  assert.deepEqual(cronsFor('staging'), ['*/10 * * * *']);
  assert.match(worker, /DEPLOY_TARGET === 'staging' && retentionTickDue\(controller\.scheduledTime\)/);
});

test('staging runs the daily retention from exactly one Messenger tick a day (#327)', async () => {
  const { retentionTickDue } = await import('../lib/inquiry-server.ts');
  const day = Date.parse('2026-12-12T00:00:00Z');
  const due = [];
  for (let minute = 0; minute < 24 * 60; minute += 10) if (retentionTickDue(day + minute * 60_000)) due.push(new Date(day + minute * 60_000).toISOString().slice(11, 16));
  assert.deepEqual(due, ['03:10']);
});

test('concurrent submissions cannot pass the per-sender limit, and a failed check keeps the quota (#208 review)', async () => {
  const env = configured();
  // A slow verification keeps every request in flight at once, as on a real network.
  const slow = async () => { await new Promise((resolve) => setTimeout(resolve, 20)); return Response.json({ success: true }); };
  const results = await Promise.all(Array.from({ length: 8 }, () => submit(env, valid, { verify: slow })));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 200, 200, 200, 200, 429, 429, 429]);
  assert.equal(env.INQUIRIES_DB.sqlite.prepare('SELECT COUNT(*) AS n FROM inquiries').get().n, 5);
  const fresh = configured();
  for (let i = 0; i < 6; i += 1) assert.equal((await submit(fresh, valid, { verify: turnstile(false) })).status, 400);
  assert.equal(fresh.INQUIRIES_DB.sqlite.prepare('SELECT COUNT(*) AS n FROM inquiry_rate').get().n, 0, 'failed checks release their slot');
  assert.equal((await submit(fresh)).status, 200);
});

test('oversized bodies are refused even without a Content-Length header (#208 review)', async () => {
  const env = configured();
  const big = new TextEncoder().encode(JSON.stringify({ ...valid, message: 'x'.repeat(20_000) }));
  const stream = new ReadableStream({ start(controller) { for (let i = 0; i < big.length; i += 4096) controller.enqueue(big.slice(i, i + 4096)); controller.close(); } });
  const request = new Request(`${site}/api/inquiries`, { method: 'POST', headers: { Origin: site, 'Content-Type': 'application/json' }, body: stream, duplex: 'half' });
  assert.equal(request.headers.get('Content-Length'), null);
  assert.equal((await inquiryPublicRequest(request, env, undefined, turnstile(true))).status, 413);
  assert.equal(env.INQUIRIES_DB.sqlite.prepare('SELECT COUNT(*) AS n FROM inquiries').get().n, 0);
  assert.equal((await submit(env)).status, 200, 'a normal body still reads');
});

test('the Messenger page is the shared screen, with this site’s own switch and Templates link (#543)', async () => {
  const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
  const [component, css, site] = await Promise.all(['../components/owner-messenger.tsx', '../app/admin/studio.css', '../static-source/assets/site.css'].map(read));
  assert.match(component, /import \{ Messenger \} from "@gemsforge\/messenger\/react";/);
  assert.match(component, /<Messenger basePath=\{OWNER_MESSENGER_API\}/);
  assert.match(component, /<StudioCheck checked=\{autoAck\}/);
  assert.match(component, /previewBare: "Your Reply design isn’t connected here/, 'a plain template preview says why');
  assert.match(component, /href=\{templateReplyUrl\(contact\)\}/);
  assert.match(css, /@import "@gemsforge\/messenger\/styles\.css";/);
  // The shared screen uses the same class names, so any old rule left here would restyle it.
  for (const file of [css, site]) assert.doesNotMatch(file, /\.msgr-/, 'the old Messenger styles are gone');
  await assert.rejects(read('../lib/messenger-status.ts'), 'the old Messenger code is gone');
});
