import assert from 'node:assert/strict';
import test from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { OWNER_DASHBOARD_API } from '../lib/owner-dashboard.ts';
import { ownerDashboardRequest } from '../lib/owner-dashboard-server.ts';
import { footerRunFrom, footersRequest, unzipEntry } from '../lib/owner-dashboard-footers.ts';
import { footerRunLine, footerView } from '../lib/owner-dashboard-footers-view.ts';

/**
 * AI footer cleanup tile (PORT-312). Every token, run and count here is a
 * fictional test value; no real token appears in this file.
 */

const site = 'https://portfolio.example';
const API = `${OWNER_DASHBOARD_API}/footers`;
const owner = { 'oai-authenticated-user-id': 'owner', 'oai-authenticated-user-email': 'forgekeeper@gemsforge.com' };
const other = { 'oai-authenticated-user-id': 'someone', 'oai-authenticated-user-email': 'someone@example.com' };
const TOKEN = 'projects-token-test-value';
const env = { PROJECTS_TOKEN: TOKEN };
const NOW = new Date('2026-12-17T16:00:00Z');

/** A one-entry zip, deflated or stored, with sizes only in the central directory (as streamed zips have). */
function zipOf(name, body, { stored = false } = {}) {
  const raw = Buffer.from(body);
  const data = stored ? raw : deflateRawSync(raw);
  const nameBytes = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(0x08, 6); local.writeUInt16LE(stored ? 0 : 8, 8); local.writeUInt16LE(nameBytes.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(stored ? 0 : 8, 10); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(raw.length, 24); central.writeUInt16LE(nameBytes.length, 28); central.writeUInt32LE(0, 42);
  const cdOffset = local.length + nameBytes.length + data.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(central.length + nameBytes.length, 12); end.writeUInt32LE(cdOffset, 16);
  return new Uint8Array(Buffer.concat([local, nameBytes, data, central, nameBytes, end]));
}

const report = (over = {}) => JSON.stringify({ apply: true, scope: 'items updated since 2026-12-15', found: 89, changed: 87, skipped: 2, changed_urls: [], skipped_urls: [], found_urls: [], ...over });
const run = (id, status = 'completed', over = {}) => ({ id, status, html_url: `https://github.com/GemsForge/.github/actions/runs/${id}`, updated_at: '2026-12-17T14:27:00Z', created_at: '2026-12-17T14:25:50Z', ...over });

/** A fake GitHub answering by URL; records every call. */
function fakeGitHub({ runs = [run(11)], artifacts = { 11: report() }, dispatch = () => Response.json({ workflow_run_id: 12, html_url: 'https://github.com/GemsForge/.github/actions/runs/12' }), listStatus = 200 } = {}) {
  const calls = [];
  const fetcher = async (url, init = {}) => {
    calls.push({ url, init, body: init.body ? JSON.parse(init.body) : null });
    if (url.includes('/dispatches')) return dispatch();
    if (url.includes('/workflows/strip-ai-attribution.yml/runs')) return listStatus === 200 ? Response.json({ workflow_runs: runs }) : new Response('{}', { status: listStatus });
    const list = url.match(/\/runs\/(\d+)\/artifacts/);
    if (list) return Response.json({ artifacts: artifacts[list[1]] ? [{ id: Number(list[1]) * 100, name: 'ai-footer-cleanup', expired: false }] : [] });
    const zip = url.match(/\/artifacts\/(\d+)\/zip$/);
    if (zip) return new Response(zipOf('ai-footer-cleanup.json', artifacts[Number(zip[1]) / 100]));
    throw new Error(`unexpected request ${url}`);
  };
  return { fetcher, calls };
}

const call = (fetcher, { method = 'GET', origin = site, e = env } = {}) =>
  footersRequest(new Request(site + API, { method, headers: { ...owner, ...(method === 'POST' ? { Origin: origin, 'Content-Type': 'application/json' } : {}) }, body: method === 'POST' ? '{}' : undefined }), e, fetcher, NOW);

test('footer routes are owner-only through the dashboard API', async () => {
  for (const method of ['GET', 'POST']) {
    assert.equal((await ownerDashboardRequest(new Request(site + API, { method, headers: { Origin: site } }), {})).status, 401);
    assert.equal((await ownerDashboardRequest(new Request(site + API, { method, headers: { ...other, Origin: site } }), {})).status, 403);
  }
});

test('unzipEntry reads deflated and stored entries from the central directory', async () => {
  assert.equal(await unzipEntry(zipOf('a.json', '{"x":1}'), 'a.json'), '{"x":1}');
  assert.equal(await unzipEntry(zipOf('a.json', 'plain', { stored: true }), 'a.json'), 'plain');
  assert.equal(await unzipEntry(zipOf('a.json', 'x'), 'b.json'), null);
  assert.equal(await unzipEntry(new Uint8Array([1, 2, 3]), 'a.json'), null);
});

test('waiting is found minus changed on a cleanup run and found on a dry run', () => {
  assert.equal(footerRunFrom(run(1), JSON.parse(report())).waiting, 2);
  assert.equal(footerRunFrom(run(1), JSON.parse(report({ apply: false, changed: 0 }))).waiting, 89);
  assert.equal(footerRunFrom(run(1), { found: 'many' }), null, 'a malformed report is not a zero');
});

test('GET answers the newest finished run with counts and the run in progress, never the token', async () => {
  const { fetcher, calls } = fakeGitHub({ runs: [run(13, 'in_progress'), run(12), run(11)], artifacts: { 11: report() } });
  const response = await call(fetcher);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  const text = await response.text();
  assert.ok(!text.includes(TOKEN));
  const body = JSON.parse(text);
  assert.equal(body.configured, true);
  assert.equal(body.running.url, 'https://github.com/GemsForge/.github/actions/runs/13');
  assert.equal(body.last.id, 11, 'run 12 has no artifact, so the next run with counts is used');
  assert.equal(body.last.waiting, 2);
  assert.ok(calls.every((c) => c.init.headers.Authorization === `Bearer ${TOKEN}`));
});

test('GET without PROJECTS_TOKEN reads with the dashboard token and names the missing secret', async () => {
  const { fetcher, calls } = fakeGitHub();
  const body = await (await call(fetcher, { e: { GITHUB_TOKEN: 'read-test' } })).json();
  assert.equal(body.configured, false);
  assert.match(body.setup, /PROJECTS_TOKEN/);
  assert.equal(calls[0].init.headers.Authorization, 'Bearer read-test');
});

test('a failed read is a plain error, never a zero count', async () => {
  const { fetcher } = fakeGitHub({ listStatus: 401 });
  const response = await call(fetcher);
  assert.equal(response.status, 502);
  const body = await response.json();
  assert.match(body.error, /refused/);
  assert.equal(body.last, undefined);
  assert.equal((await call(fakeGitHub().fetcher, { e: {} })).status, 502, 'no token at all');
});

test('POST dispatches a real cleanup on main', async () => {
  const { fetcher, calls } = fakeGitHub();
  const response = await call(fetcher, { method: 'POST' });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { runUrl: 'https://github.com/GemsForge/.github/actions/runs/12', startedAt: NOW.toISOString() });
  const dispatch = calls.find((c) => c.url.includes('/dispatches'));
  assert.equal(dispatch.url, 'https://api.github.com/repos/GemsForge/.github/actions/workflows/strip-ai-attribution.yml/dispatches');
  assert.deepEqual(dispatch.body, { ref: 'main', inputs: { dry_run: 'false', days: '2' }, return_run_details: true });
});

test('POST is refused cross-origin, without the secret, while running, and on a GitHub refusal', async () => {
  assert.equal((await call(fakeGitHub().fetcher, { method: 'POST', origin: 'https://evil.example' })).status, 403);
  const unset = await call(fakeGitHub().fetcher, { method: 'POST', e: { GITHUB_TOKEN: 'read-test' } });
  assert.equal(unset.status, 503);
  assert.match((await unset.json()).error, /PROJECTS_TOKEN/);
  const busy = fakeGitHub({ runs: [run(13, 'queued'), run(11)] });
  assert.equal((await call(busy.fetcher, { method: 'POST' })).status, 409);
  assert.ok(!busy.calls.some((c) => c.url.includes('/dispatches')));
  const refused = await call(fakeGitHub({ dispatch: () => new Response('{}', { status: 403 }) }).fetcher, { method: 'POST' });
  assert.equal(refused.status, 502);
  assert.match((await refused.json()).error, /Nothing was changed/);
  assert.equal((await call(fakeGitHub().fetcher, { method: 'PUT' })).status, 405);
});

test('the tile words: count, disabled while running, no zero on error, stale after two days', () => {
  const status = { configured: true, setup: null, workflowUrl: 'x', running: null, last: footerRunFrom(run(11), JSON.parse(report())) };
  const ready = footerView({ phase: 'ready', status }, NOW);
  assert.equal(ready.summary, '2 footers waiting');
  assert.equal(ready.tone, 'warn');
  assert.deepEqual(ready.button, { label: 'Clean up now', disabled: false });
  assert.equal(ready.stale, undefined);
  assert.deepEqual(footerView({ phase: 'ready', status: { ...status, running: { url: 'u', startedAt: 's' } } }, NOW).button, { label: 'Cleanup running…', disabled: true });
  assert.equal(footerView({ phase: 'ready', status }, NOW, true).button.label, 'Starting…');
  assert.equal(footerView({ phase: 'ready', status: { ...status, configured: false } }, NOW).button.disabled, true);
  const failed = footerView({ phase: 'error', error: 'GitHub refused.' }, NOW);
  assert.equal(failed.summary, 'Unavailable');
  assert.ok(!/\b0\b/.test(failed.summary));
  assert.equal(failed.button.disabled, true);
  assert.equal(footerView({ phase: 'ready', status: { ...status, last: { ...status.last, waiting: 0 } } }, NOW).summary, 'None waiting');
  assert.match(footerView({ phase: 'ready', status }, new Date('2026-12-21T00:00:00Z')).stale, /Stale/);
  assert.equal(footerView({ phase: 'ready', status: { ...status, last: null } }, NOW).summary, 'No runs yet');
  assert.match(footerRunLine(status), /Found 89 · removed 87 · 2 left/);
});

test('an artifact that vanishes before download falls back to an older run, not a 502', async () => {
  const { fetcher } = fakeGitHub({ runs: [run(12), run(11)], artifacts: { 11: report() } });
  const flaky = async (url, init) => (url.endsWith('/artifacts/1200/zip') ? new Response('', { status: 410 }) : url.includes('/runs/12/artifacts') ? Response.json({ artifacts: [{ id: 1200, name: 'ai-footer-cleanup', expired: false }] }) : fetcher(url, init));
  const response = await call(flaky);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).last.id, 11);
});
