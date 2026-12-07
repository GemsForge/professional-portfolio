import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEPLOY_ENVIRONMENTS, resolveDeployEnvironment, workerSettings } from '../scripts/deploy-environments.mjs';
import { deployConfigProblems } from '../scripts/verify-deploy-config.mjs';
import { isAccessRedirect, runSmokeChecks } from '../scripts/smoke-deploy.mjs';
import { withDeployHeaders } from '../lib/deploy-headers.ts';

const SHA = 'a'.repeat(40);
const STAGING_AUD = 'b'.repeat(64);

/** Shapes Worker settings the way the Cloudflare plugin writes dist/server/wrangler.json. */
const generated = (settings) => ({
  name: settings.name, routes: settings.routes, workers_dev: settings.workers_dev, vars: settings.vars,
  r2_buckets: [{ binding: 'BUCKET', bucket_name: settings.bucket }],
});

test('production stays the default build and keeps the live Worker settings', () => {
  const target = resolveDeployEnvironment({});
  assert.equal(target.name, 'production');
  const settings = workerSettings(target, SHA);
  assert.equal(settings.name, 'gemsforge-portfolio');
  assert.deepEqual(settings.routes.map((r) => r.pattern).sort(), ['gemsforge.com', 'www.gemsforge.com']);
  assert.equal(settings.bucket, 'gemsforge-portfolio');
  assert.equal(settings.vars.ACCESS_AUD, '9ed3bdf469b8804850890ccc9723d3fabff2ffdf64d6ac7a69d71874011824ee');
  assert.equal(settings.vars.DEPLOY_SHA, SHA);
  assert.equal(workerSettings(target, undefined).vars.DEPLOY_SHA, 'local');
});

test('staging is isolated and requires its own Access audience', () => {
  assert.throws(() => resolveDeployEnvironment({ PORTFOLIO_DEPLOY_ENV: 'staging' }), /ACCESS_AUD/);
  assert.throws(() => resolveDeployEnvironment({ PORTFOLIO_DEPLOY_ENV: 'preview' }), /must be one of/);
  const settings = workerSettings(resolveDeployEnvironment({ PORTFOLIO_DEPLOY_ENV: 'staging', ACCESS_AUD: STAGING_AUD }), SHA);
  const production = DEPLOY_ENVIRONMENTS.production;
  assert.equal(settings.name, 'gemsforge-portfolio-staging');
  assert.deepEqual(settings.routes, [{ pattern: 'portfolio-staging.gemsforge.com', custom_domain: true }]);
  assert.notEqual(settings.bucket, production.bucket);
  assert.equal(settings.workers_dev, false);
  assert.equal(settings.vars.DEPLOY_ENVIRONMENT, 'staging');
});

test('the pre-deploy guard accepts matching configs and refuses crossed ones', () => {
  const staging = generated(workerSettings(resolveDeployEnvironment({ PORTFOLIO_DEPLOY_ENV: 'staging', ACCESS_AUD: STAGING_AUD }), SHA));
  const production = generated(workerSettings(resolveDeployEnvironment({}), SHA));
  assert.deepEqual(deployConfigProblems(staging, 'staging', SHA), []);
  assert.deepEqual(deployConfigProblems(production, 'production', SHA), []);

  const crossed = deployConfigProblems(production, 'staging', SHA);
  assert.ok(crossed.some((p) => p.includes('production Worker')));
  assert.ok(crossed.some((p) => p.includes('production domains')));
  assert.ok(crossed.some((p) => p.includes('production bucket')));
  assert.ok(deployConfigProblems(staging, 'production', SHA).length > 0);
  assert.match(deployConfigProblems(production, 'production', 'c'.repeat(40)).join(), /DEPLOY_SHA/);
  assert.deepEqual(deployConfigProblems(production, 'preview', SHA), ['Unknown environment "preview".']);
});

test('Worker responses carry the deployment stamp, and staging is not indexed', async () => {
  const redirect = Response.redirect('https://portfolio-staging.gemsforge.com/admin/', 302);
  const staged = withDeployHeaders(redirect, { DEPLOY_ENVIRONMENT: 'staging', DEPLOY_SHA: SHA });
  assert.equal(staged.status, 302);
  assert.equal(staged.headers.get('x-deploy-sha'), SHA);
  assert.equal(staged.headers.get('x-robots-tag'), 'noindex, nofollow');

  const live = withDeployHeaders(new Response('home', { headers: { 'X-Robots-Tag': 'all' } }), { DEPLOY_ENVIRONMENT: 'production', DEPLOY_SHA: SHA });
  assert.equal(live.headers.get('x-deploy-environment'), 'production');
  assert.equal(live.headers.get('x-robots-tag'), 'all');
  assert.equal(await live.text(), 'home');

  const local = new Response('dev');
  assert.equal(withDeployHeaders(local, {}), local);
});

/** Fake site: answers each smoke path the way a healthy (or broken) deployment would. */
function fakeSite({ sha = SHA, environment = 'staging', adminLocation = 'https://gemsforge.cloudflareaccess.com/cdn-cgi/access/login/x' } = {}) {
  const calls = [];
  const fetchImpl = async (url) => {
    const { pathname, search } = new URL(url);
    calls.push(pathname + search);
    const stamp = { 'x-deploy-environment': environment, 'x-deploy-sha': sha };
    if (pathname === '/') return new Response('home', { headers: stamp });
    if (pathname === '/admin') return new Response(null, { status: 302, headers: { location: adminLocation } });
    if (pathname === '/api/media' && search === '?admin=1') return Response.json({ error: 'Owner sign-in required.' }, { status: 401 });
    if (pathname === '/api/media') return Response.json({ attachments: [] });
    if (pathname === '/api/public/knowledge') return Response.json({ resources: [] });
    if (pathname === '/favicon.svg') return new Response('<svg/>');
    return new Response('missing', { status: 404 });
  };
  return { fetchImpl, calls };
}

test('smoke checks pass for a healthy deployment and only read the site', async () => {
  const site = fakeSite();
  const results = await runSmokeChecks({ origin: 'https://portfolio-staging.gemsforge.com', environment: 'staging', sha: SHA, fetchImpl: site.fetchImpl, attempts: 1 });
  assert.deepEqual(results.filter((r) => !r.ok), []);
  assert.equal(results.length, 6);
});

test('smoke checks fail on a stale version or an unprotected studio', async () => {
  const stale = await runSmokeChecks({ origin: 'https://portfolio-staging.gemsforge.com', environment: 'staging', sha: SHA, fetchImpl: fakeSite({ sha: 'd'.repeat(40) }).fetchImpl, attempts: 2, delayMs: 1 });
  assert.equal(stale[0].ok, false);
  const open = await runSmokeChecks({ origin: 'https://portfolio-staging.gemsforge.com', environment: 'staging', sha: SHA, fetchImpl: fakeSite({ adminLocation: '/admin/' }).fetchImpl, attempts: 1 });
  assert.equal(open.find((r) => r.name.includes('Access')).ok, false);
  assert.ok(isAccessRedirect('/cdn-cgi/access/login', 'https://gemsforge.com'));
  assert.ok(!isAccessRedirect('https://evil.example/cloudflareaccess.com', 'https://gemsforge.com'));
});
