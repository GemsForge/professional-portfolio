/**
 * Typed section getters for the saved dashboard snapshot (#468).
 *
 * The main dashboard and the project pages read the snapshot only through
 * these functions, so each section's shape is written down once. Every reader
 * is defensive in the same way the panels always were: a missing or malformed
 * field becomes `[]`, `""` or `null`, never a crash, and a missing count stays
 * `null` so it never shows as 0.
 *
 * {@link forProject} narrows the same rows to one project, so a project page
 * shows exactly the rows the main dashboard counts for that project.
 */
import { dayKey, field, list, num, section, str, type DashboardSnapshot, type Section } from "../owner-dashboard.ts";

type Snap = DashboardSnapshot | null;
type Row = Record<string, unknown>;

/** Projects in progress (Notion or GemLife joined with GitHub board stages); `source` is "GemLife" once it feeds the panel (PORT-337). */
export function readProjects(snapshot: Snap) {
  const part = section(snapshot, "projects");
  return { part, projects: list(field(part.value, "projects")), source: str(field(part.value, "source")) };
}

/** Tasks due, from the Notion task lists. */
export function readTasks(snapshot: Snap) {
  const part = section(snapshot, "tasks");
  return { part, dueTasks: list(field(part.value, "dueTasks")) };
}

/** Calendar events; `hasWeek` is true when the section carries a week list (even an empty one). */
export function readCalendar(snapshot: Snap) {
  const part = section(snapshot, "calendar");
  return { part, hasWeek: Array.isArray(field(part.value, "week")), sourceUrl: field(part.value, "sourceUrl") };
}

/** Site health from Cloudflare. */
export function readSites(snapshot: Snap) {
  const part = section(snapshot, "cloudflare");
  return {
    part, sites: list(field(part.value, "sites")),
    downCount: num(field(part.value, "downCount")), errorCount: num(field(part.value, "errorCount")),
    sourceUrl: field(part.value, "sourceUrl"),
  };
}

/** Work folders and their files, from Drive. */
export function readDocuments(snapshot: Snap) {
  const part = section(snapshot, "documents");
  return { part, folders: list(field(part.value, "folders")), sourceUrl: field(part.value, "sourceUrl") };
}

/** The activity heat map summary; `partialSources` lists sources the last refresh could not read. */
export function readActivity(snapshot: Snap) {
  const part = section(snapshot, "activity");
  const partial = field(part.value, "partialSources");
  return { part, recentCount: num(field(part.value, "recentCount")), partialSources: Array.isArray(partial) ? partial : [] };
}

/**
 * How GemLife compared with Notion on the last tick that read both (PORT-337):
 * rows that differ per list (null when not compared) and since when both have matched.
 */
export interface NotionMatch { projects: number | null; goals: number | null; checkedAt: string; since: string }

/**
 * Goals in progress with their milestone progress. `source` is "GemLife" once
 * it feeds the panel, and `notionMatch` is then the comparison with Notion
 * (null before the first one).
 */
export function readGoals(snapshot: Snap) {
  const part = section(snapshot, "goals");
  return {
    part, goals: list(field(part.value, "goals")), activeCount: num(field(part.value, "activeCount")),
    stalledCount: num(field(part.value, "stalledCount")), nextCount: num(field(part.value, "nextCount")), blockedCount: num(field(part.value, "blockedCount")),
    writeNote: str(field(part.value, "writeNote")), sourceUrl: field(part.value, "sourceUrl"),
    source: str(field(part.value, "source")), notionMatch: readMatch(field(part.value, "notionMatch")),
  };
}

function readMatch(raw: unknown): NotionMatch | null {
  const checkedAt = str(field(raw, "checkedAt"));
  return checkedAt ? { projects: num(field(raw, "projects")), goals: num(field(raw, "goals")), checkedAt, since: str(field(raw, "since")) } : null;
}

/** Services from GemLife (PORT-337); the section is absent until GemLife is connected. */
export function readServices(snapshot: Snap) {
  const part = section(snapshot, "services");
  return { part, services: list(field(part.value, "services")), count: num(field(part.value, "count")) };
}

/** Hours per project, from the Time Log Sheet or estimated from commits; `weeks` keeps only well-formed Monday keys. */
export function readHours(snapshot: Snap) {
  const part = section(snapshot, "devtime");
  return {
    part, rows: list(field(part.value, "rows")),
    weeks: list(field(part.value, "weeks")).map((row) => ({ week: str(row.week), hours: num(row.hours) ?? 0 })).filter((row) => /^\d{4}-\d{2}-\d{2}$/.test(row.week)),
    source: str(field(part.value, "source")), weekTotal: num(field(part.value, "weekTotal")), monthTotal: num(field(part.value, "monthTotal")), sourceUrl: field(part.value, "sourceUrl"),
  };
}

/** Hosted projects per account, and accounts that could not be read. */
export function readHosted(snapshot: Snap) {
  const part = section(snapshot, "hosted");
  return { part, projects: list(field(part.value, "projects")), accountErrors: list(field(part.value, "accountErrors")), sourceUrl: field(part.value, "sourceUrl") };
}

/** Drive files edited recently. */
export function readRecentDrive(snapshot: Snap) {
  const part = section(snapshot, "drive");
  return { part, files: list(field(part.value, "files")), sourceUrl: field(part.value, "sourceUrl") };
}

/** Notion pages edited recently. */
export function readRecentPages(snapshot: Snap) {
  const part = section(snapshot, "notionPages");
  return { part, pages: list(field(part.value, "pages")), sourceUrl: field(part.value, "sourceUrl") };
}

/** The newest work recap per project. */
export function readRecaps(snapshot: Snap) {
  const part = section(snapshot, "recaps");
  return { part, recaps: list(field(part.value, "recaps")), sourceUrl: field(part.value, "sourceUrl") };
}

/** Gmail follow-ups (#470, Google page tile): threads labelled for follow-up; a missing count stays null. */
export function readMail(snapshot: Snap) {
  const part = section(snapshot, "mail");
  return { part, followUpCount: num(field(part.value, "followUpCount")), sourceUrl: field(part.value, "sourceUrl") };
}

/** Pull requests and issues waiting on the owner. */
export function readOwnerWaits(snapshot: Snap) {
  const part = section(snapshot, "ownerWaits");
  return { part, sourceUrl: field(part.value, "sourceUrl") };
}

/** Per-project delivery saved by the Worker; `value` is null for snapshots written before it existed. */
export function readProjectDelivery<T>(snapshot: Snap) {
  const part = section(snapshot, "projectDelivery");
  return { part, value: field(part.value, "repos") && field(part.value, "errors") ? part.value as T : null };
}

/** Strings in an array field, or []. */
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);
/** `{ name, count }` rows with a finite count, or []. */
const counts = (value: unknown) => list(value).flatMap((row) => { const count = num(row.count); return str(row.name) && count !== null ? [{ name: str(row.name), count }] : []; });

/**
 * PRs opened since `since` in the dashboard repositories (#508). `count` is null until read;
 * `unread` names repositories left out of it, so a partial count is never shown as the whole.
 */
export function readPrsOpened(snapshot: Snap) {
  const part = section(snapshot, "prsOpened");
  return { part, count: num(field(part.value, "count")), since: str(field(part.value, "since")), unread: strings(field(part.value, "unread")) };
}

/**
 * Proof the rules are used (#508): merged story PRs scanned for their Rules used line. Counts are
 * null until read; `missing` lists the newest PRs without the line (title, link, repository).
 */
export function readRulesProof(snapshot: Snap) {
  const part = section(snapshot, "rulesProof");
  const value = part.value;
  return {
    part, since: str(field(value, "since")), total: num(field(value, "total")), scanned: num(field(value, "scanned")), withLine: num(field(value, "withLine")),
    versions: counts(field(value, "versions")), skills: counts(field(value, "skills")),
    missing: list(field(value, "missing")).map((row) => ({ title: str(row.title), url: str(row.url), repo: str(row.repo) })).filter((row) => row.url),
    unread: strings(field(value, "unread")),
  };
}

/** Shared skills in GemsForge/platform (#508); `count` is null until read, never 0 for "not read". */
export function readSharedSkills(snapshot: Snap) {
  const part = section(snapshot, "sharedSkills");
  const skills = field(part.value, "skills");
  return { part, skills: strings(skills), count: Array.isArray(skills) ? strings(skills).length : null, sourceUrl: field(part.value, "sourceUrl") };
}

/**
 * Components built in GemsForge/ui (#508): contracts released on production and those only on
 * staging, and the newest publish tag. `released` is null until read.
 */
export function readUiComponents(snapshot: Snap) {
  const part = section(snapshot, "uiComponents");
  const released = field(part.value, "released");
  return {
    part, released: Array.isArray(released) ? strings(released) : null, stagingOnly: strings(field(part.value, "stagingOnly")),
    version: str(field(part.value, "version")) || null, sourceUrl: field(part.value, "sourceUrl"),
  };
}

/** A Drive row as a card lists it: name, https link (or "") and last change. */
const driveRows = (value: unknown) => list(value).map((row) => ({ name: str(row.name), url: /^https:\/\//.test(str(row.url)) ? str(row.url) : "", modifiedAt: str(row.modifiedAt) })).filter((row) => row.name);
/** A count with whether it is the whole number (`complete`) or a floor; `count` is null until read. */
const driveCount = (value: unknown) => ({ count: num(field(value, "count")), complete: field(value, "complete") !== false });

/** Apps Script projects in Drive (#509): the count (null until read), whether it is exact, and the newest few. */
export function readAppsScript(snapshot: Snap) {
  const part = section(snapshot, "appsScript");
  return { part, ...driveCount(part.value), projects: driveRows(field(part.value, "projects")), sourceUrl: field(part.value, "sourceUrl") };
}

/** Files that look like secrets (#509): names and links only; `patterns` are the words Drive was searched for. */
export function readRawSecrets(snapshot: Snap) {
  const part = section(snapshot, "rawSecrets");
  return { part, ...driveCount(part.value), files: driveRows(field(part.value, "files")), patterns: strings(field(part.value, "patterns")), sourceUrl: field(part.value, "sourceUrl") };
}

/** Files and folders in the My Drive root (#509) and the owner's target; `target` is null when none is set. */
export function readDriveCleanup(snapshot: Snap) {
  const part = section(snapshot, "driveCleanup");
  return { part, ...driveCount(part.value), target: num(field(part.value, "target")), sourceUrl: field(part.value, "sourceUrl") };
}

/**
 * Gmail labels in use (#509): `inUse` and `total` are null until read; `counted` is how many labels'
 * counts were read, so a list cut at Gmail's batch size says so.
 */
export function readMailLabels(snapshot: Snap) {
  const part = section(snapshot, "mailLabels");
  const value = part.value;
  return {
    part, inUse: num(field(value, "inUse")), total: num(field(value, "total")), counted: num(field(value, "counted")), inboxThreads: num(field(value, "inboxThreads")),
    labels: list(field(value, "labels")).flatMap((row) => { const threads = num(row.threads); return str(row.name) && threads !== null ? [{ name: str(row.name), threads, unread: num(row.unread) }] : []; }),
    sourceUrl: field(value, "sourceUrl"),
  };
}

/**
 * The inbox sample (#509): of the newest `sampled` inbox threads, how many look unanswered and how
 * many have no label. Counts are null until read; `exact` is true only when the sample is the whole inbox.
 */
export function readInboxThreads(snapshot: Snap) {
  const part = section(snapshot, "inboxThreads");
  const value = part.value;
  return {
    part, sampled: num(field(value, "sampled")), exact: field(value, "exact") === true, inboxTotal: num(field(value, "inboxTotal")),
    unanswered: num(field(value, "unanswered")), unlabelled: num(field(value, "unlabelled")), sourceUrl: field(value, "sourceUrl"),
  };
}

/** Any section by name, for panels that only need its status (updated, error). */
export const readSection = (snapshot: Snap, name: Parameters<typeof section>[1]): Section => section(snapshot, name);

/** What one project page uses to pick its rows from the shared sections. */
export interface ProjectScope {
  /** Notion goal page id (dashes optional). */
  goalPage?: string;
  /** Project name in the Time Log. */
  timeLogLabel?: string;
  /** Worker names or hostnames. */
  cloudflare?: readonly string[];
  /** Project name in recap subjects. */
  recapLabel?: string;
  /** Notion task data source id. */
  taskDatabase?: string;
}

/* ---------- Lists on the configuration Sheet (#510) ---------- */

/** Renewals within this many days are flagged. */
export const RENEWAL_DAYS = 30;
const https = (value: unknown) => (typeof value === "string" && value.startsWith("https://") ? value : "");
/** What every #510 list section says about its tab: present (true), missing (false), or not read yet (null). */
const tabState = (value: unknown) => ({
  present: field(value, "present") === true ? true : field(value, "present") === false ? false : null,
  tab: str(field(value, "tab")), columns: Array.isArray(field(value, "columns")) ? (field(value, "columns") as unknown[]).filter((item): item is string => typeof item === "string") : [],
  sourceUrl: https(field(value, "sourceUrl")),
});

/**
 * Subscription renewals (#510) from the Sheet's Renewals tab, soonest first. `days` is the days
 * until the renewal in the owner's time zone (negative once it has passed), or null for a row with
 * no readable date ("date unknown"); `soon` flags a renewal within {@link RENEWAL_DAYS}, or past.
 */
export function readRenewals(snapshot: Snap, now: Date) {
  const part = section(snapshot, "renewals");
  const today = Date.parse(dayKey(now));
  const rows = list(field(part.value, "rows")).flatMap((row) => {
    const service = str(row.service);
    if (!service) return [];
    const date = /^\d{4}-\d{2}-\d{2}$/.test(str(row.date)) ? str(row.date) : "";
    const days = date ? Math.round((Date.parse(date) - today) / 86_400_000) : null;
    return [{ service, plan: str(row.plan), date, dateText: str(row.dateText), days, soon: days !== null && days <= RENEWAL_DAYS }];
  }).sort((a, b) => (a.days ?? Infinity) - (b.days ?? Infinity) || a.service.localeCompare(b.service));
  const tab = tabState(part.value);
  // A missing tab has no count at all ("Not set up"), so it can never read as 0.
  return { part, ...tab, rows, soonCount: tab.present ? rows.filter((row) => row.soon).length : null };
}

/**
 * Booking pages (#510) from the Sheet's Booking tab, each with its next bookings: events in the
 * saved calendar week, from now on, whose title starts with the row's EventTitle (case ignored).
 * `next` is null when the calendar week has not been read, so "no bookings" is never a guess.
 */
export function readBooking(snapshot: Snap, now: Date) {
  const part = section(snapshot, "booking");
  const week = field(section(snapshot, "calendar").value, "week");
  const events = Array.isArray(week) ? list(week).filter((event) => Date.parse(str(event.at)) >= now.getTime()) : null;
  const pages = list(field(part.value, "pages")).flatMap((row) => {
    const page = str(row.page);
    if (!page) return [];
    const prefix = str(row.eventTitle).trim().toLowerCase();
    const next = events === null || !prefix ? null
      : events.filter((event) => str(event.title).trim().toLowerCase().startsWith(prefix)).map((event) => ({ title: str(event.title), at: str(event.at), url: https(event.url) }));
    return [{ page, url: https(row.url), eventTitle: str(row.eventTitle), next }];
  });
  // The calendar week is the Cloudflare tick's own read: when it failed, the bookings come from an older week.
  const calendar = section(snapshot, "calendar");
  return { part, ...tabState(part.value), pages, calendarRead: events !== null, calendarStale: events !== null && Boolean(calendar.error), calendarAt: calendar.updatedAt };
}

/** Planned Gemini notebooks (#510) from the Sheet's Notebooks tab; one counts as made when its row has a link. */
export function readNotebooks(snapshot: Snap) {
  const part = section(snapshot, "notebooks");
  const notebooks = list(field(part.value, "notebooks")).flatMap((row) => (str(row.name) ? [{ name: str(row.name), url: https(row.url) }] : []));
  const tab = tabState(part.value);
  return { part, ...tab, notebooks, made: tab.present ? notebooks.filter((row) => row.url).length : null, planned: tab.present ? notebooks.length : null };
}

/**
 * One project's Drive folders (#510): the work folders whose DriveFolders row names this page in
 * its optional `Project` column. `tagged` is false when no folder names any project yet, so the
 * card can say the column is missing rather than "no folders".
 */
export function readProjectFolders(snapshot: Snap, slug: string, aliases: readonly string[] = []) {
  const documents = readDocuments(snapshot);
  const names = [slug, ...aliases].map((name) => name.toLowerCase());
  return {
    part: documents.part, sourceUrl: documents.sourceUrl,
    folders: documents.folders.filter((folder) => names.includes(str(folder.project).trim().toLowerCase())),
    tagged: documents.folders.some((folder) => str(folder.project).trim()),
  };
}

const pageKey = (value: string) => value.replace(/-/g, "").toLowerCase();

/**
 * The rows of each shared section that belong to one project. The filters are
 * the ones the project pages already used, so the numbers match the main
 * dashboard's rows for that project.
 */
export function forProject(snapshot: Snap, scope: ProjectScope) {
  const goals = readGoals(snapshot), hours = readHours(snapshot), sites = readSites(snapshot), recaps = readRecaps(snapshot), tasks = readTasks(snapshot);
  const goal: Row | null = scope.goalPage ? goals.goals.find((row) => pageKey(str(row.id)) === pageKey(scope.goalPage!)) ?? null : null;
  const time: Row | null = scope.timeLogLabel && hours.source.toLowerCase().includes("time log") ? hours.rows.find((row) => str(row.name) === scope.timeLogLabel) ?? null : null;
  return {
    parts: { goals: goals.part, hours: hours.part, sites: sites.part, recaps: recaps.part, tasks: tasks.part },
    goal, time,
    sites: sites.sites.filter((row) => scope.cloudflare?.some((value) => value === row.worker || value === row.hostname) ?? false),
    recap: scope.recapLabel ? recaps.recaps.find((row) => row.project === scope.recapLabel) ?? null : null,
    tasks: tasks.dueTasks.filter((row) => Boolean(scope.taskDatabase) && str(row.source) === scope.taskDatabase),
  };
}

/* ---------- Picks that needed a decision (#511) ---------- */

/**
 * Mail received per day (#511), oldest day first. `received` is null for a day the sample of the
 * newest messages does not cover in full, so a day is never shown as 0 unless it was counted.
 * `days` is empty until the first read.
 */
export function readMailVolume(snapshot: Snap) {
  const part = section(snapshot, "mailVolume");
  const days = list(field(part.value, "days")).flatMap((row) => (/^\d{4}-\d{2}-\d{2}$/.test(str(row.day)) ? [{ day: str(row.day), received: num(row.received) }] : []));
  const known = days.filter((row) => row.received !== null);
  return {
    part, days, sampled: num(field(part.value, "sampled")), complete: field(part.value, "complete") === true,
    /** Received on the days counted, or null when no day was counted. */
    total: known.length ? known.reduce((sum, row) => sum + row.received!, 0) : null, countedDays: known.length,
    sourceUrl: https(field(part.value, "sourceUrl")),
  };
}

/**
 * Script property names (#511) from the Sheet's ScriptProperties tab, grouped by Apps Script
 * project. Names only: the tab never holds values, and cells that don't read like a name were
 * dropped before saving. `count` is null when the tab is missing or not read yet.
 */
export function readScriptProperties(snapshot: Snap) {
  const part = section(snapshot, "scriptProperties");
  const projects = list(field(part.value, "projects")).flatMap((row) => {
    const names = Array.isArray(row.names) ? (row.names as unknown[]).filter((name): name is string => typeof name === "string" && Boolean(name)) : [];
    return str(row.project) ? [{ project: str(row.project), names }] : [];
  });
  const tab = tabState(part.value);
  return { part, ...tab, projects, count: tab.present ? projects.reduce((sum, row) => sum + row.names.length, 0) : null };
}

/**
 * Scheduled agents (#511) from the GemsForge/platform schedule file. `present` is null until read,
 * false when the file isn't there yet. `onNewest` per agent is true, false or null (unknown).
 * `known` counts agents whose state is known; the `onNewest` total is null when none is known, so
 * an unread version never shows as 0 (#532 review).
 */
export function readAgentSchedules(snapshot: Snap) {
  const part = section(snapshot, "agentSchedules");
  const value = part.value;
  const present = field(value, "present") === true ? true : field(value, "present") === false ? false : null;
  const agents = list(field(value, "agents")).flatMap((row) => (str(row.name) ? [{
    name: str(row.name), runsOn: str(row.runsOn), where: str(row.where), timeZone: str(row.timeZone), days: str(row.days),
    times: Array.isArray(row.times) ? (row.times as unknown[]).filter((time): time is string => typeof time === "string" && /^\d{2}:\d{2}$/.test(time)) : [],
    every: str(row.every), between: Array.isArray(row.between) ? (row.between as unknown[]).filter((time): time is string => typeof time === "string") : [],
    promptFile: str(row.promptFile), readsLive: row.readsLive === true, version: str(row.version), versionAt: str(row.versionAt),
    onNewest: row.onNewest === true ? true : row.onNewest === false ? false : null,
  }] : []));
  return {
    part, present, agents, versionsRead: field(value, "versionsRead") === true, file: str(field(value, "file")), sourceUrl: https(field(value, "sourceUrl")),
    onNewest: present && (!agents.length || agents.some((agent) => agent.onNewest !== null)) ? agents.filter((agent) => agent.onNewest === true).length : null,
    known: agents.filter((agent) => agent.onNewest !== null).length,
    unknown: agents.filter((agent) => agent.onNewest === null).length,
  };
}

/**
 * Claude Code and Codex sessions (#511) from the Mac's device report, for the repositories given
 * (all of them when `repos` is omitted). Counts are null when no report carries threads yet, so a
 * missing reporter never reads as "no threads".
 */
export function readThreads(devices: Section | null, repos?: readonly string[]) {
  const threads = field(devices?.value, "threads");
  const rows = list(field(threads, "repos")).map((row) => ({ repo: str(row.repo), claudeCode: num(row.claudeCode) ?? 0, codex: num(row.codex) ?? 0 })).filter((row) => row.repo);
  const wanted = repos ? new Set(repos.map((repo) => repo.toLowerCase())) : null;
  const shown = wanted ? rows.filter((row) => wanted.has(row.repo.toLowerCase())) : rows;
  const read = Boolean(threads) && !devices?.error;
  const other = field(threads, "other");
  return {
    read, days: num(field(threads, "days")) ?? 7, updatedAt: devices?.updatedAt ?? null, rows: shown,
    claudeCode: read ? shown.reduce((sum, row) => sum + row.claudeCode, 0) : null, codex: read ? shown.reduce((sum, row) => sum + row.codex, 0) : null,
    other: read && !wanted ? { claudeCode: num(field(other, "claudeCode")) ?? 0, codex: num(field(other, "codex")) ?? 0 } : null,
  };
}
