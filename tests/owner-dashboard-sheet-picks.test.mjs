import assert from 'node:assert/strict';
import test from 'node:test';
import { renewalDay, sheetLists } from '../lib/owner-dashboard-sheet-picks.ts';
import { RENEWAL_DAYS, readBooking, readNotebooks, readProjectFolders, readRenewals } from '../lib/dashboard-sources/snapshot.ts';
import { LIST_TABS, configFromTabs } from '../lib/owner-dashboard-google.ts';
import { validateConfig } from '../lib/owner-dashboard-sources.ts';
import { GOOGLE_SECTIONS, MISSING_SOURCES, chainBreaks, projectSections } from '../lib/owner-dashboard-pages.ts';
import { PROJECT_DASHBOARDS } from '../lib/owner-dashboard-projects.ts';
import { refusedSources } from '../lib/owner-dashboard-workspace.ts';
import { STATUS_SECTIONS, SECTION_NAMES } from '../lib/owner-dashboard.ts';

/**
 * Lists on the configuration Sheet (#510): renewals, booking pages, Gemini notebooks and each
 * project's Drive folders. Synthetic data only: fictional services, pages, notebooks and links.
 */

const NOW = new Date('2026-12-18T15:00:00Z');
const at = NOW.toISOString();
const snap = (sections) => ({ refreshedAt: at, sections: Object.fromEntries(Object.entries(sections).map(([name, value]) => [name, { value, updatedAt: at, error: null }])) });
const required = { Projects: [], NotionTasks: [], Calendars: [], DriveFolders: [], Highlights: [] };
const lists = (tabs) => {
  const check = configFromTabs({ ...required, ...tabs }, null);
  assert.equal(check.ok, true);
  return sheetLists(check.config, 'sample-sheet');
};

test('#510 a missing tab is "not set up" with its tab and columns; an empty tab is set up with no rows', () => {
  const missing = lists({});
  for (const [name, tab] of [['renewals', 'Renewals'], ['booking', 'Booking'], ['notebooks', 'Notebooks']]) {
    assert.deepEqual([missing[name].present, missing[name].tab, missing[name].columns], [false, tab, LIST_TABS[tab]], name);
  }
  assert.deepEqual([missing.renewals.rows, missing.booking.pages, missing.notebooks.notebooks], [[], [], []], 'never sample rows');
  const empty = lists({ Renewals: [], Booking: [], Notebooks: [] });
  assert.deepEqual([empty.renewals.present, empty.booking.present, empty.notebooks.present], [true, true, true]);
  assert.equal(empty.renewals.sourceUrl, 'https://docs.google.com/spreadsheets/d/sample-sheet/edit');
});

test('#510 a renewal date is read only as the Sheet shows a real date; anything else is "date unknown", never a rolled-over day', () => {
  for (const [text, day] of [['2026-12-20', '2026-12-20'], ['12/20/2026', '2026-12-20'], ['Dec 20, 2026', '2026-12-20'], ['December 20, 2026', '2026-12-20'], ['20 Dec 2026', '2026-12-20'], ['Sept 3, 2027', '2027-09-03']]) assert.equal(renewalDay(text), day, text);
  for (const text of ['20/12/2026', '13/01/2026', '2/30/2026', '2026-02-30', 'Annual 2', 'Decimal 2, 2026', 'TBD', '', '1/1/1999']) assert.equal(renewalDay(text), '', text);
});

test('#510 a long optional tab is capped, so it never makes the required mappings fail', () => {
  const rows = Array.from({ length: 250 }, (_, i) => ({ Service: `Sample ${i}`, Plan: '', RenewalDate: '' }));
  const check = configFromTabs({ ...required, Renewals: rows }, null);
  assert.equal(check.ok, true);
  assert.equal(check.config.lists.renewals.length, 200);
});

test('#510 saved mappings from before #510 have no lists, so the cards wait for the next Sheet read', () => {
  const check = validateConfig({ projects: [], folders: [{ FolderId: 'f1', Label: 'Sample' }] });
  assert.equal(check.ok, true);
  assert.deepEqual(check.config.lists, { renewals: null, booking: null, notebooks: null, scriptProperties: null });
  assert.equal(check.config.folders[0].Project, '', 'no Project column reads as blank');
});

test('#510 renewals: soonest first, flagged within 30 days or past, and "date unknown" for an unreadable date', () => {
  const value = lists({ Renewals: [
    { Service: 'Sample design tool', Plan: 'Team', RenewalDate: 'Mar 3, 2027' },
    { Service: 'Sample hosting', Plan: 'Pro', RenewalDate: '12/20/2026' },
    { Service: 'Sample domain', Plan: '', RenewalDate: 'TBD' },
    { Service: 'Sample backup', Plan: 'Basic', RenewalDate: '2026-12-10' },
    { Service: '', Plan: 'Orphan', RenewalDate: '2026-12-19' },
  ] }).renewals;
  const read = readRenewals(snap({ renewals: value }), NOW);
  assert.deepEqual(read.rows.map((row) => [row.service, row.days, row.soon]), [
    ['Sample backup', -8, true], ['Sample hosting', 2, true], ['Sample design tool', 75, false], ['Sample domain', null, false],
  ]);
  assert.equal(read.rows[3].dateText, 'TBD', 'the Sheet text is kept so the card can quote it');
  assert.equal(read.soonCount, 2);
  assert.equal(RENEWAL_DAYS, 30);
});

test('#510 booking: next bookings are events in the saved calendar week from now on whose title starts with EventTitle', () => {
  const booking = lists({ Booking: [
    { Page: 'Discovery call', Link: 'https://calendar.app.google/sample-1', EventTitle: 'Discovery' },
    { Page: 'Office hours', Link: 'http://plain.example.test', EventTitle: '' },
  ] }).booking;
  const week = [
    { title: 'Discovery call with Sample Co', at: '2026-12-19T15:00:00Z', url: 'https://calendar.google.com/event?eid=1' },
    { title: 'discovery: follow-up', at: '2026-12-21T15:00:00Z', url: '' },
    { title: 'Discovery call (past)', at: '2026-12-17T15:00:00Z', url: '' },
    { title: 'Planning', at: '2026-12-19T18:00:00Z', url: '' },
  ];
  const read = readBooking(snap({ booking, calendar: { week } }), NOW);
  assert.equal(read.calendarRead, true);
  assert.deepEqual(read.pages[0].next.map((event) => event.at), ['2026-12-19T15:00:00Z', '2026-12-21T15:00:00Z'], 'case ignored; past events left out');
  assert.deepEqual([read.pages[1].url, read.pages[1].next], ['', null], 'no EventTitle, nothing matched; https links only');
  const unread = readBooking(snap({ booking }), NOW);
  assert.deepEqual([unread.calendarRead, unread.pages[0].next], [false, null], 'no calendar week: unknown, never "no bookings"');
});

test('#510 notebooks: a row with a link counts as made', () => {
  const notebooks = lists({ Notebooks: [{ Name: 'Sample research', Link: 'https://notebooklm.google.com/notebook/s1' }, { Name: 'Sample planning', Link: '' }, { Name: '', Link: 'https://x' }] }).notebooks;
  const read = readNotebooks(snap({ notebooks }));
  assert.deepEqual([read.made, read.planned, read.present], [1, 2, true]);
  const missing = readNotebooks(snap({ notebooks: lists({}).notebooks }));
  assert.deepEqual([missing.present, missing.made, missing.planned], [false, null, null], 'a missing tab has no count, not 0 of 0');
  assert.equal(readRenewals(snap({ renewals: lists({}).renewals }), NOW).soonCount, null);
});

test('#510 project folders: DriveFolders rows whose Project names the page or one of its aliases', () => {
  const folders = [
    { label: 'Sample UI', project: 'ui', url: 'https://drive.google.com/drive/folders/a', files: [] },
    { label: 'Sample wiki', project: 'DevWiki', url: 'https://drive.google.com/drive/folders/b', files: [] },
    { label: 'Shared', project: '', url: 'https://drive.google.com/drive/folders/c', files: [] },
  ];
  const snapshot = snap({ documents: { folders, sourceUrl: 'https://drive.google.com/drive/my-drive' } });
  assert.deepEqual(readProjectFolders(snapshot, 'ui-library', ['ui']).folders.map((folder) => folder.label), ['Sample UI']);
  assert.deepEqual(readProjectFolders(snapshot, 'devwiki').folders.map((folder) => folder.label), ['Sample wiki'], 'case ignored');
  assert.equal(readProjectFolders(snapshot, 'tax').folders.length, 0);
  assert.equal(readProjectFolders(snap({ documents: { folders: [folders[2]] } }), 'tax').tagged, false, 'no Project column yet');
  for (const project of PROJECT_DASHBOARDS) assert.ok(projectSections(project).includes('documents'), `${project.slug}: a failed folders read shows in its chain breaks`);
});

test('#510 the readers say "not read" with null, never 0', () => {
  assert.deepEqual([readRenewals(null, NOW).soonCount, readRenewals(null, NOW).present], [null, null]);
  assert.deepEqual([readNotebooks(null).made, readNotebooks(null).planned], [null, null]);
  assert.deepEqual([readBooking(null, NOW).present, readBooking(null, NOW).pages], [null, []]);
  assert.deepEqual(readProjectFolders(null, 'tax').folders, []);
});

test('#510 the four picks leave MISSING_SOURCES, become status sections, and name their fix when refused', () => {
  for (const key of ['renewals', 'booking', 'notebooks', 'driveFolders']) assert.equal(key in MISSING_SOURCES, false, `${key} is connected`);
  for (const name of ['renewals', 'booking', 'notebooks']) assert.ok(SECTION_NAMES.includes(name) && STATUS_SECTIONS.includes(name), name);
  assert.ok(GOOGLE_SECTIONS.includes('booking') && GOOGLE_SECTIONS.includes('notebooks'), 'the Google Workspace page owns booking and notebooks');
  const refused = refusedSources({ refreshedAt: at, sections: { renewals: { value: null, updatedAt: null, error: 'Google API returned HTTP 403' } } });
  assert.ok(refused.some((row) => /Renewals/.test(row.source) && /spreadsheets\.readonly/.test(row.fix)), 'the refused Sheet read names its fix');
});

test('#522 one failed configuration Sheet read is one chain break naming each list, on the overview and a Google Workspace page', () => {
  const failing = (error) => {
    const snapshot = snap({ renewals: { present: true, rows: [] }, booking: { present: true, pages: [] }, notebooks: { present: true, notebooks: [] }, mail: { threads: [] } });
    for (const name of ['renewals', 'booking', 'notebooks']) snapshot.sections[name].error = error;
    return snapshot;
  };
  const sheet = (breaks) => breaks.filter((row) => /Sheet/.test(row.what));
  const overview = sheet(chainBreaks(failing('Sheets API 500'), NOW));
  assert.deepEqual(overview.map((row) => row.what), ['Configuration Sheet lists (Renewals, Booking, Notebooks)']);
  assert.equal(overview[0].tone, 'warn');
  const google = PROJECT_DASHBOARDS.find((project) => project.googleWorkspace);
  const page = sheet(chainBreaks(failing('Sheets API 500'), NOW, google.githubRepos, projectSections(google)));
  assert.deepEqual(page.map((row) => row.what), ['Configuration Sheet lists (Booking, Notebooks)'], 'the page reads Booking and Notebooks');
  // Different errors are different failures, so each keeps its own row.
  const split = failing('Sheets API 500');
  split.sections.notebooks.error = 'Sheets API 503';
  assert.deepEqual(sheet(chainBreaks(split, NOW)).map((row) => row.what), ['Configuration Sheet lists (Renewals, Booking)', 'Sheet notebooks list']);
  // One list alone keeps its own name.
  const one = failing(null);
  one.sections.renewals.error = 'Sheets API 500';
  assert.deepEqual(sheet(chainBreaks(one, NOW)).map((row) => row.what), ['Sheet renewals list']);
});

test('#522 one refused configuration Sheet read is one refused row and one chain break, with its setting', () => {
  const snapshot = snap({ renewals: { present: true, rows: [] }, booking: { present: true, pages: [] }, notebooks: { present: true, notebooks: [] }, mail: { threads: [] } });
  for (const name of ['renewals', 'booking', 'notebooks']) snapshot.sections[name].error = 'Google Sheets HTTP 403';
  const refused = refusedSources(snapshot).filter((row) => /Sheet/.test(row.source));
  assert.deepEqual(refused.map((row) => row.source), ['Configuration Sheet (Renewals, Booking, Notebooks)']);
  assert.match(refused[0].fix, /spreadsheets\.readonly/);
  assert.deepEqual(Object.keys(refused[0]).sort(), ['fix', 'since', 'source']);
  const overview = chainBreaks(snapshot, NOW).filter((row) => /Sheet/.test(row.what));
  assert.deepEqual(overview.map((row) => [row.what, row.tone]), [['Configuration Sheet (Renewals, Booking, Notebooks)', 'bad']]);
  const google = PROJECT_DASHBOARDS.find((project) => project.googleWorkspace);
  const page = chainBreaks(snapshot, NOW, google.githubRepos, projectSections(google)).filter((row) => /Sheet/.test(row.what));
  assert.deepEqual(page.map((row) => [row.what, row.id]), [['Configuration Sheet (Booking, Notebooks)', 'refused-Configuration Sheet (Booking, Notebooks)']]);
});

test('#522 only the Sheet lists merge: other sources with the same error keep their rows, and refused and failed lists stay apart', () => {
  const snapshot = snap({ renewals: { present: true, rows: [] }, booking: { present: true, pages: [] }, notebooks: { present: true, notebooks: [] }, mail: { threads: [] }, calendar: { week: [] }, drive: { files: [] } });
  for (const name of ['renewals', 'calendar', 'drive']) snapshot.sections[name].error = 'Google API returned HTTP 500';
  snapshot.sections.booking.error = 'Google Sheets HTTP 403';
  snapshot.sections.notebooks.error = 'Google Sheets HTTP 401';
  const overview = chainBreaks(snapshot, NOW);
  const whats = overview.map((row) => row.what);
  assert.ok(whats.includes('Google Calendar') && whats.includes('Drive files'), 'non-Sheet sources keep their own rows');
  assert.ok(whats.includes('Sheet renewals list'), 'a failed list is not merged into refused ones');
  assert.deepEqual(whats.filter((what) => /^Configuration Sheet/.test(what)), ['Configuration Sheet (Booking, Notebooks)'], 'refused lists with one fix merge');
  assert.equal(new Set(overview.map((row) => row.id)).size, overview.length, 'ids stay unique');
  // The Google Workspace page merges refused lists the same way as the overview, by their fix.
  const google = PROJECT_DASHBOARDS.find((project) => project.googleWorkspace);
  const page = chainBreaks(snapshot, NOW, google.githubRepos, projectSections(google)).map((row) => row.what);
  assert.deepEqual(page.filter((what) => /Sheet/.test(what)), ['Configuration Sheet (Booking, Notebooks)']);
  assert.ok(page.includes('Google Calendar') && page.includes('Drive files'));
});
