import assert from 'node:assert/strict';
import test from 'node:test';
import { CONFIG_KEY, SNAPSHOT_KEY, STATE_KEY } from '../lib/owner-dashboard-keys.ts';
import { refreshGroup } from '../lib/owner-dashboard-refresh.ts';
import { ownerDashboardRequest } from '../lib/owner-dashboard-server.ts';
import { OWNER_DASHBOARD_GOALS_API } from '../lib/owner-dashboard-goals.ts';
import { GEMLIFE_REFUSED, GEMLIFE_ROUTES, GEMLIFE_TOKEN_REFUSED, GEMLIFE_UNREACHABLE, gemlifeOn, nextMatch, sourceDiff, validateGoal, validateGoalEdit } from '../lib/owner-dashboard-gemlife.ts';
import { notionMatchText, sourceStatuses } from '../lib/owner-dashboard.ts';
import { readGoals, readProjects, readServices } from '../lib/dashboard-sources/snapshot.ts';

/**
 * GemLife as the dashboard's source for projects, goals and services (PORT-337),
 * and goal edits (PORT-541), against a stub of the routes GemsForge/GemsForgeAPI#797
 * shipped. Every host, id, name and token here is a
 * fictional test value.
 */

const site = 'https://www.gemsforge.com';
// The owner gate checks a fixed address, so this is the same header the other dashboard tests send.
const owner = { 'oai-authenticated-user-id': 'owner', 'oai-authenticated-user-email': 'forgekeeper@gemsforge.com' };
const NOW = new Date('2026-12-07T15:00:00Z');
const LATER = new Date('2026-12-07T15:25:00Z');
const LIFE_HOST = 'gemlife.example.test';
const life = { GEMLIFE_API_URL: `https://${LIFE_HOST}/`, GEMLIFE_ACCESS_CLIENT_ID: 'access-id-test', GEMLIFE_ACCESS_CLIENT_SECRET: 'access-secret-test', GEMLIFE_CLIENT_TOKEN: 'gfc_client-token-test' };
const PROJECTS_DS = '11111111-2222-3333-4444-555555555555';
const GOALS_DS = '44e4b010-fc9d-4cd0-870f-469f0b92afde';
const LANTERN_PAGE = 'aaaaaaaa-0000-0000-0000-000000000001';

const config = {
  notionProjectSource: PROJECTS_DS,
  sourceLinks: { projects: 'https://www.notion.so/example-projects', tasks: '', cloudflare: 'https://dash.cloudflare.com/' },
  projects: [{ NotionPageId: LANTERN_PAGE, GitHubRepo: 'example-org/lantern', GitHubProjectId: '3', ProductionHostname: 'www.example-lantern.test', CloudflareWorker: 'lantern-site', CloudflareAccountId: 'acct-a' }],
  taskSources: [], highlights: [],
};

const title = (text) => ({ type: 'title', title: [{ plain_text: text }] });
const status = (name) => ({ type: 'status', status: { name } });
const notionProjects = [
  { id: LANTERN_PAGE, url: 'https://www.notion.so/p1', last_edited_time: '2026-12-01T00:00:00Z', properties: { Name: title('Lantern Booking App'), Status: status('In progress') } },
  { id: 'aaaaaaaa-0000-0000-0000-000000000002', url: 'https://www.notion.so/p2', last_edited_time: '2026-12-01T00:00:00Z', properties: { Name: title('Harbor Newsletter'), Status: status('Paused') } },
];
const notionGoal = (id, name, state) => ({ id, url: `https://www.notion.so/${id}`, last_edited_time: '2026-12-05T12:00:00Z', properties: { Name: title(name), Status: status(state), Progress: { type: 'number', number: null }, 'Next step': { type: 'rich_text', rich_text: [] } } });
const notionGoals = [notionGoal('g1', 'Launch the Studio', 'In progress'), notionGoal('g2', 'Write a book', 'Next')];

const lifeProjects = [
  { id: 11, notionPageId: LANTERN_PAGE, name: 'Lantern Booking App', status: 'In progress', url: `https://${LIFE_HOST}/projects/11`, updatedAt: '2026-12-06T10:00:00Z' },
  { id: 12, name: 'Harbor Newsletter', status: 'Paused', updatedAt: '2026-12-02T10:00:00Z' },
];
const lifeGoals = [
  { id: 21, name: 'Launch the Studio', status: 'In progress', scope: 'Studio', projectId: 11, githubRepo: 'example-org/lantern', milestoneNumber: 2, nextStep: 'Ship the pricing page', url: `https://${LIFE_HOST}/goals/21`, updatedAt: '2026-12-06T12:00:00Z' },
  { id: 22, name: 'Write a book', status: 'Next', projectId: 12, updatedAt: '2026-12-01T12:00:00Z' },
];
const lifeServices = [
  { id: 31, name: 'Website care plan', status: 'Active', category: 'Retainer', url: 'https://www.example-studio.test/care', updatedAt: '2026-12-03T12:00:00Z' },
  { id: 32, name: 'Brand kit', status: 'Paused', updatedAt: '2026-11-20T12:00:00Z' },
];

/**
 * Fake upstreams: Notion's projects and goals, and GemLife. `down` makes every
 * GemLife call fail the given way (`downRoute` fails one list with HTTP 503);
 * `goals` and `projects` replace GemLife's lists. Any
 * other request answers 404, so its own section fails alone. Calls are recorded.
 */
function upstream({ down = null, goals = lifeGoals, save = null, edit = null, projects = lifeProjects, downRoute = null } = {}) {
  const calls = [];
  const fetcher = async (url, init = {}) => {
    calls.push({ url, init });
    if (url.startsWith(`https://${LIFE_HOST}`)) {
      if (down === 'network') throw new Error(`connect ECONNREFUSED ${LIFE_HOST}:443`);
      if (down === 'access') return new Response('', { status: 302, headers: { Location: 'https://access.example.test/login' } });
      if (down === 'token') return Response.json({ error: true, reason: 'The bearer session is invalid.' }, { status: 401 });
      if (down) return new Response('{}', { status: down });
      if (downRoute && init.method !== 'POST' && url.endsWith(downRoute)) return new Response('{}', { status: 503 });
      if (init.method === 'PATCH') {
        if (edit) return edit(JSON.parse(init.body));
        const goal = goals.find((row) => url.endsWith(`${GEMLIFE_ROUTES.goals}/${row.id}`));
        // GemLife answers with the whole goal and leaves empty fields out.
        const saved = Object.entries({ ...goal, ...JSON.parse(init.body), updatedAt: LATER.toISOString() }).filter(([, value]) => value !== null);
        return goal ? Response.json(Object.fromEntries(saved)) : Response.json({ error: true, reason: 'No such record.' }, { status: 404 });
      }
      if (init.method === 'POST' && url.endsWith(GEMLIFE_ROUTES.goals)) return save ? save(JSON.parse(init.body)) : Response.json({ goal: { id: 23, ...JSON.parse(init.body), updatedAt: NOW.toISOString() } }, { status: 201 });
      if (url.endsWith(GEMLIFE_ROUTES.projects)) return Response.json({ projects });
      if (url.endsWith(GEMLIFE_ROUTES.goals)) return Response.json({ goals });
      if (url.endsWith(GEMLIFE_ROUTES.services)) return Response.json(lifeServices);
    }
    if (url.includes(`/data_sources/${PROJECTS_DS}/query`)) return Response.json({ results: notionProjects, has_more: false });
    if (url.includes(`/data_sources/${GOALS_DS}/query`)) return Response.json({ results: notionGoals, has_more: false });
    if (url.includes('/v1/blocks/')) return Response.json({ results: [] });
    if (url === 'https://api.notion.com/v1/search') return Response.json({ results: [] });
    if (url.includes('/issues?milestone=')) return Response.json([{ number: 7, title: 'Closed one', state: 'closed', html_url: 'https://github.com/example-org/lantern/issues/7' }, { number: 8, title: 'Open one', state: 'open', html_url: 'https://github.com/example-org/lantern/issues/8' }]);
    return new Response('{}', { status: 404 });
  };
  return { fetcher, calls };
}

/** R2 stand-in with etags and conditional puts. */
class Bucket {
  constructor(objects = {}) { this.objects = new Map(); this.version = 0; for (const [k, v] of Object.entries(objects)) this.set(k, JSON.stringify(v)); }
  set(key, text, meta = {}) { this.version += 1; this.objects.set(key, { text, meta, etag: `v${this.version}` }); }
  async head(key) { const o = this.objects.get(key); return o ? { etag: o.etag, customMetadata: o.meta } : null; }
  async get(key) { const o = this.objects.get(key); return o ? { etag: o.etag, customMetadata: o.meta, json: async () => JSON.parse(o.text) } : null; }
  async put(key, text, options = {}) {
    const existing = this.objects.get(key);
    const only = options.onlyIf;
    if (only instanceof Headers && only.get('If-None-Match') === '*' && existing) return null;
    if (only && !(only instanceof Headers) && only.etagMatches && only.etagMatches !== existing?.etag) return null;
    this.set(key, text, options.customMetadata ?? {});
    return { etag: `v${this.version}` };
  }
  json(key) { const o = this.objects.get(key); return o ? JSON.parse(o.text) : undefined; }
  text(key) { return this.objects.get(key)?.text ?? ''; }
}

const tokens = { NOTION_TOKEN: 'n-test', NOTION_USER_ID: 'user-1', GITHUB_TOKEN: 'g-test' };
const envWith = (extra = {}) => ({ BUCKET: new Bucket({ [CONFIG_KEY]: config }), ...tokens, ...extra });
const lifeCalls = (calls) => calls.filter((call) => call.url.startsWith(`https://${LIFE_HOST}`));
const snapshotOf = (env) => env.BUCKET.json(SNAPSHOT_KEY);
/** Nothing that names GemLife's address or its token may be saved or sent to the page. */
const assertNoSecrets = (text, where) => {
  for (const secret of [LIFE_HOST, life.GEMLIFE_ACCESS_CLIENT_ID, life.GEMLIFE_ACCESS_CLIENT_SECRET, life.GEMLIFE_CLIENT_TOKEN]) assert.ok(!text.includes(secret), `${where} must not contain ${secret}`);
};

test('GemLife stays off until all four secrets are set, and the Notion refresh is unchanged', async () => {
  assert.equal(gemlifeOn({}), false);
  for (const name of Object.keys(life)) assert.equal(gemlifeOn({ ...life, [name]: '' }), false, `${name} is needed`);
  assert.equal(gemlifeOn(life), true);
  const env = envWith();
  const { fetcher, calls } = upstream();
  await refreshGroup('notion', env, { fetcher, now: NOW });
  assert.equal(lifeCalls(calls).length, 0, 'no GemLife request without the secrets');
  const snapshot = snapshotOf(env);
  assert.equal(readGoals(snapshot).source, '');
  assert.equal(readGoals(snapshot).activeCount, 1);
  assert.equal(snapshot.sections.goals.value.sourceUrl, 'https://www.notion.so/11aaeadaba7780629e36f04e9043352c', 'the Notion board link is kept');
  assert.equal(snapshot.sections.services, undefined, 'no Services section while GemLife is off');
  assert.equal(env.BUCKET.json(STATE_KEY).gemlife, undefined);
});

test('with the secrets set, projects, goals and services come from GemLife in three requests', async () => {
  const env = envWith(life);
  const { fetcher, calls } = upstream();
  const result = await refreshGroup('notion', env, { fetcher, now: NOW });
  const sent = lifeCalls(calls);
  assert.deepEqual(sent.map((call) => new URL(call.url).pathname), [GEMLIFE_ROUTES.projects, GEMLIFE_ROUTES.goals, GEMLIFE_ROUTES.services]);
  for (const call of sent) {
    assert.equal(call.init.headers['CF-Access-Client-Id'], life.GEMLIFE_ACCESS_CLIENT_ID);
    assert.equal(call.init.headers['CF-Access-Client-Secret'], life.GEMLIFE_ACCESS_CLIENT_SECRET);
    assert.equal(call.init.headers.Authorization, `Bearer ${life.GEMLIFE_CLIENT_TOKEN}`);
    assert.equal(call.init.redirect, 'manual', 'an Access sign-in redirect is never followed');
    assert.equal(call.init.method, 'GET');
  }
  assert.ok(result.requests <= 45, `the run stays inside the 45-request budget (used ${result.requests})`);
  for (const name of ['projects', 'goals', 'services']) assert.equal(result.errors[name], undefined);

  const snapshot = snapshotOf(env);
  const projects = readProjects(snapshot);
  assert.equal(projects.source, 'GemLife');
  assert.deepEqual(projects.projects.map((row) => [row.name, row.repository]), [['Lantern Booking App', 'example-org/lantern']], 'the project still joins its repository through the Notion page id the import kept');
  const goals = readGoals(snapshot);
  assert.equal(goals.source, 'GemLife');
  assert.deepEqual(goals.goals.map((row) => [row.name, row.scope, row.nextStep]), [['Launch the Studio', 'Studio', 'Ship the pricing page']]);
  assert.equal(goals.nextCount, 1);
  assert.equal(goals.sourceUrl, '');
  const services = readServices(snapshot);
  assert.equal(services.count, 2);
  assert.deepEqual(services.services.map((row) => [row.name, row.status, row.url]), [['Brand kit', 'Paused', ''], ['Website care plan', 'Active', 'https://www.example-studio.test/care']]);
  // The milestone link is built from the repository and number, so the progress tick can read it.
  assert.equal(env.BUCKET.json(STATE_KEY).gemlife.goals[0].milestone, 'https://github.com/example-org/lantern/milestone/2');
  assertNoSecrets(env.BUCKET.text(SNAPSHOT_KEY), 'the snapshot');
  assertNoSecrets(JSON.stringify(result), 'the refresh summary');
});

test('GemLife is compared with Notion on every tick that reads both, and the match keeps its start', async () => {
  const env = envWith(life);
  await refreshGroup('notion', env, { ...upstream(), now: NOW });
  let match = readGoals(snapshotOf(env)).notionMatch;
  assert.deepEqual(match, { projects: 0, goals: 0, checkedAt: NOW.toISOString(), since: NOW.toISOString() });
  await refreshGroup('notion', env, { ...upstream(), now: LATER });
  match = readGoals(snapshotOf(env)).notionMatch;
  assert.equal(match.since, NOW.toISOString(), 'a second matching tick keeps the first match date');
  assert.match(notionMatchText(match), /^GemLife has matched Notion since /);
  // A goal that differs restarts the week.
  await refreshGroup('notion', env, { ...upstream({ goals: [lifeGoals[0], { ...lifeGoals[1], status: 'Blocked' }, { id: 24, name: 'Only in GemLife', status: 'Next', projectId: 11 }] }), now: LATER });
  match = readGoals(snapshotOf(env)).notionMatch;
  assert.deepEqual([match.projects, match.goals, match.since], [0, 2, '']);
  assert.match(notionMatchText(match), /^GemLife differs from Notion: 2 goals/);
  assert.equal(notionMatchText(null), 'GemLife has not been compared with Notion yet.');
});

test('sourceDiff and nextMatch: names match without case or spacing; an unread list keeps its last count', () => {
  assert.equal(sourceDiff([{ name: 'Launch  the Studio', status: 'In progress' }], [{ name: 'launch the studio ', status: 'in progress' }]), 0);
  assert.equal(sourceDiff([{ name: 'A', status: 'Next' }, { name: 'B', status: 'Next' }], [{ name: 'A', status: 'Done' }, { name: 'C', status: 'Next' }]), 3);
  const prior = { projects: 0, goals: 0, checkedAt: 'x', since: '2026-12-01T00:00:00.000Z' };
  assert.equal(nextMatch(prior, { projects: null, goals: null }, 'y'), prior, 'a tick that compared nothing changes nothing');
  assert.deepEqual(nextMatch(prior, { projects: null, goals: 0 }, 'y'), { projects: 0, goals: 0, checkedAt: 'y', since: prior.since });
  assert.deepEqual(nextMatch(prior, { projects: 1, goals: null }, 'y'), { projects: 1, goals: 0, checkedAt: 'y', since: null });
  assert.deepEqual(nextMatch(undefined, { projects: 0, goals: null }, 'y'), { projects: 0, goals: null, checkedAt: 'y', since: null }, 'no match is claimed before both lists were compared');
});

for (const [how, reason] of [[503, 'GemLife returned HTTP 503'], ['network', GEMLIFE_UNREACHABLE], ['access', GEMLIFE_REFUSED], [403, GEMLIFE_REFUSED], ['token', GEMLIFE_TOKEN_REFUSED]]) {
  test(`with GemLife stopped (${how}), the panels keep the last copy with its date and the rest of the refresh runs`, async () => {
    const env = envWith(life);
    await refreshGroup('notion', env, { ...upstream(), now: NOW });
    const before = snapshotOf(env);
    const { fetcher, calls } = upstream({ down: how });
    const result = await refreshGroup('notion', env, { fetcher, now: LATER });
    const after = snapshotOf(env);
    for (const name of ['projects', 'goals', 'services']) {
      assert.deepEqual(after.sections[name].value, before.sections[name].value, `${name} keeps the last copy`);
      assert.equal(after.sections[name].updatedAt, NOW.toISOString(), `${name} keeps the date of the last good read, so the panel says how old it is`);
      assert.equal(after.sections[name].error, reason);
      assert.equal(result.errors[name], reason);
    }
    // The rest of the tick still ran: tasks and Notion pages carry this run's time, and Notion was read.
    assert.equal(after.sections.tasks.updatedAt, LATER.toISOString());
    assert.equal(after.sections.notionPages.updatedAt, LATER.toISOString());
    assert.ok(calls.some((call) => call.url.includes(`/data_sources/${GOALS_DS}/query`)));
    assert.equal(lifeCalls(calls).length, 3, 'each list is tried once; nothing retries');
    assertNoSecrets(env.BUCKET.text(SNAPSHOT_KEY), 'the snapshot');
    assertNoSecrets(JSON.stringify(result), 'the refresh summary');
    // The progress tick recomposes goals from saved rows; it must not make the old copy look freshly read.
    await refreshGroup('progress', env, { ...upstream({ down: how }), now: new Date(LATER.getTime() + 300_000) });
    const later = snapshotOf(env);
    assert.equal(later.sections.goals.updatedAt, NOW.toISOString());
    assert.equal(later.sections.goals.error, reason);
    // When GemLife answers again the error clears and the date moves on.
    await refreshGroup('notion', env, { ...upstream(), now: new Date(LATER.getTime() + 1_500_000) });
    assert.equal(snapshotOf(env).sections.goals.error, null);
    assert.notEqual(snapshotOf(env).sections.goals.updatedAt, NOW.toISOString());
  });
}

test('the progress tick reads the milestone of a GemLife goal and shows its progress', async () => {
  const env = envWith(life);
  await refreshGroup('notion', env, { ...upstream(), now: NOW });
  await refreshGroup('progress', env, { ...upstream(), now: LATER });
  const goals = readGoals(snapshotOf(env));
  assert.equal(goals.source, 'GemLife');
  assert.deepEqual([goals.goals[0].progress, goals.goals[0].progressSource], [0.5, '1 of 2 issues closed']);
});

test('removing the secrets drops the GemLife copy and the panels go back to Notion', async () => {
  const bucket = new Bucket({ [CONFIG_KEY]: config });
  await refreshGroup('notion', { BUCKET: bucket, ...tokens, ...life }, { ...upstream(), now: NOW });
  await refreshGroup('notion', { BUCKET: bucket, ...tokens }, { ...upstream(), now: LATER });
  assert.equal(bucket.json(STATE_KEY).gemlife, undefined);
  assert.equal(readGoals(bucket.json(SNAPSHOT_KEY)).source, '');
  assert.equal(readProjects(bucket.json(SNAPSHOT_KEY)).source, '');
  assert.equal(bucket.json(SNAPSHOT_KEY).sections.services, undefined, 'Services has no Notion source, so it leaves with the secrets');
});

test('with the secrets set before GemLife ever answers, Projects and Goals stay on Notion and only Services warns', async () => {
  const env = envWith(life);
  const result = await refreshGroup('notion', env, { ...upstream({ down: 503 }), now: NOW });
  const first = snapshotOf(env);
  assert.equal(readProjects(first).source, '');
  assert.equal(readGoals(first).source, '');
  assert.equal(first.sections.projects.error, null);
  assert.equal(first.sections.goals.error, null);
  assert.equal(first.sections.goals.updatedAt, NOW.toISOString());
  assert.deepEqual(first.sections.goals.value.goals.map((row) => row.name), ['Launch the Studio']);
  assert.equal(first.sections.services.error, 'GemLife returned HTTP 503');
  assert.equal(result.errors.projects, undefined);
  assert.equal(result.errors.goals, undefined);
  // The progress tick still recomposes the Notion goals: there is no GemLife copy to protect.
  await refreshGroup('progress', env, { ...upstream({ down: 503 }), now: LATER });
  assert.equal(snapshotOf(env).sections.goals.updatedAt, LATER.toISOString());
  assert.equal(snapshotOf(env).sections.goals.error, null);
});

test('one GemLife list failing keeps only that panel on its last copy', async () => {
  const env = envWith(life);
  await refreshGroup('notion', env, { ...upstream(), now: NOW });
  const result = await refreshGroup('notion', env, { ...upstream({ downRoute: GEMLIFE_ROUTES.goals }), now: LATER });
  const after = snapshotOf(env);
  assert.equal(result.errors.projects, undefined);
  assert.equal(result.errors.services, undefined);
  assert.equal(after.sections.goals.error, 'GemLife returned HTTP 503');
  assert.equal(after.sections.goals.updatedAt, NOW.toISOString());
  for (const name of ['projects', 'services']) {
    assert.equal(after.sections[name].error, null);
    assert.equal(after.sections[name].updatedAt, LATER.toISOString());
  }
});

test('the source cards name GemLife for Projects and Goals once it feeds them', async () => {
  const env = envWith(life);
  await refreshGroup('notion', env, { ...upstream(), now: NOW });
  const tools = Object.fromEntries(sourceStatuses(snapshotOf(env), NOW).map((card) => [card.id, card.tool]));
  assert.deepEqual([tools.projects, tools.goals, tools.tasks], ['GemLife', 'GemLife', 'Notion']);
});

test('a new goal is checked before anything is sent', () => {
  const good = { name: ' Open the shop ', projectId: '11', status: 'Next', scope: '', nextStep: '', githubRepo: '', milestoneNumber: '' };
  assert.deepEqual(validateGoal(good), { ok: true, goal: { name: 'Open the shop', projectId: '11', status: 'Next', scope: '', nextStep: '', githubRepo: '', milestoneNumber: null } });
  const fields = (raw) => { const check = validateGoal(raw); return check.ok ? [] : check.errors.map((error) => error.field); };
  assert.deepEqual(fields({}), ['name', 'projectId', 'status']);
  assert.deepEqual(fields({ ...good, name: 'x'.repeat(121) }), ['name']);
  assert.deepEqual(fields({ ...good, status: 'Done' }), ['status']);
  assert.deepEqual(fields({ ...good, githubRepo: 'not a repo' }), ['githubRepo']);
  assert.deepEqual(fields({ ...good, milestoneNumber: '2' }), ['githubRepo'], 'a milestone needs its repository');
  assert.deepEqual(fields({ ...good, githubRepo: 'example-org/lantern', milestoneNumber: '1.5' }), ['milestoneNumber']);
  assert.equal(validateGoal({ ...good, githubRepo: 'example-org/lantern', milestoneNumber: '4' }).goal.milestoneNumber, 4);
});

const goalsUrl = `${site}${OWNER_DASHBOARD_GOALS_API}`;
const post = (body, headers = { ...owner, Origin: site }) => new Request(goalsUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
const newGoal = { name: 'Open the shop', projectId: '11', status: 'In progress', scope: 'Studio', nextStep: '', githubRepo: '', milestoneNumber: '' };
/** Routes the Worker's global fetch through a stub for one call, since the route uses the real `fetch`. */
async function withFetch(fetcher, run) {
  const real = globalThis.fetch;
  globalThis.fetch = fetcher;
  try { return await run(); } finally { globalThis.fetch = real; }
}

test('the goals route is owner-only and same-origin, and lists the GemLife projects a goal can belong to', async () => {
  const env = envWith(life);
  await refreshGroup('notion', env, { ...upstream(), now: NOW });
  assert.equal((await ownerDashboardRequest(new Request(goalsUrl), env, NOW)).status, 401);
  const options = await ownerDashboardRequest(new Request(goalsUrl, { headers: owner }), env, NOW);
  assert.equal(options.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(await options.json(), { enabled: true, projects: [{ id: '12', name: 'Harbor Newsletter' }, { id: '11', name: 'Lantern Booking App' }], statuses: ['Next', 'In progress', 'Blocked'],
    goals: [
      { id: '21', name: 'Launch the Studio', projectId: '11', status: 'In progress', scope: 'Studio', nextStep: 'Ship the pricing page', githubRepo: 'example-org/lantern', milestoneNumber: 2 },
      { id: '22', name: 'Write a book', projectId: '12', status: 'Next', scope: '', nextStep: '', githubRepo: '', milestoneNumber: null },
    ],
    editStatuses: ['Next', 'In progress', 'Blocked', 'Done'],
  });
  assert.equal((await ownerDashboardRequest(post(newGoal, { ...owner, Origin: 'https://elsewhere.example.test' }), env, NOW)).status, 403);
  // Without the secrets the form is told so and nothing is sent.
  const off = envWith();
  assert.deepEqual(await (await ownerDashboardRequest(new Request(goalsUrl, { headers: owner }), off, NOW)).json(), { enabled: false, projects: [], statuses: ['Next', 'In progress', 'Blocked'], goals: [], editStatuses: ['Next', 'In progress', 'Blocked', 'Done'] });
  assert.equal((await ownerDashboardRequest(post(newGoal), off, NOW)).status, 503);
});

test('saving a goal sends it to GemLife once and shows it in the Goals panel without a refresh', async () => {
  const env = envWith(life);
  await refreshGroup('notion', env, { ...upstream(), now: NOW });
  const { fetcher, calls } = upstream();
  const response = await withFetch(fetcher, () => ownerDashboardRequest(post(newGoal), env, LATER));
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.deepEqual(body, { saved: true, shown: true, goal: { name: 'Open the shop', status: 'In progress' } });
  assert.equal(calls.length, 1, 'one request, to GemLife');
  assert.equal(new URL(calls[0].url).pathname, GEMLIFE_ROUTES.goals);
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers['CF-Access-Client-Secret'], life.GEMLIFE_ACCESS_CLIENT_SECRET);
  assert.deepEqual(JSON.parse(calls[0].init.body), { name: 'Open the shop', projectId: 11, status: 'In progress', scope: 'Studio' }, 'empty optional fields are left out');
  const goals = snapshotOf(env).sections.goals;
  assert.deepEqual(goals.value.goals.map((row) => row.name), ['Launch the Studio', 'Open the shop']);
  assert.equal(goals.updatedAt, NOW.toISOString(), 'adding a saved goal is not a read, so the date stays');
  assertNoSecrets(JSON.stringify(body) + env.BUCKET.text(SNAPSHOT_KEY), 'the reply and the snapshot');
});

test('a project id is sent to GemLife exactly as GemLife gave it', async () => {
  for (const id of ['9007199254740993', '007', 'p-11']) {
    const env = envWith(life);
    await refreshGroup('notion', env, { ...upstream({ projects: [{ id, name: 'Lantern Booking App', status: 'In progress' }] }), now: NOW });
    const { fetcher, calls } = upstream();
    const response = await withFetch(fetcher, () => ownerDashboardRequest(post({ ...newGoal, projectId: id }), env, LATER));
    assert.equal(response.status, 201);
    assert.equal(JSON.parse(calls[0].init.body).projectId, id, `${id} is not turned into a different number`);
  }
});

test('a goal that fails the checks, or names a project GemLife did not list, is not sent', async () => {
  const env = envWith(life);
  await refreshGroup('notion', env, { ...upstream(), now: NOW });
  const { fetcher, calls } = upstream();
  const empty = await withFetch(fetcher, () => ownerDashboardRequest(post({ ...newGoal, name: '' }), env, LATER));
  assert.equal(empty.status, 400);
  assert.deepEqual((await empty.json()).errors, [{ field: 'name', message: 'Give the goal a name.' }]);
  const stranger = await withFetch(fetcher, () => ownerDashboardRequest(post({ ...newGoal, projectId: '99' }), env, LATER));
  assert.equal(stranger.status, 400);
  assert.deepEqual((await stranger.json()).errors, [{ field: 'projectId', message: 'Choose a project from the list.' }]);
  assert.equal(calls.length, 0);
});

test('a save GemLife turns down or cannot receive says so, saves nothing here and never names the address', async () => {
  const env = envWith(life);
  await refreshGroup('notion', env, { ...upstream(), now: NOW });
  const before = env.BUCKET.text(SNAPSHOT_KEY);
  const refused = upstream({ save: () => Response.json({ error: true, reason: `Goal name is already used. See https://${LIFE_HOST}/goals/21` }, { status: 422 }) });
  const turnedDown = await withFetch(refused.fetcher, () => ownerDashboardRequest(post(newGoal), env, LATER));
  assert.equal(turnedDown.status, 422);
  const reason = (await turnedDown.json()).error;
  assert.equal(reason, 'GemLife did not accept the goal: Goal name is already used. See');
  // A bare host, an address with a port or another scheme is removed too.
  const leaky = upstream({ save: () => Response.json({ reason: 'Could not connect to db.internal.test:5432 or 10.0.0.7 via postgres://db.internal.test/life' }, { status: 422 }) });
  const leaked = (await (await withFetch(leaky.fetcher, () => ownerDashboardRequest(post(newGoal), env, LATER))).json()).error;
  assert.equal(leaked, 'GemLife did not accept the goal: Could not connect to or via');
  for (const how of ['network', 503, 'access']) {
    const response = await withFetch(upstream({ down: how }).fetcher, () => ownerDashboardRequest(post(newGoal), env, LATER));
    assert.equal(response.status, 502);
    const text = await response.text();
    assert.match(text, /The goal was not saved\./);
    assertNoSecrets(text, `the ${how} reply`);
  }
  assert.equal(env.BUCKET.text(SNAPSHOT_KEY), before, 'the snapshot is untouched');
});

/* ---------- Editing a goal (PORT-541) ---------- */

const patch = (body, headers = { ...owner, Origin: site }) => new Request(goalsUrl, { method: 'PATCH', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
/** An env whose last refresh read the stub's GemLife lists. */
async function refreshed(options) {
  const env = envWith(life);
  await refreshGroup('notion', env, { ...upstream(options), now: NOW });
  return env;
}
const send = (env, body, stub = upstream()) => withFetch(stub.fetcher, () => ownerDashboardRequest(patch(body), env, LATER));

test('an edit is judged by the fields that changed', () => {
  const saved = { id: '21', name: 'x'.repeat(200), projectId: '11', status: 'Parked', scope: 'Studio', nextStep: '', githubRepo: 'example-org/lantern', milestoneNumber: 2 };
  const statuses = ['Next', 'Done'];
  const check = (changes) => validateGoalEdit(changes, saved, statuses);
  assert.deepEqual(check({ status: 'Done' }), { ok: true, changes: { status: 'Done' } }, 'an untouched long name or odd status is not a problem');
  assert.deepEqual(check({ name: ' New ', scope: '', milestoneNumber: '3' }), { ok: true, changes: { name: 'New', scope: '', milestoneNumber: 3 } });
  assert.deepEqual(check({ githubRepo: '', milestoneNumber: '' }), { ok: true, changes: { githubRepo: '', milestoneNumber: null } });
  const fields = (changes) => check(changes).errors.map((error) => error.field);
  assert.deepEqual(fields({ name: '' }), ['name']);
  assert.deepEqual(fields({ projectId: '' }), ['projectId']);
  assert.deepEqual(fields({ status: 'Lost' }), ['status']);
  assert.deepEqual(fields({ githubRepo: '' }), ['githubRepo'], 'the saved milestone still needs its repository');
  for (const bad of [{}, null, { progress: 1 }, { name: 'A', url: 'x' }, { nextStep: { a: 1 } }, { nextStep: true }]) {
    assert.equal(check(bad).ok, false, JSON.stringify(bad));
    assert.ok(check(bad).error);
  }
});

test('an edit sends only what changed, clears with null, and shows in place without a refresh', async () => {
  const env = await refreshed({ goals: [lifeGoals[0], { ...lifeGoals[1], status: 'In progress' }] });
  const stub = upstream();
  const response = await send(env, { id: '21', changes: { name: 'Open the Studio', projectId: '12', nextStep: '', milestoneNumber: '5' } }, stub);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body, { saved: true, shown: true, goal: { name: 'Open the Studio', status: 'In progress' } });
  assert.equal(stub.calls.length, 1, 'one request, to GemLife');
  const [{ url, init }] = stub.calls;
  assert.deepEqual([init.method, new URL(url).pathname], ['PATCH', `${GEMLIFE_ROUTES.goals}/21`]);
  assert.equal(init.headers.Authorization, `Bearer ${life.GEMLIFE_CLIENT_TOKEN}`);
  assert.deepEqual(JSON.parse(init.body), { name: 'Open the Studio', projectId: 12, nextStep: null, milestoneNumber: 5 });
  assert.deepEqual(snapshotOf(env).sections.goals.value.goals.map((row) => row.name), ['Open the Studio', 'Write a book'], 'the goal keeps its place');
  assert.equal(snapshotOf(env).sections.goals.updatedAt, NOW.toISOString(), 'an edit is not a read, so the date stays');
  assert.equal(env.BUCKET.json(STATE_KEY).gemlife.goals[0].milestone, 'https://github.com/example-org/lantern/milestone/5');
  assertNoSecrets(JSON.stringify(body) + env.BUCKET.text(SNAPSHOT_KEY) + env.BUCKET.text(STATE_KEY), 'the reply and the saved copies');
});

test('a goal marked Done leaves the panel, and a Next goal can be started', async () => {
  const env = await refreshed();
  await send(env, { id: '21', changes: { status: 'Done' } });
  await send(env, { id: '22', changes: { status: 'In progress' } });
  const goals = readGoals(snapshotOf(env));
  assert.deepEqual([goals.goals.map((row) => row.name), goals.nextCount], [['Write a book'], 0]);
});

test('long text from GemLife reaches the edit form whole and the panel shortened', async () => {
  const nextStep = 'n'.repeat(900);
  const env = await refreshed({ goals: [{ id: 21, name: 'Launch the Studio', status: 'In progress', projectId: 11, nextStep }] });
  const options = await (await ownerDashboardRequest(new Request(goalsUrl, { headers: owner }), env, NOW)).json();
  assert.equal(options.goals[0].nextStep, nextStep);
  assert.equal(readGoals(snapshotOf(env)).goals[0].nextStep.length, 300);
});

test('the edit route refuses visitors, other sites, unknown goals and projects, and sends nothing', async () => {
  const env = await refreshed();
  const stub = upstream();
  const change = { id: '21', changes: { status: 'Done' } };
  await withFetch(stub.fetcher, async () => {
    assert.equal((await ownerDashboardRequest(patch(change, { Origin: site }), env, LATER)).status, 401);
    assert.equal((await ownerDashboardRequest(patch(change, { ...owner, Origin: 'https://elsewhere.example.test' }), env, LATER)).status, 403);
    assert.equal((await ownerDashboardRequest(patch(change), envWith(), LATER)).status, 503);
  });
  for (const id of ['99', '../projects', '', null, 21]) assert.equal((await send(env, { id, changes: { status: 'Done' } }, stub)).status, 404, String(id));
  assert.equal((await send(env, { id: '21', changes: {} }, stub)).status, 400);
  const stranger = await send(env, { id: '21', changes: { projectId: '99' } }, stub);
  assert.deepEqual([stranger.status, (await stranger.json()).errors[0].field], [400, 'projectId']);
  assert.equal(stub.calls.length, 0);
});

test('an edit GemLife refuses, cannot find or cannot receive says so and changes nothing here', async () => {
  const env = await refreshed();
  const before = env.BUCKET.text(SNAPSHOT_KEY);
  const change = { id: '21', changes: { status: 'Done' } };
  const refused = await send(env, change, upstream({ edit: () => Response.json({ error: true, reason: 'Done is not an option.' }, { status: 422 }) }));
  assert.deepEqual([refused.status, (await refused.json()).error], [422, 'GemLife did not accept the change: Done is not an option.']);
  const gone = await send(env, change, upstream({ goals: [] }));
  assert.equal(gone.status, 422);
  assert.match((await gone.json()).error, /could not find that goal/);
  for (const [how, reason] of [['network', GEMLIFE_UNREACHABLE], ['access', GEMLIFE_REFUSED], ['token', GEMLIFE_TOKEN_REFUSED]]) {
    const response = await send(env, change, upstream({ down: how }));
    const text = await response.text();
    assert.deepEqual([response.status, JSON.parse(text).error], [502, `${reason} The change may not have been saved.`]);
    assertNoSecrets(text, `the ${how} reply`);
  }
  assert.equal(env.BUCKET.text(SNAPSHOT_KEY), before, 'the snapshot is untouched');
  // A reply without the goal is still a save; the panel catches up on the next refresh.
  const bare = await send(env, change, upstream({ edit: () => Response.json({}) }));
  assert.deepEqual(await bare.json(), { saved: true, shown: false, goal: { name: 'Launch the Studio', status: 'Done' } });
});
