import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { CONTENT_PACKAGE_SCHEMA, PROMOTION_API, diffHomepageContent, validateContentPackage } from '../lib/content-package.ts';
import { contentPromotionRequest } from '../lib/content-promotion-server.ts';
import { DEFAULT_HOMEPAGE_CONTENT, HOMEPAGE_POSTS } from '../lib/homepage-content.ts';
import { siteContentRequest } from '../lib/site-content-server.ts';

/**
 * Content promotion between environments (#164): owner-only export, package
 * validation, field diff, import as a draft only, provenance, and rollback by
 * restoring the version the import replaced.
 */

/** In-memory stand-in for an R2 bucket with etag-conditional writes (same as site-content tests). */
class Bucket {
  data = new Map(); version = 0;
  async put(key, value, options = {}) {
    const old = this.data.get(key);
    // Match both R2 conditions used by the editor: an ETag or first-write-only.
    if (options.onlyIf instanceof Headers && options.onlyIf.get('If-None-Match') === '*' && old) return null;
    if (options.onlyIf && !(options.onlyIf instanceof Headers) && old?.etag !== options.onlyIf.etagMatches) return null;
    const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value;
    const etag = String(++this.version);
    this.data.set(key, { bytes, etag });
    return { etag };
  }
  async get(key) { const item = this.data.get(key); return item ? { etag: item.etag, body: item.bytes, json: async () => JSON.parse(new TextDecoder().decode(item.bytes)) } : null; }
  async list({ prefix }) { return { objects: [...this.data.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false }; }
  async delete(keys) { for (const k of Array.isArray(keys) ? keys : [keys]) this.data.delete(k); }
}

const stagingSite = 'https://portfolio-staging.gemsforge.com';
const prodSite = 'https://www.gemsforge.com';
const ownerHeaders = (origin) => ({ 'oai-authenticated-user-id': 'owner-id', 'oai-authenticated-user-email': 'forgekeeper@gemsforge.com', Origin: origin });
const pages = JSON.parse(await readFile(new URL('../lib/static-pages.json', import.meta.url), 'utf8'));
const edited = (patch = {}) => ({ ...structuredClone(DEFAULT_HOMEPAGE_CONTENT), ...patch });
/** A valid staging export used to exercise production import failures. */
const testPackage = (patch = {}) => ({ schema: CONTENT_PACKAGE_SCHEMA, surface: 'homepage', source: { environment: 'staging', host: 'portfolio-staging.gemsforge.com', sha: null, versionId: '2026-12-07T10-00-00-000Z-abcdef12', publishedAt: '2026-12-07T10:00:00.000Z' }, exportedAt: '2026-12-07T11:00:00.000Z', exportedBy: 'forgekeeper@gemsforge.com', content: edited({ role: 'Staged' }), ...patch });

function promote(env, site, target, path, { method = 'GET', body, headers = ownerHeaders(site) } = {}) {
  const init = { method, headers: { ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) } };
  if (body) init.body = JSON.stringify(body);
  return contentPromotionRequest(new Request(site + PROMOTION_API + path, init), env, { deployTarget: target, deploySha: 'abc1234def' });
}
function content(env, site, path = '', { method = 'GET', body } = {}) {
  const init = { method, headers: { ...ownerHeaders(site), ...(body ? { 'Content-Type': 'application/json' } : {}) } };
  if (body) init.body = JSON.stringify(body);
  return siteContentRequest(new Request(site + '/api/site-content/homepage' + path, init), env, { homeHtml: pages['/'] });
}
async function publishOn(env, site, value) {
  assert.equal((await content(env, site, '', { method: 'PUT', body: { content: value, baseSavedAt: null } })).status, 200);
  const draft = (await (await content(env, site)).json()).draft;
  const res = await content(env, site, '/publish', { method: 'POST', body: { savedAt: draft.savedAt } });
  assert.equal(res.status, 200);
  return (await res.json()).published;
}

test('the promotion keys match the homepage editor storage', async () => {
  const promotion = await readFile(new URL('../lib/content-promotion-server.ts', import.meta.url), 'utf8');
  const editor = await readFile(new URL('../lib/site-content-server.ts', import.meta.url), 'utf8');
  assert.match(promotion, /HOMEPAGE_PREFIX = "site-content\/homepage\/"/);
  assert.match(editor, /PREFIX = "site-content\/homepage\/"/);
  for (const key of ['draft.json', 'published.json', 'versions/']) assert.ok(promotion.includes(key) && editor.includes(key), key);
});

test('anonymous and non-owner users cannot export, compare, import, or list imports', async () => {
  const env = { BUCKET: new Bucket() };
  for (const [path, method] of [['/export', 'GET'], ['/imports', 'GET'], ['/compare', 'POST'], ['/import', 'POST']]) {
    const anon = await promote(env, prodSite, 'production', path, { method, headers: { Origin: prodSite }, body: method === 'POST' ? {} : undefined });
    assert.equal(anon.status, 401, path);
    const other = await promote(env, prodSite, 'production', path, { method, headers: { 'oai-authenticated-user-id': 'x', 'oai-authenticated-user-email': 'other@example.com', Origin: prodSite }, body: method === 'POST' ? {} : undefined });
    assert.equal(other.status, 403, path);
    assert.equal(other.headers.get('Cache-Control'), 'private, no-store');
  }
  const crossSite = await promote(env, prodSite, 'production', '/import', { method: 'POST', headers: ownerHeaders('https://evil.example'), body: {} });
  assert.equal(crossSite.status, 403, 'cross-origin posts are refused');
});

test('staging exports a package, production compares it, imports it as a draft, and stays unchanged until publish', async () => {
  const staging = { BUCKET: new Bucket() };
  const production = { BUCKET: new Bucket() };
  const live = await publishOn(production, prodSite, edited({ role: 'Production role' }));
  await publishOn(staging, stagingSite, edited({ role: 'Reviewed staging role', highlights: ['One', 'Two'] }));

  assert.equal((await promote(production, prodSite, 'production', '/export', { method: 'GET' })).status, 200);
  const exported = await promote(staging, stagingSite, 'staging', '/export');
  assert.equal(exported.status, 200);
  assert.match(exported.headers.get('Content-Disposition'), /attachment; filename="homepage-staging-\d{4}-\d{2}-\d{2}\.json"/);
  const pkg = await exported.json();
  assert.equal(pkg.schema, CONTENT_PACKAGE_SCHEMA);
  assert.deepEqual({ environment: pkg.source.environment, host: pkg.source.host, sha: pkg.source.sha }, { environment: 'staging', host: 'portfolio-staging.gemsforge.com', sha: 'abc1234def' });
  assert.equal(pkg.exportedBy, 'forgekeeper@gemsforge.com');
  assert.ok(!JSON.stringify(pkg).match(/token|secret|account|BUCKET/i), 'no environment secrets or bindings');

  const compared = await promote(production, prodSite, 'production', '/compare', { method: 'POST', body: { package: pkg } });
  assert.equal(compared.status, 200);
  const { diff, publishedVersionId } = await compared.json();
  assert.equal(publishedVersionId, live.versionId);
  assert.deepEqual(diff.map((entry) => entry.field), ['role', 'highlights']);
  assert.deepEqual(diff[0], { field: 'role', label: diff[0].label, before: 'Production role', after: 'Reviewed staging role' });

  const draftBefore = (await (await content(production, prodSite)).json()).draft;
  const imported = await promote(production, prodSite, 'production', '/import', { method: 'POST', body: { package: pkg, baseSavedAt: draftBefore.savedAt } });
  assert.equal(imported.status, 201);
  const { record, draft } = await imported.json();
  assert.equal(record.replacesVersionId, live.versionId, 'records the rollback target');
  assert.equal(record.reviewer, 'forgekeeper@gemsforge.com');
  assert.equal(record.source.versionId, pkg.source.versionId);
  assert.equal(draft.importedFrom.importId, record.importId);

  const state = await (await content(production, prodSite)).json();
  assert.equal(state.published.versionId, live.versionId, 'production is unchanged until publish');
  assert.equal(state.draft.content.role, 'Reviewed staging role', 'the import is the editor draft');

  const history = await (await promote(production, prodSite, 'production', '/imports')).json();
  assert.equal(history.imports[0].publishedAs, null);
  const published = (await (await content(production, prodSite, '/publish', { method: 'POST', body: { savedAt: state.draft.savedAt } })).json()).published;
  const after = await (await promote(production, prodSite, 'production', '/imports')).json();
  assert.equal(after.imports[0].publishedAs, published.versionId, 'records the destination version');

  // Rollback is a content restore of the replaced version: no Worker rollback.
  // Restore checks the draft it was based on (#158), so send the current one.
  const current = await (await content(production, prodSite)).json();
  const restored = await content(production, prodSite, '/restore', { method: 'POST', body: { versionId: record.replacesVersionId, baseSavedAt: current.draft?.savedAt ?? null } });
  assert.equal(restored.status, 200);
  assert.equal((await restored.json()).published.content.role, 'Production role');
});

test('an import refuses to replace a draft that changed after the comparison', async () => {
  const production = { BUCKET: new Bucket() };
  await publishOn(production, prodSite, edited({ role: 'Live' }));
  const pkg = { schema: CONTENT_PACKAGE_SCHEMA, surface: 'homepage', source: { environment: 'staging', host: 'portfolio-staging.gemsforge.com', sha: null, versionId: '2026-12-07T10-00-00-000Z-abcdef12', publishedAt: '2026-12-07T10:00:00.000Z' }, exportedAt: '2026-12-07T11:00:00.000Z', exportedBy: 'forgekeeper@gemsforge.com', content: edited({ role: 'Staged' }) };
  const stale = await promote(production, prodSite, 'production', '/import', { method: 'POST', body: { package: pkg, baseSavedAt: '2020-01-01T00:00:00.000Z' } });
  assert.equal(stale.status, 409);
  assert.equal((await (await content(production, prodSite)).json()).draft.content.role, 'Live');
});

test('a first-draft race keeps the other tab’s draft and removes the rejected import audit', async () => {
  class RacingBucket extends Bucket {
    raced = false;
    async put(key, value, options) {
      // The other tab saves after import reads an empty draft, before its conditional write.
      if (key.includes('/imports/') && !this.raced) {
        this.raced = true;
        await super.put('site-content/homepage/draft.json', JSON.stringify({ content: edited({ role: 'Other tab' }), savedAt: '2026-12-07T12:00:00.000Z' }));
      }
      return super.put(key, value, options);
    }
  }
  const production = { BUCKET: new RacingBucket() };
  const response = await promote(production, prodSite, 'production', '/import', { method: 'POST', body: { package: testPackage(), baseSavedAt: null } });
  assert.equal(response.status, 409);
  assert.equal((await (await content(production, prodSite)).json()).draft.content.role, 'Other tab');
  assert.deepEqual((await (await promote(production, prodSite, 'production', '/imports')).json()).imports, []);
});

test('failed audit copy leaves the draft unchanged and permits a retry', async () => {
  class FailingBucket extends Bucket {
    failCopy = true;
    async put(key, value, options) {
      if (key.includes('/import-content/') && this.failCopy) {
        this.failCopy = false;
        throw new Error('storage copy failed');
      }
      return super.put(key, value, options);
    }
  }
  const production = { BUCKET: new FailingBucket() };
  const body = { package: testPackage(), baseSavedAt: null };
  await assert.rejects(promote(production, prodSite, 'production', '/import', { method: 'POST', body }), /storage copy failed/);
  assert.equal((await (await content(production, prodSite)).json()).draft, null);
  assert.deepEqual((await (await promote(production, prodSite, 'production', '/imports')).json()).imports, []);
  assert.equal((await promote(production, prodSite, 'production', '/import', { method: 'POST', body })).status, 201);
});

test('compare and import reject a package exported by a non-owner', async () => {
  const production = { BUCKET: new Bucket() };
  const body = { package: testPackage({ exportedBy: 'other@example.com' }), baseSavedAt: null };
  for (const action of ['/compare', '/import']) {
    const response = await promote(production, prodSite, 'production', action, { method: 'POST', body });
    assert.equal(response.status, 422);
    assert.ok((await response.json()).errors.some((error) => error.field === 'exportedBy'));
  }
  assert.equal((await (await content(production, prodSite)).json()).draft, null);
});

test('packages with an unsupported schema, the same environment, unsafe content, cross-environment links, or missing media are rejected', async () => {
  const destination = { environment: 'production', host: 'www.gemsforge.com' };
  const base = { schema: CONTENT_PACKAGE_SCHEMA, surface: 'homepage', source: { environment: 'staging', host: 'portfolio-staging.gemsforge.com', sha: 'abc1234', versionId: '2026-12-07T10-00-00-000Z-abcdef12', publishedAt: '2026-12-07T10:00:00.000Z' }, exportedAt: '2026-12-07T11:00:00.000Z', exportedBy: 'forgekeeper@gemsforge.com', content: edited() };
  assert.equal(validateContentPackage(base, destination).ok, true);
  const fieldsOf = (pkg) => { const r = validateContentPackage(pkg, destination); return r.ok ? [] : r.errors.map((e) => e.field); };
  assert.deepEqual(fieldsOf({ ...base, schema: 'gemsforge.site-content/2' }), ['schema']);
  assert.deepEqual(fieldsOf({ ...base, source: { ...base.source, environment: 'production' } }), ['source.environment']);
  assert.deepEqual(fieldsOf({ ...base, source: { ...base.source, sha: 'not-a-sha!' } }), ['source.sha']);
  assert.ok(fieldsOf({ ...base, content: edited({ name: '<script>x</script>' }) }).includes('name'));
  assert.ok(fieldsOf({ ...base, content: edited({ links: [{ label: 'Bad', href: 'javascript:alert(1)' }] }) }).some((f) => f.startsWith('links')));
  assert.deepEqual(fieldsOf({ ...base, content: edited({ links: [{ label: 'Résumé', href: 'https://portfolio-staging.gemsforge.com/resume/' }] }) }), ['links.0.href']);
  assert.deepEqual(fieldsOf({ ...base, content: edited({ links: [{ label: 'Other', href: 'https://aura-staging.gemsforge.com/' }] }) }), ['links.0.href']);
  assert.deepEqual(fieldsOf({ ...base, content: { ...edited(), extra: 'x' } }).length > 0, true, 'unknown fields');

  const production = { BUCKET: new Bucket() };
  const missingPhoto = { ...base, content: edited({ avatar: { src: '/api/media/11111111-2222-3333-4444-555555555555', alt: 'Portrait' } }) };
  const res = await promote(production, prodSite, 'production', '/compare', { method: 'POST', body: { package: missingPhoto } });
  assert.equal(res.status, 422);
  assert.deepEqual((await res.json()).errors.map((e) => e.field), ['avatar.src']);
  await production.BUCKET.put('portfolio/records/11111111-2222-3333-4444-555555555555.json', JSON.stringify({ published: true, kind: 'image' }));
  assert.equal((await promote(production, prodSite, 'production', '/compare', { method: 'POST', body: { package: missingPhoto } })).status, 200, 'a published production photo is accepted');
});

test('the diff lists only changed fields in homepage order, against the built page when nothing is published', () => {
  assert.deepEqual(diffHomepageContent(edited(), edited()), []);
  const first = diffHomepageContent(null, edited());
  // The top bar handle comes first in homepage order (#235).
  assert.equal(first[0].field, 'handle');
  assert.equal(first[1].field, 'name');
  assert.equal(first[0].before, '');
  const links = diffHomepageContent(edited(), edited({ links: [{ label: 'GitHub', href: 'https://github.com/GemCode' }] }));
  assert.deepEqual(links.map((e) => e.field), ['links']);
  assert.equal(links[0].after, 'GitHub → https://github.com/GemCode');
  const hiddenPosts = diffHomepageContent(edited(), edited({ hiddenPosts: [HOMEPAGE_POSTS[0].slug] }));
  assert.deepEqual(hiddenPosts.map((entry) => entry.field), ['hiddenPosts']);
  assert.equal(hiddenPosts[0].after, HOMEPAGE_POSTS[0].label);
  const stats = diffHomepageContent(edited(), edited({ stats: [{ value: '9', label: 'projects' }] }));
  assert.deepEqual(stats.map((entry) => [entry.field, entry.after]), [['stats', '9 projects']]);
});

test('the worker routes the promotion API before the public pages', async () => {
  const worker = await readFile(new URL('../build/sites-worker.ts', import.meta.url), 'utf8');
  assert.ok(worker.indexOf('PROMOTION_API') < worker.indexOf("url.pathname.startsWith('/knowledge/')"));
  assert.match(worker, /contentPromotionRequest\(request,env,\{deployTarget:deploy\.DEPLOY_TARGET,deploySha:deploy\.DEPLOY_SHA\}\)/);
});

test('content promotion reviews imports in the main column with actions in the top bar (#235)', async () => {
  const component = await readFile(new URL('../components/content-promotion.tsx', import.meta.url), 'utf8');
  assert.match(component, /actionsSlot \? createPortal\(actions, actionsSlot\) : actions/);
  assert.match(component, /className="ws-grid ws-grid-aside"/);
  assert.match(component, /<aside className="ws-aside promo-aside"/);
  // Import stays disabled until a checked package with changes is under review.
  assert.match(component, /disabled=\{!canImport \|\| busy\}/);
});
