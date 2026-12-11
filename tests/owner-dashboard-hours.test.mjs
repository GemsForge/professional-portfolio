import assert from 'node:assert/strict';
import test from 'node:test';
import { hoursFromTabs, mondayOf, timeLogRows } from '../lib/owner-dashboard-google.ts';
import { hoursText, hoursView, refreshStatus } from '../lib/owner-dashboard.ts';
import { validateConfig } from '../lib/owner-dashboard-sources.ts';

/**
 * Hours panel (#298): the Time Log parser, the weekly rollup and the panel's
 * view model. All rows are fictional test values.
 */

const NOW = new Date('2026-12-07T03:00:00Z'); // Sunday 22:00 in New York: still the week of Monday 30 Nov.

test('#298 the header row is found below the title rows, and rows above it are skipped', () => {
  const rows = timeLogRows([['GemsForge Time Log'], ['Subtitle'], ['Date', 'Est. hours', 'Project'], ['2026-12-01', '1.5', 'Lantern'], []]);
  assert.deepEqual(rows, [{ Date: '2026-12-01', 'Est. hours': '1.5', Project: 'Lantern' }]);
  assert.deepEqual(timeLogRows([['No header here']]), []);
  assert.deepEqual(timeLogRows(undefined), []);
});

test('#298 weeks start on Monday', () => {
  assert.equal(mondayOf('2026-12-06'), '2026-11-30', 'Sunday belongs to the week before');
  assert.equal(mondayOf('2026-12-07'), '2026-12-07');
  assert.equal(mondayOf('2026-12-13'), '2026-12-07');
});

test('#298 the rollup uses the owner’s time zone, skips undated and unreadable rows, and handles midnight', () => {
  const blocks = [
    { Date: '2026-12-06', 'Est. hours': '2', Project: 'Lantern' },
    { Date: '2026-11-30', 'Est. hours': 'n/a', 'Start (ET)': '22:42', 'End (ET)': '2:07', Project: 'Harbor' },
    { Date: 'Total', 'Est. hours': '99', Project: '' },
    { Date: '2026-10-01', 'Est. hours': '4', Project: 'Too old' },
    { Date: '2026-12-01', 'Est. hours': '-3', Project: 'Negative' },
  ];
  const value = hoursFromTabs(blocks, [], NOW, 'sheet-id-000000000000000');
  assert.equal(value.weeks.at(-1).week, '2026-11-30', 'Sunday evening in New York is still last week, though it is Monday in UTC');
  assert.deepEqual(value.weeks.at(-1), { week: '2026-11-30', estimated: 5.42, logged: 0 }, 'an overnight block counts from start to end');
  assert.equal(value.weeks.length, 8);
  assert.equal(value.weeks[0].week, '2026-10-12');
  assert.deepEqual(value.projects.map((row) => row.project), ['Harbor', 'Lantern']);
});

test('#298 the Time Log ID is checked like the other saved values', () => {
  assert.equal(validateConfig({ timeLogSheetId: '1V8infdCgsSrZalWH5azhEIpOr1K4Q9aVJHHL7nOGgNY' }).ok, true);
  assert.equal(validateConfig({ timeLogSheetId: 'https://evil.test/x' }).ok, false);
  assert.equal(validateConfig({}).config.timeLogSheetId, '');
});

const part = (value, error = null) => ({ value, updatedAt: '2026-12-07T15:00:00Z', error });

test('#298 the panel shows this week, last week and the bars, with logged hours apart', () => {
  const view = hoursView(part({
    weeks: [{ week: '2026-12-07', estimated: 2.5, logged: 1.5 }, { week: '2026-11-30', estimated: 9.8, logged: 0 }, { week: 'bad', estimated: 1 }],
    projects: [{ project: 'Lantern', estimated: 2, logged: 0 }, { project: '', estimated: 0, logged: 0 }],
    billable: 1.5, sourceUrl: 'https://docs.google.com/spreadsheets/d/x/edit',
  }));
  assert.equal(view.thisWeek.week, '2026-12-07', 'weeks are sorted oldest first, so this week is last');
  assert.equal(view.lastWeek.estimated, 9.8);
  assert.deepEqual(view.weeks.map((row) => Math.round(row.share * 100)), [100, 26], 'bars use estimated hours only, never estimated plus logged');
  assert.deepEqual(view.projects, [{ project: 'Lantern', estimated: 2, logged: 0 }], 'empty projects are dropped');
  assert.match(view.summary, /week of Dec 7: 2\.5 h estimated, 1\.5 h logged/);
  assert.equal(hoursView(part({ weeks: [] })), null);
  assert.equal(hoursView(part(null)), null);
  assert.equal(hoursText(null), '—', 'missing hours are never shown as 0');
  assert.equal(hoursText(9.84), '9.8 h');
});

test('#298 hours are opt-in: an absent section never counts as a source needing attention, a failed one does', () => {
  const sections = Object.fromEntries(['projects', 'tasks', 'calendar', 'mail', 'cloudflare', 'documents', 'activity'].map((name) => [name, part({})]));
  const now = new Date('2026-12-07T15:05:00Z');
  assert.match(refreshStatus({ refreshedAt: '2026-12-07T15:00:00Z', sections }, now).text, /all sources current$/);
  const failing = refreshStatus({ refreshedAt: '2026-12-07T15:00:00Z', sections: { ...sections, hours: part({}, 'HTTP 404') } }, now);
  assert.equal(failing.failures, 1);
});

test('#298: Hours leads the main column, weekly chart before the project chips, and the page can fit the viewport', async () => {
  const { readFile } = await import('node:fs/promises');
  const component = await readFile(new URL('../components/owner-dashboard.tsx', import.meta.url), 'utf8');
  const css = await readFile(new URL('../app/admin/studio.css', import.meta.url), 'utf8');
  const main = component.slice(component.indexOf('className="dash-grid ws-pane"'), component.indexOf('className="dash-aside"'));
  assert.match(main, /^[^]*?<Panel id="dash-hours" title="Hours" part[\s\S]*id="dash-next"[\s\S]*id="dash-projects"/, 'Hours, then Next up, then Projects');
  const hours = main.slice(main.indexOf('id="dash-hours"'), main.indexOf('id="dash-next"'));
  assert.ok(hours.indexOf('dash-hours-cols') < hours.indexOf('dash-hours-projects'), 'weekly chart leads, projects follow');
  assert.ok(!component.slice(component.indexOf('className="dash-aside"')).includes('id="dash-hours"'), 'not in the side panel');
  assert.match(css, /\.dash-fit\{height:var\(--dash-fit-h\)/, 'fit-to-viewport height comes from the measured space');
  assert.match(css, /\.dash-fit \.dash-panel\{min-height:0;overflow:auto/, 'panels scroll inside themselves when fitted');
});
