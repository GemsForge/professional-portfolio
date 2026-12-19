import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  OWNER_DASHBOARD_API, ageText, cronLines, siteHealthSummary, dateText, freshness, friendlyError, kpiCards, nextUpRows, projectFilters, recentActivity,
  activityGrid, leadsSection, leadsSummary, requestsText, weekTrend,
  mailProblem, refreshStatus, shortAnswer, sourceStatuses, safeUrl, section, sectionNote, todayItems, validateSnapshot,
} from '../lib/owner-dashboard.ts';
import { SNAPSHOT_KEY, ownerDashboardRequest } from '../lib/owner-dashboard-server.ts';
import { isStudioAppRoute } from '../lib/studio-routes.ts';

/**
 * Owner dashboard (#209): owner-only read API over the R2 snapshot, the Today
 * line, KPI cards, panel rules, and stale handling. All data is fictional.
 */

const site = 'https://www.gemsforge.com';
const owner = { 'oai-authenticated-user-id': 'owner', 'oai-authenticated-user-email': 'forgekeeper@gemsforge.com' };
const other = { 'oai-authenticated-user-id': 'someone', 'oai-authenticated-user-email': 'someone@example.com' };

/** Minimal R2 stand-in: get only, since the API never writes. */
class Bucket {
  constructor(objects = {}) { this.objects = new Map(Object.entries(objects)); }
  async get(key) { const text = this.objects.get(key); return text === undefined ? null : { json: async () => JSON.parse(text) }; }
}


// Wednesday 11 March 2026, 10:00 in New York (daylight time began 8 March).
const now = new Date('2026-03-11T14:00:00Z');
const ok = (value, updatedAt = '2026-03-11T13:57:00Z') => ({ value, updatedAt, error: null });
const sample = () => ({
  refreshedAt: '2026-03-11T13:58:02Z',
  sections: {
    projects: ok({ activeCount: 2, sourceUrl: 'https://www.notion.so/example-projects', projects: [
      { id: 'p1', name: 'Lantern Booking App', status: 'In progress', url: 'https://www.notion.so/p1', repository: 'example-org/lantern', stages: { Todo: 4, Done: 9 }, deliveryStatus: '' },
      { id: 'p2', name: 'Harbor Newsletter', status: 'In progress', url: 'https://www.notion.so/p2', repository: '', stages: {}, deliveryStatus: '' },
    ] }),
    tasks: ok({ dueCount: 3, sourceUrl: 'https://www.notion.so/example-tasks', tasks: [
      { id: 't1', title: 'Send kickoff agenda', due: '2026-03-09', url: 'https://www.notion.so/t1', source: 'Client work' },
      { id: 't2', title: 'Review invoice draft', due: '2026-03-11', url: 'https://www.notion.so/t2', source: 'Admin' },
      { id: 't3', title: 'Publish spring post', due: '2026-03-14T15:00:00.000-04:00', url: 'https://www.notion.so/t3', source: 'Content' },
    ] }),
    calendar: ok({ sourceUrl: 'https://calendar.google.com/calendar/u/0/r', events: [
      { id: 'e1', title: 'Design review', at: '2026-03-11T18:30:00Z', category: 'Work', url: 'https://calendar.google.com/calendar/u/0/r' },
      { id: 'e2', title: 'Planning call', at: '2026-03-12T14:00:00Z', category: 'Work', url: 'https://calendar.google.com/calendar/u/0/r' },
    ] }),
    mail: { value: { followUpCount: 2, sourceUrl: 'https://mail.google.com/mail/u/0/#label/Dashboard%2FFollow-up' }, updatedAt: '2026-03-09T08:15:00Z', error: 'Source API returned HTTP 403' },
    cloudflare: ok({ hostedCount: 3, errorCount: 4, downCount: 1, sourceUrl: 'https://dash.cloudflare.com/', sites: [
      { hostname: 'www.example-lantern.test', worker: 'lantern-site', url: 'https://www.example-lantern.test', httpStatus: 200, up: true, errors: 4, deployedAt: '2026-03-10T21:40:00Z', monitoring: 'Worker analytics' },
      { hostname: 'app.example-legacy.test', worker: '', url: 'https://app.example-legacy.test', httpStatus: 503, up: false, errors: null, monitoring: 'Uptime check only' },
    ] }),
    documents: ok({ sourceUrl: 'https://drive.google.com/drive/my-drive', folders: [{ label: 'Clients', url: 'https://drive.google.com/drive/folders/x', files: [{}, {}] }] }),
    activity: ok({ recentCount: 3, partialSources: [], detailsLimited: false, items: [
      { at: '2026-03-10T21:40:00Z', title: 'Deployed www.example-lantern.test', category: 'Deployment', url: 'https://www.example-lantern.test', project: 'Lantern Booking App' },
      { at: '2026-03-10T15:02:11Z', title: 'Add date picker', category: 'Merged PR', url: 'https://github.com/example-org/lantern/pull/42', project: 'Lantern Booking App' },
      { at: '2026-03-02', title: 'Signed second retainer', category: 'Highlight', url: 'https://www.notion.so/h1' },
      { at: '2026-02-01T10:00:00Z', title: 'Too old to show', category: 'Task', url: 'https://www.notion.so/old' },
    ] }),
  },
});
const snapshot = () => validateSnapshot(sample()).snapshot;
const call = (env, { headers = owner, method = 'GET', path = '' } = {}) => ownerDashboardRequest(new Request(site + OWNER_DASHBOARD_API + path, { method, headers }), env);

test('the dashboard is an owner studio route and its API answers no data to anyone else', async () => {
  assert.equal(isStudioAppRoute('/admin/dashboard'), true);
  const env = { BUCKET: new Bucket({ [SNAPSHOT_KEY]: JSON.stringify(sample()) }) };
  assert.ok(SNAPSHOT_KEY.startsWith('owner/dashboard/'), 'stored under the private owner prefix');
  for (const [headers, status] of [[{}, 401], [other, 403]]) {
    const response = await call(env, { headers });
    assert.equal(response.status, status);
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
    assert.doesNotMatch(await response.text(), /Lantern|example/, 'no snapshot data leaks');
  }
  const response = await call(env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(response.headers.get('X-Robots-Tag'), 'noindex, nofollow');
  assert.equal((await response.json()).snapshot.sections.projects.value.activeCount, 2);
  assert.equal((await call(env, { method: 'POST' })).status, 405, 'read-only');
  assert.equal((await call(env, { path: '/other' })).status, 404, 'unknown dashboard paths are not found');
  assert.equal((await call(env, { path: '/ingest' })).status, 404, 'the Apps Script ingest (#210) was removed in #212');
});

test('before the first refresh the API says so, and an unreadable snapshot is an error, not zeros', async () => {
  assert.deepEqual(await (await call({ BUCKET: new Bucket() })).json(), { snapshot: null, leads: { value: null, updatedAt: null, error: 'Not configured' }, devices: { value: null, updatedAt: null, error: 'Not set up' } });
  assert.equal((await call({})).status, 503);
  const broken = await call({ BUCKET: new Bucket({ [SNAPSHOT_KEY]: JSON.stringify({ refreshedAt: 'soon', sections: {} }) }) });
  assert.equal(broken.status, 502);
  assert.match((await broken.json()).error, /not readable/);
  assert.equal((await call({ BUCKET: new Bucket({ [SNAPSHOT_KEY]: '{not json' }) })).status, 502);
});

test('validation keeps known sections, drops unknown ones, and rejects malformed wrappers', () => {
  const raw = sample();
  raw.sections.extra = ok({ secret: true });
  const checked = validateSnapshot(raw);
  assert.equal(checked.ok, true);
  assert.equal('extra' in checked.snapshot.sections, false);
  assert.equal(validateSnapshot(null).ok, false);
  assert.equal(validateSnapshot({ refreshedAt: null, sections: { mail: { updatedAt: null, error: null } } }).ok, false, 'value is required');
  assert.equal(validateSnapshot({ refreshedAt: null, sections: { mail: { value: 1, updatedAt: 'later', error: null } } }).ok, false);
  assert.equal(validateSnapshot({ refreshedAt: null, sections: { mail: { value: 1, updatedAt: null, error: 7 } } }).ok, false);
  assert.deepEqual(section(checked.snapshot, 'activity').error, null);
  assert.deepEqual(section({ refreshedAt: null, sections: {} }, 'mail'), { value: null, updatedAt: null, error: 'Not configured' });
});

test('a failed mail refresh names its real cause on the Today line (#212)', () => {
  assert.deepEqual(mailProblem('Create Gmail label Dashboard/Follow-up.'), { text: 'Gmail follow-up label not found', tone: 'quiet', url: 'https://mail.google.com/mail/u/0/#settings/labels' });
  assert.equal(mailProblem('Google access has expired or was revoked. Run the consent helper again.').text, 'Google access expired');
  assert.equal(mailProblem('Google access is not set up.').text, 'Gmail not connected');
});

test('the Today line lists at most five items, most urgent first', () => {
  const items = todayItems(snapshot(), now);
  assert.deepEqual(items.map((item) => [item.tone, item.text]), [
    ['bad', 'app.example-legacy.test is down'],
    ['bad', 'Overdue: Send kickoff agenda'],
    ['warn', 'Due today: Review invoice draft'],
    ['ok', '2:30 PM · Design review'],
    ['quiet', 'Gmail not connected'],
  ], 'the Worker-error item is cut by the limit of five');
  const calm = sample();
  calm.sections.tasks.value.tasks = [];
  calm.sections.calendar.value.events = [];
  calm.sections.mail = ok({ followUpCount: 0 });
  calm.sections.cloudflare.value.sites = [{ hostname: 'a.test', up: true, errors: 0 }];
  assert.deepEqual(todayItems(validateSnapshot(calm).snapshot, now), []);
  const tomorrow = sample();
  tomorrow.sections.calendar.value.events = [{ title: 'Planning call', at: '2026-03-12T14:00:00Z', url: 'https://calendar.google.com/' }];
  assert.ok(todayItems(validateSnapshot(tomorrow).snapshot, now).some((item) => item.text === 'Tomorrow 10:00 AM · Planning call'));
});

test('an event Today item carries its start time for the time badge (#370)', () => {
  const event = todayItems(snapshot(), now).find((item) => item.text.endsWith('Design review'));
  assert.equal(event.time, '2:30 PM');
  assert.equal(event.text.slice(event.time.length + 3), 'Design review');
  assert.equal(todayItems(snapshot(), now).find((item) => item.tone === 'bad').time, undefined, 'only events get a time');
});

test('KPI cards show value, freshness, status, and source; a failed source keeps its last value', () => {
  const cards = kpiCards(snapshot());
  assert.deepEqual(cards.map((card) => card.label), ['Active projects', 'Tasks due', 'Mail follow-ups', 'Hosted sites', 'Site errors']);
  for (const card of cards) {
    assert.ok(card.freshness && card.chip.text && card.sourceUrl?.startsWith('https://'), card.label);
  }
  const [projects, tasks, mail, , errors] = cards;
  assert.deepEqual([projects.value, projects.tone, projects.chip.text], [2, 'healthy', 'Current']);
  assert.deepEqual([tasks.value, tasks.tone, tasks.chip.text], [3, 'attention', 'Needs attention']);
  assert.deepEqual([mail.value, mail.tone, mail.chip.text], [2, 'stale', 'Needs you'], 'the stale mail count is shown, not zeroed, with the same word as its source card');
  assert.match(mail.freshness, /^Last good Mar 9/);
  assert.deepEqual([errors.value, errors.tone], [5, 'attention'], 'four Worker errors plus one site down');
  // #370: overdue work is Broken (red ✕), matching the status key and the Today line.
  const late = sample(); late.sections.tasks.value.overdueCount = 1;
  const lateTasks = kpiCards(validateSnapshot(late).snapshot, now)[1];
  assert.deepEqual([lateTasks.tone, lateTasks.chip.text, lateTasks.chip.tone], ['broken', 'Overdue', 'bad']);
  const empty = kpiCards(null);
  assert.ok(empty.every((card) => card.value === null && card.tone === 'stale' && card.chip.text === 'Unavailable'), 'no data reads as unavailable, never 0');
});

test('stale notes explain the failure in plain words and keep the raw error for the tooltip', () => {
  const mail = section(snapshot(), 'mail');
  const note = sectionNote(mail, 'Gmail');
  assert.equal(note.stale, true);
  assert.equal(note.text, 'Gmail refused access. Check its token. Last good data: Mar 9, 4:15 AM.');
  assert.equal(note.title, 'Needs refresh: Source API returned HTTP 403');
  assert.equal(friendlyError('HTTP 404', 'Notion'), 'Notion isn’t shared with the dashboard yet.');
  assert.equal(friendlyError('Not configured', 'Drive'), 'Drive is not set up yet.');
  assert.equal(friendlyError('Create Gmail label Dashboard/Follow-up.', 'Gmail'), 'Create Gmail label Dashboard/Follow-up.');
  assert.equal(friendlyError('Google access is not set up.', 'Gmail'), 'Google access is not set up.', 'a setup message is shown as written (#269)');
  assert.equal(friendlyError('timeout', 'Drive'), 'Couldn’t refresh Drive. Showing the last saved data.');
  // Status codes only: the same digits in a date, id, or count are not access errors (#220 review).
  assert.equal(friendlyError('Request failed for https://api.notion.com returned code 403', 'Notion'), 'Notion refused access. Check its token.');
  assert.equal(friendlyError('404 Not Found', 'Drive'), 'Drive isn’t shared with the dashboard yet.');
  assert.equal(friendlyError('Timed out after 1404 ms', 'Drive'), 'Couldn’t refresh Drive. Showing the last saved data.');
  assert.equal(friendlyError('Quota exceeded for 2026-04-03', 'Gmail'), 'Couldn’t refresh Gmail. Showing the last saved data.');
  assert.equal(freshness({ value: 1, updatedAt: null, error: null }), 'No saved data');
  assert.deepEqual(refreshStatus(snapshot()), { text: 'Refreshed Mar 11, 9:58 AM · 1 source needs attention · oldest data Mar 9, 4:15 AM', failures: 1, overdue: false });
  assert.equal(refreshStatus(null).text, 'No snapshot saved yet');
});

test('panels: Next up merges tasks and events by time; Recent progress keeps 14 days and filters by project', () => {
  assert.deepEqual(nextUpRows(snapshot(), now).map((row) => row.title), ['Send kickoff agenda', 'Review invoice draft', 'Design review', 'Planning call', 'Publish spring post']);
  const recent = recentActivity(snapshot(), now);
  assert.deepEqual(recent.map((row) => row.title), ['Deployed www.example-lantern.test', 'Add date picker', 'Signed second retainer']);
  assert.equal(recent[2].project, 'Other', 'items without a project group under Other');
  assert.deepEqual(projectFilters(recent).map((filter) => `${filter.label} · ${filter.count}`), ['All · 3', 'Lantern Booking App · 2', 'Other · 1']);
});

test('QA: past events leave Next up, unreadable counts are not "Clear", and missing sections are not "current"', () => {
  const data = snapshot();
  data.sections.calendar.value.events.push(
    { id: 'old', title: 'Yesterday standup', at: '2026-03-10T14:00:00Z' },
    { id: 'early', title: 'Earlier today', at: '2026-03-11T13:00:00Z' },
    { id: 'allday', title: 'Past all-day', at: '2026-03-10' },
  );
  const titles = nextUpRows(data, now).map((row) => row.title);
  for (const gone of ['Yesterday standup', 'Earlier today', 'Past all-day']) assert.ok(!titles.includes(gone), gone);
  assert.ok(titles.includes('Send kickoff agenda'), 'overdue tasks still lead');

  const blank = snapshot();
  delete blank.sections.tasks.value.dueCount;
  const tasks = kpiCards(blank).find((kpi) => kpi.id === 'tasks');
  assert.equal(tasks.value, null);
  assert.deepEqual(tasks.chip, { text: 'Unavailable', tone: 'quiet' });
  assert.equal(tasks.tone, 'stale');
  assert.equal(tasks.staleNote, 'Notion sent no count');

  const partial = snapshot();
  partial.sections.mail = { value: null, updatedAt: null, error: null };
  delete partial.sections.documents;
  const status = refreshStatus(partial);
  assert.equal(status.failures, 1, 'the omitted section counts');
  assert.doesNotMatch(status.text, /all sources current/);
});

test('a stale KPI card says why and how old its data is; a current card says nothing extra', () => {
  const cards = Object.fromEntries(kpiCards(snapshot(), now).map((kpi) => [kpi.id, kpi]));
  assert.equal(cards.mail.staleNote, 'Gmail refused access · 2 days old');
  assert.equal(cards.projects.staleNote, null);
  assert.equal(kpiCards(null, now)[0].staleNote, 'Notion is not set up yet · no saved data');
  assert.equal(ageText('2026-03-11T13:30:00Z', now), 'under an hour old');
  assert.equal(ageText('2026-03-11T09:00:00Z', now), '5 h old');
  assert.equal(ageText('2026-03-10T13:00:00Z', now), '1 day old');
});

test('QA: unknown site health is never shown as clear or as up', () => {
  const failed = snapshot();
  failed.sections.cloudflare = { value: null, updatedAt: null, error: 'timeout' };
  failed.sections.mail = { value: { followUpCount: 0 }, updatedAt: '2026-03-11T13:57:00Z', error: null };
  failed.sections.tasks.value.tasks = [];
  const today = todayItems(failed, now);
  assert.ok(today.some((item) => item.text === 'Cloudflare not connected' && item.tone === 'quiet'), JSON.stringify(today));

  const cloud = (sites, hostedCount = 3) => ({ value: { hostedCount, sites }, updatedAt: null, error: null });
  assert.equal(siteHealthSummary(cloud([{ up: true }, { up: null }, {}])), '1 up · 2 not checked');
  assert.equal(siteHealthSummary(cloud([{ up: true }, { up: true }])), '2 up');
  assert.equal(siteHealthSummary(cloud([])), '3 hosted');
  assert.equal(siteHealthSummary(cloud([], null)), 'Count unavailable');
});

test('only https links are rendered, and dates use the owner’s time zone', () => {
  assert.equal(safeUrl('https://example.com/a'), 'https://example.com/a');
  for (const bad of ['javascript:alert(1)', 'http://example.com', '', 42, null]) assert.equal(safeUrl(bad), null, String(bad));
  assert.equal(dateText('2026-03-09'), 'Mar 9');
  assert.equal(dateText('2026-03-11T18:30:00Z'), 'Mar 11, 2:30 PM');
  assert.equal(dateText(''), 'Time unknown');
  assert.equal(dateText('nope'), 'Date unavailable');
});

test('the worker routes the dashboard API before public pages and the page is a studio tool', async () => {
  const worker = await readFile(new URL('../build/sites-worker.ts', import.meta.url), 'utf8');
  assert.ok(worker.indexOf('OWNER_DASHBOARD_API') < worker.indexOf('const builtPage = (pages'));
  const { AVAILABLE_STUDIO_TOOLS } = await import('../lib/studio-tools.ts');
  assert.equal(AVAILABLE_STUDIO_TOOLS.find((tool) => tool.id === 'dashboard')?.href, '/admin/dashboard');
});

test('the Site errors card never reads a missing count as a healthy zero (#220 review)', () => {
  const cloud = (value) => ({ sections: { cloudflare: { value, updatedAt: '2026-03-09T08:00:00Z', error: null } }, refreshedAt: '2026-03-09T08:00:00Z' });
  const siteCard = (value) => kpiCards(cloud(value), new Date('2026-03-09T12:00:00Z')).find((card) => card.id === 'site-errors');
  const noDown = siteCard({ errorCount: 0 });
  assert.equal(noDown.value, null, 'errors known as 0 but down count missing is unknown, not 0');
  assert.notEqual(noDown.chip.text, 'Healthy');
  assert.match(noDown.detail, /sites down unavailable/);
  const someErrors = siteCard({ errorCount: 2 });
  assert.equal(someErrors.value, 2, 'a known problem still shows');
  assert.equal(someErrors.chip.text, 'Needs a look');
  assert.match(someErrors.detail, /sites down unavailable/);
  const both = siteCard({ errorCount: 0, downCount: 0 });
  assert.equal(both.value, 0);
  assert.equal(both.chip.text, 'Healthy');
  assert.equal(both.detail, 'Worker errors in 24 h plus sites down');
});

test('the band holds the date, the latest refresh, Refresh now and the picker; sections follow the owner\'s picks (#235, #375, #470)', async () => {
  const component = await readFile(new URL('../components/owner-dashboard.tsx', import.meta.url), 'utf8');
  // Full screen stays in the Studio top bar (#385); the status and Refresh now moved into the band (#470).
  assert.match(component, /actionsSlot \? createPortal\(barActions, actionsSlot\) : barActions/);
  const band = component.slice(component.indexOf('function DashBand'), component.indexOf('/** Today\'s list (#470'));
  assert.match(band, /<h1>\{title\}<\/h1>[\s\S]*longDate\(now\)[\s\S]*<TimeBadge[\s\S]*className="dash-band-refresh"[\s\S]*<DashboardPicker/, 'title, date, latest refresh, Refresh now, then the picker');
  assert.match(band, /role="status"/, 'one live region announces the picker and the refresh');
  // Overview: Today, This week, Projects, Dev engine, Mail and Drive, Health; each section link targets its heading.
  const overview = component.slice(component.indexOf('export function OwnerDashboard'), component.indexOf('const OVERVIEW_SECTIONS'));
  const order = ['<DashBand', '<SectionNav', 'title="Today"', 'title="This week"', 'title="Projects"', 'title="Dev engine"', 'title="Mail and Drive"', 'title="Health"'];
  const at = order.map((marker) => overview.indexOf(marker));
  assert.ok(at.every((index) => index > 0), 'every section is present');
  assert.deepEqual([...at].sort((a, b) => a - b), at, 'sections follow the picked order');
  assert.match(component, /const OVERVIEW_SECTIONS = \["Today", "This week", "Projects", "Dev engine", "Mail and Drive", "Health"\] as const;/);
  assert.match(component, /const sectionId = \(title: string\) => `dash-sec-\$\{/, 'the section links and the headings share one id rule');
  // Parts the owner answered "Don't need it" for are gone (#470).
  for (const gone of ['function SiteCarousel', 'id="dash-sites"', 'id="dash-leads"', 'id="dash-clients"', 'id="dash-footers"', 'id="dash-waits"', 'function DashboardProjectNav', 'function DashboardProjectSummary', 'clientDatesTodayItem']) {
    assert.ok(!component.includes(gone), `${gone} is not on the dashboard`);
  }
});

test('#470 project pages hold only their picked sections, and Back keeps the band note true (QA on #470)', async () => {
  const component = await readFile(new URL('../components/owner-dashboard.tsx', import.meta.url), 'utf8');
  const page = component.slice(component.indexOf('function ProjectPage'));
  assert.match(page, /const sections = \["Today", "Releases and hours", "Planned next", "Threads and PRs from this project", "Files", \.\.\.\(project\.googleWorkspace \? \["Google"\] : \[\]\)\];/);
  const order = ['<DashBand', '<SectionNav', 'title="Today"', 'title="Releases and hours"', 'title="Planned next"', 'title="Threads and PRs from this project"', 'title="Files"', 'title="Google"'];
  const at = order.map((marker) => page.indexOf(marker));
  assert.ok(at.every((index) => index > 0), 'every project section is present');
  assert.deepEqual([...at].sort((a, b) => a - b), at, 'project sections follow the picked order');
  assert.match(page, /chainBreaks\(snapshot, now, repos, projectSections\(project\)\)/, 'a project page lists the breaks of the sources it reads');
  assert.equal((page.match(/mailTile\(snapshot\)/g) ?? []).length, 2, 'Mail to answer is on every project page (picked for both views)');
  // The band's note is worked out from the view on screen, and Back or Forward also announce it.
  const main = component.slice(component.indexOf('export function OwnerDashboard'), component.indexOf('function ProjectPage'));
  assert.match(main, /window\.addEventListener\("popstate", onHistory\)/);
  assert.match(main, /if \(window\.location\.search !== lastSearch\) setPicked\(true\)/, 'a section link (hash only) announces nothing');
  assert.match(main, /if \(id\) window\.requestAnimationFrame\(\(\) => document\.getElementById\(id\)\?\.scrollIntoView\(\)\)/, 'a link to a card scrolls to it once the view has drawn');
  assert.match(page, /allUnread \? "Not read yet" : unread\.length \? `\$\{unread\.length\} not read` : "Nothing waiting"/, 'Release lanes never says nothing waits for an unread repository');
  // Phones: a link into a folded section scrolls once it has opened, and a wide table never widens the page.
  const section = component.slice(component.indexOf('function KitSection'), component.indexOf('function KitSection') + 2600);
  assert.match(section, /pending\.current = target;\s*setOpen\(true\);/);
  assert.match(section, /if \(!open \|\| !pending\.current\) return;/);
  const css = await readFile(new URL('../app/admin/studio.css', import.meta.url), 'utf8');
  assert.match(css, /\.dash \.dash-sec\{min-width:0\}/);
  assert.match(main, /const pickNote = picked \? `Showing \$\{project\?\.name \?\? "Overview \(all projects\)"\}\.` : "";/);
  assert.ok(!main.includes('setPickNote'), 'no stored note that Back could leave behind');
});

test('#269 sync: the header names the oldest source and flags a refresh nobody has run', () => {
  // One source two days old: the header says so even though the last tick was two minutes ago.
  assert.match(refreshStatus(snapshot(), now).text, /1 source needs attention · oldest data Mar 9, 4:15 AM$/);
  assert.equal(refreshStatus(snapshot(), now).overdue, false, 'two minutes old is current');
  const late = refreshStatus(snapshot(), new Date('2026-03-11T17:30:00Z'));
  assert.equal(late.overdue, true);
  assert.match(late.text, /^Refreshed Mar 11, 9:58 AM · no refresh since \(3 h old\)/);
  const healthy = snapshot();
  healthy.sections.mail = { value: { followUpCount: 0 }, updatedAt: '2026-03-11T13:57:00Z', error: null };
  assert.equal(refreshStatus(healthy, now).text, 'Refreshed Mar 11, 9:58 AM · all sources current');
  assert.doesNotMatch(refreshStatus(healthy, new Date('2026-03-12T14:00:00Z')).text, /all sources current/, 'an overdue snapshot is never called current');
});

test('#269 sync: the page reloads on a timer and on focus, offers Refresh now, and the cron logs incomplete runs', async () => {
  const component = await readFile(new URL('../components/owner-dashboard.tsx', import.meta.url), 'utf8');
  assert.match(component, /window\.setInterval\(\(\) => \{ if \(document\.visibilityState === "visible"\) load\(\); \}, RELOAD_MS\)/);
  assert.match(component, /addEventListener\("visibilitychange", onVisible\)/);
  assert.match(component, /removeEventListener\("visibilitychange", onVisible\)/, 'the listener is removed on unmount');
  assert.match(component, />\{refreshing \? "Refreshing…" : "Refresh now"\}<\/Button>/);
  assert.match(component, /if \(loaded\.current\) setReloadError/, 'a failed reload keeps the data on screen');
  const worker = await readFile(new URL('../build/sites-worker.ts', import.meta.url), 'utf8');
  assert.match(worker, /Owner dashboard: refresh incomplete/);
  assert.match(worker, /Owner dashboard: refresh failed/);
});

test('#269 leads: open Messenger conversations are read live; a missing or failing database is never a zero', async () => {
  const rows = [
    { name: 'Riley Stone', topic: 'New website', created_at: '2026-03-11T12:00:00Z', conversation_status: 'new', waiting_since: '2026-03-11T12:00:00Z' },
    { name: 'Jordan Vale', topic: 'Care plan', created_at: '2026-03-10T09:00:00Z', conversation_status: 'triaged', waiting_since: '2026-03-08T16:30:00Z' },
  ];
  const db = (results) => ({ prepare: (sql) => ({ all: async () => { assert.match(sql, /conversation_status IN \('new', 'triaged'\)/); if (!results) throw new Error('D1 down'); return { results }; } }) });
  const env = { BUCKET: new Bucket({ [SNAPSHOT_KEY]: JSON.stringify(sample()) }), INQUIRIES_DB: db(rows) };
  const { leads } = await (await ownerDashboardRequest(new Request(site + OWNER_DASHBOARD_API, { headers: owner }), env, now)).json();
  assert.deepEqual(leads, { updatedAt: now.toISOString(), error: null, value: {
    newCount: 1, waitingCount: 1, waitingSince: '2026-03-08T16:30:00Z', sourceUrl: '/admin/inbox',
    conversations: [{ name: 'Riley Stone', topic: 'New website', at: '2026-03-11T12:00:00Z', status: 'New' }, { name: 'Jordan Vale', topic: 'Care plan', at: '2026-03-10T09:00:00Z', status: 'Needs reply' }],
  } });
  assert.equal(leadsSummary(leads), '1 new · 1 waiting');
  assert.deepEqual(todayItems(snapshot(), now, leads).find((item) => /lead/.test(item.text)), { text: '1 new lead', tone: 'warn', url: '/admin/inbox' });

  const failed = (await (await ownerDashboardRequest(new Request(site + OWNER_DASHBOARD_API, { headers: owner }), { ...env, INQUIRIES_DB: db(null) }, now)).json()).leads;
  assert.deepEqual(failed, { value: null, updatedAt: null, error: 'The Messenger database could not be read.' });
  assert.equal(leadsSummary(failed), 'Count unavailable');
  assert.equal(leadsSummary(leadsSection(null)), 'Count unavailable', 'no database is not "None open"');
  assert.equal(leadsSummary({ value: { newCount: 0, waitingCount: 0 }, updatedAt: null, error: null }), 'None open');
  assert.ok(!todayItems(snapshot(), now, failed).some((item) => /lead/.test(item.text)));
  assert.equal((await ownerDashboardRequest(new Request(site + OWNER_DASHBOARD_API, { headers: other }), env, now)).status, 403, 'leads stay owner-only');
});

test('#269 answers: the activity grid, week comparison, requests and task status come from saved data', () => {
  const data = snapshot();
  // Four weeks, Sunday 15 Feb to Saturday 14 Mar 2026; days after "today" (11 Mar) are null.
  const start = Date.parse('2026-02-15T12:00:00Z');
  const busy = { '2026-03-10': 4, '2026-03-09': 1, '2026-03-02': 2, '2026-02-20': 1 };
  data.sections.activity.value.days = Array.from({ length: 28 }, (_, index) => {
    const date = new Date(start + index * 86_400_000).toISOString().slice(0, 10);
    return { date, count: date > '2026-03-11' ? null : busy[date] ?? 0 };
  });
  const grid = activityGrid(data);
  assert.equal(grid.weeks.length, 4);
  assert.ok(grid.weeks.every((week) => week.length === 7));
  assert.deepEqual(grid.weeks[3].map((day) => day.level), [0, 1, 4, 0, 0, 0, 0], 'levels are relative to the busiest day');
  assert.deepEqual(grid.weeks[3].slice(4).map((day) => day.count), [null, null, null], 'future days are not zeros');
  assert.equal(grid.summary, '8 items on 4 of 25 days over 4 weeks; busiest day Mar 10 with 4');
  assert.deepEqual(weekTrend(data, now), { thisWeek: 5, lastWeek: 2, text: '5 in the last 7 days · 2 the week before (up 3)' });
  assert.equal(activityGrid(snapshot()), null, 'no saved daily counts shows no grid');
  assert.equal(weekTrend(snapshot(), now), null);

  assert.equal(requestsText({ requests: 5120 }), '5,120 requests in 24 h');
  assert.equal(requestsText({ requests: 1 }), '1 request in 24 h');
  assert.equal(requestsText({}), '', 'a site without Worker analytics shows no request count');

  data.sections.tasks.value.tasks[0].status = 'In progress';
  const [first, , event] = nextUpRows(data, now);
  assert.equal(first.status, 'In progress');
  assert.equal(event.status, '', 'calendar events carry no status');
});

test('#375: the overview scrolls as one page; the one-screen columns are gone', async () => {
  const component = await readFile(new URL('../components/owner-dashboard.tsx', import.meta.url), 'utf8');
  const css = await readFile(new URL('../app/admin/studio.css', import.meta.url), 'utf8');
  assert.doesNotMatch(component, /dash-fit|className="dash-aside"/, 'no fixed-height columns');
  assert.doesNotMatch(css, /\.dash-fit\{/, 'no one-screen styles left behind');
  assert.match(component, /dash-hours-cols/, 'Hours per project keeps the 8-week chart');
});

test('#304: a Time Log section saved empty reads "Not set up" in Device sync, not "Not read yet"', async () => {
  const component = await readFile(new URL('../components/owner-dashboard.tsx', import.meta.url), 'utf8');
  assert.match(component, /\{timeLog\.error \? "Unavailable" : timeLog\.updatedAt \? "Not set up" : "Not read yet"\}/);
  assert.match(component, /const issues = [^;]*\(logTone && logTone !== "ok" \? 1 : 0\)/, 'no reading, no tone, so the chip does not count it');
});

test('#375: the dashboard adds no window resize listener now that it scrolls as one page', async () => {
  const component = await readFile(new URL('../components/owner-dashboard.tsx', import.meta.url), 'utf8');
  assert.equal(component.match(/addEventListener\("resize"/g), null);
});

test('#298: each week of the Hours chart shows its hours on hover and keyboard focus', async () => {
  const component = await readFile(new URL('../components/owner-dashboard.tsx', import.meta.url), 'utf8');
  const css = await readFile(new URL('../app/admin/studio.css', import.meta.url), 'utf8');
  assert.match(component, /<li key=\{row\.week\} tabIndex=\{0\}>/, 'every week takes focus');
  assert.match(component, /className="dash-hours-tip" aria-hidden="true">Week of \{dateText\(row\.week\)\}: \{row\.hours\} h</);
  assert.match(component, /Total hours per week · last \{devWeeks\.length\} weeks/, 'a visible caption says what the bars are');
  assert.match(css, /\.dash-hours-cols li:is\(:hover,:focus-visible\) \.dash-hours-tip\{opacity:1\}/);
});

test('#336 Site health: cron status lines, red at the limit', () => {
  const cloud = (crons) => ({ value: { crons }, updatedAt: null, error: null });
  const worker = (name, count) => ({ name, crons: Array.from({ length: count }, () => '* * * * *') });
  assert.deepEqual(cronLines(cloud([{ label: 'A', used: 3, limit: 5, pending: 0, workers: [worker('site', 2), worker('api', 1)], note: null }])),
    [{ label: 'A', text: 'Crons 3 of 5', tone: '', detail: 'site: 2 · api: 1' }]);
  assert.equal(cronLines(cloud([{ label: 'A', used: 5, limit: 5, pending: 0, workers: [], note: null }]))[0].tone, 'bad', 'at the limit');
  assert.equal(cronLines(cloud([{ label: 'A', used: 6, limit: 5, pending: 0, workers: [], note: null }]))[0].tone, 'bad', 'over the limit');
  assert.deepEqual(cronLines(cloud([{ label: 'A', used: 2, limit: 5, pending: 3, workers: [worker('site', 2)], note: null }]))[0],
    { label: 'A', text: 'Crons 2+ of 5', tone: '', detail: 'site: 2 · 3 Workers not read yet' });
  assert.deepEqual(cronLines(cloud([{ label: 'A', used: null, limit: 5, pending: 0, workers: [], note: 'Cron usage unavailable' }]))[0],
    { label: 'A', text: 'Cron usage unavailable', tone: 'quiet', detail: '' });
  assert.deepEqual(cronLines(cloud([{ label: 'A', used: 0, limit: 5, pending: 0, workers: [], note: null }]))[0].detail, 'No Cron Triggers');
  assert.deepEqual(cronLines({ value: { sites: [] }, updatedAt: null, error: null }), [], 'snapshots from before #336 show no cron line');
});

test('#336 Cron Triggers sit on Hosted projects now that Site health is gone (#470)', async () => {
  const component = await readFile(new URL('../components/owner-dashboard.tsx', import.meta.url), 'utf8');
  const panel = component.slice(component.indexOf('<Panel id="dash-hosted"'), component.indexOf('</Panel>', component.indexOf('<Panel id="dash-hosted"')));
  assert.match(panel, /<details className="dash-crons">\s*<summary>\s*<span className="dash-crons-label">Cron Triggers<\/span>/, 'a labelled Cron Triggers group, with the per-Worker breakdown behind a disclosure');
  assert.match(panel, /\{line\.detail \|\| line\.text\}/, 'an account with no Worker detail repeats its status instead of an empty line');
  assert.ok(!component.includes('useReducedMotion'), 'nothing animates on its own any more');
});

test('#339 dashboard density: phones stay one column, targets keep their size, panel regions are named by the title alone', async () => {
  const css = await readFile(new URL('../app/admin/studio.css', import.meta.url), 'utf8');
  const density = css.slice(css.indexOf('/* Dashboard density (#339)'));
  assert.match(density, /@media \(min-width:1280px\)\{\.studio-main \.ws-grid\.dash-layout\{grid-template-columns:minmax\(0,1fr\) minmax\(260px,320px\)\}\}/, 'the narrow side column only applies where the aside sits beside the main column');
  assert.doesNotMatch(density.replace(/@media \(min-width:1280px\)\{[^}]*\}\}/, ''), /dash-layout\{[^}]*grid-template-columns/, 'no unconditional two-column rule');
  assert.match(density, /@media \(pointer:fine\)\{\.studio-main \.dash-filter\{min-height:36px\}\}/, 'the filter keeps its 36px mouse size');
  assert.match(density, /\.studio-main \.dash-crons summary\{min-height:24px\}/);
  assert.match(density, /\.dash-panel h2 \.dash-title-link\{display:inline-flex;align-items:center;min-height:24px\}/, 'title links are 24px targets');
  assert.match(density, /\.studio-main \.dash-item-title\{font-size:13\.5px;line-height:24px\}/);
  assert.match(density, /\.studio-main \.dash-meta\{gap:4px 8px;font-size:13px\}/, '13px floor for reading text');
  const component = await readFile(new URL('../components/owner-dashboard.tsx', import.meta.url), 'utf8');
  assert.match(component, /aria-labelledby=\{`\$\{id\}-title`\}/);
  assert.equal((component.match(/<span id=\{`\$\{id\}-title`\}>\{title\}<\/span>/g) ?? []).length, 2, 'linked and plain titles both carry the region name');
});

test('#343 Hosted: an unreadable Cloudflare account is named by its site or label, never its id, with the fix', async () => {
  const { hostedAccountNote } = await import('../lib/owner-dashboard.ts');
  assert.equal(hostedAccountNote('www.example-client.test', 'Source API returned HTTP 403'),
    'The Cloudflare account behind www.example-client.test refused access, so its projects are missing below. To fix it, give the dashboard’s Cloudflare token Workers Scripts Read and Pages Read on that account.');
  assert.match(hostedAccountNote('Default account', 'Source API returned HTTP 500'), /^The Cloudflare account “Default account” couldn’t be read, so its projects are missing below\./);
});

test('#343 Hosted: a missing account turns the summary chip amber', async () => {
  const component = await readFile(new URL('../components/owner-dashboard.tsx', import.meta.url), 'utf8');
  // #468: the account errors are read through the typed Hosted getter.
  assert.match(component, /summaryTone=\{hosted\.error \|\| hostedData\.accountErrors\.length \|\| /);
});

test('source cards use the status key words (#375)', () => {
  const sources = sourceStatuses(snapshot(), now);
  const byId = Object.fromEntries(sources.map((s) => [s.id, s]));
  assert.equal(sources.length, 13);
  for (const s of sources) assert.ok(['ok', 'warn', 'bad', 'quiet'].includes(s.tone));
  assert.deepEqual([byId.tasks.tone, byId.tasks.word], ['bad', 'Broken'], 'an overdue task makes Tasks broken');
  assert.equal(sourceStatuses(null, now).every((s) => s.tone === 'quiet' && s.word === 'Not connected'), true, 'no snapshot: nothing connected');
});

test('the short answer counts broken and waiting items (#375)', () => {
  assert.equal(shortAnswer([]), 'Nothing needs you right now. Everything below is for reference.');
  assert.equal(shortAnswer([{ tone: 'bad' }, { tone: 'warn' }, { tone: 'warn' }, { tone: 'ok' }]), "1 thing is broken and 2 things need your step. They're listed first, most urgent at the top.");
});

test('the dashboard uses the GemsForge UI dashboard parts (#430)', async () => {
  const component = await readFile(new URL('../components/owner-dashboard.tsx', import.meta.url), 'utf8');
  const next = await readFile(new URL('../components/studio-next-actions.tsx', import.meta.url), 'utf8');
  for (const part of ['SectionHeading', 'StatTile', 'StatusCard', 'StatusPill', 'TimeBadge']) assert.match(component, new RegExp(`<${part}\\b`), `${part} renders on the dashboard`);
  assert.match(component, /<KitStatusKey labels=\{labels\}/, 'the status key is the library StatusKey with the page words');
  assert.match(component, /const KIT_STATUS: Record<Tone, DashStatus \| null> = \{ ok: "ok", warn: "watch", bad: "broken", quiet: null \}/);
  assert.doesNotMatch(component, /className="dash-sec-head"|className=\{`dash-step dash-step-|dash-kpi-value|dash-key-item/, 'local copies are gone');
  assert.match(next, /<SectionHeading id="studio-attention-heading"/);
});

test('Site errors names unread Workers and a stale source is not "Fine" (#213)', () => {
  const at = '2026-03-09T08:00:00Z';
  const card = kpiCards({ sections: { cloudflare: { value: { errorCount: 8, downCount: 0, errorSitesUnread: 1 }, updatedAt: at, error: null } }, refreshedAt: at }, new Date('2026-03-09T12:00:00Z')).find((c) => c.id === 'site-errors');
  assert.equal(card.value, 8, 'measured Worker errors show even when one Worker was not read');
  assert.match(card.detail, /1 Worker not read/);
  const stale = [{ section: 'tasks', stale: true, at: '2024-11-28T16:14:00Z', days: 749 }];
  const tasks = sourceStatuses({ sections: { tasks: { value: { dueCount: 0, overdueCount: 0 }, updatedAt: at, error: null } }, refreshedAt: at }, new Date('2026-03-09T12:00:00Z'), stale).find((s) => s.id === 'tasks');
  assert.deepEqual([tasks.tone, tasks.word], ['warn', 'Needs you']);
  assert.match(tasks.note, /749 days old/);
});

test('no dashboard section shares its landmark name with a panel inside it (#477)', async () => {
  const component = await readFile(new URL('../components/owner-dashboard.tsx', import.meta.url), 'utf8');
  const sections = [...component.matchAll(/<KitSection [^>]*title="([^"]+)"/g)].map((m) => m[1]);
  const panels = [...component.matchAll(/<Panel [^>]*title="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(sections.includes('Dev engine') && sections.includes('Releases and hours'));
  assert.deepEqual(sections.filter((title) => panels.includes(title)), []);
});

test('dashboard sections fold only on phones (#502)', async () => {
  const { sectionShown } = await import('../lib/owner-dashboard.ts');
  assert.equal(sectionShown(false, false), true);
  assert.equal(sectionShown(false, true), true);
  assert.equal(sectionShown(true, false), false);
  assert.equal(sectionShown(true, true), true);
});
