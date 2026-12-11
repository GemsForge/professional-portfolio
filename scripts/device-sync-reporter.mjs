#!/usr/bin/env node
/**
 * Device ↔ cloud sync reporter (#300).
 *
 * Runs on the owner's Mac (launchd, every 15 minutes; see
 * scripts/com.gemsforge.device-sync.plist) and POSTs one status report to the
 * dashboard's owner-only ingest route, `POST /api/owner-dashboard/devices`,
 * with `Authorization: Bearer <token>`. It only reads; it never commits,
 * pushes, pulls or changes a sync client. File names and paths stay on the
 * Mac: the report carries repository folder names, counts, and the workbook
 * names from the config file.
 *
 * Config: ~/.config/gemsforge/device-sync.json (override with DEVICE_SYNC_CONFIG)
 *   {
 *     "endpoint": "https://<site>/api/owner-dashboard/devices",
 *     "reposRoot": "~/GitRepositories",          // optional, this is the default
 *     "fetch": true,                              // `git fetch` before counting "behind"
 *     "workbooks": [{ "name": "Budget", "local": "~/Documents/Budget.xlsx", "cloud": "~/Library/CloudStorage/OneDrive-Personal/Budget.xlsx" }]
 *   }
 * Token: DEVICE_SYNC_TOKEN, else the macOS Keychain item "gemsforge-device-sync"
 * (`security add-generic-password -s gemsforge-device-sync -a "$USER" -w`).
 *
 * `--dry-run` prints the report instead of sending it.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import { basename, join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const HOME = homedir();
/** Expands a leading `~` to the home folder. */
export const expand = (path) => (path.startsWith('~') ? join(HOME, path.slice(1)) : path);

/** Runs a command and returns its trimmed stdout, or null when it fails or times out. */
async function out(command, args, options = {}) {
  try { return (await run(command, args, { timeout: 60_000, maxBuffer: 8 * 1024 * 1024, ...options })).stdout.trim(); }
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

/** SHA-256 of a file, or null when it cannot be read (for example a cloud placeholder not downloaded). */
const hashOf = (path) => { try { return createHash('sha256').update(readFileSync(path)).digest('hex'); } catch { return null; } };

/**
 * A configured workbook: `same` when the local and cloud copies have the same
 * bytes, `differs` when they do not (the note says which is newer), `missing`
 * when either file is absent, `unknown` when one cannot be read.
 */
export function workbookStatus({ name, local, cloud }) {
  const label = name || basename(local || cloud || 'Workbook');
  const [a, b] = [expand(local ?? ''), expand(cloud ?? '')];
  if (!local || !cloud || !existsSync(a) || !existsSync(b)) return { name: label, status: 'missing', note: !local || !existsSync(a) ? 'Local copy not found' : 'Cloud copy not found' };
  const [ha, hb] = [hashOf(a), hashOf(b)];
  if (!ha || !hb) return { name: label, status: 'unknown', note: 'A copy could not be read (not downloaded?)' };
  if (ha === hb) return { name: label, status: 'same', note: '' };
  const newer = statSync(a).mtimeMs >= statSync(b).mtimeMs ? 'Local copy is newer' : 'Cloud copy is newer';
  return { name: label, status: 'differs', note: newer };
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
    workbooks: (config.workbooks ?? []).map(workbookStatus),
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
  console.log(`Sent at ${report.generatedAt}: ${report.repos.length} repositories, ${report.providers.length} sync clients, ${report.workbooks.length} workbooks.`);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((error) => { console.error(error.message); process.exit(1); });
