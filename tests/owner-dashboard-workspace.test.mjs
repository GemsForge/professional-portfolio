import assert from 'node:assert/strict';
import test from 'node:test';
import { CONFIG_KEY, SNAPSHOT_KEY } from '../lib/owner-dashboard-keys.ts';
import { refreshGroup } from '../lib/owner-dashboard-refresh.ts';
import { Budget, DEFAULT_STALE_DAYS, DOC_CATALOG_LINK, DOC_CATALOG_SOURCE, auditDay, validateConfig } from '../lib/owner-dashboard-sources.ts';
import { configFromTabs } from '../lib/owner-dashboard-google.ts';
import { todayItems } from '../lib/owner-dashboard.ts';
import { CLIENT_MARKER, clientCommitment, DOC_TESTS, docAuditLine, docHealthFrom, docHealthTodayItem, docHealthView, loadDocHealth, clientDateRows, clientDatesTodayItem, clientMatch, clientNames, composeClientDates, sourceAges, staleText, staleTodayItem, decisionLine, gapStory, loadReleaseGap, releaseGapRows, githubExpiry, isAccessError, isReleaseTitle, limitsTodayItem, limitsView, loadLimits, loadOwnerWaits, ownerWaitGroups, ownerWaitsTodayItem, refusedSources, siteRequestLines, tokenLines } from '../lib/owner-dashboard-workspace.ts';

/**
 * Workspace health (#357 to #362). All names, tokens and accounts are
 * fictional test values; no real account ID or token appears here.
 */

const NOW = new Date('2026-12-13T15:00:00Z');
const at = '2026-12-13T14:00:00Z';
const ok = (value) => ({ value, updatedAt: at, error: null });
const failed = (error, updatedAt = '2026-12-12T10:00:00Z') => ({ value: {}, updatedAt, error });
const snap = (sections) => ({ refreshedAt: at, sections });

/** A fetcher that answers by URL and records every call. */
function fake(routes) {
  const calls = [];
  const fetcher = async (url, init = {}) => {
    calls.push({ url, init });
    for (const [part, answer] of Object.entries(routes)) if (url.includes(part)) return typeof answer === 'function' ? answer(url, init) : answer();
    throw new Error(`unexpected request ${url}`);
  };
  return { fetcher, calls };
}

/** A Doc Catalog row as the Notion API returns it (fictional titles). */
function catalogRow({ n, title, status = 'Active', result, tests = [], audit = null }) {
  return { id: `row-${n}`, url: `https://www.notion.so/row${n}`, last_edited_time: at, properties: {
    Title: { type: 'title', title: [{ plain_text: title }] },
    'Doc ID': { type: 'unique_id', unique_id: { prefix: 'DOC', number: n } },
    Status: { type: 'select', select: { name: status } },
    'Audit result': { type: 'select', select: result ? { name: result } : null },
    'Tests failed': { type: 'multi_select', multi_select: tests.map((name) => ({ name })) },
    'Last audit': { type: 'date', date: audit ? { start: audit } : null },
  } };
}

/* ---------- Limits and access (#359) ---------- */

test('loadLimits reads Cloudflare token status and expiry and GitHub rate limit and expiry in two requests (#359)', async () => {
  const { fetcher, calls } = fake({
    '/user/tokens/verify': () => Response.json({ success: true, result: { status: 'active', expires_on: '2026-12-20T00:00:00Z' } }),
    '/rate_limit': () => new Response(JSON.stringify({ resources: { core: { limit: 5000, remaining: 4812, reset: 1765641600 } } }), { status: 200, headers: { 'github-authentication-token-expiration': '2027-03-01 08:00:00 UTC' } }),
  });
  const budget = new Budget();
  const value = await loadLimits(fetcher, budget, { CLOUDFLARE_TOKEN: 'c-test', GITHUB_TOKEN: 'g-test' }, 'example-org');
  assert.equal(budget.used, 2);
  assert.equal(calls.length, 2);
  assert.deepEqual(value.tokens.map((row) => [row.service, row.status, row.expiresOn]), [
    ['Cloudflare', 'active', '2026-12-20T00:00:00.000Z'],
    ['GitHub', 'active', '2027-03-01T08:00:00.000Z'],
  ]);
  assert.deepEqual(value.githubRate, { limit: 5000, remaining: 4812, resetAt: new Date(1765641600 * 1000).toISOString() });
  assert.ok(!JSON.stringify(value).includes('c-test') && !JSON.stringify(value).includes('g-test'), 'no token value in the section');
});

test('loadLimits never guesses an expiry and marks a refused GitHub token (#359)', async () => {
  const { fetcher } = fake({
    '/user/tokens/verify': () => Response.json({ success: false, errors: [{ code: 1000 }] }, { status: 401 }),
    '/rate_limit': () => new Response('{}', { status: 401 }),
  });
  const value = await loadLimits(fetcher, new Budget(), { CLOUDFLARE_TOKEN: 'c-test', GITHUB_TOKEN: 'g-test' }, 'example-org');
  assert.deepEqual(value.tokens.map((row) => [row.service, row.status, row.expiresOn]), [['Cloudflare', 'unknown', null], ['GitHub', 'refused', null]]);
  assert.equal(value.githubRate, null);
  // No tokens set: nothing to check, nothing requested.
  const none = fake({});
  assert.deepEqual(await loadLimits(none.fetcher, new Budget(), {}, 'example-org'), { tokens: [], githubRate: null });
  assert.equal(none.calls.length, 0);
  assert.equal(githubExpiry(null), null);
  assert.equal(githubExpiry('not a date'), null);
});

test('only a successful GitHub probe counts as active: throttling, a 403 refusal and an outage are told apart (#359, QA)', async () => {
  const github = async (response) => (await loadLimits(fake({ '/rate_limit': () => response }).fetcher, new Budget(), { GITHUB_TOKEN: 'g-test' }, 'example-org'));
  const throttled403 = await github(new Response('{}', { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-limit': '5000', 'x-ratelimit-reset': '1765641600' } }));
  assert.deepEqual(throttled403.tokens.map((row) => row.status), ['unknown']);
  assert.match(throttled403.tokens[0].note, /throttling/);
  assert.deepEqual(throttled403.githubRate, { limit: 5000, remaining: 0, resetAt: new Date(1765641600 * 1000).toISOString() });
  const throttled429 = await github(new Response('{}', { status: 429 }));
  assert.deepEqual([throttled429.tokens[0].status, throttled429.githubRate], ['unknown', null]);
  const blocked = await github(new Response('{}', { status: 403 }));
  assert.deepEqual(blocked.tokens.map((row) => row.status), ['refused'], 'a 403 without throttling headers is a refusal');
  const outage = await github(new Response('oops', { status: 502 }));
  assert.deepEqual(outage.tokens.map((row) => row.status), ['unknown']);
  assert.match(outage.tokens[0].note, /HTTP 502/);
  assert.ok([throttled403, throttled429, outage].every((value) => !value.tokens.some((row) => row.status === 'active')), 'never active without a successful probe');
});

test('refused sources name the setting to fix, never a token or account id, and skip outages and unset sections (#359)', () => {
  const snapshot = snap({
    tasks: failed('Source API returned HTTP 403'),
    calendar: failed('Google access has expired or was revoked. Run the consent helper again.'),
    mail: failed('Source API returned HTTP 503'),
    drive: { value: null, updatedAt: null, error: 'Not configured' },
    hosted: ok({ projects: [], accountErrors: [{ label: 'www.example-lantern.test', error: 'Source API returned HTTP 403' }] }),
    projects: ok({ projects: [{ name: 'Harbor', repository: 'other-org/harbor', deliveryStatus: 'GitHub repo not readable by the dashboard token' }] }),
    limits: ok({ tokens: [{ service: 'GitHub', setting: 'GITHUB_TOKEN', status: 'refused', expiresOn: null, note: 'GitHub refused the token: it expired or was revoked.' }], githubRate: null }),
  });
  const rows = refusedSources(snapshot);
  assert.deepEqual(rows.map((row) => row.source), ['Notion tasks', 'Google Calendar', 'Cloudflare account behind www.example-lantern.test', 'GitHub other-org/harbor', 'GitHub token']);
  assert.match(rows[0].fix, /^NOTION_TOKEN: share/);
  assert.match(rows[1].fix, /^GOOGLE_REFRESH_TOKEN/);
  assert.match(rows[2].fix, /^CLOUDFLARE_TOKEN/);
  assert.match(rows[3].fix, /^GITHUB_TOKEN/);
  assert.ok(rows.every((row) => !/acct-|g-test|c-test/.test(JSON.stringify(row))));
  assert.equal(isAccessError('Source API returned HTTP 503'), false);
  assert.equal(isAccessError('Refresh stopped at the Workers subrequest limit.'), false);
});

test('token lines show reported expiry in days, warn within 14 days and never invent a date (#359)', () => {
  const tokens = [
    { service: 'Cloudflare', setting: 'CLOUDFLARE_TOKEN', status: 'active', expiresOn: '2026-12-20T00:00:00.000Z', note: null },
    { service: 'GitHub', setting: 'GITHUB_TOKEN', status: 'active', expiresOn: null, note: null },
    { service: 'Old', setting: 'OLD_TOKEN', status: 'active', expiresOn: '2026-12-01T00:00:00.000Z', note: null },
    { service: 'Far', setting: 'FAR_TOKEN', status: 'active', expiresOn: '2027-06-01T00:00:00.000Z', note: null },
  ];
  const lines = tokenLines(snap({ limits: ok({ tokens, githubRate: null }) }), NOW);
  assert.deepEqual([lines[0], lines[1], lines[3]].map((line) => [line.text, line.tone]), [
    ['Expires Dec 20 (in 7 days)', 'warn'],
    ['No expiry reported', 'quiet'],
    ['Expires Jun 1 (in 170 days)', ''],
  ]);
  assert.match(lines[2].text, /^Expired Nov 30|^Expired Dec 1/);
  assert.equal(lines[2].tone, 'bad');
});

test('the Limits panel reuses the #336 cron data and gives one Today item, linked to the panel (#359)', () => {
  const cloudflare = ok({ sites: [], crons: [{ label: 'www.example-lantern.test', used: 5, limit: 5, pending: 0, workers: [{ name: 'lantern-site', crons: ['*/5 * * * *'] }], note: null }] });
  const calm = limitsView(snap({ cloudflare: ok({ sites: [], crons: [{ label: 'Default account', used: 2, limit: 5, pending: 0, workers: [], note: null }] }), limits: ok({ tokens: [], githubRate: { limit: 5000, remaining: 4900, resetAt: null } }) }), NOW);
  assert.equal(calm.summary, 'Within limits');
  assert.equal(calm.crons[0].text, 'Crons 2 of 5');
  assert.equal(calm.rate.text, '4,900 of 5,000 requests left this hour');
  assert.equal(limitsTodayItem(calm), null);

  const busy = limitsView(snap({ cloudflare, tasks: failed('Source API returned HTTP 401') }), NOW);
  assert.equal(busy.atLimit, 1);
  assert.equal(busy.summary, '1 refused · 1 more');
  assert.equal(busy.tone, 'bad');
  const item = limitsTodayItem(busy);
  assert.deepEqual(item, { text: 'Limits and access: 1 source refused · crons at the limit', tone: 'warn', url: '#dash-limits-heading' });
  // It joins the Today line after new leads.
  const today = todayItems(snap({}), NOW, null, [item]);
  assert.ok(today.some((row) => row.url === '#dash-limits-heading'));
});

test('connected site request lines reuse 24-hour analytics and never turn missing data into zero (#396)', () => {
  const sites = [
    { hostname: 'www.example-lantern.test', worker: 'lantern-site', requests: 5120 },
    { hostname: 'app.example-harbor.test', worker: 'harbor-site', requests: 1 },
    { hostname: 'zero.example.test', worker: 'quiet-site', requests: 0 },
    { hostname: 'unreadable.example.test', worker: 'unreadable-site', monitoring: 'Cloudflare read failed: HTTP 403' },
    { hostname: 'external.example.test', worker: '', monitoring: 'Uptime check only' },
  ];
  const snapshot = snap({ cloudflare: ok({ sites }) });
  const lines = siteRequestLines(snapshot);
  assert.deepEqual(lines.map(({ hostname, text, measured }) => [hostname, text, measured]), [
    ['www.example-lantern.test', '5,120 requests in 24 h', true],
    ['app.example-harbor.test', '1 request in 24 h', true],
    ['zero.example.test', '0 requests in 24 h', true],
    ['unreadable.example.test', 'Worker request usage unavailable', false],
    ['external.example.test', 'Uptime only · request usage unavailable', false],
  ]);
  assert.deepEqual(limitsView(snapshot, NOW).sites, lines);
  assert.deepEqual(siteRequestLines(snap({})), []);
});

/* ---------- Waiting on you (#358) ---------- */

const pr = (repo, number, title, extra = {}) => ({ number, title, html_url: `https://github.com/${repo}/pull/${number}`, repository_url: `https://api.github.com/repos/${repo}`, ...extra });
const issue = (repo, number, title, body) => ({ number, title, body, html_url: `https://github.com/${repo}/issues/${number}`, repository_url: `https://api.github.com/repos/${repo}` });

test('decision lines count only when they ask for something (#358)', () => {
  assert.equal(decisionLine('- **Decision needed:** which repository to trial in.'), 'which repository to trial in.');
  assert.equal(decisionLine('Decision needed: none beyond that.'), null);
  assert.equal(decisionLine('A panel lists stories whose Plan has a Decision needed item.'), null);
  assert.equal(decisionLine(`Decision needed: ${'x'.repeat(200)}`).length, 120);
  assert.equal(isReleaseTitle('chore(ci): #366 release staging to production'), true);
  assert.equal(isReleaseTitle('feat(build): #357 show what is on staging but not yet released'), false);
});

test('loadOwnerWaits runs four searches per owner (release into main and into master), keeps each item once under its most urgent kind (#358)', async () => {
  const { fetcher, calls } = fake({
    'search/issues': (url) => {
      const q = new URL(url).searchParams.get('q');
      if (q.includes('in:title')) return Response.json({ items: q.includes('user:example-org') && q.includes('base:main') ? [pr('example-org/lantern', 12, 'chore(ci): #11 release staging to production'), pr('example-org/lantern', 13, 'feat(build): #9 release notes page')] : [] });
      if (q.includes('review-requested')) return Response.json({ items: q.includes('user:example-org') ? [pr('example-org/lantern', 12, 'chore(ci): #11 release staging to production'), pr('example-org/lantern', 20, 'fix(ui): #19 align the footer')] : [] });
      return Response.json({ items: q.includes('user:other-org') ? [issue('other-org/harbor', 5, 'Pick a host', 'Risks\n- Decision needed: Pages or Workers for the docs site.'), issue('other-org/harbor', 6, 'Mention only', 'Decision needed: none')] : [] });
    },
  });
  const budget = new Budget();
  const value = await loadOwnerWaits(fetcher, budget, { GITHUB_TOKEN: 'g-test' }, ['example-org', 'other-org']);
  assert.equal(calls.length, 8);
  assert.equal(budget.used, 8);
  const releaseQueries = calls.map((call) => new URL(call.url).searchParams.get('q')).filter((q) => q.includes('in:title'));
  assert.ok(releaseQueries.every((q) => /base:(main|master)\b/.test(q)), 'release searches only look at PRs into production branches');
  assert.deepEqual(value.items.map((item) => [item.kind, `${item.repo}#${item.number}`, item.need]), [
    ['release', 'example-org/lantern#12', 'Approve and merge the release'],
    ['review', 'example-org/lantern#20', 'Your review is requested'],
    ['decision', 'other-org/harbor#5', 'Pages or Workers for the docs site.'],
  ]);
  assert.ok(!JSON.stringify(value).includes('g-test'));
});

test('the Waiting on you panel groups items and gives a Today count only above zero (#358)', () => {
  const items = [
    { kind: 'decision', repo: 'other-org/harbor', number: 5, title: 'Pick a host', url: 'https://github.com/other-org/harbor/issues/5', need: 'Pages or Workers.' },
    { kind: 'release', repo: 'example-org/lantern', number: 12, title: 'Release', url: 'https://github.com/example-org/lantern/pull/12', need: 'Approve and merge the release' },
    { kind: 'review', repo: 'x/y', number: 1, title: 'Bad link', url: 'javascript:alert(1)', need: '' },
  ];
  const snapshot = snap({ ownerWaits: ok({ items, owners: ['example-org'], sourceUrl: 'https://github.com/pulls/review-requested' }) });
  assert.deepEqual(ownerWaitGroups(snapshot).map((group) => [group.label, group.items.length]), [['Release to approve', 1], ['Decision needed', 1]]);
  // #470: no Waiting on you panel on the page any more; several items open GitHub's list, one opens that item.
  assert.deepEqual(ownerWaitsTodayItem(snapshot), { text: '2 approvals and decisions wait on you in GitHub', tone: 'warn', url: 'https://github.com/pulls/review-requested' });
  assert.equal(ownerWaitsTodayItem(snap({ ownerWaits: ok({ items: items.slice(0, 1), owners: ['other-org'], sourceUrl: 'https://github.com/pulls/review-requested' }) })).url, items[0].url);
  assert.equal(ownerWaitsTodayItem(snap({ ownerWaits: ok({ items: [], owners: [] }) })), null);
  assert.equal(ownerWaitsTodayItem(snap({ ownerWaits: failed('Source API returned HTTP 403') })), null);
});

/* ---------- Release gap (#357) ---------- */

const commits = (...nodes) => ({ aheadBy: nodes.length + 1, commits: { nodes } });
const merge = (n, branch, title) => ({ messageHeadline: `Merge pull request #${n} from example-org/${branch}`, messageBody: title });

test('gap stories come from merge and squash commits, never release back-merges (#357)', () => {
  assert.deepEqual(gapStory('example-org/lantern', 'Merge pull request #12 from example-org/feat/11-waitlist', 'feat(ui): #11 add the waitlist\n\nBody'), { number: 12, title: 'feat(ui): #11 add the waitlist', url: 'https://github.com/example-org/lantern/pull/12' });
  assert.deepEqual(gapStory('example-org/lantern', 'fix(ui): #14 keep the footer down (#15)', ''), { number: 15, title: 'fix(ui): #14 keep the footer down', url: 'https://github.com/example-org/lantern/pull/15' });
  assert.equal(gapStory('example-org/lantern', 'Merge pull request #16 from example-org/chore/13-release-2026-12-10', 'chore(ci): #13 release'), null);
  assert.equal(gapStory('example-org/lantern', 'Merge pull request #17 from example-org/chore/PORT-13-release-2026-12-10', 'chore(ci): PORT-13 release staging to main'), null, 'today\'s release branch names are not stories either (QA on #470)');
  assert.equal(gapStory('example-org/lantern', 'Merge branch main into staging', ''), null);
  assert.equal(gapStory('example-org/lantern', 'docs: tidy README', ''), null);
});

test('loadReleaseGap reads one repository per request, prefers main, and skips without staging or access (#357)', async () => {
  const { fetcher, calls } = fake({
    'api.github.com/graphql': (url, init) => {
      const { variables } = JSON.parse(init.body);
      if (variables.name === 'lantern') return Response.json({ data: { repository: { staging: { name: 'staging' }, main: { name: 'main', compare: commits(merge(12, 'feat/11-waitlist', 'feat(ui): #11 add the waitlist'), merge(16, 'feat/15-pricing', 'feat(ui): #15 add pricing')) }, master: null } } });
      if (variables.name === 'harbor') return Response.json({ data: { repository: { staging: { name: 'staging' }, main: null, master: { name: 'master', compare: { aheadBy: 0, commits: { nodes: [] } } } } } });
      if (variables.name === 'notes') return Response.json({ data: { repository: { staging: null, main: { name: 'main', compare: null }, master: null } } });
      return Response.json({ data: { repository: null }, errors: [{ type: 'NOT_FOUND' }] });
    },
  });
  const value = await loadReleaseGap(fetcher, new Budget(), { GITHUB_TOKEN: 'g-test' }, ['example-org/lantern', 'example-org/harbor', 'example-org/notes', 'other-org/secret']);
  assert.equal(calls.length, 4);
  assert.deepEqual(value.repos.map((row) => [row.repo, row.production, row.ahead, row.stories.map((story) => story.number), row.compareUrl]), [
    ['example-org/lantern', 'main', 3, [16, 12], 'https://github.com/example-org/lantern/compare/main...staging'],
    ['example-org/harbor', 'master', 0, [], 'https://github.com/example-org/harbor/compare/master...staging'],
  ]);
  assert.deepEqual(value.skipped.map(({ repo, reason }) => ({ repo, reason })), [{ repo: 'example-org/notes', reason: 'No staging branch' }, { repo: 'other-org/secret', reason: 'Not readable by the dashboard token' }]);
  // A spent budget leaves the rest for the next tick instead of failing.
  const spent = new Budget(0);
  const later = await loadReleaseGap(fetcher, spent, { GITHUB_TOKEN: 'g-test' }, ['example-org/lantern']);
  assert.deepEqual(later.skipped, [{ repo: 'example-org/lantern', reason: 'Waiting for the next refresh' }]);
});

test('release gap reads rotate oldest first and keep earlier results, so every repository is revisited within the budget (#357, QA)', async () => {
  const reads = [];
  const { fetcher } = fake({ 'api.github.com/graphql': (url, init) => {
    const { variables } = JSON.parse(init.body);
    reads.push(variables.name);
    return Response.json({ data: { repository: { staging: { name: 'staging' }, main: { name: 'main', compare: { aheadBy: variables.name.length, commits: { nodes: [] } } }, master: null } } });
  } });
  const repos = ['example-org/a', 'example-org/bb', 'example-org/ccc'];
  const first = await loadReleaseGap(fetcher, new Budget(2), { GITHUB_TOKEN: 'g-test' }, repos, null, new Date('2026-12-13T10:00:00Z'));
  assert.deepEqual(first.skipped.map((row) => [row.repo, row.reason]), [['example-org/ccc', 'Waiting for the next refresh']]);
  const second = await loadReleaseGap(fetcher, new Budget(2), { GITHUB_TOKEN: 'g-test' }, repos, first, new Date('2026-12-13T10:25:00Z'));
  const third = await loadReleaseGap(fetcher, new Budget(2), { GITHUB_TOKEN: 'g-test' }, repos, second, new Date('2026-12-13T10:50:00Z'));
  assert.deepEqual(reads, ['a', 'bb', 'ccc', 'a', 'bb', 'a'], 'the never-read repository goes first, then the oldest (bb, read at 10:00, before a and ccc)');
  assert.deepEqual(second.repos.map((row) => [row.repo, row.ahead, row.readAt]).sort(), [
    ['example-org/a', 1, '2026-12-13T10:25:00.000Z'],
    ['example-org/bb', 2, '2026-12-13T10:00:00.000Z'],
    ['example-org/ccc', 3, '2026-12-13T10:25:00.000Z'],
  ], 'the repository not read this time keeps its last result and time');
  assert.deepEqual(second.skipped, []);
  assert.equal(third.repos.length, 3);
});

test('release gap rows put repositories with something waiting first (#357)', () => {
  const repos = [
    { repo: 'example-org/harbor', production: 'master', ahead: 0, stories: [], compareUrl: 'https://github.com/example-org/harbor/compare/master...staging' },
    { repo: 'example-org/lantern', production: 'main', ahead: 3, stories: [{ number: 16, title: 'Pricing', url: 'https://github.com/example-org/lantern/pull/16' }], compareUrl: 'https://github.com/example-org/lantern/compare/main...staging' },
  ];
  const view = releaseGapRows(snap({ releaseGap: ok({ repos, skipped: [{ repo: 'example-org/notes', reason: 'No staging branch' }] }) }));
  assert.deepEqual(view.rows.map((row) => row.repo), ['example-org/lantern', 'example-org/harbor']);
  assert.equal(view.waiting, 1);
  assert.equal(view.skipped.length, 1);
});

/* ---------- Stale data (#360) ---------- */

test('StaleDays comes from the Settings tab, 1 to 60 days, else 3 (#360)', () => {
  const base = { notionProjectSource: '', projects: [], taskSources: [] };
  assert.equal(DEFAULT_STALE_DAYS, 3);
  assert.equal(validateConfig(base).config.status.staleDays, 3);
  assert.equal(validateConfig({ ...base, status: { staleDays: '5' } }).config.status.staleDays, 5);
  assert.equal(validateConfig({ ...base, status: { staleDays: '0' } }).config.status.staleDays, 3);
  assert.equal(validateConfig({ ...base, status: { staleDays: 'soon' } }).config.status.staleDays, 3);
  assert.equal(configFromTabs({ Settings: [{ Key: 'StaleDays', Value: '7' }] }, null).config.status.staleDays, 7);
});

test('each watched source is judged by its newest data, never by when it was fetched (#360, QA)', () => {
  const snapshot = snap({
    timeLog: ok({ lastLogged: '2026-12-09', lastBlocks: '', lastManual: '', weeklyNote: '', lastCommitDay: '', sheetUrl: '' }),
    // Fetched just now (updatedAt today), but the newest task was edited five days ago: stale.
    tasks: ok({ newestAt: '2026-12-08T16:00:00Z' }),
    projects: { value: { newestAt: '2026-12-10T14:00:00Z' }, updatedAt: '2026-12-13T14:00:00Z', error: null },
    goals: { value: { newestAt: '2026-12-12T15:00:00Z' }, updatedAt: '2026-12-12T15:00:00Z', error: 'Source API returned HTTP 503' },
    // Loaded, but saved before newestAt existed: not measured, never "fresh".
    calendar: ok({ events: [] }),
    freshness: ok({ staleDays: 3, githubReadAt: '2026-12-08T15:00:00Z' }),
  });
  const ages = sourceAges(snapshot, NOW);
  assert.equal(ages.threshold, 3);
  assert.deepEqual(ages.sources.map((row) => [row.id, row.days, row.stale, row.measured]), [
    ['timeLog', 4, true, true], ['tasks', 5, true, true], ['projects', 3, true, true], ['goals', 1, false, true], ['calendar', 0, false, false], ['github', 5, true, true],
  ]);
  assert.equal(staleText(ages.sources[1]), 'Stale: newest data Dec 8, 11:00 AM (5 days ago)');
  assert.equal(staleText(ages.sources[5]), 'Stale: last read Dec 8, 10:00 AM (5 days ago)', 'GitHub is judged by its last successful read, as the Plan says');
  assert.deepEqual(staleTodayItem(ages), { text: '4 sources are stale: Time Log, Notion tasks, Notion projects, GitHub', tone: 'warn', url: '#dash-stale-heading' });
  // A higher StaleDays clears them; without a freshness section the default 3 applies.
  assert.equal(staleTodayItem(sourceAges(snap({ ...snapshot.sections, freshness: ok({ staleDays: 10, githubReadAt: null }) }), NOW)), null);
  assert.equal(sourceAges(snap({ tasks: ok({}) }), NOW).threshold, 3);
  assert.deepEqual(sourceAges(snap({ tasks: ok({}) }), NOW).sources.map((row) => [row.id, row.measured, row.stale]), [['tasks', false, false]]);
});

test('loaders record each source\'s newest data time (#360, QA)', async () => {
  const { newest } = await import('../lib/owner-dashboard-sources.ts');
  assert.equal(newest(['2026-12-08T16:00:00Z', '', 'not a date', '2026-12-10T09:00:00.000Z']), '2026-12-10T09:00:00.000Z');
  assert.equal(newest([]), null);
});

/* ---------- Client dates (#361) ---------- */

test('ClientNames splits, trims and caps; a title match keeps only client and keyword (#361)', () => {
  assert.deepEqual(clientNames(' Harbor Bakery, Lantern Co ;Lantern Co,, x '), ['Harbor Bakery', 'Lantern Co']);
  assert.equal(validateConfig({ notionProjectSource: '', status: { clientNames: 'Harbor Bakery' } }).config.status.clientNames[0], 'Harbor Bakery');
  assert.deepEqual(configFromTabs({ Settings: [{ Key: 'ClientNames', Value: 'Harbor Bakery, Lantern' }] }, null).config.status.clientNames, ['Harbor Bakery', 'Lantern']);
  assert.deepEqual(clientMatch('Harbor Bakery handoff with Ana (call 555-0100)', ['Harbor', 'Harbor Bakery']), { client: 'Harbor Bakery', what: 'Handoff' });
  assert.deepEqual(clientMatch('Lantern site go-live', ['Lantern']), { client: 'Lantern', what: 'Launch' });
  assert.equal(clientMatch('Lanterns for the porch', ['Lantern']), null, 'whole words only');
  assert.equal(clientMatch('Dentist', ['Lantern']), null);
});

test('client dates come from calendar matches and Notion tasks, in date order, within 30 days, with no titles (#361)', () => {
  const snapshot = snap({
    calendar: ok({ clientEvents: [{ client: 'Harbor Bakery', what: 'Handoff', at: '2026-12-15T15:00:00.000Z' }, { client: 'Lantern', what: 'Review', at: '2027-02-20T15:00:00.000Z' }] }),
    tasks: ok({ dueTasks: [{ title: 'Send Lantern invoice', due: '2026-12-14', source: 'Client work' }, { title: 'Water plants', due: '2026-12-14' }, { title: 'Harbor Bakery deadline', due: '2026-12-01' }] }),
  });
  const value = composeClientDates(snapshot, ['Harbor Bakery', 'Lantern'], NOW);
  assert.deepEqual(value.items, [
    { client: 'Lantern', what: 'Due', at: '2026-12-14', source: 'Notion task' },
    { client: 'Harbor Bakery', what: 'Handoff', at: '2026-12-15T15:00:00.000Z', source: 'Calendar' },
  ]);
  assert.ok(!JSON.stringify(value).includes('invoice') && !JSON.stringify(value).includes('Water'), 'titles never reach the section');
  assert.deepEqual(composeClientDates(snap({ tasks: snapshot.sections.tasks }), [], NOW), { configured: false, items: [] });
  assert.deepEqual(composeClientDates(snapshot, [], NOW).items.map((row) => row.source), ['Calendar'], 'marked calendar events count without a ClientNames row');

  const view = clientDateRows(snap({ clientDates: ok(value) }), NOW);
  assert.deepEqual(view.rows.map((row) => [row.client, row.when, row.soon]), [['Lantern', 'Tomorrow', true], ['Harbor Bakery', 'In 2 days', true]]);
  assert.deepEqual(clientDatesTodayItem(view), { text: 'Lantern due tomorrow (+1 more soon)', tone: 'warn', url: '#dash-clients-heading' });
  assert.equal(clientDateRows(snap({ clientDates: ok({ configured: false, items: [] }) }), NOW).configured, false);
});

/* ---------- The workspace refresh tick (#359) ---------- */

class Bucket {
  constructor(objects = {}) { this.objects = new Map(Object.entries(objects).map(([k, v]) => [k, { text: JSON.stringify(v), etag: 'v0' }])); this.n = 0; }
  async get(key) { const o = this.objects.get(key); return o ? { etag: o.etag, json: async () => JSON.parse(o.text) } : null; }
  async put(key, text) { this.n += 1; this.objects.set(key, { text, etag: `v${this.n}` }); return { etag: `v${this.n}` }; }
  json(key) { const o = this.objects.get(key); return o ? JSON.parse(o.text) : undefined; }
}

const config = {
  notionProjectSource: '11111111-2222-3333-4444-555555555555',
  sourceLinks: { projects: '', tasks: '', cloudflare: 'https://dash.cloudflare.com/' },
  projects: [{ NotionPageId: 'aaaaaaaa-0000-0000-0000-000000000001', GitHubRepo: 'example-org/lantern', GitHubProjectId: '', ProductionHostname: 'www.example-lantern.test', CloudflareWorker: 'lantern-site', CloudflareAccountId: 'acct-a' }],
  taskSources: [], highlights: [],
};

test('the workspace tick writes the limits section and leaves the other sections alone (#359)', async () => {
  const bucket = new Bucket({ [CONFIG_KEY]: config, [SNAPSHOT_KEY]: { refreshedAt: null, sections: { tasks: ok({ tasks: [] }) } } });
  const { fetcher } = fake({
    '/user/tokens/verify': () => Response.json({ success: true, result: { status: 'active' } }),
    '/rate_limit': () => Response.json({ resources: { core: { limit: 5000, remaining: 5000, reset: 0 } } }),
    '/repos/GemsForge/platform/contents/AGENTS.md': () => Response.json({ encoding: 'base64', content: Buffer.from('GemsForge engine v0.18.0').toString('base64') }),
    '/user/repos?': () => Response.json([]),
    '/user': () => Response.json({ login: 'GemsForge' }),
    '/orgs/GemsForge-LLC/repos': () => Response.json([]),
    'search/issues': () => Response.json({ items: [] }),
    'api.notion.com/v1/data_sources/': () => Response.json({ results: [catalogRow({ n: 1, title: 'Field notes', result: 'Pass' })], has_more: false }),
    'api.github.com/graphql': () => Response.json({ data: { repository: { staging: { name: 'staging' }, main: { name: 'main', compare: { aheadBy: 0, commits: { nodes: [] } } }, master: null } } }),
  });
  const result = await refreshGroup('workspace', { BUCKET: bucket, CLOUDFLARE_TOKEN: 'c-test', GITHUB_TOKEN: 'g-test', NOTION_TOKEN: 'n-test' }, { fetcher, now: NOW });
  // #470 adds five project pages with a repository each, so the release gap reads five more (one GraphQL request each).
  assert.equal(result.requests, 2 + 4 + 1 + 3 + 4 + 5, 'existing workspace reads plus platform reference, identity, two repository listings (#323) and the #470 project repositories');
  assert.equal(bucket.json(SNAPSHOT_KEY).sections.sharedRules.value.reference, '0.18.0');
  assert.deepEqual(bucket.json(SNAPSHOT_KEY).sections.docHealth.value.counts, { pass: 1, fail: 0, notAudited: 0, total: 1 }, 'Doc health read on the workspace tick (#362)');
  assert.deepEqual(bucket.json(SNAPSHOT_KEY).sections.ownerWaits.value.items, []);
  assert.deepEqual(bucket.json(SNAPSHOT_KEY).sections.clientDates.value, { configured: false, items: [] }, 'client dates composed with no requests (#361)');
  assert.deepEqual(bucket.json(SNAPSHOT_KEY).sections.freshness.value, { staleDays: 3, githubReadAt: null }, 'stale threshold saved with no requests (#360)');
  const saved = bucket.json(SNAPSHOT_KEY);
  assert.deepEqual(saved.sections.limits.value.tokens.map((row) => row.status), ['active', 'active']);
  assert.equal(saved.sections.limits.updatedAt, NOW.toISOString());
  assert.deepEqual(saved.sections.tasks, ok({ tasks: [] }));
  assert.ok(!JSON.stringify(saved).includes('acct-a'), 'account ids stay out of the snapshot');
});

/* ---------- Doc health (#362) ---------- */

const catalog = [
  catalogRow({ n: 1, title: 'Brand guide', result: 'Pass', audit: '2026-12-12' }),
  catalogRow({ n: 2, title: 'Release checklist', result: 'Fail', tests: ['Adequate', 'Formatted'], audit: '2026-12-12' }),
  catalogRow({ n: 3, title: 'Onboarding notes', result: 'Fail', tests: ['Adequate'], audit: '2026-12-10' }),
  catalogRow({ n: 4, title: 'Repo readme', result: 'Not audited' }),
  catalogRow({ n: 5, title: 'Old pricing sheet', status: 'Archived', result: 'Fail', tests: ['Retrievable'] }),
  catalogRow({ n: 6, title: 'Draft survey', status: 'Draft' }),
  catalogRow({ n: 7, title: 'Superseded plan', status: 'Superseded', result: 'Fail', tests: ['Adequate'] }),
];

test('Doc health counts audit results, skips Archived and Superseded, and ranks failing tests (#362)', () => {
  const value = docHealthFrom(catalog, DOC_CATALOG_LINK, '');
  assert.deepEqual(value.counts, { pass: 1, fail: 2, notAudited: 2, total: 5 }, 'a row with no audit result counts as Not audited');
  assert.deepEqual(value.tests, [{ test: 'Adequate', count: 2 }, { test: 'Formatted', count: 1 }]);
  assert.deepEqual(value.failing.map((doc) => [doc.docId, doc.title, doc.url]), [
    ['DOC-2', 'Release checklist', 'https://www.notion.so/row2'],
    ['DOC-3', 'Onboarding notes', 'https://www.notion.so/row3'],
  ], 'failing docs link to their catalog rows, most failed tests first');
  assert.equal(value.lastAudit, '2026-12-12');
  assert.equal(value.nextAudit, null);
  assert.equal(DOC_TESTS.length, 7);
});

test('the next audit is the Settings day, or Not scheduled with the 31-day due date (#362)', () => {
  assert.deepEqual(docAuditLine({ lastAudit: '2026-12-12', nextAudit: '2027-01-04' }, NOW), { scheduled: true, day: '2027-01-04', daysLeft: 22, overdue: false, text: 'Next audit Jan 4 (in 22 days)' });
  assert.deepEqual(docAuditLine({ lastAudit: '2026-12-12', nextAudit: null }, NOW), { scheduled: false, day: '2027-01-12', daysLeft: 30, overdue: false, text: 'Not scheduled · due by Jan 12 (in 30 days)' });
  assert.equal(docAuditLine({ lastAudit: null, nextAudit: null }, NOW).text, 'Not scheduled');
  assert.equal(docAuditLine({ lastAudit: '2026-11-01', nextAudit: null }, NOW).overdue, true);
  assert.equal(docAuditLine({ lastAudit: null, nextAudit: '2026-12-11' }, NOW).text, 'Next audit Dec 11 (2 days overdue)');
});

test('NextDocAudit, DocCatalogSource and DocCatalogLink come from the Settings tab (#362)', () => {
  const base = { notionProjectSource: '', projects: [], taskSources: [] };
  const defaults = validateConfig(base).config.status;
  assert.deepEqual([defaults.docCatalogSource, defaults.docCatalogLink, defaults.nextDocAudit], [DOC_CATALOG_SOURCE, DOC_CATALOG_LINK, '']);
  assert.equal(auditDay('2027-01-04'), '2027-01-04');
  assert.equal(auditDay('1/4/2027'), '2027-01-04', 'a Sheet-formatted date');
  assert.equal(auditDay('Jan 4, 2027'), '2027-01-04');
  assert.equal(auditDay('soon'), '');
  const status = configFromTabs({ Settings: [{ Key: 'NextDocAudit', Value: '1/4/2027' }, { Key: 'DocCatalogSource', Value: 'not-an-id' }, { Key: 'DocCatalogLink', Value: 'http://insecure.test' }] }, null).config.status;
  assert.deepEqual([status.nextDocAudit, status.docCatalogSource, status.docCatalogLink], ['2027-01-04', DOC_CATALOG_SOURCE, DOC_CATALOG_LINK], 'malformed overrides fall back to the defaults');
});

test('loadDocHealth reads the catalog in one request and names the sharing fix when Notion refuses (#362)', async () => {
  const status = { docCatalogSource: DOC_CATALOG_SOURCE, docCatalogLink: DOC_CATALOG_LINK, nextDocAudit: '' };
  const { fetcher, calls } = fake({ 'api.notion.com': () => Response.json({ results: catalog, has_more: false }) });
  const budget = new Budget();
  const value = await loadDocHealth(fetcher, budget, { NOTION_TOKEN: 'n-test' }, status);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.endsWith(`/data_sources/${DOC_CATALOG_SOURCE}/query`));
  assert.equal(value.counts.fail, 2);
  const refused = fake({ 'api.notion.com': () => new Response('{}', { status: 404 }) });
  await assert.rejects(loadDocHealth(refused.fetcher, new Budget(), { NOTION_TOKEN: 'n-test' }, status), (error) => {
    assert.match(error.message, /^Doc Catalog refused \(HTTP 404\): share it with the dashboard’s Notion integration\.$/);
    assert.ok(isAccessError(error.message));
    return true;
  });
  const rows = refusedSources(snap({ docHealth: failed('Doc Catalog refused (HTTP 404): share it with the dashboard’s Notion integration.') }));
  assert.deepEqual(rows.map((row) => [row.source, row.fix]), [['Doc Catalog', 'NOTION_TOKEN: share the Doc Catalog with the dashboard’s Notion integration.']]);
});

test('the Doc health Today item shows only when the audit is due within 3 days or overdue (#362)', () => {
  const view = (nextAudit) => docHealthView(snap({ docHealth: ok({ ...docHealthFrom(catalog, DOC_CATALOG_LINK, nextAudit) }) }), NOW);
  assert.equal(docHealthTodayItem(view('2027-01-04')), null);
  assert.deepEqual(docHealthTodayItem(view('2026-12-15')), { text: 'Doc audit due in 2 days · 2 docs fail', tone: 'warn', url: '#dash-docs-heading' });
  assert.deepEqual(docHealthTodayItem(view('2026-12-10')), { text: 'Doc audit overdue · 2 docs fail', tone: 'bad', url: '#dash-docs-heading' });
  assert.equal(docHealthTodayItem(docHealthView(snap({}), NOW)), null);
});

test('Workspace health Today items come last, so mail is never crowded out of the five-item list (#362)', () => {
  const extra = [1, 2, 3, 4, 5].map((n) => ({ text: `Workspace item ${n}`, tone: 'warn', url: '#dash-limits-heading' }));
  const today = todayItems(snap({ mail: ok({ followUpCount: 2, sourceUrl: 'https://mail.example.test/' }) }), NOW, null, extra);
  assert.equal(today.length, 5);
  const mail = today.findIndex((item) => item.text === '2 emails to answer');
  assert.ok(mail >= 0, 'mail keeps its slot');
  assert.ok(today.slice(mail + 1).every((item) => item.text.startsWith('Workspace item')), 'workspace items fill what is left');
  assert.ok(today.slice(0, mail).every((item) => !item.text.startsWith('Workspace item')));
});

test('a release prompt needs the release title convention, so a staging chore about releases is not one (#358, QA)', () => {
  assert.equal(isReleaseTitle('chore(ci): #366 release staging to production'), true);
  assert.equal(isReleaseTitle('chore: #12 release staging to production'), true);
  assert.equal(isReleaseTitle('chore(ci): #42 update release documentation'), false);
  assert.equal(isReleaseTitle('chore(ci): #42 prepare the release checklist'), false);
  assert.equal(isReleaseTitle('feat(build): #9 release notes page'), false);
  assert.equal(isReleaseTitle('chore(ci): release staging to production'), false, 'no issue number, no release PR');
});

test('a calendar event counts as a client date only when confirmed, accepted, not prep, and marked on purpose (#361, QA)', () => {
  const names = ['Harbor Bakery', 'Lantern'];
  // The QA cases: a solo tentative internal hold naming a client is not a handoff ...
  assert.equal(clientCommitment({ title: 'Harbor Bakery handoff hold (internal)', status: 'tentative' }, names), null);
  assert.equal(clientCommitment({ title: `${CLIENT_MARKER} Harbor Bakery handoff prep`, status: 'confirmed' }, names), null, 'prep is never a commitment');
  // ... and an accepted booking with a generic title shows once it carries a Client: line.
  assert.deepEqual(clientCommitment({ title: 'Discovery call', description: 'Agenda\nClient: lantern\nZoom link', status: 'confirmed', selfResponse: 'accepted' }, names), { client: 'Lantern', what: 'Meeting' });
  assert.deepEqual(clientCommitment({ title: 'Kickoff', description: 'Client: Maple Clinic', status: 'confirmed' }, names), { client: 'Maple Clinic', what: 'Meeting' }, 'a name not in ClientNames still counts when stated on purpose');
  // A name alone is not enough; the 🤝 marker or Client: line is.
  assert.equal(clientCommitment({ title: 'Lantern handoff', status: 'confirmed' }, names), null);
  assert.deepEqual(clientCommitment({ title: `${CLIENT_MARKER} Lantern handoff`, status: 'confirmed' }, names), { client: 'Lantern', what: 'Handoff' });
  // Not accepted by the owner, or cancelled: left out.
  assert.equal(clientCommitment({ title: `${CLIENT_MARKER} Lantern review`, status: 'confirmed', selfResponse: 'needsAction' }, names), null);
  assert.equal(clientCommitment({ title: `${CLIENT_MARKER} Lantern review`, status: 'cancelled' }, names), null);
  // Only the client and the keyword come back, never the title, notes or guests.
  const result = clientCommitment({ title: 'Discovery call with Ana', description: 'Client: Lantern\nPhone 555-0100', status: 'confirmed' }, names);
  assert.deepEqual(Object.keys(result).sort(), ['client', 'what']);
  assert.ok(!JSON.stringify(result).includes('555') && !JSON.stringify(result).includes('Ana'));
});
