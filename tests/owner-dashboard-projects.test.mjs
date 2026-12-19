import assert from 'node:assert/strict';
import test from 'node:test';
import { PROJECT_DASHBOARDS, projectDashboard, projectDashboardHref, ownerReleaseActions, completeProjectMetric, projectLogo, orderStages } from '../lib/owner-dashboard-projects.ts';

test('project bookmarks round trip only to configured project views', () => {
  assert.equal(projectDashboardHref(), '/admin/dashboard');
  for (const c of PROJECT_DASHBOARDS) assert.equal(projectDashboard(new URL(projectDashboardHref(c.slug), 'https://example.test').searchParams.get('project')), c);
  assert.equal(projectDashboard('unknown'), undefined);
});

test('#470 the picker reaches nine project pages; old bookmarks, aliases and Overview still resolve', () => {
  assert.deepEqual(PROJECT_DASHBOARDS.map((c) => c.slug), ['portfolio', 'devwiki', 'aura-logbook', 'tax', 'engine', 'ui-library', 'google', 'gemlife', 'manual']);
  assert.equal(new Set(PROJECT_DASHBOARDS.flatMap((c) => [c.slug, ...(c.aliases ?? [])])).size, PROJECT_DASHBOARDS.length + 2, 'slugs and aliases never collide');
  assert.equal(projectDashboard('aura-logbook').slug, 'aura-logbook', 'the #364 bookmark keeps working');
  assert.equal(projectDashboard('aura'), projectDashboard('aura-logbook'));
  assert.equal(projectDashboard('UI'), projectDashboard('ui-library'), 'aliases ignore case');
  for (const value of ['overview', '', null, 'gemlife-data']) assert.equal(projectDashboard(value), undefined, `${value} falls back to Overview`);
  assert.equal(projectDashboard('google').googleWorkspace, true);
  assert.deepEqual(projectDashboard('manual').githubRepos, [], 'no repository: its GitHub parts read Not connected');
  assert.deepEqual(projectDashboard('portfolio').releaseLanes, { staging: 'staging', production: 'main' });
});

test('business and other-repository releases do not leak into project owner actions', () => {
  const c = projectDashboard('aura-logbook'), repo = c.githubRepos[0], x = {title:'Review this release',url:'https://example.test/pr/1',head:'chore/64-release-2026-12-13',base:'master',draft:false};
  const snapshot = {errors:{},repos:{ [repo]:{ openIssues:0, openPulls:2,pulls:[x,{...x,base:'staging'}]}, 'other/repo':{pulls:[x]} }};
  assert.deepEqual(ownerReleaseActions(c,snapshot), [x]);
  assert.equal(completeProjectMetric(c,snapshot,'openIssues'),0);
  assert.equal(completeProjectMetric(c,{...snapshot,errors:{[repo]:'Unreadable'}},'openIssues'),null);
  assert.equal(completeProjectMetric(c,null,'openIssues'),null);
});

test('project delivery keeps failed repository details visibly stale and reaches every repository, oldest read first (#470)', async () => {
  const { readProjectDelivery, deliveryReadOrder } = await import('../lib/owner-dashboard-project-delivery.ts');
  const { Budget } = await import('../lib/owner-dashboard-sources.ts');
  const order = deliveryReadOrder().map((row) => row.repo);
  assert.deepEqual(order, [...new Set(PROJECT_DASHBOARDS.flatMap((c) => c.githubRepos))], 'one read per repository, in picker order');
  const repo = order[0];
  const seen = [];
  const mock = async (url, init) => {
    assert.equal(init.method, 'POST');
    assert.equal(url, 'https://api.github.com/graphql');
    const { variables } = JSON.parse(init.body);
    seen.push(variables.repo);
    if (variables.repo === 'platform') return new Response('{}', { status: 503 });
    return Response.json({ data:{ repository:{
      staging:{name:'staging'},production:{name:'master'},done:{totalCount:9},
      stories:{totalCount:100,nodes:[]}, pulls:{totalCount:0,nodes:[]}
    } } });
  };
  const result = await readProjectDelivery(mock, new Budget(5), {GITHUB_TOKEN:'test'}, new Date('2026-12-13T16:00:00Z'));
  assert.equal(result.repos[repo].openIssues, 100);
  assert.equal(result.repos[repo].issues.length, 0);
  assert.match(result.errors['GemsForge/platform'], /could not refresh/i);
  assert.deepEqual(seen, order.slice(0, 5).map((name) => name.split('/')[1]), 'the budget stops the run after five requests');
  for (const name of order.slice(5)) assert.match(result.errors[name], /request budget/, `${name} waits for the next tick`);
  const next = deliveryReadOrder(result).map((row) => row.repo);
  assert.deepEqual(next.slice(0, 3), ['GemsForge/platform', ...order.slice(5)], 'the next tick starts with the repositories it has not read');
  const later = await readProjectDelivery(mock, new Budget(5), {GITHUB_TOKEN:'test'}, new Date('2026-12-13T16:25:00Z'), result);
  assert.equal(later.repos[order[5]].openIssues, 100, 'a repository the first tick missed is read on the next');
  assert.equal(later.repos[order[2]].at, '2026-12-13T16:00:00.000Z', 'a repository not reached this tick keeps its last record');
});

test('#377 each project gets its own logo: GemsForge for its projects, Aura Logbook and Capital Tax Pros their own', () => {
  for (const name of ['Professional Portfolio', 'GemsForge API', 'DevWiki', 'Dev Wiki', 'UI library']) assert.equal(projectLogo(name).key, 'gemsforge', name);
  assert.equal(projectLogo('GemsForge API').src, '/assets/gemsforge-logo.png');
  assert.deepEqual([projectLogo('Aura Logbook').key, projectLogo('Aura Logbook').src], ['aura-logbook', '/assets/auralogbook-tour/aura-logbook-approved.webp']);
  assert.deepEqual([projectLogo('Capital Tax Pros').key, projectLogo('Capital Tax Pros').src, projectLogo('CapitalTax client platform').mark], ['capital-tax-pros', '/assets/project-logos/capital-tax-pros.png', 'CTP']);
});

test('#377 every lane lists its stages in one order, whatever order the board sent', () => {
  const names = (rows) => orderStages(rows).map(([name]) => name);
  assert.deepEqual(names([['Done', 9], ['In review', 1], ['Backlog', 3], ['In progress', 2]]), ['Backlog', 'In progress', 'In review', 'Done']);
  assert.deepEqual(names([['In review', 1], ['Backlog', 3], ['Done', 9]]), ['Backlog', 'In review', 'Done']);
  assert.deepEqual(names([['Done', 1], ['To do', 4], ['Ready', 2]]), ['To do', 'Ready', 'Done']);
  assert.deepEqual(names([['Done', 1], ['Blocked', 2], ['Backlog', 1], ['Approved', 1]]), ['Backlog', 'Approved', 'Blocked', 'Done']);
});
