/**
 * Messenger (#251): conversations per sender, the merged timeline, whole
 * conversation status, reply handoffs, the inbound email channel (parsing,
 * automated-mail skip, de-duplication, rate limit, forwarding), the Templates
 * prefill, and owner-only access. D1 is stood in for by Node's built-in
 * SQLite running the real migrations in order.
 */
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { inquiryPublicRequest, purgeExpiredInquiries } from '../lib/inquiry-server.ts';
import { messengerOwnerRequest, receiveMessengerEmail } from '../lib/messenger-server.ts';
import {
  EMAIL_RATE_LIMIT, buildTimeline, conversationStatus, inboundEmailRecord, isAutomatedEmail, templatePrefill, templateReplyUrl,
} from '../lib/messenger-content.ts';
import { LIMITS } from '../lib/inquiry-content.ts';
import { STUDIO_TOOLS } from '../lib/studio-tools.ts';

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

const configured = (db = fakeD1(), extra = {}) => ({ INQUIRIES_DB: db, TURNSTILE_SITE_KEY: '0x4AAAAAAAtestkey', TURNSTILE_SECRET_KEY: 'test-secret', INQUIRY_HASH_SALT: 'test-salt', ...extra });

/** A Contact form message through the real public handler. */
async function formMessage(env, { email = 'ada@example.com', message = 'I would like a small site rebuilt.', now = new Date('2026-12-01T10:00:00Z'), ip = '203.0.113.9' } = {}) {
  const body = { name: 'Ada Client', email, topic: 'A client project', message, consent: true, website: '', turnstileToken: 'token' };
  const request = new Request(`${site}/api/inquiries`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, Origin: site }, body: JSON.stringify(body) });
  const response = await inquiryPublicRequest(request, env, now, async () => Response.json({ success: true }));
  assert.equal(response.status, 200);
}

/** A fake Email Routing message; `parsed` is what the injected parser returns. */
function inbound(parsed, { from = 'ada@example.com', rawSize = 2_000, headers = {}, forward } = {}) {
  const forwarded = [];
  return {
    forwarded,
    message: {
      from, rawSize, raw: new ReadableStream(), headers: new Headers(headers),
      forward: forward ?? (async (to) => { forwarded.push(to); }),
    },
    parse: async () => parsed,
  };
}
const email = (overrides = {}) => ({
  headers: [], from: { address: 'Ada@Example.com', name: 'Ada Client' }, subject: 'Re: Website quote',
  messageId: '<abc@mail.example.com>', text: 'Here are the photos you asked for.', attachments: [], ...overrides,
});
async function receive(env, parsed = email(), options = {}, now = new Date('2026-12-02T09:00:00Z')) {
  const mail = inbound(parsed, options);
  const outcome = await receiveMessengerEmail(mail.message, env, now, mail.parse);
  return { outcome, forwarded: mail.forwarded };
}

function call(env, path = '', { method = 'GET', body, headers = owner, now } = {}) {
  const request = new Request(`${site}/api/owner/messenger${path}`, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  return messengerOwnerRequest(request, env, now);
}
const thread = (address) => `/thread?${new URLSearchParams({ email: address })}`;

test('only the owner can read or change conversations, and every response is private', async () => {
  const env = configured();
  await formMessage(env);
  const anonymous = await call(env, '', { headers: {} });
  assert.equal(anonymous.status, 401);
  assert.equal((await call(env, '', { headers: other })).status, 403);
  assert.equal((await call(env, thread('ada@example.com'), { headers: other })).status, 403);
  assert.equal((await call(env, thread('ada@example.com'), { method: 'PATCH', body: { status: 'closed' }, headers: other })).status, 403);
  const ok = await call(env);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(anonymous.headers.get('Cache-Control'), 'private, no-store');
  assert.equal((await call({})).status, 503, 'no database means a setup message, not an error');
});

test('form and email messages from one address form one conversation with a merged timeline', async () => {
  const env = configured();
  await formMessage(env);
  assert.equal((await receive(env)).outcome.stored, true);
  await formMessage(env, { email: 'grace@example.com', now: new Date('2026-12-01T12:00:00Z'), ip: '198.51.100.4' });

  const list = await (await call(env)).json();
  assert.deepEqual(list.conversations.map((c) => c.email), ['ada@example.com', 'grace@example.com'], 'latest activity first');
  const ada = list.conversations[0];
  assert.equal(ada.messageCount, 2);
  assert.equal(ada.newCount, 2);
  assert.equal(ada.status, 'new');
  assert.deepEqual(ada.channels, ['site-contact', 'email']);
  assert.equal(ada.topic, 'Re: Website quote', 'the row shows the latest message');
  assert.equal(ada.waitingSince, '2026-12-01T10:00:00.000Z', 'waiting counts from the oldest new message');
  assert.equal(list.counts.new, 2);

  const body = await (await call(env, thread('ADA@example.com'))).json();
  assert.equal(body.messages.length, 2);
  assert.deepEqual(body.messages.map((m) => m.channel), ['site-contact', 'email']);
  const timeline = buildTimeline(body.messages, body.events);
  assert.deepEqual(timeline.map((item) => item.type), ['message', 'message'], 'received events are shown by the message itself');
  assert.equal((await call(env, thread('nobody@example.com'))).status, 404);
  assert.equal((await call(env, '/thread?email=not-an-address')).status, 404);
});

test('filters by channel, status, and search; spam stays hidden by default', async () => {
  const env = configured();
  await formMessage(env);
  await receive(env, email({ from: { address: 'lin@example.com', name: 'Lin' }, messageId: '<l@x>', text: 'Invoice question about hosting' }), {}, new Date('2026-12-02T09:00:00Z'));
  await receive(env, email({ from: { address: 'spam@example.com', name: 'Spam' }, messageId: '<s@x>' }), {}, new Date('2026-12-02T09:30:00Z'));
  await call(env, thread('spam@example.com'), { method: 'PATCH', body: { status: 'spam' } });

  const emails = (path) => call(env, path).then((r) => r.json()).then((b) => b.conversations.map((c) => c.email));
  assert.deepEqual(await emails(''), ['lin@example.com', 'ada@example.com'], 'spam is hidden unless chosen');
  assert.deepEqual(await emails('?status=all'), ['spam@example.com', 'lin@example.com', 'ada@example.com']);
  assert.deepEqual(await emails('?status=spam'), ['spam@example.com']);
  assert.deepEqual(await emails('?channel=site-contact'), ['ada@example.com']);
  assert.deepEqual(await emails('?q=hosting'), ['lin@example.com'], 'search reads every message');
  assert.deepEqual(await emails('?q=100%25'), [], 'LIKE wildcards match literally');
});

test('a whole-conversation status change updates and audits every message', async () => {
  const env = configured();
  await formMessage(env);
  await receive(env);
  const cross = await call(env, thread('ada@example.com'), { method: 'PATCH', body: { status: 'closed' }, headers: { ...owner, Origin: 'https://evil.example' } });
  assert.equal(cross.status, 403, 'owner writes must be same-origin');
  assert.equal((await call(env, thread('ada@example.com'), { method: 'PATCH', body: { status: 'done' } })).status, 422);
  const response = await call(env, thread('ada@example.com'), { method: 'PATCH', body: { status: 'replied' }, now: new Date('2026-12-03T00:00:00Z') });
  assert.equal((await response.json()).updated, 2);
  const body = await (await call(env, thread('ada@example.com'))).json();
  assert.ok(body.messages.every((m) => m.status === 'replied'));
  assert.equal(body.events.filter((e) => e.kind === 'status').length, 2);
  assert.equal(conversationStatus(body.messages.map((m) => m.status)), 'replied');
});

test('reply handoffs are recorded on the latest message and never send mail', async () => {
  const env = configured();
  await formMessage(env);
  await receive(env);
  assert.equal((await call(env, `${thread('ada@example.com').replace('/thread', '/thread/reply-opened')}`, { method: 'POST', body: { kind: 'other' } })).status, 422);
  for (const kind of ['plain', 'template']) {
    const r = await call(env, thread('ada@example.com').replace('/thread', '/thread/reply-opened'), { method: 'POST', body: { kind } });
    assert.equal(r.status, 200);
  }
  const body = await (await call(env, thread('ada@example.com'))).json();
  const replies = body.events.filter((e) => e.kind === 'reply-opened');
  assert.deepEqual(replies.map((e) => e.detail), ['Reply draft opened in Gmail', 'Template reply started: What I need from you']);
  assert.ok(replies.every((e) => e.inquiryId === body.messages[1].id));
});

test('inbound email is stored once, with forwarding first and private fields only', async () => {
  const db = fakeD1();
  const env = configured(db, { MESSENGER_FORWARD_TO: 'forgekeeper@gemsforge.com' });
  const first = await receive(env);
  assert.deepEqual(first.outcome, { stored: true, forwarded: true });
  assert.deepEqual(first.forwarded, ['forgekeeper@gemsforge.com']);
  const repeat = await receive(env);
  assert.deepEqual(repeat.outcome, { stored: false, forwarded: true, reason: 'duplicate' }, 'a routing retry with the same Message-ID is not stored twice');
  const rows = db.sqlite.prepare('SELECT * FROM inquiries').all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].channel, 'email');
  assert.equal(rows[0].email, 'ada@example.com');
  assert.equal(rows[0].consent_version, 'email');
  assert.equal(rows[0].source_ref, 'email:<abc@mail.example.com>');
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS n FROM inquiry_rate").get().n, 1, 'the duplicate gave its rate slot back');

  const noDb = await receive({ MESSENGER_FORWARD_TO: 'forgekeeper@gemsforge.com' });
  assert.deepEqual(noDb.outcome, { stored: false, forwarded: true, reason: 'no-database' });
  const failing = inbound(email({ messageId: '<f@x>' }), { forward: async () => { throw new Error('not verified'); } });
  const outcome = await receiveMessengerEmail(failing.message, env, new Date(), failing.parse);
  assert.deepEqual(outcome, { stored: true, forwarded: false }, 'a forwarding failure never loses the message');
});

test('auto-replies, bounces, and list mail are skipped; senders are rate limited', async () => {
  const env = configured();
  assert.equal((await receive(env, email({ headers: [{ key: 'auto-submitted', value: 'auto-replied' }] }))).outcome.reason, 'automated');
  assert.equal((await receive(env, email({ headers: [{ key: 'list-unsubscribe', value: '<mailto:x>' }], messageId: '<2@x>' }))).outcome.reason, 'automated');
  assert.equal((await receive(env, email({ from: { address: 'no-reply@shop.example' }, messageId: '<3@x>' }))).outcome.reason, 'automated');
  assert.equal((await receive(env, email({ from: null, messageId: '<4@x>' }), { from: '' })).outcome.reason, 'no-sender');
  assert.equal(isAutomatedEmail({ headers: [{ key: 'auto-submitted', value: 'no' }] }, 'ada@example.com'), false);

  for (let n = 0; n < EMAIL_RATE_LIMIT.max; n++) {
    assert.equal((await receive(env, email({ messageId: `<r${n}@x>` }))).outcome.stored, true);
  }
  assert.equal((await receive(env, email({ messageId: '<over@x>' }))).outcome.reason, 'rate-limited');
  const later = new Date(Date.parse('2026-12-02T09:00:00Z') + (EMAIL_RATE_LIMIT.windowHours + 1) * 3_600_000);
  assert.equal((await receive(env, email({ messageId: '<next-day@x>' }), {}, later)).outcome.stored, true);
});

test('email text is plain, capped, and notes attachments; huge emails keep only headers', async () => {
  const long = inboundEmailRecord(email({ text: 'x'.repeat(10_000), attachments: [{}, {}] }), '');
  assert.equal(long.ok, true);
  assert.ok(long.record.message.length <= LIMITS.message);
  assert.match(long.record.message, /\[Trimmed\. The full email is in your mailbox\.\]/);
  assert.match(long.record.message, /2 attachments not stored here/);
  const html = inboundEmailRecord(email({ text: '', html: '<style>p{}</style><p>Hello <b>there</b></p><script>bad()</script>' }), '');
  assert.equal(html.record.message, 'Hello there');
  const bare = inboundEmailRecord(email({ subject: '', text: '\u0007', from: { address: 'x@example.com' } }), '');
  assert.equal(bare.record.topic, '(no subject)');
  assert.equal(bare.record.name, 'x');
  assert.match(bare.record.message, /no text/);

  const db = fakeD1();
  const env = configured(db);
  const big = inbound(null, { rawSize: 50_000_000, headers: { from: 'Ada <ada@example.com>', subject: 'Huge file', 'message-id': '<big@x>' } });
  const outcome = await receiveMessengerEmail(big.message, env, new Date(), async () => { throw new Error('must not parse'); });
  assert.equal(outcome.stored, true);
  assert.match(db.sqlite.prepare('SELECT message FROM inquiries').get().message, /too large/);
});

test('retention from #167 also removes expired email messages', async () => {
  const db = fakeD1();
  const env = configured(db);
  await receive(env);
  await call(env, thread('ada@example.com'), { method: 'PATCH', body: { status: 'spam' }, now: new Date('2026-12-02T10:00:00Z') });
  await purgeExpiredInquiries(db, new Date('2027-01-05T00:00:00Z'));
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM inquiries').get().n, 0);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM inquiry_events').get().n, 0);
});

test('templated replies pre-fill Templates with safe values only', () => {
  const url = new URL(templateReplyUrl({ email: 'ada@example.com', name: 'Ada Client', topic: 'Re: Bakery website' }), site);
  assert.equal(url.pathname, '/admin/templates');
  assert.deepEqual(templatePrefill(url.search), { to: 'ada@example.com', firstName: 'Ada', project: 'Bakery website' });
  assert.equal(new URL(templateReplyUrl({ email: 'a@example.com', name: 'A', topic: 'A client project' }), site).searchParams.has('project'), false, 'generic form topics are not a project name');
  assert.deepEqual(templatePrefill('?to=javascript:alert(1)&firstName=%07Ada%0A%20Lovelace&project='), { to: null, firstName: 'Ada Lovelace', project: '' });
});

test('the studio lists the Messenger, and the Worker routes its API and email handler', async () => {
  const tool = STUDIO_TOOLS.find((item) => item.id === 'inbox');
  assert.equal(tool.label, 'Messenger');
  assert.equal(tool.href, '/admin/inbox');
  const worker = await readFile(new URL('../build/sites-worker.ts', import.meta.url), 'utf8');
  assert.match(worker, /OWNER_MESSENGER_API/);
  assert.match(worker, /async email\(message: ForwardableEmailMessage/);
});
