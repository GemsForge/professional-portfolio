/**
 * Owner inbox (#167): authorization, validation, spam and abuse controls,
 * persistence, retention, and that the public API never returns stored data.
 * D1 is stood in for by Node's built-in SQLite running the real migrations in order.
 */
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { CONSENT_VERSION, REPLY_FROM, applyInquiryForm, monthsBefore, replyComposeUrl, validateSubmission } from '../lib/inquiry-content.ts';
import { inquiryConfigFor } from '../scripts/deploy-target.mjs';
import { contactPageWithInquiryForm, inquiryOwnerRequest, inquiryPublicRequest, purgeExpiredInquiries } from '../lib/inquiry-server.ts';
import { STUDIO_TOOLS } from '../lib/studio-tools.ts';
import { isStudioAppRoute } from '../lib/studio-routes.ts';
import { siteSource } from "./site-page-source.mjs";

const site = 'https://www.gemsforge.com';
const migrationsDir = new URL('../migrations/', import.meta.url);
const migrations = await Promise.all((await readdir(migrationsDir)).filter((name) => name.endsWith('.sql')).sort().map((name) => readFile(new URL(name, migrationsDir), 'utf8')));
const owner = { 'oai-authenticated-user-id': 'owner', 'oai-authenticated-user-email': 'diamondbrown79@gmail.com', Origin: site };
const other = { 'oai-authenticated-user-id': 'other', 'oai-authenticated-user-email': 'other@example.com', Origin: site };

/** Minimal D1 surface (prepare/bind/first/all/run/batch) over node:sqlite. */
function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  for (const sql of migrations) sqlite.exec(sql);
  const statement = (sql, args = []) => ({
    bind: (...values) => statement(sql, values),
    first: async () => sqlite.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
    run: async () => { const info = sqlite.prepare(sql).run(...args); return { meta: { changes: Number(info.changes) } }; },
  });
  return {
    sqlite,
    prepare: (sql) => statement(sql),
    batch: async (statements) => {
      sqlite.exec('BEGIN');
      try { const out = []; for (const s of statements) out.push(await s.run()); sqlite.exec('COMMIT'); return out; }
      catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    },
  };
}

const configured = (db = fakeD1()) => ({ INQUIRIES_DB: db, TURNSTILE_SITE_KEY: '0x4AAAAAAAtestkey', TURNSTILE_SECRET_KEY: 'test-secret', INQUIRY_HASH_SALT: 'test-salt' });
const turnstile = (success) => async () => Response.json({ success });
const valid = { name: 'Ada Client', email: 'Ada@Example.com', topic: 'A client project', message: 'I would like a small site rebuilt.', consent: true, website: '', turnstileToken: 'token' };

function submit(env, body = valid, { headers = { Origin: site }, ip = '203.0.113.9', now, verify = turnstile(true) } = {}) {
  const request = new Request(`${site}/api/inquiries`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, ...headers }, body: JSON.stringify(body) });
  return inquiryPublicRequest(request, env, now, verify);
}
function ownerCall(env, path = '', { method = 'GET', body, headers = owner, now } = {}) {
  const request = new Request(`${site}/api/owner/inquiries${path}`, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  return inquiryOwnerRequest(request, env, now);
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
  assert.equal((await ownerCall({})).status, 503);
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

test('only the owner can read or change inquiries', async () => {
  const env = configured();
  await submit(env);
  const id = env.INQUIRIES_DB.sqlite.prepare('SELECT id FROM inquiries').get().id;
  for (const [path, method] of [['', 'GET'], [`/${id}`, 'GET'], [`/${id}`, 'PATCH'], [`/${id}`, 'DELETE'], [`/${id}/reply-opened`, 'POST']]) {
    const anonymous = await ownerCall(env, path, { method, headers: { Origin: site }, body: method === 'GET' ? undefined : { status: 'spam' } });
    assert.equal(anonymous.status, 401, `${method} ${path} anonymous`);
    const stranger = await ownerCall(env, path, { method, headers: other, body: method === 'GET' ? undefined : { status: 'spam' } });
    assert.equal(stranger.status, 403, `${method} ${path} other user`);
    assert.ok(!(await stranger.text()).includes('Ada'), 'no content leaks in the refusal');
  }
  assert.equal((await ownerCall(env, `/${id}`, { method: 'PATCH', body: { status: 'triaged' }, headers: { ...owner, Origin: 'https://evil.example' } })).status, 403);
  const list = await ownerCall(env);
  assert.equal(list.status, 200);
  assert.equal(list.headers.get('Cache-Control'), 'private, no-store');
  assert.equal((await list.json()).inquiries[0].name, 'Ada Client');
});

test('the owner triages: status, next action, notes, reply handoff, search, filters, and delete', async () => {
  const env = configured();
  await submit(env);
  await submit(env, { ...valid, name: 'Spam Bot', email: 'bot@example.com', message: 'Buy followers now please' }, { ip: '198.51.100.7' });
  const { inquiries } = await (await ownerCall(env)).json();
  const ada = inquiries.find((i) => i.name === 'Ada Client');
  const bot = inquiries.find((i) => i.name === 'Spam Bot');

  const patched = await (await ownerCall(env, `/${ada.id}`, { method: 'PATCH', body: { status: 'triaged', nextAction: 'Send a quote by Friday', note: 'Referred by a past client' } })).json();
  assert.equal(patched.inquiry.status, 'triaged');
  assert.equal(patched.inquiry.nextAction, 'Send a quote by Friday');
  assert.equal((await ownerCall(env, `/${ada.id}`, { method: 'PATCH', body: { status: 'lost' } })).status, 422);
  assert.equal((await ownerCall(env, `/${ada.id}/reply-opened`, { method: 'POST', body: {} })).status, 200);
  const detail = await (await ownerCall(env, `/${ada.id}`)).json();
  assert.deepEqual(detail.events.map((e) => e.kind), ['received', 'status', 'next-action', 'note', 'reply-opened']);

  await ownerCall(env, `/${bot.id}`, { method: 'PATCH', body: { status: 'spam' } });
  const open = await (await ownerCall(env)).json();
  assert.deepEqual(open.inquiries.map((i) => i.name), ['Ada Client'], 'spam is hidden by default');
  assert.equal(open.counts.spam, 1);
  assert.deepEqual((await (await ownerCall(env, '?status=spam')).json()).inquiries.map((i) => i.name), ['Spam Bot']);
  assert.deepEqual((await (await ownerCall(env, '?status=all&q=quote')).json()).inquiries.map((i) => i.name), ['Ada Client']);
  assert.equal((await (await ownerCall(env, '?status=all&q=100%25')).json()).inquiries.length, 0, 'LIKE wildcards are literal');

  assert.equal((await ownerCall(env, `/${bot.id}`, { method: 'DELETE', body: {} })).status, 200);
  assert.equal((await ownerCall(env, `/${bot.id}`)).status, 404);
  assert.equal(env.INQUIRIES_DB.sqlite.prepare('SELECT COUNT(*) AS n FROM inquiry_events WHERE inquiry_id = ?').get(bot.id).n, 0);
  assert.equal((await ownerCall(env, '/not-an-id')).status, 404);
});

test('retention removes spam after 30 days, closed after 24 months, and rate hashes after a day', async () => {
  const env = configured();
  const day = 86_400_000;
  const start = new Date('2026-01-01T00:00:00Z');
  for (const [i, name] of ['Old spam', 'New spam', 'Old closed', 'Recent closed', 'Open'].entries()) {
    await submit(env, { ...valid, name }, { ip: `192.0.2.${i}`, now: start });
  }
  const id = (name) => env.INQUIRIES_DB.sqlite.prepare('SELECT id FROM inquiries WHERE name = ?').get(name).id;
  const mark = (name, status, at) => ownerCall(env, `/${id(name)}`, { method: 'PATCH', body: { status }, now: at });
  await mark('Old spam', 'spam', start);
  await mark('New spam', 'spam', new Date(start.getTime() + 20 * day));
  await mark('Old closed', 'closed', start);
  await mark('Recent closed', 'closed', new Date(start.getTime() + 400 * day));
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

test('the reply handoff writes from the GemsForge address and sends nothing', () => {
  const url = new URL(replyComposeUrl({ email: 'ada@example.com', topic: 'A client project', name: 'Ada Client' }));
  assert.equal(url.origin, 'https://mail.google.com');
  assert.equal(url.searchParams.get('authuser'), REPLY_FROM);
  assert.equal(REPLY_FROM, 'forgekeeper@gemsforge.com');
  assert.equal(url.searchParams.get('to'), 'ada@example.com');
  assert.equal(url.searchParams.get('su'), 'Re: A client project');
  assert.equal(url.searchParams.get('view'), 'cm', 'opens a compose draft only');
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
  assert.ok(worker.indexOf('OWNER_INQUIRY_API') < worker.indexOf("const builtPage = (pages"));
  assert.match(worker, /route==='\/contact\/'\) return new Response\(contactPageWithInquiryForm\(env,await publishedContactPage\(env,page\)\)/);
  assert.match(worker, /async scheduled\([\s\S]*purgeExpiredInquiries/);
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

test('the owner list pages through every inquiry, 50 at a time (#208 review)', async () => {
  const env = configured();
  const start = Date.parse('2026-12-01T00:00:00Z');
  for (let i = 0; i < 120; i += 1) {
    await submit(env, { ...valid, name: `Client ${i}` }, { ip: `198.51.100.${i}`, now: new Date(start + (i % 60) * 60_000) });
  }
  const seen = [];
  let cursor = null;
  let pages = 0;
  do {
    const body = await (await ownerCall(env, cursor ? `?before=${encodeURIComponent(cursor)}` : '')).json();
    seen.push(...body.inquiries.map((i) => i.name));
    cursor = body.nextCursor;
    pages += 1;
  } while (cursor && pages < 10);
  assert.equal(pages, 3);
  assert.equal(seen.length, 120);
  assert.equal(new Set(seen).size, 120, 'no inquiry is skipped or repeated, even with equal timestamps');
  assert.equal((await (await ownerCall(env, '?before=junk')).json()).inquiries.length, 50, 'a malformed cursor reads the first page');
});

test('the Messenger is one column of cards that open in place, like the Capital Tax Pros inbox (#251)', async () => {
  const component = await readFile(new URL('../components/owner-messenger.tsx', import.meta.url), 'utf8');
  const css = await readFile(new URL('../app/admin/studio.css', import.meta.url), 'utf8');
  assert.match(component, /className="msgr-list"/);
  assert.match(component, /className="msgr-head" aria-expanded=\{open\} aria-controls=\{bodyId\}/, 'each card head says whether it is open');
  assert.match(component, /className="tabs msgr-tabs" role="group"/);
  assert.match(component, /aria-pressed=\{mode === value\}/, 'composer tabs report which one is chosen');
  assert.doesNotMatch(component, /ws-grid-inbox|ws-inspector/, 'no three-column layout');
  assert.doesNotMatch(css, /ws-grid-inbox|\.inbox-item/, 'old inbox styles are gone');
  // Dark colors are set for both the system preference and the theme switch.
  // #290: cards take the shared --shadow-card (dark-aware in site.css) and a .card-edge-left status edge.
  assert.match(css, /\.msgr-conv\{--card-edge:var\(--st,var\(--line\)\);[^}]*box-shadow:var\(--shadow-card\)/);
});
