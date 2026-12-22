import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MAIL_VOLUME_SAMPLE, loadMailVolume, mailVolumeDays } from '../lib/owner-dashboard-google-picks.ts';
import { AGENT_SCHEDULES, agentSchedule, loadAgentSchedules, onNewestPrompt } from '../lib/owner-dashboard-engine.ts';
import { configFromTabs, scriptPropertyName } from '../lib/owner-dashboard-google.ts';
import { sheetLists } from '../lib/owner-dashboard-sheet-picks.ts';
import { Budget, BudgetExceeded, readAgentSchedules, readMailVolume, readScriptProperties, readThreads } from '../lib/dashboard-sources/index.ts';
import { validateDeviceReport } from '../lib/owner-dashboard-devices.ts';
import { GOOGLE_SECTIONS, chainBreaks } from '../lib/owner-dashboard-pages.ts';
import { refusedSources } from '../lib/owner-dashboard-workspace.ts';
import { STATUS_SECTIONS, SECTION_NAMES } from '../lib/owner-dashboard.ts';
import { claudeCodeSessions, codexSessions, githubSlug, threadCounts } from '../scripts/device-sync-reporter.mjs';

/**
 * The picks the owner decided on #511 (21 Dec 2026): mail volume (sampled, `gmail.metadata`),
 * Script property names (names only), the scheduled agents with their prompt versions, and
 * Claude Code and Codex threads counted on the Mac. Synthetic data only: example names, ids,
 * links and folders; no real account, message, property value or token.
 */

const NOW = new Date('2026-12-18T15:00:00Z'); // Fri 18 Dec, 10:00 New York
const at = (iso) => Date.parse(iso);
const recorder = (handler) => {
  const calls = [];
  return { calls, fetcher: async (url, init = {}) => { calls.push({ url, init }); return handler(url, init); } };
};
/** A Gmail batch answer: an object is a 200 part, null a 404 (message gone), 'fail' a 500. */
const batch = (bodies) => [...bodies.flatMap((body, i) => ['--batch_z', 'Content-Type: application/http', `Content-ID: <response-part-${i}>`, '',
  body === 'fail' ? 'HTTP/1.1 500 Internal Server Error' : body ? 'HTTP/1.1 200 OK' : 'HTTP/1.1 404 Not Found', 'Content-Type: application/json; charset=UTF-8', '',
  JSON.stringify(body && body !== 'fail' ? body : { error: { code: body ? 500 : 404 } }), '']), '--batch_z--'].join('\r\n');
const paths = (init) => [...String(init.body).matchAll(/GET (\S+)/g)].map((match) => match[1]);

/* ---------- Mail volume ---------- */

test('#511 mail volume: a whole sample counts every day, quiet days as 0, and leaves sent mail and drafts out', () => {
  const messages = [
    { at: at('2026-12-18T14:00:00Z'), labels: ['INBOX'] },
    { at: at('2026-12-18T13:00:00Z'), labels: ['SENT'] },
    { at: at('2026-12-16T20:00:00Z'), labels: ['Label_3'] },
    { at: at('2026-12-16T19:00:00Z'), labels: ['DRAFT'] },
    { at: at('2026-12-01T12:00:00Z'), labels: ['INBOX'] },
  ];
  const result = mailVolumeDays(messages, true, NOW);
  assert.deepEqual(result.days.map((row) => row.day), ['2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18']);
  assert.deepEqual(result.days.map((row) => row.received), [0, 0, 0, 0, 1, 0, 1]);
  assert.equal(result.complete, true);
  assert.equal(result.sampled, 5);
});

test('#511 mail volume: days the sample does not reach in full are unknown, never 0', () => {
  const messages = [
    { at: at('2026-12-18T14:00:00Z'), labels: ['INBOX'] },
    { at: at('2026-12-17T14:00:00Z'), labels: ['INBOX'] },
    { at: at('2026-12-16T14:00:00Z'), labels: ['INBOX'] },
  ];
  const cut = mailVolumeDays(messages, false, NOW);
  assert.deepEqual(cut.days.map((row) => row.received), [null, null, null, null, null, 1, 1], 'the oldest sampled day may be partial, so it and every day before it are unknown');
  assert.equal(cut.complete, false);
  // A message whose date could not be read cuts the sample there, as if the list ended.
  const gap = mailVolumeDays([messages[0], null, messages[2]], true, NOW);
  assert.deepEqual(gap.days.map((row) => row.received), [null, null, null, null, null, null, null], 'only today was reached, and it may be partial');
  assert.equal(gap.sampled, 1);
  assert.equal(mailVolumeDays([], false, NOW).days.every((row) => row.received === null), true, 'nothing read is nothing counted');
});

test('#511 mail volume reads the newest 500 messages with at most 11 requests, dates and labels only', async () => {
  const ids = Array.from({ length: MAIL_VOLUME_SAMPLE }, (_, i) => ({ id: `m${i}` }));
  const { fetcher, calls } = recorder((url, init) => {
    if (url.includes('/messages?')) return Response.json({ messages: ids, nextPageToken: 'more' });
    const asked = paths(init);
    return new Response(batch(asked.map((path) => ({ internalDate: String(at('2026-12-18T12:00:00Z') - Number(/m(\d+)/.exec(path)[1]) * 3_600_000), labelIds: ['INBOX'] }))), { status: 200 });
  });
  const budget = new Budget();
  const value = await loadMailVolume(fetcher, budget, 'a-test', NOW);
  assert.equal(budget.used, 11, 'one list and ten batches of 50');
  assert.match(calls[0].url, /messages\?labelIds=INBOX&maxResults=500&fields=messages\(id\),nextPageToken$/, 'the newest 500 inbox messages (option B)');
  for (const call of calls.slice(1)) for (const path of paths(call.init)) assert.match(path, /\?format=minimal&fields=internalDate,labelIds$/, 'never a snippet, subject or body');
  assert.equal(value.sampled, 500);
  assert.equal(value.complete, false);
  // 500 messages an hour apart from 7:00 AM New York today reach back about 20 days, so all 7 days are whole (today has 0:00 to 7:00).
  assert.deepEqual(value.days.map((row) => row.received), [24, 24, 24, 24, 24, 24, 8]);
});

test('#511 mail volume throws when no date comes back, so the section keeps its last value', async () => {
  const { fetcher } = recorder((url) => (url.includes('/messages?') ? Response.json({ messages: [{ id: 'm1' }] }) : new Response(batch(['fail']), { status: 200 })));
  await assert.rejects(loadMailVolume(fetcher, new Budget(), 'a-test', NOW), /no message dates/);
  // A message deleted between the list and the batch answers 404: skipped, so the sample isn't cut there.
  const dated = { internalDate: String(at('2026-12-18T12:00:00Z')), labelIds: ['INBOX'] };
  const older = { internalDate: String(at('2026-12-16T12:00:00Z')), labelIds: ['INBOX'] };
  const { fetcher: gone } = recorder((url) => (url.includes('/messages?') ? Response.json({ messages: [{ id: 'm1' }, { id: 'm2' }, { id: 'm3' }] }) : new Response(batch([dated, null, older]), { status: 200 })));
  const value = await loadMailVolume(gone, new Budget(), 'a-test', NOW);
  assert.deepEqual([value.sampled, value.complete], [2, true], 'the deleted message is left out, the rest is whole');
  const limited = new Budget(1);
  const { fetcher: many } = recorder(() => Response.json({ messages: [{ id: 'm1' }] }));
  await assert.rejects(loadMailVolume(many, limited, 'a-test', NOW), BudgetExceeded, 'stops cleanly at the request limit');
});

test('#511 the mail volume reader never turns an unknown day into 0', () => {
  const snapshot = { refreshedAt: NOW.toISOString(), sections: { mailVolume: { value: { days: [{ day: '2026-12-17', received: null }, { day: '2026-12-18', received: 4 }, { day: 'bad' }], sampled: 9, complete: false }, updatedAt: NOW.toISOString(), error: null } } };
  const volume = readMailVolume(snapshot);
  assert.deepEqual(volume.days, [{ day: '2026-12-17', received: null }, { day: '2026-12-18', received: 4 }]);
  assert.deepEqual([volume.total, volume.countedDays], [4, 1]);
  assert.equal(readMailVolume({ refreshedAt: NOW.toISOString(), sections: {} }).total, null, 'not read yet is null');
});

/* ---------- Script property names ---------- */

test('#511 a ScriptProperties cell is kept only when it reads like a property name, never like a value', () => {
  for (const name of ['DASHBOARD_INGEST_SECRET', 'notionToken', 'sample.api-url', 'X']) assert.equal(scriptPropertyName(name), true, name);
  for (const value of ['', 'two words', 'sk-sample0123456789abcdefABCDEF', 'abcdefghij0123456789xyz', 'https://example.test/hook', '{"a":1}', 'A'.repeat(65), '9LIVES'])
    assert.equal(scriptPropertyName(value), false, value);
});

test('#511 Script property names: a pasted value is dropped before the configuration is saved, and names group by project', () => {
  const base = { Projects: [], NotionTasks: [], Calendars: [], DriveFolders: [], Highlights: [] };
  const check = configFromTabs({ ...base, ScriptProperties: [
    { Project: 'Sample dashboard', Property: 'SAMPLE_INGEST_SECRET' },
    { Project: 'Sample dashboard', Property: 'sampleToken0123456789abcdef' },
    { Project: 'Sample dashboard', Property: 'SAMPLE_INGEST_SECRET' },
    { Project: '', Property: 'SAMPLE_URL' },
  ] }, null);
  assert.equal(check.ok, true);
  assert.deepEqual(check.config.lists.scriptProperties.map((row) => row.Property), ['SAMPLE_INGEST_SECRET', 'SAMPLE_INGEST_SECRET', 'SAMPLE_URL']);
  assert.equal(JSON.stringify(check.config).includes('sampleToken0123456789abcdef'), false, 'the value-like cell is never stored');
  const value = sheetLists(check.config, 'sheet-sample').scriptProperties;
  assert.deepEqual(value.projects, [{ project: 'Sample dashboard', names: ['SAMPLE_INGEST_SECRET'] }, { project: 'Apps Script', names: ['SAMPLE_URL'] }]);
  assert.deepEqual([value.present, value.tab, value.columns], [true, 'ScriptProperties', ['Project', 'Property']]);
  const missing = sheetLists(configFromTabs(base, null).config, 'sheet-sample').scriptProperties;
  assert.equal(missing.present, false, 'no tab: Not set up, never 0');
  const snapshot = { refreshedAt: NOW.toISOString(), sections: { scriptProperties: { value: missing, updatedAt: NOW.toISOString(), error: null } } };
  assert.equal(readScriptProperties(snapshot).count, null);
});

/* ---------- Scheduled agents ---------- */

const scheduleFile = { version: 1, agents: [
  { name: 'Sample planner', runsOn: 'Claude scheduled task', where: 'cloud', days: 'daily', times: ['08:39', '25:00'], promptFile: 'agents/automations/sample-planner.md', readsLive: true },
  { name: 'Sample finisher', where: 'laptop', days: ['mon', 'thu', 'xyz'], every: '2h', between: ['08:00', '22:00'], promptFile: 'agents/automations/sample-finisher.prompt.md', appliedCommit: 'ABC1234' },
  { name: 'Sample escape', promptFile: '../secrets.md' },
  { promptFile: 'agents/automations/nameless.md' },
] };

test('#511 a schedule entry is checked field by field; a bad path or missing name drops it', () => {
  const [planner, finisher, escape, nameless] = scheduleFile.agents.map(agentSchedule);
  assert.deepEqual(planner.times, ['08:39'], 'an impossible time is dropped');
  assert.deepEqual([finisher.where, finisher.days, finisher.every, finisher.between, finisher.appliedCommit], ['', 'mon, thu', '2h', ['08:00', '22:00'], 'abc1234']);
  assert.equal(finisher.timeZone, 'America/New_York');
  assert.deepEqual([escape, nameless], [null, null]);
  assert.equal(onNewestPrompt({ readsLive: true, appliedCommit: '' }, 'aaaa1111'), true, 'reads its prompt on each run');
  assert.equal(onNewestPrompt({ readsLive: true, appliedCommit: '' }, ''), null, 'a prompt file with no history (missing): unknown');
  assert.equal(onNewestPrompt({ readsLive: false, appliedCommit: 'abc1234' }, 'abc1234ffff'), true);
  assert.equal(onNewestPrompt({ readsLive: false, appliedCommit: 'abc1234' }, 'def5678'), false);
  assert.equal(onNewestPrompt({ readsLive: false, appliedCommit: '' }, 'def5678'), null, 'no applied commit: unknown, never yes');
});

test('#511 scheduled agents: the file and the prompt versions in two requests; a missing file is Not set up', async () => {
  const contents = `https://api.github.com/repos/${AGENT_SCHEDULES.repo}/contents/${AGENT_SCHEDULES.path}?ref=staging`;
  const { fetcher, calls } = recorder((url, init) => {
    if (url === contents) return new Response(JSON.stringify(scheduleFile), { status: 200 });
    const body = JSON.parse(init.body);
    assert.deepEqual([body.variables.p0, body.variables.p1, body.variables.ref], ['agents/automations/sample-planner.md', 'agents/automations/sample-finisher.prompt.md', 'staging']);
    return Response.json({ data: { repository: { object: { f0: { nodes: [{ oid: 'aaaa1111', committedDate: '2026-12-10T00:00:00Z' }] }, f1: { nodes: [{ oid: 'bbbb2222', committedDate: '2026-12-11T00:00:00Z' }] } } } } });
  });
  const budget = new Budget();
  const value = await loadAgentSchedules(fetcher, budget, { GITHUB_TOKEN: 'gh-test' });
  assert.equal(budget.used, 2);
  assert.equal(calls[0].init.headers.Accept, 'application/vnd.github.raw+json');
  assert.deepEqual(value.agents.map((agent) => [agent.name, agent.version, agent.onNewest]), [['Sample planner', 'aaaa1111', true], ['Sample finisher', 'bbbb2222', false]]);
  const missing = await loadAgentSchedules(recorder(() => new Response('{}', { status: 404 })).fetcher, new Budget(), { GITHUB_TOKEN: 'gh-test' });
  assert.deepEqual([missing.present, missing.agents], [false, []]);
  await assert.rejects(loadAgentSchedules(recorder(() => new Response('not json', { status: 200 })).fetcher, new Budget(), { GITHUB_TOKEN: 'gh-test' }), /not valid JSON/);
  await assert.rejects(loadAgentSchedules(recorder(() => new Response('{}', { status: 403 })).fetcher, new Budget(), { GITHUB_TOKEN: 'gh-test' }), /HTTP 403/);
});

test('#511 a failed version read keeps the schedules and shows "on the newest" as unknown, never yes', async () => {
  const { fetcher } = recorder((url) => (url.includes('/contents/') ? new Response(JSON.stringify(scheduleFile), { status: 200 }) : new Response('{}', { status: 502 })));
  const value = await loadAgentSchedules(fetcher, new Budget(), { GITHUB_TOKEN: 'gh-test' });
  assert.equal(value.versionsRead, false);
  assert.deepEqual(value.agents.map((agent) => agent.onNewest), [true, null], 'the live reader is still on its newest prompt; the other is unknown');
  const snapshot = { refreshedAt: NOW.toISOString(), sections: { agentSchedules: { value, updatedAt: NOW.toISOString(), error: null } } };
  const read = readAgentSchedules(snapshot);
  assert.deepEqual([read.present, read.onNewest, read.known, read.unknown], [true, 1, 1, 1]);
  // Review of #532: when no agent's state is known the total is unknown, never 0.
  const blind = { ...value, agents: value.agents.map((agent) => ({ ...agent, onNewest: null })) };
  const none = readAgentSchedules({ refreshedAt: NOW.toISOString(), sections: { agentSchedules: { value: blind, updatedAt: NOW.toISOString(), error: null } } });
  assert.deepEqual([none.onNewest, none.known, none.unknown], [null, 0, 2]);
  assert.equal(readAgentSchedules({ refreshedAt: NOW.toISOString(), sections: {} }).onNewest, null, 'not read yet');
});

/* ---------- Sections, access fixes and chain breaks ---------- */

test('#511 the three new sections are status sections; a refused one names its setting', () => {
  for (const name of ['mailVolume', 'scriptProperties', 'agentSchedules']) assert.ok(SECTION_NAMES.includes(name) && STATUS_SECTIONS.includes(name), name);
  assert.ok(GOOGLE_SECTIONS.includes('scriptProperties'), 'Script property names show on the Google Workspace page');
  const snapshot = { refreshedAt: NOW.toISOString(), sections: {
    mailVolume: { value: null, updatedAt: null, error: 'Google access has expired or was revoked. Run the consent helper again.' },
    agentSchedules: { value: null, updatedAt: null, error: 'Source API returned HTTP 403' },
  } };
  const refused = refusedSources(snapshot).map((row) => row.source);
  assert.ok(refused.includes('Gmail (mail volume)') && refused.includes('GitHub (agent schedules)'), refused.join(', '));
  assert.ok(chainBreaks(snapshot, NOW).some((row) => row.what === 'GitHub (agent schedules)' && row.who.tone === 'you'));
});

/* ---------- Claude threads ---------- */

test('#511 a device report carries thread counts only; odd repository names are dropped', () => {
  const report = { generatedAt: NOW.toISOString(), repos: [], providers: [], threads: { days: 7, repos: [
    { repo: 'sample-org/app', claudeCode: 3, codex: 2, title: 'never kept' },
    { repo: '../../etc', claudeCode: 1, codex: 0 },
    { repo: '../etc', claudeCode: 1, codex: 0 },
    { repo: '..', claudeCode: 1, codex: 0 },
    { repo: 'Sample Folder', claudeCode: 1, codex: -4 },
  ], other: { claudeCode: 5, codex: 'x' } } };
  const check = validateDeviceReport(report);
  assert.equal(check.ok, true);
  assert.deepEqual(check.report.threads, { days: 7, repos: [{ repo: 'sample-org/app', claudeCode: 3, codex: 2 }, { repo: 'Sample Folder', claudeCode: 1, codex: 0 }], other: { claudeCode: 5, codex: 0 } });
  assert.equal(validateDeviceReport({ generatedAt: NOW.toISOString() }).report.threads, null, 'a reporter older than #511 sends none');
});

test('#511 the threads reader counts one project\'s repositories and is unknown, never 0, without a report', () => {
  const devices = { value: { threads: { days: 7, repos: [{ repo: 'sample-org/app', claudeCode: 3, codex: 2 }, { repo: 'sample-org/docs', claudeCode: 1, codex: 0 }, { repo: 'other-org/site', claudeCode: 4, codex: 4 }], other: { claudeCode: 2, codex: 9 } } }, updatedAt: NOW.toISOString(), error: null };
  const mine = readThreads(devices, ['sample-org/App', 'sample-org/docs']);
  assert.deepEqual([mine.claudeCode, mine.codex, mine.rows.length, mine.other], [4, 2, 2, null]);
  assert.deepEqual(readThreads(devices).other, { claudeCode: 2, codex: 9 });
  const none = readThreads({ value: null, updatedAt: null, error: 'Not set up' }, ['sample-org/app']);
  assert.deepEqual([none.read, none.claudeCode, none.codex], [false, null, null]);
  const old = readThreads({ value: { repos: [] }, updatedAt: NOW.toISOString(), error: null }, ['sample-org/app']);
  assert.equal(old.claudeCode, null, 'a report without threads is not "no threads"');
});

test('#511 the reporter counts Claude Code and Codex sessions by start time and repository, never reading their text', async () => {
  const root = mkdtempSync(join(tmpdir(), 'threads-'));
  try {
    const claude = join(root, 'claude'), codex = join(root, 'codex');
    const write = (path, lines, mtime) => { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, lines.map((line) => JSON.stringify(line)).join('\n')); if (mtime) utimesSync(path, mtime, mtime); };
    write(join(claude, 'proj-a', 's1.jsonl'), [{ type: 'summary' }, { type: 'user', cwd: '/work/app', timestamp: '2026-12-17T10:00:00Z', message: 'never read past the first cwd line' }]);
    write(join(claude, 'proj-a', 's2.jsonl'), [{ type: 'user', cwd: '/work/app/.claude/worktrees/x', timestamp: '2026-12-01T10:00:00Z' }], new Date('2026-12-01T10:00:00Z'));
    write(join(claude, 'proj-a', 's3.jsonl'), [{ type: 'user', cwd: '/notes', timestamp: '2026-12-16T10:00:00Z' }]);
    write(join(claude, 'proj-a', 'sub', 'agent.jsonl'), [{ type: 'user', cwd: '/work/app', timestamp: '2026-12-17T10:00:00Z' }]);
    write(join(claude, 'proj-a', 'agent-1a2b.jsonl'), [{ type: 'user', cwd: '/work/app', timestamp: '2026-12-17T10:00:00Z' }]);
    write(join(claude, 'proj-a', 's4.jsonl'), [{ type: 'user', isSidechain: true, cwd: '/work/app', timestamp: '2026-12-17T10:00:00Z' }]);
    write(join(codex, '2026', '12', '17', 'rollout-1.jsonl'), [{ type: 'session_meta', timestamp: '2026-12-17T09:00:00Z', payload: { cwd: '/work/app', timestamp: '2026-12-17T08:59:00Z' } }]);
    write(join(codex, '2026', '12', '01', 'rollout-2.jsonl'), [{ type: 'session_meta', payload: { cwd: '/work/app', timestamp: '2026-12-01T09:00:00Z' } }]);
    write(join(codex, '2026', '12', '17', 'notes.txt'), [{ type: 'session_meta', payload: { cwd: '/work/app', timestamp: '2026-12-17T09:00:00Z' } }]);
    const since = NOW.getTime() - 7 * 86_400_000;
    assert.deepEqual(claudeCodeSessions(claude, since).map((row) => row.cwd).sort(), ['/notes', '/work/app'], 'old and subagent files are not sessions');
    assert.deepEqual(codexSessions(codex, since).map((row) => row.cwd), ['/work/app']);
    const lookup = async (cwd) => (cwd.startsWith('/work/app') ? 'sample-org/app' : null);
    assert.deepEqual(await threadCounts({ claudeRoot: claude, codexRoot: codex, now: NOW, lookup }), { days: 7, repos: [{ repo: 'sample-org/app', claudeCode: 1, codex: 1 }], other: { claudeCode: 1, codex: 0 } });
  } finally { rmSync(root, { recursive: true, force: true }); }
  assert.equal(githubSlug('git@github.com:sample-org/app.git'), 'sample-org/app');
  assert.equal(githubSlug('https://github.com/sample-org/app'), 'sample-org/app');
  assert.equal(githubSlug('https://gitlab.example.test/sample-org/app.git'), '');
});
