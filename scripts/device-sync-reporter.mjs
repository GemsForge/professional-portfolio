#!/usr/bin/env node
/**
 * Device ↔ cloud sync reporter (#300).
 *
 * Runs on the owner's Mac (launchd, every 15 minutes; see
 * scripts/com.gemsforge.device-sync.plist) and POSTs one status report to the
 * dashboard's owner-only ingest route, `POST /api/owner-dashboard/devices`,
 * with `Authorization: Bearer <token>`. It only reads; it never commits,
 * pushes, pulls or changes a sync client. File names and paths stay on the
 * Mac: the report carries repository folder names, branches and counts.
 *
 * #511 adds Claude threads: how many Claude Code and Codex sessions started in
 * each repository in the last 7 days (owner decision, 21 Dec 2026). Only the
 * session files' folder and start time are read, never a title, prompt or
 * reply, and only the repository (its GitHub owner/name) and the counts are
 * sent. claude.ai chats have no local files or API, so they aren't counted.
 *
 * Config: ~/.config/gemsforge/device-sync.json (override with DEVICE_SYNC_CONFIG)
 *   {
 *     "endpoint": "https://<site>/api/owner-dashboard/devices",
 *     "reposRoot": "~/GitRepositories",          // optional, this is the default
 *     "fetch": true,                              // `git fetch` before counting "behind"
 *     "threads": true                             // count Claude Code and Codex sessions (#511)
 *   }
 * Token: DEVICE_SYNC_TOKEN, else the macOS Keychain item "gemsforge-device-sync"
 * (`security add-generic-password -s gemsforge-device-sync -a "$USER" -w`).
 *
 * `--dry-run` prints the report instead of sending it.
 */
import { execFile } from 'node:child_process';
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const HOME = homedir();
/** Expands a leading `~` to the home folder. */
export const expand = (path) => (path.startsWith('~') ? join(HOME, path.slice(1)) : path);

/**
 * Environment for child commands. launchd runs without a terminal, so git must
 * fail at once instead of waiting for a password or passphrase prompt that no
 * one can answer (GIT_TERMINAL_PROMPT=0, no askpass, SSH in batch mode).
 */
export const CHILD_ENV = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS: '', GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? 'ssh -o BatchMode=yes' };

/** Runs a command and returns its trimmed stdout, or null when it fails or times out. */
async function out(command, args, options = {}) {
  try { return (await run(command, args, { timeout: 60_000, maxBuffer: 8 * 1024 * 1024, env: CHILD_ENV, ...options })).stdout.trim(); }
  catch { return null; }
}

/**
 * Git status of one repository: uncommitted files (`git status --porcelain`),
 * commits not on the upstream (unpushed) and upstream commits not here (behind).
 * Without an upstream branch, unpushed and behind are 0 and the branch says so.
 */
export async function repoStatus(dir, { fetch = true } = {}) {
  const git = (...args) => out('git', ['-C', dir, ...args]);
  const name = basename(dir);
  const branch = await git('rev-parse', '--abbrev-ref', 'HEAD');
  if (branch === null) return { name, branch: '', uncommitted: 0, unpushed: 0, behind: 0, error: 'git could not read it' };
  const status = await git('status', '--porcelain');
  const upstream = await git('rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}');
  if (upstream && fetch) await git('fetch', '--quiet', '--no-tags');
  const ahead = upstream ? await git('rev-list', '--count', '@{u}..HEAD') : '0';
  const behind = upstream ? await git('rev-list', '--count', 'HEAD..@{u}') : '0';
  return {
    name, branch: upstream ? branch : `${branch} (no upstream)`,
    uncommitted: status ? status.split('\n').filter(Boolean).length : 0,
    unpushed: Number(ahead) || 0, behind: Number(behind) || 0, error: '',
  };
}

/** Every git repository directly under `root` (folders with a `.git`). */
export function findRepos(root) {
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && existsSync(join(root, entry.name, '.git')))
    .map((entry) => join(root, entry.name));
}

/**
 * Sync state of recently changed files under each cloud folder, read with
 * Foundation's ubiquitous-item keys, which iCloud Drive and File Provider
 * clients (Google Drive for desktop, OneDrive) both answer. Only files changed
 * in the last 7 days are checked (found with Spotlight), so a run stays short.
 * A provider whose folder is missing, or when Swift is unavailable, reports
 * unknown counts with a note instead of a guess.
 */
const SWIFT_CHECK = `
import Foundation
var pending = 0, failed = 0
while let line = readLine() {
  let url = URL(fileURLWithPath: line)
  guard let v = try? url.resourceValues(forKeys: [.ubiquitousItemIsUploadedKey, .ubiquitousItemIsUploadingKey, .ubiquitousItemUploadingErrorKey, .isDirectoryKey]) else { continue }
  if v.isDirectory == true { continue }
  if v.ubiquitousItemUploadingError != nil { failed += 1 } else if v.ubiquitousItemIsUploaded == false || v.ubiquitousItemIsUploading == true { pending += 1 }
}
print("\\(pending) \\(failed)")
`;

/** The cloud folders checked: Google Drive for desktop, iCloud Drive and OneDrive. */
export function providerRoots() {
  const cloud = join(HOME, 'Library', 'CloudStorage');
  const mounted = existsSync(cloud) ? readdirSync(cloud) : [];
  const find = (prefix) => mounted.filter((name) => name.startsWith(prefix)).map((name) => join(cloud, name));
  return [
    { name: 'Google Drive', roots: find('GoogleDrive-') },
    { name: 'iCloud Drive', roots: [join(HOME, 'Library', 'Mobile Documents', 'com~apple~CloudDocs')].filter(existsSync) },
    { name: 'OneDrive', roots: find('OneDrive') },
  ];
}

/** Pending and failed uploads for one provider, or unknown with a reason. */
export async function providerStatus({ name, roots }) {
  if (!roots.length) return { name, pending: null, failed: null, note: 'Folder not found on this Mac' };
  const files = [];
  for (const root of roots) {
    const found = await out('mdfind', ['-onlyin', root, 'kMDItemFSContentChangeDate >= $time.today(-7)']);
    if (found) files.push(...found.split('\n').filter(Boolean));
  }
  if (!files.length) return { name, pending: 0, failed: 0, note: 'No files changed in 7 days' };
  return checkWithScriptFile(name, files);
}

/** Runs the Swift check as a temporary script file with the paths on stdin (at most 5,000). */
async function checkWithScriptFile(name, files) {
  const { writeFileSync, mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(join(tmpdir(), 'device-sync-'));
  try {
    const script = join(dir, 'check.swift');
    writeFileSync(script, SWIFT_CHECK);
    const stdout = await new Promise((resolve) => {
      const child = execFile('swift', [script], { timeout: 180_000, maxBuffer: 1024 * 1024 }, (error, text) => resolve(error ? null : text.trim()));
      child.stdin.end(files.slice(0, 5000).join('\n'));
    });
    if (stdout === null) return { name, pending: null, failed: null, note: 'Swift is unavailable; install the Xcode command line tools' };
    return parseCounts(name, stdout, files.length);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** Reads "pending failed" from the Swift check. */
function parseCounts(name, text, checked) {
  const [pending, failed] = text.split(/\s+/).map(Number);
  if (!Number.isFinite(pending) || !Number.isFinite(failed)) return { name, pending: null, failed: null, note: 'Sync state could not be read' };
  return { name, pending, failed, note: `${checked} recent file${checked === 1 ? '' : 's'} checked` };
}

/** Days of sessions the thread counts cover (#511). */
export const THREAD_DAYS = 7;
/** Bytes read from the start of a session file to find its folder and start time. */
const HEAD_BYTES = 256 * 1024; // lines are parsed in memory until one has a folder; only folder and time are kept

/** Calls `pick` on each JSON line in the first {@link HEAD_BYTES} of a file and returns its first non-null answer. */
function firstLine(file, pick) {
  let fd;
  try {
    fd = openSync(file, 'r');
    const buffer = Buffer.alloc(HEAD_BYTES);
    const lines = buffer.subarray(0, readSync(fd, buffer, 0, HEAD_BYTES, 0)).toString('utf8').split('\n');
    for (const line of lines) {
      let row;
      try { row = JSON.parse(line); } catch { continue; }
      const hit = pick(row);
      if (hit) return hit;
    }
  } catch { /* unreadable file: not counted */ } finally { if (fd !== undefined) closeSync(fd); }
  return null;
}

const startOf = (cwd, at) => (typeof cwd === 'string' && cwd && Number.isFinite(Date.parse(at)) ? { cwd, at: Date.parse(at) } : null);
const entries = (dir) => { try { return readdirSync(dir, { withFileTypes: true }); } catch { return []; } };

/**
 * Claude Code sessions started since `since` (ms): one file per session,
 * `<root>/<project folder>/<session id>.jsonl`; its first line with a `cwd`
 * gives the folder and start time. Subagent files sit in subfolders and are
 * not sessions. Files not changed since `since` are skipped unread.
 */
export function claudeCodeSessions(root, since) {
  const sessions = [];
  for (const project of entries(root).filter((entry) => entry.isDirectory())) {
    for (const file of entries(join(root, project.name)).filter((entry) => entry.isFile() && entry.name.endsWith('.jsonl'))) {
      const path = join(root, project.name, file.name);
      try { if (statSync(path).mtimeMs < since) continue; } catch { continue; }
      if (file.name.startsWith('agent-')) continue; // a subagent's transcript, not a session the owner started
      const start = firstLine(path, (row) => (row?.isSidechain === true ? false : startOf(row?.cwd, row?.timestamp)));
      if (start && start.at >= since) sessions.push(start);
    }
  }
  return sessions;
}

/**
 * Codex sessions started since `since` (ms): `<root>/YYYY/MM/DD/rollout-*.jsonl`,
 * whose first line (`session_meta`) has the folder and start time. Only the day
 * folders from the day before `since` on are opened.
 */
export function codexSessions(root, since) {
  const sessions = [];
  const first = new Date(since - 86_400_000).toISOString().slice(0, 10);
  for (const year of entries(root).filter((entry) => entry.isDirectory() && /^\d{4}$/.test(entry.name))) {
    for (const month of entries(join(root, year.name)).filter((entry) => entry.isDirectory() && /^\d{2}$/.test(entry.name))) {
      for (const day of entries(join(root, year.name, month.name)).filter((entry) => entry.isDirectory() && /^\d{2}$/.test(entry.name))) {
        if (`${year.name}-${month.name}-${day.name}` < first) continue;
        const dir = join(root, year.name, month.name, day.name);
        for (const file of entries(dir).filter((entry) => entry.isFile() && /^rollout-.*\.jsonl$/.test(entry.name))) {
          const start = firstLine(join(dir, file.name), (row) => (row?.type === 'session_meta' ? startOf(row.payload?.cwd, row.payload?.timestamp ?? row.timestamp) : null));
          if (start && start.at >= since) sessions.push(start);
        }
      }
    }
  }
  return sessions;
}

/** GitHub `owner/name` from a remote URL, or '' for any other host. Exported for tests. */
export const githubSlug = (url) => /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(url ?? '')?.[1] ?? '';

/**
 * The repository a session folder belongs to: its GitHub `owner/name`, else
 * the main checkout's folder name, or null outside any repository. A worktree
 * counts for its main repository. A folder that no longer exists (a removed
 * worktree) is looked up from its nearest existing parent.
 */
export async function repoForFolder(folder) {
  let dir = folder;
  while (!existsSync(dir) && dirname(dir) !== dir) dir = dirname(dir);
  if (dir === HOME || dirname(dir) === dir) return null;
  const common = await out('git', ['-C', dir, 'rev-parse', '--path-format=absolute', '--git-common-dir']);
  if (!common) return null;
  const slug = githubSlug(await out('git', ['--git-dir', common, 'remote', 'get-url', 'origin']));
  return slug || basename(common === '.git' || common.endsWith('/.git') ? dirname(common) : common);
}

/**
 * Claude Code and Codex sessions per repository over the last {@link THREAD_DAYS}
 * days (#511): counts only. Sessions outside any repository are in `other`.
 */
export async function threadCounts({ claudeRoot = join(HOME, '.claude', 'projects'), codexRoot = join(HOME, '.codex', 'sessions'), now = new Date(), lookup = repoForFolder } = {}) {
  const since = now.getTime() - THREAD_DAYS * 86_400_000;
  const repos = new Map();
  const other = { claudeCode: 0, codex: 0 };
  const known = new Map();
  for (const [tool, sessions] of [['claudeCode', claudeCodeSessions(claudeRoot, since)], ['codex', codexSessions(codexRoot, since)]]) {
    for (const { cwd } of sessions) {
      if (!known.has(cwd)) known.set(cwd, await lookup(cwd));
      const repo = known.get(cwd);
      if (!repo) { other[tool] += 1; continue; }
      const row = repos.get(repo) ?? { repo, claudeCode: 0, codex: 0 };
      row[tool] += 1;
      repos.set(repo, row);
    }
  }
  return { days: THREAD_DAYS, repos: [...repos.values()].sort((a, b) => a.repo.localeCompare(b.repo)), other };
}

/** Builds the full report. */
export async function buildReport(config, now = new Date()) {
  const repos = [];
  for (const dir of findRepos(expand(config.reposRoot ?? '~/GitRepositories'))) repos.push(await repoStatus(dir, { fetch: config.fetch !== false }));
  const providers = [];
  for (const provider of providerRoots()) providers.push(await providerStatus(provider));
  return {
    device: (config.device ?? hostname().replace(/\.local$/, '')).slice(0, 80),
    generatedAt: now.toISOString(),
    repos, providers,
    // Claude threads (#511): session counts per repository, unless the config switches them off.
    threads: config.threads === false ? null : await threadCounts({ now }),
  };
}

/** The ingest token: DEVICE_SYNC_TOKEN, else the Keychain item. */
async function token() {
  if (process.env.DEVICE_SYNC_TOKEN) return process.env.DEVICE_SYNC_TOKEN;
  return out('security', ['find-generic-password', '-s', 'gemsforge-device-sync', '-w']);
}

async function main() {
  const configPath = expand(process.env.DEVICE_SYNC_CONFIG ?? '~/.config/gemsforge/device-sync.json');
  const config = existsSync(configPath) ? JSON.parse(readFileSync(configPath, 'utf8')) : {};
  const report = await buildReport(config);
  if (process.argv.includes('--dry-run')) { console.log(JSON.stringify(report, null, 2)); return; }
  if (!/^https:\/\//.test(config.endpoint ?? '')) throw new Error(`Set an https "endpoint" in ${configPath}.`);
  const secret = await token();
  if (!secret) throw new Error('No device sync token: set DEVICE_SYNC_TOKEN or the Keychain item gemsforge-device-sync.');
  const response = await fetch(config.endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` }, body: JSON.stringify(report) });
  if (!response.ok) throw new Error(`The dashboard answered ${response.status}: ${(await response.text()).slice(0, 200)}`);
  console.log(`Sent at ${report.generatedAt}: ${report.repos.length} repositories, ${report.providers.length} sync clients${report.threads ? `, sessions in ${report.threads.repos.length} repositories` : ''}.`);
}

// Compare as file URLs so a path with spaces or other escaped characters still runs main().
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch((error) => { console.error(error.message); process.exit(1); });
