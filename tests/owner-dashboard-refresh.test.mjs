import assert from 'node:assert/strict';
import test from 'node:test';
import { CONFIG_KEY, SNAPSHOT_KEY, STATE_KEY } from '../lib/owner-dashboard-keys.ts';
import { groupForTime, refreshGroup, REFRESH_CRON } from '../lib/owner-dashboard-refresh.ts';
import { Budget, validateConfig, githubToken } from '../lib/owner-dashboard-sources.ts';
import { ownerDashboardRequest, OWNER_DASHBOARD_REFRESH_API } from '../lib/owner-dashboard-server.ts';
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

/**
 * Fake upstream APIs. `overrides` maps a URL substring to a status code, so a
 * test can revoke one token. Every call is recorded.
 */
function upstream(overrides = {}) {
  const calls = [];
  const fetcher = async (url, init = {}) => {
    calls.push({ url, init });
    for (const [part, code] of Object.entries(overrides)) if (url.includes(part)) return new Response('{}', { status: code });
    const body = init.body ? JSON.parse(init.body) : {};
    if (url.includes(`/data_sources/${PROJECTS_DS}/query`)) return Response.json({ results: notionProjects, has_more: false });
    if (url.includes(`/data_sources/${TASKS_DS}/query`)) return Response.json({ results: notionTasks, has_more: false });
    if (url === 'https://api.github.com/graphql') {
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

test('cron ticks rotate Notion, GitHub, Cloudflare so each refreshes every 15 minutes', () => {
  const at = (minute) => groupForTime(Date.parse(`2026-12-07T15:${String(minute).padStart(2, '0')}:00Z`));
  assert.deepEqual([0, 5, 10, 15, 20, 25, 30, 45, 55].map(at), ['notion', 'github', 'cloudflare', 'notion', 'github', 'cloudflare', 'notion', 'notion', 'cloudflare']);
  assert.equal(REFRESH_CRON, DASHBOARD_REFRESH_CRON, 'the Worker and the deploy config agree on the cron');
});

test('the refresh cron is production-only and the switch is off unless production says on', () => {
  assert.deepEqual(cronsFor('production'), ['17 3 * * *', '*/5 * * * *', '*/10 * * * *']);
  assert.deepEqual(cronsFor('staging'), ['17 3 * * *', '*/10 * * * *'], 'staging adds only the Messenger Gmail sync (#251)');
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
  assert.equal(result.requests, 2);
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
  DriveFolders: [['FolderId', 'Label', 'Enabled'], ['folder-1', 'Dev Wiki', 'yes']],
  Highlights: [['Date', 'Title', 'Category', 'URL', 'Pinned'], ['2026-12-01', 'Signed second retainer', '', 'https://www.notion.so/h1', 'yes']],
  Settings: [['Key', 'Value'], ['NotionProjectSource', PROJECTS_DS], ['ProjectsLink', 'https://www.notion.so/example-projects'], ['TasksLink', 'https://www.notion.so/example-tasks']],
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

const gmailLabels = [{ id: 'INBOX', name: 'INBOX' }, { id: 'Label_7', name: 'Dashboard/Follow-up' }];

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
    if (url.startsWith('https://www.googleapis.com/')) {
      base.calls.push({ url, init });
      for (const [part, code] of Object.entries(status)) if (url.includes(part)) return new Response('{}', { status: code });
      if (url.includes('/calendar/v3/calendars/work%40example.test/events')) return Response.json({ items: calendarItems });
      if (url.includes('/drive/v3/files')) return Response.json({ files: driveFiles });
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
  assert.equal(googleCalls(calls).length, 3, 'token, tab list, one batch read');
  const token = new URLSearchParams(calls.find((call) => call.url.includes('oauth2')).init.body);
  assert.deepEqual([token.get('grant_type'), token.get('refresh_token')], ['refresh_token', 'r-test']);
  const saved = env.BUCKET.json(CONFIG_KEY);
  assert.deepEqual(saved.projects.map((row) => row.GitHubRepo), ['example-org/lantern', 'other-org/harbor'], 'disabled and blank rows dropped');
  assert.equal(saved.projects[1].CloudflareAccountId, '', 'omitted trailing cells read as blank');
  assert.deepEqual(saved.calendars, [{ CalendarId: 'work@example.test', Label: 'Studio' }]);
  assert.deepEqual(saved.folders, [{ FolderId: 'folder-1', Label: 'Dev Wiki' }]);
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
  assert.deepEqual([query.get('singleEvents'), query.get('timeMin'), query.get('timeMax')], ['true', '2026-09-07T15:00:00.000Z', '2026-12-14T15:00:00.000Z']);
  assert.deepEqual(sections.documents.value.folders, [{ label: 'Dev Wiki', url: 'https://drive.google.com/drive/folders/folder-1', files: [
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
  const gmail = calls.filter((call) => call.url.includes('gmail.googleapis.com')).map((call) => new URL(call.url).pathname);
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
  const order = calls.map((call) => call.url).filter((url) => /gmail\.googleapis|calendar\/v3/.test(url)).map((url) => (url.includes('gmail') ? 'mail' : 'calendar'));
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


/* ---------- Hours from the Time Log (#298) ---------- */

const TIME_LOG = 'timelog-test-id-000000000000';
/** Time Log tabs as the API returns display values: title and subtitle rows above the header, as the real Sheet has. */
const timeLogTabs = {
  Blocks: [
    ['GemsForge Time Log'], ['Estimated from activity · Draft'],
    ['Date', 'Start (ET)', 'End (ET)', 'Est. hours', 'Project', 'Repos', 'Activity points', 'Source', 'Rule', 'Status'],
    ['2026-12-07', '09:00', '11:00', '2', 'Lantern Booking App', 'lantern', '6', 'GitHub commits', 'gap 30m', 'Estimated'],
    ['2026-12-07', '13:00', '13:30', '0.5', 'Harbor Newsletter', 'harbor', '2', 'GitHub commits', 'gap 30m', 'Estimated'],
    ['2026-12-02', '10:00', '13:15', '3.25', 'Lantern Booking App', 'lantern', '9', 'GitHub commits', 'gap 30m', 'Estimated'],
  ],
  'Manual log': [
    ['GemsForge Time Log: Manual log'], ['Log one line per work block'],
    ['Date', 'Start (ET)', 'End (ET)', 'Hours', 'Client / project', 'Service ID', 'Service', 'Billable?', 'Notes'],
    ['2026-12-07', '14:00', '15:30', '', 'Harbor Newsletter', 'SVC-1', 'Setup', 'Yes', ''],
  ],
};
const withTimeLog = { ...sheetTabs, Settings: [...sheetTabs.Settings, ['TimeLogSheetId', TIME_LOG]] };

/** Google fakes plus the Time Log Sheet. `manualTab: false` answers 400 when the Manual log tab is asked for, as Sheets does for a missing tab. */
function timeLogUpstream({ manualTab = true, status = 0 } = {}) {
  const base = googleUpstream({ tabs: withTimeLog });
  const fetcher = async (url, init = {}) => {
    if (url.startsWith(`https://sheets.googleapis.com/v4/spreadsheets/${TIME_LOG}/values:batchGet`)) {
      base.calls.push({ url, init });
      if (status) return new Response('{}', { status });
      const ranges = new URL(url).searchParams.getAll('ranges').map((range) => range.replace(/^'|'$/g, ''));
      if (!manualTab && ranges.includes('Manual log')) return new Response('{}', { status: 400 });
      return Response.json({ valueRanges: ranges.map((range) => ({ values: timeLogTabs[range] })) });
    }
    return base.fetcher(url, init);
  };
  return { fetcher, calls: base.calls };
}

test('#298 hours: without TimeLogSheetId nothing is read and no hours section is saved', async () => {
  const env = envWith(undefined, google);
  const { fetcher, calls } = googleUpstream();
  const result = await run('cloudflare', env, fetcher);
  assert.deepEqual(result.errors, {});
  assert.equal(calls.some((call) => call.url.includes(TIME_LOG)), false);
  assert.equal(env.BUCKET.json(SNAPSHOT_KEY).sections.hours, undefined);
});

test('#298 hours: the Cloudflare tick reads both Time Log tabs in one request and keeps estimated and logged hours apart', async () => {
  const env = envWith(undefined, google);
  const { fetcher, calls } = timeLogUpstream();
  const result = await run('cloudflare', env, fetcher);
  assert.deepEqual(result.errors, {});
  assert.ok(result.requests <= 45, `used ${result.requests}`);
  assert.equal(calls.filter((call) => call.url.includes(TIME_LOG)).length, 1);
  assert.equal(env.BUCKET.json(CONFIG_KEY).timeLogSheetId, TIME_LOG, 'the Settings tab supplies the Time Log ID');
  const hours = env.BUCKET.json(SNAPSHOT_KEY).sections.hours;
  assert.equal(hours.error, null);
  assert.equal(hours.value.weeks.length, 8);
  assert.deepEqual(hours.value.weeks.slice(-2), [{ week: '2026-11-30', estimated: 3.25, logged: 0 }, { week: '2026-12-07', estimated: 2.5, logged: 1.5 }]);
  assert.deepEqual(hours.value.projects, [
    { project: 'Harbor Newsletter', estimated: 0.5, logged: 1.5 },
    { project: 'Lantern Booking App', estimated: 2, logged: 0 },
  ], 'this week only, most hours first (ties by name); a blank Hours cell falls back to End minus Start');
  assert.equal(hours.value.billable, 1.5);
  assert.equal(hours.value.sourceUrl, `https://docs.google.com/spreadsheets/d/${TIME_LOG}/edit`);
});

test('#298 hours: a Time Log without a Manual log tab is read again with Blocks alone', async () => {
  const env = envWith(undefined, google);
  const { fetcher, calls } = timeLogUpstream({ manualTab: false });
  const result = await run('cloudflare', env, fetcher);
  assert.deepEqual(result.errors, {});
  assert.equal(calls.filter((call) => call.url.includes(TIME_LOG)).length, 2);
  const hours = env.BUCKET.json(SNAPSHOT_KEY).sections.hours.value;
  assert.deepEqual(hours.weeks.at(-1), { week: '2026-12-07', estimated: 2.5, logged: 0 });
});

test('#298 hours: an unshared Time Log fails only hours, keeping the last good value', async () => {
  const env = envWith(undefined, google);
  await run('cloudflare', env, timeLogUpstream().fetcher);
  const before = env.BUCKET.json(SNAPSHOT_KEY).sections.hours;
  const result = await run('cloudflare', env, timeLogUpstream({ status: 404 }).fetcher);
  assert.equal(result.errors.hours, 'The Time Log Sheet is not shared with the dashboard (HTTP 404).');
  assert.equal(result.errors.calendar, undefined);
  const after = env.BUCKET.json(SNAPSHOT_KEY).sections.hours;
  assert.deepEqual(after.value, before.value);
  assert.equal(after.updatedAt, before.updatedAt);
});
