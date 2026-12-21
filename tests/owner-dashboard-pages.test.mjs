import assert from 'node:assert/strict';
import test from 'node:test';
import { DASHBOARD_PICKER, DASHBOARD_REPOS, GOOGLE_SECTIONS, MISSING_SOURCES, chainBreaks, googleSites, inProgressStories, lastDays, mergedSince, mergesPerDay, deliveryStories, openPulls, plannedStories,
  projectSections, projectShortAnswer, projectToday, releasesWaiting, rulesCoverage, staleWork, unreadRepos, urgentFirst } from '../lib/owner-dashboard-pages.ts';
import { PROJECT_DASHBOARDS, ownerReleaseActions, projectDashboard } from '../lib/owner-dashboard-projects.ts';
import { isReleaseTitle } from '../lib/owner-dashboard-workspace.ts';

// Synthetic data only: example repositories, titles and URLs.
const now = new Date('2026-12-17T17:00:00Z');
const at = '2026-12-17T16:00:00Z';
const part = (value, error = null) => ({ value, updatedAt: at, error });
const story = (title, labels, when = at) => ({ title, url: `https://github.com/example/${encodeURIComponent(title)}`, at: when, labels });
const repoRow = (repo, extra = {}) => ({ repo, at, openIssues: 0, closedIssues: 0, openPulls: 0, issues: [], pulls: [], ...extra });

test('#470 the picker lists Overview, then the nine project pages in the owner\'s order', () => {
  assert.deepEqual(DASHBOARD_PICKER[0], { value: '', label: 'Overview (all projects)' });
  assert.deepEqual(DASHBOARD_PICKER.slice(1).map((option) => option.value), PROJECT_DASHBOARDS.map((project) => project.slug));
  assert.equal(DASHBOARD_PICKER.length, 10);
  assert.equal(new Set(DASHBOARD_REPOS).size, DASHBOARD_REPOS.length, 'each repository is read once');
});

test('#470 a pick with no source names what it needs and never carries a number', () => {
  for (const [key, item] of Object.entries(MISSING_SOURCES)) {
    assert.ok(item.title && item.source && item.need.startsWith('Needs '), `${key} says what it needs`);
    assert.doesNotMatch(item.need, /\d+ (?:threads|files|messages)/, `${key} has no sample count`);
  }
  // #511 connected the last five picks, so the list is empty until a new pick is added.
  assert.deepEqual(Object.keys(MISSING_SOURCES), []);
});

test('#470 stories: in progress, planned next and stale work come from the saved labels', () => {
  const repo = projectDashboard('portfolio').githubRepos[0];
  const saved = { errors: {}, repos: { [repo]: repoRow(repo, { openIssues: 4, issues: [
    story('Build it', ['in progress']), story('Next one', ['ready']),
    story('Old finished', ['qa'], '2026-11-20T12:00:00Z'), story('Old idea', ['backlog'], '2026-11-01T12:00:00Z'),
  ] }) } };
  const stories = deliveryStories(saved, [repo]);
  assert.deepEqual(inProgressStories(stories).map((row) => row.title), ['Build it', 'Old finished'], 'QA counts as started');
  assert.deepEqual(plannedStories(stories).map((row) => row.title), ['Next one', 'Old idea']);
  const stale = staleWork(stories, now);
  assert.deepEqual([stale.count, stale.finished.map((row) => row.title), stale.notStarted.map((row) => row.title)], [2, ['Old finished'], ['Old idea']]);
});

test('#470 merges per day count Eastern days and say when the list is partial', () => {
  const repo = projectDashboard('portfolio').githubRepos[0];
  const repos = Object.fromEntries(DASHBOARD_REPOS.map((name) => [name, repoRow(name)]));
  const merges = [{ repo, at: '2026-12-17T15:00:00Z', url: 'https://github.com/example/1', title: 'One' }, { repo, at: '2026-12-16T02:00:00Z', url: 'https://github.com/example/2', title: 'Two' }];
  const result = mergesPerDay({ errors: {}, repos, merges }, now);
  assert.equal(result.known, true);
  assert.equal(result.days.length, 7);
  assert.deepEqual(result.days.slice(-3).map((row) => [row.day, row.count]), [['2026-12-15', 1], ['2026-12-16', 0], ['2026-12-17', 1]], 'a 02:00 UTC merge counts on the Eastern day before');
  // A partial repository is left out and named, never counted as low bars (QA on #470).
  const partial = mergesPerDay({ errors: {}, repos, merges, partialMerges: [repo] }, now);
  assert.deepEqual([partial.known, partial.missing, partial.total], [true, [repo], 0]);
  assert.equal(mergesPerDay({ errors: {}, repos, merges, partialMerges: [repo] }, now, [repo]).known, false, 'a page whose only repository is partial counts nothing');
  assert.equal(mergesPerDay(null, now).known, false, 'no saved merges is not a zero');
  assert.deepEqual(mergedSince({ errors: {}, repos, merges }), { count: 2, since: '2026-12-15', missing: [] });
  assert.deepEqual(mergedSince({ errors: {}, repos, merges: [] }), { count: 0, since: null, missing: [] }, 'an empty list has no start day, never "Time unknown"');
  assert.equal(mergedSince({ errors: {}, repos }), null);
  assert.equal(openPulls({ errors: {}, repos: { [repo]: repoRow(repo, { openPulls: 3, pulls: [] }) } }, [repo]), null, 'a cut-off pull list is null, not empty');
});

test('#470 the seven days step by calendar day, so a daylight saving change never drops one (QA on #470)', () => {
  // 00:30 Eastern on 15 Mar 2027, the day after clocks go forward: 24 hours back is still 13 Mar in Eastern time.
  assert.deepEqual(lastDays(new Date('2027-03-15T04:30:00Z')), ['2027-03-09', '2027-03-10', '2027-03-11', '2027-03-12', '2027-03-13', '2027-03-14', '2027-03-15']);
  assert.deepEqual(lastDays(new Date('2027-01-01T12:00:00Z'), 3), ['2026-12-30', '2026-12-31', '2027-01-01']);
});

test('#470 release PRs are found by today\'s names: chore/<KEY>-<issue>-release-<date> and "KEY-123 release" (QA on #470)', () => {
  assert.equal(isReleaseTitle('chore(ci): PORT-505 release staging to main'), true);
  assert.equal(isReleaseTitle('chore(ci): #366 release staging to production'), true, 'the older form still counts');
  assert.equal(isReleaseTitle('chore(ci): PORT-42 update release documentation'), false);
  assert.equal(isReleaseTitle('chore(ci): PORT- release staging to main'), false, 'no issue number, no release PR');
  const project = projectDashboard('portfolio');
  const repo = project.githubRepos[0];
  const pull = (head) => ({ title: 'Release', url: `https://github.com/example/${head}`, head, base: project.releaseLanes.production, draft: false });
  const saved = { errors: {}, repos: { [repo]: repoRow(repo, { openPulls: 3, pulls: [pull('chore/PORT-505-release-2026-12-18'), pull('chore/64-release-2026-12-17'), pull('chore/PORT-505-docs')] }) } };
  assert.deepEqual(ownerReleaseActions(project, saved).map((row) => row.head), ['chore/PORT-505-release-2026-12-18', 'chore/64-release-2026-12-17']);
});

test('#470 where the chain breaks: refused access is yours, a failed read is an agent\'s, a budget skip fixes itself', () => {
  const repo = projectDashboard('devwiki').githubRepos[0];
  const snapshot = { refreshedAt: at, sections: {
    projects: part(null, 'Notion HTTP 401 Unauthorized'),
    calendar: part({ events: [] }, 'Calendar request timed out'),
    projectDelivery: part({ errors: { [repo]: 'Skipped: the request budget for this run is used up.', 'GemsForge/ui': 'GitHub HTTP 404' }, repos: {} }),
  } };
  const breaks = chainBreaks(snapshot, now);
  const by = (id) => breaks.find((row) => row.id === id);
  assert.deepEqual(by('refused-Notion projects').who, { tone: 'you', text: 'update the setting named here' });
  assert.equal(by('source-projects'), undefined, 'a refused source is listed once, with its setting');
  assert.deepEqual([by('source-calendar').who.tone, by('source-calendar').tone], ['agent', 'warn']);
  assert.deepEqual([by(`delivery-${repo}`).who.text, by(`delivery-${repo}`).tone], ['reads it on the next refresh', 'warn']);
  assert.match(by('delivery-GemsForge/ui').who.text, /GITHUB_TOKEN_GEMSFORGE or GITHUB_TOKEN/);
  assert.deepEqual(chainBreaks(snapshot, now, [repo]).map((row) => row.id), [`delivery-${repo}`], 'a project page lists only its own repositories');
  assert.deepEqual(chainBreaks(null, now), []);
  // The Google page owns the Google sources (QA on #470): a refused Gmail is yours, a failed Drive read an agent's.
  const google = { refreshedAt: at, sections: { mail: part({ followUpCount: 2 }, 'Gmail HTTP 401 Unauthorized'), drive: part({ files: [] }, 'Drive request timed out'), projects: part(null, 'Notion HTTP 401 Unauthorized') } };
  const googleBreaks = chainBreaks(google, now, [], projectSections(projectDashboard('google')));
  assert.deepEqual(googleBreaks.map((row) => [row.id, row.who.tone]), [['refused-Gmail', 'you'], ['source-drive', 'agent']]);
  assert.equal(googleBreaks[0].url, '/admin/dashboard#dash-limits-heading', 'points at the Overview\'s Limits card');
  assert.deepEqual(projectSections(projectDashboard('google')).slice(0, GOOGLE_SECTIONS.length), [...GOOGLE_SECTIONS]);
  assert.ok(PROJECT_DASHBOARDS.every((project) => projectSections(project).includes('mail')), 'every page shows Mail to answer, so a Gmail break shows on every page');
  assert.deepEqual(chainBreaks(google, now, [], projectSections(projectDashboard('manual'))).map((row) => row.id), ['refused-Gmail']);
  assert.deepEqual(chainBreaks(google, now, []), [], 'no sections, no source breaks');
});

test('#470 shared rules: coverage per project and a behind repository is a break', () => {
  const repo = projectDashboard('tax').githubRepos[0];
  const branch = (version) => ({ state: 'installed', version });
  const rules = part({ reference: '0.23.0', referenceAt: at, referenceError: null, owners: {}, repos: [{ name: repo, production: 'master', staging: branch('0.23.0'), live: branch('0.21.0'), installPr: null, checkedAt: at }] });
  const snapshot = { refreshedAt: at, sections: { sharedRules: rules } };
  assert.deepEqual(rulesCoverage(snapshot, [repo]), { reference: '0.23.0', current: 0, total: 1, unlisted: [], rows: rules.value.repos });
  assert.deepEqual(rulesCoverage(snapshot, ['example/unlisted']), { reference: '0.23.0', current: 0, total: 0, unlisted: ['example/unlisted'], rows: [] }, 'an unlisted repository is never "0 of 1"');
  const [row] = chainBreaks(snapshot, now, [repo]);
  assert.equal(row.id, `rules-${repo}`);
  assert.deepEqual(row.who, { tone: 'agent', text: 'runs the platform installer' });
  assert.equal(rulesCoverage({ refreshedAt: at, sections: {} }, [repo]), null, 'unread rules are not "0 of 1"');
});

test('#470 project Today: only its repositories, most urgent first; short answer counts releases and planned stories', () => {
  const project = projectDashboard('aura-logbook');
  const repo = project.githubRepos[0];
  const release = { title: 'Release the logbook', url: 'https://github.com/example/release/1', head: 'chore/64-release-2026-12-17', base: 'master', draft: false };
  const snapshot = { refreshedAt: at, sections: {
    projectDelivery: part({ errors: {}, repos: { [repo]: repoRow(repo, { openPulls: 1, pulls: [release], openIssues: 1, issues: [story('Plan it', ['future'])] }) } }),
    ownerWaits: part({ items: [
      { kind: 'release', repo, number: 1, title: release.title, url: release.url },
      { kind: 'review', repo, number: 2, title: 'Review the form', url: 'https://github.com/example/pull/2' },
      { kind: 'review', repo: 'example/other', number: 3, title: 'Not this project', url: 'https://github.com/example/pull/3' },
    ] }),
  } };
  assert.deepEqual(projectToday(snapshot, project).map((item) => item.text), ['Release waits on your yes: Release the logbook', 'Review requested: Review the form']);
  assert.equal(projectShortAnswer(snapshot, project), '1 release waits on your yes; 1 story is planned next.');
  assert.equal(projectShortAnswer(null, project), 'Waiting for the first project refresh.');
  assert.match(projectShortAnswer(snapshot, projectDashboard('manual')), /no repository or data source/);
  assert.equal(releasesWaiting(snapshot), 1);
  // A repository with no saved record (QA on #470): unknown, never "nothing waits" or "0 planned".
  const unread = { refreshedAt: at, sections: { projectDelivery: part({ errors: {}, repos: {} }) } };
  assert.deepEqual(unreadRepos({ errors: {}, repos: {} }, [repo]), [repo]);
  assert.match(projectShortAnswer(unread, project), /^GitHub has not read this project's repository yet/);
  const refused = { refreshedAt: at, sections: { projectDelivery: part({ errors: { [repo]: 'GitHub HTTP 404' }, repos: {} }) } };
  assert.equal(projectShortAnswer(refused, project), "GitHub could not read this project's repository; where the chain breaks says what to fix.", 'a failed read is never promised to fix itself');
  assert.deepEqual(projectToday(unread, project).map((item) => [item.tone, item.text]), [['quiet', `${repo} is not read yet; it is read on a later refresh`]]);
  const two = { ...project, githubRepos: [repo, 'example/second'] };
  const half = { refreshedAt: at, sections: { projectDelivery: part({ errors: {}, repos: { [repo]: repoRow(repo) } }) } };
  assert.equal(projectShortAnswer(half, two), 'No release waits on you; 0 stories are planned next; 1 of 2 repositories not read yet.');
  assert.equal(releasesWaiting({ refreshedAt: at, sections: {} }), null);
});

test('#470 urgent first keeps Broken, Needs you, Not connected, then the rest; Google Sites is counted, never guessed', () => {
  const items = [{ text: 'a', tone: 'ok' }, { text: 'b', tone: 'warn' }, { text: 'c', tone: 'quiet' }, { text: 'd', tone: 'bad' }, { text: 'e', tone: 'warn' }];
  assert.deepEqual(urgentFirst(items).map((item) => item.text), ['d', 'b', 'e', 'c', 'a']);
  assert.equal(googleSites({ refreshedAt: at, sections: {} }), null);
  assert.equal(googleSites({ refreshedAt: at, sections: { hosted: part({ projects: [{ name: 'Site', host: 'google-sites' }, { name: 'Worker', host: 'cloudflare' }] }) } }), 1);
});
