import assert from 'node:assert/strict';
import test from 'node:test';
import {
  APPS_SCRIPT_MIME, INBOX_SAMPLE, LABEL_BATCH, SECRET_PATTERNS, hasNoUserLabel, loadAppsScript, loadDriveCleanup, loadInboxThreads, loadMailLabels, loadRawSecrets,
  looksSecret, looksUnanswered, parseBatch,
} from '../lib/owner-dashboard-google-picks.ts';
import { Budget, BudgetExceeded, readAppsScript, readDriveCleanup, readInboxThreads, readMailLabels, readRawSecrets } from '../lib/dashboard-sources/index.ts';
import { GOOGLE_SCOPES, configFromTabs } from '../lib/owner-dashboard-google.ts';
import { validateConfig } from '../lib/owner-dashboard-sources.ts';
import { GOOGLE_SECTIONS, MISSING_SOURCES, chainBreaks } from '../lib/owner-dashboard-pages.ts';
import { refusedSources } from '../lib/owner-dashboard-workspace.ts';
import { STATUS_SECTIONS, SECTION_NAMES } from '../lib/owner-dashboard.ts';

/**
 * Google Workspace picks (#509): Apps Script projects, raw secret files, Drive cleanup, labels in
 * use, threads that look unanswered and inbox mail with no label. Synthetic data only: example
 * file names, links, label names and ids; no real account, message or token.
 */

const NOW = new Date('2026-12-18T15:00:00Z');
const PICKS = ['appsScript', 'rawSecrets', 'driveCleanup', 'mailLabels', 'inboxThreads'];
const recorder = (handler) => {
  const calls = [];
  return { calls, fetcher: async (url, init = {}) => { calls.push({ url, init }); return handler(url, init); } };
};
const batch = (bodies) => [...bodies.flatMap((body, i) => ['--batch_z', 'Content-Type: application/http', `Content-ID: <response-part-${i}>`, '',
  body ? 'HTTP/1.1 200 OK' : 'HTTP/1.1 404 Not Found', 'Content-Type: application/json; charset=UTF-8', '', JSON.stringify(body ?? { error: { code: 404 } }), '']), '--batch_z--'].join('\r\n');
const paths = (init) => [...String(init.body).matchAll(/GET (\S+)/g)].map((match) => match[1]);

test('#509 a Gmail batch answer splits into each part\'s status and JSON body', () => {
  const parts = parseBatch(batch([{ id: 'INBOX', threadsTotal: 3 }, null, { id: 'Label_1', threadsTotal: 0 }]));
  assert.deepEqual(parts.map((part) => part.status), [200, 404, 200]);
  assert.deepEqual(parts[0].body, { id: 'INBOX', threadsTotal: 3 });
  assert.deepEqual(parts.map((part) => part.part), [0, 1, 2], 'each part keeps its response-part number');
  assert.deepEqual(parseBatch('not a batch'), []);
});

test('#509 label counts follow their Content-ID when Gmail answers the parts out of order', async () => {
  const labels = [{ id: 'Label_1', name: 'Alpha', type: 'user' }, { id: 'Label_2', name: 'Beta', type: 'user' }];
  const answer = batch([{ id: 'INBOX', threadsTotal: 10 }, { id: 'Label_1', threadsTotal: 2 }, { id: 'Label_2', threadsTotal: 7 }]);
  const [head, ...chunks] = answer.split('--batch_z');
  const swapped = [head, chunks[1], chunks[0], chunks[2], ...chunks.slice(3)].join('--batch_z');
  const { calls, fetcher } = recorder((url) => (url.endsWith('/labels') ? Response.json({ labels }) : new Response(swapped, { status: 200 })));
  const value = await loadMailLabels(fetcher, new Budget(), 'synthetic-token');
  assert.deepEqual(value.labels.map((row) => [row.name, row.threads]), [['Beta', 7], ['Alpha', 2]]);
  assert.equal(value.inboxThreads, 10);
  assert.match(String(calls[1].init.body), /GET \S+\r\n\r\n--dashboard_picks/, 'each part ends its request with a blank line');
});

test('#509 a batch that hits Gmail\'s rate limit is retried once, like every other Google read', async () => {
  let tries = 0;
  const labels = [{ id: 'Label_1', name: 'Alpha', type: 'user' }];
  const fetcher = async (url) => (url.endsWith('/labels') ? Response.json({ labels })
    : ++tries === 1 ? new Response('{}', { status: 429, headers: { 'Retry-After': '0' } }) : new Response(batch([{ threadsTotal: 4 }, { threadsTotal: 1 }]), { status: 200 }));
  const budget = new Budget();
  const value = await loadMailLabels(fetcher, budget, 'synthetic-token');
  assert.deepEqual([tries, budget.used, value.inUse], [2, 3, 1], 'the retry is counted on the budget');
});

test('#509 secret-looking names: word starts only, so a longer word is not a secret', () => {
  for (const name of ['secrets.json', 'Client password list', 'api_key backup', 'prod.env', 'Service account key', 'tokens.txt', 'credentials']) assert.equal(looksSecret(name), true, name);
  for (const name of ['Secretary notes', 'Tokenomics deck', 'Environment plan', 'Passwordless login spec']) assert.equal(looksSecret(name), false, name);
  assert.ok(SECRET_PATTERNS.includes('secret') && SECRET_PATTERNS.includes('.env'));
});

test('#509 Apps Script projects: one Drive list, newest first; a second page makes the count a floor', async () => {
  const files = Array.from({ length: 14 }, (_, i) => ({ name: `Sample script ${i}`, webViewLink: `https://script.google.com/d/s${i}/edit`, modifiedTime: '2026-12-01T00:00:00Z' }));
  const { calls, fetcher } = recorder(() => Response.json({ files, nextPageToken: 'more' }));
  const budget = new Budget();
  const value = await loadAppsScript(fetcher, budget, 'synthetic-token');
  assert.equal(budget.used, 1);
  const q = new URL(calls[0].url).searchParams;
  assert.equal(q.get('q'), `mimeType = '${APPS_SCRIPT_MIME}' and trashed = false`);
  assert.equal(q.get('fields'), 'nextPageToken,files(name,webViewLink,modifiedTime)', 'names, links and dates only');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer synthetic-token');
  assert.deepEqual([value.count, value.complete, value.projects.length], [14, false, 12]);
});

test('#509 raw secret files: names and links only, owned files, checked again by name', async () => {
  const { calls, fetcher } = recorder(() => Response.json({ files: [
    { name: 'sample-secrets.json', webViewLink: 'https://drive.google.com/file/d/a/view', modifiedTime: '2026-12-02T00:00:00Z', description: 'should never be kept' },
    { name: 'Secretary notes', webViewLink: 'https://docs.google.com/document/d/b' },
    { name: 'deploy.env', webViewLink: 'javascript:alert(1)' },
  ] }));
  const value = await loadRawSecrets(fetcher, new Budget(), 'synthetic-token');
  const q = new URL(calls[0].url).searchParams.get('q');
  assert.match(q, /^'me' in owners and trashed = false and mimeType != 'application\/vnd\.google-apps\.folder' and \(name contains 'secret' or /);
  assert.deepEqual(value.files.map((file) => file.name), ['sample-secrets.json', 'deploy.env']);
  assert.equal(value.files[1].url, '', 'a link that is not https is dropped');
  assert.deepEqual(Object.keys(value.files[0]), ['name', 'url', 'modifiedAt'], 'no contents, description or other field');
  assert.doesNotMatch(JSON.stringify(value), /should never be kept/);
  assert.deepEqual(value.patterns, [...SECRET_PATTERNS], 'the card can name what was checked');
});

test('#509 Drive cleanup: ids only, at most two pages, and the Settings target', async () => {
  const page = (n, next) => Response.json({ files: Array.from({ length: n }, (_, i) => ({ id: `f${i}` })), ...(next ? { nextPageToken: next } : {}) });
  let { calls, fetcher } = recorder((url) => (url.includes('pageToken=p2') ? page(5, 'p3') : page(1000, 'p2')));
  let value = await loadDriveCleanup(fetcher, new Budget(), 'synthetic-token', 40);
  assert.equal(calls.length, 2, 'never a third page');
  assert.equal(new URL(calls[0].url).searchParams.get('fields'), 'nextPageToken,files(id)');
  assert.deepEqual(value, { count: 1005, complete: false, target: 40, sourceUrl: 'https://drive.google.com/drive/my-drive' });
  ({ fetcher } = recorder(() => page(7)));
  value = await loadDriveCleanup(fetcher, new Budget(), 'synthetic-token', null);
  assert.deepEqual([value.count, value.complete, value.target], [7, true, null]);
});

test('#509 DriveRootTarget is read from the Settings tab; a blank or odd value means no target', () => {
  const tabs = (value) => ({ Projects: [], NotionTasks: [], Calendars: [], DriveFolders: [], Highlights: [], Settings: value === undefined ? [] : [{ Key: 'DriveRootTarget', Value: value }] });
  const target = (value, prior = null) => { const check = configFromTabs(tabs(value), prior); assert.ok(check.ok); return check.config.status.driveRootTarget; };
  assert.equal(target('25'), 25);
  assert.equal(target(''), null);
  assert.equal(target('lots'), null);
  assert.equal(target('-3'), null);
  const prior = validateConfig({ status: { driveRootTarget: 12 } }).config;
  assert.equal(target(undefined, prior), 12, 'no row keeps the saved target');
  assert.equal(target('', prior), null, 'a blank row clears it');
});

test('#509 labels in use: user labels only, counts from one batch, busiest first', async () => {
  const labels = [{ id: 'INBOX', name: 'INBOX', type: 'system' }, { id: 'Label_1', name: '🏷️ Clients/Sample', type: 'user' }, { id: 'Label_2', name: 'Receipts', type: 'user' }, { id: 'Label_3', name: 'Empty', type: 'user' }, { id: 'Label_4', name: 'Gone', type: 'user' }];
  const counts = { INBOX: { threadsTotal: 120 }, Label_1: { threadsTotal: 9, threadsUnread: 2 }, Label_2: { threadsTotal: 31, threadsUnread: 0 }, Label_3: { threadsTotal: 0 } };
  const { calls, fetcher } = recorder((url, init) => (url.endsWith('/labels') ? Response.json({ labels })
    : new Response(batch(paths(init).map((path) => counts[decodeURIComponent(path.split('/labels/')[1].split('?')[0])])), { status: 200 })));
  const budget = new Budget();
  const value = await loadMailLabels(fetcher, budget, 'synthetic-token');
  assert.equal(budget.used, 2, 'the label list and one batch');
  assert.equal(calls[1].init.method, 'POST');
  assert.deepEqual(paths(calls[1].init), ['INBOX', 'Label_1', 'Label_2', 'Label_3', 'Label_4'].map((id) => `/gmail/v1/users/me/labels/${id}?fields=id,threadsTotal,threadsUnread`));
  assert.deepEqual(value.labels, [{ name: 'Receipts', threads: 31, unread: 0 }, { name: 'Clients/Sample', threads: 9, unread: 2 }]);
  assert.deepEqual([value.inUse, value.total, value.counted, value.inboxThreads], [2, 4, 3, 120], 'a label whose count failed is not counted, not 0');
  const inboxOnly = recorder((url, init) => (url.endsWith('/labels') ? Response.json({ labels }) : new Response(batch(paths(init).map((_, i) => (i ? null : { threadsTotal: 120 }))), { status: 200 })));
  await assert.rejects(loadMailLabels(inboxOnly.fetcher, new Budget(), 'synthetic-token'), /no label counts/, 'no user label counted is a failed read, never "0 in use"');
});

test('#509 labels in use: more labels than one batch holds are counted only in part', async () => {
  const labels = Array.from({ length: 60 }, (_, i) => ({ id: `Label_${i}`, name: `Sample ${i}`, type: 'user' }));
  const { calls, fetcher } = recorder((url, init) => (url.endsWith('/labels') ? Response.json({ labels }) : new Response(batch(paths(init).map(() => ({ threadsTotal: 1 }))), { status: 200 })));
  const value = await loadMailLabels(fetcher, new Budget(), 'synthetic-token');
  assert.equal(paths(calls[1].init).length, LABEL_BATCH);
  assert.deepEqual([value.total, value.counted, value.inUse], [60, LABEL_BATCH - 1, LABEL_BATCH - 1]);
});

test('#509 unanswered and unlabelled come from the newest inbox threads\' label ids, never content', () => {
  assert.equal(looksUnanswered([['INBOX', 'UNREAD']]), true, 'a lone inbound message');
  assert.equal(looksUnanswered([['INBOX'], ['SENT']]), false, 'the owner replied last');
  assert.equal(looksUnanswered([['SENT', 'INBOX']]), false, 'a message the owner sent to themselves');
  assert.equal(looksUnanswered([['INBOX'], ['CATEGORY_UPDATES']]), false, 'the last message left the inbox');
  assert.equal(hasNoUserLabel([['INBOX', 'CATEGORY_PERSONAL']]), true);
  assert.equal(hasNoUserLabel([['INBOX'], ['Label_5']]), false);
});

test('#509 the inbox sample reads 50 threads and one batch, and says when it is the whole inbox', async () => {
  const threads = { a: [['INBOX', 'UNREAD']], b: [['INBOX', 'Label_2'], ['SENT']], c: [['INBOX']] };
  const handler = (more) => (url, init) => (url.includes('/threads?') ? Response.json({ threads: Object.keys(threads).map((id) => ({ id })), ...(more ? { nextPageToken: 'n' } : {}) })
    : new Response(batch(paths(init).map((path) => { const id = path.split('/threads/')[1].split('?')[0]; return id === 'c' ? null : { id, messages: threads[id].map((labelIds) => ({ labelIds })) }; })), { status: 200 }));
  const { calls, fetcher } = recorder(handler(true));
  const budget = new Budget();
  const value = await loadInboxThreads(fetcher, budget, 'synthetic-token', 1300);
  assert.equal(budget.used, 2);
  assert.match(calls[0].url, new RegExp(`labelIds=INBOX&maxResults=${INBOX_SAMPLE}&fields=threads\\(id\\),nextPageToken$`));
  assert.ok(paths(calls[1].init).every((path) => path.endsWith('?format=metadata&fields=id,messages(labelIds)')), 'label ids only: no subject, snippet or body');
  assert.deepEqual(value, { sampled: 2, exact: false, inboxTotal: 1300, unanswered: 1, unlabelled: 1, sourceUrl: 'https://mail.google.com/mail/u/0/#inbox' }, 'a thread that failed is left out of the sample');
  const whole = await loadInboxThreads(recorder((url, init) => (url.includes('/threads?') ? Response.json({ threads: [{ id: 'a' }] }) : handler(false)(url, init))).fetcher, new Budget(), 'synthetic-token', 1);
  assert.equal(whole.exact, true);
});

test('#509 a read that gets nothing back throws, so the section keeps its last value', async () => {
  const failing = async () => new Response('{}', { status: 500 });
  await assert.rejects(loadAppsScript(failing, new Budget(), 't'), /HTTP 500/);
  await assert.rejects(loadAppsScript(async () => Response.json({}), new Budget(), 't'), /unreadable file list/);
  await assert.rejects(loadMailLabels(async () => new Response('{}', { status: 401 }), new Budget(), 't'), /expired or was revoked/);
  await assert.rejects(loadDriveCleanup(async () => Response.json({ files: [] }), new Budget(0), 't', null), BudgetExceeded);
  const nothing = async (url) => (url.includes('/threads?') ? Response.json({ threads: [{ id: 'x' }] }) : new Response(batch([null]), { status: 200 }));
  await assert.rejects(loadInboxThreads(nothing, new Budget(), 't', null), /no inbox threads/);
});

test('#509 the readers say "not read" with null, never 0, and keep only well-formed rows', () => {
  for (const read of [readAppsScript, readRawSecrets, readDriveCleanup]) assert.equal(read(null).count, null);
  assert.deepEqual([readMailLabels(null).inUse, readMailLabels(null).total], [null, null]);
  assert.deepEqual([readInboxThreads(null).sampled, readInboxThreads(null).unanswered, readInboxThreads(null).unlabelled], [null, null, null]);
  const snapshot = { refreshedAt: NOW.toISOString(), sections: {
    rawSecrets: { value: { count: 2, complete: true, files: [{ name: 'a.env', url: 'https://drive.google.com/file/d/a' }, { name: '', url: 'https://x' }, { name: 'b', url: 'http://plain' }], patterns: ['secret', 3] }, updatedAt: NOW.toISOString(), error: null },
    mailLabels: { value: { inUse: 1, total: 2, counted: 2, labels: [{ name: 'Sample', threads: 3 }, { name: 'Broken', threads: 'x' }] }, updatedAt: NOW.toISOString(), error: null },
    inboxThreads: { value: { sampled: 50, exact: 'yes', unanswered: 4, unlabelled: 9 }, updatedAt: NOW.toISOString(), error: null },
  } };
  assert.deepEqual(readRawSecrets(snapshot).files.map((row) => [row.name, row.url]), [['a.env', 'https://drive.google.com/file/d/a'], ['b', '']]);
  assert.deepEqual(readRawSecrets(snapshot).patterns, ['secret']);
  assert.deepEqual(readMailLabels(snapshot).labels, [{ name: 'Sample', threads: 3, unread: null }], 'an unread count not read stays unknown');
  assert.equal(readInboxThreads(snapshot).exact, false, 'only true is exact');
});

test('#509 the six picks leave MISSING_SOURCES, become status sections on the Google page, and name their fix when refused', () => {
  for (const key of ['appsScript', 'rawSecrets', 'driveCleanup', 'mailLabels', 'unanswered', 'unlabelled']) assert.equal(key in MISSING_SOURCES, false, `${key} is connected`);
  // #511 connected the last two Google picks (mail volume and Script property names).
  for (const key of ['mailVolume', 'secrets']) assert.equal(key in MISSING_SOURCES, false, `${key} is connected since #511`);
  for (const name of PICKS) {
    assert.ok(SECTION_NAMES.includes(name) && STATUS_SECTIONS.includes(name) && GOOGLE_SECTIONS.includes(name), name);
  }
  assert.equal(GOOGLE_SCOPES.length, 4, 'no new Google scope');
  const sections = Object.fromEntries(PICKS.map((name) => [name, { value: null, updatedAt: null, error: 'Google API returned HTTP 403' }]));
  const snapshot = { refreshedAt: NOW.toISOString(), sections };
  assert.deepEqual(refusedSources(snapshot).map((row) => row.source).sort(), ['Gmail (inbox sample)', 'Gmail (labels)', 'Google Drive (Apps Script)', 'Google Drive (My Drive root)', 'Google Drive (secrets scan)']);
  assert.ok(chainBreaks(snapshot, NOW, [], PICKS).length >= PICKS.length, 'a refused pick is a chain break');
});
