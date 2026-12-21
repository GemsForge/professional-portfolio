import { composeProjects, composeActivity } from "../lib/owner-dashboard-refresh.ts";
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import test from 'node:test';
import { CONFIG_KEY, SNAPSHOT_KEY, STATE_KEY } from '../lib/owner-dashboard-keys.ts';
import { cronAccounts, groupForTime, refreshGroup, REFRESH_CRON } from '../lib/owner-dashboard-refresh.ts';
import { Budget, validateConfig, githubToken, loadCronUsage, CRON_MAX_AGE_MS, CRON_UNAVAILABLE, WORKERS_FREE_CRON_LIMIT } from '../lib/owner-dashboard-sources.ts';
import { MANUAL_REFRESH_KEY, ownerDashboardRequest, OWNER_DASHBOARD_REFRESH_API } from '../lib/owner-dashboard-server.ts';
import { cronsFor, dashboardRefreshVarsFor, DASHBOARD_REFRESH_CRON } from '../scripts/deploy-target.mjs';
import { GOOGLE_SCOPES, allDayStart, configFromTabs, findGmailLabel, labelKey, plainLabel, tabRows } from '../lib/owner-dashboard-google.ts';
import { SCOPES as CONSENT_SCOPES } from '../scripts/google-consent.mjs';

/**
 * Worker refresh (#211): ports of the Notion, GitHub and Cloudflare loaders,
 * run one group per cron tick against recorded-style sample responses. All
 * IDs, names and tokens are fictional test values.
 */

const site = 'https://www.gemsforge.com';
const owner = { 'oai-authenticated-user-id': 'owner', 'oai-authenticated-user-email': 'forgekeeper@gemsforge.com' };
const NOW = new Date('2026-12-07T15:00:00Z'); // Monday 10:00 in New York
const PROJECTS_DS = '11111111-2222-3333-4444-555555555555';
const TASKS_DS = '66666666-7777-8888-9999-000000000000';
const USER = 'user-1';

const config = {
  notionProjectSource: PROJECTS_DS,
  sourceLinks: { projects: 'https://www.notion.so/example-projects', tasks: 'https://www.notion.so/example-tasks', cloudflare: 'https://dash.cloudflare.com/' },
  projects: [
    { NotionPageId: 'aaaaaaaa-0000-0000-0000-000000000001', GitHubRepo: 'example-org/lantern', GitHubProjectId: '3', ProductionHostname: 'www.example-lantern.test', CloudflareWorker: 'lantern-site', CloudflareAccountId: 'acct-a' },
    { NotionPageId: 'aaaaaaaa-0000-0000-0000-000000000002', GitHubRepo: 'other-org/harbor', GitHubProjectId: '', ProductionHostname: 'app.example-legacy.test', CloudflareWorker: '', CloudflareAccountId: '' },
  ],
  taskSources: [{ DataSourceId: TASKS_DS, Label: 'Client work', AssigneeProperty: 'Assignee', StatusProperty: 'Status', DueProperty: 'Due', TitleProperty: 'Name', DoneStatuses: '' }],
  highlights: [{ Date: '2026-12-01', Title: 'Signed second retainer', Category: '', URL: 'https://www.notion.so/h1', Pinned: 'yes' }, { Date: '2026-12-02', Title: 'Not pinned', Category: '', URL: '', Pinned: 'no' }],
};

const title = (text) => ({ type: 'title', title: [{ plain_text: text }] });
const status = (name) => ({ type: 'status', status: { name } });
const notionProjects = [
  { id: 'aaaaaaaa-0000-0000-0000-000000000001', url: 'https://www.notion.so/p1', last_edited_time: '2026-12-01T00:00:00Z', properties: { Name: title('Lantern Booking App'), Status: status('In progress') } },
  { id: 'aaaaaaaa-0000-0000-0000-000000000002', url: 'https://www.notion.so/p2', last_edited_time: '2026-12-01T00:00:00Z', properties: { Name: title('Harbor Newsletter'), Status: status('In progress') } },
  { id: 'aaaaaaaa-0000-0000-0000-000000000003', url: 'https://www.notion.so/p3', last_edited_time: '2026-12-01T00:00:00Z', properties: { Name: title('Old idea'), Status: status('Paused') } },
];
const task = (id, name, state, due, people = [USER], edited = '2026-12-05T12:00:00Z') => ({
  id, url: `https://www.notion.so/${id}`, last_edited_time: edited,
  properties: { Name: title(name), Status: status(state), Due: { date: due ? { start: due } : null }, Assignee: { people: people.map((p) => ({ id: p })) } },
});
const notionTasks = [
  task('t1', 'Send kickoff agenda', 'Not started', '2026-12-04'),
  task('t2', 'Review invoice draft', 'In progress', '2026-12-09'),
  task('t3', 'Far future', 'Not started', '2027-01-30'),
  task('t4', 'Someone else', 'Not started', '2026-12-08', ['user-2']),
  task('t5', 'Update pricing page', 'Done', '2026-12-03', [USER], '2026-12-06T19:00:00Z'),
  task('t6', 'Dropped', 'Cancelled', '2026-12-08'),
];

const GOALS_DS = '44e4b010-fc9d-4cd0-870f-469f0b92afde';
const goal = (id, name, state, milestone, edited = '2026-12-05T12:00:00Z', extra = {}) => ({
  id, url: `https://www.notion.so/${id}`, last_edited_time: edited,
  properties: { Name: title(name), Status: status(state), Scope: { type: 'select', select: { name: 'Studio' } }, 'GitHub milestone': { type: 'url', url: milestone }, Progress: { type: 'number', number: null }, 'Next step': { type: 'rich_text', rich_text: [] }, ...extra },
});
const notionGoals = [
  goal('g1', 'Launch the Studio', 'In progress', 'https://github.com/example-org/lantern/milestone/2'),
  goal('g2', 'Register the trademark', 'In progress', null, '2026-11-01T12:00:00Z'),
  goal('g3', 'Write a book', 'Next', null),
  goal('g4', 'Old plan', 'Blocked', null),
];
const gmailBatch = [
  '--batch_x', 'Content-Type: application/http', '', 'HTTP/1.1 200 OK', 'Content-Type: application/json; charset=UTF-8', '',
  '{\n  "id": "m1",\n  "internalDate": "1764943200000",\n  "payload": {\n    "headers": [\n      { "name": "Subject", "value": "Harbor recap: newsletter shipped" },\n      { "name": "To", "value": "Ana <ana@example-harbor.test>" }\n    ]\n  }\n}',
  '--batch_x', 'Content-Type: application/http', '', 'HTTP/1.1 200 OK', 'Content-Type: application/json; charset=UTF-8', '',
  '{\n  "id": "m2",\n  "internalDate": "1764943200000",\n  "payload": {\n    "headers": [\n      { "name": "Subject", "value": "Invoice 12" }\n    ]\n  }\n}',
  '--batch_x--',
].join('\r\n');

/**
 * Fake upstream APIs. `overrides` maps a URL substring to a status code, so a
 * test can revoke one token. Every call is recorded.
 */
/** A fictional platform schedule file (#511): one agent that reads its prompt live, one applied from an older commit. */
const agentSchedules = { version: 1, agents: [
  { name: 'Sample planner', runsOn: 'Claude scheduled task', where: 'cloud', timeZone: 'America/New_York', days: 'daily', times: ['08:39', '17:39'], promptFile: 'agents/automations/sample-planner.md', readsLive: true },
  { name: 'Sample finisher', runsOn: 'Codex scheduled task', where: 'mac', timeZone: 'America/New_York', days: 'weekdays', every: '2h', between: ['08:00', '22:00'], promptFile: 'agents/automations/sample-finisher.prompt.md', appliedCommit: 'abc1234' },
] };

function upstream(overrides = {}) {
  const calls = [];
  const fetcher = async (url, init = {}) => {
    calls.push({ url, init });
    for (const [part, code] of Object.entries(overrides)) if (url.includes(part)) return new Response('{}', { status: code });
    const body = (() => { try { return init.body ? JSON.parse(init.body) : {}; } catch { return {}; } })();
    if (url.includes(`/data_sources/${PROJECTS_DS}/query`)) return Response.json({ results: notionProjects, has_more: false });
    if (url.includes(`/data_sources/${TASKS_DS}/query`)) return Response.json({ results: notionTasks, has_more: false });
    if (url === 'https://api.github.com/graphql') {
      // Scheduled agents (#511): the last commit of each prompt file, in the order the schedule lists them.
      if (body.query.includes('history(first:1')) return Response.json({ data: { repository: { object: { f0: { nodes: [{ oid: 'aaaa111122223333', committedDate: '2026-12-05T10:00:00Z' }] }, f1: { nodes: [{ oid: 'ffff000011112222', committedDate: '2026-12-06T10:00:00Z' }] } } } } });
      if (body.query.includes('repositoryOwner')) return Response.json({ data: { repositoryOwner: { projectV2: { id: 'PVT_lantern' } } } });
      if (body.query.includes('repository(owner')) return Response.json({ data: { repository: null } });
      return Response.json({ data: { node: { items: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [
        { fieldValues: { nodes: [{ name: 'Todo', field: { name: 'Status' } }] }, content: { repository: { nameWithOwner: 'example-org/lantern' } } },
        { fieldValues: { nodes: [{ name: 'Done', field: { name: 'Status' } }] }, content: { repository: { nameWithOwner: 'example-org/lantern' } } },
        { fieldValues: { nodes: [{ name: 'Done', field: { name: 'Status' } }] }, content: { repository: { nameWithOwner: 'example-org/lantern' } } },
      ] } } } });
    }
    if (url.includes('/repos/example-org/lantern/pulls?state=open')) return Response.json([{ title: 'Add waitlist' }, { title: 'Fix time zones' }, { title: 'Draft: pricing' }]);
    if (url.includes('/repos/example-org/lantern/pulls')) return Response.json([
      { merged_at: '2026-12-05T15:02:11Z', title: 'Add date picker', html_url: 'https://github.com/example-org/lantern/pull/42', updated_at: '2026-12-05T15:02:11Z' },
      { merged_at: null, title: 'Closed unmerged', html_url: 'https://github.com/example-org/lantern/pull/41', updated_at: '2026-12-04T00:00:00Z' },
    ]);
    if (url.includes('/repos/other-org/harbor/pulls')) return new Response('{}', { status: 404 });
    if (url.includes('/workers/scripts/lantern-site/deployments')) return Response.json({ success: true, result: { deployments: [{ created_on: '2026-12-06T21:40:00Z' }] } });
    if (url === 'https://api.cloudflare.com/client/v4/graphql') return Response.json({ data: { viewer: { accounts: [{ workersInvocationsAdaptive: [{ sum: { errors: 4, requests: 5120 } }] }] } } });
    if (url === 'https://www.example-lantern.test') return new Response('ok', { status: 200 });
    if (url === 'https://app.example-legacy.test') return new Response('down', { status: 503 });
    // Status panels (#300): fictional goals, pages, commits, milestones, hosted projects, Drive files and sent mail.
    if (url.includes(`/data_sources/${GOALS_DS}/query`)) return Response.json({ results: notionGoals, has_more: false });
    if (url.includes('/v1/blocks/')) return Response.json({ results: [{ type: 'to_do', to_do: { checked: true } }, { type: 'to_do', to_do: { checked: false } }, { type: 'paragraph' }] });
    if (url.includes('/v1/pages/') && init.method === 'PATCH') return Response.json({ object: 'page' });
    if (url === 'https://api.notion.com/v1/search') return Response.json({ results: [
      { object: 'page', url: 'https://www.notion.so/pg1', last_edited_time: '2026-12-07T14:00:00Z', last_edited_by: { id: USER }, properties: { title: title('Kickoff notes') } },
      { object: 'page', url: 'https://www.notion.so/pg2', last_edited_time: '2026-12-07T13:00:00Z', last_edited_by: { id: 'user-2' }, properties: { title: title('Not mine') } },
    ] });
    if (url.includes('/commits?since=')) return Response.json([{ commit: { author: { date: '2026-12-07T13:00:00Z' } } }, { commit: { author: { date: '2026-12-07T14:00:00Z' } } }]);
    if (url.includes('/issues?milestone=')) return Response.json([
      { number: 7, title: 'Closed one', state: 'closed', html_url: 'https://github.com/example-org/lantern/issues/7' },
      { number: 8, title: 'Write the pricing page', state: 'open', html_url: 'https://github.com/example-org/lantern/issues/8' },
      { number: 9, title: 'A pull request', state: 'open', pull_request: {}, html_url: 'https://github.com/example-org/lantern/pull/9' },
    ]);
    // Cron Triggers (#336): lantern-site has two, lantern-api one.
    if (url.endsWith('/workers/scripts/lantern-site/schedules')) return Response.json({ success: true, result: { schedules: [{ cron: '*/5 * * * *' }, { cron: '0 8 * * *' }] } });
    if (url.endsWith('/workers/scripts/lantern-api/schedules')) return Response.json({ success: true, result: { schedules: [{ cron: '0 * * * *' }] } });
    if (url.endsWith('/workers/scripts')) return Response.json({ success: true, result: [{ id: 'lantern-site', modified_on: '2026-12-01T00:00:00Z' }, { id: 'lantern-api', modified_on: '2026-12-02T00:00:00Z' }] });
    if (url.endsWith('/pages/projects')) return Response.json({ success: true, result: [{ name: 'harbor-docs', subdomain: 'harbor-docs.pages.dev', domains: ['harbor-docs.pages.dev', 'docs.example-harbor.test'], latest_deployment: { created_on: '2026-12-03T00:00:00Z' } }] });
    if (url.startsWith('https://www.googleapis.com/drive/v3/files') && url.includes('modifiedByMeTime')) return Response.json({ files: [{ name: 'Proposal draft', webViewLink: 'https://docs.google.com/document/d/x', modifiedByMeTime: '2026-12-06T12:00:00Z' }, { name: 'Shared to me', webViewLink: 'https://docs.google.com/document/d/y' }] });
    if (url.includes('/messages?labelIds=SENT')) return Response.json({ messages: [{ id: 'm1' }, { id: 'm2' }] });
    if (url === 'https://www.googleapis.com/batch/gmail/v1') return new Response(gmailBatch, { status: 200 });
    // Dev engine picks (#508): fictional search counts, PR bodies, skill folders, contracts and tags.
    if (url.startsWith('https://api.github.com/search/issues?q=is%3Apr%20created')) return Response.json({ total_count: url.includes('GemsForge-LLC') ? 3 : 12, items: [] });
    if (url.startsWith('https://api.github.com/search/issues?q=is%3Apr%20is%3Amerged')) return Response.json(url.includes('GemsForge-LLC') ? { total_count: 0, items: [] } : { total_count: 2, items: [
      { title: 'feat(build): add a sample card', html_url: 'https://github.com/GemsForge/sample-repo/pull/12', body: 'Closes #11\n\nRules used: block v0.23.0 · role builder · skills refine-story, verify-ui · agent Example Agent' },
      { title: 'fix(build): tidy a sample label', html_url: 'https://github.com/GemsForge/sample-repo/pull/13', body: 'Closes #10' },
    ] });
    if (url === 'https://api.github.com/repos/GemsForge/platform/contents/skills?ref=staging') return Response.json([{ type: 'dir', name: 'refine-story' }, { type: 'dir', name: 'verify-ui' }, { type: 'file', name: 'README.md' }]);
    if (url.startsWith('https://api.github.com/repos/GemsForge/ui/contents/packages/ui/contracts')) return Response.json([
      { type: 'file', name: 'Button.contract.json' }, { type: 'file', name: 'Card.contract.json' }, { type: 'file', name: 'README.md' },
      ...(url.endsWith('ref=staging') ? [{ type: 'file', name: 'Meter.contract.json' }] : []),
    ]);
    // Scheduled agents (#511): a fictional schedule file in the PLAT-282 format.
    if (url === 'https://api.github.com/repos/GemsForge/platform/contents/agents/automations/schedules.json?ref=staging') return new Response(JSON.stringify(agentSchedules), { status: 200 });
    if (url === 'https://api.github.com/repos/GemsForge/ui/tags?per_page=100') return Response.json([{ name: '@gemsforge/ui-extra@2.0.0' }, { name: '@gemsforge/ui@0.3.1' }, { name: '@gemsforge/ui@0.10.0' }]);
    throw new Error(`unexpected request ${url}`);
  };
  return { fetcher, calls };
}

/** R2 stand-in with etags and conditional puts. `failPuts` forces conflicts. */
class Bucket {
  constructor(objects = {}) { this.objects = new Map(); this.version = 0; this.failPuts = 0; for (const [k, v] of Object.entries(objects)) this.set(k, JSON.stringify(v)); }
  set(key, text, meta = {}) { this.version += 1; this.objects.set(key, { text, meta, etag: `v${this.version}` }); }
  async head(key) { const o = this.objects.get(key); return o ? { etag: o.etag, customMetadata: o.meta } : null; }
  async get(key) { const o = this.objects.get(key); return o ? { etag: o.etag, customMetadata: o.meta, json: async () => JSON.parse(o.text) } : null; }
  async put(key, text, options = {}) {
    const existing = this.objects.get(key);
    const only = options.onlyIf;
    if (key === SNAPSHOT_KEY && this.failPuts > 0) { this.failPuts -= 1; this.set(key, existing?.text ?? '{"refreshedAt":null,"sections":{}}', existing?.meta); return null; }
    if (only instanceof Headers && only.get('If-None-Match') === '*' && existing) return null;
    if (only && !(only instanceof Headers) && only.etagMatches && only.etagMatches !== existing?.etag) return null;
    this.set(key, text, options.customMetadata ?? {});
    return { etag: `v${this.version}` };
  }
  json(key) { const o = this.objects.get(key); return o ? JSON.parse(o.text) : undefined; }
}

const tokens = { NOTION_TOKEN: 'n-test', NOTION_USER_ID: USER, GITHUB_TOKEN: 'g-test', CLOUDFLARE_TOKEN: 'c-test' };
const envWith = (objects = { [CONFIG_KEY]: config }, extra = {}) => ({ BUCKET: new Bucket(objects), ...tokens, ...extra });
const run = (group, env, fetcher) => refreshGroup(group, env, { fetcher, now: NOW });

test('cron ticks rotate Notion, GitHub, Cloudflare, progress and workspace, each every 25 minutes on the one cron (#343, #359)', () => {
  // Slots count from the epoch: 2026-12-07T15:00Z is slot 5,875,452, which is 2 mod 5 (cloudflare).
  const at = (minute) => groupForTime(Date.parse('2026-12-07T15:00:00Z') + minute * 60_000);
  assert.deepEqual([0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60].map(at),
    ['cloudflare', 'progress', 'workspace', 'notion', 'github', 'cloudflare', 'progress', 'workspace', 'notion', 'github', 'cloudflare', 'progress', 'workspace']);
  // Every group runs every fifth tick, across the hour boundary too.
  for (let minute = 0; minute < 180; minute += 5) assert.equal(at(minute), at(minute + 25));
  assert.equal(REFRESH_CRON, DASHBOARD_REFRESH_CRON, 'the Worker and the deploy config agree on the cron');
});

test('the refresh cron is production-only and the switch is off unless production says on', () => {
  assert.deepEqual(cronsFor('production'), ['17 3 * * *', '*/5 * * * *', '*/10 * * * *']);
  assert.deepEqual(cronsFor('staging'), ['*/10 * * * *'], 'staging has only the Messenger Gmail sync (#251, #327)');
  assert.deepEqual(dashboardRefreshVarsFor('production', { DASHBOARD_WORKER_REFRESH: 'on' }), { DASHBOARD_WORKER_REFRESH: 'on' });
  assert.deepEqual(dashboardRefreshVarsFor('production', {}), {});
  assert.deepEqual(dashboardRefreshVarsFor('staging', { DASHBOARD_WORKER_REFRESH: 'on' }), {});
  assert.throws(() => dashboardRefreshVarsFor('production', { DASHBOARD_WORKER_REFRESH: 'yes' }), /on or off/);
});

test('saved mappings are validated: unknown fields dropped, links https only, IDs checked', () => {
  const check = validateConfig({ ...config, secret: 'x', sourceLinks: { projects: 'javascript:alert(1)', tasks: 'https://ok.test' }, projects: [{ ...config.projects[0], extra: 'dropped' }] });
  assert.equal(check.ok, true);
  assert.equal(check.config.secret, undefined);
  assert.equal(check.config.projects[0].extra, undefined);
  assert.equal(check.config.sourceLinks.projects, '');
  assert.equal(validateConfig({ notionProjectSource: 'not an id' }).ok, false);
  assert.equal(validateConfig({ projects: Array(201).fill({}) }).ok, false);
});

test('per-owner GitHub tokens override the default one', () => {
  assert.equal(githubToken({ GITHUB_TOKEN: 'default', GITHUB_TOKEN_OTHER_ORG: 'other' }, 'other-org'), 'other');
  assert.equal(githubToken({ GITHUB_TOKEN: 'default' }, 'example-org'), 'default');
});

test('Notion: projects and My Tasks match the Apps Script rules, and activity is rebuilt', async () => {
  const env = envWith();
  const { fetcher } = upstream();
  const result = await run('notion', env, fetcher);
  assert.deepEqual(result.errors, {});
  // Projects and tasks (2), then #300: goals query, one checklist page, one write-back, recent pages search; then #508's eight GitHub picks
  // and #511's schedule file and prompt-version query.
  assert.equal(result.requests, 16, 'six Notion reads, the eight #508 GitHub picks, then the two #511 agent reads');
  const { sections, refreshedAt } = env.BUCKET.json(SNAPSHOT_KEY);
  assert.equal(refreshedAt, NOW.toISOString());
  assert.equal(sections.projects.value.activeCount, 2);
  assert.deepEqual(sections.projects.value.projects.map((p) => [p.name, p.repository, p.deliveryStatus]),
    [['Lantern Booking App', 'example-org/lantern', 'Not on a GitHub Project board'], ['Harbor Newsletter', 'other-org/harbor', 'Not on a GitHub Project board']]);
  assert.equal(sections.tasks.value.dueCount, 2, 'overdue and due this week; not far-future, others’, done or cancelled');
  assert.deepEqual(sections.tasks.value.tasks.map((t) => t.title), ['Send kickoff agenda', 'Review invoice draft']);
  assert.deepEqual(sections.tasks.value.completed.map((t) => t.title), ['Update pricing page']);
  assert.deepEqual(sections.activity.value.items.map((i) => i.title), ['Completed Update pricing page', 'Signed second retainer']);
  assert.equal(sections.activity.value.days.length, 91);
});

test('GitHub: stage counts join projects, merged PRs reach activity, one unreadable repo is isolated', async () => {
  const env = envWith();
  const { fetcher } = upstream();
  await run('notion', env, fetcher);
  const result = await run('github', env, fetcher);
  assert.deepEqual(result.errors, {});
  const { sections } = env.BUCKET.json(SNAPSHOT_KEY);
  const [lantern, harbor] = sections.projects.value.projects;
  assert.deepEqual(lantern.stages, { Todo: 1, Done: 2 });
  assert.equal(lantern.deliveryStatus, '');
  assert.equal(harbor.deliveryStatus, 'GitHub repo not readable by the dashboard token');
  // Open pull requests (#269): counted per repository; an unreadable repository has no count, never 0.
  assert.equal(lantern.openPulls, 3);
  assert.equal(harbor.openPulls, null);
  assert.ok(result.requests <= 45, `used ${result.requests}`);
  const merged = sections.activity.value.items.find((i) => i.category === 'Merged PR');
  assert.deepEqual(merged, { at: '2026-12-05T15:02:11Z', title: 'Add date picker', category: 'Merged PR', url: 'https://github.com/example-org/lantern/pull/42', project: 'Lantern Booking App' });
  assert.ok(sections.activity.value.partialSources.includes('GitHub other-org/harbor'));
  assert.equal(env.BUCKET.json(STATE_KEY).github.unreadable['other-org/harbor'], 'Repository other-org/harbor is not readable.');
  // Stale data (#360): a GitHub tick that answered records when, for the workspace tick's freshness section.
  assert.equal(env.BUCKET.json(STATE_KEY).github.readAt, NOW.toISOString());
});

test('QA: one inaccessible GitHub Project fails only its repositories; others and merged PRs still refresh', async () => {
  const two = { ...config, projects: [...config.projects, { ...config.projects[0], NotionPageId: 'aaaaaaaa-0000-0000-0000-000000000009', GitHubRepo: 'example-org/beacon', GitHubProjectId: 'PVT_beacon', ProductionHostname: '' }] };
  const env = envWith({ [CONFIG_KEY]: two });
  const { fetcher } = upstream();
  const failing = async (url, init) => {
    if (url === 'https://api.github.com/graphql' && JSON.parse(init.body).variables?.id === 'PVT_beacon') return new Response('{}', { status: 403 });
    if (url.includes('/repos/example-org/beacon/pulls')) return Response.json([]);
    return fetcher(url, init);
  };
  const result = await run('github', env, failing);
  assert.deepEqual(result.errors, {}, 'the GitHub group as a whole still succeeds');
  const github = env.BUCKET.json(STATE_KEY).github;
  assert.deepEqual(github.counts['example-org/lantern'], { Todo: 1, Done: 2 });
  assert.equal(github.unreadable['example-org/beacon'], 'Source API returned HTTP 403');
  assert.equal(github.merges.length, 1, 'merged PRs still read');
});

test('QA: stage counts kept after a failed GitHub refresh are flagged out of date', async () => {
  const env = envWith();
  await run('notion', env, upstream().fetcher);
  await run('github', env, upstream().fetcher);
  await refreshGroup('github', env, { fetcher: upstream({ 'api.github.com': 401 }).fetcher, now: new Date(NOW.getTime() + 600_000) });
  assert.equal(env.BUCKET.json(STATE_KEY).github.readAt, NOW.toISOString(), 'a failed tick keeps the last time GitHub answered (#360)');
  const lantern = env.BUCKET.json(SNAPSHOT_KEY).sections.projects.value.projects[0];
  assert.deepEqual(lantern.stages, { Todo: 1, Done: 2 }, 'last good counts kept');
  assert.equal(lantern.deliveryStatus, 'GitHub progress is out of date: the last refresh failed');
});

test('Cloudflare: uptime, deployments and 24-hour errors per site', async () => {
  const env = envWith();
  const { fetcher } = upstream();
  const result = await run('cloudflare', env, fetcher);
  assert.equal(result.errors.cloudflare, undefined);
  const value = env.BUCKET.json(SNAPSHOT_KEY).sections.cloudflare.value;
  assert.deepEqual([value.hostedCount, value.errorCount, value.downCount], [2, 4, 1]);
  const [lantern, legacy] = value.sites;
  assert.deepEqual([lantern.up, lantern.httpStatus, lantern.errors, lantern.requests, lantern.deployedAt, lantern.monitoring], [true, 200, 4, 5120, '2026-12-06T21:40:00Z', 'Worker analytics']);
  assert.deepEqual([legacy.up, legacy.httpStatus, legacy.errors, legacy.monitoring], [false, 503, null, 'Uptime check only']);
  assert.equal(JSON.stringify(value).includes('acct-a'), false, 'account IDs never reach the snapshot');
  assert.ok(env.BUCKET.json(SNAPSHOT_KEY).sections.activity.value.items.some((i) => i.title === 'Deployed www.example-lantern.test' && i.project === 'www.example-lantern.test'));
});

/* ---------- Cron usage (#336) ---------- */

/** Fake schedules API: `crons` maps `account/worker` to its cron list, or to an HTTP status to fail with. */
function schedulesUpstream(crons) {
  const calls = [];
  const fetcher = async (url) => {
    calls.push(url);
    const match = url.match(/accounts\/([^/]+)\/workers\/scripts\/([^/]+)\/schedules$/);
    const entry = match && crons[`${match[1]}/${match[2]}`];
    if (typeof entry === 'number') return new Response('{}', { status: entry });
    if (!entry) throw new Error(`unexpected request ${url}`);
    return Response.json({ success: true, result: { schedules: entry.map((cron) => ({ cron })) } });
  };
  return { fetcher, calls };
}
const scriptMap = (entries) => new Map(Object.entries(entries).map(([account, names]) => [account, names.map((name) => ({ name, modifiedOn: '2026-12-01T00:00:00Z' }))]));
const cronOptions = { now: NOW, limit: WORKERS_FREE_CRON_LIMIT };

test('#336 cron usage: counts every Cron Trigger per account against the Workers Free limit', async () => {
  const { fetcher } = schedulesUpstream({
    'acct-a/one': ['*/5 * * * *'], 'acct-a/two': ['0 * * * *', '0 8 * * *'], 'acct-a/quiet': [],
    'acct-b/w1': ['* * * * *'], 'acct-b/w2': ['*/2 * * * *'], 'acct-b/w3': ['0 0 * * *', '0 12 * * *'], 'acct-b/w4': ['0 6 * * 1'],
  });
  const accounts = [{ id: 'acct-a', label: 'www.example-lantern.test' }, { id: 'acct-b', label: 'Account 2' }];
  const { usage, cache } = await loadCronUsage(fetcher, new Budget(), tokens, accounts, scriptMap({ 'acct-a': ['one', 'two', 'quiet'], 'acct-b': ['w1', 'w2', 'w3', 'w4'] }), {}, cronOptions);
  assert.deepEqual(usage.map((row) => [row.label, row.used, row.limit, row.pending, row.note]), [['www.example-lantern.test', 3, 5, 0, null], ['Account 2', 5, 5, 0, null]]);
  assert.deepEqual(usage[0].workers, [{ name: 'two', crons: ['0 * * * *', '0 8 * * *'] }, { name: 'one', crons: ['*/5 * * * *'] }], 'Workers without crons are left out, busiest first');
  assert.deepEqual(Object.keys(cache['acct-a']), ['one', 'two', 'quiet'], 'every read is saved for the next tick');
  assert.equal(JSON.stringify(usage).includes('acct-'), false, 'no account ID in the panel value');
});

test('#336 cron usage: a failed read shows "Cron usage unavailable" for that account only, or keeps the saved count', async () => {
  const { fetcher } = schedulesUpstream({ 'acct-a/one': 403, 'acct-b/w1': ['* * * * *'] });
  const accounts = [{ id: 'acct-a', label: 'A' }, { id: 'acct-b', label: 'B' }];
  const scripts = scriptMap({ 'acct-a': ['one'], 'acct-b': ['w1'] });
  const first = await loadCronUsage(fetcher, new Budget(), tokens, accounts, scripts, {}, cronOptions);
  assert.deepEqual(first.usage.map((row) => [row.used, row.note]), [[null, CRON_UNAVAILABLE], [1, null]]);
  // With an earlier good read saved, the failure keeps that count.
  const saved = { 'acct-a': { one: { crons: ['0 * * * *'], modifiedOn: '2026-11-01T00:00:00Z', readAt: '2026-12-07T10:00:00Z' } } };
  const second = await loadCronUsage(fetcher, new Budget(), tokens, accounts, scripts, saved, cronOptions);
  assert.deepEqual(second.usage.map((row) => [row.used, row.note]), [[1, null], [1, null]]);
  // An account whose script list could not be read is unavailable, and its saved reads are kept.
  const unlisted = await loadCronUsage(fetcher, new Budget(), tokens, accounts, scriptMap({ 'acct-b': ['w1'] }), saved, cronOptions);
  assert.deepEqual([unlisted.usage[0].used, unlisted.usage[0].note], [null, CRON_UNAVAILABLE]);
  assert.deepEqual(unlisted.cache['acct-a'], saved['acct-a']);
});

test('#336 cron usage: reads only new, redeployed or hour-old Workers, within the run budget', async () => {
  const { fetcher, calls } = schedulesUpstream({ 'acct-a/one': ['* * * * *'], 'acct-a/two': ['0 * * * *'], 'acct-a/three': [] });
  const accounts = [{ id: 'acct-a', label: 'A' }];
  const scripts = scriptMap({ 'acct-a': ['one', 'two', 'three'] });
  const recent = new Date(NOW.getTime() - 60_000).toISOString();
  const old = new Date(NOW.getTime() - CRON_MAX_AGE_MS - 60_000).toISOString();
  const cache = { 'acct-a': {
    one: { crons: ['* * * * *'], modifiedOn: '2026-12-01T00:00:00Z', readAt: recent },
    two: { crons: [], modifiedOn: '2026-11-01T00:00:00Z', readAt: recent },
    three: { crons: [], modifiedOn: '2026-12-01T00:00:00Z', readAt: old },
  } };
  const { usage } = await loadCronUsage(fetcher, new Budget(), tokens, accounts, scripts, cache, cronOptions);
  assert.deepEqual(calls.map((url) => url.split('/').at(-2)).sort(), ['three', 'two'], 'the fresh read of "one" is reused');
  assert.equal(usage[0].used, 2, 'the redeployed Worker\'s new cron is counted');
  // With no budget left, nothing is read: unread Workers are pending and the count is a lower bound.
  const spent = new Budget(); spent.used = spent.max;
  const empty = await loadCronUsage(fetcher, spent, tokens, accounts, scripts, { 'acct-a': { one: cache['acct-a'].one } }, cronOptions);
  assert.deepEqual([empty.usage[0].used, empty.usage[0].pending, empty.usage[0].note], [1, 2, null]);
});

test('#336 cron usage: the Cloudflare tick saves cron usage in Site health without account IDs; a limit setting raises it', async () => {
  const env = envWith();
  const result = await run('cloudflare', env, upstream().fetcher);
  assert.equal(result.errors.cloudflare, undefined);
  const value = env.BUCKET.json(SNAPSHOT_KEY).sections.cloudflare.value;
  assert.deepEqual(value.crons, [{ label: 'www.example-lantern.test', used: 3, limit: 5, pending: 0, note: null, workers: [{ name: 'lantern-site', crons: ['*/5 * * * *', '0 8 * * *'] }, { name: 'lantern-api', crons: ['0 * * * *'] }] }]);
  assert.deepEqual([value.hostedCount, value.errorCount, value.downCount], [2, 4, 1], 'the summary counts are unchanged');
  assert.equal(JSON.stringify(env.BUCKET.json(SNAPSHOT_KEY)).includes('acct-a'), false, 'account IDs never reach the snapshot');
  assert.ok(env.BUCKET.json(STATE_KEY).crons['acct-a']['lantern-site'], 'reads are cached in the Worker state');
  // The next tick within the hour reuses the cache: no schedules requests.
  const again = upstream();
  await refreshGroup('cloudflare', env, { fetcher: again.fetcher, now: new Date(NOW.getTime() + 900_000) });
  assert.equal(again.calls.filter((call) => call.url.endsWith('/schedules')).length, 0);
  // A failing schedules read leaves the rest of Site health intact.
  const failing = envWith();
  const broken = await run('cloudflare', failing, upstream({ '/schedules': 403 }).fetcher);
  assert.equal(broken.errors.cloudflare, undefined);
  const brokenValue = failing.BUCKET.json(SNAPSHOT_KEY).sections.cloudflare.value;
  assert.deepEqual([brokenValue.crons[0].used, brokenValue.crons[0].note, brokenValue.sites.length], [null, CRON_UNAVAILABLE, 2]);
  // CronLimit in the Settings tab (a paid plan) raises the limit; a bad value falls back to 5.
  assert.equal(validateConfig({ ...config, status: { cronLimit: '250' } }).config.status.cronLimit, 250);
  assert.equal(validateConfig({ ...config, status: { cronLimit: 'lots' } }).config.status.cronLimit, 5);
  assert.equal(validateConfig(config).config.status.cronLimit, 5);
});

test('#336 cron accounts are named by a mapped site, never by ID', () => {
  const projects = [
    { ...config.projects[0], CloudflareAccountId: 'acct-a' },
    { ...config.projects[0], ProductionHostname: 'www.example-tax.test', CloudflareWorker: 'tax', CloudflareAccountId: 'acct-b' },
    { ...config.projects[0], ProductionHostname: '', CloudflareWorker: '', CloudflareAccountId: 'acct-c' },
  ];
  assert.deepEqual(cronAccounts({ ...config, projects }, { CLOUDFLARE_ACCOUNT_ID: 'acct-d' }).map((row) => row.label), ['www.example-lantern.test', 'www.example-tax.test', 'Account 3', 'Default account']);
});

test('a revoked token marks only its own section stale and keeps the last good value', async () => {
  const env = envWith();
  await run('notion', env, upstream().fetcher);
  await run('cloudflare', env, upstream().fetcher);
  const before = env.BUCKET.json(SNAPSHOT_KEY).sections;
  const result = await refreshGroup('notion', env, { fetcher: upstream({ [`/data_sources/${TASKS_DS}`]: 401 }).fetcher, now: new Date(NOW.getTime() + 900_000) });
  assert.deepEqual(result.errors, { tasks: 'Source API returned HTTP 401' });
  const after = env.BUCKET.json(SNAPSHOT_KEY).sections;
  assert.deepEqual(after.tasks.value, before.tasks.value, 'last good tasks kept');
  assert.equal(after.tasks.updatedAt, before.tasks.updatedAt);
  assert.equal(after.tasks.error, 'Source API returned HTTP 401');
  assert.equal(after.projects.error, null, 'projects still refreshed');
  assert.deepEqual(after.cloudflare, before.cloudflare, 'other groups untouched');
});

test('every run stays under the Workers Free subrequest limit', async () => {
  const many = { ...config, projects: Array.from({ length: 60 }, (_, i) => ({ ...config.projects[0], NotionPageId: `p${i}`, ProductionHostname: `site${i}.example.test`, GitHubRepo: '' })) };
  const env = envWith({ [CONFIG_KEY]: many });
  const { fetcher, calls } = upstream();
  const result = await run('cloudflare', env, async (url, init) => (url.startsWith('https://site') ? new Response('ok') : fetcher(url, init)));
  assert.ok(result.requests <= 45, `used ${result.requests}`);
  assert.ok(calls.length <= 45);
  assert.match(result.errors.cloudflare, /subrequest limit/);
  assert.equal(new Budget().max, 45);
});

test('nothing runs before the mappings have been read from the Sheet', async () => {
  const env = envWith({});
  const { fetcher, calls } = upstream();
  const result = await run('notion', env, fetcher);
  assert.match(result.skipped, /No valid configuration/);
  assert.equal(calls.length, 0);
  assert.equal(env.BUCKET.objects.has(SNAPSHOT_KEY), false);
});

test('a refresh that races another write re-reads and retries instead of overwriting it', async () => {
  const env = envWith();
  env.BUCKET.set(SNAPSHOT_KEY, JSON.stringify({ refreshedAt: '2026-12-07T14:59:00Z', sections: { mail: { value: { followUpCount: 2 }, updatedAt: '2026-12-07T14:59:00Z', error: null } } }));
  env.BUCKET.failPuts = 1;
  const result = await run('notion', env, upstream().fetcher);
  assert.equal(result.skipped, undefined);
  const stored = env.BUCKET.objects.get(SNAPSHOT_KEY);
  assert.equal(JSON.parse(stored.text).sections.mail.value.followUpCount, 2, 'the other writer\'s section survives');
});

test('the on-demand refresh is owner-only, same-origin, and returns a summary, not data', async () => {
  const env = envWith();
  const call = (headers, body = { group: 'notion' }) => ownerDashboardRequest(new Request(site + OWNER_DASHBOARD_REFRESH_API, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }), env);
  assert.equal((await call({})).status, 401);
  assert.equal((await call(owner)).status, 403, 'cross-site request refused');
  assert.equal((await call({ ...owner, Origin: site }, { group: 'mail' })).status, 400);
  const original = globalThis.fetch;
  globalThis.fetch = upstream().fetcher;
  try {
    const response = await call({ ...owner, Origin: site });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(Object.keys(body).sort(), ['errors', 'group', 'requests']);
  } finally { globalThis.fetch = original; }
});

test('#439 one on-demand refresh per two minutes, the next group by default, and the cron never touches the marker', async () => {
  const env = envWith();
  const at = (iso) => new Date(iso);
  const call = (now, body = { group: 'next' }) => ownerDashboardRequest(new Request(site + OWNER_DASHBOARD_REFRESH_API, { method: 'POST', headers: { 'Content-Type': 'application/json', ...owner, Origin: site }, body: JSON.stringify(body) }), env, now);
  const original = globalThis.fetch;
  globalThis.fetch = upstream().fetcher;
  try {
    // 15:00Z is a cloudflare slot, so `next` is the progress group (the one the cron runs next, refreshed longest ago).
    const first = await call(at('2026-12-07T15:00:00Z'));
    assert.equal(first.status, 200);
    assert.equal((await first.json()).group, 'progress');
    assert.equal(env.BUCKET.objects.get(MANUAL_REFRESH_KEY).meta.at, '2026-12-07T15:00:00.000Z');
    const again = await call(at('2026-12-07T15:01:30Z'), { group: 'notion' });
    assert.equal(again.status, 429, 'a second click within two minutes runs nothing');
    assert.equal(again.headers.get('Retry-After'), '30');
    assert.equal(again.headers.get('Cache-Control'), 'private, no-store');
    assert.deepEqual(await again.json(), { error: 'A refresh ran less than two minutes ago. Try again in 30 seconds.', retryAfter: 30 });
    assert.equal((await call(at('2026-12-07T15:02:00Z'))).status, 200, 'allowed again after two minutes');
  } finally { globalThis.fetch = original; }
  const worker = await readFile(new URL('../build/sites-worker.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(worker, /MANUAL_REFRESH_KEY|manual-refresh/, 'the cron path never reads or writes the cooldown marker');
  const page = await readFile(new URL('../components/owner-dashboard.tsx', import.meta.url), 'utf8');
  assert.match(page, /body: JSON\.stringify\(\{ group: "next" \}\)/, 'Refresh now sends one request for the next group');
  assert.doesNotMatch(page, /for \(const group of REFRESH_GROUPS\)/, 'Refresh now no longer loops over every group');
});

/* ---------- Google access and the configuration Sheet (#212, slice A) ---------- */

const SHEET = 'sheet-test-id';
const google = { GOOGLE_CLIENT_ID: 'cid-test', GOOGLE_CLIENT_SECRET: 'csecret-test', GOOGLE_REFRESH_TOKEN: 'r-test', DASHBOARD_CONFIG_SHEET_ID: SHEET };
const [lanternRow, harborRow] = config.projects;
/** Sheet tabs as the Sheets API returns them: header row first, trailing empty cells omitted. */
const sheetTabs = {
  Projects: [
    ['NotionPageId', 'GitHubRepo', 'GitHubProjectId', 'CloudflareWorker', 'ProductionHostname', 'Enabled', 'Notes', 'CloudflareAccountId'],
    [lanternRow.NotionPageId, lanternRow.GitHubRepo, lanternRow.GitHubProjectId, lanternRow.CloudflareWorker, lanternRow.ProductionHostname, 'yes', 'Audited', 'acct-a'],
    [harborRow.NotionPageId, harborRow.GitHubRepo, '', '', harborRow.ProductionHostname, 'Yes'],
    ['aaaaaaaa-0000-0000-0000-000000000009', 'example-org/retired', '', '', 'old.example.test', 'no'],
    [],
  ],
  NotionTasks: [['DataSourceId', 'Label', 'AssigneeProperty', 'StatusProperty', 'DueProperty', 'TitleProperty', 'DoneStatuses', 'Enabled'], [TASKS_DS, 'Client work', 'Assignee', 'Status', 'Due', 'Name', '', 'yes']],
  Calendars: [['CalendarId', 'Label', 'Enabled', 'Notes'], ['work@example.test', 'Studio', 'yes'], ['off@example.test', 'Old', 'no']],
  // #510: the optional Project column names the project page a folder belongs to.
  DriveFolders: [['FolderId', 'Label', 'Enabled', 'Project'], ['folder-1', 'Dev Wiki', 'yes', 'devwiki']],
  Highlights: [['Date', 'Title', 'Category', 'URL', 'Pinned'], ['2026-12-01', 'Signed second retainer', '', 'https://www.notion.so/h1', 'yes']],
  Settings: [['Key', 'Value'], ['NotionProjectSource', PROJECTS_DS], ['ProjectsLink', 'https://www.notion.so/example-projects'], ['TasksLink', 'https://www.notion.so/example-tasks']],
  // #510 optional list tabs: fictional services, booking pages and notebooks.
  Renewals: [['Service', 'Plan', 'RenewalDate'], ['Sample hosting', 'Pro', '12/20/2026'], ['Sample design tool', 'Team', 'Mar 3, 2027'], ['Sample domain', '', 'TBD']],
  Booking: [['Page', 'Link', 'EventTitle'], ['Discovery call', 'https://calendar.app.google/sample-discovery', 'Client call'], ['Office hours', 'http://plain.example.test', '']],
  Notebooks: [['Name', 'Link'], ['Sample research notebook', 'https://notebooklm.google.com/notebook/sample-1'], ['Sample planning notebook', '']],
};

/** Calendar items as the API returns them; times are around NOW (Mon 7 Dec, 10:00 New York). */
const calendarItems = [
  { id: 'e1', summary: '\u{1F4BC} Shipped Lantern v2', start: { dateTime: '2026-11-20T10:00:00-05:00' } },
  { id: 'e2', summary: 'Weekly planning', start: { dateTime: '2026-12-01T09:00:00-05:00' } },
  { id: 'e3', summary: 'Client call', start: { dateTime: '2026-12-08T09:00:00-05:00' } },
  { id: 'e4', summary: 'Available', start: { dateTime: '2026-12-08T11:00:00-05:00' } },
  { id: 'e5', summary: 'Workshop day', start: { date: '2026-12-10' } },
  { id: 'e6', start: {} },
];
const driveFiles = [
  { name: 'Roadmap', webViewLink: 'https://docs.google.com/document/d/doc1', modifiedTime: '2026-12-06T18:00:00Z' },
  { name: 'Notes', webViewLink: 'https://docs.google.com/document/d/doc2', modifiedTime: '2026-12-05T18:00:00Z' },
];

const gmailLabels = [{ id: 'INBOX', name: 'INBOX', type: 'system' }, { id: 'Label_7', name: 'Dashboard/Follow-up', type: 'user' }, { id: 'Label_8', name: 'Clients/Harbor', type: 'user' }, { id: 'Label_9', name: 'Old receipts', type: 'user' }];

/**
 * Google Workspace picks (#509): fictional Drive files and Gmail answers. Thread t1's last message is
 * in the inbox and not sent (unanswered, no label); t2 ends with the owner's reply and is labelled.
 */
const appsScriptFiles = [{ name: 'Sample dashboard script', webViewLink: 'https://script.google.com/d/sample-1/edit', modifiedTime: '2026-12-05T12:00:00Z' }];
const secretFiles = [{ name: 'sample-secrets.json', webViewLink: 'https://drive.google.com/file/d/sample-2/view', modifiedTime: '2026-12-04T12:00:00Z' }, { name: 'Secretary notes', webViewLink: 'https://docs.google.com/document/d/sample-3' }];
const batchAnswer = (bodies) => [...bodies.flatMap((body, index) => ['--batch_y', 'Content-Type: application/http', `Content-ID: <response-part-${index}>`, '', body ? 'HTTP/1.1 200 OK' : 'HTTP/1.1 404 Not Found', 'Content-Type: application/json; charset=UTF-8', '', JSON.stringify(body ?? { error: { code: 404 } }), '']), '--batch_y--'].join('\r\n');
const labelCounts = { INBOX: { id: 'INBOX', threadsTotal: 2, threadsUnread: 1 }, Label_7: { id: 'Label_7', threadsTotal: 4, threadsUnread: 0 }, Label_8: { id: 'Label_8', threadsTotal: 1, threadsUnread: 1 }, Label_9: { id: 'Label_9', threadsTotal: 0, threadsUnread: 0 } };
/** Mail volume (#511): fictional message dates around NOW (Mon 7 Dec, 10:00 New York); m2 is the owner's reply, so it isn't counted. */
const messageDates = { m1: { internalDate: String(Date.parse('2026-12-07T14:00:00Z')), labelIds: ['INBOX'] }, m2: { internalDate: String(Date.parse('2026-12-07T14:30:00Z')), labelIds: ['SENT'] },
  m3: { internalDate: String(Date.parse('2026-12-06T15:00:00Z')), labelIds: ['Label_8'] }, m4: { internalDate: String(Date.parse('2026-12-03T15:00:00Z')), labelIds: ['INBOX', 'UNREAD'] } };
const threadLabels = { t1: { id: 't1', messages: [{ labelIds: ['INBOX', 'UNREAD'] }] }, t2: { id: 't2', messages: [{ labelIds: ['INBOX', 'Label_8'] }, { labelIds: ['SENT'] }] } };

/** Answers for the #509 Drive and Gmail reads, or null for any other request. */
function workspacePicks(url, init = {}) {
  if (url.startsWith('https://www.googleapis.com/drive/v3/files') && !url.includes('modifiedByMeTime')) {
    const q = new URL(url).searchParams.get('q') ?? '';
    if (q.includes('application/vnd.google-apps.script')) return Response.json({ files: appsScriptFiles });
    if (q.includes("'me' in owners")) return Response.json({ files: secretFiles });
    if (q.includes("'root' in parents")) return Response.json({ files: [{ id: 'r1' }, { id: 'r2' }, { id: 'r3' }] });
  }
  if (url.startsWith('https://gmail.googleapis.com/gmail/v1/users/me/threads?')) return Response.json({ threads: [{ id: 't1' }, { id: 't2' }] });
  if (url.startsWith('https://gmail.googleapis.com/gmail/v1/users/me/messages?labelIds=INBOX&maxResults=')) return Response.json({ messages: Object.keys(messageDates).map((id) => ({ id })) });
  if (url === 'https://www.googleapis.com/batch/gmail/v1' && /\/labels\/|\/threads\/|format=minimal/.test(init.body ?? '')) {
    const ids = [...init.body.matchAll(/GET \/gmail\/v1\/users\/me\/(?:labels|threads|messages)\/([^?\s]+)/g)].map((match) => decodeURIComponent(match[1]));
    return new Response(batchAnswer(ids.map((id) => labelCounts[id] ?? threadLabels[id] ?? messageDates[id])), { status: 200, headers: { 'Content-Type': 'multipart/mixed; boundary=batch_y' } });
  }
  return null;
}

/** Fake Google token endpoint, Sheets, Calendar, Drive and Gmail APIs in front of the other fake sources. `status` maps a URL part to an HTTP status. */
function googleUpstream({ grant = 'ok', tabs = sheetTabs, status = {}, labels = gmailLabels } = {}) {
  const base = upstream();
  const fetcher = async (url, init = {}) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      base.calls.push({ url, init });
      return grant === 'revoked' ? Response.json({ error: 'invalid_grant' }, { status: 400 }) : Response.json({ access_token: 'a-test', expires_in: 3599 });
    }
    if (url.startsWith(`https://sheets.googleapis.com/v4/spreadsheets/${SHEET}`)) {
      base.calls.push({ url, init });
      assert.equal(init.headers.Authorization, 'Bearer a-test');
      if (url.includes('values:batchGet')) {
        const ranges = new URL(url).searchParams.getAll('ranges').map((range) => range.replace(/^'|'$/g, ''));
        return Response.json({ valueRanges: ranges.map((range) => ({ values: tabs[range] })) });
      }
      return Response.json({ sheets: Object.keys(tabs).map((title) => ({ properties: { title } })) });
    }
    if (url.startsWith('https://www.googleapis.com/') || url.startsWith('https://gmail.googleapis.com/gmail/v1/users/me/threads') || url.startsWith('https://gmail.googleapis.com/gmail/v1/users/me/messages?labelIds=INBOX&maxResults=')) {
      base.calls.push({ url, init });
      for (const [part, code] of Object.entries(status)) if (url.includes(part) || (init.body ?? '').includes?.(part)) return new Response('{}', { status: code });
      const pick = workspacePicks(url, init);
      if (pick) return pick;
      if (url.includes('/calendar/v3/calendars/work%40example.test/events')) return Response.json({ items: calendarItems });
      if (url.includes('/drive/v3/files') && !url.includes('modifiedByMeTime')) return Response.json({ files: driveFiles });
    }
    if (url.startsWith('https://gmail.googleapis.com/gmail/v1/users/me/labels')) {
      base.calls.push({ url, init });
      for (const [part, code] of Object.entries(status)) if (url.includes(part)) return new Response('{}', { status: code });
      if (url.endsWith('/labels')) return Response.json({ labels });
      if (url.endsWith('/labels/Label_7')) return Response.json({ id: 'Label_7', name: 'Dashboard/Follow-up', threadsTotal: 4, messagesTotal: 9 });
    }
    return base.fetcher(url, init);
  };
  return { fetcher, calls: base.calls };
}
const googleCalls = (calls) => calls.filter((call) => /googleapis\.com/.test(call.url));

test('Google: with no saved mappings, the Worker reads the configuration Sheet itself and refreshes', async () => {
  const env = envWith({}, google);
  const { fetcher, calls } = googleUpstream();
  const result = await run('notion', env, fetcher);
  assert.equal(result.skipped, undefined);
  assert.deepEqual(result.errors, {});
  // #509: the Notion tick then reads the Google Workspace picks with the same token; only the Sheet read is counted here.
  assert.equal(googleCalls(calls).filter((call) => /oauth2|sheets/.test(call.url)).length, 3, 'token, tab list, one batch read');
  const token = new URLSearchParams(calls.find((call) => call.url.includes('oauth2')).init.body);
  assert.deepEqual([token.get('grant_type'), token.get('refresh_token')], ['refresh_token', 'r-test']);
  const saved = env.BUCKET.json(CONFIG_KEY);
  assert.deepEqual(saved.projects.map((row) => row.GitHubRepo), ['example-org/lantern', 'other-org/harbor'], 'disabled and blank rows dropped');
  assert.equal(saved.projects[1].CloudflareAccountId, '', 'omitted trailing cells read as blank');
  assert.deepEqual(saved.calendars, [{ CalendarId: 'work@example.test', Label: 'Studio' }]);
  assert.deepEqual(saved.folders, [{ FolderId: 'folder-1', Label: 'Dev Wiki', Project: 'devwiki' }]);
  assert.equal(saved.notionProjectSource, PROJECTS_DS, 'Settings tab supplies the values Apps Script keeps in code');
  assert.equal(env.BUCKET.json(SNAPSHOT_KEY).sections.projects.value.activeCount, 2);
  const stored = [...env.BUCKET.objects.values()].map((object) => object.text).join('');
  for (const secret of ['r-test', 'a-test', 'csecret-test']) assert.equal(stored.includes(secret), false, `${secret} is never saved`);
});

test('Google: only the Cloudflare tick re-reads the Sheet; other ticks use the saved mappings', async () => {
  const env = envWith(undefined, google);
  const github = googleUpstream();
  await run('github', env, github.fetcher);
  assert.equal(googleCalls(github.calls).length, 0);
  const cloud = googleUpstream();
  const result = await run('cloudflare', env, cloud.fetcher);
  assert.deepEqual(result.errors, {});
  assert.equal(googleCalls(cloud.calls).filter((call) => /oauth2|sheets/.test(call.url)).length, 3);
  assert.ok(result.requests <= 45);
  assert.deepEqual(env.BUCKET.json(CONFIG_KEY).calendars, [{ CalendarId: 'work@example.test', Label: 'Studio' }]);
});

test('Google: a revoked grant keeps the saved mappings and shows a stale note, not a failed page', async () => {
  const env = envWith(undefined, google);
  const result = await run('cloudflare', env, googleUpstream({ grant: 'revoked' }).fetcher);
  assert.equal(result.errors.config, 'Google access has expired or was revoked. Run the consent helper again.');
  assert.equal(result.errors.cloudflare, undefined, 'the rest of the run still refreshes');
  assert.deepEqual(env.BUCKET.json(CONFIG_KEY), config, 'saved mappings untouched');
  const { sections } = env.BUCKET.json(SNAPSHOT_KEY);
  assert.equal(sections.cloudflare.error, null);
  assert.ok(sections.activity.value.partialSources.includes('Configuration Sheet'));
  await run('cloudflare', env, googleUpstream().fetcher);
  assert.equal(env.BUCKET.json(SNAPSHOT_KEY).sections.activity.value.partialSources.includes('Configuration Sheet'), false, 'the note clears after a good read');
});

test('Google: a missing tab fails the read with the Apps Script wording, and nothing runs without mappings', async () => {
  const withoutCalendars = Object.fromEntries(Object.entries(sheetTabs).filter(([name]) => name !== 'Calendars'));
  const env = envWith({}, google);
  const result = await run('notion', env, googleUpstream({ tabs: withoutCalendars }).fetcher);
  assert.equal(result.errors.config, 'Missing configuration tab: Calendars');
  assert.match(result.skipped, /No valid configuration/);
  assert.equal(env.BUCKET.objects.has(SNAPSHOT_KEY), false);
});

test('Google: without a Settings tab, values Apps Script keeps in code come from the saved mappings', () => {
  const tabs = Object.fromEntries(Object.entries(sheetTabs).filter(([name]) => name !== 'Settings').map(([name, values]) => [name, tabRows(values)]));
  const check = configFromTabs(tabs, { ...config, calendars: [], folders: [] });
  assert.equal(check.ok, true);
  assert.equal(check.config.notionProjectSource, PROJECTS_DS);
  assert.equal(check.config.sourceLinks.tasks, config.sourceLinks.tasks);
  assert.deepEqual(GOOGLE_SCOPES, CONSENT_SCOPES, 'the Worker and the consent helper ask for the same read-only scopes');
});

test('#304: a blank TimeLogSheetId switches the Time Log off; a missing row keeps the saved ID', () => {
  const TIMELOG = 'timelog-sheet-0000000000';
  const prior = { ...config, calendars: [], folders: [], status: { goalsSource: '', goalsBoard: '', timeLogSheetId: TIMELOG } };
  const withSettings = (rows) => ({ ...Object.fromEntries(Object.entries(sheetTabs).map(([name, values]) => [name, tabRows(values)])), Settings: tabRows([...sheetTabs.Settings, ...rows]) });
  // Sheets omits the trailing empty Value cell, and a blank cell reads as ''.
  for (const rows of [[['TimeLogSheetId']], [['TimeLogSheetId', '']]]) {
    const blank = configFromTabs(withSettings(rows), prior);
    assert.equal(blank.ok, true, 'the saved config validates with an empty ID');
    assert.equal(blank.config.status.timeLogSheetId, '', 'a blank value clears the saved ID');
  }
  const absent = configFromTabs(withSettings([]), prior);
  assert.equal(absent.config.status.timeLogSheetId, TIMELOG, 'no row keeps the last saved ID');
  const replaced = configFromTabs(withSettings([['TimeLogSheetId', 'timelog-sheet-1111111111']]), prior);
  assert.equal(replaced.config.status.timeLogSheetId, 'timelog-sheet-1111111111');
  // Other keys keep their behaviour: a blank value still falls back to the saved one.
  const tasks = configFromTabs({ ...withSettings([]), Settings: tabRows([['Key', 'Value'], ['TasksLink', '']]) }, prior);
  assert.equal(tasks.config.sourceLinks.tasks, config.sourceLinks.tasks);
});

test('#304: after the Time Log is switched off, the Cloudflare tick no longer reads it and the progress tick estimates from commits', async () => {
  const TIMELOG = 'timelog-sheet-0000000000';
  // A Time Log reading saved while the ID was set: two weeks old, so it would show "Over a week behind".
  const oldLog = { value: { lastBlocks: '2026-11-20', lastManual: '', lastLogged: '2026-11-20', weeklyNote: '', sheetUrl: '', lastCommitDay: '2026-11-20' }, updatedAt: '2026-11-21T00:00:00.000Z', error: null };
  const env = envWith({
    [CONFIG_KEY]: { ...config, status: { goalsSource: '', goalsBoard: '', timeLogSheetId: TIMELOG } },
    [SNAPSHOT_KEY]: { refreshedAt: '2026-11-21T00:00:00.000Z', sections: { timeLog: oldLog } },
  }, google);
  const tabs = { ...sheetTabs, Settings: [...sheetTabs.Settings, ['TimeLogSheetId']] };
  // The Cloudflare tick reads the Settings tab first, then the Time Log only when an ID is set.
  const cloud = googleUpstream({ tabs });
  const result = await run('cloudflare', env, cloud.fetcher);
  assert.equal(env.BUCKET.json(CONFIG_KEY).status.timeLogSheetId, '', 'the blank value is saved');
  assert.equal(cloud.calls.filter((call) => call.url.includes(TIMELOG)).length, 0, 'the old Time Log is not read');
  assert.deepEqual(env.BUCKET.json(SNAPSHOT_KEY).sections.timeLog, { value: null, updatedAt: NOW.toISOString(), error: null }, 'the old reading is cleared, so the line reads "Not set up"');
  assert.equal(result.errors.timeLog, undefined, 'switching off is not reported as a refresh problem');
  const repoCalls = [];
  await run('progress', env, async (url) => { repoCalls.push(url); return Response.json([]); });
  assert.ok(repoCalls.some((url) => /\/commits\?since=/.test(url)), 'dev time comes from commit estimates');
});

/* ---------- Calendar and Drive (#212, slice B) ---------- */

test('Google: the Cloudflare tick fills calendar and work folders the way Apps Script does', async () => {
  const env = envWith(undefined, google);
  const { fetcher, calls } = googleUpstream();
  const result = await run('cloudflare', env, fetcher);
  assert.deepEqual(result.errors, {});
  assert.ok(result.requests <= 45, `used ${result.requests}`);
  const { sections } = env.BUCKET.json(SNAPSHOT_KEY);
  const calendar = sections.calendar.value;
  assert.deepEqual(calendar.events.map((event) => [event.title, event.at, event.category]), [
    ['Client call', '2026-12-08T14:00:00.000Z', 'Studio'],
    ['Workshop day', '2026-12-10T05:00:00.000Z', 'Studio'],
  ], 'upcoming only, booking slots and undated items dropped, all-day at local midnight');
  assert.deepEqual(calendar.recentMilestones.map((event) => event.title), ['\u{1F4BC} Shipped Lantern v2'], 'only owner-marked past events');
  assert.ok(sections.activity.value.items.some((item) => item.title === '\u{1F4BC} Shipped Lantern v2'), 'milestones reach Recent progress');
  const query = new URL(calls.find((call) => call.url.includes('/calendar/v3/')).url).searchParams;
  assert.deepEqual([query.get('singleEvents'), query.get('timeMin'), query.get('timeMax')], ['true', '2026-09-07T15:00:00.000Z', '2027-01-06T15:00:00.000Z'], 'timeMax reaches 30 days ahead for client dates (#361); the Calendar panel still stops at the end of next week');
  assert.deepEqual(calendar.clientEvents, [], 'no ClientNames setting, so no client dates are collected');
  assert.deepEqual(sections.documents.value.folders, [{ label: 'Dev Wiki', project: 'devwiki', url: 'https://drive.google.com/drive/folders/folder-1', files: [
    { name: 'Roadmap', url: 'https://docs.google.com/document/d/doc1', modifiedAt: '2026-12-06T18:00:00Z' },
    { name: 'Notes', url: 'https://docs.google.com/document/d/doc2', modifiedAt: '2026-12-05T18:00:00Z' },
  ] }]);
  const drive = new URL(calls.find((call) => call.url.includes('/drive/v3/files')).url).searchParams;
  assert.equal(drive.get('q'), "'folder-1' in parents and trashed = false");
  assert.equal(drive.get('pageSize'), '3');
});

test('Google: an unreadable calendar fails only the calendar section, by name', async () => {
  const env = envWith(undefined, google);
  await run('cloudflare', env, googleUpstream().fetcher);
  const before = env.BUCKET.json(SNAPSHOT_KEY).sections;
  const result = await refreshGroup('cloudflare', env, { fetcher: googleUpstream({ status: { '/calendar/v3/': 404 } }).fetcher, now: new Date(NOW.getTime() + 900_000) });
  assert.equal(result.errors.calendar, 'Selected calendar is inaccessible: Studio');
  assert.equal(result.errors.documents, undefined);
  const after = env.BUCKET.json(SNAPSHOT_KEY).sections;
  assert.deepEqual(after.calendar.value, before.calendar.value, 'last good calendar kept');
  assert.ok(after.activity.value.partialSources.includes('calendar'));
});

test('Google: a revoked grant marks calendar and folders stale with the consent note, keeping their values', async () => {
  const env = envWith(undefined, google);
  await run('cloudflare', env, googleUpstream().fetcher);
  const before = env.BUCKET.json(SNAPSHOT_KEY).sections;
  const result = await refreshGroup('cloudflare', env, { fetcher: googleUpstream({ grant: 'revoked' }).fetcher, now: new Date(NOW.getTime() + 900_000) });
  const expired = 'Google access has expired or was revoked. Run the consent helper again.';
  assert.deepEqual([result.errors.config, result.errors.calendar, result.errors.documents], [expired, expired, expired]);
  const after = env.BUCKET.json(SNAPSHOT_KEY).sections;
  assert.deepEqual([after.calendar.value, after.documents.value], [before.calendar.value, before.documents.value]);
  assert.equal(after.cloudflare.error, null, 'Cloudflare still refreshed');
});

test('Google: a calendar API 401 mid-run reads as an expired grant', async () => {
  const env = envWith(undefined, google);
  const result = await run('cloudflare', env, googleUpstream({ status: { '/drive/v3/': 401 } }).fetcher);
  assert.equal(result.errors.documents, 'Google access has expired or was revoked. Run the consent helper again.');
  assert.equal(result.errors.calendar, undefined);
});

test('Google: all-day events start at midnight New York time in winter and summer', () => {
  assert.equal(allDayStart('2026-12-10'), '2026-12-10T05:00:00.000Z');
  assert.equal(allDayStart('2026-07-04'), '2026-07-04T04:00:00.000Z');
  assert.equal(allDayStart('2026-03-08'), '2026-03-08T05:00:00.000Z', 'DST starts at 2 a.m., after midnight EST');
  assert.equal(allDayStart('2026-11-01'), '2026-11-01T04:00:00.000Z', 'DST ends at 2 a.m., after midnight EDT');
});

test('Google: calendar pages are followed, each through the budget', async () => {
  const env = envWith(undefined, google);
  const { fetcher: inner, calls } = googleUpstream();
  const fetcher = (url, init) => {
    if (url.includes('/calendar/v3/') && !url.includes('pageToken=')) {
      calls.push({ url, init });
      return Promise.resolve(Response.json({ items: [{ id: 'p1', summary: 'Early sync', start: { dateTime: '2026-12-08T08:00:00-05:00' } }], nextPageToken: 'page-2' }));
    }
    return inner(url, init);
  };
  const result = await run('cloudflare', env, fetcher);
  assert.deepEqual(result.errors, {});
  assert.equal(calls.filter((call) => call.url.includes('/calendar/v3/')).length, 2);
  assert.deepEqual(env.BUCKET.json(SNAPSHOT_KEY).sections.calendar.value.events.map((event) => event.title), ['Early sync', 'Client call', 'Workshop day']);
});

test('Google: a calendar 403 keeps its HTTP status instead of reading as inaccessible', async () => {
  const env = envWith(undefined, google);
  const result = await run('cloudflare', env, googleUpstream({ status: { '/calendar/v3/': 403 } }).fetcher);
  assert.equal(result.errors.calendar, 'Google API returned HTTP 403');
});

test('Google: no enabled work folder fails the documents section, keeping its value', async () => {
  const env = envWith(undefined, google);
  await run('cloudflare', env, googleUpstream().fetcher);
  const tabs = { ...sheetTabs, DriveFolders: [sheetTabs.DriveFolders[0]] };
  const result = await refreshGroup('cloudflare', env, { fetcher: googleUpstream({ tabs }).fetcher, now: new Date(NOW.getTime() + 900_000) });
  assert.equal(result.errors.documents, 'Select at least one work folder.');
  assert.equal(env.BUCKET.json(SNAPSHOT_KEY).sections.documents.value.folders.length, 1, 'last good folders kept');
});

test('Google: when the Sheet read fails and no calendars or folders are saved, those sections show the Sheet error', async () => {
  const env = envWith(undefined, google);
  const tabs = Object.fromEntries(Object.entries(sheetTabs).filter(([name]) => name !== 'Highlights'));
  const result = await run('cloudflare', env, googleUpstream({ tabs }).fetcher);
  assert.equal(result.errors.config, 'Missing configuration tab: Highlights');
  assert.deepEqual([result.errors.calendar, result.errors.documents], ['Missing configuration tab: Highlights', 'Missing configuration tab: Highlights']);
});

/* ---------- Mail follow-ups (#212, slice C) ---------- */

test('Google: the Cloudflare tick counts follow-up threads from label totals only', async () => {
  const env = envWith(undefined, google);
  const { fetcher, calls } = googleUpstream();
  const result = await run('cloudflare', env, fetcher);
  assert.deepEqual(result.errors, {});
  assert.deepEqual(env.BUCKET.json(SNAPSHOT_KEY).sections.mail.value, { followUpCount: 4, sourceUrl: 'https://mail.google.com/mail/u/0/#label/Dashboard%2FFollow-up' });
  // The recap reader (#300) lists sent message IDs separately; the follow-up count itself uses label totals only.
  const gmail = calls.filter((call) => call.url.includes('gmail.googleapis.com/gmail/v1/users/me/labels')).map((call) => new URL(call.url).pathname);
  assert.deepEqual(gmail, ['/gmail/v1/users/me/labels', '/gmail/v1/users/me/labels/Label_7'], 'labels only, never messages');
});

test('Google: a follow-up label decorated with an emoji still counts (#212)', async () => {
  const env = envWith(undefined, google);
  const result = await run('cloudflare', env, googleUpstream({ labels: [{ id: 'INBOX', name: 'INBOX' }, { id: 'Label_7', name: '\u{1F3F7}\uFE0F Dashboard/Follow-up' }] }).fetcher);
  assert.equal(result.errors.mail, undefined);
  const mail = env.BUCKET.json(SNAPSHOT_KEY).sections.mail.value;
  assert.equal(mail.followUpCount, 4);
  assert.equal(mail.sourceUrl, `https://mail.google.com/mail/u/0/#label/${encodeURIComponent('\u{1F3F7}\uFE0F Dashboard/Follow-up')}`);
});

test('Google: label matching ignores case and leading symbols, prefers exact names, and keeps the nesting', () => {
  assert.equal(labelKey('\u{1F3F7}\uFE0F Dashboard/Follow-up'), 'dashboard/follow-up');
  assert.equal(labelKey('\u{1F4AC} Messenger'), 'messenger');
  const labels = [{ id: 'a', name: '\u{1F3F7}\uFE0F Dashboard/Follow-up' }, { id: 'b', name: 'Dashboard/Follow-up' }];
  assert.equal(findGmailLabel(labels, 'Dashboard/Follow-up')?.id, 'b', 'exact name wins');
  assert.equal(findGmailLabel([labels[0]], 'dashboard/follow-up')?.id, 'a');
  assert.equal(findGmailLabel([{ id: 'c', name: 'Follow-up' }], 'Dashboard/Follow-up'), undefined, 'a different path is not a match');
  assert.equal(findGmailLabel(undefined, 'Messenger'), undefined);
});

test('Google: a follow-up label with an emoji prefix is found and linked by its real name (#269)', async () => {
  const env = envWith(undefined, google);
  const labels = [{ id: 'INBOX', name: 'INBOX' }, { id: 'Label_7', name: '\u{1F3F7}\uFE0F Dashboard/Follow-up' }];
  const result = await run('cloudflare', env, googleUpstream({ labels }).fetcher);
  assert.equal(result.errors.mail, undefined);
  assert.deepEqual(env.BUCKET.json(SNAPSHOT_KEY).sections.mail.value, { followUpCount: 4, sourceUrl: `https://mail.google.com/mail/u/0/#label/${encodeURIComponent('\u{1F3F7}\uFE0F Dashboard/Follow-up')}` });
  assert.equal(plainLabel('\u{1F3F7}\uFE0F Dashboard/Follow-up'), 'Dashboard/Follow-up');
  assert.equal(plainLabel('Dashboard/Follow-up'), 'Dashboard/Follow-up');
  assert.notEqual(plainLabel('Old Dashboard/Follow-up'), 'Dashboard/Follow-up', 'only decoration is dropped, not words');
});

test('Google: a missing follow-up label fails only mail, keeping the last count', async () => {
  const env = envWith(undefined, google);
  await run('cloudflare', env, googleUpstream().fetcher);
  const result = await refreshGroup('cloudflare', env, { fetcher: googleUpstream({ labels: [{ id: 'INBOX', name: 'INBOX' }] }).fetcher, now: new Date(NOW.getTime() + 900_000) });
  assert.equal(result.errors.mail, 'Create Gmail label Dashboard/Follow-up.');
  assert.equal(result.errors.calendar, undefined);
  const mail = env.BUCKET.json(SNAPSHOT_KEY).sections.mail;
  assert.equal(mail.value.followUpCount, 4, 'last good count kept');
  assert.equal(mail.error, 'Create Gmail label Dashboard/Follow-up.');
});

test('Google: without the Google secrets, calendar, mail and folders keep their values with a not-set-up note, and an old Sheet error is cleared', async () => {
  const env = envWith(undefined, google);
  await run('cloudflare', env, googleUpstream().fetcher);
  const tabs = Object.fromEntries(Object.entries(sheetTabs).filter(([name]) => name !== 'Highlights'));
  await refreshGroup('cloudflare', env, { fetcher: googleUpstream({ tabs }).fetcher, now: new Date(NOW.getTime() + 900_000) });
  assert.ok(env.BUCKET.json(SNAPSHOT_KEY).sections.activity.value.partialSources.includes('Configuration Sheet'));
  const rest = { ...env, GOOGLE_REFRESH_TOKEN: undefined };
  const result = await refreshGroup('cloudflare', rest, { fetcher: upstream().fetcher, now: new Date(NOW.getTime() + 1_800_000) });
  const note = 'Google access is not set up.';
  assert.deepEqual([result.errors.calendar, result.errors.mail, result.errors.documents, result.errors.config], [note, note, note, undefined]);
  const { sections } = env.BUCKET.json(SNAPSHOT_KEY);
  assert.deepEqual([sections.mail.value.followUpCount, sections.mail.error], [4, note], 'last count kept, flagged');
  assert.equal(sections.calendar.value.events.length, 2);
  assert.equal(sections.activity.value.partialSources.includes('Configuration Sheet'), false, 'old Sheet error cleared');
});

test('Google: an unreadable follow-up total fails mail instead of showing it as clear', async () => {
  const env = envWith(undefined, google);
  const { fetcher: inner } = googleUpstream();
  const fetcher = (url, init) => (url.endsWith('/labels/Label_7') ? Promise.resolve(Response.json({ id: 'Label_7', threadsTotal: 'many' })) : inner(url, init));
  const result = await run('cloudflare', env, fetcher);
  assert.equal(result.errors.mail, 'Gmail returned an unreadable follow-up count.');
});

test('without the Google secrets or saved mappings, the skip reason says Google is not set up', async () => {
  const result = await run('notion', envWith({}), upstream().fetcher);
  assert.equal(result.skipped, 'No valid configuration has been read from the Sheet yet. Google access is not set up.');
});

test('Google: mail is read before calendars, so calendar paging cannot starve it', async () => {
  const env = envWith(undefined, google);
  const { fetcher, calls } = googleUpstream();
  await run('cloudflare', env, fetcher);
  const order = calls.map((call) => call.url).filter((url) => /gmail\.googleapis\.com\/gmail\/v1\/users\/me\/labels|calendar\/v3/.test(url)).map((url) => (url.includes('gmail') ? 'mail' : 'calendar'));
  assert.deepEqual(order, ['mail', 'mail', 'calendar']);
});

test('Google: a revoked grant marks mail stale too, and a failed Sheet read does not stop mail', async () => {
  const env = envWith(undefined, google);
  const revoked = await run('cloudflare', env, googleUpstream({ grant: 'revoked' }).fetcher);
  assert.equal(revoked.errors.mail, 'Google access has expired or was revoked. Run the consent helper again.');
  const tabs = Object.fromEntries(Object.entries(sheetTabs).filter(([name]) => name !== 'Highlights'));
  const sheetDown = await run('cloudflare', envWith(undefined, google), googleUpstream({ tabs }).fetcher);
  assert.equal(sheetDown.errors.config, 'Missing configuration tab: Highlights');
  assert.equal(sheetDown.errors.mail, undefined);
});


/* ---------- Status panels (#300) ---------- */

test('#300 goals: Notion reads goals, the progress tick reads the milestone, the next Notion tick writes Progress and Next step back', async () => {
  const env = envWith();
  const first = upstream();
  await run('notion', env, first.fetcher);
  let goals = env.BUCKET.json(SNAPSHOT_KEY).sections.goals.value;
  assert.deepEqual(goals.goals.map((g) => [g.name, g.progress, g.progressSource]), [
    ['Launch the Studio', null, 'Milestone not read yet'],
    ['Register the trademark', 0.5, '1 of 2 checklist items done'],
  ], 'every In progress goal, no cap; an unread milestone is not shown as 0');
  assert.deepEqual([goals.nextCount, goals.blockedCount, goals.stalledCount], [1, 1, 1]);
  assert.equal(goals.goals[1].stalled, true, 'idle for 36 days');
  const patch = first.calls.filter((call) => call.init.method === 'PATCH');
  assert.deepEqual(patch.map((call) => [call.url, JSON.parse(call.init.body).properties]), [['https://api.notion.com/v1/pages/g2', { Progress: { number: 0.5 } }]]);

  await run('progress', env, upstream().fetcher);
  goals = env.BUCKET.json(SNAPSHOT_KEY).sections.goals.value;
  assert.deepEqual([goals.goals[0].progress, goals.goals[0].nextStep, goals.goals[0].nextUrl], [0.5, '#8 Write the pricing page', 'https://github.com/example-org/lantern/issues/8'], 'pull requests are not counted');

  const second = upstream();
  await run('notion', env, second.fetcher);
  const writes = second.calls.filter((call) => call.init.method === 'PATCH').map((call) => [call.url, JSON.parse(call.init.body).properties]);
  assert.deepEqual(writes[0], ['https://api.notion.com/v1/pages/g1', { Progress: { number: 0.5 }, 'Next step': { rich_text: [{ type: 'text', text: { content: '#8 Write the pricing page' } }] } }]);
});

test('#300 goals: a failed milestone read keeps the goals but flags the section, so the panel warns', async () => {
  const env = envWith();
  await run('notion', env, upstream().fetcher);
  const result = await run('progress', env, upstream({ '/issues?milestone=': 500 }).fetcher);
  const goals = env.BUCKET.json(SNAPSHOT_KEY).sections.goals;
  assert.ok(result.errors.goals, 'the run reports the milestone error');
  assert.equal(goals.error, result.errors.goals, 'the saved section keeps the error');
  assert.deepEqual(goals.value.goals.map((g) => g.name), ['Launch the Studio', 'Register the trademark'], 'goals still show');
});

test('#300 goals: a read-only Notion token keeps the goals and says the write-back failed', async () => {
  const env = envWith();
  const { fetcher } = upstream({ '/v1/pages/': 403 });
  const result = await run('notion', env, fetcher);
  assert.equal(result.errors.goals, undefined);
  assert.match(env.BUCKET.json(SNAPSHOT_KEY).sections.goals.value.writeNote, /write Progress and Next step to 1 goal/);
});

test('#300 Notion pages: only pages the owner last edited are listed', async () => {
  const env = envWith();
  await run('notion', env, upstream().fetcher);
  assert.deepEqual(env.BUCKET.json(SNAPSHOT_KEY).sections.notionPages.value.pages.map((p) => p.title), ['Kickoff notes']);
});

test('#300 dev time: without a Time Log Sheet the progress tick estimates hours from commits', async () => {
  const env = envWith();
  await run('progress', env, upstream().fetcher);
  const devtime = env.BUCKET.json(SNAPSHOT_KEY).sections.devtime.value;
  assert.match(devtime.source, /GitHub commits/);
  assert.deepEqual(devtime.rows.find((row) => row.name === 'lantern'), { name: 'lantern', week: 0.5, month: 0.5 }, 'two commits an hour apart: two sessions, each only its 15 min lead-in');
});

test('#300 hosted, Drive and recaps ride on the Cloudflare tick', async () => {
  const env = envWith(undefined, google);
  const { fetcher, calls } = googleUpstream();
  const result = await run('cloudflare', env, fetcher);
  assert.deepEqual(result.errors, {});
  const { sections } = env.BUCKET.json(SNAPSHOT_KEY);
  const driveQuery = calls.map((call) => new URL(call.url)).find((url) => url.pathname === '/drive/v3/files' && url.searchParams.get('orderBy') === 'modifiedByMeTime desc').searchParams.get('q');
  assert.match(driveQuery, /^\('folder-1' in parents\) and trashed = false/, 'Recent Drive files come only from the watched folders');
  assert.deepEqual(sections.hosted.value.projects.map((p) => [p.name, p.platform, p.kind, p.url, p.errors, p.up]), [
    ['lantern-api', 'Worker', 'API', '', null, null],
    ['app.example-legacy.test', 'Other host', 'UI', 'https://app.example-legacy.test', null, sections.hosted.value.projects.find((p) => p.name === 'app.example-legacy.test').up],
    ['harbor-docs', 'Pages', 'UI', 'https://docs.example-harbor.test', null, null],
    ['lantern-site', 'Worker', 'UI', 'https://www.example-lantern.test', 4, true],
  ], 'a mapped hostname without a Worker is listed under its own host');
  assert.deepEqual(sections.drive.value.files.map((f) => f.name), ['Proposal draft'], 'files never edited by the owner are left out');
  assert.deepEqual(sections.recaps.value.recaps.map((r) => [r.project, r.summary]), [['Harbor', 'newsletter shipped']]);
});

test('#300 without Google access, Drive and recaps say so instead of looking current', async () => {
  const env = envWith();
  await run('cloudflare', env, upstream().fetcher);
  const { sections } = env.BUCKET.json(SNAPSHOT_KEY);
  assert.equal(sections.drive.error, 'Google access is not set up.');
  assert.equal(sections.recaps.error, 'Google access is not set up.');
});

test('#300 tasks: the Goals board is never read as a task list, even if a NotionTasks row names it', async () => {
  const goalsRow = { ...config.taskSources[0], DataSourceId: GOALS_DS.replace(/-/g, ''), Label: 'TODO - GemsForge' };
  const env = envWith({ [CONFIG_KEY]: { ...config, taskSources: [...config.taskSources, goalsRow] } });
  await run('notion', env, upstream().fetcher);
  assert.deepEqual(env.BUCKET.json(SNAPSHOT_KEY).sections.tasks.value.sources, ['Client work']);
});

test('#300 tasks: open milestone issues are saved per goal as stories', async () => {
  const env = envWith();
  await run('notion', env, upstream().fetcher);
  await run('progress', env, upstream().fetcher);
  const goal = env.BUCKET.json(SNAPSHOT_KEY).sections.goals.value.goals[0];
  assert.ok(goal.stories.length > 0);
  assert.match(goal.stories[0].ref, /^example-org\/lantern#\d+$/);
});

test('#300 hosted: the host comes from the Worker mapping, else the HostProvider name or CNAME target', async () => {
  const { hostOf } = await import('../lib/owner-dashboard-status.ts');
  assert.deepEqual([
    { CloudflareWorker: 'site', HostProvider: '' },
    { CloudflareWorker: '', HostProvider: 'Azure Static Web Apps' },
    { CloudflareWorker: '', HostProvider: 'calm-sea-123.azurestaticapps.net' },
    { CloudflareWorker: '', HostProvider: 'ghs.googlehosted.com' },
    { CloudflareWorker: '', HostProvider: 'Google Sites' },
    { CloudflareWorker: '', HostProvider: '' },
  ].map(hostOf), ['cloudflare', 'azure', 'azure', 'google-sites', 'google-sites', 'other']);
});

/* ---------- Device ↔ cloud sync (#300) ---------- */

test('#300 device sync: the ingest route takes only the device token, validates the report, and the dashboard returns it', async () => {
  const { DEVICE_SYNC_API, DEVICES_KEY, devicesStale } = await import('../lib/owner-dashboard-devices.ts');
  const TOKEN = 'synthetic-device-token-0123456789abcdef';
  const env = envWith(undefined, { DEVICE_SYNC_TOKEN: TOKEN });
  const report = { device: 'Test Mac', generatedAt: '2026-12-07T14:50:00Z', extra: 'dropped',
    repos: [{ name: 'lantern', branch: 'main', uncommitted: 2, unpushed: 1, behind: 0, error: '' }],
    providers: [{ name: 'OneDrive', pending: 3, failed: 1, note: '' }, { name: 'iCloud Drive', pending: null, failed: null, note: 'Folder not found on this Mac' }],
    workbooks: [{ name: 'Budget', status: 'differs', note: '' }] };
  const post = (headers, body = report) => ownerDashboardRequest(new Request(site + DEVICE_SYNC_API, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) }), env, NOW);

  assert.equal((await post({})).status, 401, 'no token');
  assert.equal((await post({ Authorization: 'Bearer wrong-token' })).status, 401, 'wrong token');
  assert.equal((await post({ ...owner })).status, 401, 'a browser sign-in is not enough');
  assert.equal((await post({ Authorization: `Bearer ${TOKEN}` }, '{bad')).status, 400);
  assert.equal((await post({ Authorization: `Bearer ${TOKEN}` }, { ...report, generatedAt: 'never' })).status, 400);
  assert.equal((await post({ Authorization: `Bearer ${TOKEN}` }, 'x'.repeat(70_000))).status, 413);
  assert.equal((await post({ Authorization: `Bearer ${TOKEN}`, 'Content-Length': '999999' }, '{}')).status, 413, 'a declared oversize body is refused before it is read');
  assert.equal((await post({ Authorization: `Bearer ${TOKEN}` }, `"${'é'.repeat(40_000)}"`)).status, 413, 'the limit counts UTF-8 bytes, not characters');
  assert.equal(env.BUCKET.json(DEVICES_KEY), undefined, 'nothing stored by a refused report');

  const ok = await post({ Authorization: `Bearer ${TOKEN}` });
  assert.equal(ok.status, 200);
  const saved = env.BUCKET.json(DEVICES_KEY);
  assert.equal(saved.receivedAt, NOW.toISOString());
  assert.equal(saved.report.extra, undefined, 'unknown fields are dropped');
  assert.equal(saved.report.workbooks, undefined, 'the dropped Excel check is not stored');

  const view = await (await ownerDashboardRequest(new Request(site + '/api/owner-dashboard', { headers: owner }), env, NOW)).json();
  assert.equal(view.devices.value.repos[0].unpushed, 1);
  assert.equal(devicesStale(view.devices, NOW), false);
  assert.equal(devicesStale(view.devices, new Date(NOW.getTime() + 61 * 60_000)), true, 'stale after an hour');
  assert.equal((await ownerDashboardRequest(new Request(site + DEVICE_SYNC_API, { method: 'POST', body: '{}', headers: { Authorization: `Bearer ${TOKEN}` } }), envWith(), NOW)).status, 503, 'no Worker token: not set up');
});

test('#300 Time Log behind: newest logged day from Blocks and Manual log, the Weekly note, and the tone against the newest commit', async () => {
  const { newestLogDate, sheetDay, timeLogTone } = await import('../lib/owner-dashboard-status.ts');
  assert.equal(sheetDay('12/9/2026'), '2026-12-09');
  assert.equal(newestLogDate([['GemsForge Time Log'], ['Date', 'Project', 'Est. hours'], ['2026-12-03', 'Lantern', '2'], ['2026-12-05', 'Lantern', '1'], ['', '', '']]), '2026-12-05');
  assert.equal(newestLogDate([['No dates here']]), '');
  const now = new Date('2026-12-10T17:00:00Z');
  assert.equal(timeLogTone({ lastLogged: '2026-12-09', lastCommitDay: '2026-12-09' }, now), 'ok');
  assert.equal(timeLogTone({ lastLogged: '2026-12-09', lastCommitDay: '2026-12-10' }, now), 'warn', 'older than the newest commit');
  assert.equal(timeLogTone({ lastLogged: '2026-12-07', lastCommitDay: '' }, now), 'warn', 'over 2 days');
  assert.equal(timeLogTone({ lastLogged: '2026-12-02', lastCommitDay: '' }, now), 'bad', 'over 7 days');
  assert.equal(timeLogTone({ lastLogged: '', lastCommitDay: '' }, now), 'bad');
});

test('#300 Time Log behind: the Google tick reads the three tabs in one request and joins the GitHub tick\'s newest commit day', async () => {
  const { loadTimeLogStatus, loadLastCommitDay } = await import('../lib/owner-dashboard-status.ts');
  const { Budget } = await import('../lib/owner-dashboard-sources.ts');
  const urls = [];
  const fetcher = async (url) => {
    urls.push(url);
    if (url.includes('values:batchGet')) return Response.json({ valueRanges: [
      { values: [['Date', 'Est. hours'], ['2026-12-04', '1']] },
      { values: [['Manual log'], ['Date', 'Note'], ['12/8/2026', 'call']] },
      { values: [['Weekly'], ['Updated Dec 8, 2026']] },
    ] });
    return Response.json([{ commit: { author: { date: '2026-12-10T03:00:00Z' } } }]);
  };
  const log = await loadTimeLogStatus(fetcher, new Budget(10), 'token', 'sheet-id');
  assert.deepEqual([log.lastBlocks, log.lastManual, log.lastLogged, log.weeklyNote], ['2026-12-04', '2026-12-08', '2026-12-08', 'Updated Dec 8, 2026']);
  assert.equal(urls.length, 1);
  assert.equal(await loadLastCommitDay(fetcher, new Budget(10), { GITHUB_TOKEN: 'g-test' }, ['example-org/lantern']), '2026-12-09', 'commit day in New York time');
});

test('#300 budget: the worst-case Cloudflare tick with every new source stays at 45 requests and keeps last good values', async () => {
  const TIMELOG = 'timelog-sheet-0000000000';
  const settings = [...sheetTabs.Settings, ['TimeLogSheetId', TIMELOG]];
  const timeLogFetcher = (inner) => async (url, init = {}) => {
    if (url.startsWith(`https://sheets.googleapis.com/v4/spreadsheets/${TIMELOG}`)) {
      inner.calls.push({ url, init });
      if (url.includes('values:batchGet')) return Response.json({ valueRanges: [{ values: [['Date', 'Est. hours'], ['2026-12-04', '1']] }, { values: [] }, { values: [['Updated Dec 4']] }] });
      return Response.json({ values: [['Date', 'Project', 'Est. hours'], ['2026-12-04', 'Lantern', '1']] });
    }
    return inner.fetcher(url, init);
  };
  const env = envWith({}, google);
  // A normal run first saves good values for every new section.
  const first = googleUpstream({ tabs: { ...sheetTabs, Settings: settings } });
  const ok = await run('cloudflare', env, timeLogFetcher(first));
  assert.equal(ok.errors.hosted, undefined);
  const good = env.BUCKET.json(SNAPSHOT_KEY).sections;
  for (const name of ['hosted', 'drive', 'recaps', 'timeLog', 'calendar']) assert.ok(good[name]?.value, `${name} saved`);

  // Worst case: 40 sites on 40 accounts, so the site checks and account lists alone exceed the budget.
  const projects = [sheetTabs.Projects[0], ...Array.from({ length: 40 }, (_, i) => [`aaaaaaaa-0000-0000-0000-0000000001${String(i).padStart(2, '0')}`, '', '', `worker-${i}`, `site${i}.example.test`, 'yes', '', `acct-${i}`])];
  const worst = googleUpstream({ tabs: { ...sheetTabs, Projects: projects, Settings: settings } });
  const later = new Date(NOW.getTime() + 900_000);
  const result = await refreshGroup('cloudflare', env, { fetcher: timeLogFetcher(worst), now: later });
  assert.equal(result.requests, 45, 'the budget is used up, not exceeded');
  assert.ok(worst.calls.length <= 45, `sent ${worst.calls.length}`);
  const after = env.BUCKET.json(SNAPSHOT_KEY).sections;
  const limited = ['hosted', 'drive', 'recaps', 'timeLog', 'calendar'].filter((name) => /subrequest limit/.test(after[name].error ?? ''));
  assert.deepEqual(limited, ['hosted', 'drive', 'recaps', 'timeLog', 'calendar'], 'every new source past the limit says so');
  for (const name of limited) {
    assert.deepEqual(after[name].value, good[name].value, `${name} keeps its last good value`);
    assert.equal(after[name].updatedAt, good[name].updatedAt, `${name} keeps its last good date`);
  }
});

/* ---------- #343: stay inside the request budget, and one refused Cloudflare account ---------- */

test('#343 GitHub: nine-plus repositories never exceed the budget; runs carry on from a cursor and keep what they read', async () => {
  // Twelve fictional repositories, each on its own Project, with two closed and one open pull request.
  const repos = Array.from({ length: 12 }, (_, index) => `example-org/repo-${index + 1}`);
  const many = { ...config, projects: repos.map((repo, index) => ({ ...config.projects[0], NotionPageId: `aaaaaaaa-0000-0000-0000-0000000001${String(index).padStart(2, '0')}`, GitHubRepo: repo, GitHubProjectId: '', ProductionHostname: '', CloudflareWorker: '' })) };
  const env = envWith({ [CONFIG_KEY]: many });
  const calls = [];
  const fetcher = async (url, init = {}) => {
    calls.push(url + (init.body ? ` ${init.body}` : ''));
    if (url === 'https://api.github.com/graphql') {
      const body = JSON.parse(init.body);
      if (body.query.includes('repository(owner')) return Response.json({ data: { repository: { projectsV2: { nodes: [{ id: `PVT_${body.variables.name}` }] } } } });
      const repo = `example-org/${body.variables.id.slice(4)}`;
      return Response.json({ data: { node: { items: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{ fieldValues: { nodes: [{ name: 'Todo', field: { name: 'Status' } }] }, content: { repository: { nameWithOwner: repo } } }] } } } });
    }
    if (url.includes('state=open')) return Response.json([{ title: 'Open one' }]);
    if (url.includes('/pulls')) return Response.json([{ merged_at: '2026-12-05T15:00:00Z', title: `Merged in ${url.split('/')[5]}`, html_url: 'https://github.com/example-org/x/pull/1', updated_at: '2026-12-05T15:00:00Z' }]);
    return Response.json({});
  };
  const first = await refreshGroup('github', env, { fetcher, now: NOW });
  assert.ok(first.requests <= 45, `first run used ${first.requests}`);
  assert.deepEqual(first.errors, {}, 'stopping at the budget is not an error');
  let state = env.BUCKET.json(STATE_KEY).github;
  const readFirst = Object.keys(state.open).length;
  assert.ok(readFirst > 0 && readFirst < repos.length, `first run read ${readFirst} repositories' pull requests`);
  assert.equal(Object.keys(state.projectIds).length, repos.length, 'every Project id is saved');

  calls.length = 0;
  const second = await refreshGroup('github', env, { fetcher, now: new Date(NOW.getTime() + 1_200_000) });
  assert.ok(second.requests <= 45, `second run used ${second.requests}`);
  assert.equal(calls.filter((call) => call.includes('repository(owner')).length, 0, 'saved Project ids are reused, not looked up again');
  state = env.BUCKET.json(STATE_KEY).github;
  assert.deepEqual(Object.keys(state.open).sort(), [...repos].sort(), 'after two runs every repository has its open pull requests');
  assert.equal(state.merges.length, repos.length, 'merged pull requests from both runs are kept, once each');
  assert.equal(state.error, null);
  const projects = env.BUCKET.json(SNAPSHOT_KEY).sections.activity.value.items.filter((item) => item.category === 'Merged PR');
  assert.equal(projects.length, repos.length);
});

test('#343 hosted: a refused Cloudflare account is named by its site, and the other account still lists', async () => {
  const two = { ...config, projects: [...config.projects, { ...config.projects[0], NotionPageId: 'aaaaaaaa-0000-0000-0000-000000000077', GitHubRepo: '', ProductionHostname: 'www.example-client.test', CloudflareWorker: 'client-site', CloudflareAccountId: 'acct-client' }] };
  const env = envWith({ [CONFIG_KEY]: two });
  const { fetcher } = upstream();
  const refusing = async (url, init) => (url.includes('/accounts/acct-client/') && !url.includes('graphql') ? new Response('{}', { status: 403 }) : fetcher(url, init));
  const result = await run('cloudflare', env, refusing);
  assert.equal(result.errors.hosted, undefined, 'one refused account does not fail the panel');
  const hosted = env.BUCKET.json(SNAPSHOT_KEY).sections.hosted.value;
  assert.ok(hosted.projects.some((row) => row.name === 'lantern-site'), 'the readable account still lists');
  assert.deepEqual(hosted.accountErrors, [{ label: 'www.example-client.test', error: 'Source API returned HTTP 403' }]);
  assert.equal(JSON.stringify(env.BUCKET.json(SNAPSHOT_KEY)).includes('acct-client'), false, 'account ids never reach the snapshot');
});

test('#343 hosted: when every account is refused, the panel fails with the reason', async () => {
  const env = envWith();
  const { fetcher } = upstream();
  const result = await run('cloudflare', env, async (url, init) => (/\/accounts\/[^/]+\/(workers\/scripts|pages\/projects)$/.test(url) ? new Response('{}', { status: 403 }) : fetcher(url, init)));
  assert.equal(result.errors.hosted, 'Source API returned HTTP 403');
});

test('#343 GitHub: a run that stops before reading pull requests keeps the saved cursor', async () => {
  const { loadGitHub } = await import('../lib/owner-dashboard-sources.ts');
  const spent = new Budget(); spent.used = spent.max;
  const fetcher = async (url) => { throw new Error(`unexpected request ${url}`); };
  const run = await loadGitHub(fetcher, spent, tokens, validateConfig(config).config, '2026-12-01', { cursor: 5, now: NOW });
  assert.equal(run.stopped, true);
  assert.equal(run.cursor, 5, 'the next run starts where the last pull request read stopped, not at the first repository');
});

test('#345: a title band above a tab\'s column names is skipped; tabs without one read as before', () => {
  const plain = Object.fromEntries(Object.entries(sheetTabs).map(([name, values]) => [name, tabRows(values)]));
  // Budget-tracker style: a merged title row, a one-line description, then a blank spacer row.
  const titled = Object.fromEntries(Object.entries(sheetTabs).map(([name, values]) => [name, tabRows([[name], ['What this tab is for.'], [], ...values])]));
  assert.deepEqual(titled, plain);
  assert.ok(plain.Projects.length > 0, 'the fixture has project rows');
  assert.deepEqual(configFromTabs(titled, null), configFromTabs(plain, null));
  // A title alone, with no columns under it, reads as an empty tab.
  assert.deepEqual(tabRows([['Settings'], ['Key and Value rows go below.']]), []);
  // A blank value in a data row still reads (the header is found by its own row, not by its data).
  assert.deepEqual(tabRows([['Dashboard settings'], ['Key', 'Value'], ['TimeLogSheetId', '']]), [{ Key: 'TimeLogSheetId', Value: '' }]);
});

test("#396 does not report missing Cloudflare analytics as zero usage", async () => {
  const { loadCloudflare, Budget } = await import("../lib/owner-dashboard-sources.ts");
  const one = { ...config, projects: [config.projects[0]] };
  for (const accounts of [[], [{ workersInvocationsAdaptive: [] }], [{ workersInvocationsAdaptive: [{ sum: { errors: 0 } }] }]]) {
    const fetcher = async (url) => {
      if (url.endsWith("/graphql")) return Response.json({ data: { viewer: { accounts } } });
      return Response.json({ result: { deployments: [] } });
    };
    await assert.rejects(loadCloudflare(fetcher, new Budget(), { CLOUDFLARE_TOKEN: "synthetic" }, one, NOW), /No Cloudflare account could be read/);
  }
});

test("#233 sums distinct mapped repositories and names partial failures and merged activity", () => {
  const multi = { ...config, projects: [
    config.projects[0],
    { ...config.projects[0], GitHubRepo: "example-org/second" },
    { ...config.projects[0], GitHubRepo: "EXAMPLE-ORG/SECOND" },
    { ...config.projects[0], GitHubRepo: "example-org/unreadable" },
    config.projects[1],
  ] };
  const projects = [{ id: notionProjects[0].id, name: "Lantern Booking App", status: "In progress", url: "https://example.test/project", editedAt: "" }];
  const github = {
    counts: { "example-org/lantern": { Todo: 2, Done: 3 }, "example-org/second": { Todo: 4, Done: 5 } },
    open: { "example-org/lantern": 2, "example-org/second": 1 },
    unreadable: { "example-org/unreadable": "Denied" }, error: null,
    merges: [{ at: "2026-12-05T15:02:11Z", title: "Second change", url: "https://example.test/pull/1", repo: "example-org/second" }],
    partialRepos: [],
  };
  const view = composeProjects(multi, projects, github).projects[0];
  assert.deepEqual(view.stages, { Todo: 6, Done: 8 });
  assert.equal(view.openPulls, 3);
  assert.equal(view.partialOpenPulls, true);
  assert.equal(view.cappedOpenPulls, false);
  assert.deepEqual(view.repositories.map(r => r.repository), ["example-org/lantern", "example-org/second", "example-org/unreadable"]);
  assert.match(view.deliveryStatus, /example-org\/unreadable: GitHub repo not readable/);
  const activity = composeActivity(multi, { notion: { projects, completed: [] }, github }, {}, NOW);
  assert.equal(activity.items.find(item => item.title === "Second change").project, "Lantern Booking App");
});

test("#233 preserves stale counts with the affected repository named", () => {
  const multi = { ...config, projects: [config.projects[0], { ...config.projects[0], GitHubRepo: "example-org/second" }] };
  const projects = [{ id: notionProjects[0].id, name: "Lantern", status: "In progress" }];
  const view = composeProjects(multi, projects, {
    counts: { "example-org/lantern": { Todo: 2 }, "example-org/second": { Todo: 3 } },
    staleRepos: ["example-org/second"], unreadable: { "example-org/second": "Denied" }, open: {}, error: null,
  }).projects[0];
  assert.deepEqual(view.stages, { Todo: 5 });
  assert.match(view.deliveryStatus, /example-org\/second: GitHub progress is out of date/);
});

test("#233 marks capped pull request counts as a lower bound", () => {
  const view = composeProjects(config, [{ id: notionProjects[0].id, name: "Lantern", status: "In progress" }], {
    counts: {}, unreadable: {}, open: { "example-org/lantern": 100 }, error: null,
  }).projects[0];
  assert.equal(view.cappedOpenPulls, true);
});

/* ---------- Data sources (#468): the refresh output is unchanged ---------- */

test('#468 every refresh group writes the same snapshot, state and requests as before the data sources', async () => {
  const env = envWith({ [CONFIG_KEY]: config }, google);
  const { fetcher, calls } = googleUpstream();
  const results = [];
  for (const [index, group] of ['cloudflare', 'notion', 'github', 'progress', 'workspace'].entries()) {
    results.push(await refreshGroup(group, env, { fetcher, now: new Date(NOW.getTime() + index * 300_000) }));
  }
  const output = JSON.stringify({
    results,
    requests: calls.map((call) => `${call.init.method ?? 'GET'} ${call.url}`),
    snapshot: env.BUCKET.json(SNAPSHOT_KEY),
    state: env.BUCKET.json(STATE_KEY),
  }, null, 2) + '\n';
  const golden = new URL('./fixtures/dashboard-sources-golden.json', import.meta.url);
  // The fixture was written by this test on staging before #468 (WRITE_GOLDEN=1); it must never be regenerated to make a refactor pass.
  // #470 regenerated it once, on purpose: five project pages add five repositories, and the diff holds only their reads and records.
  // #508 regenerated it once, on purpose: the Notion tick adds the eight Dev engine reads (PRs opened, rules proof, skills, components) and their four sections.
  // #509 regenerated it once, on purpose: the Notion tick adds the Google Workspace reads (token, three Drive lists, labels, label batch, threads, thread batch) and their five sections.
  // #510 regenerated it once, on purpose: the Sheet batch read names the Renewals, Booking and Notebooks tabs (same request count), folders carry their Project, and three list sections are added.
  // #511 regenerated it once, on purpose: the Notion tick adds the schedule file, one prompt-version query and the mail volume reads (list, one batch), and three sections are added.
  if (process.env.WRITE_GOLDEN) { const { writeFile, mkdir } = await import('node:fs/promises'); await mkdir(new URL('./fixtures/', import.meta.url), { recursive: true }); await writeFile(golden, output); }
  assert.equal(output, await readFile(golden, 'utf8'));
});

/* ---------- Dev engine picks (#508) ---------- */

test('#508 the Notion tick reads the four GitHub picks last, and a failed one keeps its last value, marked stale', async () => {
  const env = envWith();
  const first = await run('notion', env, upstream().fetcher);
  assert.deepEqual(first.errors, {});
  let sections = env.BUCKET.json(SNAPSHOT_KEY).sections;
  assert.equal(sections.prsOpened.value.count, 15);
  assert.deepEqual(sections.sharedSkills.value.skills, ['refine-story', 'verify-ui']);
  const later = new Date(NOW.getTime() + 1_500_000);
  const second = await refreshGroup('notion', env, { fetcher: upstream({ '/contents/skills': 503 }).fetcher, now: later });
  assert.deepEqual(Object.keys(second.errors), ['sharedSkills'], 'only the failed pick reports an error');
  sections = env.BUCKET.json(SNAPSHOT_KEY).sections;
  assert.deepEqual(sections.sharedSkills, { value: { skills: ['refine-story', 'verify-ui'], sourceUrl: 'https://github.com/GemsForge/platform/tree/staging/skills' }, updatedAt: NOW.toISOString(), error: 'Source API returned HTTP 503' });
  assert.equal(sections.prsOpened.updatedAt, later.toISOString(), 'the other picks refreshed');
});

test('#508 the GitHub picks only spend what the Notion reads leave, and stop cleanly at the limit', async () => {
  const sources = await import('../lib/owner-dashboard-sources.ts');
  const take = sources.Budget.prototype.take;
  // A run with only one request left after the Notion reads (6 in this fixture): the first opened-PR search fits.
  sources.Budget.prototype.take = function limited() { if (this.used >= 7) throw new sources.BudgetExceeded(); this.used += 1; };
  try {
    const env = envWith();
    const result = await run('notion', env, upstream().fetcher);
    assert.equal(result.requests, 7);
    assert.equal(result.errors.projects, undefined, 'the Notion reads ran first');
    const opened = env.BUCKET.json(SNAPSHOT_KEY).sections.prsOpened;
    assert.deepEqual(opened.value.unread, ['GemsForge-LLC/tax-client-platform'], 'the search the budget skipped is named, not counted as 0');
    // With no last full value, the partial count is kept but marked stale with what it missed (QA on #512).
    assert.equal(opened.error, 'Refresh stopped at the Workers subrequest limit. Not read: GemsForge-LLC/tax-client-platform.');
    assert.equal(result.errors.prsOpened, opened.error, 'the partial read is reported, so it reaches the chain breaks');
    for (const name of ['rulesProof', 'sharedSkills', 'uiComponents']) assert.equal(result.errors[name], 'Refresh stopped at the Workers subrequest limit.', name);
  } finally { sources.Budget.prototype.take = take; }
});

test('#508 a partial read keeps the last full value, marked stale with the owners it missed', async () => {
  const env = envWith();
  await run('notion', env, upstream().fetcher);
  const full = env.BUCKET.json(SNAPSHOT_KEY).sections;
  assert.equal(full.prsOpened.value.count, 15);
  assert.equal(full.rulesProof.error, null);
  // The second owner's searches are refused: GemsForge-LLC is not read.
  // Only the #508 searches name GemsForge-LLC on the Notion tick.
  const result = await refreshGroup('notion', env, { fetcher: upstream({ 'GemsForge-LLC': 403 }).fetcher, now: new Date(NOW.getTime() + 300_000) });
  const after = env.BUCKET.json(SNAPSHOT_KEY).sections;
  assert.deepEqual(after.prsOpened.value, full.prsOpened.value, 'the last full count stays, not a smaller one');
  assert.equal(after.prsOpened.updatedAt, full.prsOpened.updatedAt, 'and keeps its date, so it reads as stale');
  assert.match(after.prsOpened.error, /HTTP 403.*Not read: GemsForge-LLC\/tax-client-platform\./);
  assert.deepEqual(after.rulesProof.value, full.rulesProof.value);
  assert.match(result.errors.rulesProof, /Not read: GemsForge-LLC\.$/);
});

/* ---------- Google Workspace picks (#509) ---------- */

test('#509 the Notion tick reads the Google picks after the GitHub picks, and a failed one keeps its last value, marked stale', async () => {
  const env = envWith(undefined, google);
  const first = await run('notion', env, googleUpstream().fetcher);
  assert.deepEqual(first.errors, {});
  assert.ok(first.requests <= 45, `${first.requests} requests`);
  let sections = env.BUCKET.json(SNAPSHOT_KEY).sections;
  assert.deepEqual([sections.appsScript.value.count, sections.rawSecrets.value.count, sections.driveCleanup.value.count], [1, 1, 3]);
  assert.deepEqual([sections.mailLabels.value.inUse, sections.inboxThreads.value.unanswered, sections.inboxThreads.value.unlabelled], [2, 1, 1]);
  assert.equal(sections.inboxThreads.value.inboxTotal, 2, 'the inbox total comes from the labels batch');
  const stored = JSON.stringify(sections);
  for (const text of ['Subject', 'snippet', 'Secretary notes', 'a-test']) assert.equal(stored.includes(text), false, `${text} is never saved`);
  const later = new Date(NOW.getTime() + 1_500_000);
  const second = await refreshGroup('notion', env, { fetcher: googleUpstream({ status: { "'root'": 503, 'root%27': 503 } }).fetcher, now: later });
  assert.deepEqual(Object.keys(second.errors), ['driveCleanup'], 'only the failed pick reports an error');
  sections = env.BUCKET.json(SNAPSHOT_KEY).sections;
  assert.deepEqual([sections.driveCleanup.value.count, sections.driveCleanup.updatedAt, sections.driveCleanup.error], [3, NOW.toISOString(), 'Google API returned HTTP 503']);
  assert.equal(sections.appsScript.updatedAt, later.toISOString(), 'the other picks refreshed');
});

test('#509 the Google picks reuse a token the tick already has, and a refused grant marks each of them', async () => {
  const fresh = envWith({}, google);
  const { fetcher, calls } = googleUpstream();
  await run('notion', fresh, fetcher);
  assert.equal(calls.filter((call) => call.url.includes('oauth2')).length, 1, 'the Sheet read and the picks share one token');
  const env = envWith(undefined, google);
  await run('notion', env, googleUpstream().fetcher);
  const result = await refreshGroup('notion', env, { fetcher: googleUpstream({ grant: 'revoked' }).fetcher, now: new Date(NOW.getTime() + 300_000) });
  for (const name of ['appsScript', 'rawSecrets', 'driveCleanup', 'mailLabels', 'inboxThreads']) assert.equal(result.errors[name], 'Google access has expired or was revoked. Run the consent helper again.', name);
  assert.equal(env.BUCKET.json(SNAPSHOT_KEY).sections.rawSecrets.value.count, 1, 'the last list stays');
});

test('#509 the Google picks only spend what is left, and stop cleanly at the limit', async () => {
  const sources = await import('../lib/owner-dashboard-sources.ts');
  const take = sources.Budget.prototype.take;
  // The Notion, #508 and #511 agent reads use 16 in this fixture; leave room for the token and the first Drive read only.
  sources.Budget.prototype.take = function limited() { if (this.used >= 18) throw new sources.BudgetExceeded(); this.used += 1; };
  try {
    const env = envWith(undefined, google);
    const result = await run('notion', env, googleUpstream().fetcher);
    assert.equal(result.requests, 18);
    assert.equal(result.errors.appsScript, undefined, 'the first pick fits');
    for (const name of ['rawSecrets', 'driveCleanup', 'mailLabels', 'inboxThreads', 'mailVolume']) assert.equal(result.errors[name], 'Refresh stopped at the Workers subrequest limit.', name);
  } finally { sources.Budget.prototype.take = take; }
});

test('#509 without Google access the Notion tick leaves the picks alone and the Cloudflare tick flags them', async () => {
  const env = envWith(undefined, google);
  await run('notion', env, googleUpstream().fetcher);
  const rest = { ...env, GOOGLE_REFRESH_TOKEN: undefined };
  const notion = await refreshGroup('notion', rest, { fetcher: upstream().fetcher, now: new Date(NOW.getTime() + 300_000) });
  assert.equal(notion.errors.appsScript, undefined);
  const cloud = await refreshGroup('cloudflare', rest, { fetcher: upstream().fetcher, now: new Date(NOW.getTime() + 600_000) });
  assert.equal(cloud.errors.inboxThreads, 'Google access is not set up.');
  const { sections } = env.BUCKET.json(SNAPSHOT_KEY);
  assert.deepEqual([sections.inboxThreads.value.unanswered, sections.inboxThreads.error], [1, 'Google access is not set up.'], 'last count kept, flagged');
});

/* ---------- Lists on the configuration Sheet (#510) ---------- */

test('#510 the Cloudflare tick saves the Renewals, Booking and Notebooks tabs from the same Sheet batch, with no extra request', async () => {
  const env = envWith(undefined, google);
  const { fetcher, calls } = googleUpstream();
  const result = await run('cloudflare', env, fetcher);
  assert.deepEqual(result.errors, {});
  const sheets = calls.filter((call) => call.url.includes('sheets.googleapis.com'));
  assert.equal(sheets.length, 2, 'the tab list and one batch read, as before');
  assert.deepEqual(new URL(sheets[1].url).searchParams.getAll('ranges').slice(-3), ["'Renewals'", "'Booking'", "'Notebooks'"]);
  const { sections } = env.BUCKET.json(SNAPSHOT_KEY);
  assert.deepEqual(sections.renewals.value.rows.map((row) => [row.service, row.date]), [['Sample hosting', '2026-12-20'], ['Sample design tool', '2027-03-03'], ['Sample domain', '']], 'Sheet dates as YYYY-MM-DD; unreadable as ""');
  assert.deepEqual(sections.booking.value.pages.map((row) => [row.page, row.url]), [['Discovery call', 'https://calendar.app.google/sample-discovery'], ['Office hours', '']], 'https links only');
  assert.deepEqual(sections.notebooks.value.notebooks.map((row) => row.url), ['https://notebooklm.google.com/notebook/sample-1', '']);
  assert.deepEqual(sections.documents.value.folders.map((folder) => folder.project), ['devwiki'], 'folders carry their Project column');
  assert.equal(env.BUCKET.json(CONFIG_KEY).lists.renewals.length, 3, 'the lists are saved with the mappings');
});

test('#510 a missing tab is saved as not set up and costs no range; an empty tab has no rows', async () => {
  const required = Object.fromEntries(Object.entries(sheetTabs).filter(([name]) => !['Renewals', 'Booking', 'Notebooks'].includes(name)));
  const env = envWith(undefined, google);
  const { fetcher, calls } = googleUpstream({ tabs: { ...required, Notebooks: [['Name', 'Link']] } });
  await run('cloudflare', env, fetcher);
  const batch = calls.find((call) => call.url.includes('values:batchGet'));
  assert.deepEqual(new URL(batch.url).searchParams.getAll('ranges').filter((range) => /Renewals|Booking|Notebooks/.test(range)), ["'Notebooks'"]);
  const { sections } = env.BUCKET.json(SNAPSHOT_KEY);
  assert.deepEqual([sections.renewals.value.present, sections.renewals.value.tab, sections.renewals.value.columns], [false, 'Renewals', ['Service', 'Plan', 'RenewalDate']]);
  assert.deepEqual([sections.booking.value.present, sections.booking.value.pages], [false, []], 'never sample rows');
  assert.deepEqual([sections.notebooks.value.present, sections.notebooks.value.notebooks], [true, []]);
});

test('#510 a failed Sheet read keeps the last saved lists, marked stale; without Google access they are flagged', async () => {
  const env = envWith(undefined, google);
  await run('cloudflare', env, googleUpstream().fetcher);
  const broken = Object.fromEntries(Object.entries(sheetTabs).filter(([name]) => name !== 'Calendars'));
  const later = new Date(NOW.getTime() + 1_500_000);
  const failed = await refreshGroup('cloudflare', env, { fetcher: googleUpstream({ tabs: broken }).fetcher, now: later });
  assert.equal(failed.errors.renewals, 'Missing configuration tab: Calendars');
  let sections = env.BUCKET.json(SNAPSHOT_KEY).sections;
  assert.deepEqual([sections.renewals.value.rows.length, sections.renewals.updatedAt, sections.notebooks.error], [3, NOW.toISOString(), 'Missing configuration tab: Calendars']);
  // Other ticks don't read the Sheet, so they leave the lists alone.
  const notion = await refreshGroup('notion', env, { fetcher: googleUpstream().fetcher, now: new Date(later.getTime() + 300_000) });
  assert.equal(notion.errors.renewals, undefined);
  const rest = { ...env, GOOGLE_REFRESH_TOKEN: undefined };
  const cloud = await refreshGroup('cloudflare', rest, { fetcher: upstream().fetcher, now: new Date(later.getTime() + 600_000) });
  for (const name of ['renewals', 'booking', 'notebooks']) assert.equal(cloud.errors[name], 'Google access is not set up.', name);
  sections = env.BUCKET.json(SNAPSHOT_KEY).sections;
  assert.equal(sections.booking.value.pages.length, 2, 'last list kept, flagged');
});
