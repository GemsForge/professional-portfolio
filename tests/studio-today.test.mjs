import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { studioToday, boardRows, todayLanes } from '../lib/studio-today.ts';

// Synthetic snapshot: 17 Dec 2026, 1:30 PM Eastern (18:30 UTC).
const NOW = new Date('2026-12-17T18:30:00Z');
const at = new Date('2026-12-17T12:00:00Z').toISOString();
const part = (value) => ({ value, updatedAt: at, error: null });
const snapshot = {
  generatedAt: at,
  sections: {
    calendar: part({ week: [
      { title: 'Client call', at: '2026-12-17T15:00:00Z', end: '2026-12-17T16:00:00Z', allDay: false, calendar: 'Work', url: 'https://calendar.google.com/e1' },
      { title: 'Focus block', at: '2026-12-17T20:00:00Z', end: '2026-12-17T21:00:00Z', allDay: false, calendar: 'Work', url: 'https://calendar.google.com/e2' },
      { title: 'Holiday market', at: '2026-12-17', end: '2026-12-18', allDay: true, calendar: 'Home', url: 'https://calendar.google.com/e3' },
      { title: 'Tomorrow thing', at: '2026-12-18T15:00:00Z', end: '2026-12-18T16:00:00Z', allDay: false, calendar: 'Work', url: 'https://calendar.google.com/e4' },
    ] }),
    tasks: part({ dueTasks: [{ title: 'Send invoice', due: '2026-12-17', source: 'Notion', status: 'Not started', url: 'https://www.notion.so/t1' }] }),
    projects: part({ projects: [
      { id: 'p1', name: 'Sample site', status: 'In progress', url: 'https://www.notion.so/p1', repository: 'example-org/site', stages: { Done: 9, Backlog: 3, Ready: 4, 'In review': 2 }, openPulls: 2, deliveryStatus: '' },
      { id: 'p2', name: 'Sample app', status: 'Blocked on client', url: 'https://www.notion.so/p2', repository: 'example-org/app', stages: { Ready: 1 }, openPulls: 0, deliveryStatus: '' },
      { id: 'p3', name: 'Sample wiki', status: 'In progress', url: 'https://www.notion.so/p3', repository: 'example-org/wiki', stages: { Ready: 2 }, openPulls: 1, deliveryStatus: '' },
    ] }),
    projectDelivery: part({ errors: {}, repos: { 'example-org/site': { pulls: [
      { title: 'Release staging', url: 'https://github.com/example-org/site/pull/9', head: 'chore/PORT-8-release-2026-12-17', base: 'master', draft: false },
      { title: 'A story', url: 'https://github.com/example-org/site/pull/7', head: 'feat/6-x', base: 'staging', draft: false },
    ] } } }),
    releaseGap: part({ repos: [{ repo: 'example-org/wiki', production: 'master', ahead: 3, stories: [{ number: 1, title: 'S', url: 'https://github.com/example-org/wiki/pull/1' }], compareUrl: 'https://github.com/example-org/wiki/compare/master...staging' }], skipped: [] }),
  },
};

test('the day strip holds today\'s timed events in Eastern time, with all-day items listed apart', () => {
  const day = todayLanes(snapshot, NOW);
  assert.deepEqual(day.lanes.map((lane) => [lane.name, lane.times[0]]), [['Client call', [10, 0]], ['Focus block', [15, 0]]]);
  assert.match(day.lanes[0].note, /Done$/, 'an event that already ended says so');
  assert.equal(day.lanes[0].icon, 'cal');
  assert.deepEqual(day.allDay, ['Holiday market', 'Send invoice (due today)']);
  assert.equal(day.eventsLeft, 1);
});

test('the board shows stages in order without Backlog, and marks what waits on the owner or is stuck', () => {
  const [site, app, wiki] = boardRows(snapshot);
  assert.deepEqual(site.stages.map((s) => s.stage), ['Ready', 'In review', 'Done']);
  assert.deepEqual(site.step, { text: 'Review the release', tone: 'watch', href: 'https://github.com/example-org/site/pull/9' });
  assert.equal(app.step.tone, 'broken');
  assert.equal(app.step.text, 'Blocked on client');
  assert.deepEqual(wiki.stages.at(-1), { stage: 'On staging', count: 1, tone: 'watch' });
  assert.equal(wiki.step.href, 'https://github.com/example-org/wiki/compare/master...staging');
});

test('the tiles and summary count the same rows the board shows', () => {
  const today = studioToday(snapshot, NOW);
  assert.deepEqual(today.tiles, { waiting: 2, stuck: 1, openPulls: 3, eventsLeft: 1 });
  assert.equal(today.summary, '2 projects wait on you. 1 is stuck. 1 event left today.');
  assert.equal(today.calendarNote, null);
});

test('with no snapshot each part says so in one line instead of an empty frame', () => {
  const today = studioToday(null, NOW);
  assert.match(today.summary, /No saved dashboard data yet/);
  assert.equal(today.calendarNote, 'No saved calendar yet.');
  assert.equal(today.projectsNote, 'No saved projects yet.');
  assert.deepEqual(today.rows, []);
  const failed = studioToday({ ...snapshot, sections: { ...snapshot.sections, calendar: { value: null, updatedAt: null, error: 'Token expired' } } }, NOW);
  assert.equal(failed.calendarNote, 'The calendar could not be read in the last refresh.');
  assert.equal(failed.tiles.eventsLeft, null);
});

test('Studio opens on the Today page built from GemsForge UI parts (#459)', async () => {
  const [workspace, page] = await Promise.all(['components/studio-workspace.tsx', 'components/studio-today.tsx'].map((file) => readFile(file, 'utf8')));
  assert.match(workspace, /<StudioToday \/>/);
  assert.match(workspace, /<StudioNextActions \/>/, 'waiting uploads stay on the home');
  assert.doesNotMatch(workspace, /from "@gemsforge\/ui"/, 'the server-rendered shell imports no library code directly');
  assert.match(page, /^"use client";/);
  for (const part of ['BannerHeader', 'StatTile', 'DayTimeline', 'StageBoard']) assert.match(page, new RegExp(`<${part}\\b`), part);
  assert.match(page, /variant="featured"/);
  assert.match(page, /as="div"/, 'a div: the site-wide rule makes every <header> sticky');
  assert.match(page, /href="\/admin\/dashboard"/, 'the full dashboard stays one click away');
});
