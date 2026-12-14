import assert from 'node:assert/strict';
import test from 'node:test';
import { OWNER_DASHBOARD_API } from '../lib/owner-dashboard.ts';
import { ownerDashboardRequest } from '../lib/owner-dashboard-server.ts';
import { candidateFrom, previewQuery, releaseProblems, releaseRequest, releasesInput, rollupState, runFrom, trackedRepos } from '../lib/owner-dashboard-release.ts';

/**
 * Release to production (#399). Every repository, token and commit here is a
 * fictional test value; no real token appears in this file.
 */

const site = 'https://portfolio.example';
const API = `${OWNER_DASHBOARD_API}/release`;
const owner = { 'oai-authenticated-user-id': 'owner', 'oai-authenticated-user-email': 'forgekeeper@gemsforge.com' };
const other = { 'oai-authenticated-user-id': 'someone', 'oai-authenticated-user-email': 'someone@example.com' };
const SHA = 'a'.repeat(40);
const SHA2 = 'b'.repeat(40);
const READ = 'read-token-test-value';
const WRITE = 'release-token-test-value';
const env = { GITHUB_TOKEN: READ, GITHUB_RELEASE_TOKEN: WRITE };
const repos = ['GemsForge/site', 'GemsForge/lib'];

const repoRow = ({ sha = SHA, state = 'SUCCESS', ahead = 2, production = 'main' } = {}) => ({
  staging: { target: { oid: sha, statusCheckRollup: state ? { state } : null } },
  main: production === 'main' ? { name: 'main', compare: { aheadBy: ahead, commits: { nodes: [{ messageHeadline: 'Merge pull request #12 from GemsForge/feat/11-x', messageBody: 'feat(build): #11 add x' }] } } } : null,
  master: production === 'master' ? { name: 'master', compare: { aheadBy: ahead, commits: { nodes: [] } } } : null,
});

/** A fake GitHub answering by URL; records every call with its headers and body. */
function fakeGitHub({ byName = { site: repoRow(), lib: repoRow({ sha: SHA2, state: 'FAILURE' }) }, dispatch = () => Response.json({ workflow_run_id: 77, html_url: 'https://github.com/GemsForge/platform/actions/runs/77' }), runs = [] } = {}) {
  const calls = [];
  const fetcher = async (url, init = {}) => {
    calls.push({ url, init, body: init.body ? JSON.parse(init.body) : null });
    if (url.endsWith('/graphql')) {
      // Answer each alias with the row for the repository it names, as GitHub does.
      const data = {};
      for (const [, alias, name] of JSON.parse(init.body).query.matchAll(/(r\d+):repository\(owner:"[^"]+",name:"([^"]+)"\)/g)) data[alias] = byName[name] ?? null;
      return Response.json({ data });
    }
    if (url.includes('/dispatches')) return dispatch();
    if (url.includes('/runs?')) return Response.json({ workflow_runs: runs });
    if (/\/runs\/\d+\/jobs/.test(url)) return Response.json({ jobs: [{ name: 'plan', status: 'completed', conclusion: 'success' }, { name: 'GemsForge/site', status: 'completed', conclusion: 'success', html_url: 'https://github.com/GemsForge/platform/actions/runs/77/job/1', steps: [{ name: 'Release', conclusion: 'success' }, { name: 'Released', conclusion: 'success' }] }] });
    if (/\/runs\/\d+$/.test(url)) return Response.json({ id: 77, status: 'completed', html_url: 'https://github.com/GemsForge/platform/actions/runs/77', run_started_at: '2026-12-14T12:00:00Z' });
    throw new Error(`unexpected request ${url}`);
  };
  return { fetcher, calls };
}

const call = (fetcher, { method = 'GET', headers = owner, path = '', body, origin = site, e = env } = {}) =>
  releaseRequest(new Request(site + API + path, { method, headers: { ...headers, ...(method === 'POST' ? { Origin: origin, 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }), e, repos, fetcher, new Date('2026-12-14T12:00:00Z'));

test('release routes are owner-only through the dashboard API', async () => {
  const bucket = { get: async () => null };
  assert.equal((await ownerDashboardRequest(new Request(site + API), { BUCKET: bucket })).status, 401);
  assert.equal((await ownerDashboardRequest(new Request(site + API, { headers: other }), { BUCKET: bucket })).status, 403);
  assert.equal((await ownerDashboardRequest(new Request(site + API + '/run?id=1', { headers: other }), { BUCKET: bucket })).status, 403);
  // Signed in as the owner with no saved snapshot: no repositories yet, no GitHub call made.
  assert.equal((await ownerDashboardRequest(new Request(site + API, { headers: owner }), { BUCKET: bucket })).status, 409);
});

test('trackedRepos takes the Release gap rows and skipped names, once each', () => {
  assert.deepEqual(trackedRepos({ repos: [{ repo: 'GemsForge/a' }, { repo: 'bad name' }], skipped: [{ repo: 'GemsForge/b' }, { repo: 'GemsForge/a' }] }), ['GemsForge/a', 'GemsForge/b']);
  assert.deepEqual(trackedRepos(null), []);
});

test('rollup states map to passed, failed, running and none', () => {
  assert.equal(rollupState('SUCCESS'), 'passed');
  assert.equal(rollupState('ERROR'), 'failed');
  assert.equal(rollupState('EXPECTED'), 'running');
  assert.equal(rollupState(undefined), 'none');
});

test('one aliased GraphQL query per owner; names are quoted, not spliced', () => {
  const query = previewQuery(['GemsForge/site', 'GemsForge/lib']);
  assert.match(query, /r0:repository\(owner:"GemsForge",name:"site"\)/);
  assert.match(query, /r1:repository\(owner:"GemsForge",name:"lib"\)/);
});

test('candidateFrom reads the staging commit, production branch, stories and checks', () => {
  const found = candidateFrom('GemsForge/site', repoRow());
  assert.equal(found.sha, SHA);
  assert.equal(found.production, 'main');
  assert.equal(found.ahead, 2);
  assert.equal(found.checks, 'passed');
  assert.deepEqual(found.stories.map((story) => story.number), [12]);
  assert.equal(candidateFrom('GemsForge/site', repoRow({ production: 'master' })).production, 'master');
  assert.equal(candidateFrom('GemsForge/site', null).reason, 'Not readable by the dashboard token');
  assert.equal(candidateFrom('GemsForge/site', { staging: null }).reason, 'No staging branch');
});

test('the preview lists candidates and the last run, and names the missing secret without values', async () => {
  const { fetcher, calls } = fakeGitHub();
  const response = await call(fetcher, { e: { GITHUB_TOKEN: READ } });
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  const preview = await response.json();
  assert.equal(preview.configured, false);
  assert.match(preview.setup, /GITHUB_RELEASE_TOKEN/);
  assert.deepEqual(preview.candidates.map((c) => [c.repo, c.checks]), [['GemsForge/lib', 'failed'], ['GemsForge/site', 'passed']]);
  assert.equal(calls.filter((c) => c.url.endsWith('/graphql')).length, 1, 'one GraphQL request for one owner');
  assert.ok(!JSON.stringify(preview).includes(READ));
});

test('a confirmed release dispatches the exact commits, with the release token only', async () => {
  const { fetcher, calls } = fakeGitHub();
  const response = await call(fetcher, { method: 'POST', body: { releases: [{ repo: 'GemsForge/site', sha: SHA }] } });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.runId, 77);
  const dispatch = calls.find((c) => c.url.includes('/dispatches'));
  assert.ok(dispatch.url.startsWith('https://api.github.com/repos/GemsForge/platform/actions/workflows/release-to-production.yml/dispatches'));
  assert.deepEqual(dispatch.body, { ref: 'master', inputs: { releases: `GemsForge/site@${SHA}` }, return_run_details: true });
  assert.equal(dispatch.init.headers.Authorization, `Bearer ${WRITE}`);
  assert.ok(!JSON.stringify(result).includes(WRITE));
});

test('a release is refused from another origin, without the secret, or for a commit not shown', async () => {
  const body = { releases: [{ repo: 'GemsForge/site', sha: SHA }] };
  assert.equal((await call(fakeGitHub().fetcher, { method: 'POST', body, origin: 'https://evil.example' })).status, 403);
  assert.equal((await call(fakeGitHub().fetcher, { method: 'POST', body, e: { GITHUB_TOKEN: READ } })).status, 503);
  const moved = await call(fakeGitHub().fetcher, { method: 'POST', body: { releases: [{ repo: 'GemsForge/site', sha: SHA2 }] } });
  assert.equal(moved.status, 409);
  assert.match((await moved.json()).error, /staging changed/);
  const failing = await call(fakeGitHub().fetcher, { method: 'POST', body: { releases: [{ repo: 'GemsForge/lib', sha: SHA2 }] } });
  assert.match((await failing.json()).error, /checks failed/);
  const unknown = await call(fakeGitHub().fetcher, { method: 'POST', body: { releases: [{ repo: 'GemsForge/other', sha: SHA }] } });
  assert.match((await unknown.json()).error, /isn’t one of the dashboard’s repositories/);
  assert.equal((await call(fakeGitHub().fetcher, { method: 'POST', body: { releases: [{ repo: 'x', sha: 'y' }] } })).status, 400);
  const { fetcher, calls } = fakeGitHub();
  await call(fetcher, { method: 'POST', body: { releases: [] } });
  assert.ok(!calls.some((c) => c.url.includes('/dispatches')), 'nothing dispatched without a pick');
});

test('a refused dispatch names the fix and never echoes the token', async () => {
  const { fetcher } = fakeGitHub({ dispatch: () => new Response('{"message":"Bad credentials"}', { status: 401 }) });
  const response = await call(fetcher, { method: 'POST', body: { releases: [{ repo: 'GemsForge/site', sha: SHA }] } });
  assert.equal(response.status, 502);
  const text = await response.text();
  assert.match(text, /GITHUB_RELEASE_TOKEN/);
  assert.ok(!text.includes(WRITE));
});

test('releaseProblems and releasesInput', () => {
  const candidates = [{ repo: 'GemsForge/site', sha: SHA, ahead: 0, checks: 'passed' }, { repo: 'GemsForge/lib', sha: SHA2, ahead: 1, checks: 'running' }];
  assert.deepEqual(releaseProblems([], candidates), ['Pick at least one repository.']);
  assert.match(releaseProblems([{ repo: 'GemsForge/site', sha: SHA }], candidates)[0], /nothing to release/);
  assert.match(releaseProblems([{ repo: 'GemsForge/lib', sha: SHA2 }], candidates)[0], /still running/);
  assert.equal(releasesInput([{ repo: 'a/b', sha: SHA }, { repo: 'c/d', sha: SHA2 }]), `a/b@${SHA},c/d@${SHA2}`);
});

test('runFrom reads each repository job: released, nothing, blocked, running, queued, refused plan', () => {
  const step = (name) => ({ name, conclusion: 'success' });
  const run = runFrom({ id: 5, status: 'in_progress', html_url: 'https://github.com/x/runs/5', created_at: '2026-12-14T12:00:00Z' }, { jobs: [
    { name: 'plan', status: 'completed', conclusion: 'success' },
    { name: 'GemsForge/a', status: 'completed', conclusion: 'success', steps: [step('Release'), step('Released')] },
    { name: 'GemsForge/b', status: 'completed', conclusion: 'success', steps: [step('Release'), step('Nothing to release')] },
    { name: 'GemsForge/c', status: 'completed', conclusion: 'failure', steps: [] },
    { name: 'GemsForge/d', status: 'in_progress', conclusion: null },
    { name: 'GemsForge/e', status: 'queued', conclusion: null },
  ] });
  assert.equal(run.status, 'running');
  assert.equal(run.refused, false);
  assert.deepEqual(run.repos.map((r) => r.result), ['released', 'nothing', 'blocked', 'running', 'queued']);
  assert.equal(runFrom({ status: 'completed' }, { jobs: [{ name: 'plan', status: 'completed', conclusion: 'failure' }] }).refused, true);
});

test('the run route reads a run by id, or the newest since a time', async () => {
  const { fetcher } = fakeGitHub({ runs: [{ id: 77 }] });
  const byId = await (await call(fetcher, { path: '/run?id=77' })).json();
  assert.equal(byId.run.repos[0].result, 'released');
  const bySince = await (await call(fetcher, { path: '/run?since=2026-12-14T11:59:00Z' })).json();
  assert.equal(bySince.run.id, 77);
  assert.equal((await call(fetcher, { path: '/run' })).status, 400);
});
