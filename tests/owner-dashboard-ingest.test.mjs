import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  INGEST_TIMESTAMP_META, MAX_INGEST_BYTES, OWNER_DASHBOARD_INGEST_API, SNAPSHOT_KEY, ownerDashboardIngest, signIngest,
} from '../lib/owner-dashboard-ingest.ts';
import { ownerDashboardRequest } from '../lib/owner-dashboard-server.ts';

/**
 * Signed snapshot ingest (#210): only a push signed with the shared secret,
 * fresh, newer than the last one, small, and schema-valid is stored. Every
 * other request is rejected and leaves the stored snapshot untouched. The
 * secret here is a test value; the real one is a Worker secret.
 */

const site = 'https://www.gemsforge.com';
const SECRET = 'test-only-secret-not-used-anywhere';
const NOW = Date.parse('2026-12-07T15:00:00Z');
const clock = () => NOW;
const seconds = (ms = NOW) => String(Math.floor(ms / 1000));

/**
 * R2 stand-in with etags and conditional puts: `onlyIf.etagMatches` and the
 * `If-None-Match: *` header make `put` return null when the object changed
 * since it was read, as R2 does. `headDelay` holds reads open to stage races.
 */
class Bucket {
  constructor() { this.objects = new Map(); this.version = 0; this.headDelay = 0; }
  async head(key) {
    const o = this.objects.get(key);
    const snapshot = o ? { etag: o.etag, customMetadata: o.meta } : null;
    if (this.headDelay) await new Promise((resolve) => setTimeout(resolve, this.headDelay));
    return snapshot;
  }
  async get(key) { const o = this.objects.get(key); return o ? { json: async () => JSON.parse(o.text) } : null; }
  async put(key, text, options = {}) {
    const existing = this.objects.get(key);
    const only = options.onlyIf;
    if (only instanceof Headers && only.get('If-None-Match') === '*' && existing) return null;
    if (only && !(only instanceof Headers) && only.etagMatches && only.etagMatches !== existing?.etag) return null;
    this.version += 1;
    this.objects.set(key, { text, meta: options.customMetadata ?? {}, etag: `v${this.version}` });
    return { etag: `v${this.version}` };
  }
}

const snapshot = (refreshedAt = '2026-12-07T14:59:00Z') => ({
  refreshedAt,
  sections: { projects: { value: { activeCount: 2 }, updatedAt: refreshedAt, error: null }, extra: { value: 'dropped' } },
});

/** Builds a push; `sign` overrides let tests forge or tamper with it. */
async function push({ body = JSON.stringify(snapshot()), ts = seconds(), secret = SECRET, signature, method = 'POST', headers = {} } = {}) {
  const sig = signature ?? await signIngest(secret, ts, body);
  return new Request(site + OWNER_DASHBOARD_INGEST_API, {
    method, body: method === 'GET' ? undefined : body,
    headers: { 'Content-Type': 'application/json', 'X-Dashboard-Timestamp': ts, 'X-Dashboard-Signature': sig, ...headers },
  });
}
const env = () => ({ BUCKET: new Bucket(), DASHBOARD_INGEST_SECRET: SECRET });

test('a valid signed push stores the validated snapshot and records its timestamp', async () => {
  const e = env();
  const response = await ownerDashboardIngest(await push(), e, clock);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, refreshedAt: '2026-12-07T14:59:00Z' });
  const stored = e.BUCKET.objects.get(SNAPSHOT_KEY);
  assert.equal(stored.meta[INGEST_TIMESTAMP_META], seconds());
  assert.equal(JSON.parse(stored.text).sections.extra, undefined, 'unknown sections are dropped');
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
});

test('forged pushes are rejected and store nothing', async () => {
  const cases = {
    'wrong secret': await push({ secret: 'someone-else' }),
    'tampered body': await (async () => { const r = await push(); const sig = r.headers.get('X-Dashboard-Signature'); return push({ body: JSON.stringify(snapshot('2026-12-07T14:00:00Z')), signature: sig }); })(),
    'tampered timestamp': await (async () => { const r = await push(); return push({ ts: String(Number(seconds()) + 1), signature: r.headers.get('X-Dashboard-Signature') }); })(),
    'unsigned': new Request(site + OWNER_DASHBOARD_INGEST_API, { method: 'POST', body: JSON.stringify(snapshot()) }),
    'malformed signature': await push({ signature: 'not-hex' }),
  };
  for (const [name, request] of Object.entries(cases)) {
    const e = env();
    const response = await ownerDashboardIngest(request, e, clock);
    assert.equal(response.status, 401, name);
    assert.equal(e.BUCKET.objects.size, 0, `${name} stored nothing`);
  }
});

test('stale, future, and replayed pushes are rejected', async () => {
  for (const [name, ts] of [['older than 5 minutes', seconds(NOW - 301_000)], ['from the future', seconds(NOW + 301_000)]]) {
    const e = env();
    assert.equal((await ownerDashboardIngest(await push({ ts }), e, clock)).status, 401, name);
    assert.equal(e.BUCKET.objects.size, 0, name);
  }
  const e = env();
  const first = await push();
  const replay = first.clone();
  assert.equal((await ownerDashboardIngest(first, e, clock)).status, 200);
  const again = await ownerDashboardIngest(replay, e, clock);
  assert.equal(again.status, 409, 'the identical push cannot be replayed');
  const older = await ownerDashboardIngest(await push({ ts: seconds(NOW - 60_000), body: JSON.stringify(snapshot('2026-12-07T13:00:00Z')) }), e, clock);
  assert.equal(older.status, 409, 'an older signed push cannot overwrite a newer one');
  assert.equal(JSON.parse(e.BUCKET.objects.get(SNAPSHOT_KEY).text).refreshedAt, '2026-12-07T14:59:00Z');
});

test('QA: when two pushes race, the older one cannot overwrite the newer snapshot', async () => {
  for (const order of ['newer first', 'older first']) {
    const e = env();
    e.BUCKET.headDelay = 5; // both pushes read "no snapshot yet" before either writes
    const newer = push({ ts: seconds(NOW), body: JSON.stringify(snapshot('2026-12-07T14:59:00Z')) });
    const older = push({ ts: seconds(NOW - 30_000), body: JSON.stringify(snapshot('2026-12-07T14:58:00Z')) });
    const requests = order === 'newer first' ? [await newer, await older] : [await older, await newer];
    const statuses = await Promise.all(requests.map((request) => ownerDashboardIngest(request, e, clock)));
    assert.deepEqual(statuses.map((r) => r.status).sort(), [200, 409], order);
    // Whichever won, a later retry of the newer push must still be able to land, and the older must never replace it.
    const saved = JSON.parse(e.BUCKET.objects.get(SNAPSHOT_KEY).text).refreshedAt;
    if (saved !== '2026-12-07T14:59:00Z') {
      e.BUCKET.headDelay = 0;
      assert.equal((await ownerDashboardIngest(await push({ ts: seconds(NOW + 1_000), body: JSON.stringify(snapshot('2026-12-07T14:59:30Z')) }), e, clock)).status, 200, `${order}: the next newer push lands`);
    }
  }
});

test('oversized pushes are rejected before signature work, even when streamed without a length', async () => {
  const big = JSON.stringify({ refreshedAt: null, sections: {}, pad: 'x'.repeat(MAX_INGEST_BYTES) });
  const e = env();
  assert.equal((await ownerDashboardIngest(await push({ body: big }), e, clock)).status, 413);
  const stream = new ReadableStream({ start(c) { for (let i = 0; i < 5; i += 1) c.enqueue(new TextEncoder().encode('x'.repeat(MAX_INGEST_BYTES / 4))); c.close(); } });
  const chunked = new Request(site + OWNER_DASHBOARD_INGEST_API, { method: 'POST', body: stream, duplex: 'half', headers: { 'X-Dashboard-Timestamp': seconds(), 'X-Dashboard-Signature': 'a'.repeat(64) } });
  assert.equal((await ownerDashboardIngest(chunked, e, clock)).status, 413);
  assert.equal(e.BUCKET.objects.size, 0);
});

test('signed but malformed snapshots are rejected; setup and method errors are clear', async () => {
  const e = env();
  assert.equal((await ownerDashboardIngest(await push({ body: '{not json' }), e, clock)).status, 422);
  assert.equal((await ownerDashboardIngest(await push({ body: JSON.stringify({ refreshedAt: 'soon', sections: {} }) }), e, clock)).status, 422);
  assert.equal(e.BUCKET.objects.size, 0);
  assert.equal((await ownerDashboardIngest(await push(), { BUCKET: new Bucket() }, clock)).status, 503, 'no secret configured');
  assert.equal((await ownerDashboardIngest(await push({ method: 'GET' }), e, clock)).status, 405);
});

test('the dashboard API routes ingest by signature, not owner sign-in, and keeps the read path owner-only', async () => {
  const e = env();
  const stored = await ownerDashboardRequest(await push({ ts: seconds(Date.now()) }), e);
  assert.equal(stored.status, 200, 'a signed push needs no owner session');
  const read = await ownerDashboardRequest(new Request(site + '/api/owner-dashboard'), e);
  assert.equal(read.status, 401, 'reading still requires the owner');
  const source = await readFile(new URL('../lib/owner-dashboard-ingest.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /DASHBOARD_INGEST_SECRET\s*[:=]\s*["'`]/, 'no secret value in source');
});
