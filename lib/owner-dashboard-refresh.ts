/**
 * Worker refresh of the owner dashboard (#211).
 *
 * One cron (`*\/5 * * * *`, production only) runs one source group per tick
 * in rotation, and every run stays under the Workers Free limit of 50 subrequests:
 *
 * | 5-minute slot (mod 5) | Group      | Sections it refreshes                      |
 * | --------------------- | ---------- | ------------------------------------------ |
 * | 0                     | notion     | projects, tasks, then the #508 GitHub and #509 Google picks, then the #511 picks |
 * | 1                     | github     | projects (stages, open PRs)                |
 * | 2                     | cloudflare | cloudflare (site health)                   |
 * | 3                     | progress   | goals (milestones), devtime                |
 * | 4                     | workspace  | limits and the Workspace health panels     |
 *
 * So each group refreshes every 25 minutes. The `workspace` group (#359) was
 * added to the same cron rather than as a new Cron Trigger, because the
 * owner's Cloudflare account is at its 5-cron limit. Slots count from the
 * epoch, not the hour, so the rotation stays even across hours. The `progress` group (#343) took goal
 * milestones, the newest commit day and commit-based hours off the GitHub tick:
 * with nine mapped repositories the GitHub tick alone used its whole budget, so
 * those sections never loaded. The GitHub tick itself now stops cleanly at the
 * budget and carries on from where it stopped on the next run (see `loadGitHub`).
 *
 * When the Google secrets are set (#212), the Cloudflare tick also reads the
 * configuration Sheet (3 requests) and saves it, and any tick reads it when
 * no configuration is saved yet. The Cloudflare tick then refreshes calendar
 * (one request per calendar page), documents (one per folder) and mail (two
 * requests) with the same access token. A failed read keeps the saved mappings and
 * shows "Configuration Sheet" as a partial source in Recent progress. Whenever the Sheet is read,
 * its optional list tabs (#510: renewals, booking pages, notebooks; #511: Script property names) are
 * saved as their own sections from the same batch, with no extra request.
 *
 * Every run then rebuilds `activity` from what is saved. The Worker is the
 * only writer: the Apps Script push (#210) was removed in #212, so the Google
 * secrets are required for the mappings and the Google sections.
 *
 * Each section fails on its own and keeps its last good value, exactly like
 * Apps Script. Writes are conditional on the R2 etag, so two refreshes that
 * race (cron and on-demand) never overwrite each other; the loser re-reads and
 * retries.
 */
import { SECTION_NAMES, dayKey, validateSnapshot, type DashboardSnapshot, type Section, type SectionName } from "./owner-dashboard.ts";
import { isRulesInventory } from "./shared-rules.ts";
import type { ProjectDelivery } from "./owner-dashboard-projects.ts";
import { CONFIG_KEY, SNAPSHOT_KEY, STATE_KEY, workerRefreshOn } from "./owner-dashboard-keys.ts";

export { CONFIG_KEY, STATE_KEY, workerRefreshOn };
import type { GoogleEnv } from "./owner-dashboard-google.ts";
import {
  BudgetExceeded, newest, validateConfig,
  type CompletedTask, type CronCache, type WorkerScriptRef, type DashboardConfig, type Fetcher, type GitHubProgress, type NotionProject, type SourceEnv,
} from "./owner-dashboard-sources.ts";
import { composeClientDates } from "./owner-dashboard-workspace.ts";
import { sheetLists } from "./owner-dashboard-sheet-picks.ts";
import { PROJECT_DASHBOARDS } from "./owner-dashboard-projects.ts";
import { composeGoals, parseMilestone, type GoalRow, type MilestoneProgress } from "./owner-dashboard-status.ts";
import { composeServices, nextMatch, sourceDiff, type GemLifeEnv, type LifeGoal, type LifeProject, type LifeService, type SourceMatch } from "./owner-dashboard-gemlife.ts";
// Every outside read and write goes through the data sources (#468).
import {
  access as accessSource, cloudflare as cloudflareSource, gemlife as gemlifeSource, github as githubSource, google as googleSource, notion as notionSource, sourceContext,
} from "./dashboard-sources/index.ts";

/** The one production cron. */
export const REFRESH_CRON = "*/5 * * * *";
export const REFRESH_GROUPS = ["notion", "github", "cloudflare", "progress", "workspace"] as const;
export type RefreshGroup = (typeof REFRESH_GROUPS)[number];

/**
 * The group a cron tick runs: each 5-minute slot since the epoch takes the next
 * group (Notion, GitHub, Cloudflare, progress, workspace), repeating, so every
 * group runs every 25 minutes whatever the hour.
 */
export function groupForTime(scheduledTime: number): RefreshGroup {
  return REFRESH_GROUPS[Math.floor(scheduledTime / 300_000) % REFRESH_GROUPS.length];
}

export interface WorkerState {
  /**
   * The last good copy of each GemLife list (PORT-337), kept so the panels still show data, with its
   * age, while GemLife is unreachable. Present only while the GemLife secrets are set; it then feeds
   * Projects, Goals and Services in place of the Notion rows. `match` is how it compared with Notion.
   */
  gemlife?: {
    projects?: LifeProject[]; goals?: LifeGoal[]; services?: LifeService[]; match?: SourceMatch;
    /** Why a list's last read failed; its copy above is then older than the last tick. */
    errors?: { projects?: string; goals?: string; services?: string };
  };
  /** Last project delivery read; repository failures retain prior rows and mark them stale. */
  projectDelivery?: ProjectDelivery;
  notion?: { projects: NotionProject[]; completed: CompletedTask[]; goals?: GoalRow[]; goalsNote?: string | null };
  /** Milestone progress for goals (#300), read on the GitHub tick, keyed by milestone URL. */
  milestones?: Record<string, MilestoneProgress>;
  /** Newest commit day across mapped repositories (#300), for the Time Log behind check. */
  lastCommitDay?: string;
  /**
   * `staleRepos`: repositories showing counts kept from an earlier run because this one could not read them.
   * `projectIds` and `cursor` (#343) carry the GitHub tick across runs that stop at the request budget.
   */
  github?: GitHubProgress & { error: string | null; staleRepos?: string[]; readAt?: string };
  /** Saved Worker schedules per account (#336), so each tick reads only new, redeployed or old ones. Account IDs stay here, out of the snapshot. */
  crons?: CronCache;
  /** Last read of the configuration Sheet (#212): when it last succeeded and the latest error, if any. */
  google?: { configReadAt: string | null; error: string | null };
}

export interface RefreshEnv extends SourceEnv, GoogleEnv, GemLifeEnv { BUCKET?: R2Bucket; DASHBOARD_WORKER_REFRESH?: string }
/** `errors.config`: the configuration Sheet could not be read; the saved mappings were used. */
export interface RefreshResult { group: RefreshGroup; requests: number; errors: Partial<Record<SectionName | "github" | "config", string>>; skipped?: string }

const message = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 180);
const readJson = async <T>(bucket: R2Bucket, key: string): Promise<T | null> => {
  const object = await bucket.get(key);
  return object ? (await object.json<T>().catch(() => null)) : null;
};

/**
 * Joins one GitHub tick with what earlier ticks saved (#343). Repositories this run read in full
 * replace their saved counts, merged and open pull requests; the rest keep their last good values,
 * so a run that stops at the request budget never blanks a project. Unreadable repositories keep
 * their last counts flagged as out of date (`staleRepos`), as before.
 */
export function mergeGitHub(prior: WorkerState["github"], run: GitHubProgress, sinceDay: string): NonNullable<WorkerState["github"]> {
  const counted = new Set(run.countedRepos ?? []);
  const read = new Set(run.readRepos ?? []);
  const counts: GitHubProgress["counts"] = {};
  for (const [repo, stages] of Object.entries(prior?.counts ?? {})) if (!counted.has(repo)) counts[repo] = stages;
  Object.assign(counts, run.counts);
  const unreadable: GitHubProgress["unreadable"] = {};
  for (const [repo, reason] of Object.entries(prior?.unreadable ?? {})) if (!counted.has(repo) && !read.has(repo)) unreadable[repo] = reason;
  Object.assign(unreadable, run.unreadable);
  const staleRepos = Object.keys(run.unreadable).filter((repo) => prior?.counts[repo] && Object.keys(prior.counts[repo]).length && !run.counts[repo]);
  for (const repo of staleRepos) counts[repo] = prior!.counts[repo];
  const open = Object.fromEntries(Object.entries(prior?.open ?? {}).filter(([repo]) => !read.has(repo)));
  Object.assign(open, run.open);
  const merges = [...(prior?.merges ?? []).filter((merge) => !read.has(merge.repo) && dayKey(new Date(merge.at)) >= sinceDay), ...run.merges];
  const partialRepos = [...new Set([...(prior?.partialRepos ?? []).filter((repo) => !read.has(repo)), ...run.partialRepos])];
  return { counts, unreadable, merges, partialRepos, open, projectIds: run.projectIds, cursor: run.cursor, staleRepos, error: null };
}

/** Returns every distinct repository mapped to a Notion project, preserving sheet order (#233). */
export function projectRepositories(config: DashboardConfig, projectId: string): string[] {
  const seen = new Set<string>();
  return config.projects.filter(row => row.NotionPageId.replace(/-/g, "").toLowerCase() === projectId.replace(/-/g, "").toLowerCase())
    .map(row => row.GitHubRepo).filter(repo => {
      const key = repo.toLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/** GitHub repository names are case-insensitive even when Sheet rows use different casing. */
function repoValue<T>(values: Record<string, T> | undefined, repo: string): T | undefined {
  if (!values) return undefined;
  const key = Object.keys(values).find(name => name.toLowerCase() === repo.toLowerCase());
  return key === undefined ? undefined : values[key];
}

/** Joins project identity with counts across its repositories. Unreadable repositories remain named. */
export function composeProjects(config: DashboardConfig, notion: NotionProject[], github: WorkerState["github"]) {
  const projects = notion.map(row => {
    const repositories = projectRepositories(config, row.id);
    const repository = repositories[0] ?? "";
    const stages: Record<string, number> = {};
    const notes: string[] = [];
    let openPulls: number | null = null;
    const repositoryDetails = repositories.map(repo => {
      const counts = repoValue(github?.counts, repo) ?? {};
      const stale = Boolean((github?.error || github?.staleRepos?.some(name => name.toLowerCase() === repo.toLowerCase())) && Object.keys(counts).length);
      const unreadable = Boolean(repoValue(github?.unreadable, repo) || github?.error);
      const note = stale ? "GitHub progress is out of date: the last refresh failed"
        : unreadable ? "GitHub repo not readable by the dashboard token"
        : !Object.keys(counts).length ? "Not on a GitHub Project board" : "";
      if (note) notes.push(repositories.length > 1 ? `${repo}: ${note}` : note);
      for (const [stage, count] of Object.entries(counts)) stages[stage] = (stages[stage] ?? 0) + count;
      const pulls = !unreadable ? repoValue(github?.open, repo) ?? null : null;
      if (pulls !== null) openPulls = (openPulls ?? 0) + pulls;
      return { repository: repo, githubUrl: `https://github.com/${repo}`, openPulls: pulls, deliveryStatus: note };
    });
    return { ...row, repository, githubUrl: repository ? `https://github.com/${repository}` : "",
      repositories: repositoryDetails, stages, openPulls,
      partialOpenPulls: repositoryDetails.some(repo => repo.openPulls === null),
      cappedOpenPulls: repositoryDetails.some(repo => repo.openPulls !== null && repo.openPulls >= 100), deliveryStatus: notes.join(" · ") };
  });
  const active = projects.filter(item => item.status === "In progress");
  return { activeCount: active.length, projects: active.slice(0, 12), sourceUrl: config.sourceLinks.projects, newestAt: newest(notion.map(row => row.editedAt ?? "")) };
}

/**
 * Cloudflare accounts whose cron usage the Site health panel shows (#336),
 * each named by the first production hostname mapped to it, so no account ID
 * reaches the snapshot. The `CLOUDFLARE_ACCOUNT_ID` default with no mapped
 * site is "Default account"; other unnamed ones are numbered.
 */
export function cronAccounts(config: DashboardConfig, env: SourceEnv): { id: string; label: string }[] {
  const ids = [...new Set([...config.projects.map((row) => row.CloudflareAccountId), env.CLOUDFLARE_ACCOUNT_ID ?? ""].filter(Boolean))];
  return ids.map((id, index) => {
    const host = config.projects.find((row) => (row.CloudflareAccountId || env.CLOUDFLARE_ACCOUNT_ID) === id && row.CloudflareWorker && row.ProductionHostname)?.ProductionHostname;
    return { id, label: host ?? (id === env.CLOUDFLARE_ACCOUNT_ID ? "Default account" : `Account ${index + 1}`) };
  });
}

/** The project rows the panels are built from: GemLife's last good copy once it has one (PORT-337), else Notion's. */
const projectRows = (state: WorkerState): NotionProject[] => state.gemlife?.projects ?? state.notion?.projects ?? [];
/** The goal rows the Goals panel and the milestone reads use: GemLife's last good copy once it has one, else Notion's. */
const goalRows = (state: WorkerState): GoalRow[] | undefined => state.gemlife?.goals ?? state.notion?.goals;

/** Projects section value; from GemLife it says so, and links to no board (GemLife's address stays out of the snapshot). */
function projectsValue(config: DashboardConfig, state: WorkerState) {
  const value = composeProjects(config, projectRows(state), state.github);
  return state.gemlife?.projects ? { ...value, sourceUrl: "", source: "GemLife" } : value;
}

/**
 * Goals section value from the saved rows and milestones (no requests), or null when no goals were
 * read yet. From GemLife (PORT-337) it carries `source` and the comparison with Notion, has no board
 * link and no write-back note: progress is not written back to GemLife.
 */
export function goalsValue(config: DashboardConfig, state: WorkerState, now: Date) {
  const life = state.gemlife?.goals;
  if (life) return { ...composeGoals(life, state.milestones ?? {}, now, "", null), source: "GemLife", notionMatch: state.gemlife?.match ?? null };
  return state.notion?.goals ? composeGoals(state.notion.goals, state.milestones ?? {}, now, config.status.goalsBoard, state.notion.goalsNote ?? null) : null;
}

/** 13 Sunday-to-Saturday weeks ending this week, in the owner's time zone. */
function activityDates(now: Date) {
  const today = dayKey(now);
  const anchor = new Date(`${today}T12:00:00Z`);
  const start = anchor.getTime() - (anchor.getUTCDay() + 12 * 7) * 86_400_000;
  return { today, dates: Array.from({ length: 91 }, (_, index) => new Date(start + index * 86_400_000).toISOString().slice(0, 10)) };
}
const dayOf = (value: string) => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? value : Number.isNaN(Date.parse(value)) ? "" : dayKey(new Date(value)));

/** Activity section value, as `loadActivity_` builds it, from saved data only (no requests). */
export function composeActivity(config: DashboardConfig, state: WorkerState, sections: DashboardSnapshot["sections"], now: Date) {
  const { today, dates } = activityDates(now);
  const firstDay = dates[0];
  const partialSources: string[] = (["projects", "tasks", "calendar", "cloudflare"] as const).filter((name) => sections[name]?.error);
  const names: Record<string, string> = {};
  for (const project of projectRows(state)) {
    names[project.id.replace(/-/g, "")] = project.name;
    for (const repo of projectRepositories(config, project.id)) names[repo.toLowerCase()] = project.name;
  }
  type Item = { at: string; title: string; category: string; url: string; project?: string };
  const items: Item[] = config.highlights.filter((row) => row.Pinned.toLowerCase() === "yes").map((row) => ({ at: row.Date, title: row.Title, category: row.Category || "Highlight", url: row.URL }));
  for (const task of state.notion?.completed ?? []) items.push({ at: task.at, title: `Completed ${task.title}`, category: "Task", url: task.url });
  const calendar = sections.calendar?.value as { recentMilestones?: { at: string; title: string; category: string; url: string }[] } | null | undefined;
  for (const event of calendar?.recentMilestones ?? []) items.push({ at: event.at, title: event.title, category: event.category, url: event.url });
  const cloud = sections.cloudflare?.value as { sites?: { hostname: string; url: string; deployedAt?: string | null }[] } | null | undefined;
  for (const site of cloud?.sites ?? []) {
    if (!site.deployedAt || dayOf(site.deployedAt) < firstDay) continue;
    const row = config.projects.find((item) => item.ProductionHostname === site.hostname);
    items.push({ at: site.deployedAt, title: `Deployed ${site.hostname}`, category: "Deployment", url: site.url, project: (row && names[row.NotionPageId.replace(/-/g, "")]) || site.hostname });
  }
  for (const merge of state.github?.merges ?? []) items.push({ at: merge.at, title: merge.title, category: "Merged PR", url: merge.url, project: names[merge.repo.toLowerCase()] || merge.repo.split("/")[1] });
  for (const repo of state.github?.partialRepos ?? []) partialSources.push(`GitHub ${repo}`);
  if (state.github?.error) partialSources.push("GitHub");
  if (state.google?.error) partialSources.push("Configuration Sheet");

  const all = items.filter((item) => { const day = dayOf(item.at); return day >= firstDay && day <= today; })
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const counts: Record<string, number> = {};
  for (const item of all) counts[dayOf(item.at)] = (counts[dayOf(item.at)] ?? 0) + 1;
  return {
    days: dates.map((date) => ({ date, count: date > today ? null : counts[date] ?? 0 })),
    items: all.slice(0, 100),
    recentCount: all.filter((item) => Date.parse(item.at) >= now.getTime() - 14 * 86_400_000).length,
    detailsLimited: all.length > 100,
    partialSources,
  };
}

/** One source's result: a value, an error, or (with `partial`) a value read only in part. */
type Update = { value: unknown; error?: string; partial?: boolean } | { error: string };

/**
 * Success keeps the new value; failure keeps the last good value and records the error. A partial
 * read (#508: some owners or repositories unread) counts as a failure when there is a last good
 * value to keep, and is stored with its error only when there is none, so it is still marked stale.
 */
const outcome = (prior: Section | undefined, result: Update, at: string): Section =>
  !("value" in result) || (result.partial && prior?.value != null)
    ? { value: prior?.value ?? null, updatedAt: prior?.updatedAt ?? null, error: result.error ?? "Read only in part." }
    : { value: result.value, updatedAt: at, error: result.error ?? null };

/**
 * Marks a #508 GitHub read that left owners or repositories unread as partial, with a section error
 * that names them (the budget or access message first, so the chain breaks and limits cards see it).
 */
const partialRead = <T extends { unread: string[]; error: string | null }>(result: { value: T } | { error: string }): Update =>
  !("value" in result) || !result.value.unread.length ? result
    : { value: result.value, partial: true, error: `${result.value.error ?? "Read only in part."} Not read: ${result.value.unread.join(", ")}.` };

/**
 * Runs one source group and merges it into the stored snapshot. Needs the
 * bucket and a configuration read from the Sheet (saved from an earlier run,
 * or read now); without them it does nothing and says why. `fetcher` and `now` are
 * injectable for tests.
 */
export async function refreshGroup(group: RefreshGroup, env: RefreshEnv, options: { fetcher?: Fetcher; now?: Date } = {}): Promise<RefreshResult> {
  const fetcher = options.fetcher ?? ((input, init) => fetch(input, init));
  const now = options.now ?? new Date();
  const at = now.toISOString();
  const result: RefreshResult = { group, requests: 0, errors: {} };
  if (!env.BUCKET) return { ...result, skipped: "Dashboard storage is unavailable." };
  const bucket = env.BUCKET;
  const saved = validateConfig(await readJson<unknown>(bucket, CONFIG_KEY));
  const state = (await readJson<WorkerState>(bucket, STATE_KEY)) ?? {};
  const ctx = sourceContext(env, { fetcher, now });
  const budget = ctx.budget;
  let loaded = saved.ok ? saved.config : null;
  /** The run's Google access token, or why there is none (shown on the Google sections). */
  let google: { token: string } | { error: string } | null = null;
  /** Whether this run read the Sheet (#510: its list tabs are written only then), and how it went. */
  let sheetRead: "ok" | "failed" | null = null;
  // Without Google access there is no Sheet read, so an old Sheet error must not linger in Recent progress.
  // GemLife (PORT-337) feeds Projects, Goals and Services only while its secrets are set; without them
  // its saved copy is dropped, so the panels go back to the Notion rows.
  const lifeOn = gemlifeSource.isOn(ctx);
  if (!lifeOn) delete state.gemlife;
  if (!googleSource.hasGoogle(ctx)) delete state.google;
  // Read the Sheet on the Cloudflare tick, or on any tick when nothing is saved yet (#212).
  else if (group === "cloudflare" || !loaded) {
    try {
      google = { error: "" };
      const token = await googleSource.getGoogleToken(ctx);
      google = { token };
      loaded = await googleSource.getSheetConfig(ctx, token, loaded);
      await bucket.put(CONFIG_KEY, JSON.stringify(loaded), { httpMetadata: { contentType: "application/json" } });
      state.google = { configReadAt: at, error: null };
      sheetRead = "ok";
    } catch (error) {
      const reason = message(error);
      state.google = { configReadAt: state.google?.configReadAt ?? null, error: reason };
      result.errors.config = reason;
      sheetRead = "failed";
      if (google && "error" in google) google = { error: reason };
    }
  }
  if (!loaded) {
    result.requests = budget.used;
    if (state.google) await bucket.put(STATE_KEY, JSON.stringify(state), { httpMetadata: { contentType: "application/json" } });
    // On a fresh environment the usual cause is missing Google secrets; say so rather than only "not read".
    return { ...result, skipped: googleSource.hasGoogle(ctx) ? "No valid configuration has been read from the Sheet yet." : `No valid configuration has been read from the Sheet yet. ${googleSource.GOOGLE_NOT_SET}` };
  }
  const config = loaded;
  const updates: Partial<Record<SectionName, Update>> = {};
  // Lists on the configuration Sheet (#510): renewals, booking pages and notebooks come from the
  // Sheet read above (no request of their own); a failed read keeps the last saved lists, marked stale.
  if (sheetRead === "ok") {
    const lists = sheetLists(config, env.DASHBOARD_CONFIG_SHEET_ID ?? "");
    updates.renewals = { value: lists.renewals };
    updates.booking = { value: lists.booking };
    updates.notebooks = { value: lists.notebooks };
    updates.scriptProperties = { value: lists.scriptProperties };
  } else if (sheetRead === "failed") {
    for (const name of ["renewals", "booking", "notebooks", "scriptProperties"] as const) updates[name] = { error: result.errors.config ?? "The configuration Sheet could not be read." };
  }

  const attempt = async <T>(run: () => Promise<T>): Promise<{ value: T } | { error: string }> => {
    try { return { value: await run() }; } catch (error) { return { error: error instanceof BudgetExceeded ? error.message : message(error) }; }
  };

  if (group === "notion") {
    // GemLife first (PORT-337): three requests, ahead of the Notion reads so they are never the ones
    // the budget cuts. Each list fails on its own and keeps its last good copy.
    const life = lifeOn ? {
      projects: await attempt(() => gemlifeSource.getProjects(ctx)),
      goals: await attempt(() => gemlifeSource.getGoals(ctx)),
      services: await attempt(() => gemlifeSource.getServices(ctx)),
    } : null;
    if (life) {
      state.gemlife = {
        ...state.gemlife,
        ...("value" in life.projects ? { projects: life.projects.value } : {}),
        ...("value" in life.goals ? { goals: life.goals.value } : {}),
        ...("value" in life.services ? { services: life.services.value } : {}),
        errors: {
          ...("error" in life.projects ? { projects: life.projects.error } : {}),
          ...("error" in life.goals ? { goals: life.goals.error } : {}),
          ...("error" in life.services ? { services: life.services.error } : {}),
        },
      };
    }
    const projects = await attempt(() => notionSource.getProjects(ctx, config));
    const tasks = await attempt(() => notionSource.getTasks(ctx, config));
    state.notion = {
      projects: "value" in projects ? projects.value : state.notion?.projects ?? [],
      completed: "value" in tasks ? tasks.value.completed : state.notion?.completed ?? [],
      goals: state.notion?.goals, goalsNote: state.notion?.goalsNote,
    };
    updates.tasks = "value" in tasks ? { value: tasks.value.value } : tasks;
    // Goals (#300): read every goal, join saved milestone progress, write Progress and Next step back when they changed.
    const goals = await attempt(async () => {
      const rows = await notionSource.getGoals(ctx, config.status.goalsSource);
      const view = composeGoals(rows, state.milestones ?? {}, now, config.status.goalsBoard, null);
      const note = await notionSource.setGoalProgress(ctx, rows, view.goals);
      return { rows, note };
    });
    if ("value" in goals) { state.notion.goals = goals.value.rows; state.notion.goalsNote = goals.value.note; }
    if (life && state.gemlife) {
      // While both are read, Notion is only the comparison: it shows the owner whether GemLife has
      // matched it for a week before the Notion reads are removed. A failed Notion read is not a
      // dashboard error here; it just leaves the comparison as it was.
      state.gemlife.match = nextMatch(state.gemlife.match, {
        projects: "value" in life.projects && "value" in projects ? sourceDiff(projects.value, life.projects.value) : null,
        goals: "value" in life.goals && "value" in goals ? sourceDiff(goals.value.rows, life.goals.value) : null,
      }, at);
      updates.services = "value" in life.services ? { value: composeServices(life.services.value) } : life.services;
    }
    // A list GemLife has never delivered (secrets set while it is down) has no copy to keep, so that
    // panel stays on the Notion rows until the first good read; Services then shows the GemLife error.
    if (life && state.gemlife?.projects) updates.projects = "value" in life.projects ? { value: projectsValue(config, state) } : life.projects;
    else updates.projects = "value" in projects ? { value: composeProjects(config, projects.value, state.github) } : projects;
    if (life && state.gemlife?.goals) updates.goals = "value" in life.goals ? { value: goalsValue(config, state, now) } : life.goals;
    else updates.goals = "value" in goals ? { value: composeGoals(goals.value.rows, state.milestones ?? {}, now, config.status.goalsBoard, goals.value.note) } : goals;
    updates.notionPages = await attempt(() => notionSource.getRecentPages(ctx));
    // Dev engine picks (#508): GitHub reads that need no new access, last so they only spend what the
    // Notion reads left (8 requests, one more per rate-limit retry). Each fails on its own and keeps
    // its last value; a read that leaves an owner unread is partial and keeps the last full value too.
    const repos = [...new Set(PROJECT_DASHBOARDS.flatMap((project) => project.githubRepos))];
    updates.prsOpened = partialRead(await attempt(() => githubSource.getPrsOpened(ctx, repos, activityDates(now).dates[0])));
    updates.rulesProof = partialRead(await attempt(() => githubSource.getRulesProof(ctx, [...new Set(repos.map((repo) => repo.split("/")[0]))])));
    updates.sharedSkills = await attempt(() => githubSource.getSharedSkills(ctx));
    updates.uiComponents = await attempt(() => githubSource.getUiComponents(ctx));
    // Scheduled agents (#511): the platform schedule file and one GraphQL read of the prompt versions.
    updates.agentSchedules = await attempt(() => githubSource.getAgentSchedules(ctx));
    // Google Workspace picks (#509): Drive and Gmail metadata with the existing read-only grant, after the
    // #508 reads (one token exchange, unless this tick already has a token, and 7 or 8 reads). Each fails
    // on its own and keeps its last value. Without Google access they are left alone here; the
    // Cloudflare tick flags them, as it does the other Google sections.
    if (googleSource.hasGoogle(ctx)) {
      const access: { token: string } | { error: string } = google && "token" in google ? google
        : await attempt(() => googleSource.getGoogleToken(ctx)).then((token) => ("value" in token ? { token: token.value } : { error: token.error }));
      const withToken = <T>(read: (token: string) => Promise<T>) => attempt(() => ("token" in access ? read(access.token) : Promise.reject(new Error(access.error))));
      updates.appsScript = await withToken((token) => googleSource.getAppsScript(ctx, token));
      updates.rawSecrets = await withToken((token) => googleSource.getRawSecrets(ctx, token));
      updates.driveCleanup = await withToken((token) => googleSource.getDriveCleanup(ctx, token, config));
      const labels = await withToken((token) => googleSource.getMailLabels(ctx, token));
      updates.mailLabels = labels;
      // The inbox total comes from the labels batch, so the sample can say whether it is the whole inbox.
      updates.inboxThreads = await withToken((token) => googleSource.getInboxThreads(ctx, token, "value" in labels ? labels.value.inboxThreads : null));
      // Mail volume (#511) goes last: one Gmail list and up to ten batches, so it only spends what is left.
      updates.mailVolume = await withToken((token) => googleSource.getMailVolume(ctx, token));
    }
  } else if (group === "github") {
    const prior = state.github;
    const github = await attempt(() => githubSource.getProjectBoards(ctx, config, activityDates(now).dates[0], { projectIds: prior?.projectIds, cursor: prior?.cursor }));
    const empty = "value" in github && github.value.stopped && !github.value.countedRepos?.length && !github.value.readRepos?.length;
    // `readAt` (#360): when GitHub last answered, so the Stale data check can see a GitHub outage.
    // A tick where every repository was refused doesn't count as GitHub answering.
    const answered = "value" in github && Boolean(github.value.countedRepos?.length || github.value.readRepos?.some((repo) => !github.value.partialRepos.includes(repo)));
    if ("value" in github && !empty) state.github = { ...mergeGitHub(prior, github.value, activityDates(now).dates[0]), readAt: answered ? at : prior?.readAt };
    else {
      const error = "value" in github ? "Refresh stopped at the Workers subrequest limit." : github.error;
      state.github = { ...(prior ?? { counts: {}, unreadable: {}, merges: [], partialRepos: [], open: {} }), ...("value" in github ? { projectIds: github.value.projectIds } : {}), error };
      result.errors.github = error;
    }
  } else if (group === "progress") {
    // Goal milestones (#300): one request each, for the goals saved on the last Notion tick.
    let milestoneError: string | null = null;
    const urls = (goalRows(state) ?? []).filter((goal) => goal.status === "In progress" && parseMilestone(goal.milestone)).map((goal) => goal.milestone);
    if (urls.length) {
      const milestones = await attempt(() => githubSource.getMilestones(ctx, urls));
      if ("value" in milestones) state.milestones = { ...(state.milestones ?? {}), ...milestones.value };
      else milestoneError = milestones.error;
    }
    // A failed milestone read still recomposes the goals but keeps the error on the section, so the panel warns (#300).
    // While GemLife's goals are an older copy (its last read failed), the section is left alone, so it
    // keeps that copy's date and error instead of looking freshly read (PORT-337).
    const lifeCopyOld = Boolean(state.gemlife?.goals && state.gemlife.errors?.goals);
    const recomposed = lifeCopyOld ? null : goalsValue(config, state, now);
    if (recomposed) updates.goals = { value: recomposed, ...(milestoneError ? { error: milestoneError } : {}) };
    // Time Log behind (#300): the newest commit day, compared with the business log on the Google tick.
    if (config.status.timeLogSheetId) {
      const repos = [...new Set(config.projects.map((row) => row.GitHubRepo).filter(Boolean))];
      const newest = await attempt(() => githubSource.getLastCommitDay(ctx, repos));
      if ("value" in newest && newest.value) state.lastCommitDay = newest.value;
    }
    // Dev time (#300) from commits, only when no Time Log Sheet is set (the Google tick reads that instead).
    if (!config.status.timeLogSheetId) {
      updates.devtime = await attempt(() => githubSource.getCommitHours(ctx, [...new Set(config.projects.map((row) => row.GitHubRepo).filter(Boolean))]));
    }
    // Keep the established progress sources first; each new repo uses one budgeted read-only call.
    state.projectDelivery = await githubSource.getProjectDelivery(ctx, state.projectDelivery);
  } else if (group === "workspace") {
    // The inventory rotates through repositories across ticks and keeps its own dated snapshot.
    const previousRules = (await readJson<DashboardSnapshot>(bucket, SNAPSHOT_KEY))?.sections?.sharedRules?.value;
    updates.sharedRules = await attempt(() => githubSource.getSharedRules(ctx, isRulesInventory(previousRules) ? previousRules : null));
    // Limits and access (#359): two token checks. The owner of the first mapped repository picks the GitHub token.
    const githubOwner = config.projects.find((row) => row.GitHubRepo)?.GitHubRepo.split("/")[0] ?? "";
    updates.limits = await attempt(() => accessSource.getLimits(ctx, githubOwner));
    // Waiting on you (#358): four GitHub searches per owner of a mapped repository.
    const owners = [...new Set(config.projects.map((row) => row.GitHubRepo.split("/")[0]).filter(Boolean))];
    updates.ownerWaits = owners.length ? await attempt(() => githubSource.getOwnerWaits(ctx, owners)) : { error: "Not configured" };
    // Release gap (#357): one GraphQL request per mapped repository (Projects tab and project tabs), last so it uses what is left.
    const gapRepos = [...new Set([...config.projects.map((row) => row.GitHubRepo), ...PROJECT_DASHBOARDS.flatMap((project) => project.githubRepos)].filter(Boolean))];
    // Stale data (#360): the threshold and when GitHub last answered, from saved state (no requests).
    updates.freshness = { value: { staleDays: config.status.staleDays, githubReadAt: state.github?.readAt ?? null } };
    // Doc health (#362): one or two Notion requests for the Doc Catalog, before the release gap takes what is left.
    updates.docHealth = await attempt(() => notionSource.getDocHealth(ctx, config.status));
    // The previous result lets the gap read start with the repositories read longest ago (QA on #381).
    const priorGap = (await readJson<DashboardSnapshot>(bucket, SNAPSHOT_KEY))?.sections?.releaseGap?.value ?? null;
    updates.releaseGap = gapRepos.length ? await attempt(() => githubSource.getReleaseGap(ctx, gapRepos, priorGap)) : { error: "Not configured" };
  } else {
    updates.cloudflare = await attempt(() => cloudflareSource.getSites(ctx, config));
    // Time Log switched off or never set (#304): clear its status so the Device sync line reads
    // "Not set up" instead of keeping the last Time Log reading, which would turn "behind" forever.
    if (!config.status.timeLogSheetId) updates.timeLog = { value: null };
    // Hosted projects (#300): every Worker and Pages project per account, joined with this tick's site checks.
    const checked = "value" in updates.cloudflare ? (updates.cloudflare.value as { sites: { hostname: string; worker: string; up: boolean; errors: number | null; deployedAt?: string | null }[] }).sites : [];
    // Accounts carry a label (their first mapped hostname) so a refused account can be named without its id (#343).
    const scripts = new Map<string, WorkerScriptRef[]>();
    updates.hosted = await attempt(() => cloudflareSource.getHosted(ctx, cronAccounts(config, env), checked, config.projects, scripts));
    // Google sections ride on the Cloudflare tick (D20); a failed token exchange marks them all stale.
    if (google) {
      const access = google;
      // With no saved rows because the Sheet read failed, show that failure rather than "select one".
      const configError = result.errors.config;
      const withToken = <T>(rows: unknown[], read: (token: string) => Promise<T>) => attempt(() => (
        !rows.length && configError ? Promise.reject(new Error(configError))
          : "token" in access ? read(access.token) : Promise.reject(new Error(access.error))));
      // Mail first: it needs two requests and no Sheet rows, so calendar paging can't starve it
      // and a failed Sheet read does not stop it.
      updates.mail = await withToken([null], (token) => googleSource.getMail(ctx, token));
      updates.calendar = await withToken(config.calendars, (token) => googleSource.getCalendar(ctx, token, config));
      updates.documents = await withToken(config.folders, (token) => googleSource.getDocuments(ctx, token, config));
      // Status panels (#300): recent Drive files, sent recaps, and the Time Log Sheet when one is set.
      updates.drive = await withToken(config.folders, (token) => googleSource.getRecentDrive(ctx, token, config.folders));
      updates.recaps = await withToken([null], (token) => googleSource.getRecaps(ctx, token));
      if (config.status.timeLogSheetId) {
        updates.devtime = await withToken([null], (token) => googleSource.getTimeLog(ctx, token, config.status.timeLogSheetId));
        // Time Log behind (#300): newest logged days and the Weekly note, joined with the GitHub tick's newest commit day.
        const log = await withToken([null], (token) => googleSource.getTimeLogStatus(ctx, token, config.status.timeLogSheetId));
        updates.timeLog = "value" in log ? { value: { ...log.value, lastCommitDay: state.lastCommitDay ?? "" } } : log;
      }
    } else if (!googleSource.hasGoogle(ctx)) {
      // Nothing else writes these sections now, so flag them as stale instead of showing old values as fresh.
      // The #509 picks too: the Notion tick only reads them while Google access is set; and the #510
      // Sheet lists, which only a Sheet read writes.
      for (const name of ["calendar", "mail", "documents", "drive", "recaps", "appsScript", "rawSecrets", "driveCleanup", "mailLabels", "inboxThreads", "renewals", "booking", "notebooks", "mailVolume", "scriptProperties"] as const) updates[name] = { error: googleSource.GOOGLE_NOT_SET };
    }
    // Cron usage (#336) goes last so it only spends what the other sections left of the budget.
    if ("value" in updates.cloudflare) {
      const crons = await cloudflareSource.getCronUsage(ctx, cronAccounts(config, env), scripts, state.crons ?? {}, config.status.cronLimit);
      state.crons = crons.cache;
      updates.cloudflare = { value: { ...(updates.cloudflare.value as object), crons: crons.usage } };
    }
  }
  result.requests = budget.used;
  for (const [name, update] of Object.entries(updates)) if (update.error) result.errors[name as SectionName] = update.error;

  await bucket.put(STATE_KEY, JSON.stringify(state), { httpMetadata: { contentType: "application/json" } });

  // Merge into the snapshot with a conditional write; retry if a push landed in between.
  for (let tries = 0; tries < 3; tries += 1) {
    const current = await bucket.get(SNAPSHOT_KEY);
    const stored = current ? validateSnapshot(await current.json<unknown>().catch(() => null)) : null;
    const snapshot: DashboardSnapshot = stored?.ok ? stored.snapshot : { refreshedAt: null, sections: {} };
    const sections = { ...snapshot.sections };
    for (const [name, update] of Object.entries(updates)) sections[name as SectionName] = outcome(sections[name as SectionName], update, at);
    // Services has no Notion source, so its last GemLife copy leaves with the secrets (PORT-337).
    if (!lifeOn) delete sections.services;
    // GitHub progress changes the Projects value but not when Notion last loaded.
    if (group === "github" && sections.projects?.value && projectRows(state).length) {
      sections.projects = { ...sections.projects, value: projectsValue(config, state) };
    }
    sections.activity = { value: composeActivity(config, state, sections, now), updatedAt: at, error: null };
    // Client dates (#361): composed on the workspace tick from the saved calendar and tasks, with no requests.
    if (group === "workspace") sections.clientDates = { value: composeClientDates({ refreshedAt: at, sections }, config.status.clientNames, now), updatedAt: at, error: null };
    if (state.projectDelivery && (group === "progress" || group === "github")) {
      // A capped Overview activity list is not evidence for a project merge count.
      const delivery = state.projectDelivery;
      const github = state.github;
      const partialMerges = Object.keys(delivery.repos).filter((repo) =>
        !github || Boolean(github.error) || github.partialRepos.includes(repo) ||
        !Object.hasOwn(github.open ?? {}, repo));
      sections.projectDelivery = { value: { ...delivery, merges: github?.merges, partialMerges },
        updatedAt: group === "progress" ? at : sections.projectDelivery?.updatedAt ?? null,
        error: Object.keys(delivery.errors).length ? "Some GitHub project details could not refresh." : null };
    }
    const next = { refreshedAt: at, sections: Object.fromEntries(SECTION_NAMES.filter((name) => sections[name]).map((name) => [name, sections[name]])) };
    const written = await bucket.put(SNAPSHOT_KEY, JSON.stringify(next), {
      onlyIf: current ? { etagMatches: current.etag } : new Headers({ "If-None-Match": "*" }),
      httpMetadata: { contentType: "application/json" },
    });
    if (written) return result;
  }
  return { ...result, skipped: "The snapshot kept changing during the refresh; the next run will try again." };
}

/**
 * Puts a goal just saved to GemLife (PORT-337; an edited one keeps its place, PORT-541) in the saved copy and the Goals section, so it
 * shows without waiting for the next tick. The section keeps its date and error: this is not a read.
 * Makes no outside request. Returns false when there is no GemLife copy to add it to, or the
 * saved state or the snapshot kept changing; the goal then appears after the next Notion-slot refresh.
 */
export async function addSavedGoal(bucket: R2Bucket, goal: LifeGoal, now: Date): Promise<boolean> {
  const saved = validateConfig(await readJson<unknown>(bucket, CONFIG_KEY));
  if (!saved.ok) return false;
  // The state is written only if it has not changed since it was read, so a refresh that saved in
  // between is not overwritten with an older copy. (A refresh that read the state before this write
  // and saves after it still drops the goal until the next GemLife read brings it back.)
  let state: WorkerState | null = null;
  for (let tries = 0; tries < 3 && !state; tries += 1) {
    const object = await bucket.get(STATE_KEY);
    const read = object ? await object.json<WorkerState>().catch(() => null) : null;
    if (!object || !read?.gemlife?.goals) return false;
    const rows = read.gemlife.goals, at = goal.gemlifeId ? rows.findIndex((row) => row.gemlifeId === goal.gemlifeId) : -1;
    read.gemlife.goals = at < 0 ? [...rows, goal] : rows.map((row, index) => (index === at ? goal : row));
    if (await bucket.put(STATE_KEY, JSON.stringify(read), { onlyIf: { etagMatches: object.etag }, httpMetadata: { contentType: "application/json" } })) state = read;
  }
  if (!state) return false;
  for (let tries = 0; tries < 3; tries += 1) {
    const current = await bucket.get(SNAPSHOT_KEY);
    const stored = current ? validateSnapshot(await current.json<unknown>().catch(() => null)) : null;
    if (!current || !stored?.ok) return false;
    const prior = stored.snapshot.sections.goals;
    const sections = { ...stored.snapshot.sections, goals: { value: goalsValue(saved.config, state, now), updatedAt: prior?.updatedAt ?? null, error: prior?.error ?? null } };
    const written = await bucket.put(SNAPSHOT_KEY, JSON.stringify({ ...stored.snapshot, sections }), { onlyIf: { etagMatches: current.etag }, httpMetadata: { contentType: "application/json" } });
    if (written) return true;
  }
  return false;
}
