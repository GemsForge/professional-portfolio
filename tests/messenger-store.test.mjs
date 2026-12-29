/**
 * The Studio's stores for the shared messenger (#543): the package's own
 * adapter tests, on Node's SQLite and on a real local D1 (Miniflare, through
 * Wrangler), and how rows written before the move read now.
 */
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { storeTests, templateStoreTests } from '@gemsforge/messenger/testing';
import { getPlatformProxy } from 'wrangler';
import { createMessengerStore, createTemplateStore, threadOf } from '../lib/messenger-store.ts';
import { fakeD1, migrations } from './fake-d1.mjs';

/** Every sender has an address, and labels, new emails and files are off. */
const support = { phoneContacts: false, labels: false, newEmails: false, files: false };
const all = (db) => [...storeTests(() => createMessengerStore(db()), support), ...templateStoreTests(() => createTemplateStore(db()))];
for (const { name, run } of all(() => fakeD1())) test(`${name} (SQLite)`, run);

test('the same tests on a local D1', async (t) => {
  let proxy;
  let folder;
  before(async () => {
    folder = mkdtempSync(join(tmpdir(), 'messenger-d1-'));
    const configPath = join(folder, 'wrangler.json');
    writeFileSync(configPath, JSON.stringify({ name: 'messenger-store-test', compatibility_date: '2026-01-01', d1_databases: [{ binding: 'DB', database_name: 'test', database_id: '00000000-0000-4000-8000-000000000543' }] }));
    proxy = await getPlatformProxy({ configPath, persist: false, envFiles: [] });
    for (const sql of migrations()) {
      const statements = sql.replace(/--.*$/gm, '').split(';').map((one) => one.trim()).filter(Boolean);
      await proxy.env.DB.batch(statements.map((one) => proxy.env.DB.prepare(one)));
    }
  });
  after(async () => { await proxy?.dispose(); if (folder) rmSync(folder, { recursive: true, force: true }); });
  for (const { name, run } of all(() => proxy.env.DB)) {
    await t.test(`${name} (D1)`, async () => {
      const { DB } = proxy.env;
      await DB.batch(['inquiry_events', 'messenger_replies', 'inquiries', 'messenger_forgotten', 'messenger_templates'].map((table) => DB.prepare(`DELETE FROM ${table}`)));
      await run();
    });
  }
});

const OLD = '0004';
/** Rows as the Worker before #543 wrote them, then the new migration on top. */
function movedDatabase() {
  const db = fakeD1(migrations(OLD));
  const message = db.sqlite.prepare(`INSERT INTO inquiries (id, created_at, updated_at, channel, name, email, topic, message, consent_at, consent_version, status, next_action, status_changed_at, source_ref, source_thread)
    VALUES (?, ?, ?, ?, 'Ada Client', 'ada@example.com', ?, ?, ?, 'v', ?, ?, ?, ?, ?)`);
  const add = (id, at, channel, topic, text, status, next, ref, thread) => message.run(id, at, at, channel, topic, text, at, status, next, at, ref, thread);
  add('m1', '2026-12-01T10:00:00.000Z', 'site-contact', 'A client project', 'Rebuild my site.', 'triaged', 'Send a quote', null, 'thread-9');
  const event = db.sqlite.prepare("INSERT INTO inquiry_events (inquiry_id, at, kind, detail) VALUES ('m1', ?, ?, ?)");
  event.run('2026-12-01T10:00:00.000Z', 'received', 'Contact form');
  event.run('2026-12-01T11:00:00.000Z', 'status', 'New → Needs reply (opened)');
  event.run('2026-12-01T11:01:00.000Z', 'note', 'Referred by a past client');
  event.run('2026-12-01T11:02:00.000Z', 'next-action', 'Send a quote');
  event.run('2026-12-01T11:03:00.000Z', 'reply-opened', 'Template saved as a Gmail draft: What I need from you');
  db.sqlite.exec("INSERT INTO messenger_replies (inquiry_id, at, subject, body, kind, source_ref) VALUES ('m1', '2026-12-01T10:00:05.000Z', 'Thanks for reaching out, Ada — GemsForge', 'Hi Ada,', 'auto-ack', 'gmail:s1')");
  for (const sql of migrations().slice(migrations(OLD).length)) db.sqlite.exec(sql);
  return db;
}

test('conversations from before the move read the same: status, next action, notes, replies and history', async () => {
  const db = movedDatabase();
  const store = createMessengerStore(db);
  const [message] = await store.listMessages({ trashed: false, limit: 5 });
  assert.deepEqual(message, {
    id: 'm1', at: '2026-12-01T10:00:00.000Z', name: 'Ada Client', email: 'ada@example.com', phone: null, topic: 'A client project', text: 'Rebuild my site.',
    channel: 'site-contact', status: 'needs-reply', nextAction: 'Send a quote', deletedAt: null, threadRef: null,
  });
  assert.deepEqual((await store.listEvents(['m1'])).map(({ kind, text }) => [kind, text]), [
    ['status', 'New → Needs reply (opened)'], ['note', 'Referred by a past client'], ['next-action', 'Send a quote'],
    ['status', 'Template saved as a Gmail draft: What I need from you'],
  ], 'an older draft keeps its words, and "received" stays hidden');
  const [reply] = await store.listReplies(['m1']);
  assert.deepEqual([reply.kind, reply.to, reply.subject, reply.threadRef], ['auto-ack', 'ada@example.com', 'Thanks for reaching out, Ada — GemsForge', 'thread-9'], 'the thread the first email started belongs to that email');
  db.sqlite.exec("UPDATE inquiries SET status = 'waiting'");
  assert.equal((await store.listMessages({ trashed: false, limit: 5 }))[0].status, 'replied', 'the retired status still reads as Replied');
});

test('changing a status restarts the retention clock only when the status really changes', async () => {
  const db = movedDatabase();
  const store = createMessengerStore(db);
  const changed = () => db.sqlite.prepare('SELECT status, status_changed_at FROM inquiries').get();
  await store.setStatus(['m1'], 'needs-reply');
  assert.deepEqual({ ...changed() }, { status: 'triaged', status_changed_at: '2026-12-01T10:00:00.000Z' });
  await store.setStatus(['m1'], 'closed');
  assert.equal(changed().status, 'closed');
  assert.notEqual(changed().status_changed_at, '2026-12-01T10:00:00.000Z');
});

test('the thread stays with the replies when the form message it was kept on is deleted', async () => {
  const db = movedDatabase();
  const store = createMessengerStore(db);
  db.sqlite.exec(`INSERT INTO inquiries (id, created_at, updated_at, channel, name, email, topic, message, consent_at, consent_version, status_changed_at)
    VALUES ('m2', '2026-12-03T10:00:00.000Z', 'x', 'site-contact', 'Ada Client', 'ada@example.com', 'Something else', 'One more thing.', 'x', 'v', 'x')`);
  await store.moveHistory(['m1'], 'm2');
  await store.deleteMessages(['m1']);
  assert.equal(await threadOf(db, 'ada@example.com'), 'thread-9');
  assert.equal((await store.listReplies(['m2']))[0].threadRef, 'thread-9');
  assert.equal(await threadOf(db, 'nobody@example.com'), null);
});
