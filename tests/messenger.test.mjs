/**
 * The Studio Messenger (#251) on the shared `@gemsforge/messenger` (#543):
 * owner-only access, conversations per sender, automatic statuses, replies
 * from Gmail in the owner's Reply design, templates, the trash, the Gmail
 * channel (label sync, parsing, automated-mail skip, de-duplication, rate
 * limit, large mail), automatic replies, Gmail drafts and the Templates
 * prefill. Gmail and Google sign-in are stood in for by a fake fetcher, D1 by
 * Node's built-in SQLite with the real migrations, and the clock by a set one.
 * The storage itself is tested in tests/messenger-store.test.mjs.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test, { mock } from 'node:test';
import { inquiryPublicRequest, purgeExpiredInquiries } from '../lib/inquiry-server.ts';
import { messengerOwnerRequest } from '../lib/messenger-server.ts';
import { MESSENGER_GOOGLE_SCOPES, connectGmail } from '../lib/messenger-gmail.ts';
import { ackKind, cleanUpInbox, confirmContactForm, replyText, storeInboundEmail, syncMessengerGmail } from '../lib/messenger-jobs.ts';
import { studioMessenger } from '../lib/messenger.ts';
import { REPLY_TEMPLATE_SUBJECT, emailMime, replyDesign } from '../lib/messenger-reply-template.ts';
import { DEFAULT_EMAIL_FIELDS } from '../lib/email-templates.ts';
import { MESSENGER_CRON as DEPLOY_MESSENGER_CRON, cronsFor } from '../scripts/deploy-target.mjs';
import { isOwnTarball } from '../scripts/sync-gemsforge-ui.mjs';
import { MESSENGER_SCOPES } from '../scripts/google-consent.mjs';
import {
  EMAIL_RATE_LIMIT, FORM_CONFIRMATIONS, FORM_CONFIRMATION_LIMITS, MESSENGER_CRON, QUICK_REPLIES, formConfirmationSubject, inboundEmailRecord, isAutomatedEmail, templatePrefill, templateReplyUrl,
} from '../lib/messenger-content.ts';
import { LIMITS, REPLY_FROM } from '../lib/inquiry-content.ts';
import { STUDIO_TOOLS } from '../lib/studio-tools.ts';
import { fakeD1 } from './fake-d1.mjs';

const site = 'https://www.gemsforge.com';
const owner = { 'oai-authenticated-user-id': 'owner', 'oai-authenticated-user-email': 'diamondbrown79@gmail.com', Origin: site };
const other = { 'oai-authenticated-user-id': 'other', 'oai-authenticated-user-email': 'other@example.com', Origin: site };
const evil = { ...owner, Origin: 'https://evil.example' };

mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-02T09:00:00Z') });
/** Sets the clock, which the shared messenger reads too, and returns the time. */
const at = (time) => { const date = new Date(time); mock.timers.setTime(date.getTime()); return date; };

const configured = (db = fakeD1(), extra = {}) => ({ INQUIRIES_DB: db, TURNSTILE_SITE_KEY: '0x4AAAAAAAtestkey', TURNSTILE_SECRET_KEY: 'test-secret', INQUIRY_HASH_SALT: 'test-salt', ...extra });

/** A Contact form message through the real public handler. */
async function formMessage(env, { name = 'Ada Client', email = 'ada@example.com', message = 'I would like a small site rebuilt.', now = '2026-12-01T10:00:00Z', ip = '203.0.113.9' } = {}) {
  const body = { name, email, topic: 'A client project', message, consent: true, website: '', turnstileToken: 'token' };
  const request = new Request(`${site}/api/inquiries`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, Origin: site }, body: JSON.stringify(body) });
  const response = await inquiryPublicRequest(request, env, at(now), async () => Response.json({ success: true }));
  assert.equal(response.status, 200);
}

const email = (overrides = {}) => ({
  headers: [], from: { address: 'Ada@Example.com', name: 'Ada Client' }, subject: 'Re: Website quote',
  text: 'Here are the photos you asked for.', attachments: [], ...overrides,
});
/** Stores one parsed email the way the Gmail sync does. */
async function receive(env, parsed = email(), { now = '2026-12-02T09:00:00Z', ref = 'abc' } = {}) {
  const date = at(now);
  return storeInboundEmail(studioMessenger(env, env.INQUIRIES_DB, connectGmail(env)), env.INQUIRIES_DB, env, parsed, { ref: `gmail:${ref}`, thread: 'thread-1' }, date);
}
const from = (address, name = 'Ada Client') => email({ from: { address, name } });
const sync = (env, now, gmail, parse) => syncMessengerGmail(env, at(now), gmail.fetcher, parse);
const confirm = (env, submission, now, gmail) => confirmContactForm(env, submission, at(now), gmail.fetcher);

const grant = { GOOGLE_CLIENT_ID: 'client', GOOGLE_CLIENT_SECRET: 'secret', MESSENGER_GOOGLE_REFRESH_TOKEN: 'refresh' };
const b64url = (text) => Buffer.from(text).toString('base64url');
/** A fake Google: token exchange, labels, searches, messages, and drafts. Records every request. */
function fakeGmail({ small = [], large = [], sent = {}, raw = {}, meta = {}, labelName = 'Messenger', tokenError, sendError, designError, template } = {}) {
  const calls = [];
  let sentCount = 0;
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
    if (path.startsWith('/drafts?') && designError) return new Response('busy', { status: 503 });
    if (path.startsWith('/drafts?')) return Response.json(template ? { drafts: [{ id: 'tpl' }] } : {});
    if (path === '/drafts/tpl?format=raw') return Response.json({ id: 'tpl', message: { raw: b64url(template) } });
    if (path === '/messages/send' && init.method === 'POST') {
      // sendError: true is a 429 for every send; a function picks a status per raw message (or none).
      const status = typeof sendError === 'function' ? sendError(Buffer.from(JSON.parse(init.body).raw, 'base64url').toString()) : (sendError ? 429 : 0);
      return status ? new Response('refused', { status }) : Response.json({ id: `sent-${++sentCount}`, threadId: 't1' });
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

const sends = (gmail) => gmail.calls.filter((c) => c.url.endsWith('/messages/send'));
const readsOnly = (gmail) => gmail.calls.every((c) => !c.init.method || c.init.method === 'GET' || c.url.includes('oauth2'));

/** One request to the owner API. */
function call(env, path = '/conversations', { method = 'GET', body, headers = owner, gmail = fakeGmail() } = {}) {
  const request = new Request(`${site}/api/owner/messenger${path}`, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  return messengerOwnerRequest(request, env, gmail.fetcher);
}
const json = async (response) => { const body = await (await response).json(); assert.equal(body.error, undefined, body.error); return body; };
const one = (address, action = '') => `/conversations/${encodeURIComponent(`email:${address}`)}${action}`;
const detail = (env, address) => json(call(env, one(address)));
const list = async (env, query = '') => (await json(call(env, `/conversations${query}`))).conversations;
const setStatus = (env, address, status) => call(env, one(address, '/status'), { method: 'PATCH', body: { status } });
const reply = (env, address, body, gmail) => call(env, one(address, '/replies'), { method: 'POST', body, gmail });
const open = (env, address, headers) => call(env, one(address, '/open'), { method: 'POST', body: {}, headers });
const replies = (body) => body.timeline.filter((item) => item.type === 'reply');
const autoAck = (env, on, headers) => call(env, '/settings', { method: 'PUT', body: { autoAck: on }, headers });

test('only the owner can read or change conversations, and every response is private', async () => {
  const env = configured();
  await formMessage(env);
  for (const [path, options] of [
    ['/conversations'], [one('ada@example.com')], [one('ada@example.com', '/status'), { method: 'PATCH', body: { status: 'closed' } }],
    [one('ada@example.com', '/replies'), { method: 'POST', body: { text: 'Hi' } }], [one('ada@example.com', '/trash'), { method: 'POST', body: {} }],
    ['/templates'], ['/settings'], ['/trash', { method: 'DELETE' }],
  ]) {
    const anonymous = await call(env, path, { ...options, headers: { Origin: site } });
    assert.equal(anonymous.status, 401, path);
    assert.equal(anonymous.headers.get('Cache-Control'), 'private, no-store');
    const stranger = await call(env, path, { ...options, headers: other });
    assert.equal(stranger.status, 403, path);
    assert.ok(!(await stranger.text()).includes('Ada'), 'no content leaks in the refusal');
  }
  const ok = await call(env);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('Cache-Control'), 'private, no-store');
  const missing = await call({});
  assert.equal(missing.status, 503, 'no database means a setup message, not an error');
  assert.equal((await missing.json()).setup, true);
  assert.equal((await call(env, '/nothing')).status, 404);
});

test('form and email messages from one address form one conversation with a merged timeline', async () => {
  const env = configured();
  await formMessage(env);
  assert.deepEqual(await receive(env), { stored: true });
  await formMessage(env, { email: 'grace@example.com', now: '2026-12-01T12:00:00Z', ip: '198.51.100.4' });

  const answer = await json(call(env));
  assert.deepEqual(answer.conversations.map((c) => c.email), ['ada@example.com', 'grace@example.com'], 'latest activity first');
  const ada = answer.conversations[0];
  assert.equal(ada.messageCount, 2);
  assert.equal(ada.newCount, 2);
  assert.equal(ada.status, 'new');
  assert.deepEqual([...ada.channels].sort(), ['email', 'site-contact']);
  assert.equal(ada.topic, 'Re: Website quote', 'the row shows the latest message');
  assert.equal(ada.waitingSince, '2026-12-01T10:00:00.000Z', 'waiting counts from the oldest new message');
  assert.equal(answer.counts.new, 2);

  const { timeline } = await detail(env, 'ada@example.com');
  assert.deepEqual(timeline.map((item) => [item.type, item.channel]), [['message', 'site-contact'], ['message', 'email']], 'received events are shown by the message itself');
  assert.equal((await call(env, one('nobody@example.com'))).status, 404);
  assert.equal((await call(env, '/conversations/not-an-address')).status, 404);
});

test('filters by channel, status, and search; spam stays hidden by default', async () => {
  const env = configured();
  await formMessage(env);
  await receive(env, { ...from('lin@example.com', 'Lin'), text: 'Invoice question about hosting' }, { ref: 'l' });
  await receive(env, from('spam@example.com', 'Spam'), { ref: 's', now: '2026-12-02T09:30:00Z' });
  await setStatus(env, 'spam@example.com', 'spam');

  const emails = async (query) => (await list(env, query)).map((c) => c.email);
  assert.deepEqual(await emails(''), ['lin@example.com', 'ada@example.com'], 'spam is hidden unless chosen');
  assert.deepEqual(await emails('?status=all'), ['spam@example.com', 'lin@example.com', 'ada@example.com']);
  assert.deepEqual(await emails('?status=spam'), ['spam@example.com']);
  assert.deepEqual(await emails('?channel=site-contact'), ['ada@example.com']);
  assert.deepEqual(await emails('?q=hosting'), ['lin@example.com'], 'search reads every message');
  assert.deepEqual(await emails('?q=100%25'), [], 'LIKE wildcards match literally');
});

test('the list pages through every conversation once (#208 review)', async () => {
  const env = configured();
  const start = Date.parse('2026-12-01T00:00:00Z');
  for (let i = 0; i < 230; i += 1) await formMessage(env, { email: `client-${i}@example.com`, ip: `198.51.${i}.1`, now: start + (i % 60) * 60_000 });
  const seen = [];
  let cursor = '';
  let pages = 0;
  do {
    const page = await json(call(env, `/conversations?cursor=${encodeURIComponent(cursor)}`));
    seen.push(...page.conversations.map((c) => c.email));
    cursor = page.nextCursor;
    pages += 1;
  } while (cursor && pages < 10);
  assert.deepEqual([pages, seen.length, new Set(seen).size], [3, 230, 230], 'none skipped or repeated, even with equal times');
  assert.equal((await call(env, '/conversations?cursor=junk')).status, 422);
});

test('a whole-conversation status change updates every message and records one history line', async () => {
  const env = configured();
  await formMessage(env);
  await receive(env);
  const change = (status, headers) => call(env, one('ada@example.com', '/status'), { method: 'PATCH', body: { status }, headers });
  assert.equal((await change('closed', evil)).status, 403, 'owner writes must be same-origin');
  assert.equal((await change('done')).status, 422);
  assert.equal((await change('waiting')).status, 422, 'Waiting on them is retired');
  assert.equal((await change('replied')).status, 200);
  const rows = env.INQUIRIES_DB.sqlite.prepare('SELECT status FROM inquiries').all();
  assert.deepEqual(rows.map((row) => row.status), ['replied', 'replied']);
  const { conversation, timeline } = await detail(env, 'ada@example.com');
  assert.equal(conversation.status, 'replied');
  assert.equal(timeline.filter((item) => item.kind === 'status').length, 1);
});

test('notes and the next action are kept with the conversation', async () => {
  const env = configured();
  await formMessage(env);
  assert.equal((await call(env, one('ada@example.com', '/notes'), { method: 'POST', body: { text: 'Referred by a past client' } })).status, 201);
  assert.equal((await call(env, one('ada@example.com', '/next-action'), { method: 'PUT', body: { text: 'Send a quote by Friday' } })).status, 200);
  assert.equal((await call(env, one('ada@example.com', '/notes'), { method: 'POST', body: { text: 'x' }, headers: evil })).status, 403);
  const { conversation, timeline } = await detail(env, 'ada@example.com');
  assert.equal(conversation.nextAction, 'Send a quote by Friday');
  assert.deepEqual(timeline.filter((item) => item.type === 'event').map((item) => [item.kind, item.text]), [['note', 'Referred by a past client'], ['next-action', 'Send a quote by Friday']]);
});

test('a reply can be saved as a Gmail draft in their thread; it sends nothing and the history links to it', async () => {
  const env = configured(fakeD1(), grant);
  await receive(env);
  const gmail = fakeGmail({ template: templateDraft() });
  const answer = await call(env, one('ada@example.com', '/drafts'), { method: 'POST', body: { text: 'Hi Ada, a first thought.' }, gmail });
  assert.equal(answer.status, 201);
  const saved = JSON.parse(gmail.calls.find((c) => c.url.endsWith('/drafts')).init.body).message;
  assert.equal(saved.threadId, 'thread-1');
  assert.match(Buffer.from(saved.raw, 'base64url').toString(), /Content-ID: <logo1>/, 'in the Reply design');
  assert.equal(sends(gmail).length, 0);
  const { conversation, timeline } = await detail(env, 'ada@example.com');
  assert.notEqual(conversation.status, 'replied', 'a draft is not a reply');
  const draft = timeline.find((item) => item.kind === 'draft');
  assert.match(draft.text, /^https:\/\/mail\.google\.com\/mail\/\?authuser=.*#drafts\?compose=msg-77$/);
});

test('the Gmail sync stores new labelled mail once and never changes the mailbox', async () => {
  const db = fakeD1();
  const env = configured(db, grant);
  const gmail = fakeGmail({
    small: [{ id: 'g2', threadId: 't2' }, { id: 'g1', threadId: 't1' }],
    raw: { g1: rawEmail('Ada Client <ada@example.com>', 'Website quote', 'Can you rebuild my bakery site?', 'one'), g2: rawEmail('Ada Client <ada@example.com>', 'Re: Website quote', 'Here are the photos.', 'two') },
  });
  assert.deepEqual(await sync(env, '2026-12-02T09:00:00Z', gmail), { stored: 2, skipped: {} });
  const rows = db.sqlite.prepare('SELECT * FROM inquiries ORDER BY rowid').all();
  assert.deepEqual(rows.map((r) => [r.source_ref, r.source_thread, r.channel, r.email]), [['gmail:g1', 't1', 'email', 'ada@example.com'], ['gmail:g2', 't2', 'email', 'ada@example.com']], 'oldest first');
  assert.equal(rows[0].message, 'Can you rebuild my bakery site?');
  assert.equal(rows[0].consent_version, 'email');
  const search = gmail.calls.find((c) => c.url.includes('/messages?'));
  assert.equal(new URL(search.url).searchParams.get('labelIds'), 'Label_9');
  assert.match(new URL(search.url).searchParams.get('q'), /-from:me newer_than:30d smaller:1M/);
  assert.ok(readsOnly(gmail), 'the sync only reads Gmail');

  const again = fakeGmail({ small: [{ id: 'g2', threadId: 't2' }, { id: 'g1', threadId: 't1' }] });
  assert.deepEqual(await sync(env, '2026-12-02T09:05:00Z', again), { stored: 0, skipped: {} });
  assert.ok(!again.calls.some((c) => c.url.includes('format=raw')), 'stored messages are not fetched again');
});

test('mail deleted for good is not fetched again', async () => {
  const env = configured(fakeD1(), grant);
  const mailbox = () => fakeGmail({ small: [{ id: 'g1', threadId: 't1' }], raw: { g1: rawEmail('Ada <ada@example.com>', 'Quote', 'Hello', 'one') } });
  assert.equal((await sync(env, '2026-12-02T13:00:00Z', mailbox())).stored, 1);
  assert.equal((await call(env, one('ada@example.com', '/trash'), { method: 'POST', body: {} })).status, 200);
  assert.equal((await call(env, '/trash', { method: 'DELETE' })).status, 200);
  const again = mailbox();
  assert.deepEqual(await sync(env, '2026-12-02T13:10:00Z', again), { stored: 0, skipped: {} });
  assert.ok(!again.calls.some((c) => c.url.includes('format=raw')));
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
  const response = await call(env, '/draft', { method: 'POST', body: { to: 'Ada@example.com', fields }, gmail });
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
  assert.deepEqual(events.map((e) => e.detail), [body.openUrl], 'the history links to the draft');

  assert.equal((await call(env, '/draft', { method: 'POST', body: { to: 'ada@example.com', fields: { ...fields, firstName: 1 } }, gmail })).status, 422, 'fields must match the template');
  assert.equal((await call(env, '/draft', { method: 'POST', body: { to: 'ada@example.com', fields: DEFAULT_EMAIL_FIELDS }, gmail })).status, 422, 'example rows block a draft');
  assert.equal((await call(env, '/draft', { method: 'POST', body: { to: 'x', fields }, gmail })).status, 422);
  assert.equal((await call(configured(), '/draft', { method: 'POST', body: { to: 'ada@example.com', fields } })).status, 503, 'no grant, no draft');
  assert.equal((await call(env, '/draft', { method: 'POST', body: { to: 'ada@example.com', fields }, headers: other, gmail })).status, 403);
  assert.equal((await call(env, '/draft', { method: 'POST', body: { to: 'ada@example.com', fields }, headers: evil, gmail })).status, 403);
  assert.match(emailMime({ to: 'a@example.com', subject: 'Café plans', text: 'é', html: '<p>é</p>' }, 'b'), /Subject: =\?UTF-8\?B\?/);
});

test('statuses run themselves: opening makes Needs reply, a new message makes New, spam stays spam (#251)', async () => {
  const env = configured();
  await formMessage(env);
  const first = async () => (await list(env))[0];
  assert.equal((await first()).status, 'new');
  assert.equal((await open(env, 'ada@example.com', evil)).status, 403);
  assert.equal((await open(env, 'ada@example.com')).status, 200);
  assert.equal((await first()).status, 'needs-reply');
  assert.equal((await first()).waitingSince, '2026-12-01T10:00:00.000Z', 'Needs reply still counts how long they have waited');
  await open(env, 'ada@example.com');
  assert.equal((await detail(env, 'ada@example.com')).timeline.filter((item) => item.kind === 'status').length, 1, 'opening again changes nothing');

  await setStatus(env, 'ada@example.com', 'closed');
  await receive(env);
  assert.equal((await first()).status, 'new', 'a message after Closed reopens the conversation as New');

  await setStatus(env, 'ada@example.com', 'spam');
  await formMessage(env, { now: '2026-12-03T10:00:00Z', ip: '203.0.113.10' });
  assert.deepEqual((await list(env, '?status=spam')).map((c) => [c.email, c.status, c.messageCount]), [['ada@example.com', 'spam', 3]], 'later messages from a spam sender stay spam');
});

test('Send replies from your Gmail in their thread, stores the reply, and marks Replied (#251)', async () => {
  const db = fakeD1();
  const env = configured(db, grant);
  await receive(env);
  const gmail = fakeGmail();
  const words = { text: 'Hi Ada,\n\nThanks, got the photos.\n' };
  for (const headers of [other, evil]) assert.equal((await call(env, one('ada@example.com', '/replies'), { method: 'POST', body: words, headers, gmail })).status, 403);
  assert.equal((await reply(env, 'ada@example.com', { text: '  ' }, gmail)).status, 422);
  assert.equal((await reply(env, 'stranger@example.com', words, gmail)).status, 404, 'only existing conversations');
  const unconnected = configured();
  await receive(unconnected);
  assert.equal((await reply(unconnected, 'ada@example.com', words)).status, 409, 'no grant, no sending');
  assert.equal((await detail(unconnected, 'ada@example.com')).emailConnected, false);
  assert.equal(sends(gmail).length, 0, 'refused requests send nothing');

  assert.equal((await reply(env, 'ada@example.com', words, gmail)).status, 201);
  assert.equal(JSON.parse(sends(gmail)[0].init.body).threadId, 'thread-1', 'joins their Gmail thread');
  const mime = sentMime(gmail);
  assert.match(mime, /^To: ada@example\.com\r\nSubject: Re: Website quote\r\n/);
  assert.equal(mimePart(mime, 'text/plain'), 'Hi Ada,\n\nThanks, got the photos.');
  const body = await detail(env, 'ada@example.com');
  assert.equal(body.conversation.status, 'replied');
  assert.deepEqual(replies(body).map((r) => [r.subject, r.text]), [['Re: Website quote', 'Hi Ada,\n\nThanks, got the photos.']]);
  assert.deepEqual(body.timeline.map((item) => item.type), ['message', 'reply', 'event']);
  assert.equal(db.sqlite.prepare('SELECT source_ref FROM messenger_replies').get().source_ref, 'gmail:sent-1', 'the sync will not add it twice');

  const quiet = mock.method(console, 'error', () => {});
  const failed = await reply(env, 'ada@example.com', words, fakeGmail({ sendError: true }));
  quiet.mock.restore();
  assert.equal(failed.status, 502);
  assert.match((await failed.json()).error, /wasn’t sent/);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM messenger_replies').get().n, 1, 'a failed send stores nothing');
});

test('a Contact-form conversation keeps the Gmail thread its first reply starts (#251)', async () => {
  const env = configured(fakeD1(), grant);
  await formMessage(env);
  const first = fakeGmail();
  assert.equal((await reply(env, 'ada@example.com', { text: 'Hi Ada, happy to help.' }, first)).status, 201);
  assert.equal(JSON.parse(sends(first)[0].init.body).threadId, undefined, 'the first reply starts a thread');
  await formMessage(env, { message: 'One more question about hosting.', now: '2026-12-02T10:00:00Z', ip: '203.0.113.10' });
  const second = fakeGmail();
  assert.equal((await reply(env, 'ada@example.com', { text: 'Hosting is included.' }, second)).status, 201);
  assert.equal(JSON.parse(sends(second)[0].init.body).threadId, 't1', 'later replies join it, even after another form message');
});

test('the Gmail sync finds replies you sent from Gmail and marks those conversations Replied (#251)', async () => {
  const env = configured(fakeD1(), grant);
  await formMessage(env, { email: 'lin@example.com' });
  await receive(env);
  await setStatus(env, 'lin@example.com', 'closed');
  const gmail = fakeGmail({
    sent: { 'ada@example.com': [{ id: 's1', threadId: 'thread-1' }] },
    raw: { s1: rawEmail('Diamond <owner@example.com>', 'Re: Website quote', 'Lovely, thank you!\r\n\r\nOn Tue, Ada Client wrote:\r\n> Here are the photos', 's1') },
  });
  assert.equal((await sync(env, '2026-12-02T13:00:00Z', gmail)).replies, 1);
  const search = gmail.calls.find((c) => c.url.includes('in%3Asent'));
  assert.equal(new URL(search.url).searchParams.get('q'), `in:sent to:ada@example.com after:${Date.parse('2026-12-02T09:00:00Z') / 1000}`, 'only mail after their latest message');
  assert.ok(!gmail.calls.some((c) => c.url.includes('to%3Alin')), 'closed conversations are not checked');
  const body = await detail(env, 'ada@example.com');
  assert.equal(body.conversation.status, 'replied');
  assert.deepEqual(replies(body).map((r) => [r.text, r.at]), [['Lovely, thank you!', '2026-12-02T12:00:00.000Z']], 'quoted mail is dropped; Gmail time is kept');
  assert.ok(readsOnly(gmail), 'the sync only reads Gmail');
  assert.equal((await sync(env, '2026-12-02T13:10:00Z', gmail)).replies, undefined, 'a reply is stored once');
  assert.equal(replyText('Yes!\n\nOn Mon, Dec 1, 2026 at 9:00 AM Ada\n<ada@example.com> wrote:\n> hi'), 'Yes!');
  assert.equal(replyText('On the call you said what I wrote:\n- logo\n- photos'), 'On the call you said what I wrote:\n- logo\n- photos', 'your own words are kept unless quoted mail follows');
});

test('replies use the Reply design from Gmail drafts: text in the gap, logo kept inline (#251)', async () => {
  const html = '<h1>REPLY</h1></td></tr><tr><td style="x">\r\n<br><br><table class="sig"></table>';
  assert.equal(replyDesign(html), '<h1>REPLY</h1></td></tr><tr><td style="x">{{message}}<br><table class="sig"></table>');
  assert.equal(replyDesign('<div>[MESSAGE]</div><h1>x</h1>'), '<div>{{message}}</div><h1>x</h1>', '[MESSAGE] wins when present');
  assert.equal(replyDesign('<p>no banner</p>'), null, 'no place for the text means no design');

  const env = configured(fakeD1(), grant);
  await receive(env);
  const gmail = fakeGmail({ template: templateDraft() });
  assert.equal((await reply(env, 'ada@example.com', { text: 'Hi Ada,\n\nThanks <b>!</b> Fee $$50, see $& and $`' }, gmail)).status, 201);
  const search = gmail.calls.find((c) => c.url.includes('/drafts?'));
  assert.equal(new URL(search.url).searchParams.get('q'), `subject:"${REPLY_TEMPLATE_SUBJECT}"`);
  assert.equal(gmail.calls.filter((c) => c.url.includes('/drafts')).length, 2, 'the design is read once per send');
  const mime = sentMime(gmail);
  assert.match(mime, /multipart\/related/);
  assert.match(mime, /Content-ID: <logo1>\r\nContent-Disposition: inline/);
  assert.ok(mime.includes(LOGO.toString('base64')), 'the logo travels with the reply');
  const sentHtml = mimePart(mime, 'text/html');
  const words = sentHtml.indexOf('Thanks &lt;b&gt;!&lt;/b&gt; Fee $$50, see $&amp; and $`');
  assert.ok(words > sentHtml.indexOf('REPLY') && words < sentHtml.indexOf('cid:logo1'), 'escaped, literal text sits between banner and signature');
  assert.ok(!sentHtml.includes('{{'), 'no marker is left');

  const other = fakeGmail({ template: templateDraft('Something else') });
  await reply(env, 'ada@example.com', { text: 'Plain please' }, other);
  const plain = sentMime(other);
  assert.match(plain, /^To: ada@example\.com\r\nSubject: Re: Website quote\r\nMIME-Version: 1\.0\r\nContent-Type: multipart\/alternative/, 'only the exact draft subject is used');
  assert.ok(!mimePart(plain, 'text/html').includes('REPLY'));

  const quiet = mock.method(console, 'warn', () => {});
  const unreadable = fakeGmail({ designError: true });
  assert.equal((await reply(env, 'ada@example.com', { text: 'Still goes out' }, unreadable)).status, 201, 'a design that can’t be read never blocks your reply');
  quiet.mock.restore();
  assert.equal(mimePart(sentMime(unreadable), 'text/plain'), 'Still goes out');
});

test('a quick reply is checked, sent and shown but the conversation still needs a reply (#251)', async () => {
  const env = configured(fakeD1(), grant);
  await receive(env);
  await open(env, 'ada@example.com');
  assert.deepEqual((await detail(env, 'ada@example.com')).quickReplies, QUICK_REPLIES.map(({ id, label }) => ({ id, label })));
  const gmail = fakeGmail();
  assert.equal((await reply(env, 'ada@example.com', { quickReply: 'received' }, gmail)).status, 409, 'not before it was shown');
  const { preview, text } = await json(call(env, one('ada@example.com', '/preview'), { method: 'POST', body: { quickReply: 'received' }, gmail }));
  assert.equal(text, 'Hi Ada,\n\nThank you for your message. I’ve received it and will respond within one business day.');
  assert.equal((await reply(env, 'ada@example.com', { quickReply: 'received', preview }, gmail)).status, 201);
  const body = await detail(env, 'ada@example.com');
  assert.equal(body.conversation.status, 'needs-reply', 'Needs reply stays');
  assert.deepEqual(replies(body).map((r) => [r.kind, r.text]), [['ack', text]]);
});

test('custom templates are saved, checked and sent in the Reply design (#543)', async () => {
  const env = configured(fakeD1(), grant);
  await receive(env);
  const gmail = fakeGmail({ template: templateDraft() });
  const body = { name: 'Quote ready', subject: 'Your quote', body: 'Hi {{first_name}},\n\nYour quote is ready.', format: 'text' };
  assert.equal((await call(env, '/templates', { method: 'POST', body, headers: evil })).status, 403);
  assert.equal((await call(env, '/templates', { method: 'POST', body })).status, 201);
  const { templates } = await json(call(env, '/templates'));
  assert.equal(templates[0].status, 'off', 'a new template waits until you turn it on');
  assert.equal((await call(env, `/templates/${templates[0].id}`, { method: 'PATCH', body: { status: 'on' } })).status, 200);
  assert.deepEqual(templates.map((t) => t.name), ['Quote ready']);
  const { preview } = await json(call(env, one('ada@example.com', '/preview'), { method: 'POST', body: { template: templates[0].id }, gmail }));
  assert.equal((await reply(env, 'ada@example.com', { template: templates[0].id, preview }, gmail)).status, 201);
  assert.equal(mimePart(sentMime(gmail), 'text/plain'), 'Hi Ada,\n\nYour quote is ready.');
  assert.match(mimePart(sentMime(gmail), 'text/html'), /REPLY[\s\S]*Your quote is ready[\s\S]*cid:logo1/);
  const test = fakeGmail();
  assert.equal((await call(env, '/templates/test', { method: 'POST', body, gmail: test })).status, 201);
  assert.match(sentMime(test), new RegExp(`^To: ${REPLY_FROM.replace('.', '\\.')}\r\n`), 'a test goes only to you');
  assert.equal(replies(await detail(env, 'ada@example.com')).length, 1, 'a test is not part of a conversation');
});

test('new email conversations nobody opened get one automatic acknowledgment after 10 minutes (#251)', async () => {
  const env = configured(fakeD1(), grant);
  const t0 = Date.parse('2026-12-02T09:00:00Z');
  const minutes = (n) => t0 + n * 60_000;
  await receive(env, from('old@example.com'), { ref: 'd', now: minutes(-300) });
  await receive(env, from('ada@example.com'), { ref: 'a' });
  await receive(env, from('opened@example.com'), { ref: 'o' });
  await open(env, 'opened@example.com');
  await receive(env, from('spam@example.com'), { ref: 's' });
  await setStatus(env, 'spam@example.com', 'spam');
  await receive(env, from('trashed@example.com'), { ref: 't' });
  await call(env, one('trashed@example.com', '/trash'), { method: 'POST', body: {} });
  await formMessage(env, { email: 'typed@example.com', now: t0, ip: '203.0.113.22' });

  assert.equal((await sync(env, minutes(5), fakeGmail())).acknowledged, undefined, 'not before 10 minutes');
  const warned = mock.method(console, 'warn', () => {});
  const waiting = fakeGmail({ designError: true });
  assert.equal((await sync(env, minutes(10), waiting)).acknowledged, undefined, 'waits while the Reply design can’t be read');
  assert.equal(sends(waiting).length, 0);
  warned.mock.restore();
  const due = fakeGmail({ template: templateDraft() });
  assert.equal((await sync(env, minutes(11), due)).acknowledged, 1, 'only the unopened, recent, non-spam email sender');
  assert.equal(sends(due).length, 1);
  assert.equal(JSON.parse(sends(due)[0].init.body).threadId, 'thread-1', 'in their Gmail thread');
  const mime = sentMime(due);
  assert.match(mime, /^To: ada@example\.com\r\nSubject: Re: Website quote\r\n/, 'not the Contact-form sender, whose address is unverified');
  assert.equal(mimePart(mime, 'text/plain'), 'Hi Ada,\n\nThank you for your message. I’ve received it and will respond within one business day.');
  const ada = await detail(env, 'ada@example.com');
  assert.equal(ada.conversation.status, 'new', 'still New: you have not read it');
  assert.deepEqual(replies(ada).map((r) => r.kind), ['auto-ack']);

  const again = fakeGmail();
  assert.equal((await sync(env, minutes(21), again)).acknowledged, undefined, 'once per person');
  assert.equal(sends(again).length, 0);
  // Someone answered before is never acknowledged again, even after the 24 hours the package waits.
  await receive(env, from('ada@example.com'), { ref: 'a2', now: minutes(3 * 24 * 60) });
  const days = fakeGmail();
  assert.equal((await sync(env, minutes(3 * 24 * 60 + 15), days)).acknowledged, undefined);
  assert.equal(sends(days).length, 0);

  const switched = configured(fakeD1(), grant);
  await receive(switched, from('ada@example.com'));
  assert.deepEqual((await json(call(switched, '/settings'))).settings, { autoAck: true }, 'on until you turn it off');
  assert.deepEqual((await json(autoAck(switched, true))).settings, { autoAck: true });
  assert.equal((await autoAck(switched, false, evil)).status, 403);
  assert.equal((await autoAck(switched, 'no')).status, 422);
  assert.equal((await call(switched, '/settings', { method: 'POST', body: {} })).status, 405);
  assert.deepEqual((await json(autoAck(switched, false))).settings, { autoAck: false });
  const manual = fakeGmail();
  assert.equal((await sync(switched, minutes(11), manual)).acknowledged, undefined, 'the Messenger switch turns it off');
  assert.equal(sends(manual).length, 0);

  const off = configured(fakeD1(), { ...grant, MESSENGER_AUTO_ACK: 'off' });
  await receive(off, from('ada@example.com'));
  await autoAck(off, true);
  const quiet = fakeGmail();
  assert.equal((await sync(off, minutes(11), quiet)).acknowledged, undefined, 'MESSENGER_AUTO_ACK=off turns it off');
  assert.equal(sends(quiet).length, 0);
});

test('an acknowledgment that was sent but not stored is found in Sent, never sent twice', async () => {
  const db = fakeD1();
  const env = configured(db, grant);
  await receive(env);
  db.sqlite.exec("CREATE TRIGGER broken BEFORE INSERT ON messenger_replies BEGIN SELECT RAISE(ABORT, 'down'); END");
  const warned = mock.method(console, 'warn', () => {});
  const first = fakeGmail();
  assert.equal((await sync(env, '2026-12-02T09:11:00Z', first)).acknowledged, 1);
  warned.mock.restore();
  db.sqlite.exec('DROP TRIGGER broken');
  const ack = 'Hi Ada,\r\n\r\nThank you for your message. I’ve received it and will respond within one business day.';
  const second = fakeGmail({ sent: { 'ada@example.com': [{ id: 'sent-1', threadId: 'thread-1' }] }, raw: { 'sent-1': rawEmail('Diamond <owner@example.com>', 'Re: Website quote', ack, 'x') } });
  const result = await sync(env, '2026-12-02T09:21:00Z', second);
  assert.deepEqual([result.replies, result.acknowledged], [1, undefined]);
  assert.equal(sends(second).length, 0);
  const body = await detail(env, 'ada@example.com');
  assert.deepEqual([body.conversation.status, replies(body).map((r) => r.kind)], ['new', ['auto-ack']]);
});

test('Contact-form senders get a confirmation for their topic right away, like Capital Tax Pros (#251)', async () => {
  const db = fakeD1();
  const env = configured(db, grant);
  assert.equal(await confirm(env, { email: 'x@example.com', name: 'X', topic: 'Something else' }, '2026-12-02T08:00:00Z', fakeGmail()), false, 'only for a stored Contact-form message');
  const handed = [];
  const body = { name: 'Ada Client', email: 'ada@example.com', topic: 'A client project', message: 'Rebuild my bakery site.', consent: true, website: '', turnstileToken: 'token' };
  const post = (extra = {}, ip = '203.0.113.9') => inquiryPublicRequest(new Request(`${site}/api/inquiries`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, Origin: site }, body: JSON.stringify({ ...body, ...extra }) }), env, at('2026-12-02T09:00:00Z'), async () => Response.json({ success: true }), (submission) => handed.push(submission));
  assert.equal((await post()).status, 200);
  assert.equal((await post({ consent: false })).status, 422);
  assert.deepEqual(handed, [{ email: 'ada@example.com', name: 'Ada Client', topic: 'A client project' }], 'only stored submissions are confirmed');

  const gmail = fakeGmail({ template: templateDraft() });
  assert.equal(await confirm(env, handed[0], '2026-12-02T09:00:05Z', gmail), true);
  const send = JSON.parse(gmail.calls.find((c) => c.url.endsWith('/messages/send')).init.body);
  assert.equal(send.threadId, undefined, 'it starts the thread');
  const mime = sentMime(gmail);
  assert.match(mime, /^To: ada@example\.com\r\nSubject: =\?UTF-8\?B\?[A-Za-z0-9+\/=]+\?=\r\n/, 'the em dash is encoded');
  assert.match(mime, new RegExp(`Subject: =\\?UTF-8\\?B\\?${btoa(String.fromCharCode(...new TextEncoder().encode('Thanks for reaching out, Ada — GemsForge'))).replace(/[+/=]/g, '\\$&')}\\?=`), 'not "Re:": it is the first email');
  assert.equal(formConfirmationSubject('  '), 'Thanks for reaching out — GemsForge');
  assert.equal(mimePart(mime, 'text/plain'), `Hi Ada,\n\n${FORM_CONFIRMATIONS['A client project']}`);
  assert.ok(!mime.includes('bakery'), 'their message is not repeated back');
  assert.match(mimePart(mime, 'text/html'), /REPLY[\s\S]*Thanks for telling me about your project[\s\S]*cid:logo1/, 'in the Reply design');
  const thread = await detail(env, 'ada@example.com');
  assert.equal(thread.conversation.status, 'new', 'you still owe a reply');
  assert.deepEqual(replies(thread).map((r) => r.kind), ['auto-ack']);
  assert.equal(db.sqlite.prepare("SELECT source_thread FROM inquiries WHERE email = 'ada@example.com'").get().source_thread, 't1', 'your replies join its thread');
  for (const topic of Object.keys(FORM_CONFIRMATIONS)) assert.match(FORM_CONFIRMATIONS[topic], /two working days/);

  const again = fakeGmail();
  assert.equal(await confirm(env, handed[0], '2026-12-02T15:00:00Z', again), false, 'once per address per day');
  assert.equal(again.calls.length, 0);
  assert.equal((await sync(env, '2026-12-02T09:20:00Z', fakeGmail())).acknowledged, undefined, 'no second, 10-minute acknowledgment');

  await autoAck(env, false);
  await formMessage(env, { email: 'lin@example.com' });
  const off = fakeGmail();
  assert.equal(await confirm(env, { email: 'lin@example.com', name: 'Lin', topic: 'Something else' }, '2026-12-02T10:00:00Z', off), false, 'the automatic replies switch covers it');
  assert.equal(off.calls.length, 0);
  assert.equal(await confirmContactForm(configured(), handed[0]), false, 'no Gmail, no confirmation');

  const spammy = configured(fakeD1(), grant);
  await autoAck(spammy, true);
  await formMessage(spammy, { email: 'spam@example.com' });
  await setStatus(spammy, 'spam@example.com', 'spam');
  await formMessage(spammy, { email: 'spam@example.com', ip: '203.0.113.40' });
  const quiet = fakeGmail();
  assert.equal(await confirm(spammy, { email: 'spam@example.com', name: 'S', topic: 'Something else' }, '2026-12-03T09:00:00Z', quiet), false, 'never to someone marked spam');
  assert.equal(quiet.calls.length, 0);

  const known = configured(fakeD1(), grant);
  await autoAck(known, true);
  await receive(known, from('kim@example.com', 'Kim Lee'), { ref: 'k', now: '2026-11-20T09:00:00Z' });
  await formMessage(known, { email: 'kim@example.com', ip: '203.0.113.41' });
  const joined = fakeGmail({ template: templateDraft() });
  assert.equal(await confirm(known, { email: 'kim@example.com', name: 'Kim Lee', topic: 'A client project' }, '2026-12-02T09:00:05Z', joined), true);
  assert.equal(JSON.parse(joined.calls.find((c) => c.url.endsWith('/messages/send')).init.body).threadId, 'thread-1', 'a known contact stays in their Gmail thread');
  assert.match(sentMime(joined), /\r\nSubject: Re: Website quote\r\n/, 'with the subject Gmail needs to keep the thread');
  assert.match(FORM_CONFIRMATIONS['A client project'], /https:\/\/calendar\.app\.google\//, 'the booking link works without the signature button');

  // Your replies to a Contact-form sender stay in the thread the confirmation started.
  const started = await detail(env, 'ada@example.com');
  assert.equal(started.replySubject, 'Re: Thanks for reaching out, Ada — GemsForge', 'the subject Gmail needs to keep the thread');
  const fresh = configured(fakeD1(), grant);
  await formMessage(fresh, { email: 'new@example.com' });
  assert.equal((await detail(fresh, 'new@example.com')).replySubject, 'Re: A client project', 'no thread yet');

  // A visitor-typed name is only used when it looks like a name.
  const linky = configured(fakeD1(), grant);
  await formMessage(linky, { email: 'victim@example.com', name: 'evil-login.example/verify Now' });
  const phish = fakeGmail({ template: templateDraft() });
  assert.equal(await confirm(linky, { email: 'victim@example.com', name: 'evil-login.example/verify Now', topic: 'Something else' }, '2026-12-02T09:00:05Z', phish), true);
  const phishMime = sentMime(phish);
  assert.ok(!phishMime.includes('evil-login'), 'no link from the name field reaches the email');
  assert.match(mimePart(phishMime, 'text/plain'), /^Hi there,/);
  assert.equal(formConfirmationSubject('José Álvarez'), 'Thanks for reaching out, José — GemsForge');
  assert.equal(formConfirmationSubject("O'Neil"), "Thanks for reaching out, O'Neil — GemsForge");

  const capped = configured(fakeD1(), grant);
  await autoAck(capped, true);
  await formMessage(capped, { email: 'new@example.com' });
  const insert = capped.INQUIRIES_DB.sqlite.prepare("INSERT INTO messenger_replies (inquiry_id, at, kind) VALUES ((SELECT id FROM inquiries), ?, 'auto-ack')");
  for (let i = 0; i < FORM_CONFIRMATION_LIMITS.perDay; i += 1) insert.run('2026-12-02T08:00:00.000Z');
  capped.INQUIRIES_DB.sqlite.prepare("UPDATE inquiries SET email = 'other@example.com'").run();
  await formMessage(capped, { email: 'new@example.com', ip: '203.0.113.30' });
  assert.equal(await confirm(capped, { email: 'new@example.com', name: 'New', topic: 'Something else' }, '2026-12-02T09:00:00Z', fakeGmail()), false, 'a daily cap stops the form being used to mail lists of strangers');
});

test('old mail labelled now keeps its Gmail date, so it is never acknowledged and earlier replies are found (#251)', async () => {
  const db = fakeD1();
  const env = configured(db, grant);
  const now = Date.parse('2026-12-20T09:00:00Z');
  await autoAck(env, true);
  // The fake Gmail dates every message 2026-12-02 12:00, weeks before this sync.
  const gmail = fakeGmail({ small: [{ id: 'g1', threadId: 't1' }], raw: { g1: rawEmail('Ada Client <ada@example.com>', 'Quote', 'Old question', 'one') } });
  assert.equal((await sync(env, now, gmail)).stored, 1);
  assert.equal(db.sqlite.prepare('SELECT created_at FROM inquiries').get().created_at, '2026-12-02T12:00:00.000Z', 'received time, not sync time');
  const search = gmail.calls.find((c) => c.url.includes('in%3Asent'));
  assert.equal(new URL(search.url).searchParams.get('q'), `in:sent to:ada@example.com after:${Date.parse('2026-12-02T12:00:00Z') / 1000}`, 'a reply sent before the sync still counts');
  const later = fakeGmail();
  assert.equal((await sync(env, now + 15 * 60_000, later)).acknowledged, undefined, 'a backlog is never acknowledged');
});

test('deleting one of their messages keeps your replies, and the trash can be undone (#251, #543)', async () => {
  const db = fakeD1();
  const env = configured(db, grant);
  await formMessage(env);
  await receive(env);
  await reply(env, 'ada@example.com', { text: 'Thanks!' }, fakeGmail());
  const latest = db.sqlite.prepare('SELECT id FROM inquiries ORDER BY created_at DESC LIMIT 1').get().id;
  assert.equal((await call(env, one('ada@example.com', `/messages/${latest}/trash`), { method: 'POST', body: {} })).status, 200);
  const left = await detail(env, 'ada@example.com');
  assert.equal(left.conversation.messageCount, 1);
  assert.deepEqual(replies(left).map((r) => r.text), ['Thanks!'], 'moved to the remaining message');
  assert.equal((await call(env, one('ada@example.com', `/messages/${latest}/restore`), { method: 'POST', body: {} })).status, 200);
  assert.equal((await detail(env, 'ada@example.com')).conversation.messageCount, 2);

  assert.equal((await call(env, one('ada@example.com'), { method: 'DELETE' })).status, 409, 'only what is in the trash can be deleted forever');
  await call(env, one('ada@example.com', '/trash'), { method: 'POST', body: {} });
  assert.deepEqual(await list(env), []);
  assert.equal((await list(env, '?trash=1')).length, 1);
  assert.equal((await call(env, one('ada@example.com'), { method: 'DELETE' })).status, 409);
  assert.equal((await call(env, `${one('ada@example.com')}?trash=1`, { method: 'DELETE' })).status, 200);
  assert.equal(db.sqlite.prepare('SELECT (SELECT COUNT(*) FROM inquiries) + (SELECT COUNT(*) FROM messenger_replies) + (SELECT COUNT(*) FROM inquiry_events) AS n').get().n, 0);
});

test('the trash keeps replies in the right Gmail thread (#543 review)', async () => {
  const sent = (gmail) => JSON.parse(gmail.calls.filter((c) => c.url.endsWith('/messages/send')).at(-1).init.body);
  const subject = (gmail) => /^Subject: (.*)$/m.exec(Buffer.from(sent(gmail).raw, 'base64url').toString())[1];
  const trash = (env, path) => call(env, one('ada@example.com', path), { method: 'POST', body: {} });

  // Someone whose whole conversation is in the trash starts over, in a thread of its own.
  let env = configured(fakeD1(), grant);
  await receive(env, email(), { ref: 'old' });
  env.INQUIRIES_DB.sqlite.exec("UPDATE inquiries SET source_thread = 'old-thread'");
  await trash(env, '/trash');
  await formMessage(env);
  const gmail = fakeGmail();
  assert.equal(await confirm(env, { email: 'ada@example.com', name: 'Ada', topic: 'A client project' }, '2026-12-05T10:00:00Z', gmail), true);
  assert.equal(sent(gmail).threadId, undefined);
  assert.match(subject(gmail), /^=\?UTF-8|^Thanks for reaching out/);
  const next = fakeGmail();
  await reply(env, 'ada@example.com', { text: 'Hello again' }, next);
  assert.equal(sent(next).threadId, 't1', 'the thread the confirmation started');

  // One email goes to the trash, and later for good; the answers stay in its thread.
  env = configured(fakeD1(), grant);
  await formMessage(env);
  await receive(env, email(), { ref: 'mail' });
  const db = env.INQUIRIES_DB.sqlite;
  db.exec("UPDATE inquiries SET source_thread = 'mail-thread' WHERE channel = 'email'");
  const first = fakeGmail();
  await reply(env, 'ada@example.com', { text: 'One' }, first);
  assert.equal(sent(first).threadId, 'mail-thread');
  await trash(env, `/messages/${db.prepare("SELECT id FROM inquiries WHERE channel = 'email'").get().id}/trash`);
  const before = fakeGmail();
  await reply(env, 'ada@example.com', { text: 'Two' }, before);
  assert.equal(sent(before).threadId, 'mail-thread');
  assert.equal((await cleanUpInbox(env, at('2027-06-01T00:00:00Z'))).trashed, 1);
  const after = fakeGmail();
  await reply(env, 'ada@example.com', { text: 'Three' }, after);
  assert.equal(sent(after).threadId, 'mail-thread');
  assert.equal(subject(after), subject(first), 'Gmail needs the same subject');
});

test('the Gmail grant is separate from the read-only dashboard grant, and the sync cron runs everywhere', () => {
  assert.deepEqual(MESSENGER_GOOGLE_SCOPES, MESSENGER_SCOPES);
  assert.equal(MESSENGER_CRON, DEPLOY_MESSENGER_CRON);
  for (const target of ['production', 'staging']) assert.ok(cronsFor(target).includes(MESSENGER_CRON), target);
});

test('new messenger versions arrive as pull requests, and a library update keeps the messenger (#543)', async () => {
  const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
  const workflow = await read('../.github/workflows/update-messenger.yml');
  assert.match(workflow, /uses: GemsForge\/\.github\/\.github\/workflows\/package-update\.yml@v1/);
  assert.match(workflow, /package: "@gemsforge\/messenger"\n\s+base-branch: staging/);
  assert.match(workflow, /schedule:/);
  const { dependencies } = JSON.parse(await read('../package.json'));
  assert.match(dependencies['@gemsforge/messenger'], /^file:vendor\/gemsforge\/gemsforge-messenger-\d+\.\d+\.\d+(-test\.\d+)?\.tgz$/, 'the workflow updates this file');
  assert.deepEqual(['gemsforge-ui-0.8.0.tgz', 'gemsforge-tokens-0.10.0.tgz', 'gemsforge-messenger-0.1.0.tgz'].map(isOwnTarball), [true, true, false]);
});

test('auto-replies, bounces, and list mail are skipped; senders are rate limited', async () => {
  const env = configured();
  assert.equal((await receive(env, email({ headers: [{ key: 'auto-submitted', value: 'auto-replied' }] }), { ref: '1' })).reason, 'automated');
  assert.equal((await receive(env, email({ headers: [{ key: 'list-unsubscribe', value: '<mailto:x>' }] }), { ref: '2' })).reason, 'automated');
  assert.equal((await receive(env, email({ from: { address: 'no-reply@shop.example' } }), { ref: '3' })).reason, 'automated');
  assert.equal((await receive(env, email({ from: null }), { ref: '4' })).reason, 'no-sender');
  assert.equal(isAutomatedEmail({ headers: [{ key: 'auto-submitted', value: 'no' }] }, 'ada@example.com'), false);

  for (let n = 0; n < EMAIL_RATE_LIMIT.max; n++) {
    assert.equal((await receive(env, email(), { ref: `r${n}` })).stored, true);
  }
  assert.equal((await receive(env, email(), { ref: 'over' })).reason, 'rate-limited');
  const later = new Date(Date.parse('2026-12-02T09:00:00Z') + (EMAIL_RATE_LIMIT.windowHours + 1) * 3_600_000);
  assert.equal((await receive(env, email(), { ref: 'next-day', now: later })).stored, true);
});

test('email text is plain, capped, and notes attachments', async () => {
  const long = inboundEmailRecord(email({ text: 'x'.repeat(10_000), attachments: [{}, {}] }));
  assert.equal(long.ok, true);
  assert.ok(long.record.message.length <= LIMITS.message);
  assert.match(long.record.message, /\[Trimmed\. The full email is in your mailbox\.\]/);
  assert.match(long.record.message, /2 attachments not stored here/);
  const html = inboundEmailRecord(email({ text: '', html: '<style>p{}</style><p>Hello <b>there</b></p><script>bad()</script>' }));
  assert.equal(html.record.message, 'Hello there');
  const bare = inboundEmailRecord(email({ subject: '', text: '\u0007', from: { address: 'x@example.com' } }));
  assert.equal(bare.record.topic, '(no subject)');
  assert.equal(bare.record.name, 'x');
  assert.match(bare.record.message, /no text/);
});

test('retention from #167 also removes expired email messages, and the daily clean-up empties the trash', async () => {
  const db = fakeD1();
  const env = configured(db);
  await receive(env, email(), { now: '2026-12-02T10:00:00Z' });
  await setStatus(env, 'ada@example.com', 'spam');
  await purgeExpiredInquiries(db, at('2027-01-05T00:00:00Z'));
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM inquiries').get().n, 0);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM inquiry_events').get().n, 0);

  await receive(env, from('lin@example.com'), { ref: 'l', now: '2027-02-01T00:00:00Z' });
  await call(env, one('lin@example.com', '/trash'), { method: 'POST', body: {} });
  assert.deepEqual(await cleanUpInbox(env, at('2027-03-02T00:00:00Z')), { expired: 0, trashed: 0 }, 'kept for 30 days');
  assert.deepEqual(await cleanUpInbox(env, at('2027-03-04T00:00:00Z')), { expired: 0, trashed: 1 });
  assert.deepEqual(await cleanUpInbox({}), { expired: 0, trashed: 0 }, 'nothing to do without the database');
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
  const t0 = Date.parse('2026-12-02T09:00:00Z');
  const quiet = mock.method(console, 'warn', () => {});
  await receive(env, from('ada@example.com'), { ref: 'r1' });
  await autoAck(env, true);
  const refused = fakeGmail({ sendError: true });
  const result = await sync(env, t0 + 11 * 60_000, refused);
  assert.equal(result.acknowledged, undefined, 'Gmail refused, so nothing is counted as sent');
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM messenger_replies').get().n, 0, 'and nothing is stored, so the next run tries again');

  const bad = configured(fakeD1(), grant);
  await receive(bad, from('bad@example.com', 'Bad'), { ref: 'b1' });
  await receive(bad, from('ok@example.com', 'Ok'), { ref: 'o1', now: t0 + 60_000 });
  const oneRefused = fakeGmail({ sendError: (mime) => (mime.includes('To: bad@example.com') ? 400 : 0) });
  assert.equal((await sync(bad, t0 + 12 * 60_000, oneRefused)).acknowledged, 1, 'an address Gmail refuses is skipped; the others still get theirs');
  quiet.mock.restore();

  assert.equal(ackKind('Hi Ada,\n\nThank you for your message. I’ve received it and will respond within one business day.'), 'auto-ack');
  assert.equal(ackKind('Hi Ada,\n\nThank you for your message. I’ll respond by the end of the day.'), 'ack');
  assert.equal(ackKind('Hi Ada,\n\nHere is the quote you asked for. Thank you for your message. I’ve received it and will respond within one business day.'), 'reply', 'a real reply that quotes an ack line is still a reply');

  const mime = emailMime({ to: 'ada@example.com', subject: 'Re: Quote', text: 'Hi', html: '<p>Hi</p><img src="cid:logo1">', inline: [{ contentId: '<logo1>', mimeType: 'image/png', filename: 'logo-é✨.png', content: new Uint8Array([1, 2, 3]) }] }, 'fixed');
  assert.match(mime, /filename="logo-__\.png"/, 'non-ASCII names are replaced, so the message still builds');
});
