import assert from 'node:assert/strict';
import test from 'node:test';
import {
  checklistProgress, composeGoals, devTimeFromLog, estimateHours, goalView, hostedKind, latestRecaps, milestoneProgress,
  parseGmailBatch, parseMilestone, parseRecapSubject, recipientLabel, splitDue, weekStart,
} from '../lib/owner-dashboard-status.ts';
import { calendarWeek, kpiCards, refreshStatus } from '../lib/owner-dashboard.ts';

/** Pure rules of the status panels (#300). All names and IDs are fictional. */

const NOW = new Date('2026-12-10T17:00:00Z'); // Thursday noon in New York

test('session estimation follows the invoice standard: commits under 60 min apart are one session, each with a 15 min lead-in', () => {
  assert.equal(estimateHours([]), 0);
  assert.equal(estimateHours(['2026-12-10T10:00:00Z']), 0.25, 'one commit is the lead-in only');
  assert.equal(estimateHours(['2026-12-10T10:00:00Z', '2026-12-10T10:45:00Z']), 1, '45 min apart: one session (45 + 15 min)');
  assert.equal(estimateHours(['2026-12-10T10:00:00Z', '2026-12-10T11:30:00Z']), 0.5, '90 min apart: two sessions, each only its lead-in');
  assert.equal(estimateHours(['2026-12-10T10:45:00Z', 'not a date', '2026-12-10T10:00:00Z']), 1, 'order and bad values do not matter');
});

test('weekStart is Monday in the owner time zone', () => {
  assert.equal(weekStart(NOW), '2026-12-07');
  assert.equal(weekStart(new Date('2026-12-07T04:00:00Z')), '2026-11-30', 'Sunday 11 PM in New York belongs to the week before');
});

test('Time Log rows add up per project for this week and 30 days', () => {
  const rows = [
    { Date: '2026-12-08', 'Est. hours': '0.33', Project: 'Aura Logbook' },
    { Date: '2026-12-01', 'Est. hours': '1.5', Project: 'Aura Logbook' },
    { Date: '2026-12-09', 'Est. hours': '0.27', Project: 'Dev Wiki' },
    { Date: '2026-10-01', 'Est. hours': '9', Project: 'Dev Wiki' },
    { Date: 'Total', 'Est. hours': '99', Project: '' },
  ];
  const value = devTimeFromLog(rows, NOW, 'sheet-id-0000000000000000');
  assert.deepEqual(value.rows, [{ name: 'Aura Logbook', week: 0.33, month: 1.83 }, { name: 'Dev Wiki', week: 0.27, month: 0.27 }]);
  assert.deepEqual([value.weekTotal, value.monthTotal], [0.6, 2.1]);
});

test('recap subjects: project and summary', () => {
  assert.deepEqual(parseRecapSubject('Aura Logbook recap: sync shipped'), { project: 'Aura Logbook', summary: 'sync shipped' });
  assert.deepEqual(parseRecapSubject('Re: Weekly recap — Harbor'), { project: 'Harbor', summary: 'Harbor' });
  assert.deepEqual(parseRecapSubject('Weekly recap', 'Ana'), { project: 'Ana', summary: 'Weekly recap' });
  assert.deepEqual(parseRecapSubject('Lantern | Project recap'), { project: 'Lantern', summary: 'Lantern' });
  assert.equal(parseRecapSubject('Recapitulate the invoice'), null, '"recap" must be a word');
  assert.equal(parseRecapSubject('Invoice 12'), null);
  assert.equal(recipientLabel('"Ana Diaz" <ana@harbor.test>, bo@x.test'), 'Ana Diaz');
  assert.equal(recipientLabel('ops@harbor.test'), 'harbor.test');
});

test('latest recap per project wins, with days since', () => {
  const rows = latestRecaps([
    { subject: 'Harbor recap: week 1', to: '', date: '2026-12-01T15:00:00Z' },
    { subject: 'Harbor recap: week 2', to: '', date: '2026-12-08T15:00:00Z' },
    { subject: 'Lantern recap: kickoff', to: '', date: 'Mon, 23 Nov 2026 10:00:00 -0500' },
    { subject: 'No match', to: '', date: '2026-12-09T15:00:00Z' },
  ], NOW);
  assert.deepEqual(rows.map((r) => [r.project, r.summary, r.daysSince]), [['Harbor', 'week 2', 2], ['Lantern', 'kickoff', 17]]);
});

test('Gmail batch responses are read part by part', () => {
  const text = ['--b', 'Content-Type: application/http', '', 'HTTP/1.1 200 OK', '',
    '{\n  "internalDate": "1796919600000",\n  "payload": {\n    "headers": [\n      { "name": "Subject", "value": "Harbor recap: done" }\n    ]\n  }\n}',
    '--b', '', 'HTTP/1.1 404 Not Found', '', '{\n  "error": {\n    "code": 404\n  }\n}', '--b--'].join('\r\n');
  const parsed = parseGmailBatch(text);
  assert.equal(parsed[0].subject, 'Harbor recap: done');
  assert.equal(parsed[0].date, '2026-12-10T16:20:00.000Z');
});

test('tasks due split: overdue versus this week, in the owner time zone', () => {
  const task = (id, due) => ({ id, title: id, status: 'Not started', due, url: '', source: 'My Tasks' });
  const { overdue, week } = splitDue([task('late', '2026-12-09'), task('today', '2026-12-10'), task('edge', '2026-12-17'), task('far', '2026-12-18'), task('none', '')], NOW);
  assert.deepEqual(overdue.map((t) => t.id), ['late']);
  assert.deepEqual(week.map((t) => t.id), ['today', 'edge']);
});

test('Tasks due card names the split and its databases, and lists the counted tasks', () => {
  const snapshot = { refreshedAt: NOW.toISOString(), sections: { tasks: { updatedAt: NOW.toISOString(), error: null, value: {
    dueCount: 2, overdueCount: 1, weekCount: 1, sources: ['My Tasks', 'Client work'], sourceUrl: 'https://www.notion.so/tasks',
    dueTasks: [{ title: 'Send agenda', due: '2026-12-08', status: 'Not started', source: 'Client work', url: 'https://www.notion.so/t1' }, { title: 'Review', due: '2026-12-11', status: 'In progress', source: 'My Tasks', url: 'javascript:x' }],
  } } } };
  const card = kpiCards(snapshot, NOW).find((kpi) => kpi.id === 'tasks');
  assert.equal(card.detail, '1 overdue · 1 this week · from My Tasks, Client work');
  assert.equal(card.chip.text, 'Overdue');
  assert.deepEqual(card.items.map((item) => [item.title, item.source, item.overdue, item.url]), [['Send agenda', 'Client work', true, 'https://www.notion.so/t1'], ['Review', 'My Tasks', false, null]]);
  const old = { ...snapshot, sections: { tasks: { ...snapshot.sections.tasks, value: { dueCount: 0, tasks: [] } } } };
  assert.equal(kpiCards(old, NOW).find((kpi) => kpi.id === 'tasks').detail, 'Assigned to me', 'snapshots from before #300 keep the old detail');
});

test('goal progress: milestone first, else checklist, else none (never 0)', () => {
  const base = { id: 'g', name: 'Goal', status: 'In progress', scope: 'Studio', url: '', editedAt: '2026-11-20T17:00:00Z', milestone: '', progress: null, nextStep: 'Call the lawyer', checklist: null };
  const url = 'https://github.com/example-org/lantern/milestone/2';
  assert.deepEqual(parseMilestone(url), { repo: 'example-org/lantern', number: 2 });
  assert.equal(parseMilestone('https://github.com/orgs/example-org/projects/3'), null, 'a Project link falls back to the checklist');
  const milestone = milestoneProgress([{ state: 'closed' }, { state: 'open', number: 4, title: 'Oldest open', html_url: 'https://github.com/x/y/issues/4' }, { state: 'open', number: 5, title: 'Newer' }, { state: 'open', pull_request: {} }], NOW);
  assert.deepEqual([milestone.closed, milestone.total, milestone.next], [1, 3, '#4 Oldest open']);
  const fromMilestone = goalView({ ...base, milestone: url }, { [url]: milestone }, NOW);
  assert.deepEqual([fromMilestone.progress, fromMilestone.nextStep, fromMilestone.idleDays, fromMilestone.stalled], [0.33, '#4 Oldest open', 20, true]);
  const fromChecklist = goalView({ ...base, checklist: checklistProgress([{ type: 'to_do', to_do: { checked: true } }, { type: 'to_do', to_do: { checked: false } }, { type: 'heading_1' }]) }, {}, NOW);
  assert.deepEqual([fromChecklist.progress, fromChecklist.nextStep], [0.5, 'Call the lawyer']);
  assert.equal(goalView({ ...base, editedAt: '2026-12-01T17:00:00Z' }, {}, NOW).progress, null);
  assert.equal(goalView({ ...base, editedAt: '2026-12-01T17:00:00Z' }, {}, NOW).stalled, false, '9 days idle is not stalled');
  const value = composeGoals([base, { ...base, id: 'n', status: 'Next' }, { ...base, id: 'b', status: 'Blocked' }, { ...base, id: 'd', status: 'Done' }], {}, NOW, 'https://www.notion.so/board', null);
  assert.deepEqual([value.activeCount, value.nextCount, value.blockedCount], [1, 1, 1]);
});

test('hosted kind: names with "api" are APIs', () => {
  assert.equal(hostedKind('aura-logbook-api'), 'API');
  assert.equal(hostedKind('api'), 'API');
  assert.equal(hostedKind('rapid-site'), 'UI');
});

test('status sections missing from an older snapshot do not count as sources needing attention', () => {
  const ok = { value: {}, updatedAt: NOW.toISOString(), error: null };
  const sections = Object.fromEntries(['projects', 'tasks', 'calendar', 'mail', 'cloudflare', 'documents', 'activity'].map((name) => [name, ok]));
  assert.match(refreshStatus({ refreshedAt: NOW.toISOString(), sections }, NOW).text, /all sources current/);
  assert.match(refreshStatus({ refreshedAt: NOW.toISOString(), sections: { ...sections, goals: { value: null, updatedAt: null, error: 'boom' } } }, NOW).text, /1 source needs attention/);
});

test('Calendar panel: a Monday-to-Sunday week, every day listed, with start and end times and each event link', () => {
  const snap = (week) => ({ refreshedAt: NOW.toISOString(), sections: { calendar: { updatedAt: NOW.toISOString(), error: null, value: { events: [], week } } } });
  const data = snap([
    { title: 'Kickoff', at: '2026-12-07T15:00:00Z', end: '2026-12-07T16:00:00Z', allDay: false, calendar: 'Studio', url: '' },
    { title: 'Standup', at: '2026-12-10T16:00:00Z', end: '2026-12-10T18:00:00Z', allDay: false, calendar: 'Studio', url: 'https://calendar.google.com/event?eid=a' },
    { title: 'Client call', at: '2026-12-11T19:00:00Z', end: '2026-12-11T19:30:00Z', allDay: false, calendar: 'Studio', url: 'javascript:x' },
    { title: 'Holiday', at: '2026-12-12T05:00:00Z', end: '2026-12-13T05:00:00Z', allDay: true, calendar: 'Personal', url: 'https://calendar.google.com/event?eid=b' },
    { title: 'Next week', at: '2026-12-15T15:00:00Z', end: '2026-12-15T16:00:00Z', allDay: false, calendar: 'Studio', url: '' },
  ]);
  const week = calendarWeek(data, NOW);
  assert.deepEqual([week.start, week.end, week.label], ['2026-12-07', '2026-12-13', 'Dec 7 – 13']);
  assert.deepEqual(week.days.map((d) => [d.label, d.events.map((e) => [e.title, e.time, e.url])]), [
    ['Monday, Dec 7', [['Kickoff', '10:00 AM – 11:00 AM', null]]],
    ['Tuesday, Dec 8', []],
    ['Wednesday, Dec 9', []],
    ['Today', [['Standup', '11:00 AM – 1:00 PM', 'https://calendar.google.com/event?eid=a']]],
    ['Friday, Dec 11', [['Client call', '2:00 PM – 2:30 PM', null]]],
    ['Saturday, Dec 12', [['Holiday', 'All day', 'https://calendar.google.com/event?eid=b']]],
    ['Sunday, Dec 13', []],
  ]);
  const next = calendarWeek(data, NOW, 1);
  assert.deepEqual([next.start, next.label, next.days[1].events.map((e) => e.title)], ['2026-12-14', 'Dec 14 – 20', ['Next week']]);
  assert.equal(calendarWeek(data, NOW, -1).start, '2026-11-30');
  assert.equal(calendarWeek(data, NOW, -1).label, 'Nov 30 – Dec 6', 'a week across months names both');
  assert.equal(calendarWeek(snap(undefined), NOW).days.every((d) => !d.events.length), true, 'snapshots from before #300 show empty days');
});

test('Calendar week: tasks due that week join their day; tasks in other weeks stay out', () => {
  const { days } = calendarWeek({ refreshedAt: NOW.toISOString(), sections: {
    calendar: { updatedAt: NOW.toISOString(), error: null, value: { events: [], week: [
      { title: 'Client call', at: '2026-12-11T19:00:00Z', end: '2026-12-11T19:30:00Z', allDay: false, calendar: 'Studio', url: '' }] } },
    tasks: { updatedAt: NOW.toISOString(), error: null, value: { dueTasks: [
      { title: 'Old task', due: '2026-12-01', status: 'Not started', source: 'My Tasks', url: '' },
      { title: 'Send invoice', due: '2026-12-11', status: 'In progress', source: 'Client work', url: 'https://www.notion.so/t' },
      { title: 'Far task', due: '2026-12-30', status: 'Not started', source: 'My Tasks', url: '' }] } },
  } }, NOW);
  assert.deepEqual(days.filter((d) => d.events.length).map((d) => [d.label, d.events.map((e) => [e.title, e.kind, e.time, e.status])]), [
    ['Friday, Dec 11', [['Client call', 'event', '2:00 PM – 2:30 PM', ''], ['Send invoice', 'task', 'Due', 'In progress']]],
  ]);
});

test('Tasks due card: GitHub stories are counted and grouped under their goal, Notion tasks under their list', () => {
  const now = new Date('2026-12-10T17:00:00Z');
  const at = now.toISOString();
  const snapshot = { refreshedAt: at, sections: {
    tasks: { value: { dueCount: 1, overdueCount: 0, weekCount: 1, sources: ['Content Calendar'], dueTasks: [{ title: 'Draft post', due: '2026-12-12', status: 'Not started', source: 'Content Calendar', url: 'https://www.notion.so/t' }] }, updatedAt: at, error: null },
    goals: { value: { goals: [{ name: 'Launch the Studio', stories: [{ title: 'Write the pricing page', ref: 'example-org/lantern#8', url: 'https://github.com/example-org/lantern/issues/8' }] }] }, updatedAt: at, error: null },
  } };
  const card = kpiCards(snapshot, now).find((c) => c.id === 'tasks');
  assert.equal(card.value, 2);
  assert.deepEqual(card.items.map((i) => [i.group, i.source, i.title]), [
    ['Launch the Studio', 'example-org/lantern#8', 'Write the pricing page'],
    ['Content Calendar', 'Content Calendar', 'Draft post'],
  ]);
  assert.match(card.detail, /1 GitHub story, Content Calendar/);
});

test('Tasks due card: a GitHub story takes its milestone due date and splits into overdue, this week, or no due date', () => {
  const now = new Date('2026-12-10T17:00:00Z');
  const at = now.toISOString();
  const numbers = { Late: 1, Soon: 2, Open: 3, Later: 4 };
  const story = (title, due) => ({ title, ref: `example-org/lantern#${numbers[title]}`, url: '', due });
  const snapshot = { refreshedAt: at, sections: {
    tasks: { value: { dueCount: 0, overdueCount: 0, weekCount: 0, sources: [], dueTasks: [] }, updatedAt: at, error: null },
    goals: { value: { goals: [
      { name: 'Launch', stories: [story('Late', '2026-12-08'), story('Soon', '2026-12-12'), story('Open', ''), story('Later', '2026-12-30')] },
      // A second goal on the same milestone: its stories are not counted again.
      { name: 'Launch follow-up', stories: [story('Late', '2026-12-08'), story('Soon', '2026-12-12')] },
    ] }, updatedAt: at, error: null },
  } };
  const card = kpiCards(snapshot, now).find((c) => c.id === 'tasks');
  assert.deepEqual(card.items.map((i) => [i.title, i.due, i.overdue]), [['Late', '2026-12-08', true], ['Soon', '2026-12-12', false], ['Open', '', false]], 'a story due after this week is left out');
  assert.match(card.detail, /^1 overdue · 1 this week · 1 no due date/);
  assert.equal(card.value, 3, 'the count equals overdue + this week + no due date');
  assert.equal(card.chip.text, 'Overdue');
});

test('milestone issues carry the milestone due date as YYYY-MM-DD', () => {
  const issue = (n, due) => ({ number: n, title: `Issue ${n}`, state: 'open', html_url: `https://github.com/o/r/issues/${n}`, milestone: { due_on: due } });
  const progress = milestoneProgress([issue(1, '2026-12-20T08:00:00Z'), issue(2, null)], new Date('2026-12-10T17:00:00Z'), 'o/r');
  assert.deepEqual(progress.open.map((s) => [s.ref, s.due]), [['o/r#1', '2026-12-20'], ['o/r#2', '']]);
});

test('not set up, never zero: a missing section says "Not set up" and its chip never shows a zero count', async () => {
  const { panelSummary, section, sectionNote } = await import('../lib/owner-dashboard.ts');
  const missing = section({ refreshedAt: null, sections: {} }, 'hosted');
  assert.equal(panelSummary(missing, '0 hosted'), 'Not set up');
  assert.match(sectionNote(missing, 'Cloudflare').text, /not set up/i);
  assert.equal(panelSummary({ value: null, updatedAt: null, error: null }, '0 recent'), 'Not set up');
  assert.equal(sectionNote({ value: null, updatedAt: null, error: null }, 'Drive').text, 'Not set up yet');
  assert.equal(panelSummary({ value: null, updatedAt: null, error: 'HTTP 500' }, '0 projects'), 'Unavailable');
  assert.equal(panelSummary({ value: {}, updatedAt: '2026-12-10T12:00:00Z', error: 'HTTP 500' }, '3 hosted'), 'Last good data');
  assert.equal(panelSummary({ value: { projects: [] }, updatedAt: '2026-12-10T12:00:00Z', error: null }, '0 hosted'), '0 hosted', 'a real, read zero still shows');
});

test('estimateHours edges: the 60 min gap boundary, chained sessions, duplicates and a lead-in per session', () => {
  const at = (minutes) => new Date(Date.parse('2026-12-10T10:00:00Z') + minutes * 60_000).toISOString();
  assert.equal(estimateHours([at(0), at(59)]), 1.23, '1 min under 60: one session (59 min + 15 min lead-in)');
  assert.equal(estimateHours([at(0), at(60)]), 0.5, 'exactly 60 min: two sessions, each only its lead-in');
  assert.equal(estimateHours([at(0), at(50), at(100), at(150)]), 2.75, 'gaps under 60 min chain into one 150 min session');
  assert.equal(estimateHours([at(0), at(0), at(0)]), 0.25, 'duplicate times are one commit');
  assert.equal(estimateHours([at(0), at(30), at(300), at(330)]), 1.5, 'two sessions: 30 min + lead-in each');
  assert.equal(estimateHours(['', 'nope']), 0, 'no valid times: no hours');
});

test('KPI values carry a hint that explains how they are worked out', () => {
  const now = new Date('2026-12-10T17:00:00Z');
  const at = now.toISOString();
  const snapshot = { refreshedAt: at, sections: {
    tasks: { value: { dueCount: 2, overdueCount: 0, weekCount: 2, sources: ['Content Calendar'], dueTasks: [] }, updatedAt: at, error: null },
    goals: { value: { goals: [{ name: 'Launch', stories: [{ title: 'A', ref: 'o/r#1', url: '', due: '' }] }] }, updatedAt: at, error: null },
    cloudflare: { value: { errorCount: 4, downCount: 1, hostedCount: 3 }, updatedAt: at, error: null },
  } };
  const cards = Object.fromEntries(kpiCards(snapshot, now).map((card) => [card.id, card]));
  assert.equal(cards.tasks.hint, '1 open GitHub story in goal milestones (overdue, due within 7 days or with no due date) + 2 Notion tasks assigned to you and due within 7 days (overdue included).');
  assert.equal(cards['site-errors'].hint, '4 Worker errors in the last 24 hours + 1 site failing the uptime check.');
  assert.ok(Object.values(cards).every((card) => card.hint), 'every card explains its value');
});

/* ---------- Review follow-ups (#300) ---------- */

test('commit dev time pages past 100 commits and leaves bot commits out', async () => {
  const { Budget } = await import('../lib/owner-dashboard-sources.ts');
  const { loadCommitDevTime, isBotCommit } = await import('../lib/owner-dashboard-status.ts');
  const owner = (minutes) => ({ commit: { author: { name: 'Gem Code', date: new Date(Date.parse('2026-12-08T14:00:00Z') + minutes * 60_000).toISOString() } }, author: { login: 'example-owner', type: 'User' } });
  const bot = { commit: { author: { name: 'github-actions[bot]', date: '2026-12-09T14:00:00Z' } }, author: { login: 'github-actions[bot]', type: 'Bot' } };
  const pages = { 1: [...Array.from({ length: 99 }, () => owner(0)), bot], 2: [owner(30)] };
  const urls = [];
  const fetcher = async (url) => { urls.push(url); return Response.json(pages[new URL(url).searchParams.get('page')] ?? []); };
  const value = await loadCommitDevTime(fetcher, new Budget(), { GITHUB_TOKEN: 'synthetic' }, ['example-org/lantern'], NOW);
  assert.equal(urls.length, 2, 'a full first page is followed by one more; a short page stops');
  assert.deepEqual(value.rows, [{ name: 'lantern', week: 0.75, month: 0.75 }], 'one 30 min session plus lead-in; the bot commit adds nothing');
  assert.equal(isBotCommit(bot), true);
  assert.equal(isBotCommit({ commit: { author: { name: 'renovate[bot]' } } }), true, 'a bot named only in the commit author');
  assert.equal(isBotCommit(owner(0)), false);
});

test('recaps read sent headers in Gmail batches of 50', async () => {
  const { Budget } = await import('../lib/owner-dashboard-sources.ts');
  const { loadRecaps, GMAIL_BATCH_SIZE } = await import('../lib/owner-dashboard-status.ts');
  const batches = [];
  const fetcher = async (url, init) => {
    if (url.includes('/messages?labelIds=SENT')) return Response.json({ messages: Array.from({ length: 100 }, (_, index) => ({ id: `m${index}` })) });
    batches.push((init.body.match(/GET \/gmail/g) ?? []).length);
    return new Response('--batch\r\n--batch--', { status: 200 });
  };
  const value = await loadRecaps(fetcher, new Budget(), 'synthetic-token', NOW);
  assert.equal(GMAIL_BATCH_SIZE, 50);
  assert.deepEqual(batches, [50, 50]);
  assert.equal(value.scanned, 100);
});

test('the device reporter runs git without a terminal prompt', async () => {
  const { CHILD_ENV } = await import('../scripts/device-sync-reporter.mjs');
  assert.equal(CHILD_ENV.GIT_TERMINAL_PROMPT, '0');
  assert.match(CHILD_ENV.GIT_SSH_COMMAND, /BatchMode=yes/);
});

test('#298: dev time carries 8 Monday-start weeks, oldest first, for the Hours chart', async () => {
  const { devTimeFromCommits, devTimeMondays, DEV_TIME_WEEKS } = await import('../lib/owner-dashboard-status.ts');
  const mondays = devTimeMondays(NOW);
  assert.equal(mondays.length, DEV_TIME_WEEKS);
  assert.ok(mondays.every((day) => new Date(`${day}T12:00:00Z`).getUTCDay() === 1), 'every week starts on a Monday');
  assert.deepEqual([...mondays].sort(), mondays, 'oldest first');
  // Time Log: hours older than 30 days still count in their week, but not in the 30-day rows.
  const old = new Date(Date.parse(`${mondays[1]}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const log = devTimeFromLog([
    { Date: old, 'Est. hours': '2', Project: 'Lantern' },
    { Date: mondays[7], 'Est. hours': '1.5', Project: 'Lantern' },
    { Date: mondays[7], 'Est. hours': '0.25', Project: 'Harbor' },
  ], NOW, 'sheet-id-0000000000000000');
  assert.deepEqual(log.weeks.map((row) => row.hours), [0, 2, 0, 0, 0, 0, 0, 1.75]);
  assert.equal(log.monthTotal, 1.75, 'the 30-day total is unchanged by the longer chart window');
  // Commits: each week is estimated per repository (60 min gap, 15 min lead-in), then added.
  const at = (day, hour) => `${day}T${String(hour).padStart(2, '0')}:00:00Z`;
  const value = devTimeFromCommits({ 'example-org/lantern': [at(mondays[7], 15), at(mondays[7], 15)], 'example-org/harbor': [at(mondays[6], 15)] }, NOW);
  assert.deepEqual(value.weeks.slice(-2).map((row) => row.hours), [0.25, 0.25]);
});
