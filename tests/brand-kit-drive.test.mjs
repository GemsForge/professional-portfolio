import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { BRAND_KIT_API } from '../lib/brand-kit-content.ts';
import { BRAND_GUIDE_DOC } from '../lib/brand-guide.ts';
import { brandKitRequest } from '../lib/brand-kit-server.ts';

/**
 * Brand kit Drive update, retired (#369): the live brand guide is the BRAND
 * Google Doc, so the studio points to it and never writes to Drive. Replaces
 * the #240 tests for the service-account write.
 */

class Bucket {
  data = new Map();
  async put(key, value) { this.data.set(key, value); return { etag: '1' }; }
  async get(key) { return this.data.has(key) ? { json: async () => JSON.parse(this.data.get(key)) } : null; }
  async list() { return { objects: [], truncated: false }; }
}

const site = 'https://www.gemsforge.com';
const owner = { 'oai-authenticated-user-id': 'owner', 'oai-authenticated-user-email': 'forgekeeper@gemsforge.com', Origin: site };
function call(env, path = '', { method = 'GET', body, headers = owner } = {}) {
  const init = { method, headers: { ...headers } };
  if (body) { init.body = JSON.stringify(body); init.headers['Content-Type'] = 'application/json'; }
  return brandKitRequest(new Request(site + BRAND_KIT_API + path, init), env);
}

test('the live brand guide is the BRAND Google Doc', () => {
  assert.equal(BRAND_GUIDE_DOC.title, 'BRAND');
  assert.match(BRAND_GUIDE_DOC.url, /^https:\/\/docs\.google\.com\/document\/d\/1IltdRiHmGQZbzRMXBiH0Hfmc56eP2eb7fiTCk2Jka5I\//);
});

test('GET /drive points to the Doc; only the owner can ask', async () => {
  const env = { BUCKET: new Bucket() };
  const status = await (await call(env, '/drive')).json();
  assert.deepEqual(status, { retired: true, title: 'BRAND', url: BRAND_GUIDE_DOC.url });
  assert.equal((await call(env, '/drive', { headers: {} })).status, 401);
});

test('POST /drive is refused with 410 and writes nothing, even with the old secret set', async () => {
  const env = { BUCKET: new Bucket(), GOOGLE_DRIVE_SERVICE_ACCOUNT: '{"client_email":"x@y.z"}' };
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; throw new Error('no network'); };
  try {
    const response = await call(env, '/drive', { method: 'POST', body: { baseSavedAt: null } });
    assert.equal(response.status, 410);
    const body = await response.json();
    assert.match(body.error, /BRAND Google Doc/);
    assert.equal(body.url, BRAND_GUIDE_DOC.url);
  } finally { globalThis.fetch = realFetch; }
  assert.equal(calls, 0, 'no call to Google');
  assert.equal(env.BUCKET.data.size, 0);
});

test('the editor links the Doc instead of offering a Drive write, and the docs say why', async () => {
  const [kit, block, doc, readme] = await Promise.all([
    readFile(new URL('../components/brand-kit.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/brand-drive-update.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../docs/brand-kit-drive.md', import.meta.url), 'utf8'),
    readFile(new URL('../README.md', import.meta.url), 'utf8'),
  ]);
  assert.match(kit, /<BrandGuideLink \/>/);
  assert.doesNotMatch(kit, /BrandDriveUpdate/);
  assert.match(block, /BRAND_GUIDE_DOC\.url/);
  assert.doesNotMatch(block, /fetch\(/);
  assert.match(doc, /Retired 13 Dec 2026/);
  assert.ok(doc.includes(BRAND_GUIDE_DOC.url));
  assert.match(doc, /superseded history copy/);
  assert.doesNotMatch(doc, /npx wrangler secret put|Update BRAND\.md in Drive/);
  assert.doesNotMatch(readme, /The studio is the source of truth/);
  assert.ok(readme.includes(BRAND_GUIDE_DOC.url), 'README links to the live BRAND Doc');
  assert.match(readme, /superseded history copy/);
});
