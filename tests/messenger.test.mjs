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
import { inquiryOwnerRequest, inquiryPublicRequest, purgeExpiredInquiries } from '../lib/inquiry-server.ts';
import { messengerOwnerRequest } from '../lib/messenger-server.ts';
import { MESSENGER_GOOGLE_SCOPES, ackKind, confirmContactForm, draftMime, replyText, storeInboundEmail, syncMessengerGmail } from '../lib/messenger-gmail.ts';
import { REPLY_TEMPLATE_SUBJECT, fillReplyTemplate, templateReplyMime, textToHtml } from '../lib/messenger-reply-template.ts';
import { DEFAULT_EMAIL_FIELDS } from '../lib/email-templates.ts';
import { MESSENGER_CRON } from '../lib/messenger-content.ts';
import { MESSENGER_CRON as DEPLOY_MESSENGER_CRON, cronsFor } from '../scripts/deploy-target.mjs';
import { MESSENGER_SCOPES } from '../scripts/google-consent.mjs';
import {
  EMAIL_RATE_LIMIT, FORM_CONFIRMATIONS, FORM_CONFIRMATION_LIMITS, QUICK_REPLIES, formConfirmationSubject, ackText, buildTimeline, conversationStatus, inboundEmailRecord, isAutomatedEmail, templatePrefill, templateReplyUrl,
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
async function receive(env, parsed = email(), now = new Date('2026-12-02T09:00:00Z')) {
  const outcome = await storeInboundEmail(env.INQUIRIES_DB, env, parsed, { ref: `gmail:${parsed.messageId}`, thread: 'thread-1' }, now);
  return { outcome };
}

const grant = { GOOGLE_CLIENT_ID: 'client', GOOGLE_CLIENT_SECRET: 'secret', MESSENGER_GOOGLE_REFRESH_TOKEN: 'refresh' };
const b64url = (text) => Buffer.from(text).toString('base64url');
/** A fake Google: token exchange, labels, searches, messages, and drafts. Records every request. */
function fakeGmail({ small = [], large = [], sent = {}, raw = {}, meta = {}, labelName = 'Messenger', tokenError, sendError, template } = {}) {
  const calls = [];
  const fetcher = async (url, init = {}) => {
    calls.push({ url, init });
    if (url === 'https://oauth2.googleapis.com/token') return tokenError ? Response.json({ error: tokenError }, { status: 400 }) : Response.json({ access_token: 'access' });
    const path = url.replace('https://gmail.googleapis.com/gmail/v1/users/me', '');
    if (path === '/labels') return Response.json({ labels: [{ id: 'INBOX', name: 'INBOX' }, { id: 'Label_9', name: labelName }] });
    if (path.startsWith('/messages?')) {
      const q = new URL(url).searchParams.get('q');
      const to = /^in:sent to:(\S+)/.exec(q)?.[1];
      if (to) return Response.json({ messages: sent[to] ?? [] });
      return Response.json({ messages: (q.includes('larger:') ? large : small) });
    }
    const id = /^\/messages\/([^?]+)/.exec(path)?.[1];
    if (id && path.includes('format=raw')) return Response.json({ id, raw: b64url(raw[id]), internalDate: String(Date.parse('2026-12-02T12:00:00Z')) });
    if (id && path.includes('format=metadata')) return Response.json({ id, payload: { headers: meta[id] } });
    if (path.startsWith('/drafts?')) return Response.json(template ? { drafts: [{ id: 'tpl' }] } : {});
    if (path === '/drafts/tpl?format=raw') return Response.json({ id: 'tpl', message: { raw: b64url(template) } });
    if (path === '/messages/send' && init.method === 'POST') {
      // sendError: true is a 429 for every send; a function picks a status per raw message (or none).
      const status = typeof sendError === 'function' ? sendError(Buffer.from(JSON.parse(init.body).raw, 'base64url').toString()) : (sendError ? 429 : 0);
      return status ? new Response('refused', { status }) : Response.json({ id: 'sent-1', threadId: 't1' });
    }
    if (path === '/drafts' && init.method === 'POST') return Response.json({ id: 'r-1', message: { id: 'msg-77' } });
    return new Response('not found', { status: 404 });
  };
  return { calls, fetcher };
}
/** A Gmail draft like the owner's Reply design: banner, blank gap, signature with an inline logo. */
const LOGO = Buffer.from('fake-png-bytes');
const templateDraft = (subject = REPLY_TEMPLATE_SUBJECT) => [
  `Subject: ${subject}`, 'MIME-Version: 1.0', 'Content-Type: multipart/related; boundary="r"', '',
  '--r', 'Content-Type: text/html; charset=UTF-8', '',
  '<table><tr><td><p>GemsForge · Client correspondence</p><h1>REPLY</h1></td></tr><tr><td style="padding:28px">\r\n<br><br><br><table class="sig"><tr><td><img src="cid:logo1">Diamond Brown</td></tr></table></td></tr></table>',
  '--r', 'Content-Type: image/png; name="logo.png"', 'Content-Transfer-Encoding: base64', 'Content-ID: <logo1>', 'Content-Disposition: inline; filename="logo.png"', '',
  LOGO.toString('base64'), '--r--', '',
].join('\r\n');
const sentMime = (gmail) => Buffer.from(JSON.parse(gmail.calls.find((c) => c.url.endsWith('/messages/send')).init.body).raw, 'base64url').toString();
/** The decoded body of the MIME part with this content type. */
const mimePart = (mime, type) => {
  const part = mime.split(/\r\n--[^\r\n]+\r\n/).find((chunk) => chunk.startsWith(`Content-Type: ${type}`));
  return part ? Buffer.from(part.split('\r\n\r\n')[1], 'base64').toString() : null;
};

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
  await receive(env, email({ from: { address: 'lin@example.com', name: 'Lin' }, messageId: '<l@x>', text: 'Invoice question about hosting' }), new Date('2026-12-02T09:00:00Z'));
  await receive(env, email({ from: { address: 'spam@example.com', name: 'Spam' }, messageId: '<s@x>' }), new Date('2026-12-02T09:30:00Z'));
  await call(env, thread('spam@example.com'), { method: 'PATCH', body: { status: 'spam' } });

  const emails = (path) => call(env, path).then((r) => r.json()).then((b) => b.conversations.map((c) => c.email));
  assert.deepEqual(await emails(''), ['lin@example.com', 'ada@example.com'], 'spam is hidden unless chosen');
  assert.deepEqual(await emails('?status=all'), ['spam@example.com', 'lin@example.com', 'ada@example.com']);
  assert.deepEqual(await emails('?status=spam'), ['spam@example.com']);
  assert.deepEqual(await emails('?channel=site-contact'), ['ada@example.com']);
  assert.deepEqual(await emails('?q=hosting'), ['lin@example.com'], 'search reads every message');
  assert.deepEqual(await emails('?q=100%25'), [], 'LIKE wildcards match literally');
});

test('a whole-conversation status change updates every message and records one history line', async () => {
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
  assert.deepEqual(body.events.filter((e) => e.kind === 'status').map((e) => e.detail), ['New → Replied (set by you)']);
  assert.equal((await call(env, thread('ada@example.com'), { method: 'PATCH', body: { status: 'waiting' } })).status, 422, 'Waiting on them is retired');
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
  // A label decorated in Gmail ("💬 Messenger") is still the Messenger label (#212).
  const decorated = fakeGmail({ labelName: '\u{1F4AC} Messenger' });
  assert.equal((await syncMessengerGmail(configured(fakeD1(), grant), new Date(), decorated.fetcher)).stored, 0);
  assert.ok(decorated.calls.some((c) => c.url.includes('labelIds=Label_9')), 'searches the decorated label');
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

test('statuses run themselves: opening makes Needs reply, a new message makes New, spam stays spam (#251)', async () => {
  const env = configured();
  await formMessage(env);
  const list = async () => (await (await call(env, '')).json()).conversations[0];
  assert.equal((await list()).status, 'new');
  const opened = thread('ada@example.com').replace('/thread', '/thread/opened');
  assert.equal((await call(env, opened, { method: 'POST', body: {}, headers: { ...owner, Origin: 'https://evil.example' } })).status, 403);
  assert.equal((await (await call(env, opened, { method: 'POST', body: {}, now: new Date('2026-12-01T11:00:00Z') })).json()).updated, 1);
  assert.equal((await list()).status, 'triaged');
  assert.equal((await list()).waitingSince, '2026-12-01T10:00:00.000Z', 'Needs reply still counts how long they have waited');
  assert.equal((await (await call(env, opened, { method: 'POST', body: {} })).json()).updated, 0, 'opening again changes nothing');
  const events = (await (await call(env, thread('ada@example.com'))).json()).events.filter((e) => e.kind === 'status');
  assert.deepEqual(events.map((e) => e.detail), ['New → Needs reply (opened)']);

  await call(env, thread('ada@example.com'), { method: 'PATCH', body: { status: 'closed' } });
  await receive(env);
  assert.equal((await list()).status, 'new', 'a message after Closed reopens the conversation as New');

  await call(env, thread('ada@example.com'), { method: 'PATCH', body: { status: 'spam' } });
  await formMessage(env, { now: new Date('2026-12-03T10:00:00Z'), ip: '203.0.113.10' });
  const spam = (await (await call(env, '?status=spam')).json()).conversations;
  assert.deepEqual(spam.map((c) => [c.email, c.status, c.messageCount]), [['ada@example.com', 'spam', 3]], 'later messages from a spam sender stay spam');
});

test('Send replies from your Gmail in their thread, stores the reply, and marks Replied (#251)', async () => {
  const db = fakeD1();
  const env = configured(db, grant);
  await receive(env);
  const gmail = fakeGmail();
  const reply = { to: 'Ada@example.com', subject: 'Re: Website quote', text: 'Hi Ada,\n\nThanks, got the photos.\n' };
  for (const [headers, status] of [[other, 403], [{ ...owner, Origin: 'https://evil.example' }, 403]]) {
    assert.equal((await call(env, '/send', { method: 'POST', body: reply, headers, fetcher: gmail.fetcher })).status, status);
  }
  assert.equal((await call(env, '/send', { method: 'POST', body: { ...reply, text: '  ' }, fetcher: gmail.fetcher })).status, 422);
  assert.equal((await call(env, '/send', { method: 'POST', body: { ...reply, to: 'stranger@example.com' }, fetcher: gmail.fetcher })).status, 404, 'only existing conversations');
  assert.equal((await call(configured(), '/send', { method: 'POST', body: reply })).status, 503, 'no grant, no sending');
  assert.ok(!gmail.calls.some((c) => c.url.endsWith('/messages/send')), 'refused requests send nothing');

  const response = await call(env, '/send', { method: 'POST', body: reply, fetcher: gmail.fetcher, now: new Date('2026-12-02T10:00:00Z') });
  assert.equal(response.status, 200);
  const sent = JSON.parse(gmail.calls.find((c) => c.url.endsWith('/messages/send')).init.body);
  assert.equal(sent.threadId, 'thread-1', 'joins their Gmail thread');
  const mime = Buffer.from(sent.raw, 'base64url').toString();
  assert.match(mime, /^To: ada@example\.com\r\nSubject: Re: Website quote\r\n/);
  assert.match(mime, /text\/plain; charset=UTF-8/);
  assert.match(Buffer.from(mime.split('\r\n\r\n')[1], 'base64').toString(), /Thanks, got the photos\./);
  const body = await (await call(env, thread('ada@example.com'))).json();
  assert.equal(body.conversation.status, 'replied');
  assert.deepEqual(body.replies.map((r) => [r.subject, r.body]), [['Re: Website quote', 'Hi Ada,\n\nThanks, got the photos.']]);
  assert.deepEqual(buildTimeline(body.messages, body.events, body.replies).map((i) => i.type), ['message', 'reply', 'event']);
  assert.equal(db.sqlite.prepare('SELECT source_ref FROM messenger_replies').get().source_ref, 'gmail:sent-1', 'the sync will not add it twice');

  const failed = await call(env, '/send', { method: 'POST', body: reply, fetcher: fakeGmail({ sendError: true }).fetcher });
  assert.equal(failed.status, 502);
  assert.match((await failed.json()).error, /Nothing was sent/);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM messenger_replies').get().n, 1, 'a failed send stores nothing');
});

test('a Contact-form conversation keeps the Gmail thread its first reply starts (#251)', async () => {
  const db = fakeD1();
  const env = configured(db, grant);
  await formMessage(env);
  const reply = { to: 'ada@example.com', subject: 'Re: A client project', text: 'Hi Ada, happy to help.' };
  const first = fakeGmail();
  assert.equal((await call(env, '/send', { method: 'POST', body: reply, fetcher: first.fetcher })).status, 200);
  assert.equal(JSON.parse(first.calls.find((c) => c.url.endsWith('/messages/send')).init.body).threadId, undefined, 'the first reply starts a thread');
  await formMessage(env, { message: 'One more question about hosting.', now: new Date('2026-12-02T10:00:00Z'), ip: '203.0.113.10' });
  const second = fakeGmail();
  assert.equal((await call(env, '/send', { method: 'POST', body: { ...reply, text: 'Hosting is included.' }, fetcher: second.fetcher })).status, 200);
  assert.equal(JSON.parse(second.calls.find((c) => c.url.endsWith('/messages/send')).init.body).threadId, 't1', 'later replies join it, even after another form message');
});

test('the Gmail sync finds replies you sent from Gmail and marks those conversations Replied (#251)', async () => {
  const db = fakeD1();
  const env = configured(db, grant);
  await receive(env, email(), new Date('2026-12-02T09:00:00Z'));
  await formMessage(env, { email: 'lin@example.com' });
  await call(env, thread('lin@example.com'), { method: 'PATCH', body: { status: 'closed' } });
  const gmail = fakeGmail({
    sent: { 'ada@example.com': [{ id: 's1', threadId: 'thread-1' }] },
    raw: { s1: rawEmail('Diamond <owner@example.com>', 'Re: Website quote', 'Lovely, thank you!\r\n\r\nOn Tue, Ada Client wrote:\r\n> Here are the photos', 's1') },
  });
  const result = await syncMessengerGmail(env, new Date('2026-12-02T13:00:00Z'), gmail.fetcher);
  assert.equal(result.replies, 1);
  const search = gmail.calls.find((c) => c.url.includes('in%3Asent'));
  assert.equal(new URL(search.url).searchParams.get('q'), `in:sent to:ada@example.com after:${Date.parse('2026-12-02T09:00:00Z') / 1000}`, 'only mail after their latest message');
  assert.ok(!gmail.calls.some((c) => c.url.includes('to%3Alin')), 'closed conversations are not checked');
  const body = await (await call(env, thread('ada@example.com'))).json();
  assert.equal(body.conversation.status, 'replied');
  assert.deepEqual(body.replies.map((r) => [r.body, r.at]), [['Lovely, thank you!', '2026-12-02T12:00:00.000Z']], 'quoted mail is dropped; Gmail time is kept');
  assert.ok(gmail.calls.every((c) => !c.init.method || c.init.method === 'GET' || c.url.includes('oauth2')), 'the sync only reads Gmail');
  assert.equal((await syncMessengerGmail(env, new Date(), gmail.fetcher)).replies, undefined, 'a reply is stored once');
  assert.equal(replyText('Yes!\n\nOn Mon, Dec 1, 2026 at 9:00 AM Ada\n<ada@example.com> wrote:\n> hi'), 'Yes!');
  assert.equal(replyText('On the call you said what I wrote:\n- logo\n- photos'), 'On the call you said what I wrote:\n- logo\n- photos', 'your own words are kept unless quoted mail follows');
});

test('replies use the Reply design from Gmail drafts: text in the gap, logo kept inline (#251)', async () => {
  const html = '<h1>REPLY</h1></td></tr><tr><td style="x">\r\n<br><br><table class="sig"></table>';
  assert.equal(fillReplyTemplate({ html, inline: [] }, 'Hi Ada,\n\nThanks <b>!</b>\nTalk soon'), '<h1>REPLY</h1></td></tr><tr><td style="x"><p style="margin:0 0 16px">Hi Ada,</p><p style="margin:0 0 16px">Thanks &lt;b&gt;!&lt;/b&gt;<br>Talk soon</p><br><table class="sig"></table>');
  assert.equal(fillReplyTemplate({ html: '<div>[MESSAGE]</div><h1>x</h1>', inline: [] }, 'Hi'), '<div><p style="margin:0 0 16px">Hi</p></div><h1>x</h1>', '[MESSAGE] wins when present');
  assert.equal(fillReplyTemplate({ html: '<div>[MESSAGE]</div>', inline: [] }, 'Fee $$50, see $& and $`'), '<div><p style="margin:0 0 16px">Fee $$50, see $&amp; and $`</p></div>', 'dollar patterns stay literal');
  assert.equal(fillReplyTemplate({ html: '<p>no banner</p>', inline: [] }, 'Hi'), null, 'no place for the text means plain text');
  assert.match(textToHtml('<script>'), /&lt;script&gt;/);

  const env = configured(fakeD1(), grant);
  await receive(env);
  const gmail = fakeGmail({ template: templateDraft() });
  const response = await call(env, '/send', { method: 'POST', body: { to: 'ada@example.com', subject: 'Re: Website quote', text: 'Hi Ada,\n\nThanks, got the photos.' }, fetcher: gmail.fetcher });
  assert.equal((await response.json()).branded, true);
  const list = gmail.calls.find((c) => c.url.includes('/drafts?'));
  assert.equal(new URL(list.url).searchParams.get('q'), `subject:"${REPLY_TEMPLATE_SUBJECT}"`);
  const mime = sentMime(gmail);
  assert.match(mime, /multipart\/related/);
  assert.match(mime, /Content-ID: <logo1>\r\nContent-Disposition: inline/);
  assert.ok(mime.includes(LOGO.toString('base64')), 'the logo travels with the reply');
  const sentHtml = mimePart(mime, 'text/html');
  assert.ok(sentHtml.indexOf('Thanks, got the photos.') > sentHtml.indexOf('REPLY') && sentHtml.indexOf('Thanks, got the photos.') < sentHtml.indexOf('class="sig"'), 'text sits between banner and signature');
  assert.match(mimePart(mime, 'text/plain'), /Thanks, got the photos\./);

  const other = fakeGmail({ template: templateDraft('Something else') });
  await call(env, '/send', { method: 'POST', body: { to: 'ada@example.com', subject: 'Re: x', text: 'Plain please' }, fetcher: other.fetcher });
  assert.match(sentMime(other), /^To: ada@example\.com\r\nSubject: Re: x\r\nMIME-Version: 1\.0\r\nContent-Type: text\/plain/, 'only the exact draft subject is used');
});

test('a quick reply is sent and shown but the conversation still needs a reply (#251)', async () => {
  const env = configured(fakeD1(), grant);
  await receive(env);
  await call(env, thread('ada@example.com').replace('/thread', '/thread/opened'), { method: 'POST', body: {} });
  const gmail = fakeGmail();
  assert.equal((await call(env, '/send', { method: 'POST', body: { to: 'ada@example.com', subject: 'Re: Website quote', text: ackText('Ada Client', QUICK_REPLIES[0].text), ack: true }, fetcher: gmail.fetcher })).status, 200);
  const body = await (await call(env, thread('ada@example.com'))).json();
  assert.equal(body.conversation.status, 'triaged', 'Needs reply stays');
  assert.deepEqual(body.replies.map((r) => [r.kind, r.body]), [['ack', 'Hi Ada,\n\nThank you for your message. I’ve received it and will respond within one business day.']]);
});

test('new email conversations nobody opened get one automatic acknowledgment after 10 minutes (#251)', async () => {
  const db = fakeD1();
  const env = configured(db, grant);
  const t0 = new Date('2026-12-02T09:00:00Z');
  const minutes = (n) => new Date(t0.getTime() + n * 60_000);
  const mail = (address, id) => email({ from: { address, name: 'Ada Client' }, messageId: `<${id}@x>` });
  await receive(env, mail('ada@example.com', 'a'), t0);
  await receive(env, mail('opened@example.com', 'o'), t0);
  await call(env, thread('opened@example.com').replace('/thread', '/thread/opened'), { method: 'POST', body: {} });
  await receive(env, mail('spam@example.com', 's'), t0);
  await call(env, thread('spam@example.com'), { method: 'PATCH', body: { status: 'spam' } });
  await receive(env, mail('old@example.com', 'd'), new Date(t0.getTime() - 5 * 3_600_000));
  await formMessage(env, { email: 'typed@example.com', now: t0, ip: '203.0.113.22' });

  const early = fakeGmail();
  assert.equal((await syncMessengerGmail(env, minutes(5), early.fetcher)).acknowledged, undefined, 'not before 10 minutes');
  const due = fakeGmail({ template: templateDraft() });
  assert.equal((await syncMessengerGmail(env, minutes(11), due.fetcher)).acknowledged, 1, 'only the unopened, recent, non-spam email sender');
  const sends = due.calls.filter((c) => c.url.endsWith('/messages/send'));
  assert.equal(sends.length, 1);
  assert.equal(JSON.parse(sends[0].init.body).threadId, 'thread-1', 'in their Gmail thread');
  const mime = sentMime(due);
  assert.match(mime, /^To: ada@example\.com\r\nSubject: Re: Website quote\r\n/);
  assert.match(mimePart(mime, 'text/plain'), /^Hi Ada,\n\nThank you for your message\. I’ve received it and will respond within one business day\.$/);
  assert.ok(!mime.includes('typed@example.com'), 'a Contact-form address is unverified, so it is never mailed automatically');
  const ada = await (await call(env, thread('ada@example.com'))).json();
  assert.equal(ada.conversation.status, 'new', 'still New: you have not read it');
  assert.deepEqual(ada.replies.map((r) => r.kind), ['auto-ack']);

  const again = fakeGmail();
  assert.equal((await syncMessengerGmail(env, minutes(21), again.fetcher)).acknowledged, undefined, 'once per person');
  assert.ok(!again.calls.some((c) => c.url.endsWith('/messages/send')));

  const switched = configured(fakeD1(), grant);
  await receive(switched, mail('ada@example.com', 'a'), t0);
  assert.equal((await (await call(switched, '')).json()).settings.autoAck, true, 'on until you turn it off');
  assert.deepEqual((await (await call(switched, '/settings', { method: 'PUT', body: { autoAck: true } })).json()).settings, { autoAck: true });
  assert.equal((await call(switched, '/settings', { method: 'PUT', body: { autoAck: false }, headers: { ...owner, Origin: 'https://evil.example' } })).status, 403);
  assert.equal((await call(switched, '/settings', { method: 'PUT', body: { autoAck: 'no' } })).status, 422);
  assert.deepEqual((await (await call(switched, '/settings', { method: 'PUT', body: { autoAck: false } })).json()).settings, { autoAck: false });
  const manual = fakeGmail();
  assert.equal((await syncMessengerGmail(switched, minutes(11), manual.fetcher)).acknowledged, undefined, 'the Messenger switch turns it off');
  assert.ok(!manual.calls.some((c) => c.url.endsWith('/messages/send')));

  const off = configured(fakeD1(), { ...grant, MESSENGER_AUTO_ACK: 'off' });
  await receive(off, mail('ada@example.com', 'a'), t0);
  await call(off, '/settings', { method: 'PUT', body: { autoAck: true } });
  const quiet = fakeGmail();
  assert.equal((await syncMessengerGmail(off, minutes(11), quiet.fetcher)).acknowledged, undefined, 'MESSENGER_AUTO_ACK=off turns it off');
  assert.ok(!quiet.calls.some((c) => c.url.endsWith('/messages/send')));
});

test('Contact-form senders get a confirmation for their topic right away, like Capital Tax Pros (#251)', async () => {
  const db = fakeD1();
  const env = configured(db, grant);
  assert.equal(await confirmContactForm(env, { email: 'x@example.com', name: 'X', topic: 'Something else' }, new Date('2026-12-02T08:00:00Z'), fakeGmail().fetcher), false, 'only for a stored Contact-form message');
  const handed = [];
  const body = { name: 'Ada Client', email: 'ada@example.com', topic: 'A client project', message: 'Rebuild my bakery site.', consent: true, website: '', turnstileToken: 'token' };
  const post = (extra = {}, ip = '203.0.113.9') => inquiryPublicRequest(new Request(`${site}/api/inquiries`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, Origin: site }, body: JSON.stringify({ ...body, ...extra }) }), env, new Date('2026-12-02T09:00:00Z'), async () => Response.json({ success: true }), (submission) => handed.push(submission));
  assert.equal((await post()).status, 200);
  assert.equal((await post({ consent: false })).status, 422);
  assert.deepEqual(handed, [{ email: 'ada@example.com', name: 'Ada Client', topic: 'A client project' }], 'only stored submissions are confirmed');

  const gmail = fakeGmail({ template: templateDraft() });
  assert.equal(await confirmContactForm(env, handed[0], new Date('2026-12-02T09:00:05Z'), gmail.fetcher), true);
  const send = JSON.parse(gmail.calls.find((c) => c.url.endsWith('/messages/send')).init.body);
  assert.equal(send.threadId, undefined, 'it starts the thread');
  const mime = sentMime(gmail);
  assert.match(mime, /^To: ada@example\.com\r\nSubject: =\?UTF-8\?B\?[A-Za-z0-9+\/=]+\?=\r\n/, 'the em dash is encoded');
  assert.match(mime, new RegExp(`Subject: =\\?UTF-8\\?B\\?${btoa(String.fromCharCode(...new TextEncoder().encode('Thanks for reaching out, Ada — GemsForge'))).replace(/[+/=]/g, '\\$&')}\\?=`), 'not "Re:": it is the first email');
  assert.equal(formConfirmationSubject('  '), 'Thanks for reaching out — GemsForge');
  assert.equal(mimePart(mime, 'text/plain'), `Hi Ada,\n\n${FORM_CONFIRMATIONS['A client project']}`);
  assert.ok(!mime.includes('bakery'), 'their message is not repeated back');
  assert.match(mimePart(mime, 'text/html'), /REPLY[\s\S]*Thanks for telling me about your project[\s\S]*class="sig"/, 'in the Reply design');
  const thread = await (await call(env, `/thread?${new URLSearchParams({ email: 'ada@example.com' })}`)).json();
  assert.equal(thread.conversation.status, 'new', 'you still owe a reply');
  assert.deepEqual(thread.replies.map((r) => r.kind), ['auto-ack']);
  assert.equal(db.sqlite.prepare("SELECT source_thread FROM inquiries WHERE email = 'ada@example.com'").get().source_thread, 't1', 'your replies join its thread');
  for (const topic of Object.keys(FORM_CONFIRMATIONS)) assert.match(FORM_CONFIRMATIONS[topic], /two working days/);

  const again = fakeGmail();
  assert.equal(await confirmContactForm(env, handed[0], new Date('2026-12-02T15:00:00Z'), again.fetcher), false, 'once per address per day');
  assert.equal(again.calls.length, 0);
  assert.equal((await syncMessengerGmail(env, new Date('2026-12-02T09:20:00Z'), fakeGmail().fetcher)).acknowledged, undefined, 'no second, 10-minute acknowledgment');

  await call(env, '/settings', { method: 'PUT', body: { autoAck: false } });
  await formMessage(env, { email: 'lin@example.com' });
  const off = fakeGmail();
  assert.equal(await confirmContactForm(env, { email: 'lin@example.com', name: 'Lin', topic: 'Something else' }, new Date('2026-12-02T10:00:00Z'), off.fetcher), false, 'the automatic replies switch covers it');
  assert.equal(off.calls.length, 0);
  assert.equal(await confirmContactForm(configured(), handed[0]), false, 'no Gmail, no confirmation');

  const spammy = configured(fakeD1(), grant);
  await call(spammy, '/settings', { method: 'PUT', body: { autoAck: true } });
  await formMessage(spammy, { email: 'spam@example.com' });
  await call(spammy, `/thread?${new URLSearchParams({ email: 'spam@example.com' })}`, { method: 'PATCH', body: { status: 'spam' } });
  await formMessage(spammy, { email: 'spam@example.com', ip: '203.0.113.40' });
  const quiet = fakeGmail();
  assert.equal(await confirmContactForm(spammy, { email: 'spam@example.com', name: 'S', topic: 'Something else' }, new Date('2026-12-03T09:00:00Z'), quiet.fetcher), false, 'never to someone marked spam');
  assert.equal(quiet.calls.length, 0);

  const known = configured(fakeD1(), grant);
  await call(known, '/settings', { method: 'PUT', body: { autoAck: true } });
  await receive(known, email({ from: { address: 'kim@example.com', name: 'Kim Lee' }, messageId: '<k@x>' }), new Date('2026-11-20T09:00:00Z'));
  await formMessage(known, { email: 'kim@example.com', ip: '203.0.113.41' });
  const joined = fakeGmail({ template: templateDraft() });
  assert.equal(await confirmContactForm(known, { email: 'kim@example.com', name: 'Kim Lee', topic: 'A client project' }, new Date('2026-12-02T09:00:05Z'), joined.fetcher), true);
  assert.equal(JSON.parse(joined.calls.find((c) => c.url.endsWith('/messages/send')).init.body).threadId, 'thread-1', 'a known contact stays in their Gmail thread');
  assert.match(sentMime(joined), /\r\nSubject: Re: Website quote\r\n/, 'with the subject Gmail needs to keep the thread');
  assert.match(FORM_CONFIRMATIONS['A client project'], /https:\/\/calendar\.app\.google\//, 'the booking link works without the signature button');

  // Your replies to a Contact-form sender stay in the thread the confirmation started.
  const started = await (await call(env, `/thread?${new URLSearchParams({ email: 'ada@example.com' })}`)).json();
  assert.equal(started.conversation.replySubject, 'Re: Thanks for reaching out, Ada — GemsForge', 'the subject Gmail needs to keep the thread');
  const fresh = configured(fakeD1(), grant);
  await formMessage(fresh, { email: 'new@example.com' });
  assert.equal((await (await call(fresh, `/thread?${new URLSearchParams({ email: 'new@example.com' })}`)).json()).conversation.replySubject, null, 'no thread yet');

  // A visitor-typed name is only used when it looks like a name.
  const linky = configured(fakeD1(), grant);
  await formMessage(linky, { email: 'victim@example.com', name: 'evil-login.example/verify Now' });
  const phish = fakeGmail({ template: templateDraft() });
  assert.equal(await confirmContactForm(linky, { email: 'victim@example.com', name: 'evil-login.example/verify Now', topic: 'Something else' }, new Date('2026-12-02T09:00:05Z'), phish.fetcher), true);
  const phishMime = sentMime(phish);
  assert.ok(!phishMime.includes('evil-login'), 'no link from the name field reaches the email');
  assert.match(mimePart(phishMime, 'text/plain'), /^Hi there,/);
  assert.equal(formConfirmationSubject('José Álvarez'), 'Thanks for reaching out, José — GemsForge');
  assert.equal(formConfirmationSubject("O'Neil"), "Thanks for reaching out, O'Neil — GemsForge");

  const capped = configured(fakeD1(), grant);
  await call(capped, '/settings', { method: 'PUT', body: { autoAck: true } });
  await formMessage(capped, { email: 'new@example.com' });
  const insert = capped.INQUIRIES_DB.sqlite.prepare("INSERT INTO messenger_replies (inquiry_id, at, kind) VALUES ((SELECT id FROM inquiries), ?, 'auto-ack')");
  for (let i = 0; i < FORM_CONFIRMATION_LIMITS.perDay; i += 1) insert.run('2026-12-02T08:00:00.000Z');
  capped.INQUIRIES_DB.sqlite.prepare("UPDATE inquiries SET email = 'other@example.com'").run();
  await formMessage(capped, { email: 'new@example.com', ip: '203.0.113.30' });
  assert.equal(await confirmContactForm(capped, { email: 'new@example.com', name: 'New', topic: 'Something else' }, new Date('2026-12-02T09:00:00Z'), fakeGmail().fetcher), false, 'a daily cap stops the form being used to mail lists of strangers');
});

test('old mail labelled now keeps its Gmail date, so it is never acknowledged and earlier replies are found (#251)', async () => {
  const db = fakeD1();
  const env = configured(db, grant);
  const now = new Date('2026-12-20T09:00:00Z');
  await call(env, '/settings', { method: 'PUT', body: { autoAck: true } });
  // The fake Gmail dates every message 2026-12-02 12:00, weeks before this sync.
  const gmail = fakeGmail({ small: [{ id: 'g1', threadId: 't1' }], raw: { g1: rawEmail('Ada Client <ada@example.com>', 'Quote', 'Old question', 'one') } });
  assert.equal((await syncMessengerGmail(env, now, gmail.fetcher)).stored, 1);
  assert.equal(db.sqlite.prepare('SELECT created_at FROM inquiries').get().created_at, '2026-12-02T12:00:00.000Z', 'received time, not sync time');
  const search = gmail.calls.find((c) => c.url.includes('in%3Asent'));
  assert.equal(new URL(search.url).searchParams.get('q'), `in:sent to:ada@example.com after:${Date.parse('2026-12-02T12:00:00Z') / 1000}`, 'a reply sent before the sync still counts');
  const later = fakeGmail();
  assert.equal((await syncMessengerGmail(env, new Date(now.getTime() + 15 * 60_000), later.fetcher)).acknowledged, undefined, 'a backlog is never acknowledged');
});

test('deleting one of their messages keeps your replies in the thread (#251)', async () => {
  const db = fakeD1();
  const env = configured(db, grant);
  await formMessage(env);
  await receive(env);
  await call(env, '/send', { method: 'POST', body: { to: 'ada@example.com', subject: 'Re: x', text: 'Thanks!' }, fetcher: fakeGmail().fetcher });
  const latest = db.sqlite.prepare("SELECT id FROM inquiries ORDER BY created_at DESC LIMIT 1").get().id;
  const del = new Request(`${site}/api/owner/inquiries/${latest}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json', ...owner }, body: '{}' });
  assert.equal((await inquiryOwnerRequest(del, env)).status, 200);
  const body = await (await call(env, thread('ada@example.com'))).json();
  assert.deepEqual(body.replies.map((r) => r.body), ['Thanks!'], 'moved to the remaining message');
  assert.equal(body.replies[0].inquiryId, body.messages[0].id);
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
  assert.equal((await receive(env, email({ messageId: '<next-day@x>' }), later)).outcome.stored, true);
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

test('review fixes: a refused acknowledgment does not stop the sync, found acks keep their kind, odd image names are safe (#251)', async () => {
  const db = fakeD1();
  const env = configured(db, grant);
  const t0 = new Date('2026-12-02T09:00:00Z');
  await receive(env, email({ from: { address: 'ada@example.com', name: 'Ada Client' }, messageId: '<r1@x>' }), t0);
  await call(env, '/settings', { method: 'PUT', body: { autoAck: true } });
  const refused = fakeGmail({ sendError: true });
  const result = await syncMessengerGmail(env, new Date(t0.getTime() + 11 * 60_000), refused.fetcher);
  assert.equal(result.acknowledged, undefined, 'Gmail refused, so nothing is counted as sent');
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM messenger_replies').get().n, 0, 'and nothing is stored, so the next run tries again');

  const bad = configured(fakeD1(), grant);
  await receive(bad, email({ from: { address: 'bad@example.com', name: 'Bad' }, messageId: '<b1@x>' }), t0);
  await receive(bad, email({ from: { address: 'ok@example.com', name: 'Ok' }, messageId: '<o1@x>' }), new Date(t0.getTime() + 60_000));
  const oneRefused = fakeGmail({ sendError: (mime) => (mime.includes('To: bad@example.com') ? 400 : 0) });
  assert.equal((await syncMessengerGmail(bad, new Date(t0.getTime() + 12 * 60_000), oneRefused.fetcher)).acknowledged, 1, 'an address Gmail refuses is skipped; the others still get theirs');

  assert.equal(ackKind('Hi Ada,\n\nThank you for your message. I’ve received it and will respond within one business day.'), 'auto-ack');
  assert.equal(ackKind('Hi Ada,\n\nThank you for your message. I’ll respond by the end of the day.'), 'ack');
  assert.equal(ackKind('Hi Ada,\n\nHere is the quote you asked for. Thank you for your message. I’ve received it and will respond within one business day.'), 'reply', 'a real reply that quotes an ack line is still a reply');

  const mime = templateReplyMime({ to: 'ada@example.com', subject: 'Re: Quote', text: 'Hi', html: '<p>Hi</p>', inline: [{ contentId: '<logo1>', mimeType: 'image/png', filename: 'logo-é✨.png', content: new Uint8Array([1, 2, 3]) }] }, 'fixed');
  assert.match(mime, /filename="logo-__\.png"/, 'non-ASCII names are replaced, so the message still builds');
});
