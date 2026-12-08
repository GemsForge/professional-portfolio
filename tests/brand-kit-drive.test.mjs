import assert from 'node:assert/strict';
import { createVerify, generateKeyPairSync } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { BRAND_KIT_API, DEFAULT_BRAND_KIT } from '../lib/brand-kit-content.ts';
import { BRAND_SOURCE } from '../lib/brand-guide.ts';
import { brandKitRequest } from '../lib/brand-kit-server.ts';
import { parseServiceAccount } from '../lib/google-drive.ts';

/**
 * Brand kit Drive update (#240): the owner replaces BRAND.md in Drive with the
 * saved kit through a service account. Google is stubbed with `fetch`; the
 * stub checks the signed assertion against the key's public half.
 */

class Bucket {
  data = new Map(); version = 0;
  async put(key, value, options = {}) { const old = this.data.get(key); const cond = options.onlyIf; if (cond instanceof Headers ? cond.get('If-None-Match') === '*' && old : cond && old?.etag !== cond.etagMatches) return null; const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value; const etag = String(++this.version); this.data.set(key, { bytes, etag }); return { etag }; }
  async get(key) { const item = this.data.get(key); return item ? { etag: item.etag, body: item.bytes, json: async () => JSON.parse(new TextDecoder().decode(item.bytes)) } : null; }
  async list({ prefix }) { return { objects: [...this.data.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false }; }
}

const site = 'https://www.gemsforge.com';
const owner = { 'oai-authenticated-user-id': 'owner', 'oai-authenticated-user-email': 'forgekeeper@gemsforge.com', Origin: site };
function call(env, path = '', { method = 'GET', body, headers = owner } = {}) {
  const init = { method, headers: { ...headers } };
  if (body) { init.body = JSON.stringify(body); init.headers['Content-Type'] = 'application/json'; }
  return brandKitRequest(new Request(site + BRAND_KIT_API + path, init), env);
}

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const KEY = JSON.stringify({
  type: 'service_account',
  client_email: 'brand-kit@gemsforge-studio.iam.gserviceaccount.com',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  token_uri: 'https://oauth2.googleapis.com/token',
});

/** Fake Google: a token endpoint that verifies the JWT, and one Drive file. */
function fakeGoogle({ modifiedTime = BRAND_SOURCE.modifiedTime, patchStatus = 200 } = {}) {
  const drive = { modifiedTime, body: null, patches: 0, tokens: 0 };
  const fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    if (url.href === 'https://oauth2.googleapis.com/token') {
      const assertion = new URLSearchParams(String(init.body)).get('assertion');
      const [header, claims, signature] = assertion.split('.');
      const verify = createVerify('RSA-SHA256');
      verify.update(`${header}.${claims}`);
      assert.equal(verify.verify(publicKey, Buffer.from(signature, 'base64url')), true, 'assertion is signed with the key');
      const payload = JSON.parse(Buffer.from(claims, 'base64url').toString());
      assert.equal(payload.scope, 'https://www.googleapis.com/auth/drive');
      assert.equal(payload.iss, 'brand-kit@gemsforge-studio.iam.gserviceaccount.com');
      drive.tokens += 1;
      return Response.json({ access_token: 'token-1', expires_in: 3600 });
    }
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer token-1');
    assert.ok(url.pathname.endsWith(`/files/${BRAND_SOURCE.driveFileId}`), url.pathname);
    if (init.method === 'PATCH') {
      assert.equal(url.searchParams.get('uploadType'), 'media');
      if (patchStatus !== 200) return new Response('{}', { status: patchStatus });
      drive.patches += 1;
      drive.body = String(init.body);
      drive.modifiedTime = new Date(Date.parse(drive.modifiedTime) + 60_000).toISOString();
    }
    return Response.json({ id: BRAND_SOURCE.driveFileId, name: 'BRAND.md', modifiedTime: drive.modifiedTime });
  };
  return { drive, fetch };
}

async function withGoogle(google, run) {
  const original = globalThis.fetch;
  globalThis.fetch = google.fetch;
  try { return await run(); } finally { globalThis.fetch = original; }
}

async function savedKit(env, name = 'GemsForge') {
  const content = { ...JSON.parse(JSON.stringify(DEFAULT_BRAND_KIT)), identity: { name, tagline: 'Forged with care' } };
  const response = await call(env, '', { method: 'PUT', body: { content, baseSavedAt: null } });
  return (await response.json()).saved.savedAt;
}

test('the secret must be a service account key', () => {
  assert.equal(parseServiceAccount(undefined), null);
  assert.equal(parseServiceAccount('not json'), null);
  assert.equal(parseServiceAccount(JSON.stringify({ client_email: 'a@b.c', private_key: 'nope' })), null);
  assert.equal(parseServiceAccount(KEY)?.client_email, 'brand-kit@gemsforge-studio.iam.gserviceaccount.com');
});

test('without the secret the studio explains setup and refuses the update', async () => {
  const env = { BUCKET: new Bucket() };
  const status = await (await call(env, '/drive')).json();
  assert.equal(status.configured, false);
  assert.equal(status.fileId, BRAND_SOURCE.driveFileId);
  const savedAt = await savedKit(env);
  const response = await call(env, '/drive', { method: 'POST', body: { baseSavedAt: savedAt } });
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /not set up/);
});

test('only the owner, from this site, with the latest save, can update Drive', async () => {
  const env = { BUCKET: new Bucket(), GOOGLE_DRIVE_SERVICE_ACCOUNT: KEY };
  const google = fakeGoogle();
  await withGoogle(google, async () => {
    assert.equal((await call(env, '/drive', { method: 'POST', body: { baseSavedAt: null } })).status, 409, 'nothing saved yet');
    const savedAt = await savedKit(env);
    assert.equal((await call(env, '/drive', { headers: {} })).status, 401);
    assert.equal((await call(env, '/drive', { method: 'POST', body: { baseSavedAt: savedAt }, headers: { ...owner, 'oai-authenticated-user-email': 'someone@else.com' } })).status, 403);
    assert.equal((await call(env, '/drive', { method: 'POST', body: { baseSavedAt: savedAt }, headers: { ...owner, Origin: 'https://evil.example' } })).status, 403);
    assert.equal((await call(env, '/drive', { method: 'POST', body: { baseSavedAt: 'stale' } })).status, 409);
  });
  assert.equal(google.drive.patches, 0);
});

test('an update writes the saved kit as BRAND.md and records it; a later update needs no confirmation', async () => {
  const env = { BUCKET: new Bucket(), GOOGLE_DRIVE_SERVICE_ACCOUNT: KEY };
  const google = fakeGoogle();
  await withGoogle(google, async () => {
    const savedAt = await savedKit(env, 'GemsForge <Studio>');
    const response = await call(env, '/drive', { method: 'POST', body: { baseSavedAt: savedAt } });
    assert.equal(response.status, 200);
    const { lastUpdate } = await response.json();
    assert.equal(lastUpdate.savedAt, savedAt);
    assert.equal(lastUpdate.modifiedTime, google.drive.modifiedTime);
    assert.match(google.drive.body, /^# GemsForge \\<Studio\\> brand guide/);
    assert.deepEqual((await (await call(env, '/drive')).json()).lastUpdate, lastUpdate);

    const again = await call(env, '/drive', { method: 'POST', body: { baseSavedAt: savedAt } });
    assert.equal(again.status, 200, 'Drive unchanged since the studio wrote it');
    assert.equal(google.drive.patches, 2);
  });
});

test('an edit made in Drive stops the update until the owner confirms overwrite', async () => {
  const env = { BUCKET: new Bucket(), GOOGLE_DRIVE_SERVICE_ACCOUNT: KEY };
  const google = fakeGoogle({ modifiedTime: '2026-12-08T10:00:00.000Z' });
  await withGoogle(google, async () => {
    const savedAt = await savedKit(env);
    const refused = await call(env, '/drive', { method: 'POST', body: { baseSavedAt: savedAt } });
    assert.equal(refused.status, 409);
    const body = await refused.json();
    assert.equal(body.driveChanged, true);
    assert.match(body.error, /edited in Drive/);
    assert.equal(google.drive.patches, 0, 'nothing written before confirmation');
    google.drive.modifiedTime = '2026-12-08T10:05:00.000Z';
    const stale = await call(env, '/drive', { method: 'POST', body: { baseSavedAt: savedAt, overwriteModifiedTime: body.driveModifiedTime } });
    assert.equal(stale.status, 409, 'a Drive edit made after the confirmation asks again');
    assert.equal(google.drive.patches, 0);
    const forced = await call(env, '/drive', { method: 'POST', body: { baseSavedAt: savedAt, overwriteModifiedTime: (await stale.json()).driveModifiedTime } });
    assert.equal(forced.status, 200);
    assert.equal(google.drive.patches, 1);
  });
});

test('Drive permission problems come back as a message that says what to fix', async () => {
  const env = { BUCKET: new Bucket(), GOOGLE_DRIVE_SERVICE_ACCOUNT: KEY };
  const google = fakeGoogle({ patchStatus: 403 });
  await withGoogle(google, async () => {
    const savedAt = await savedKit(env);
    const response = await call(env, '/drive', { method: 'POST', body: { baseSavedAt: savedAt } });
    assert.equal(response.status, 502);
    assert.match((await response.json()).error, /Share it as Editor/);
    assert.equal(await env.BUCKET.get('brand-kit/drive.json'), null);
  });
});

test('the editor offers the Drive update next to the downloads and documents setup', async () => {
  const [kit, block, doc] = await Promise.all([
    readFile(new URL('../components/brand-kit.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/brand-drive-update.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../docs/brand-kit-drive.md', import.meta.url), 'utf8'),
  ]);
  assert.match(kit, /<BrandDriveUpdate savedAt=\{saved\?\.savedAt \?\? null\} dirty=\{dirty\} \/>/);
  assert.match(block, /role="status" aria-live="polite"/);
  assert.match(block, /window\.confirm/);
  assert.match(doc, /wrangler secret put GOOGLE_DRIVE_SERVICE_ACCOUNT/);
});
