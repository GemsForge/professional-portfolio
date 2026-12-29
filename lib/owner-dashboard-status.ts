/**
 * Status panels for the owner dashboard (#300): goals, dev time, hosted
 * projects, recent Drive files, recent Notion pages and client recaps.
 *
 * Pure rules (session estimation, recap subject parsing, goal progress,
 * checklist progress, task due split) are exported for `node --test`. The
 * loaders follow the rest of the refresh: every request goes through the
 * run's {@link Budget}, a failure throws so the section keeps its last good
 * value, and nothing is shown as zero when the source never answered.
 *
 * The only write is the Goals write-back: Progress and Next step on a goal's
 * Notion row, sent only when the value changed. A write that fails is noted on
 * the Goals section; it never fails the read.
 */
import { dayKey } from "./owner-dashboard.ts";
import { Budget, BudgetExceeded, githubToken, newest, notionText, pick, type Fetcher, type SourceEnv, type WorkerScriptRef } from "./owner-dashboard-sources.ts";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const NOTION_VERSION = "2025-09-03";

/** The "GemsForge Goals" data source and its board, used when the Sheet's Settings tab names none. */
export const DEFAULT_GOALS_SOURCE = "44e4b010-fc9d-4cd0-870f-469f0b92afde";
export const DEFAULT_GOALS_BOARD = "https://www.notion.so/11aaeadaba7780629e36f04e9043352c";
/** A goal with no edit for this many days is marked stalled. */
export const STALLED_DAYS = 14;

/** JSON request with the same error wording as the source readers; `method` may be PATCH for the goal write-back. */
async function request(fetcher: Fetcher, budget: Budget, url: string, token: string | undefined, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<unknown> {
  if (!token) throw new Error("Read-only API token is not configured.");
  budget.take();
  const response = await fetcher(url, {
    method: init.method ?? "GET",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "User-Agent": "GemsForge-Owner-Dashboard", ...init.headers },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (response.status < 200 || response.status >= 300) throw new Error(`Source API returned HTTP ${response.status}`);
  return response.json();
}
const notion = (fetcher: Fetcher, budget: Budget, env: SourceEnv, path: string, init: { method?: string; body?: unknown } = {}) =>
  request(fetcher, budget, `https://api.notion.com/v1/${path}`, env.NOTION_TOKEN, { ...init, headers: { "Notion-Version": NOTION_VERSION } });

/* ---------- Tasks due split ---------- */

/** One counted task, as the Tasks due card lists it. */
export interface DueTask { id: string; title: string; status: string; due: string; url: string; source: string }

/**
 * Splits open tasks into overdue (due before today) and this week (today to
 * seven days ahead), in the owner's time zone. Tasks without a due date or
 * due later are left out. Both lists are sorted soonest first.
 */
export function splitDue(tasks: DueTask[], now: Date): { overdue: DueTask[]; week: DueTask[] } {
  const today = dayKey(now);
  const end = dayKey(new Date(now.getTime() + 7 * DAY_MS));
  const day = (due: string) => (/^\d{4}-\d{2}-\d{2}$/.test(due) ? due : Number.isNaN(Date.parse(due)) ? "" : dayKey(new Date(due)));
  const sorted = [...tasks].filter((task) => day(task.due)).sort((a, b) => day(a.due).localeCompare(day(b.due)));
  return { overdue: sorted.filter((task) => day(task.due) < today), week: sorted.filter((task) => day(task.due) >= today && day(task.due) <= end) };
}

/* ---------- Dev time ---------- */

/**
 * Commits less than this apart belong to one working session. Matches the
 * owner's invoice hours standard (60-minute gap, 15-minute lead-in), so the
 * dashboard, the calendar time log and invoices count the same hours.
 */
export const SESSION_GAP_MS = 60 * 60_000;
/** Time added before each session's first commit, for the work that led to it (invoice standard). */
export const SESSION_LEAD_IN_MS = 15 * 60_000;

/**
 * Estimated hours from commit times: commits under 60 minutes apart form one
 * session, and each session counts from 15 minutes before its first commit
 * to its last commit. A single commit is therefore a quarter hour.
 */
export function estimateHours(times: string[]): number {
  const stamps = times.map((time) => Date.parse(time)).filter((time) => !Number.isNaN(time)).sort((a, b) => a - b);
  let total = 0;
  let start = NaN;
  let last = NaN;
  for (const stamp of stamps) {
    if (Number.isNaN(last) || stamp - last >= SESSION_GAP_MS) {
      if (!Number.isNaN(start)) total += last - start + SESSION_LEAD_IN_MS;
      start = stamp;
    }
    last = stamp;
  }
  if (!Number.isNaN(start)) total += last - start + SESSION_LEAD_IN_MS;
  return Math.round((total / HOUR_MS) * 100) / 100;
}

/** Start of this week (Monday 00:00 in the owner's zone, as a `YYYY-MM-DD` day). */
export function weekStart(now: Date): string {
  const today = new Date(`${dayKey(now)}T12:00:00Z`);
  const back = (today.getUTCDay() + 6) % 7;
  return new Date(today.getTime() - back * DAY_MS).toISOString().slice(0, 10);
}

/** Hours per repository or project for this week and the last 30 days. */
export interface DevTimeRow { name: string; week: number; month: number }
/** Total hours in one Monday-start week (#298), `week` as `YYYY-MM-DD`. */
export interface DevTimeWeek { week: string; hours: number }
/** `weeks` (#298): the last {@link DEV_TIME_WEEKS} weeks, oldest first, this week last; absent in snapshots older than #298. */
export interface DevTimeValue { rows: DevTimeRow[]; weekTotal: number; monthTotal: number; source: string; sourceUrl: string; weeks?: DevTimeWeek[] }

/** Weeks of history behind the Hours per project chart (#298). */
export const DEV_TIME_WEEKS = 8;

const round = (hours: number) => Math.round(hours * 100) / 100;

/** Mondays (`YYYY-MM-DD`) of the last {@link DEV_TIME_WEEKS} weeks, oldest first, ending with this week. */
export function devTimeMondays(now: Date): string[] {
  const monday = Date.parse(`${weekStart(now)}T12:00:00Z`);
  return Array.from({ length: DEV_TIME_WEEKS }, (_, index) => new Date(monday - (DEV_TIME_WEEKS - 1 - index) * 7 * DAY_MS).toISOString().slice(0, 10));
}

/** Monday (`YYYY-MM-DD`) of the week a day (`YYYY-MM-DD`) falls in. */
function mondayOfDay(day: string): string {
  const date = new Date(`${day}T12:00:00Z`);
  return new Date(date.getTime() - ((date.getUTCDay() + 6) % 7) * DAY_MS).toISOString().slice(0, 10);
}

function devTimeValue(rows: DevTimeRow[], source: string, sourceUrl: string, weeks: DevTimeWeek[]): DevTimeValue {
  const kept = rows.filter((row) => row.month > 0).sort((a, b) => b.week - a.week || b.month - a.month || a.name.localeCompare(b.name));
  return { rows: kept, weekTotal: round(kept.reduce((sum, row) => sum + row.week, 0)), monthTotal: round(kept.reduce((sum, row) => sum + row.month, 0)), source, sourceUrl, weeks };
}

/** Dev time from commit timestamps per repository (fallback when no Time Log Sheet is set). */
export function devTimeFromCommits(commits: Record<string, string[]>, now: Date): DevTimeValue {
  const monday = weekStart(now);
  const since = now.getTime() - 30 * DAY_MS;
  const rows = Object.entries(commits).map(([repo, times]) => {
    const recent = times.filter((time) => Date.parse(time) >= since);
    return { name: repo.split("/")[1] ?? repo, week: estimateHours(recent.filter((time) => dayKey(new Date(time)) >= monday)), month: estimateHours(recent) };
  });
  // Weekly totals (#298): each repository's commits are estimated per week, then the repositories are added.
  const weeks = devTimeMondays(now).map((week) => ({
    week,
    hours: round(Object.values(commits).reduce((sum, times) => sum + estimateHours(times.filter((time) => mondayOfDay(dayKey(new Date(time))) === week)), 0)),
  }));
  return devTimeValue(rows, "GitHub commits (60 min gap, 15 min lead-in)", "https://github.com/", weeks);
}

/**
 * Dev time from the "GemsForge Time Log" Sheet's Blocks tab: rows of
 * `Date`, `Est. hours` and `Project`, already estimated from commits, Claude
 * sessions and sent mail. Rows with no readable date or hours are skipped.
 */
export function devTimeFromLog(rows: Record<string, string>[], now: Date, sheetId: string): DevTimeValue {
  const monday = weekStart(now);
  const today = dayKey(now);
  const first = dayKey(new Date(now.getTime() - 30 * DAY_MS));
  const totals = new Map<string, DevTimeRow>();
  const mondays = devTimeMondays(now);
  const weekly = new Map(mondays.map((week) => [week, 0]));
  for (const row of rows) {
    const date = (row.Date ?? "").trim();
    const hours = Number(row["Est. hours"]);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(hours) || hours <= 0 || date > today) continue;
    const week = mondayOfDay(date);
    if (weekly.has(week)) weekly.set(week, round((weekly.get(week) ?? 0) + hours));
    if (date < first) continue;
    const name = (row.Project ?? "").trim() || "Unassigned";
    const total = totals.get(name) ?? { name, week: 0, month: 0 };
    total.month = round(total.month + hours);
    if (date >= monday) total.week = round(total.week + hours);
    totals.set(name, total);
  }
  return devTimeValue([...totals.values()], "GemsForge Time Log Sheet", `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId)}/edit`, mondays.map((week) => ({ week, hours: weekly.get(week) ?? 0 })));
}

/** Pages of 100 commits read per repository for dev time; a busy month is read up to 300 commits. */
export const COMMIT_PAGES = 3;

/**
 * True for a commit made by automation rather than the owner: a GitHub App or
 * bot account (`type: "Bot"`, a `[bot]` login) or an author name ending in `[bot]`.
 * Such commits are left out of dev time so sync and release bots don't add hours.
 */
export function isBotCommit(item: unknown): boolean {
  const login = pick(item, "author", "login");
  const name = pick(item, "commit", "author", "name");
  return pick(item, "author", "type") === "Bot" || (typeof login === "string" && /\[bot\]$/i.test(login)) || (typeof name === "string" && /\[bot\]$/i.test(name));
}

/**
 * Reads each mapped repository's default-branch commits for the last 8 weeks (the weekly chart; #298):
 * one request per 100 commits, following pages only while a page is full, up
 * to {@link COMMIT_PAGES}. Bot commits are skipped (see {@link isBotCommit}).
 */
export async function loadCommitDevTime(fetcher: Fetcher, budget: Budget, env: SourceEnv, repos: string[], now: Date): Promise<DevTimeValue> {
  if (!repos.length) throw new Error("Map at least one GitHub repository.");
  // From the first Monday of the weekly chart (#298), which also covers the 30-day total.
  const since = new Date(`${devTimeMondays(now)[0]}T00:00:00Z`).toISOString();
  const commits: Record<string, string[]> = {};
  for (const repo of repos) {
    const times: string[] = [];
    for (let page = 1; page <= COMMIT_PAGES; page += 1) {
      const list = await request(fetcher, budget, `https://api.github.com/repos/${repo}/commits?since=${encodeURIComponent(since)}&per_page=100&page=${page}`, githubToken(env, repo.split("/")[0]), { headers: { Accept: "application/vnd.github+json" } });
      const items = Array.isArray(list) ? list : [];
      for (const item of items) {
        const date = pick(item, "commit", "author", "date");
        if (typeof date === "string" && !isBotCommit(item)) times.push(date);
      }
      if (items.length < 100) break;
    }
    commits[repo] = times;
  }
  return devTimeFromCommits(commits, now);
}

/* ---------- Goals ---------- */

/** A goal row as read from Notion, before progress is joined. */
export interface GoalRow {
  id: string; name: string; status: string; scope: string; url: string; editedAt: string;
  milestone: string; progress: number | null; nextStep: string; checklist: { done: number; total: number } | null;
}
/** Milestone counts read on the GitHub tick, keyed by milestone URL. */
export interface MilestoneProgress { closed: number; total: number; next: string; nextUrl: string; readAt: string; open?: Story[] }
/** One open GitHub issue in a goal's milestone (#300): title, `owner/repo#n`, link, and the milestone's due date (`YYYY-MM-DD`, "" when it has none). */
export interface Story { title: string; ref: string; url: string; due: string }

/** `owner/repo` and number of a GitHub milestone URL, or null (a Project link or anything else). */
export function parseMilestone(url: string): { repo: string; number: number } | null {
  const match = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/milestone\/(\d+)\/?(?:[?#].*)?$/i.exec(url.trim());
  return match ? { repo: match[1], number: Number(match[2]) } : null;
}

/** Done and total to-do blocks on a goal page (the non-dev checklist). */
export function checklistProgress(blocks: unknown[]): { done: number; total: number } {
  const todos = blocks.filter((block) => pick(block, "type") === "to_do");
  return { done: todos.filter((block) => pick(block, "to_do", "checked") === true).length, total: todos.length };
}

/** One goal as the Goals panel shows it. */
export interface GoalView {
  id: string; name: string; scope: string; url: string; progress: number | null; progressSource: string;
  nextStep: string; nextUrl: string; idleDays: number | null; stalled: boolean;
  /** Open issues in the goal's milestone (#300); they are counted on the Tasks due card. */
  stories: Story[];
}

/**
 * Joins a goal with its progress: closed ÷ total issues of its GitHub
 * milestone when the milestone was read, else the page's to-do checklist,
 * else no progress (never 0). Next step is the milestone's oldest open issue,
 * or the row's own Next step. Idle days count from the row's last edit.
 */
export function goalView(goal: GoalRow, milestones: Record<string, MilestoneProgress>, now: Date): GoalView {
  const milestone = parseMilestone(goal.milestone) ? milestones[goal.milestone] : undefined;
  let progress: number | null = null;
  let progressSource = "No milestone or checklist";
  if (milestone && milestone.total > 0) { progress = milestone.closed / milestone.total; progressSource = `${milestone.closed} of ${milestone.total} issues closed`; }
  else if (milestone) progressSource = "Milestone has no issues";
  else if (parseMilestone(goal.milestone)) progressSource = "Milestone not read yet";
  else if (goal.checklist && goal.checklist.total > 0) { progress = goal.checklist.done / goal.checklist.total; progressSource = `${goal.checklist.done} of ${goal.checklist.total} checklist items done`; }
  const edited = Date.parse(goal.editedAt);
  const idleDays = Number.isNaN(edited) ? null : Math.max(0, Math.floor((now.getTime() - edited) / DAY_MS));
  return {
    id: goal.id, name: goal.name.slice(0, 300), scope: goal.scope.slice(0, 60), url: goal.url,
    progress: progress === null ? null : Math.round(progress * 100) / 100, progressSource,
    nextStep: milestone ? milestone.next || (milestone.total ? "All issues closed" : "") : goal.nextStep.slice(0, 300),
    nextUrl: milestone?.nextUrl ?? "", idleDays, stalled: idleDays !== null && idleDays >= STALLED_DAYS,
    stories: milestone?.open ?? [],
  };
}

/** Goals section value: every In progress goal, and counts of Next and Blocked goals for the footer. */
export function composeGoals(goals: GoalRow[], milestones: Record<string, MilestoneProgress>, now: Date, boardUrl: string, writeNote: string | null) {
  const active = goals.filter((goal) => goal.status === "In progress").map((goal) => goalView(goal, milestones, now));
  return {
    goals: active, activeCount: active.length,
    nextCount: goals.filter((goal) => goal.status === "Next").length,
    blockedCount: goals.filter((goal) => goal.status === "Blocked").length,
    stalledCount: active.filter((goal) => goal.stalled).length,
    writeNote, sourceUrl: boardUrl,
    // newestAt (#360, QA): the newest edit to any goal row, for Stale data.
    newestAt: newest(goals.map((goal) => goal.editedAt)),
  };
}

const propertyOfType = (properties: Record<string, Record<string, unknown>>, type: string) => Object.values(properties).find((property) => property.type === type);

/**
 * Reads the Goals data source (one request per 100 rows) and, for each In
 * progress goal without a milestone URL, its page's to-do blocks (one request
 * each). Status, Scope, "GitHub milestone", Progress and "Next step" are read
 * by name; the title is whichever property is the title.
 */
export async function loadGoalRows(fetcher: Fetcher, budget: Budget, env: SourceEnv, source: string): Promise<GoalRow[]> {
  const rows: Record<string, unknown>[] = [];
  let cursor: string | null = null;
  do {
    const result = await notion(fetcher, budget, env, `data_sources/${encodeURIComponent(source)}/query`, { method: "POST", body: cursor ? { page_size: 100, start_cursor: cursor } : { page_size: 100 } });
    rows.push(...(((pick(result, "results") as Record<string, unknown>[] | undefined) ?? [])));
    cursor = pick(result, "has_more") ? (pick(result, "next_cursor") as string) : null;
  } while (cursor && rows.length < 300);
  const goals: GoalRow[] = rows.map((row) => {
    const props = (row.properties as Record<string, Record<string, unknown>> | undefined) ?? {};
    const progress = props.Progress?.number;
    return {
      id: String(row.id ?? ""), name: notionText(propertyOfType(props, "title")), status: notionText(props.Status), scope: notionText(props.Scope),
      url: String(row.url ?? ""), editedAt: String(row.last_edited_time ?? ""), milestone: typeof props["GitHub milestone"]?.url === "string" ? props["GitHub milestone"].url as string : "",
      progress: typeof progress === "number" ? progress : null, nextStep: notionText(props["Next step"]), checklist: null,
    };
  }).filter((goal) => goal.name);
  for (const goal of goals) {
    if (goal.status !== "In progress" || parseMilestone(goal.milestone)) continue;
    try {
      const blocks = await notion(fetcher, budget, env, `blocks/${encodeURIComponent(goal.id)}/children?page_size=100`);
      goal.checklist = checklistProgress((pick(blocks, "results") as unknown[] | undefined) ?? []);
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
    }
  }
  return goals;
}

/**
 * Writes Progress and Next step back to each In progress goal whose shown
 * values differ from the row (one PATCH per changed goal). Returns a note
 * when a write failed (for example a read-only token), else null.
 */
export async function writeBackGoals(fetcher: Fetcher, budget: Budget, env: SourceEnv, goals: GoalRow[], views: GoalView[]): Promise<string | null> {
  let failed = 0;
  for (const view of views) {
    const goal = goals.find((row) => row.id === view.id);
    if (!goal) continue;
    const properties: Record<string, unknown> = {};
    if (view.progress !== null && (goal.progress === null || Math.abs(goal.progress - view.progress) >= 0.005)) properties.Progress = { number: view.progress };
    if (view.nextStep && view.nextStep !== goal.nextStep) properties["Next step"] = { rich_text: [{ type: "text", text: { content: view.nextStep.slice(0, 300) } }] };
    if (!Object.keys(properties).length) continue;
    try {
      await notion(fetcher, budget, env, `pages/${encodeURIComponent(goal.id)}`, { method: "PATCH", body: { properties } });
      if (properties.Progress) goal.progress = view.progress;
      if (properties["Next step"]) goal.nextStep = view.nextStep;
    } catch (error) {
      if (error instanceof BudgetExceeded) return "Some goals were not written back: the run reached its request limit.";
      failed += 1;
    }
  }
  return failed ? `Couldn’t write Progress and Next step to ${failed} goal${failed === 1 ? "" : "s"}. The Notion token may be read-only.` : null;
}

/**
 * Reads each milestone's issues (one request per milestone, oldest first,
 * up to 100; pull requests are left out) for closed ÷ total and the oldest
 * open issue. An unreadable milestone is skipped, so its goal says so; when
 * none can be read it throws the last error, so the Goals section is flagged (#300).
 */
export async function loadMilestones(fetcher: Fetcher, budget: Budget, env: SourceEnv, urls: string[], now: Date): Promise<Record<string, MilestoneProgress>> {
  const result: Record<string, MilestoneProgress> = {};
  let failure: unknown = null;
  for (const url of new Set(urls)) {
    const milestone = parseMilestone(url);
    if (!milestone) continue;
    try {
      const issues = await request(fetcher, budget, `https://api.github.com/repos/${milestone.repo}/issues?milestone=${milestone.number}&state=all&sort=created&direction=asc&per_page=100`, githubToken(env, milestone.repo.split("/")[0]), { headers: { Accept: "application/vnd.github+json" } });
      result[url] = milestoneProgress(Array.isArray(issues) ? issues : [], now, milestone.repo);
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
      failure = error;
    }
  }
  if (failure && !Object.keys(result).length) throw failure;
  return result;
}

/** Closed and total issues (pull requests excluded) and the oldest open one, from issues sorted oldest first. */
/** A milestone `due_on` (GitHub sends a UTC time on the due day) as `YYYY-MM-DD`, or "". */
export const milestoneDue = (value: unknown) => (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : "");

export function milestoneProgress(issues: unknown[], now: Date, repo = ""): MilestoneProgress {
  const real = issues.filter((issue) => !pick(issue, "pull_request"));
  const open = real.filter((issue) => pick(issue, "state") === "open");
  const next = open[0];
  return {
    closed: real.length - open.length, total: real.length,
    next: next ? `#${pick(next, "number")} ${String(pick(next, "title") ?? "")}`.trim() : "",
    nextUrl: next ? String(pick(next, "html_url") ?? "") : "", readAt: now.toISOString(),
    // Open stories for the Tasks due card (#300), oldest first, capped so the snapshot stays small.
    // Each issue carries its milestone, so the due date needs no extra request.
    open: open.slice(0, 25).map((issue) => ({ title: String(pick(issue, "title") ?? ""), ref: `${repo}#${pick(issue, "number")}`, url: String(pick(issue, "html_url") ?? ""), due: milestoneDue(pick(issue, "milestone", "due_on")) })),
  };
}

/* ---------- Recent Notion pages ---------- */

/** The last ten pages the owner edited, from Notion search (one request over the 100 most recently edited pages). */
export async function loadNotionPages(fetcher: Fetcher, budget: Budget, env: SourceEnv) {
  const userId = env.NOTION_USER_ID;
  if (!userId) throw new Error("Set NOTION_USER_ID for recent Notion pages.");
  const result = await notion(fetcher, budget, env, "search", { method: "POST", body: { filter: { property: "object", value: "page" }, sort: { timestamp: "last_edited_time", direction: "descending" }, page_size: 100 } });
  const pages = ((pick(result, "results") as Record<string, unknown>[] | undefined) ?? [])
    .filter((page) => pick(page, "last_edited_by", "id") === userId)
    .slice(0, 10)
    .map((page) => ({
      title: notionText(propertyOfType((page.properties as Record<string, Record<string, unknown>> | undefined) ?? {}, "title")) || "Untitled",
      url: String(page.url ?? ""), editedAt: String(page.last_edited_time ?? ""),
    }));
  return { pages, sourceUrl: "https://www.notion.so/" };
}

/* ---------- Hosted projects (Cloudflare) ---------- */

/** One Worker or Pages project on a Cloudflare account. */
export interface HostedRow { name: string; platform: string; kind: "UI" | "API"; url: string; deployedAt: string | null; errors: number | null; up: boolean | null; host: HostId }

/** Hosting providers the panel has a logo for (#300); `other` shows the name only. */
export type HostId = "cloudflare" | "azure" | "google-sites" | "other";
/** Display names for each host. */
export const HOST_NAMES: Record<HostId, string> = { cloudflare: "Cloudflare Workers", azure: "Azure Static Web Apps", "google-sites": "Google Sites", other: "Other host" };

/**
 * The host of a Projects row (#300): Cloudflare when a Worker is mapped,
 * otherwise read from the HostProvider column, which takes a provider name
 * ("Azure Static Web Apps", "Google Sites") or the CNAME target the site points at
 * (`*.azurestaticapps.net`, `ghs.googlehosted.com`).
 */
export function hostOf(row: { CloudflareWorker?: string; HostProvider?: string }): HostId {
  if (row.CloudflareWorker) return "cloudflare";
  const text = (row.HostProvider ?? "").toLowerCase();
  if (/azure|azurestaticapps\.net|azurewebsites\.net/.test(text)) return "azure";
  if (/google ?sites|googlehosted\.com|sites\.google/.test(text)) return "google-sites";
  if (/cloudflare|workers\.dev|pages\.dev/.test(text)) return "cloudflare";
  return "other";
}

/** "API" when the name says so (api, worker-api, …), else "UI". Pages projects are always UI. */
export const hostedKind = (name: string): "UI" | "API" => (/(^|[-_.])api($|[-_.])/i.test(name) ? "API" : "UI");

/**
 * Lists every Worker script and Pages project on each account (two requests
 * per account) and joins the site checks the same tick already made, so a
 * mapped project shows its 24-hour errors and up or down. Unmapped projects
 * show no errors or status rather than a guessed one.
 *
 * `scripts` (#336), when given, receives each listed account's Worker names
 * and `modified_on`, so the cron count reuses this list instead of reading it again.
 *
 * One account that cannot be read (#343), for example a token without access to a
 * client's account, no longer fails the panel: its rows are left out and
 * `accountErrors` names it by its label (never its id). The section fails only
 * when every account fails. Accounts are ids or `{ id, label }` from `cronAccounts`.
 */
export async function loadHosted(fetcher: Fetcher, budget: Budget, env: SourceEnv, accounts: (string | { id: string; label: string })[], sites: { hostname: string; worker: string; up: boolean; errors: number | null; deployedAt?: string | null }[], external: { ProductionHostname: string; CloudflareWorker: string; HostProvider: string }[] = [], scripts?: Map<string, WorkerScriptRef[]>) {
  if (!accounts.length) throw new Error("Map a Cloudflare account in the Projects tab or set CLOUDFLARE_ACCOUNT_ID.");
  const rows: HostedRow[] = [];
  const accountErrors: { label: string; error: string }[] = [];
  const list = [...new Map(accounts.map((item, index) => typeof item === "string" ? [item, { id: item, label: `Account ${index + 1}` }] : [item.id, item])).values()];
  for (const { id: account, label } of list) {
    const base = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}`;
    let listed: unknown;
    let pages: unknown;
    try {
      listed = await request(fetcher, budget, `${base}/workers/scripts`, env.CLOUDFLARE_TOKEN);
      pages = await request(fetcher, budget, `${base}/pages/projects`, env.CLOUDFLARE_TOKEN);
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
      accountErrors.push({ label, error: error instanceof Error ? error.message : String(error) });
      continue;
    }
    const refs: WorkerScriptRef[] = [];
    scripts?.set(account, refs);
    for (const script of (pick(listed, "result") as Record<string, unknown>[] | undefined) ?? []) {
      const name = String(script.id ?? "");
      refs.push({ name, modifiedOn: typeof script.modified_on === "string" ? script.modified_on : "" });
      const site = sites.find((item) => item.worker === name);
      rows.push({ name, platform: "Worker", kind: hostedKind(name), url: site ? `https://${site.hostname}` : "", deployedAt: site?.deployedAt ?? (typeof script.modified_on === "string" ? script.modified_on : null), errors: site?.errors ?? null, up: site ? site.up : null, host: "cloudflare" });
    }
    for (const project of (pick(pages, "result") as Record<string, unknown>[] | undefined) ?? []) {
      const domains = (Array.isArray(project.domains) ? project.domains : []).filter((domain): domain is string => typeof domain === "string");
      const custom = domains.find((domain) => !domain.endsWith(".pages.dev")) ?? domains[0] ?? (typeof project.subdomain === "string" ? project.subdomain : "");
      const site = sites.find((item) => domains.includes(item.hostname));
      const deployed = pick(project, "latest_deployment", "created_on");
      rows.push({ name: String(project.name ?? ""), platform: "Pages", kind: "UI", url: custom ? `https://${custom}` : "", deployedAt: typeof deployed === "string" ? deployed : null, errors: null, up: site ? site.up : null, host: "cloudflare" });
    }
  }
  // Sites hosted elsewhere (#300): one row per mapped hostname whose host is not Cloudflare, with this tick's uptime check.
  for (const row of external) {
    const host = hostOf(row);
    if (!row.ProductionHostname || host === "cloudflare") continue;
    const site = sites.find((item) => item.hostname === row.ProductionHostname);
    rows.push({ name: row.ProductionHostname, platform: HOST_NAMES[host], kind: "UI", url: `https://${row.ProductionHostname}`, deployedAt: null, errors: null, up: site ? site.up : null, host });
  }
  if (list.length && accountErrors.length === list.length) throw new Error(accountErrors[0].error);
  rows.sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
  return { projects: rows, sourceUrl: "https://dash.cloudflare.com/", ...(accountErrors.length ? { accountErrors } : {}) };
}

/* ---------- Google: recent Drive files, recaps, Time Log ---------- */

/** Authenticated Google GET with the grant-expired wording of the Google readers. */
async function googleJson(fetcher: Fetcher, budget: Budget, url: string, token: string): Promise<Record<string, unknown>> {
  budget.take();
  const response = await fetcher(url, { headers: { Authorization: `Bearer ${token}` } });
  if (response.status === 401) throw new Error("Google access has expired or was revoked. Run the consent helper again.");
  if (!response.ok) throw new Error(`Google API returned HTTP ${response.status}`);
  return await response.json() as Record<string, unknown>;
}

/**
 * The ten files the owner edited most recently in the watched Drive folders
 * (the enabled DriveFolders rows; files directly inside them), in one request,
 * metadata only. With no watched folder it fails instead of listing all of Drive.
 */
export async function loadRecentDrive(fetcher: Fetcher, budget: Budget, token: string, folders: { FolderId: string }[] = []) {
  const ids = folders.map((folder) => folder.FolderId.trim()).filter(Boolean);
  if (!ids.length) throw new Error("Select at least one work folder in the DriveFolders tab.");
  const parents = ids.map((id) => `'${id.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}' in parents`).join(" or ");
  const query = new URLSearchParams({
    q: `(${parents}) and trashed = false and mimeType != 'application/vnd.google-apps.folder'`, orderBy: "modifiedByMeTime desc", pageSize: "20",
    fields: "files(name,webViewLink,modifiedByMeTime)", includeItemsFromAllDrives: "true", supportsAllDrives: "true", corpora: "allDrives",
  });
  const result = await googleJson(fetcher, budget, `https://www.googleapis.com/drive/v3/files?${query}`, token);
  const files = ((result.files as { name?: string; webViewLink?: string; modifiedByMeTime?: string }[] | undefined) ?? [])
    .filter((file) => file.modifiedByMeTime).slice(0, 10)
    .map((file) => ({ name: file.name ?? "Untitled", url: file.webViewLink ?? "", editedAt: file.modifiedByMeTime ?? "" }));
  return { files, sourceUrl: "https://drive.google.com/drive/recent" };
}

/** Reads the Time Log Sheet's Blocks tab (one request); its header is the third row. */
export async function loadTimeLog(fetcher: Fetcher, budget: Budget, token: string, sheetId: string, now: Date): Promise<DevTimeValue> {
  const result = await googleJson(fetcher, budget, `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent("'Blocks'!A3:J5000")}?valueRenderOption=FORMATTED_VALUE`, token);
  const [header, ...body] = (Array.isArray(result.values) ? result.values : []) as unknown[][];
  if (!Array.isArray(header) || !header.includes("Est. hours")) throw new Error("The Time Log Sheet has no Blocks tab with an Est. hours column.");
  const names = header.map((cell) => String(cell ?? "").trim());
  const rows = body.map((row) => Object.fromEntries(names.map((name, index) => [name, String((Array.isArray(row) ? row[index] : "") ?? "").trim()])));
  return devTimeFromLog(rows, now, sheetId);
}

const RECAP_WORDS = /\b(?:weekly|daily|monthly|project|status|client|sprint)\b|\brecap\b/gi;
const tidy = (text: string) => text.replace(RECAP_WORDS, " ").replace(/^[\s:–—|\-·]+|[\s:–—|\-·]+$/g, "").replace(/\s+/g, " ").trim();

/**
 * Project and one-line summary from a recap subject. Reply and forward
 * prefixes are dropped. With a separator (`:`, `—`, `–`, `|` or ` - `), the
 * side holding "Recap" names the project once "Recap" and words such as
 * "weekly" are removed ("Aura Logbook recap: shipped sync" → Aura Logbook);
 * if nothing is left, the other side is the project ("Weekly recap — Harbor").
 * Without a separator the subject minus those words is the project, and
 * `fallback` (the recipient) is used when nothing is left. Null when the
 * subject has no "recap".
 */
export function parseRecapSubject(subject: string, fallback = ""): { project: string; summary: string } | null {
  const clean = subject.replace(/^(?:\s*(?:re|fwd?|fw)\s*:\s*)+/i, "").trim();
  if (!/\brecap\b/i.test(clean)) return null;
  const split = /\s*(?::|—|–|\||\s-\s)\s*/.exec(clean);
  if (split) {
    const left = clean.slice(0, split.index);
    const right = clean.slice(split.index + split[0].length);
    const [recapSide, other] = /\brecap\b/i.test(left) ? [left, right] : [right, left];
    const project = tidy(recapSide);
    return project ? { project, summary: other.trim() || clean } : { project: tidy(other) || fallback || "Other", summary: other.trim() || clean };
  }
  return { project: tidy(clean) || fallback || "Other", summary: clean };
}

/** Recipient name or domain from a To header ("Ana <ana@harbor.test>" → Ana; "ops@harbor.test" → harbor.test). */
export function recipientLabel(to: string): string {
  const first = to.split(",")[0]?.trim() ?? "";
  const name = /^"?([^"<]+?)"?\s*</.exec(first)?.[1]?.trim();
  if (name) return name;
  return /@([^>\s]+)/.exec(first)?.[1] ?? "";
}

/** One project's latest recap. */
export interface RecapRow { project: string; summary: string; sentAt: string; daysSince: number }

/** Latest sent recap per project, newest first, from message headers. */
export function latestRecaps(messages: { subject: string; to: string; date: string }[], now: Date): RecapRow[] {
  const latest = new Map<string, RecapRow>();
  for (const message of messages) {
    const sent = Date.parse(message.date);
    const parsed = parseRecapSubject(message.subject, recipientLabel(message.to));
    if (!parsed || Number.isNaN(sent)) continue;
    const key = parsed.project.toLowerCase();
    const prior = latest.get(key);
    if (prior && Date.parse(prior.sentAt) >= sent) continue;
    latest.set(key, { project: parsed.project, summary: parsed.summary.slice(0, 160), sentAt: new Date(sent).toISOString(), daysSince: Math.max(0, Math.floor((now.getTime() - sent) / DAY_MS)) });
  }
  return [...latest.values()].sort((a, b) => Date.parse(b.sentAt) - Date.parse(a.sentAt));
}

/** Subject, To and Date headers from a Gmail batch response (multipart/mixed of JSON message bodies). */
export function parseGmailBatch(text: string): { subject: string; to: string; date: string }[] {
  const out: { subject: string; to: string; date: string }[] = [];
  for (const match of text.matchAll(/\{[\s\S]*?\n\}\s*(?=\r?\n--|$)/g)) {
    try {
      const message = JSON.parse(match[0]) as { payload?: { headers?: { name?: string; value?: string }[] }; internalDate?: string };
      const headers = message.payload?.headers ?? [];
      const header = (name: string) => headers.find((item) => item.name?.toLowerCase() === name)?.value ?? "";
      const internal = Number(message.internalDate);
      out.push({ subject: header("subject"), to: header("to"), date: Number.isFinite(internal) && internal > 0 ? new Date(internal).toISOString() : header("date") });
    } catch { /* a part that is not a message is skipped */ }
  }
  return out;
}

/** Messages per Gmail batch call; Gmail rate-limits parts of larger batches. */
export const GMAIL_BATCH_SIZE = 50;

/**
 * Latest sent recap per project (three requests): the newest 100 sent
 * messages, then their Subject, To and Date headers in two Gmail batch calls of 50.
 * The `gmail.metadata` grant reads headers only and cannot search, so recaps
 * older than the last 100 sent messages are not seen, and the summary is the
 * subject's text, not the body.
 */
export async function loadRecaps(fetcher: Fetcher, budget: Budget, token: string, now: Date) {
  const list = await googleJson(fetcher, budget, "https://gmail.googleapis.com/gmail/v1/users/me/messages?labelIds=SENT&maxResults=100", token);
  const ids = ((list.messages as { id?: string }[] | undefined) ?? []).map((message) => message.id).filter((id): id is string => Boolean(id));
  const messages: { subject: string; to: string; date: string }[] = [];
  // Gmail rate-limits parts of batches over 50, so the headers are read in batches of GMAIL_BATCH_SIZE.
  for (let index = 0; index < ids.length; index += GMAIL_BATCH_SIZE) {
    const boundary = "dashboard_batch";
    const body = ids.slice(index, index + GMAIL_BATCH_SIZE).map((id) => `--${boundary}\r\nContent-Type: application/http\r\n\r\nGET /gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=Subject&metadataHeaders=To&metadataHeaders=Date\r\n`).join("") + `--${boundary}--`;
    budget.take();
    const response = await fetcher("https://www.googleapis.com/batch/gmail/v1", { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": `multipart/mixed; boundary=${boundary}` }, body });
    if (response.status === 401) throw new Error("Google access has expired or was revoked. Run the consent helper again.");
    if (!response.ok) throw new Error(`Google API returned HTTP ${response.status}`);
    messages.push(...parseGmailBatch(await response.text()));
  }
  return { recaps: latestRecaps(messages, now), scanned: ids.length, sourceUrl: "https://mail.google.com/mail/u/0/#sent" };
}

/* ---------- Time Log behind (#300) ---------- */

/** What the "GemsForge Time Log" Sheet says about how current the business log is. */
export interface TimeLogValue {
  /** Newest `YYYY-MM-DD` in the Blocks and Manual log tabs ("" when none). */
  lastBlocks: string; lastManual: string; lastLogged: string;
  /** The "Updated …" note on the Weekly tab, as written ("" when missing). */
  weeklyNote: string;
  /** Newest day with a commit in a mapped repository, saved by the GitHub tick ("" before the first read). */
  lastCommitDay: string;
  sheetUrl: string;
}

/** A Sheet date cell as `YYYY-MM-DD`: ISO dates and US `M/D/YYYY` are read; anything else is "". */
export function sheetDay(cell: string): string {
  const text = cell.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  return us ? `${us[3]}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}` : "";
}

/** Newest date in a tab's "Date" column; the header is the first of the top 5 rows that has one. */
export function newestLogDate(rows: unknown[][]): string {
  const headerAt = rows.slice(0, 5).findIndex((row) => row.some((cell) => String(cell ?? "").trim() === "Date"));
  if (headerAt < 0) return "";
  const column = rows[headerAt].findIndex((cell) => String(cell ?? "").trim() === "Date");
  return rows.slice(headerAt + 1).map((row) => sheetDay(String(row[column] ?? ""))).filter(Boolean).sort().at(-1) ?? "";
}

/**
 * Reads the Blocks, Manual log and Weekly tabs in one batch request and
 * returns the newest logged dates and the Weekly "Updated …" note.
 * `lastCommitDay` is filled in by the refresh from the GitHub tick.
 */
export async function loadTimeLogStatus(fetcher: Fetcher, budget: Budget, token: string, sheetId: string): Promise<Omit<TimeLogValue, "lastCommitDay">> {
  const ranges = ["'Blocks'!A1:J5000", "'Manual log'!A1:J5000", "'Weekly'!A1:J40"].map((range) => `ranges=${encodeURIComponent(range)}`).join("&");
  const result = await googleJson(fetcher, budget, `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values:batchGet?${ranges}&valueRenderOption=FORMATTED_VALUE`, token);
  const tabs = (Array.isArray(result.valueRanges) ? result.valueRanges : []).map((range) => (Array.isArray(pick(range, "values")) ? pick(range, "values") as unknown[][] : []));
  const [blocks = [], manual = [], weekly = []] = tabs;
  const lastBlocks = newestLogDate(blocks);
  const lastManual = newestLogDate(manual);
  const weeklyNote = weekly.flat().map((cell) => String(cell ?? "").trim()).find((cell) => /^updated\b/i.test(cell)) ?? "";
  return { lastBlocks, lastManual, lastLogged: [lastBlocks, lastManual].sort().at(-1) ?? "", weeklyNote: weeklyNote.slice(0, 120), sheetUrl: `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId)}/edit` };
}

/** Newest commit day (owner time zone) across the mapped repositories: one request each, newest commit only. */
export async function loadLastCommitDay(fetcher: Fetcher, budget: Budget, env: SourceEnv, repos: string[]): Promise<string> {
  let newest = "";
  for (const repo of repos) {
    const list = await request(fetcher, budget, `https://api.github.com/repos/${repo}/commits?per_page=1`, githubToken(env, repo.split("/")[0]), { headers: { Accept: "application/vnd.github+json" } });
    const at = Array.isArray(list) ? pick(list[0], "commit", "author", "date") : undefined;
    if (typeof at === "string" && !Number.isNaN(Date.parse(at))) { const day = dayKey(new Date(at)); if (day > newest) newest = day; }
  }
  return newest;
}

/**
 * How far behind the business log is: `bad` (red) when the newest logged day
 * is more than 7 days old or there is none, `warn` (amber) when it is older than
 * the newest commit day or more than 2 days old, else `ok`.
 */
export function timeLogTone(value: Pick<TimeLogValue, "lastLogged" | "lastCommitDay">, now: Date): "ok" | "warn" | "bad" {
  if (!value.lastLogged) return "bad";
  const age = Math.round((Date.parse(`${dayKey(now)}T12:00:00Z`) - Date.parse(`${value.lastLogged}T12:00:00Z`)) / DAY_MS);
  if (age > 7) return "bad";
  if (age > 2 || (value.lastCommitDay && value.lastLogged < value.lastCommitDay)) return "warn";
  return "ok";
}
