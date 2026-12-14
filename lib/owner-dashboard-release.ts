/**
 * Release to production from the Owner Dashboard (#399).
 *
 * The dashboard never merges anything itself. It shows what would ship, live,
 * and on the owner's confirmation dispatches the GemsForge/platform release
 * workflow (`.github/workflows/release-to-production.yml`, platform #122) with
 * the exact `staging` commits shown, as `owner/repo@<sha>`. The workflow opens
 * the release story, branch and PR, waits for checks and merges.
 *
 * Routes (owner-only, `private, no-store`; POST also same-origin):
 * - `GET  /api/owner-dashboard/release` → {@link ReleasePreview}: every
 *   repository the Release gap panel tracks, its live `staging` commit, commits
 *   ahead of production, story PRs and `staging` check state, plus the newest
 *   release run. One GraphQL request per repository owner, one REST read for runs.
 * - `POST /api/owner-dashboard/release` with `{ releases: [{ repo, sha }] }` →
 *   re-reads the preview, refuses anything not shown with that exact commit and
 *   something to ship, then dispatches. Answers `{ runId, runUrl, startedAt }`.
 * - `GET  /api/owner-dashboard/release/run?id=<run id>` (or `?since=<ISO time>`
 *   for a run whose id the dispatch didn't return) → {@link ReleaseRun}.
 *
 * Secrets: reads use the dashboard's read-only `GITHUB_TOKEN` (or
 * `GITHUB_TOKEN_<OWNER>`); the dispatch uses `GITHUB_RELEASE_TOKEN`
 * (fine-grained, GemsForge/platform only, Actions: read and write). Token values
 * never appear in a response; a missing secret is named instead.
 */
import { gapStory, type GapStory } from "./owner-dashboard-workspace.ts";
import { githubToken, type SourceEnv } from "./owner-dashboard-sources.ts";

/** Settings the release routes read. Only secret names ever leave the Worker. */
export interface ReleaseEnv extends SourceEnv {
  GITHUB_RELEASE_TOKEN?: string;
  /** Repository holding the release workflow; default GemsForge/platform. */
  RELEASE_WORKFLOW_REPO?: string;
  /** Branch the workflow runs from; default master, so only released workflow code releases production. */
  RELEASE_WORKFLOW_REF?: string;
}

export const RELEASE_WORKFLOW_FILE = "release-to-production.yml";
/** The Worker secret the dispatch needs, named in the setup message. */
export const RELEASE_SECRET = "GITHUB_RELEASE_TOKEN";

/** `staging`'s combined check state, from GitHub's status check rollup. */
export type CheckState = "passed" | "failed" | "running" | "none";

/** One repository as the release dialog shows it. */
export interface ReleaseCandidate {
  repo: string;
  production: string;
  sha: string;
  ahead: number;
  stories: GapStory[];
  checks: CheckState;
  compareUrl: string;
}

/** Per-repository result of a release run, from its job and steps. */
export type RepoResult = "queued" | "running" | "released" | "nothing" | "blocked";

export interface ReleaseRun {
  id: number;
  url: string;
  status: "running" | "done";
  /** True when the plan job failed, so no repository ran. */
  refused: boolean;
  startedAt: string;
  repos: { repo: string; result: RepoResult; url: string }[];
}

export interface ReleasePreview {
  /** False when `GITHUB_RELEASE_TOKEN` is missing; `setup` then names it. */
  configured: boolean;
  setup: string | null;
  workflowUrl: string;
  candidates: ReleaseCandidate[];
  skipped: { repo: string; reason: string }[];
  lastRun: ReleaseRun | null;
}

type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;
type Json = Record<string, unknown>;

const obj = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? value as Json : {});
const arr = (value: unknown): Json[] => (Array.isArray(value) ? value.filter((item) => item && typeof item === "object") as Json[] : []);
const text = (value: unknown) => (typeof value === "string" ? value : "");
const REPO_NAME = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;
const SHA = /^[0-9a-f]{40}$/;

const workflowRepo = (env: ReleaseEnv) => (REPO_NAME.test(env.RELEASE_WORKFLOW_REPO ?? "") ? env.RELEASE_WORKFLOW_REPO as string : "GemsForge/platform");
const workflowRef = (env: ReleaseEnv) => (/^[A-Za-z0-9._/-]+$/.test(env.RELEASE_WORKFLOW_REF ?? "") ? env.RELEASE_WORKFLOW_REF as string : "master");

/** A GitHub request; throws with the status only, never the token or body. */
async function gh(fetcher: Fetcher, token: string | undefined, path: string, init: { method?: string; body?: unknown } = {}): Promise<{ status: number; data: unknown }> {
  if (!token) throw new Error("No GitHub token is set.");
  const response = await fetcher(`https://api.github.com/${path}`, {
    method: init.method ?? "GET",
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "GemsForge-Owner-Dashboard", "Content-Type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) throw Object.assign(new Error(`GitHub answered HTTP ${response.status}.`), { status: response.status });
  return { status: response.status, data };
}

/** Maps GitHub's status check rollup state to the dialog's four states. */
export function rollupState(state: unknown): CheckState {
  if (state === "SUCCESS") return "passed";
  if (state === "FAILURE" || state === "ERROR") return "failed";
  if (state === "PENDING" || state === "EXPECTED") return "running";
  return "none";
}

const repoFields = `staging:ref(qualifiedName:"refs/heads/staging"){target{... on Commit{oid statusCheckRollup{state}}}}
    main:ref(qualifiedName:"refs/heads/main"){name compare(headRef:"staging"){aheadBy commits(last:50){nodes{messageHeadline messageBody}}}}
    master:ref(qualifiedName:"refs/heads/master"){name compare(headRef:"staging"){aheadBy commits(last:50){nodes{messageHeadline messageBody}}}}`;

/** One GraphQL query for several repositories of the same owner, aliased r0, r1, … */
export function previewQuery(names: string[]): string {
  return `query{${names.map((name, index) => `r${index}:repository(owner:${JSON.stringify(name.split("/")[0])},name:${JSON.stringify(name.split("/")[1])}){${repoFields}}`).join(" ")}}`;
}

/** A candidate from one aliased repository result, or the reason it is skipped. */
export function candidateFrom(repo: string, row: unknown): ReleaseCandidate | { repo: string; reason: string } {
  if (!row) return { repo, reason: "Not readable by the dashboard token" };
  const target = obj(obj(obj(row).staging).target);
  const sha = text(target.oid);
  if (!SHA.test(sha)) return { repo, reason: "No staging branch" };
  const production = obj(row).main ? "main" : obj(row).master ? "master" : "";
  if (!production) return { repo, reason: "No main or master branch" };
  const compare = obj(obj(obj(row)[production]).compare);
  const ahead = typeof compare.aheadBy === "number" ? compare.aheadBy : 0;
  const stories = arr(obj(compare.commits).nodes)
    .map((commit) => gapStory(repo, text(commit.messageHeadline), text(commit.messageBody)))
    .filter((story): story is GapStory => Boolean(story))
    .reverse()
    .filter((story, index, all) => all.findIndex((other) => other.number === story.number) === index)
    .slice(0, 10);
  return { repo, production, sha, ahead, stories, checks: rollupState(obj(target.statusCheckRollup).state), compareUrl: `https://github.com/${repo}/compare/${production}...staging` };
}

/** Repositories the Release gap panel tracks: its rows and its skipped names, from the saved snapshot. */
export function trackedRepos(releaseGapValue: unknown): string[] {
  const value = obj(releaseGapValue);
  const names = [...arr(value.repos), ...arr(value.skipped)].map((row) => text(row.repo)).filter((name) => REPO_NAME.test(name));
  return [...new Set(names)];
}

/** Reads every tracked repository live, one GraphQL request per owner. */
export async function readCandidates(fetcher: Fetcher, env: ReleaseEnv, repos: string[]): Promise<{ candidates: ReleaseCandidate[]; skipped: { repo: string; reason: string }[] }> {
  const candidates: ReleaseCandidate[] = [];
  const skipped: { repo: string; reason: string }[] = [];
  const owners = new Map<string, string[]>();
  for (const repo of repos) owners.set(repo.split("/")[0], [...(owners.get(repo.split("/")[0]) ?? []), repo]);
  for (const [owner, names] of owners) {
    let data: Json = {};
    try {
      // GraphQL answers 200 with partial data and `errors` when one repository is unreadable; keep the rest.
      const result = await gh(fetcher, githubToken(env, owner), "graphql", { method: "POST", body: { query: previewQuery(names) } });
      data = obj(obj(result.data).data);
    } catch {
      for (const repo of names) skipped.push({ repo, reason: "Not readable by the dashboard token" });
      continue;
    }
    names.forEach((repo, index) => {
      const found = candidateFrom(repo, data[`r${index}`]);
      if ("sha" in found) candidates.push(found);
      else skipped.push(found);
    });
  }
  candidates.sort((a, b) => b.ahead - a.ahead || a.repo.localeCompare(b.repo));
  return { candidates, skipped };
}

/** A run's per-repository results from its jobs (job name = repository, per platform #122). */
export function runFrom(run: unknown, jobs: unknown): ReleaseRun {
  const r = obj(run);
  const list = arr(obj(jobs).jobs);
  const plan = list.find((job) => text(job.name) === "plan");
  const repos = list.filter((job) => REPO_NAME.test(text(job.name))).map((job) => {
    const steps = arr(job.steps);
    const ran = (name: string) => steps.some((step) => text(step.name) === name && text(step.conclusion) === "success");
    const status = text(job.status);
    const conclusion = text(job.conclusion);
    const result: RepoResult = status === "queued" || status === "waiting" || status === "pending" ? "queued"
      : status !== "completed" ? "running"
      : conclusion !== "success" ? "blocked"
      : ran("Released") ? "released"
      : ran("Nothing to release") ? "nothing" : "blocked";
    return { repo: text(job.name), result, url: text(job.html_url).startsWith("https://github.com/") ? text(job.html_url) : text(r.html_url) };
  });
  return {
    id: typeof r.id === "number" ? r.id : 0,
    url: text(r.html_url),
    status: text(r.status) === "completed" ? "done" : "running",
    refused: Boolean(plan && text(plan.status) === "completed" && text(plan.conclusion) !== "success"),
    startedAt: text(r.run_started_at) || text(r.created_at),
    repos,
  };
}

const runsPath = (env: ReleaseEnv) => `repos/${workflowRepo(env)}/actions/workflows/${RELEASE_WORKFLOW_FILE}/runs?event=workflow_dispatch&per_page=1`;

/** Reads one run and its jobs. */
async function readRun(fetcher: Fetcher, env: ReleaseEnv, id: number): Promise<ReleaseRun> {
  const token = githubToken(env, workflowRepo(env).split("/")[0]) ?? env.GITHUB_RELEASE_TOKEN;
  const run = await gh(fetcher, token, `repos/${workflowRepo(env)}/actions/runs/${id}`);
  const jobs = await gh(fetcher, token, `repos/${workflowRepo(env)}/actions/runs/${id}/jobs?per_page=100`);
  return runFrom(run.data, jobs.data);
}

/** The newest dispatched release run, created at or after `since` when given. Null when there is none. */
async function latestRun(fetcher: Fetcher, env: ReleaseEnv, since = ""): Promise<ReleaseRun | null> {
  const token = githubToken(env, workflowRepo(env).split("/")[0]) ?? env.GITHUB_RELEASE_TOKEN;
  const list = await gh(fetcher, token, runsPath(env) + (since ? `&created=${encodeURIComponent(`>=${since}`)}` : ""));
  const run = arr(obj(list.data).workflow_runs)[0];
  return run && typeof run.id === "number" ? readRun(fetcher, env, run.id) : null;
}

/** The release dialog's data. */
export async function releasePreview(fetcher: Fetcher, env: ReleaseEnv, repos: string[]): Promise<ReleasePreview> {
  const { candidates, skipped } = await readCandidates(fetcher, env, repos);
  const lastRun = await latestRun(fetcher, env).catch(() => null);
  const configured = Boolean(env.GITHUB_RELEASE_TOKEN);
  return {
    configured,
    setup: configured ? null : `Add the Worker secret ${RELEASE_SECRET}: a fine-grained GitHub token for ${workflowRepo(env)} only, with Actions read and write. The platform repository also needs its RELEASE_TOKEN secret.`,
    workflowUrl: `https://github.com/${workflowRepo(env)}/actions/workflows/${RELEASE_WORKFLOW_FILE}`,
    candidates,
    skipped,
    lastRun,
  };
}

/**
 * Checks the owner's picks against a fresh preview: each must be shown, at that
 * exact `staging` commit, with something to ship and checks not failing.
 * Returns the problems; empty means the dispatch may go ahead.
 */
export function releaseProblems(picks: { repo: string; sha: string }[], candidates: ReleaseCandidate[]): string[] {
  if (!picks.length) return ["Pick at least one repository."];
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const pick of picks) {
    const found = candidates.find((candidate) => candidate.repo === pick.repo);
    if (seen.has(pick.repo)) problems.push(`${pick.repo} is listed twice.`);
    seen.add(pick.repo);
    if (!found) problems.push(`${pick.repo} isn’t one of the dashboard’s repositories.`);
    else if (found.sha !== pick.sha) problems.push(`${pick.repo}: staging changed since you opened this. Close and open the dialog again.`);
    else if (!found.ahead) problems.push(`${pick.repo}: nothing to release.`);
    else if (found.checks === "failed") problems.push(`${pick.repo}: staging’s checks failed.`);
    else if (found.checks === "running") problems.push(`${pick.repo}: staging’s checks are still running.`);
  }
  return problems;
}

/** The workflow input: `owner/repo@sha`, comma separated. */
export const releasesInput = (picks: { repo: string; sha: string }[]) => picks.map((pick) => `${pick.repo}@${pick.sha}`).join(",");

/** Dispatches the release workflow. Returns the run id when GitHub gives it (`return_run_details`). */
export async function dispatchRelease(fetcher: Fetcher, env: ReleaseEnv, picks: { repo: string; sha: string }[]): Promise<{ runId: number | null; runUrl: string }> {
  const result = await gh(fetcher, env.GITHUB_RELEASE_TOKEN, `repos/${workflowRepo(env)}/actions/workflows/${RELEASE_WORKFLOW_FILE}/dispatches`, {
    method: "POST",
    body: { ref: workflowRef(env), inputs: { releases: releasesInput(picks) }, return_run_details: true },
  });
  const data = obj(result.data);
  const runId = typeof data.workflow_run_id === "number" ? data.workflow_run_id : typeof data.id === "number" ? data.id : null;
  const html = text(data.html_url);
  return { runId, runUrl: html.startsWith("https://github.com/") ? html : `https://github.com/${workflowRepo(env)}/actions/workflows/${RELEASE_WORKFLOW_FILE}` };
}

const PRIVATE_HEADERS = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: PRIVATE_HEADERS });

/**
 * Answers the release routes. The caller has already checked the owner; this
 * checks the method, the origin for POST, and the inputs. `repos` is the list
 * the Release gap panel tracks.
 */
export async function releaseRequest(request: Request, env: ReleaseEnv, repos: string[], fetcher: Fetcher = fetch, now = new Date()): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname.endsWith("/release/run")) {
    if (request.method !== "GET") return json({ error: "Read a run with GET." }, 405);
    const id = Number(url.searchParams.get("id"));
    const since = url.searchParams.get("since") ?? "";
    try {
      if (Number.isSafeInteger(id) && id > 0) return json({ run: await readRun(fetcher, env, id) });
      if (!Number.isNaN(Date.parse(since))) return json({ run: await latestRun(fetcher, env, new Date(since).toISOString()) });
      return json({ error: "Name a run id or a start time." }, 400);
    } catch {
      return json({ error: "GitHub didn’t answer about the release run. The run link still works." }, 502);
    }
  }
  if (request.method === "GET") {
    if (!repos.length) return json({ error: "The Release gap panel has no repositories yet. Wait for the next workspace refresh." }, 409);
    return json(await releasePreview(fetcher, env, repos));
  }
  if (request.method !== "POST") return json({ error: "Start a release with POST." }, 405);
  if (request.headers.get("Origin") !== url.origin) return json({ error: "Please start the release from this website." }, 403);
  if (!env.GITHUB_RELEASE_TOKEN) return json({ error: `Releases aren’t set up: add the Worker secret ${RELEASE_SECRET}.` }, 503);
  const body = await request.json().catch(() => null) as { releases?: unknown } | null;
  const picks = arr(body?.releases).map((item) => ({ repo: text(item.repo), sha: text(item.sha) }));
  if (!Array.isArray(body?.releases) || picks.some((pick) => !REPO_NAME.test(pick.repo) || !SHA.test(pick.sha))) return json({ error: "Send releases as [{ repo, sha }]." }, 400);
  const { candidates } = await readCandidates(fetcher, env, repos.filter((repo) => picks.some((pick) => pick.repo === repo)));
  const problems = releaseProblems(picks, candidates);
  if (problems.length) return json({ error: problems.join(" ") }, 409);
  try {
    const started = await dispatchRelease(fetcher, env, picks);
    return json({ ...started, startedAt: new Date(now.getTime() - 5000).toISOString() });
  } catch (error) {
    const status = (error as { status?: number }).status;
    const hint = status === 401 || status === 403 ? `GitHub refused ${RELEASE_SECRET}: it expired or lacks Actions write on ${workflowRepo(env)}.`
      : status === 404 || status === 422 ? `The release workflow isn’t on ${workflowRepo(env)}’s ${workflowRef(env)} branch yet.`
      : "GitHub didn’t start the release. Nothing was released; try again.";
    return json({ error: hint }, 502);
  }
}
