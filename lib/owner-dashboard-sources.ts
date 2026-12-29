import { quotaRead } from "./quota-read.ts";
/**
 * Worker-side source readers for the owner dashboard (#211).
 *
 * TypeScript ports of the Apps Script loaders in `Dashboard.gs` for the
 * sections whose tokens now live with the Worker: Notion (projects and My
 * Tasks), GitHub (Project V2 stage counts and merged pull requests), and
 * Cloudflare (deployments, 24-hour Worker analytics across accounts, and an
 * uptime check). Every request is read-only. Google sources (calendar, mail,
 * Drive) are read in `owner-dashboard-google.ts` (#212).
 *
 * The Sheet mappings are read by the Worker itself (#212) and validated by
 * {@link validateConfig}; the Sheet stays the source of truth.
 *
 * Every outbound request goes through a {@link Budget} so one cron run stays
 * under the Workers Free limit of 50 subrequests. Error messages match the
 * Apps Script ones so `friendlyError` reads them the same way.
 */

import { dayKey } from "./owner-dashboard.ts";
import { splitDue } from "./owner-dashboard-status.ts";

/* ---------- Configuration from the Sheet ---------- */

/** One enabled Projects tab row. */
export interface ProjectRow {
  NotionPageId: string; GitHubRepo: string; GitHubProjectId: string;
  ProductionHostname: string; CloudflareWorker: string; CloudflareAccountId: string;
  /** Where a site without a Cloudflare Worker is hosted (#300): a provider name or its CNAME target. */
  HostProvider: string;
}
/** One enabled NotionTasks tab row. */
export interface TaskSourceRow {
  DataSourceId: string; Label: string; AssigneeProperty: string; StatusProperty: string;
  DueProperty: string; TitleProperty: string; DoneStatuses: string;
}
/** One Highlights tab row. */
export interface HighlightRow { Date: string; Title: string; Category: string; URL: string; Pinned: string }
/** One enabled Calendars tab row (read by the Worker from #212). */
export interface CalendarRow { CalendarId: string; Label: string }
/**
 * One enabled DriveFolders tab row (read by the Worker from #212). `Project` (#510, optional column)
 * is the project page slug the folder belongs to, such as `portfolio`; blank shows it on no project page.
 */
export interface FolderRow { FolderId: string; Label: string; Project: string }
/** One optional Renewals tab row (#510): a subscription and when it renews, as the Sheet shows it. */
export interface RenewalRow { Service: string; Plan: string; RenewalDate: string }
/** One optional Booking tab row (#510): a booking page, its link and the start of its events' titles. */
export interface BookingRow { Page: string; Link: string; EventTitle: string }
/** One optional Notebooks tab row (#510): a planned Gemini notebook and, once made, its link. */
export interface NotebookRow { Name: string; Link: string }
/** One optional ScriptProperties tab row (#511): an Apps Script project's name and one of its Script property names, never a value. */
export interface ScriptPropertyRow { Project: string; Property: string }

/**
 * The mappings the Worker needs, read from the configuration Sheet by the
 * Worker itself (#212).
 */
export interface DashboardConfig {
  /** Notion data source of the projects list. */
  notionProjectSource: string;
  /** Links shown on cards ("Open source"). */
  sourceLinks: { projects: string; tasks: string; cloudflare: string };
  projects: ProjectRow[];
  taskSources: TaskSourceRow[];
  highlights: HighlightRow[];
  /** Calendars and Drive folders; empty in mappings saved by the former Apps Script push (#210) until the next Sheet read. */
  calendars: CalendarRow[];
  folders: FolderRow[];
  /**
   * Lists the owner keeps on optional tabs (#510). Null means the tab does not exist (the card
   * says "Not set up" and names it); an empty list means the tab is there with no rows.
   */
  lists: { renewals: RenewalRow[] | null; booking: BookingRow[] | null; notebooks: NotebookRow[] | null; scriptProperties: ScriptPropertyRow[] | null };
  /**
   * Status panels (#300), from the Sheet's Settings tab: the Goals data
   * source and board link (defaulting to "GemsForge Goals"), and the
   * "GemsForge Time Log" Sheet ID (empty: dev time is estimated from commits).
   */
  status: { goalsSource: string; goalsBoard: string; timeLogSheetId: string; cronLimit: number; staleDays: number; clientNames: string[];
    /** Doc health (#362): the Doc Catalog data source, its link, and the next audit day (YYYY-MM-DD, or empty when not scheduled). */
    docCatalogSource: string; docCatalogLink: string; nextDocAudit: string;
    /** Drive cleanup (#509): the most files and folders the owner wants in the My Drive root, or null when not set. */
    driveRootTarget: number | null };
}

const LIMITS = { rows: 200, text: 300 } as const;
/** Cron Triggers allowed per account on Workers Free (#336); the Settings tab's `CronLimit` overrides it. */
export const WORKERS_FREE_CRON_LIMIT = 5;
/** Days after which a source's data counts as stale (#360); the Settings tab's `StaleDays` overrides it (1 to 60). */
export const DEFAULT_STALE_DAYS = 3;
/** The Doc Catalog (Notion edit source, documentation standard approved 12 Dec 2026); `DocCatalogSource` and `DocCatalogLink` override them (#362). */
export const DOC_CATALOG_SOURCE = "434aeada-ba77-81ce-9b93-000bbe0f82ef";
export const DOC_CATALOG_LINK = "https://app.notion.com/p/434aeadaba778116960bf34885eac67b";
/** Reads a nested field from untyped API JSON; a missing step gives undefined. */
export const pick = (value: unknown, ...path: (string | number)[]): unknown =>
  path.reduce<unknown>((node, key) => (node !== null && typeof node === "object" ? (node as Record<string | number, unknown>)[key] : undefined), value);
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Keeps only the named string fields of each row, trimmed and length-limited. */
function rowsOf<T>(raw: unknown, fields: readonly string[], name: string): T[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > LIMITS.rows) throw new Error(`${name} must be a list of at most ${LIMITS.rows} rows.`);
  return raw.map((row) => {
    if (!isRecord(row)) throw new Error(`${name} has a row that is not an object.`);
    return Object.fromEntries(fields.map((field) => [field, typeof row[field] === "string" ? (row[field] as string).trim().slice(0, LIMITS.text) : ""])) as T;
  });
}

/** Rows of an optional tab (#510): null when the tab (or a saved list) is absent, otherwise as {@link rowsOf}. */
const optionalRows = <T>(raw: unknown, fields: readonly string[], name: string): T[] | null => (raw === undefined || raw === null ? null : rowsOf<T>(raw, fields, name));

const safeLink = (value: unknown) => (typeof value === "string" && /^https:\/\//.test(value) ? value.slice(0, LIMITS.text) : "");

/** `ClientNames` from the Settings tab (#361): comma or semicolon separated, trimmed, at most 20 names of 60 characters. */
export function clientNames(raw: unknown): string[] {
  const text = Array.isArray(raw) ? raw.join(",") : typeof raw === "string" ? raw : "";
  return [...new Set(text.split(/[,;]/).map((name) => name.trim().slice(0, 60)).filter((name) => name.length >= 2))].slice(0, 20);
}

/**
 * A Settings-tab date as YYYY-MM-DD (#362): ISO as typed, or a Sheet's formatted
 * date such as "12/22/2026" or "Dec 22, 2026". Anything else is "" (not scheduled).
 */
export function auditDay(raw: string): string {
  const text = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return Number.isNaN(Date.parse(text.slice(0, 10))) ? "" : text.slice(0, 10);
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  const parsed = us ? new Date(Number(us[3]), Number(us[1]) - 1, Number(us[2])) : /[a-z]/i.test(text) ? new Date(text) : null;
  if (!parsed || Number.isNaN(parsed.getTime())) return "";
  return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, "0")}-${String(parsed.getDate()).padStart(2, "0")}`;
}

/** Status panel settings (#300); a malformed ID is dropped so the default or the commit fallback applies. */
function statusSettings(raw: unknown): DashboardConfig["status"] {
  const value = isRecord(raw) ? raw : {};
  const text = (key: string) => (typeof value[key] === "string" ? (value[key] as string).trim() : "");
  const goals = text("goalsSource");
  const sheet = text("timeLogSheetId");
  // Cron limit per Cloudflare account (#336): Workers Free allows 5; a paid account can raise it from the Settings tab.
  const limit = Number(typeof value.cronLimit === "number" ? value.cronLimit : text("cronLimit"));
  // Stale threshold (#360): 3 days unless the Settings tab says otherwise.
  const stale = Number(typeof value.staleDays === "number" ? value.staleDays : text("staleDays"));
  // Doc health (#362): catalog source, link and next audit day; a malformed value falls back.
  const catalog = text("docCatalogSource");
  const audit = auditDay(text("nextDocAudit"));
  // Drive cleanup target (#509): a whole number from 0 to 100,000; anything else means no target.
  const rootTarget = typeof value.driveRootTarget === "number" ? value.driveRootTarget : text("driveRootTarget") === "" ? NaN : Number(text("driveRootTarget"));
  return {
    goalsSource: /^[0-9a-f-]{32,36}$/i.test(goals) ? goals : "44e4b010-fc9d-4cd0-870f-469f0b92afde",
    goalsBoard: safeLink(value.goalsBoard) || "https://www.notion.so/11aaeadaba7780629e36f04e9043352c",
    timeLogSheetId: /^[\w-]{20,100}$/.test(sheet) ? sheet : "",
    cronLimit: Number.isInteger(limit) && limit >= 1 && limit <= 1000 ? limit : WORKERS_FREE_CRON_LIMIT,
    staleDays: Number.isInteger(stale) && stale >= 1 && stale <= 60 ? stale : DEFAULT_STALE_DAYS,
    // Client dates (#361): the client names a calendar event or task title must mention.
    clientNames: clientNames(value.clientNames),
    docCatalogSource: /^[0-9a-f-]{32,36}$/i.test(catalog) ? catalog : DOC_CATALOG_SOURCE,
    docCatalogLink: safeLink(value.docCatalogLink) || DOC_CATALOG_LINK,
    nextDocAudit: audit,
    driveRootTarget: Number.isInteger(rootTarget) && rootTarget >= 0 && rootTarget <= 100_000 ? rootTarget : null,
  };
}

/** Validates saved or freshly read mappings; unknown fields are dropped and links must be https. */
export function validateConfig(raw: unknown): { ok: true; config: DashboardConfig } | { ok: false; error: string } {
  try {
    if (!isRecord(raw)) throw new Error("the configuration must be an object.");
    const source = typeof raw.notionProjectSource === "string" ? raw.notionProjectSource.trim() : "";
    if (source && !/^[0-9a-f-]{32,36}$/i.test(source)) throw new Error("notionProjectSource is not a Notion ID.");
    const links = isRecord(raw.sourceLinks) ? raw.sourceLinks : {};
    return {
      ok: true,
      config: {
        notionProjectSource: source,
        sourceLinks: { projects: safeLink(links.projects), tasks: safeLink(links.tasks), cloudflare: safeLink(links.cloudflare) || "https://dash.cloudflare.com/" },
        projects: rowsOf<ProjectRow>(raw.projects, ["NotionPageId", "GitHubRepo", "GitHubProjectId", "ProductionHostname", "CloudflareWorker", "CloudflareAccountId", "HostProvider"], "projects"),
        taskSources: rowsOf<TaskSourceRow>(raw.taskSources, ["DataSourceId", "Label", "AssigneeProperty", "StatusProperty", "DueProperty", "TitleProperty", "DoneStatuses"], "taskSources"),
        highlights: rowsOf<HighlightRow>(raw.highlights, ["Date", "Title", "Category", "URL", "Pinned"], "highlights"),
        calendars: rowsOf<CalendarRow>(raw.calendars, ["CalendarId", "Label"], "calendars"),
        folders: rowsOf<FolderRow>(raw.folders, ["FolderId", "Label", "Project"], "folders"),
        lists: {
          renewals: optionalRows<RenewalRow>(isRecord(raw.lists) ? raw.lists.renewals : undefined, ["Service", "Plan", "RenewalDate"], "renewals"),
          booking: optionalRows<BookingRow>(isRecord(raw.lists) ? raw.lists.booking : undefined, ["Page", "Link", "EventTitle"], "booking"),
          notebooks: optionalRows<NotebookRow>(isRecord(raw.lists) ? raw.lists.notebooks : undefined, ["Name", "Link"], "notebooks"),
          scriptProperties: optionalRows<ScriptPropertyRow>(isRecord(raw.lists) ? raw.lists.scriptProperties : undefined, ["Project", "Property"], "scriptProperties"),
        },
        status: statusSettings(raw.status),
      },
    };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/* ---------- Tokens and requests ---------- */

/** Worker secrets the readers use. `GITHUB_TOKEN_<OWNER>` overrides `GITHUB_TOKEN` per owner. */
export interface SourceEnv {
  NOTION_TOKEN?: string; NOTION_USER_ID?: string; GITHUB_TOKEN?: string;
  CLOUDFLARE_TOKEN?: string; CLOUDFLARE_ACCOUNT_ID?: string;
}

/** Thrown when a run would exceed its subrequest allowance. */
export class BudgetExceeded extends Error {
  constructor() { super("Refresh stopped at the Workers subrequest limit."); }
}

/** Counts outbound requests for one cron run (Workers Free allows 50; 45 leaves headroom). */
export class Budget {
  used = 0;
  /** API scopes exhausted during this run must not be queried again. */
  readonly exhausted = new Set<string>();
  readonly max: number;
  constructor(max = 45) { this.max = max; }
  /** Reserves one request, or throws {@link BudgetExceeded}. */
  take() { if (this.used >= this.max) throw new BudgetExceeded(); this.used += 1; }
}

export type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

/** Authenticated JSON request with the Apps Script error wording. */
export async function jsonRequest(fetcher: Fetcher, budget: Budget, url: string, token: string | undefined, init: { method?: string; body?: unknown; headers?: Record<string, string>; readOnly?: boolean } = {}) {
  if (!token) throw new Error("Read-only API token is not configured.");
  const request = {
    method: init.method ?? "GET",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "User-Agent": "GemsForge-Owner-Dashboard", ...init.headers },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  };
  // POST queries opt in only when the operation is explicitly read-only.
  let response: Response;
  if (request.method.toUpperCase() === "GET" || init.readOnly) response = await quotaRead(fetcher, budget, url, request, undefined, init.readOnly);
  else { budget.take(); response = await fetcher(url, request); }
  if (response.status < 200 || response.status >= 300) throw new Error(`Source API returned HTTP ${response.status}`);
  const result = await response.json() as Record<string, unknown>;
  if (Array.isArray(result.errors) && result.errors.length) throw new Error("Source API query failed.");
  if (result.success === false) throw new Error("Source API request failed.");
  return result;
}

/** GitHub token for a repository owner: `GITHUB_TOKEN_<OWNER>` when set, else `GITHUB_TOKEN`. */
export function githubToken(env: SourceEnv, owner: string): string | undefined {
  const key = `GITHUB_TOKEN_${owner.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
  const specific = (env as unknown as Record<string, unknown>)[key];
  return typeof specific === "string" && specific ? specific : env.GITHUB_TOKEN;
}

/* ---------- Notion ---------- */

const NOTION_VERSION = "2025-09-03";
export type NotionRow = { id: string; url: string; last_edited_time: string; properties: Record<string, Record<string, unknown>> };

/** Queries a Notion data source, following cursors up to `limit` rows. */
export async function notionRows(fetcher: Fetcher, budget: Budget, env: SourceEnv, dataSourceId: string, limit: number): Promise<NotionRow[]> {
  const rows: NotionRow[] = [];
  let cursor: string | null = null;
  do {
    const body: Record<string, unknown> = { page_size: Math.min(100, limit - rows.length) };
    if (cursor) body.start_cursor = cursor;
    const result = await jsonRequest(fetcher, budget, `https://api.notion.com/v1/data_sources/${encodeURIComponent(dataSourceId)}/query`, env.NOTION_TOKEN,
      { method: "POST", readOnly: true, body, headers: { "Notion-Version": NOTION_VERSION } });
    rows.push(...((result.results as NotionRow[]) ?? []));
    cursor = result.has_more ? (result.next_cursor as string) : null;
  } while (cursor && rows.length < limit);
  return rows;
}

/** Short label from a title, rich text, status, or select property. */
export function notionText(property: Record<string, unknown> | undefined): string {
  if (!property) return "";
  const type = property.type as string;
  if (type === "title" || type === "rich_text") return ((property[type] as { plain_text?: string }[]) ?? []).map((part) => part.plain_text ?? "").join("");
  if (type === "status" || type === "select") return (property[type] as { name?: string } | null)?.name ?? "";
  return "";
}

/** A Notion project as the Projects panel needs it, before GitHub progress is joined. */
export interface NotionProject { id: string; name: string; status: string; url: string; editedAt?: string }

/** The newest of some ISO times, or null (#360: a source's newest data, for Stale data). */
export const newest = (times: string[]) => times.filter((time) => !Number.isNaN(Date.parse(time))).sort().at(-1) ?? null;


/** Reads the Notion projects list (named rows only). */
export async function loadNotionProjects(fetcher: Fetcher, budget: Budget, env: SourceEnv, config: DashboardConfig): Promise<NotionProject[]> {
  if (!config.notionProjectSource) throw new Error("Not configured");
  const rows = await notionRows(fetcher, budget, env, config.notionProjectSource, 500);
  return rows.map((row) => ({ id: row.id, name: notionText(row.properties?.Name), status: notionText(row.properties?.Status), url: row.url, editedAt: row.last_edited_time })).filter((row) => row.name);
}

/** Completed task, kept for the activity feed. */
export interface CompletedTask { id: string; title: string; at: string; url: string }

/** Notion IDs compared without dashes or case. */
const sameNotionId = (a: string, b: string) => a.replace(/-/g, "").toLowerCase() === b.replace(/-/g, "").toLowerCase();

/**
 * Reproduces the My Tasks set for the owner: open tasks due within 7 days (overdue included) and completed ones.
 * The Goals board is never read as a task list (#300), even if a NotionTasks row still names it.
 */
export async function loadTasks(fetcher: Fetcher, budget: Budget, env: SourceEnv, config: DashboardConfig, now: Date) {
  const taskSources = config.taskSources.filter((source) => !sameNotionId(source.DataSourceId, config.status.goalsSource));
  // #482: with every Notion task source turned off, Tasks due comes from GitHub goal stories only, so an empty list is valid, not an error.
  if (!taskSources.length) {
    return { value: { dueCount: 0, overdueCount: 0, weekCount: 0, sources: [] as string[], tasks: [], dueTasks: [], completed: [] as CompletedTask[], sourceUrl: config.sourceLinks.tasks }, completed: [] as CompletedTask[] };
  }
  const userId = env.NOTION_USER_ID;
  if (!userId) throw new Error("Set NOTION_USER_ID for the My Tasks assignee.");
  const found: { id: string; title: string; status: string; due: string; url: string; source: string }[] = [];
  const completed: CompletedTask[] = [];
  // Stale data (#360, QA): the newest edit in any task source, so a fresh read of old tasks still reads as old.
  const edited: string[] = [];
  for (const source of taskSources) {
    const done = (source.DoneStatuses ? source.DoneStatuses.split(",") : ["done", "complete", "completed"]).map((value) => value.trim().toLowerCase()).filter(Boolean);
    for (const row of await notionRows(fetcher, budget, env, source.DataSourceId, 500)) {
      edited.push(row.last_edited_time);
      const props = row.properties ?? {};
      const people = (props[source.AssigneeProperty]?.people as { id: string }[] | undefined) ?? [];
      if (!people.some((person) => person.id === userId)) continue;
      const status = notionText(props[source.StatusProperty]);
      const due = (props[source.DueProperty]?.date as { start?: string } | null)?.start ?? "";
      const title = notionText(props[source.TitleProperty]);
      if (done.includes(status.trim().toLowerCase())) { completed.push({ id: row.id, title, at: row.last_edited_time, url: row.url }); continue; }
      if (/^(cancelled|canceled)$/i.test(status)) continue;
      found.push({ id: row.id, title, status, due, url: row.url, source: source.Label || "Notion" });
    }
  }
  // #300: overdue and this week are counted apart, every counted task is kept for the card's list, and the sources are named.
  const { overdue, week } = splitDue(found, now);
  const counted = [...overdue, ...week];
  return {
    value: {
      dueCount: counted.length, overdueCount: overdue.length, weekCount: week.length,
      sources: taskSources.map((source) => source.Label || "Notion"),
      tasks: counted.slice(0, 8), dueTasks: counted.slice(0, 50),
      completed: completed.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 10), sourceUrl: config.sourceLinks.tasks,
      newestAt: newest(edited),
    },
    completed: completed.slice(0, 100),
  };
}

/* ---------- GitHub ---------- */

/**
 * Stage counts per repository, unreadable repositories, and merged PRs for the
 * activity feed. `open` (#269) is the number of open pull requests per
 * repository, capped at 100 (one page); a repository whose read failed has no
 * entry, so the page shows no count rather than 0. Absent in state saved
 * before #269.
 */
export interface GitHubProgress {
  open?: Record<string, number>;
  /**
   * Budget-aware runs (#343). `projectIds`: each repository's GitHub Project id as resolved
   * (`""` when it has none), with when it was resolved, saved so later runs skip the lookup.
   * `countedRepos`: repositories whose Project was read in full this run, so their `counts` replace the saved ones.
   * `readRepos`: repositories whose merged and open pull requests were read in full this run.
   * `cursor`: where the next run starts reading pull requests. `stopped`: the run reached its request budget.
   */
  projectIds?: Record<string, { id: string; at: string }>;
  countedRepos?: string[];
  readRepos?: string[];
  cursor?: number;
  stopped?: boolean;
  counts: Record<string, Record<string, number>>;
  unreadable: Record<string, string>;
  merges: { at: string; title: string; url: string; repo: string }[];
  partialRepos: string[];
}

const ITEMS_QUERY = "query($id:ID!,$after:String){node(id:$id){... on ProjectV2{items(first:100,after:$after){pageInfo{hasNextPage endCursor}nodes{fieldValues(first:20){nodes{... on ProjectV2ItemFieldSingleSelectValue{name field{... on ProjectV2FieldCommon{name}}}}}content{... on Issue{repository{nameWithOwner}} ... on PullRequest{repository{nameWithOwner}}}}}}}}";

/** How long a looked-up Project id (or "no Project") is reused before it is looked up again (#343). */
export const PROJECT_ID_MAX_AGE_MS = 86_400_000;

/**
 * Reads GitHub Project V2 Status counts for each mapped repository, merged
 * pull requests since `sinceDay` (YYYY-MM-DD), and the open pull request count. One unreadable repository is
 * recorded and skipped; it never hides the others.
 *
 * Budget-aware (#343): with nine or more repositories one run cannot read everything inside the
 * Workers Free limit, so it no longer throws at the limit. It reuses `saved.projectIds` (looked up
 * again after a day), reads whole Projects, then pull requests repository by repository from
 * `saved.cursor`, and stops cleanly when the budget runs out. A Project or repository cut off
 * part-way is left out of `countedRepos` / `readRepos`, so the caller keeps its last good values.
 */
export async function loadGitHub(fetcher: Fetcher, budget: Budget, env: SourceEnv, config: DashboardConfig, sinceDay: string,
  saved: { projectIds?: Record<string, { id: string; at: string }>; cursor?: number; now?: Date } = {}): Promise<GitHubProgress> {
  const now = saved.now ?? new Date();
  const projectIds: Record<string, { id: string; at: string }> = { ...(saved.projectIds ?? {}) };
  // A run that stops before its pull request reads keeps the saved cursor, so the same repositories are not read first again.
  const progress: GitHubProgress = { counts: {}, unreadable: {}, merges: [], partialRepos: [], open: {}, projectIds, countedRepos: [], readRepos: [], cursor: saved.cursor ?? 0, stopped: false };
  try {
    await readGitHub(fetcher, budget, env, config, sinceDay, saved.cursor ?? 0, now, progress);
  } catch (error) {
    if (!(error instanceof BudgetExceeded)) throw error;
    progress.stopped = true;
  }
  return progress;
}

/** The body of {@link loadGitHub}; throws {@link BudgetExceeded} at the limit, which the caller turns into `stopped`. */
async function readGitHub(fetcher: Fetcher, budget: Budget, env: SourceEnv, config: DashboardConfig, sinceDay: string, cursor: number, now: Date, progress: GitHubProgress) {
  const projectIds = progress.projectIds!;
  const repos = config.projects.filter((row) => row.GitHubRepo);
  const graphql = async (token: string | undefined, query: string, variables: Record<string, unknown>) =>
    (await jsonRequest(fetcher, budget, "https://api.github.com/graphql", token, { method: "POST", readOnly: true, body: { query, variables }, headers: { Accept: "application/vnd.github+json" } })).data as unknown;

  const projectFor: Record<string, string> = {};
  for (const row of repos) {
    const repo = row.GitHubRepo;
    if (projectFor[repo] || progress.unreadable[repo]) continue;
    const [owner, name] = repo.split("/");
    const token = githubToken(env, owner);
    const ref = row.GitHubProjectId.trim();
    // A saved lookup (#343) stands for a day; "" means the repository had no Project.
    const known = projectIds[repo];
    if (!/^PVT_/.test(ref) && known && now.getTime() - Date.parse(known.at) < PROJECT_ID_MAX_AGE_MS) {
      if (known.id) projectFor[repo] = known.id;
      continue;
    }
    try {
      if (/^PVT_/.test(ref)) { projectFor[repo] = ref; continue; }
      if (/^\d+$/.test(ref)) {
        const data = await graphql(token, "query($login:String!,$number:Int!){repositoryOwner(login:$login){... on User{projectV2(number:$number){id}} ... on Organization{projectV2(number:$number){id}}}}", { login: owner, number: Number(ref) });
        const id = pick(data, "repositoryOwner", "projectV2", "id");
        if (typeof id !== "string") throw new Error(`GitHub Project ${ref} is inaccessible for ${repo}.`);
        projectFor[repo] = id;
        projectIds[repo] = { id, at: now.toISOString() };
        continue;
      }
      const data = await graphql(token, "query($owner:String!,$name:String!){repository(owner:$owner,name:$name){projectsV2(first:1,orderBy:{field:UPDATED_AT,direction:DESC}){nodes{id}}}}", { owner, name });
      if (!pick(data, "repository")) throw new Error(`Repository ${repo} is not readable.`);
      const id = pick(data, "repository", "projectsV2", "nodes", 0, "id");
      if (typeof id === "string") projectFor[repo] = id;
      projectIds[repo] = { id: typeof id === "string" ? id : "", at: now.toISOString() };
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
      progress.unreadable[repo] = error instanceof Error ? error.message : String(error);
    }
  }

  const tokenFor: Record<string, string | undefined> = {};
  for (const [repo, id] of Object.entries(projectFor)) tokenFor[id] ??= githubToken(env, repo.split("/")[0]);
  // Each Project is read on its own: one inaccessible Project marks only its
  // repositories unreadable (with no partial counts) and the rest still refresh.
  for (const id of new Set(Object.values(projectFor))) {
    const counts: Record<string, Record<string, number>> = {};
    try {
      let after: string | null = null;
      do {
        const data = await graphql(tokenFor[id], ITEMS_QUERY, { id, after });
        const items = pick(data, "node", "items");
        if (!items) throw new Error("GitHub Project is inaccessible.");
        for (const item of (pick(items, "nodes") as unknown[] | undefined) ?? []) {
          const repo = pick(item, "content", "repository", "nameWithOwner");
          const values = (pick(item, "fieldValues", "nodes") as unknown[] | undefined) ?? [];
          const status = pick(values.find((value) => pick(value, "field", "name") === "Status"), "name");
          if (typeof repo === "string" && typeof status === "string") { counts[repo] ??= {}; counts[repo][status] = (counts[repo][status] ?? 0) + 1; }
        }
        after = pick(items, "pageInfo", "hasNextPage") ? (pick(items, "pageInfo", "endCursor") as string) : null;
      } while (after);
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
      for (const [repo, project] of Object.entries(projectFor)) if (project === id) {
        progress.unreadable[repo] = error instanceof Error ? error.message : String(error);
        // A saved id may be out of date; look it up again next run (#343).
        delete projectIds[repo];
      }
      continue;
    }
    for (const [repo, project] of Object.entries(projectFor)) if (project === id) progress.countedRepos!.push(repo);
    for (const [repo, stages] of Object.entries(counts)) {
      progress.counts[repo] ??= {};
      for (const [stage, count] of Object.entries(stages)) progress.counts[repo][stage] = (progress.counts[repo][stage] ?? 0) + count;
    }
  }

  const since = Date.parse(`${sinceDay}T00:00:00Z`) - 86_400_000;
  // Pull requests round-robin from the saved cursor (#343), so every repository gets its turn.
  const unique = [...new Set(repos.map((row) => row.GitHubRepo))];
  const start = unique.length ? cursor % unique.length : 0;
  const order = [...unique.slice(start), ...unique.slice(0, start)];
  for (const [step, repo] of order.entries()) {
    progress.cursor = (start + step) % unique.length;
    let complete = false;
    const mergesBefore = progress.merges.length;
    try {
      for (let page = 1; page <= 3; page += 1) {
        const pulls = await jsonRequest(fetcher, budget, `https://api.github.com/repos/${repo}/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=${page}`, githubToken(env, repo.split("/")[0]), { headers: { Accept: "application/vnd.github+json" } }) as unknown as { merged_at: string | null; title: string; html_url: string; updated_at: string }[];
        for (const pr of pulls) if (pr.merged_at && dayKey(new Date(pr.merged_at)) >= sinceDay) progress.merges.push({ at: pr.merged_at, title: pr.title, url: pr.html_url, repo });
        if (pulls.length < 100 || Date.parse(pulls[pulls.length - 1].updated_at) < since) { complete = true; break; }
      }
    } catch (error) {
      // A repository cut off at the limit keeps its saved pull requests: drop this run's part.
      if (error instanceof BudgetExceeded) { progress.merges.length = mergesBefore; throw error; }
    }
    if (!complete) progress.partialRepos.push(repo);
    // Open pull requests (#269): one request per repository. A failed read leaves no count.
    try {
      const open = await jsonRequest(fetcher, budget, `https://api.github.com/repos/${repo}/pulls?state=open&per_page=100`, githubToken(env, repo.split("/")[0]), { headers: { Accept: "application/vnd.github+json" } }) as unknown;
      if (Array.isArray(open)) progress.open![repo] = open.length;
    } catch (error) {
      if (error instanceof BudgetExceeded) {
        progress.merges.length = mergesBefore;
        if (!complete) progress.partialRepos.pop();
        throw error;
      }
    }
    progress.readRepos!.push(repo);
  }
  progress.cursor = 0;
}

/* ---------- Cloudflare and uptime ---------- */

/** One production site, as the Site health panel shows it. */
export interface SiteHealth {
  hostname: string; worker: string; url: string; httpStatus: number | null; up: boolean; checkedAt: string;
  errors: number | null; monitoring: string; deployedAt?: string | null; requests?: number;
}

const ANALYTICS_QUERY = "query($accountTag:string,$datetimeStart:string,$datetimeEnd:string,$scriptName:string){viewer{accounts(filter:{accountTag:$accountTag}){workersInvocationsAdaptive(limit:1,filter:{scriptName:$scriptName,datetime_geq:$datetimeStart,datetime_leq:$datetimeEnd}){sum{errors requests}}}}}";

/**
 * Checks each mapped production hostname (status below 400 is up; a network
 * failure is down, never thrown), then reads the latest deployment and the
 * 24-hour Worker errors for Worker-backed sites. A failed account read is
 * recorded on that site only; when every Worker site fails, the section fails.
 */
export async function loadCloudflare(fetcher: Fetcher, budget: Budget, env: SourceEnv, config: DashboardConfig, now: Date) {
  const sites = [...new Map(config.projects.filter((row) => row.ProductionHostname).map((row) => [row.ProductionHostname, {
    hostname: row.ProductionHostname, worker: row.CloudflareWorker, accountId: row.CloudflareAccountId || env.CLOUDFLARE_ACCOUNT_ID || "",
  }])).values()];
  if (!sites.length) throw new Error("Map at least one production hostname.");
  if (sites.some((site) => site.worker) && !env.CLOUDFLARE_TOKEN) throw new Error("Cloudflare read-only token is required.");

  const checkedAt = now.toISOString();
  const results: SiteHealth[] = await Promise.all(sites.map(async (site) => {
    budget.take();
    const status = await fetcher(`https://${site.hostname}`, { headers: { "User-Agent": "GemsForge-Owner-Dashboard-Uptime" }, redirect: "follow" })
      .then((response) => response.status).catch(() => null);
    return { hostname: site.hostname, worker: site.worker, url: `https://${site.hostname}`, httpStatus: status, up: status !== null && status < 400, checkedAt, errors: null, monitoring: "Uptime check only" };
  }));

  const start = new Date(now.getTime() - 86_400_000).toISOString();
  for (const [index, site] of sites.entries()) {
    const health = results[index];
    if (!site.worker) continue;
    if (!site.accountId) { health.monitoring = "Cloudflare account mapping needed"; continue; }
    try {
      const deployments = await jsonRequest(fetcher, budget, `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(site.accountId)}/workers/scripts/${encodeURIComponent(site.worker)}/deployments`, env.CLOUDFLARE_TOKEN);
      health.deployedAt = ((deployments.result as { deployments?: { created_on?: string }[] } | undefined)?.deployments?.[0]?.created_on) ?? null;
      const metrics = await jsonRequest(fetcher, budget, "https://api.cloudflare.com/client/v4/graphql", env.CLOUDFLARE_TOKEN, {
        method: "POST", readOnly: true, body: { query: ANALYTICS_QUERY, variables: { accountTag: site.accountId, datetimeStart: start, datetimeEnd: checkedAt, scriptName: site.worker } },
      });
      const rows = pick(metrics, "data", "viewer", "accounts", 0, "workersInvocationsAdaptive") as { sum?: { errors?: number; requests?: number } }[] | undefined;
      // An empty or malformed analytics response cannot establish a measured zero.
      if (!Array.isArray(rows) || !rows.length || rows.some(row =>
        typeof row?.sum?.errors !== "number" || !Number.isFinite(row.sum.errors) || row.sum.errors < 0 ||
        typeof row.sum.requests !== "number" || !Number.isFinite(row.sum.requests) || row.sum.requests < 0)) {
        throw new Error("Worker analytics returned no usable measurements.");
      }
      health.errors = rows.reduce((total, row) => total + row.sum!.errors!, 0);
      health.requests = rows.reduce((total, row) => total + row.sum!.requests!, 0);
      health.monitoring = "Worker analytics";
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
      health.monitoring = `Cloudflare read failed: ${(error instanceof Error ? error.message : String(error)).slice(0, 80)}`;
    }
  }
  const workerSites = results.filter((site) => site.worker);
  const failed = workerSites.filter((site) => site.errors === null);
  if (workerSites.length && failed.length === workerSites.length) throw new Error(`No Cloudflare account could be read: ${failed[0].monitoring}`);
  return {
    hostedCount: results.length,
    // #213: the measured Workers' errors, so the KPI agrees with Next up; unread Workers are counted apart, not as zero.
    errorCount: workerSites.length && failed.length === workerSites.length ? null : workerSites.reduce((total, site) => total + (site.errors ?? 0), 0),
    errorSitesUnread: failed.length,
    downCount: results.filter((site) => !site.up).length,
    sites: results,
    sourceUrl: config.sourceLinks.cloudflare,
  };
}

/* ---------- Cron usage (#336) ---------- */

/** One Worker script on an account, as the account's script list returns it. */
export interface WorkerScriptRef { name: string; modifiedOn: string }

/** The last schedules read of one Worker, kept in the Worker state between ticks. */
export interface CronCacheEntry { crons: string[]; modifiedOn: string; readAt: string }
/** Saved schedules, keyed by account then Worker name. Lives in the Worker state, never in the snapshot. */
export type CronCache = Record<string, Record<string, CronCacheEntry>>;

/**
 * Cron usage of one Cloudflare account, as the Site health panel shows it.
 * `used` is null when the count is unknown (a failed read with nothing saved);
 * `pending` counts Workers not read yet, so `used` is then a lower bound.
 * The account is named by `label`, never by its ID.
 */
export interface CronUsage {
  label: string; used: number | null; limit: number; pending: number;
  workers: { name: string; crons: string[] }[]; note: string | null;
}

/** A saved schedules read older than this is read again, so a cron changed in the dashboard shows within the hour. */
export const CRON_MAX_AGE_MS = 3_600_000;
/** Shown when cron usage can't be counted; the rest of Site health still shows. */
export const CRON_UNAVAILABLE = "Cron usage unavailable";

/**
 * Counts Cron Triggers per Cloudflare account against `limit` (#336).
 *
 * `scripts` holds each account's script list, already read this tick by
 * `loadHosted` (an account missing from it could not be listed). Reading
 * schedules costs one request per Worker, so only Workers that are new,
 * redeployed (`modified_on` changed) or read more than {@link CRON_MAX_AGE_MS}
 * ago are read, oldest first, and only while the run's {@link Budget} has room.
 * The rest use `cache`. A failed read keeps the saved value; with none saved,
 * that account shows {@link CRON_UNAVAILABLE}. Never throws.
 *
 * Returns the usage per account and the cache to save for the next tick.
 */
export async function loadCronUsage(fetcher: Fetcher, budget: Budget, env: SourceEnv, accounts: { id: string; label: string }[], scripts: Map<string, WorkerScriptRef[]>, cache: CronCache, options: { now: Date; limit: number }): Promise<{ usage: CronUsage[]; cache: CronCache }> {
  const now = options.now.getTime();
  const next: CronCache = {};
  const failed = new Set<string>();
  // Workers to read this tick: unread first, then redeployed, then the oldest reads.
  const due = [...scripts.entries()].flatMap(([account, list]) => list.map((script) => ({ account, script, saved: cache[account]?.[script.name] })))
    .filter(({ script, saved }) => !saved || saved.modifiedOn !== script.modifiedOn || now - Date.parse(saved.readAt) > CRON_MAX_AGE_MS)
    .sort((a, b) => Number(Boolean(a.saved)) - Number(Boolean(b.saved)) || (a.saved?.readAt ?? "").localeCompare(b.saved?.readAt ?? ""));
  const fresh = new Map<string, string[]>();
  for (const { account, script } of due) {
    if (budget.used >= budget.max) break;
    try {
      const result = await jsonRequest(fetcher, budget, `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/workers/scripts/${encodeURIComponent(script.name)}/schedules`, env.CLOUDFLARE_TOKEN);
      const schedules = (pick(result, "result", "schedules") as { cron?: unknown }[] | undefined) ?? [];
      fresh.set(`${account}\n${script.name}`, schedules.map((item) => (typeof item.cron === "string" ? item.cron.slice(0, 60) : "")).filter(Boolean));
    } catch (error) {
      if (error instanceof BudgetExceeded) break;
      failed.add(`${account}\n${script.name}`);
    }
  }
  const usage = accounts.map(({ id, label }): CronUsage => {
    const list = scripts.get(id);
    if (!list) {
      // The account could not be listed this tick: keep its saved reads for the next one.
      if (cache[id]) next[id] = cache[id];
      return { label, used: null, limit: options.limit, pending: 0, workers: [], note: CRON_UNAVAILABLE };
    }
    next[id] = {};
    const workers: CronUsage["workers"] = [];
    let pending = 0;
    let unknown = false;
    for (const script of list) {
      const key = `${id}\n${script.name}`;
      const read = fresh.get(key);
      const saved = cache[id]?.[script.name];
      const entry = read ? { crons: read, modifiedOn: script.modifiedOn, readAt: options.now.toISOString() } : saved;
      if (entry) next[id][script.name] = entry;
      if (!entry) { if (failed.has(key)) unknown = true; else pending += 1; continue; }
      if (entry.crons.length) workers.push({ name: script.name, crons: entry.crons });
    }
    workers.sort((a, b) => b.crons.length - a.crons.length || a.name.localeCompare(b.name));
    const used = workers.reduce((total, worker) => total + worker.crons.length, 0);
    return unknown ? { label, used: null, limit: options.limit, pending: 0, workers, note: CRON_UNAVAILABLE } : { label, used, limit: options.limit, pending, workers, note: null };
  });
  return { usage, cache: next };
}
