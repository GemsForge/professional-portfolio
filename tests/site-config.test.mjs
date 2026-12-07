import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { GEMSFORGE_SITE, SITE_CONFIG, assertValidSiteConfig, siteOriginFor, validateSiteConfig } from '../lib/site-config.mjs';
import { PRODUCTION_TARGET, resolveDeployTarget, workerConfigFor } from '../scripts/deploy-target.mjs';
import { OWNER_EMAILS } from '../lib/media-server.ts';

/**
 * Reusable site template (#165): one validated site configuration drives the
 * deploy target and owner identities, and a fictional sample site can be
 * configured without touching core code.
 */

const sample = JSON.parse(await readFile(new URL('../docs/templates/sample-site.config.json', import.meta.url), 'utf8'));

test('the GemsForge configuration is valid and produces exactly the current production target and owners', () => {
  assert.deepEqual(validateSiteConfig(GEMSFORGE_SITE), []);
  assert.deepEqual({ ...PRODUCTION_TARGET }, {
    target: 'production',
    workerName: 'gemsforge-portfolio',
    hosts: ['gemsforge.com', 'www.gemsforge.com'],
    bucketName: 'gemsforge-portfolio',
    accessTeamDomain: 'https://gemsforge.cloudflareaccess.com',
    accessAud: '9ed3bdf469b8804850890ccc9723d3fabff2ffdf64d6ac7a69d71874011824ee',
  });
  assert.deepEqual([...OWNER_EMAILS].sort(), [...GEMSFORGE_SITE.ownerEmails].sort());
  assert.equal(SITE_CONFIG, GEMSFORGE_SITE, 'this checkout still builds the GemsForge site');
  assert.equal(siteOriginFor(SITE_CONFIG), 'https://www.gemsforge.com');
});

test('a fictional sample site configures its own production and staging without GemsForge values', () => {
  assert.deepEqual(validateSiteConfig(sample), []);
  const production = workerConfigFor(resolveDeployTarget({}, sample), 'BUCKET');
  assert.equal(production.name, 'harbor-pottery-site');
  assert.equal(siteOriginFor(sample), 'https://www.harbor-pottery.example');
  assert.deepEqual(production.routes.map((r) => r.pattern), ['harbor-pottery.example', 'www.harbor-pottery.example']);
  assert.doesNotMatch(JSON.stringify(production), /gemsforge/i, 'no GemsForge identifiers leak into another site');

  const stagingEnv = {
    DEPLOY_TARGET: 'staging',
    CF_STAGING_WORKER_NAME: 'harbor-pottery-site-staging',
    STAGING_ALLOWED_HOST: sample.staging.hostSuggestion,
    CF_STAGING_R2_BUCKET_NAME: 'harbor-pottery-site-staging',
    CF_STAGING_ACCESS_AUD: '0000000000000000000000000000000000000000000000000000000000000002',
  };
  const staging = resolveDeployTarget(stagingEnv, sample);
  assert.equal(staging.accessTeamDomain, sample.production.accessTeamDomain);
  assert.throws(() => resolveDeployTarget({ ...stagingEnv, CF_STAGING_R2_BUCKET_NAME: sample.production.bucketName }, sample), /R2 bucket/, 'staging isolation applies to every site');
  assert.throws(() => resolveDeployTarget({ ...stagingEnv, STAGING_ALLOWED_HOST: 'www.harbor-pottery.example' }, sample), /hostname/);
});

test('invalid configurations are reported, including pasted secrets and shared staging hosts', () => {
  const broken = structuredClone(sample);
  broken.ownerEmails = ['Owner@Harbor-Pottery.example'];
  broken.production.accessAud = 'short';
  broken.production.apiToken = 'abc';
  broken.production.hosts = [{ privateKey: 'abc' }, 'www.harbor-pottery.example'];
  broken.production.canonicalHost = 'other.example';
  broken.staging.hostSuggestion = 'www.harbor-pottery.example';
  const errors = validateSiteConfig(broken);
  for (const field of ['ownerEmails.0', 'production.accessAud', 'production.apiToken', 'production.hosts.0.privateKey', 'production.canonicalHost', 'staging.hostSuggestion']) {
    assert.ok(errors.some((e) => e.startsWith(field)), field);
  }
  assert.throws(() => assertValidSiteConfig(broken), /Invalid site configuration.*production\.canonicalHost/s);
  assert.deepEqual(validateSiteConfig(null), ['Configuration must be an object.']);
});

test('owner identities and production identifiers are no longer hard-coded in core code', async () => {
  const media = await readFile(new URL('../lib/media-server.ts', import.meta.url), 'utf8');
  const deploy = await readFile(new URL('../scripts/deploy-target.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(media, /@gmail\.com|@gemsforge\.com/);
  assert.doesNotMatch(deploy, /9ed3bdf469b8|"gemsforge-portfolio"/);
});
