/**
 * Messenger (#251): conversations per sender, the merged timeline, whole
 * conversation status, reply handoffs, the Gmail channel (label sync,
 * parsing, automated-mail skip, de-duplication, rate limit, large mail),
 * Gmail drafts, the Templates prefill, and owner-only access. Gmail and
 * Google sign-in are stood in for by a fake fetcher. D1 is stood in for by Node's built-in
 * SQLite running the real migrations in order.
 */
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { inquiryPublicRequest, purgeExpiredInquiries } from '../lib/inquiry-server.ts';
import { messengerOwnerRequest } from '../lib/messenger-server.ts';
import { MESSENGER_GOOGLE_SCOPES, draftMime, storeInboundEmail, syncMessengerGmail } from '../lib/messenger-gmail.ts';
import { DEFAULT_EMAIL_FIELDS } from '../lib/email-templates.ts';
import { MESSENGER_CRON } from '../lib/messenger-content.ts';
import { MESSENGER_CRON as DEPLOY_MESSENGER_CRON, cronsFor } from '../scripts/deploy-target.mjs';
import { MESSENGER_SCOPES } from '../scripts/google-consent.mjs';
import {
  EMAIL_RATE_LIMIT, buildTimeline, conversationStatus, inboundEmailRecord, isAutomatedEmail, templatePrefill, templateReplyUrl,
} from '../lib/messenger-content.ts';
import { LIMITS, REPLY_FROM } from '../lib/inquiry-content.ts';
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

const email = (overrides = {}) => ({
  headers: [], from: { address: 'Ada@Example.com', name: 'Ada Client' }, subject: 'Re: Website quote',
  messageId: '<abc@mail.example.com>', text: 'Here are the photos you asked for.', attachments: [], ...overrides,
});
/** Stores one parsed email the way the Gmail sync does; the source ref follows the Message-ID. */
async function receive(env, parsed = email(), _options = {}, now = new Date('2026-12-02T09:00:00Z')) {
  const outcome = await storeInboundEmail(env.INQUIRIES_DB, env, parsed, { ref: `gmail:${parsed.messageId}`, thread: 'thread-1' }, now);
  return { outcome };
}

const grant = { GOOGLE_CLIENT_ID: 'client', GOOGLE_CLIENT_SECRET: 'secret', MESSENGER_GOOGLE_REFRESH_TOKEN: 'refresh' };
const b64url = (text) => Buffer.from(text).toString('base64url');
/** A fake Google: token exchange, labels, searches, messages, and drafts. Records every request. */
function fakeGmail({ small = [], large = [], raw = {}, meta = {}, labelName = 'Messenger', tokenError } = {}) {
  const calls = [];
  const fetcher = async (url, init = {}) => {
    calls.push({ url, init });
    if (url === 'https://oauth2.googleapis.com/token') return tokenError ? Response.json({ error: tokenError }, { status: 400 }) : Response.json({ access_token: 'access' });
    const path = url.replace('https://gmail.googleapis.com/gmail/v1/users/me', '');
    if (path === '/labels') return Response.json({ labels: [{ id: 'INBOX', name: 'INBOX' }, { id: 'Label_9', name: labelName }] });
    if (path.startsWith('/messages?')) {
      const q = new URL(url).searchParams.get('q');
      return Response.json({ messages: (q.includes('larger:') ? large : small) });
    }
    const id = /^\/messages\/([^?]+)/.exec(path)?.[1];
    if (id && path.includes('format=raw')) return Response.json({ id, raw: b64url(raw[id]) });
    if (id && path.includes('format=metadata')) return Response.json({ id, payload: { headers: meta[id] } });
    if (path === '/drafts' && init.method === 'POST') return Response.json({ id: 'r-1', message: { id: 'msg-77' } });
    return new Response('not found', { status: 404 });
  };
  return { calls, fetcher };
}
const rawEmail = (from, subject, body, id) => `From: ${from}\r\nSubject: ${subject}\r\nMessage-ID: <${id}@mail.example>\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${body}`;

function call(env, path = '', { method = 'GET', body, headers = owner, now, fetcher } = {}) {
  const request = new Request(`${site}/api/owner/messenger${path}`, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  return messengerOwnerRequest(request, env, now, fetcher);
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

test('the Gmail sync stores new labelled mail once and never changes the mailbox', async () => {
  const db = fakeD1();
  const env = configured(db, grant);
  const gmail = fakeGmail({
    small: [{ id: 'g2', threadId: 't2' }, { id: 'g1', threadId: 't1' }],
    raw: { g1: rawEmail('Ada Client <ada@example.com>', 'Website quote', 'Can you rebuild my bakery site?', 'one'), g2: rawEmail('Ada Client <ada@example.com>', 'Re: Website quote', 'Here are the photos.', 'two') },
  });
  assert.deepEqual(await syncMessengerGmail(env, new Date('2026-12-02T09:00:00Z'), gmail.fetcher), { stored: 2, skipped: {} });
  const rows = db.sqlite.prepare('SELECT * FROM inquiries ORDER BY rowid').all();
  assert.deepEqual(rows.map((r) => [r.source_ref, r.source_thread, r.channel, r.email]), [['gmail:g1', 't1', 'email', 'ada@example.com'], ['gmail:g2', 't2', 'email', 'ada@example.com']], 'oldest first');
  assert.equal(rows[0].message, 'Can you rebuild my bakery site?');
  assert.equal(rows[0].consent_version, 'email');
  const search = gmail.calls.find((c) => c.url.includes('/messages?'));
  assert.equal(new URL(search.url).searchParams.get('labelIds'), 'Label_9');
  assert.match(new URL(search.url).searchParams.get('q'), /-from:me newer_than:30d smaller:1M/);
  assert.ok(gmail.calls.every((c) => !c.init.method || c.init.method === 'GET' || c.url.includes('oauth2')), 'the sync only reads Gmail');

  const again = fakeGmail({ small: [{ id: 'g2', threadId: 't2' }, { id: 'g1', threadId: 't1' }] });
  assert.deepEqual(await syncMessengerGmail(env, new Date(), again.fetcher), { stored: 0, skipped: {} });
  assert.ok(!again.calls.some((c) => c.url.includes('format=raw')), 'stored messages are not fetched again');
});

test('the Gmail sync is off without the grant, names a missing label, and reports a revoked grant', async () => {
  assert.equal((await syncMessengerGmail(configured(), new Date(), async () => { throw new Error('no calls'); })).note, 'not configured');
  assert.equal((await syncMessengerGmail({ ...grant }, new Date(), async () => { throw new Error('no calls'); })).note, 'not configured');
  await assert.rejects(syncMessengerGmail(configured(fakeD1(), grant), new Date(), fakeGmail({ labelName: 'Other' }).fetcher), /Create the Gmail label "Messenger"/);
  await assert.rejects(syncMessengerGmail(configured(fakeD1(), grant), new Date(), fakeGmail({ tokenError: 'invalid_grant' }).fetcher), /expired or was revoked/);
  const custom = fakeGmail({ labelName: 'Clients' });
  assert.equal((await syncMessengerGmail(configured(fakeD1(), { ...grant, MESSENGER_GMAIL_LABEL: 'clients' }), new Date(), custom.fetcher)).stored, 0);
});

test('large Gmail messages keep only sender and subject', async () => {
  const db = fakeD1();
  const gmail = fakeGmail({ large: [{ id: 'big', threadId: 'tb' }], meta: { big: [{ name: 'From', value: '"Ada Client" <ada@example.com>' }, { name: 'Subject', value: 'Huge file' }] } });
  assert.equal((await syncMessengerGmail(configured(db, grant), new Date(), gmail.fetcher, async () => { throw new Error('must not parse'); })).stored, 1);
  const row = db.sqlite.prepare('SELECT name, email, topic, message FROM inquiries').get();
  assert.deepEqual([row.name, row.email, row.topic], ['Ada Client', 'ada@example.com', 'Huge file']);
  assert.match(row.message, /over 1 MB/);
});

test('a template reply is saved as a Gmail draft in the sender thread and never sent', async () => {
  const db = fakeD1();
  const env = configured(db, grant);
  await syncMessengerGmail(env, new Date('2026-12-02T09:00:00Z'), fakeGmail({ small: [{ id: 'g1', threadId: 't1' }], raw: { g1: rawEmail('Ada <ada@example.com>', 'Quote', 'Hello there, quote please.', 'one') } }).fetcher);
  const fields = { ...DEFAULT_EMAIL_FIELDS, firstName: 'Ada', project: 'Bakery site', milestone: 'Design review', needed: 'Logo | the SVG file', review: '', includeFolder: false, nextTasks: '', dueDate: 'Friday', requiredItem: 'signed agreement' };
  const gmail = fakeGmail();
  const response = await call(env, '/draft', { method: 'POST', body: { to: 'Ada@example.com', fields }, fetcher: gmail.fetcher });
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(body.openUrl, `https://mail.google.com/mail/?authuser=${encodeURIComponent(REPLY_FROM)}#drafts?compose=msg-77`);
  const draft = gmail.calls.find((c) => c.url.endsWith('/drafts'));
  const sent = JSON.parse(draft.init.body);
  assert.equal(sent.message.threadId, 't1', 'the draft joins the sender thread');
  const mime = Buffer.from(sent.message.raw, 'base64url').toString();
  assert.match(mime, /^To: ada@example\.com\r\nSubject: What I need from you\r\n/);
  assert.match(mime, /multipart\/alternative/);
  assert.ok(!gmail.calls.some((c) => /\/send\b/.test(c.url)), 'nothing is sent');
  const events = db.sqlite.prepare("SELECT detail FROM inquiry_events WHERE kind = 'reply-opened'").all();
  assert.deepEqual(events.map((e) => e.detail), ['Template saved as a Gmail draft: What I need from you']);

  assert.equal((await call(env, '/draft', { method: 'POST', body: { to: 'ada@example.com', fields: { ...fields, firstName: 1 } }, fetcher: gmail.fetcher })).status, 422, 'fields must match the template');
  assert.equal((await call(env, '/draft', { method: 'POST', body: { to: 'ada@example.com', fields: DEFAULT_EMAIL_FIELDS }, fetcher: gmail.fetcher })).status, 422, 'example rows block a draft');
  assert.equal((await call(env, '/draft', { method: 'POST', body: { to: 'x', fields }, fetcher: gmail.fetcher })).status, 422);
  assert.equal((await call(configured(), '/draft', { method: 'POST', body: { to: 'ada@example.com', fields } })).status, 503, 'no grant, no draft');
  assert.equal((await call(env, '/draft', { method: 'POST', body: { to: 'ada@example.com', fields }, headers: other, fetcher: gmail.fetcher })).status, 403);
  assert.equal((await call(env, '/draft', { method: 'POST', body: { to: 'ada@example.com', fields }, headers: { ...owner, Origin: 'https://evil.example' }, fetcher: gmail.fetcher })).status, 403);
  assert.match(draftMime({ to: 'a@example.com', subject: 'Café plans', text: 'é', html: '<p>é</p>' }, 'b'), /Subject: =\?UTF-8\?B\?/);
});

test('the Gmail grant is separate from the read-only dashboard grant, and the sync cron runs everywhere', () => {
  assert.deepEqual(MESSENGER_GOOGLE_SCOPES, MESSENGER_SCOPES);
  assert.equal(MESSENGER_CRON, DEPLOY_MESSENGER_CRON);
  for (const target of ['production', 'staging']) assert.ok(cronsFor(target).includes(MESSENGER_CRON), target);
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

test('email text is plain, capped, and notes attachments', async () => {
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

test('the studio lists the Messenger, and the Worker routes its API and Gmail sync', async () => {
  const tool = STUDIO_TOOLS.find((item) => item.id === 'inbox');
  assert.equal(tool.label, 'Messenger');
  assert.equal(tool.href, '/admin/inbox');
  const worker = await readFile(new URL('../build/sites-worker.ts', import.meta.url), 'utf8');
  assert.match(worker, /OWNER_MESSENGER_API/);
  assert.match(worker, /controller\.cron === MESSENGER_CRON/);
  assert.doesNotMatch(worker, /async email\(/, 'no Email Routing handler: Gmail is the email channel');
});
