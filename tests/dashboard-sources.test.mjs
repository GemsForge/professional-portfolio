import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile, readdir } from 'node:fs/promises';
import { DATA_SOURCES, Budget, BudgetExceeded, forProject, github, notion, readGoals, readHours, readHosted, readProjectDelivery, readProjects, readSites, readTasks, sourceContext } from '../lib/dashboard-sources/index.ts';
import { SECTION_NAMES } from '../lib/owner-dashboard.ts';

/**
 * Dashboard data sources (#468): one module per outside service with get and
 * set functions, and typed getters for the saved snapshot. All ids, names and
 * tokens are fictional test values.
 */

const NOW = new Date('2026-12-07T15:00:00Z');
const PROJECTS_DS = '11111111-2222-3333-4444-555555555555';
const config = {
  notionProjectSource: PROJECTS_DS,
  sourceLinks: { projects: 'https://www.notion.so/example-projects', tasks: '', cloudflare: '' },
  projects: [], taskSources: [], highlights: [], calendars: [], folders: [],
  status: { goalsSource: '', goalsBoard: '', timeLogSheetId: '', cronLimit: 5, staleDays: 3, clientNames: [], docCatalogSource: '', docCatalogLink: '', nextDocAudit: '' },
};
const title = (text) => ({ type: 'title', title: [{ plain_text: text }] });

test('#468 a getter sends its requests through the context fetcher and counts them on the run budget', async () => {
  const calls = [];
  const fetcher = async (url, init = {}) => {
    calls.push({ url, method: init.method ?? 'GET' });
    return Response.json({ results: [{ id: 'p1', url: 'https://www.notion.so/p1', last_edited_time: '2026-12-01T00:00:00Z', properties: { Name: title('Lantern'), Status: { type: 'status', status: { name: 'In progress' } } } }], has_more: false });
  };
  const ctx = sourceContext({ NOTION_TOKEN: 'n-test' }, { fetcher, now: NOW });
  const projects = await notion.getProjects(ctx, config);
  assert.deepEqual(projects.map((row) => [row.name, row.status]), [['Lantern', 'In progress']]);
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, new RegExp(`/data_sources/${PROJECTS_DS}/query`));
  assert.equal(ctx.budget.used, 1);
});

test('#468 getters stop at the shared budget instead of going past the Workers limit', async () => {
  let sent = 0;
  const ctx = sourceContext({ NOTION_TOKEN: 'n-test' }, { fetcher: async () => { sent += 1; return Response.json({ results: [], has_more: false }); }, now: NOW, budget: new Budget(0) });
  await assert.rejects(notion.getProjects(ctx, config), BudgetExceeded);
  assert.equal(sent, 0, 'no request leaves once the budget is spent');
});

test('#468 every source module exports only get and set functions (plus helpers named has… and constants)', async () => {
  for (const [name, module] of Object.entries({ github, notion })) {
    for (const [key, value] of Object.entries(module)) {
      if (typeof value !== 'function') continue;
      assert.match(key, /^(get|set|has)[A-Z]/, `${name}.${key}`);
    }
  }
  assert.equal(typeof github.setRelease, 'function');
  assert.equal(typeof notion.setGoalProgress, 'function');
});

test('#468 the registry names real snapshot sections, and only GitHub, Notion and GemLife (PORT-337) take writes', () => {
  for (const source of DATA_SOURCES) for (const name of source.sections) assert.ok(SECTION_NAMES.includes(name), `${source.id}: ${name}`);
  assert.deepEqual(DATA_SOURCES.filter((source) => source.writes.length).map((source) => source.id), ['github', 'notion', 'gemlife']);
});

test('#468 the refresh and the dashboard screen reach sources only through lib/dashboard-sources', async () => {
  const refresh = await readFile(new URL('../lib/owner-dashboard-refresh.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(refresh, /\b(load[A-Z]\w*|writeBackGoals|readProjectDelivery|dispatchRelease|googleAccessToken|loadSheetConfig)\s*\(/);
  const screen = await readFile(new URL('../components/owner-dashboard.tsx', import.meta.url), 'utf8');
  // Section values are read through the typed getters; `field()` stays only for one row's own fields and the live Leads feed.
  assert.doesNotMatch(screen, /\bsection\(snapshot/);
  assert.doesNotMatch(screen, /field\((?!project,|leads\.value)[^)]*\.value,/);
  const files = (await readdir(new URL('../lib/dashboard-sources/', import.meta.url))).sort();
  assert.deepEqual(files, ['access.ts', 'cloudflare.ts', 'context.ts', 'devices.ts', 'gemlife.ts', 'github.ts', 'google.ts', 'index.ts', 'notion.ts', 'snapshot.ts']);
});

/* ---------- Typed section getters ---------- */

test('#468 typed getters give empty lists and null counts for a missing or malformed snapshot', () => {
  for (const snapshot of [null, { refreshedAt: null, sections: {} }, { refreshedAt: null, sections: { goals: { value: 'oops', updatedAt: null, error: null }, devtime: { value: [1, 2], updatedAt: null, error: null } } }]) {
    const goals = readGoals(snapshot);
    assert.deepEqual(goals.goals, []);
    assert.equal(goals.stalledCount, null, 'a missing count is never 0');
    assert.equal(goals.writeNote, '');
    const hours = readHours(snapshot);
    assert.deepEqual([hours.rows, hours.weeks, hours.source, hours.weekTotal], [[], [], '', null]);
    assert.deepEqual(readProjects(snapshot).projects, []);
    assert.deepEqual(readHosted(snapshot).accountErrors, []);
    assert.equal(readProjectDelivery(snapshot).value, null);
  }
  assert.equal(readGoals(null).part.error, 'Not configured');
});

test('#468 typed getters drop malformed rows and week keys', () => {
  const snapshot = { refreshedAt: '2026-12-07T15:00:00Z', sections: {
    devtime: { value: { rows: [{ name: 'Lantern', week: 3 }, 'bad'], weeks: [{ week: '2026-11-30', hours: 4 }, { week: 'nope', hours: 9 }, { week: '2026-12-07' }], source: 'Time Log', weekTotal: 3, monthTotal: 12 }, updatedAt: '2026-12-07T15:00:00Z', error: null },
    cloudflare: { value: { sites: [{ hostname: 'www.example-lantern.test', worker: 'lantern-site' }], downCount: 0, errorCount: 4 }, updatedAt: null, error: null },
  } };
  const hours = readHours(snapshot);
  assert.deepEqual(hours.rows, [{ name: 'Lantern', week: 3 }]);
  assert.deepEqual(hours.weeks, [{ week: '2026-11-30', hours: 4 }, { week: '2026-12-07', hours: 0 }]);
  assert.deepEqual([hours.weekTotal, hours.monthTotal], [3, 12]);
  const sites = readSites(snapshot);
  assert.deepEqual([sites.downCount, sites.errorCount, sites.sites.length], [0, 4, 1]);
});

/* ---------- Project filter ---------- */

const shared = { refreshedAt: '2026-12-07T15:00:00Z', sections: {
  goals: { value: { goals: [{ id: 'aaaa-1111', name: 'Launch Lantern' }, { id: 'bbbb2222', name: 'Other goal' }] }, updatedAt: null, error: null },
  devtime: { value: { source: 'Time Log Blocks', rows: [{ name: 'Lantern', week: 3 }, { name: 'Harbor', week: 1 }] }, updatedAt: null, error: null },
  cloudflare: { value: { sites: [{ hostname: 'www.example-lantern.test', worker: 'lantern-site' }, { hostname: 'app.example-harbor.test', worker: '' }] }, updatedAt: null, error: null },
  recaps: { value: { recaps: [{ project: 'Lantern', summary: 'Shipped' }, { project: 'Harbor', summary: 'Drafted' }] }, updatedAt: null, error: null },
  tasks: { value: { dueTasks: [{ id: 't1', source: 'ds-lantern' }, { id: 't2', source: 'ds-harbor' }, { id: 't3', source: 'ds-lantern' }] }, updatedAt: null, error: null },
} };

test('#468 forProject returns exactly the main dashboard rows that belong to one project', () => {
  const lantern = forProject(shared, { goalPage: 'AAAA1111', timeLogLabel: 'Lantern', cloudflare: ['lantern-site'], recapLabel: 'Lantern', taskDatabase: 'ds-lantern' });
  assert.equal(lantern.goal?.name, 'Launch Lantern', 'goal ids match without dashes or case');
  assert.equal(lantern.time?.week, 3);
  assert.deepEqual(lantern.sites.map((row) => row.hostname), ['www.example-lantern.test']);
  assert.equal(lantern.recap?.summary, 'Shipped');
  assert.deepEqual(lantern.tasks.map((row) => row.id), ['t1', 't3']);
  // Together the two projects account for every row the main dashboard counts.
  const harbor = forProject(shared, { cloudflare: ['app.example-harbor.test'], recapLabel: 'Harbor', taskDatabase: 'ds-harbor', timeLogLabel: 'Harbor' });
  assert.equal(lantern.tasks.length + harbor.tasks.length, readTasks(shared).dueTasks.length);
  assert.equal(lantern.sites.length + harbor.sites.length, readSites(shared).sites.length);
});

test('#468 forProject picks nothing for a project that maps nothing, and ignores hours not from the Time Log', () => {
  const none = forProject(shared, {});
  assert.deepEqual([none.goal, none.time, none.recap, none.sites, none.tasks], [null, null, null, [], []]);
  const estimated = { ...shared, sections: { ...shared.sections, devtime: { value: { source: 'GitHub commits', rows: [{ name: 'Lantern', week: 3 }] }, updatedAt: null, error: null } } };
  assert.equal(forProject(estimated, { timeLogLabel: 'Lantern' }).time, null);
});

test('#482 with every Notion task source off, Tasks loads empty instead of failing, and Stale data leaves it out', async () => {
  let calls = 0;
  const ctx = sourceContext({ NOTION_TOKEN: 'n-test' }, { fetcher: async () => { calls += 1; return Response.json({}); }, now: NOW });
  const tasks = await notion.getTasks(ctx, config);
  assert.deepEqual([tasks.value.dueCount, tasks.value.overdueCount, tasks.value.sources], [0, 0, []]);
  assert.equal(calls, 0, 'no Notion request without a source');
  const { sourceAges } = await import('../lib/owner-dashboard-workspace.ts');
  const section = (value) => ({ value, updatedAt: NOW.toISOString(), error: null });
  const ages = (value) => sourceAges({ refreshedAt: NOW.toISOString(), sections: { tasks: section(value) } }, NOW).sources.map((row) => row.id);
  assert.deepEqual(ages(tasks.value), [], 'no task sources: not listed');
  assert.deepEqual(ages({ sources: ['Workshop Planning'], newestAt: '2024-11-28T16:14:00Z' }), ['tasks'], 'with a source it is still aged');
});
