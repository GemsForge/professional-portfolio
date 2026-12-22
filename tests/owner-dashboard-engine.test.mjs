import assert from 'node:assert/strict';
import test from 'node:test';
import { SEARCH_QUERY_LIMIT, loadPrsOpened, loadRulesProof, loadSharedSkills, loadUiComponents, openedQueries, parseRulesLine } from '../lib/owner-dashboard-engine.ts';
import { Budget, BudgetExceeded, github, readPrsOpened, readRulesProof, readSharedSkills, readUiComponents, sourceContext } from '../lib/dashboard-sources/index.ts';
import { MISSING_SOURCES, chainBreaks } from '../lib/owner-dashboard-pages.ts';
import { refusedSources } from '../lib/owner-dashboard-workspace.ts';
import { STATUS_SECTIONS, SECTION_NAMES } from '../lib/owner-dashboard.ts';

/**
 * Dev engine picks read from GitHub (#508): PRs opened, proof the rules are used, shared skills and
 * components built. Synthetic data only: example owners, repositories, titles, bodies and tokens.
 */

const NOW = new Date('2026-12-18T15:00:00Z');
const env = { GITHUB_TOKEN: 'gh-test', GITHUB_TOKEN_SAMPLE_LLC: 'gh-llc-test' };
const recorder = (handler) => {
  const calls = [];
  return { calls, fetcher: async (url, init = {}) => { calls.push({ url, auth: init.headers?.Authorization }); return handler(url); } };
};

test('#508 opened-PR searches group repositories per owner and stay under the query limit', () => {
  const repos = [...Array.from({ length: 12 }, (_, i) => `sample-org/a-rather-long-repository-name-${i}`), 'sample-llc/books'];
  const groups = openedQueries(repos, '2026-09-13');
  assert.ok(groups.length > 2, 'one owner is split into several searches');
  for (const group of groups) {
    assert.ok(group.q.length <= SEARCH_QUERY_LIMIT, `${group.q.length} characters`);
    assert.ok(group.q.startsWith('is:pr created:>=2026-09-13 '));
    assert.ok(group.repos.every((repo) => repo.startsWith(`${group.owner}/`)), 'a search never mixes owners (each may need its own token)');
  }
  assert.deepEqual(groups.flatMap((group) => group.repos), repos, 'every repository is searched once');
});

test('#508 PRs opened sums the search counts with each owner\'s token, and names repositories it could not read', async () => {
  const { calls, fetcher } = recorder((url) => url.includes('sample-llc') ? new Response('{}', { status: 403 }) : Response.json({ total_count: 7, items: [] }));
  const budget = new Budget();
  const value = await loadPrsOpened(fetcher, budget, env, ['sample-org/one', 'sample-org/two', 'sample-llc/books'], '2026-09-13');
  assert.equal(value.count, 7);
  assert.deepEqual(value.unread, ['sample-llc/books'], 'a refused repository is named, not counted as 0');
  assert.match(value.error, /HTTP 403/);
  assert.equal(budget.used, 2);
  assert.match(calls[0].url, /per_page=1$/, 'reads the count only');
  assert.equal(calls[1].auth, 'Bearer gh-llc-test', 'GITHUB_TOKEN_<OWNER> overrides GITHUB_TOKEN');
});

test('#508 PRs opened throws when nothing could be read, so the section keeps its last count', async () => {
  await assert.rejects(loadPrsOpened(async () => new Response('{}', { status: 500 }), new Budget(), env, ['sample-org/one'], '2026-09-13'), /HTTP 500/);
  await assert.rejects(loadPrsOpened(async () => Response.json({ items: [] }), new Budget(), env, ['sample-org/one'], '2026-09-13'), /unreadable pull request count/);
  await assert.rejects(loadPrsOpened(async () => Response.json({ total_count: 1 }), new Budget(0), env, ['sample-org/one'], '2026-09-13'), BudgetExceeded);
});

test('#508 the Rules used line is parsed into its fields only', () => {
  assert.deepEqual(parseRulesLine('Closes #4\n\nRules used: block v0.23.0 · role builder · skills refine-story, verify-ui, gemsforge:dashboard · agent Claude Code'),
    { block: 'v0.23.0', role: 'builder', skills: ['refine-story', 'verify-ui', 'gemsforge:dashboard'], agent: 'Claude Code' });
  assert.deepEqual(parseRulesLine('**Rules used:** `block 0.22.0 · role none · skills none · agent Codex`'), { block: 'v0.22.0', role: 'none', skills: [], agent: 'Codex' });
  assert.equal(parseRulesLine('Closes #4\nNo rules line here.'), null);
  assert.equal(parseRulesLine(null), null);
  const odd = parseRulesLine('Rules used: block latest · role <script> · skills $(rm), ok-skill · agent Codex');
  assert.deepEqual(odd, { block: null, role: null, skills: ['ok-skill'], agent: 'Codex' }, 'anything that does not look like a field is dropped');
  // Review findings (QA on #512): prose, an unfilled template and a line with no block or agent are not lines.
  assert.equal(parseRulesLine('Summary\n\nRules used line is missing from this PR.'), null, 'prose without the colon');
  assert.equal(parseRulesLine('- Rules used: block <version> · role <builder|reviewer|none> · skills <names|none> · agent <tool>'), null, 'the unfilled template');
  assert.equal(parseRulesLine('Rules used: skills a · agent ' + 'x'.repeat(80)), null, 'no field that identifies the run');
});

test('#508 rules proof counts the line, tallies skills and versions, and never keeps a body', async () => {
  const body = (n) => n % 3 ? `Secret-looking text ${n}\nRules used: block v0.2${n % 2}.0 · role builder · skills refine-story${n % 2 ? ', verify-ui' : ''} · agent Example` : `Body without the line ${n}`;
  const items = Array.from({ length: 12 }, (_, n) => ({ title: `Story ${n}`, html_url: `https://github.com/sample-org/app/pull/${n}`, body: body(n) }));
  const { calls, fetcher } = recorder((url) => url.includes('user%3Asample-llc') ? Response.json({ total_count: 0, items: [] }) : Response.json({ total_count: 140, items }));
  const value = await loadRulesProof(fetcher, new Budget(), env, ['sample-org', 'sample-llc'], NOW);
  assert.equal(value.since, '2026-12-11');
  assert.match(decodeURIComponent(calls[0].url), /is:pr is:merged base:staging merged:>=2026-12-11 user:sample-org&sort=created&order=desc&per_page=100/);
  assert.deepEqual([value.total, value.scanned, value.withLine], [140, 12, 8], 'scanned is what was read, total what GitHub found');
  assert.deepEqual(value.skills, [{ name: 'refine-story', count: 8 }, { name: 'verify-ui', count: 4 }]);
  assert.deepEqual(value.versions, [{ name: 'v0.20.0', count: 4 }, { name: 'v0.21.0', count: 4 }]);
  assert.deepEqual(value.missing.map((row) => row.title), ['Story 0', 'Story 3', 'Story 6', 'Story 9']);
  assert.equal(value.missing[0].repo, 'sample-org/app');
  assert.doesNotMatch(JSON.stringify(value), /Secret-looking|Body without/, 'no body text is saved');
});

test('#508 rules proof names an owner it could not read, and throws when it could read none', async () => {
  const value = await loadRulesProof(async (url) => url.includes('sample-llc') ? new Response('{}', { status: 401 }) : Response.json({ total_count: 0, items: [] }), new Budget(), env, ['sample-org', 'sample-llc'], NOW);
  assert.deepEqual([value.scanned, value.unread], [0, ['sample-llc']]);
  await assert.rejects(loadRulesProof(async () => new Response('{}', { status: 401 }), new Budget(), env, ['sample-org'], NOW), /HTTP 401/);
});

test('#508 shared skills are the folders under platform skills on staging', async () => {
  const { calls, fetcher } = recorder(() => Response.json([{ type: 'dir', name: 'verify-ui' }, { type: 'dir', name: 'refine-story' }, { type: 'file', name: 'README.md' }]));
  const value = await loadSharedSkills(fetcher, new Budget(), env);
  assert.deepEqual(value.skills, ['refine-story', 'verify-ui']);
  assert.equal(calls[0].url, 'https://api.github.com/repos/GemsForge/platform/contents/skills?ref=staging');
  await assert.rejects(loadSharedSkills(async () => Response.json({ message: 'Not a folder' }), new Budget(), env), /no folder listing/);
});

test('#508 components built come from contracts on each branch and the newest publish tag', async () => {
  const { calls, fetcher } = recorder((url) => {
    if (url.includes('/tags')) return Response.json([{ name: '@gemsforge/ui@0.11.0-beta.1' }, { name: '@gemsforge/ui@0.9.2' }, { name: '@gemsforge/ui-tamagui@3.0.0' }, { name: '@gemsforge/ui@0.10.0' }, { name: 'v9.9.9' }]);
    return Response.json([{ type: 'file', name: 'Button.contract.json' }, { type: 'file', name: 'index.ts' }, ...(url.endsWith('ref=staging') ? [{ type: 'file', name: 'Meter.contract.json' }] : [])]);
  });
  const budget = new Budget();
  const value = await loadUiComponents(fetcher, budget, env);
  assert.deepEqual(value, { released: ['Button'], stagingOnly: ['Meter'], version: '0.10.0', sourceUrl: 'https://github.com/GemsForge/ui/tree/staging/packages/ui/contracts' });
  assert.equal(budget.used, 3);
  assert.deepEqual(calls.map((call) => new URL(call.url).search), ['?ref=master', '?ref=staging', '?per_page=100']);
});

test('#508 the getters run through the source context and its budget', async () => {
  const ctx = sourceContext(env, { fetcher: async () => Response.json([{ type: 'dir', name: 'refine-story' }]), now: NOW });
  assert.deepEqual((await github.getSharedSkills(ctx)).skills, ['refine-story']);
  assert.equal(ctx.budget.used, 1);
});

test('#508 typed readers: a pick never read is null, never 0; a failed read keeps its last value', () => {
  const at = '2026-12-18T14:00:00Z';
  const empty = { refreshedAt: at, sections: {} };
  assert.equal(readPrsOpened(empty).count, null);
  assert.equal(readRulesProof(empty).scanned, null);
  assert.equal(readSharedSkills(empty).count, null);
  assert.equal(readUiComponents(empty).released, null);
  const stale = { refreshedAt: at, sections: {
    prsOpened: { value: { since: '2026-09-13', count: 15, unread: ['sample-llc/books'] }, updatedAt: at, error: 'Source API returned HTTP 502' },
    rulesProof: { value: { since: '2026-12-11', total: 3, scanned: 3, withLine: 2, versions: [{ name: 'v0.23.0', count: 2 }], skills: [{ name: 'verify-ui', count: 2 }, { name: 'bad' }], missing: [{ title: 'Story', url: 'https://github.com/sample-org/app/pull/1', repo: 'sample-org/app' }], unread: [] }, updatedAt: at, error: null },
    sharedSkills: { value: { skills: [], sourceUrl: 'https://github.com/GemsForge/platform/tree/staging/skills' }, updatedAt: at, error: null },
    uiComponents: { value: { released: ['Button'], stagingOnly: [], version: null }, updatedAt: at, error: 'Refresh stopped at the Workers subrequest limit.' },
  } };
  const opened = readPrsOpened(stale);
  assert.deepEqual([opened.count, opened.unread, opened.part.error], [15, ['sample-llc/books'], 'Source API returned HTTP 502'], 'the last count stays with its error');
  const proof = readRulesProof(stale);
  assert.deepEqual([proof.withLine, proof.skills, proof.missing.length], [2, [{ name: 'verify-ui', count: 2 }], 1], 'a malformed tally row is dropped');
  assert.equal(readSharedSkills(stale).count, 0, 'a real empty folder is 0, because it was read');
  assert.deepEqual([readUiComponents(stale).released, readUiComponents(stale).version], [['Button'], null]);
});

test('#508 the four picks leave MISSING_SOURCES, become status sections, and name their fix when refused', () => {
  for (const key of ['prsOpened', 'rulesProof', 'sharedSkills', 'uiComponents']) {
    assert.equal(key in MISSING_SOURCES, false, `${key} is connected`);
    assert.ok(SECTION_NAMES.includes(key) && STATUS_SECTIONS.includes(key), `${key} is a section counted only once it fails`);
  }
  // #509 connected six more (Apps Script, raw secrets, Drive cleanup, labels, unanswered, unlabelled);
  // #510 four more from the configuration Sheet (renewals, booking, notebooks, project Drive folders);
  // #511 the last five once the owner decided their sources.
  assert.equal(Object.keys(MISSING_SOURCES).length, 0, 'no pick is left without a source');
  const at = '2026-12-18T14:00:00Z';
  const snapshot = { refreshedAt: at, sections: {
    sharedSkills: { value: { skills: ['refine-story'] }, updatedAt: at, error: 'Source API returned HTTP 403' },
    uiComponents: { value: null, updatedAt: null, error: 'Source API returned HTTP 500' },
  } };
  assert.deepEqual(refusedSources(snapshot).map((row) => row.source), ['GitHub (platform skills)']);
  const breaks = chainBreaks(snapshot, NOW);
  assert.ok(breaks.some((row) => row.id === 'refused-GitHub (platform skills)' && row.who.tone === 'you'), 'refused access is the owner\'s to fix');
  assert.ok(breaks.some((row) => row.id === 'source-uiComponents' && row.who.tone === 'agent'), 'a failed read gets a fix story');
});
