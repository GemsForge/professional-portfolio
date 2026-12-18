/**
 * AI footer cleanup tile for the Owner Dashboard (PORT-312).
 *
 * GemsForge/.github runs `strip-ai-attribution.yml` nightly (GemsForge/.github#23).
 * Each run uploads `ai-footer-cleanup.json` as the artifact `ai-footer-cleanup`:
 * `{ apply, scope, found, changed, skipped, … }`. This module reads the newest
 * finished run's counts live and starts a cleanup on the owner's click.
 *
 * Routes (owner-only through `owner-dashboard-server.ts`, `private, no-store`):
 * - `GET  /api/owner-dashboard/footers` → {@link FooterStatus}.
 * - `POST /api/owner-dashboard/footers` (same-origin) → dispatches the workflow
 *   with `dry_run=false` and `days=2`, as the nightly run does. Answers
 *   `{ runUrl, startedAt }`; 409 while a run is already in progress.
 *
 * Secret: `PROJECTS_TOKEN` (owner decision, 12 Dec 2026, on #312), a Worker
 * secret; reads fall back to the dashboard's `GITHUB_TOKEN_GEMSFORGE` or
 * `GITHUB_TOKEN`. Token values never appear in a response; a missing secret is
 * named instead, and a failed read is an error, never a zero.
 */
import { githubToken, type SourceEnv } from "./owner-dashboard-sources.ts";

/** Settings the footer routes read. */
export interface FooterEnv extends SourceEnv {
  /** Classic PAT the cleanup workflow itself uses; here only to read runs and start one. */
  PROJECTS_TOKEN?: string;
}

export const FOOTER_WORKFLOW_REPO = "GemsForge/.github";
export const FOOTER_WORKFLOW_FILE = "strip-ai-attribution.yml";
export const FOOTER_WORKFLOW_REF = "main";
export const FOOTER_ARTIFACT = "ai-footer-cleanup";
/** The Worker secret "Clean up now" needs, named in the setup message. */
export const FOOTER_SECRET = "PROJECTS_TOKEN";
export const FOOTER_WORKFLOW_URL = `https://github.com/${FOOTER_WORKFLOW_REPO}/actions/workflows/${FOOTER_WORKFLOW_FILE}`;

/** Counts from one finished cleanup run. */
export interface FooterRun {
  id: number;
  url: string;
  finishedAt: string;
  /** True for a dry run: it only listed footers, so all it found are still waiting. */
  dryRun: boolean;
  found: number;
  changed: number;
  /** Footers the script left because removing them would empty the text. */
  skipped: number;
  /** Footers still on GitHub after this run: `found` on a dry run, `found − changed` otherwise. */
  waiting: number;
  scope: string;
}

/** What the tile shows. */
export interface FooterStatus {
  /** False when `PROJECTS_TOKEN` is missing, so the button can't start a run. */
  configured: boolean;
  setup: string | null;
  workflowUrl: string;
  /** The run in progress, if any. */
  running: { url: string; startedAt: string } | null;
  /** The newest finished run with counts; null before the first one. */
  last: FooterRun | null;
}

type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;
type Json = Record<string, unknown>;

const obj = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? value as Json : {});
const arr = (value: unknown): Json[] => (Array.isArray(value) ? value.filter((item) => item && typeof item === "object") as Json[] : []);
const text = (value: unknown) => (typeof value === "string" ? value : "");
const count = (value: unknown) => (typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null);
const githubUrl = (value: unknown, fallback: string) => (text(value).startsWith("https://github.com/") ? text(value) : fallback);

/** The token for reads: the cleanup's own token, else the dashboard's read token. */
const readToken = (env: FooterEnv) => env.PROJECTS_TOKEN || githubToken(env, FOOTER_WORKFLOW_REPO.split("/")[0]);

/** A GitHub request; throws with the status only, never the token or body. */
async function gh(fetcher: Fetcher, token: string | undefined, path: string, init: { method?: string; body?: unknown } = {}): Promise<Response> {
  if (!token) throw Object.assign(new Error("No GitHub token is set."), { status: 0 });
  const response = await fetcher(`https://api.github.com/${path}`, {
    method: init.method ?? "GET",
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "GemsForge-Owner-Dashboard", "Content-Type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (!response.ok) throw Object.assign(new Error(`GitHub answered HTTP ${response.status}.`), { status: response.status });
  return response;
}

const u16 = (bytes: Uint8Array, at: number) => bytes[at] | (bytes[at + 1] << 8);
const u32 = (bytes: Uint8Array, at: number) => (u16(bytes, at) | (u16(bytes, at + 2) << 16)) >>> 0;

/**
 * Reads one file from a zip archive (GitHub serves artifacts as zip). Uses the
 * central directory, so sizes are right even when the entry streamed with a
 * data descriptor. Supports stored (0) and deflated (8) entries. Null when the
 * archive or the entry isn't there.
 */
export async function unzipEntry(zip: Uint8Array, name: string): Promise<string | null> {
  let end = -1;
  for (let at = zip.length - 22; at >= Math.max(0, zip.length - 65_557); at--) if (u32(zip, at) === 0x06054b50) { end = at; break; }
  if (end < 0) return null;
  const entries = u16(zip, end + 10);
  let at = u32(zip, end + 16);
  for (let index = 0; index < entries && at + 46 <= zip.length && u32(zip, at) === 0x02014b50; index++) {
    const method = u16(zip, at + 10);
    const size = u32(zip, at + 20);
    const nameLength = u16(zip, at + 28);
    const next = at + 46 + nameLength + u16(zip, at + 30) + u16(zip, at + 32);
    const entryName = new TextDecoder().decode(zip.subarray(at + 46, at + 46 + nameLength));
    if (entryName === name) {
      const local = u32(zip, at + 42);
      if (u32(zip, local) !== 0x04034b50) return null;
      const start = local + 30 + u16(zip, local + 26) + u16(zip, local + 28);
      const data = zip.subarray(start, start + size);
      if (method === 0) return new TextDecoder().decode(data);
      if (method !== 8) return null;
      const stream = new Blob([new Uint8Array(data)]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      return new Response(stream).text();
    }
    at = next;
  }
  return null;
}

/** A run's counts from its `ai-footer-cleanup.json`; null when the file isn't a cleanup report. */
export function footerRunFrom(run: unknown, report: unknown): FooterRun | null {
  const r = obj(run);
  const d = obj(report);
  const found = count(d.found);
  const changed = count(d.changed);
  const skipped = count(d.skipped);
  if (found === null || changed === null || skipped === null || typeof d.apply !== "boolean" || typeof r.id !== "number") return null;
  const dryRun = !d.apply;
  return {
    id: r.id,
    url: githubUrl(r.html_url, FOOTER_WORKFLOW_URL),
    finishedAt: text(r.updated_at) || text(r.run_started_at) || text(r.created_at),
    dryRun,
    found,
    changed,
    skipped,
    waiting: dryRun ? found : Math.max(0, found - changed),
    scope: text(d.scope),
  };
}

/**
 * Reads a run's cleanup report from its artifact; null when it has none (expired,
 * never uploaded, or gone between the list and the download), so the caller tries an older run.
 */
async function readReport(fetcher: Fetcher, token: string | undefined, runId: number): Promise<unknown | null> {
  try { return await readReportOrThrow(fetcher, token, runId); } catch { return null; }
}

async function readReportOrThrow(fetcher: Fetcher, token: string | undefined, runId: number): Promise<unknown | null> {
  const list = await (await gh(fetcher, token, `repos/${FOOTER_WORKFLOW_REPO}/actions/runs/${runId}/artifacts?name=${FOOTER_ARTIFACT}`)).json().catch(() => null);
  const artifact = arr(obj(list).artifacts).find((item) => text(item.name) === FOOTER_ARTIFACT && !item.expired && typeof item.id === "number");
  if (!artifact) return null;
  // GitHub answers with a redirect to signed storage; fetch drops the Authorization header on that cross-origin hop.
  const zip = new Uint8Array(await (await gh(fetcher, token, `repos/${FOOTER_WORKFLOW_REPO}/actions/artifacts/${artifact.id}/zip`)).arrayBuffer());
  const raw = await unzipEntry(zip, `${FOOTER_ARTIFACT}.json`);
  if (raw === null) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

/** How many recent runs to look through for one with counts (a run that failed early has none). */
const RUN_LOOKBACK = 5;

/** The tile's data: the run in progress and the newest finished run with counts. Throws when GitHub can't be read. */
export async function footerStatus(fetcher: Fetcher, env: FooterEnv): Promise<FooterStatus> {
  const token = readToken(env);
  const list = await (await gh(fetcher, token, `repos/${FOOTER_WORKFLOW_REPO}/actions/workflows/${FOOTER_WORKFLOW_FILE}/runs?per_page=${RUN_LOOKBACK}`)).json().catch(() => null);
  const runs = arr(obj(list).workflow_runs).filter((run) => typeof run.id === "number");
  const active = runs.find((run) => text(run.status) !== "completed");
  let last: FooterRun | null = null;
  for (const run of runs.filter((item) => text(item.status) === "completed")) {
    last = footerRunFrom(run, await readReport(fetcher, token, run.id as number));
    if (last) break;
  }
  const configured = Boolean(env.PROJECTS_TOKEN);
  return {
    configured,
    setup: configured ? null : `Add the Worker secret ${FOOTER_SECRET} (the token the cleanup workflow uses) to start a cleanup from here.`,
    workflowUrl: FOOTER_WORKFLOW_URL,
    running: active ? { url: githubUrl(active.html_url, FOOTER_WORKFLOW_URL), startedAt: text(active.run_started_at) || text(active.created_at) } : null,
    last,
  };
}

/** Starts a real cleanup (not a dry run) over the last two days, as the nightly run does. */
export async function dispatchCleanup(fetcher: Fetcher, env: FooterEnv): Promise<{ runUrl: string }> {
  const response = await gh(fetcher, env.PROJECTS_TOKEN, `repos/${FOOTER_WORKFLOW_REPO}/actions/workflows/${FOOTER_WORKFLOW_FILE}/dispatches`, {
    method: "POST",
    body: { ref: FOOTER_WORKFLOW_REF, inputs: { dry_run: "false", days: "2" }, return_run_details: true },
  });
  const data = obj(response.status === 204 ? null : await response.json().catch(() => null));
  return { runUrl: githubUrl(data.html_url, FOOTER_WORKFLOW_URL) };
}

const PRIVATE_HEADERS = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: PRIVATE_HEADERS });

/** Plain words for a GitHub refusal, naming the secret but never its value. */
function refusal(status: number | undefined, doing: string): string {
  if (status === 0) return `No GitHub token is set. Add the Worker secret ${FOOTER_SECRET}.`;
  if (status === 401 || status === 403) return `GitHub refused the token while ${doing}: ${FOOTER_SECRET} expired or lacks access to ${FOOTER_WORKFLOW_REPO}.`;
  if (status === 404 || status === 422) return `The cleanup workflow isn’t on ${FOOTER_WORKFLOW_REPO}’s ${FOOTER_WORKFLOW_REF} branch.`;
  return `GitHub didn’t answer while ${doing}. Try again in a minute.`;
}

/**
 * Answers `/api/owner-dashboard/footers`. The caller has already checked the
 * owner; this checks the method, the origin for POST and the secret.
 */
export async function footersRequest(request: Request, env: FooterEnv, fetcher: Fetcher = fetch, now = new Date()): Promise<Response> {
  const url = new URL(request.url);
  if (request.method === "GET") {
    try {
      return json(await footerStatus(fetcher, env));
    } catch (error) {
      return json({ error: refusal((error as { status?: number }).status, "reading the cleanup runs") }, 502);
    }
  }
  if (request.method !== "POST") return json({ error: "Start a cleanup with POST." }, 405);
  if (request.headers.get("Origin") !== url.origin) return json({ error: "Please start the cleanup from this website." }, 403);
  if (!env.PROJECTS_TOKEN) return json({ error: `Cleanup isn’t set up: add the Worker secret ${FOOTER_SECRET}.` }, 503);
  try {
    const status = await footerStatus(fetcher, env);
    if (status.running) return json({ error: "A cleanup is already running.", runUrl: status.running.url }, 409);
    const started = await dispatchCleanup(fetcher, env);
    return json({ ...started, startedAt: now.toISOString() });
  } catch (error) {
    return json({ error: refusal((error as { status?: number }).status, "starting the cleanup") + " Nothing was changed." }, 502);
  }
}
