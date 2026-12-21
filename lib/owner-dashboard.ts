/**
 * Owner dashboard rules (#209), shared by the Worker read API
 * (`lib/owner-dashboard-server.ts`) and the `/admin/dashboard` page. Pure and
 * isomorphic, so every rule is unit tested with `node --test`.
 *
 * The snapshot keeps the shape the Apps Script dashboard writes today
 * (Owner Dashboard Architecture, D2 and D4): `{ refreshedAt, sections }`, where
 * each section is `{ value, updatedAt, error }`. A section that failed keeps
 * its last good `value` and `updatedAt` and carries an `error`; the page then
 * shows that value with a stale note, never a zero. A missing section reads as
 * "Not configured".
 *
 * Section values come from an outside writer, so the page reads them through
 * the defensive accessors below instead of trusting their types.
 */

/** Owner-only read API. */
export const OWNER_DASHBOARD_API = "/api/owner-dashboard";

/** Dates and "today" use the owner's time zone, as the Apps Script page did. */
export const DASHBOARD_TIME_ZONE = "America/New_York";

/**
 * `goals`, `devtime`, `hosted`, `drive`, `notionPages` `recaps` and `timeLog` (Time Log behind) are the status panels (#300).
 * `limits` and the other Workspace health sections (#357 to #362) are read on the `workspace` refresh tick.
 * `services` (PORT-337) is written only once GemLife is connected.
 */
export const SECTION_NAMES = ["projects", "tasks", "calendar", "mail", "cloudflare", "documents", "activity", "goals", "devtime", "hosted", "drive", "notionPages", "recaps", "timeLog", "projectDelivery", "limits", "ownerWaits", "releaseGap", "freshness", "clientDates", "docHealth", "sharedRules", "prsOpened", "rulesProof", "sharedSkills", "uiComponents", "appsScript", "rawSecrets", "driveCleanup", "mailLabels", "inboxThreads", "renewals", "booking", "notebooks", "services", "mailVolume", "scriptProperties", "agentSchedules"] as const;
export type SectionName = (typeof SECTION_NAMES)[number];
/**
 * Status panels (#300). Until their first refresh they are absent from older
 * snapshots; the header counts them only once they have failed, so adding
 * them does not report six "sources need attention" on every existing snapshot.
 * Their panels still show "not set up" while absent.
 */
export const STATUS_SECTIONS: readonly SectionName[] = ["goals", "devtime", "hosted", "drive", "notionPages", "recaps", "timeLog", "projectDelivery", "limits", "ownerWaits", "releaseGap", "freshness", "clientDates", "docHealth", "sharedRules", "prsOpened", "rulesProof", "sharedSkills", "uiComponents", "appsScript", "rawSecrets", "driveCleanup", "mailLabels", "inboxThreads", "renewals", "booking", "notebooks", "services", "mailVolume", "scriptProperties", "agentSchedules"];

export interface Section {
  value: unknown;
  /** Time of the last successful load (kept when a later load fails). */
  updatedAt: string | null;
  /** Null on success; otherwise why the last load failed. */
  error: string | null;
}

export interface DashboardSnapshot {
  refreshedAt: string | null;
  sections: Partial<Record<SectionName, Section>>;
}

/** Limits from the Apps Script page; see the Owner Dashboard Architecture. */
export const DASHBOARD_LIMITS = { today: 5, nextUp: 6, recentDays: 14, recentPage: 10, errorLength: 300 } as const;

const DAY_MS = 86_400_000;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isIsoOrNull = (value: unknown) => value === null || (typeof value === "string" && !Number.isNaN(Date.parse(value)));

/**
 * Checks the stored snapshot's outer shape: `refreshedAt`, and for each known
 * section a `{ value, updatedAt, error }` wrapper. Unknown section names are
 * dropped. Values are not checked here; the accessors read them safely.
 */
export function validateSnapshot(input: unknown): { ok: true; snapshot: DashboardSnapshot } | { ok: false; error: string } {
  if (!isRecord(input)) return { ok: false, error: "it is not a JSON object." };
  if (!isIsoOrNull(input.refreshedAt ?? null)) return { ok: false, error: "refreshedAt is not a date." };
  if (!isRecord(input.sections)) return { ok: false, error: "sections is missing." };
  const sections: DashboardSnapshot["sections"] = {};
  for (const name of SECTION_NAMES) {
    const raw = input.sections[name];
    if (raw === undefined) continue;
    if (!isRecord(raw) || !("value" in raw)) return { ok: false, error: `the ${name} section has no value.` };
    if (!isIsoOrNull(raw.updatedAt ?? null)) return { ok: false, error: `the ${name} section has an invalid update time.` };
    const error = raw.error ?? null;
    if (error !== null && typeof error !== "string") return { ok: false, error: `the ${name} section has an invalid error.` };
    sections[name] = { value: raw.value ?? null, updatedAt: (raw.updatedAt as string | null) ?? null, error: error === null ? null : error.slice(0, DASHBOARD_LIMITS.errorLength) };
  }
  return { ok: true, snapshot: { refreshedAt: (input.refreshedAt as string | null) ?? null, sections } };
}

/** A section, or the "Not configured" stand-in when the snapshot lacks it. */
export function section(snapshot: DashboardSnapshot | null, name: SectionName): Section {
  return snapshot?.sections[name] ?? { value: null, updatedAt: null, error: "Not configured" };
}

/* ---------- Defensive accessors for values written outside this repo ---------- */

/** Field of an object value, or undefined. */
export const field = (value: unknown, key: string): unknown => (isRecord(value) ? value[key] : undefined);
/** A finite number, or null (so a missing count never renders as 0). */
export const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
/** A string, or "". */
export const str = (value: unknown): string => (typeof value === "string" ? value : "");
/** An array of objects, or []. */
export const list = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter(isRecord) : []);
/** Only https links are rendered; anything else becomes null (no link). */
export function safeUrl(value: unknown): string | null {
  const text = str(value);
  try {
    return new URL(text).protocol === "https:" ? text : null;
  } catch {
    return null;
  }
}

/* ---------- Dates ---------- */

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** Parses an ISO time or a `YYYY-MM-DD` date (read as noon in the owner's zone). */
export function toDate(value: unknown): { date: Date; dateOnly: boolean } | null {
  const text = str(value);
  if (!text) return null;
  const dateOnly = DATE_ONLY.test(text);
  const date = new Date(dateOnly ? `${text}T12:00:00-05:00` : text);
  return Number.isNaN(date.getTime()) ? null : { date, dateOnly };
}

const format = (date: Date, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: DASHBOARD_TIME_ZONE, ...options }).format(date);

/** "Mar 9" for dates, "Mar 11, 2:30 PM" for times, in the owner's time zone. */
export function dateText(value: unknown): string {
  if (!value) return "Time unknown";
  const parsed = toDate(value);
  if (!parsed) return "Date unavailable";
  return format(parsed.date, parsed.dateOnly ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** `YYYY-MM-DD` of an instant in the owner's time zone, for "today" comparisons. */
export function dayKey(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: DASHBOARD_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

/** Clock time in the owner's time zone ("2:30 PM"). */
export const timeText = (date: Date) => format(date, { hour: "numeric", minute: "2-digit" });

/* ---------- Freshness and errors ---------- */

/** Plain-language reason a source failed; the raw error stays available as a tooltip. */
export function friendlyError(error: string, name: string): string {
  // Match HTTP status codes only ("HTTP 404", "status 403", "returned code 401",
  // "404 Not Found"), not the same digits inside a date, id, or count.
  if (/\b(?:HTTP|status|code)\s*:?\s*404\b|\b404 Not Found\b/i.test(error)) return `${name} isn’t shared with the dashboard yet.`;
  if (/\b(?:HTTP|status|code)\s*:?\s*40[13]\b|\b40[13] (?:Unauthorized|Forbidden)\b/i.test(error)) return `${name} refused access. Check its token.`;
  if (/Not configured/i.test(error)) return `${name} is not set up yet.`;
  // Setup messages already say what to do (#269): "Google access is not set up." reads better than "Couldn’t refresh Gmail".
  if (/label|is not set up/i.test(error)) return error;
  return `Couldn’t refresh ${name}. Showing the last saved data.`;
}

/**
 * Note for one Cloudflare account Hosted projects could not read (#343). The account is named by
 * its label: a mapped hostname ("the account behind www.example.test") or "Default account" /
 * "Account 2", never its id. It says what happened, that its projects are missing, and the fix.
 */
export function hostedAccountNote(label: string, error: string): string {
  const account = label.includes(".") ? `The Cloudflare account behind ${label}` : `The Cloudflare account “${label}”`;
  const what = /\b(?:HTTP|status|code)\s*:?\s*40[134]\b/i.test(error) ? "refused access" : "couldn’t be read";
  return `${account} ${what}, so its projects are missing below. To fix it, give the dashboard’s Cloudflare token Workers Scripts Read and Pages Read on that account.`;
}

/** Freshness line for a card: when the data was loaded, and whether it is stale. */
export function freshness(part: Section): string {
  if (part.error) return part.updatedAt ? `Last good ${dateText(part.updatedAt)}` : "No saved data";
  return part.updatedAt ? `Updated ${dateText(part.updatedAt)}` : "No saved data";
}

/** Note under a panel: the stale note with its last good time, or when it was updated. */
export function sectionNote(part: Section, name: string): { text: string; stale: boolean; title?: string } {
  if (part.error) {
    return { text: friendlyError(part.error, name) + (part.updatedAt ? ` Last good data: ${dateText(part.updatedAt)}.` : ""), stale: true, title: `Needs refresh: ${part.error}` };
  }
  return { text: part.updatedAt ? `Updated ${dateText(part.updatedAt)}` : "Not set up yet", stale: false };
}

/**
 * One line on how GemLife compares with Notion (PORT-337), for the Goals panel: the evidence the
 * owner needs before the Notion reads are removed. `match` is the `notionMatch` the snapshot carries.
 */
export function notionMatchText(match: { projects: number | null; goals: number | null; checkedAt: string; since: string } | null): string {
  if (!match) return "GemLife has not been compared with Notion yet.";
  if (match.since) return `GemLife has matched Notion since ${dateText(match.since)}.`;
  const part = (count: number | null, one: string, many: string) => (count ? `${count} ${count === 1 ? one : many}` : "");
  const differs = [part(match.projects, "project", "projects"), part(match.goals, "goal", "goals")].filter(Boolean).join(" and ");
  return differs ? `GemLife differs from Notion: ${differs} (checked ${dateText(match.checkedAt)}).` : `GemLife is still being compared with Notion (checked ${dateText(match.checkedAt)}).`;
}

/** True when a section has never been written (missing from the snapshot, or saved with no value and no date). */
export const notSetUp = (part: Section) => part.value === null && !part.updatedAt && (!part.error || /Not configured/i.test(part.error));

/**
 * A panel's summary chip (#300): "Not set up" for a section never written,
 * "Last good data" or "Unavailable" for a failed one, and `healthy` (a count)
 * only when there is a value, so a missing source never reads as "0 hosted".
 */
export function panelSummary(part: Section, healthy: string): string {
  if (notSetUp(part)) return "Not set up";
  if (part.error) return part.updatedAt ? "Last good data" : "Unavailable";
  return part.value === null ? "Not set up" : healthy;
}

/** A refresh older than this is overdue: the cron ticks every 5 minutes, so 20 allows three missed ticks. */
export const REFRESH_OVERDUE_MS = 20 * 60_000;

/**
 * Header status: when the snapshot refreshed, how many sources need
 * attention, and (#269) how old the oldest source is, so a recent cron tick
 * never reads as "everything is current" while one source is a day old. A
 * section the snapshot omits counts as needing attention (it reads as "Not
 * configured"), so "all sources current" is only claimed when every expected
 * section is present and error-free.
 *
 * With `now`, a snapshot nobody has refreshed for {@link REFRESH_OVERDUE_MS}
 * is `overdue` and the text says so. `activity` is rebuilt from the other
 * sections on every run, so it is left out of the oldest-source check.
 */
export function refreshStatus(snapshot: DashboardSnapshot | null, now?: Date): { text: string; failures: number; overdue: boolean } {
  const failures = snapshot ? SECTION_NAMES.filter((name) => (STATUS_SECTIONS.includes(name) ? snapshot.sections[name]?.error : section(snapshot, name).error)).length : 0;
  const refreshed = snapshot?.refreshedAt ? Date.parse(snapshot.refreshedAt) : NaN;
  const overdue = Boolean(now) && !Number.isNaN(refreshed) && now!.getTime() - refreshed > REFRESH_OVERDUE_MS;
  const label = snapshot?.refreshedAt ? `Refreshed ${dateText(snapshot.refreshedAt)}` : "No snapshot saved yet";
  const times = snapshot ? SECTION_NAMES.filter((name) => name !== "activity").map((name) => snapshot.sections[name]?.updatedAt).filter((at): at is string => Boolean(at)).sort() : [];
  const oldest = failures && times.length ? ` · oldest data ${dateText(times[0])}` : "";
  const suffix = failures ? ` · ${failures} ${failures === 1 ? "source needs" : "sources need"} attention${oldest}` : snapshot?.refreshedAt && !overdue ? " · all sources current" : "";
  return { text: label + (overdue ? ` · no refresh since (${ageText(snapshot!.refreshedAt, now!)})` : "") + suffix, failures, overdue };
}

/* ---------- Leads (#269) ---------- */

/** One Messenger conversation that is new or waiting for a reply. */
export interface LeadRow { name: string; topic: string; at: string; status: string }

/**
 * Open Messenger conversations as the dashboard API returns them, read live
 * from the inquiries database on every load (never from the snapshot).
 * `newCount` is conversations with an unread message, `waitingCount` those
 * marked "Needs reply", and `waitingSince` the oldest unanswered message.
 */
export interface LeadsValue { newCount: number; waitingCount: number; waitingSince: string | null; conversations: LeadRow[]; sourceUrl: string }

/** Studio page the Leads panel links to. */
export const MESSENGER_URL = "/admin/inbox";

/** The leads section, or the "Not configured" stand-in when the API sent none. */
export const leadsSection = (leads: Section | null | undefined): Section => leads ?? { value: null, updatedAt: null, error: "Not configured" };

/** Chip text for the Leads panel: "2 new · 1 waiting", or "None open" when both are a confirmed zero. */
export function leadsSummary(leads: Section): string {
  const fresh = num(field(leads.value, "newCount"));
  const waiting = num(field(leads.value, "waitingCount"));
  if (fresh === null || waiting === null) return "Count unavailable";
  return fresh + waiting === 0 ? "None open" : [fresh ? `${fresh} new` : "", waiting ? `${waiting} waiting` : ""].filter(Boolean).join(" · ");
}

/* ---------- Today line ---------- */

export type Tone = "ok" | "warn" | "bad" | "quiet";
/** One Today item. `time` (#370) is the start time when the item is an event, so the page can show it as a time badge; `text` stays the full sentence. */
export interface TodayItem { text: string; tone: Tone; url: string | null; time?: string }

/**
 * Today item for a failed mail refresh that names the real cause, so a
 * missing label or an expired grant is not reported as "Gmail not connected"
 * while Google access works (#212). Exported for tests.
 */
export function mailProblem(error: string): TodayItem {
  if (/label/i.test(error)) return { text: "Gmail follow-up label not found", tone: "quiet", url: "https://mail.google.com/mail/u/0/#settings/labels" };
  if (/expired or was revoked/i.test(error)) return { text: "Google access expired", tone: "quiet", url: "https://mail.google.com/" };
  return { text: "Gmail not connected", tone: "quiet", url: "https://mail.google.com/" };
}

/**
 * Up to five things that need the owner today, most urgent first: sites down,
 * overdue tasks, tasks due today, the next timed event today or tomorrow,
 * new leads, emails to answer, then Worker errors. A failed source shows a
 * grey "not connected" item rather than disappearing. `leads` (#269) is the
 * live Messenger read; when it is absent or failed, no lead item is shown
 * (the Leads panel carries the note), so it never takes a slot from a known item.
 * `workspace` (#357 to #362) holds the Workspace health items (refused access,
 * approvals waiting, stale sources…); they come last, after mail and Worker
 * errors, so they never push an existing item past the five-item limit (#362).
 */
export function todayItems(snapshot: DashboardSnapshot | null, now: Date, leads?: Section | null, workspace: TodayItem[] = []): TodayItem[] {
  const items: TodayItem[] = [];
  const tasks = section(snapshot, "tasks");
  const calendar = section(snapshot, "calendar");
  const mail = section(snapshot, "mail");
  const cloud = section(snapshot, "cloudflare");
  const cloudUrl = safeUrl(field(cloud.value, "sourceUrl"));
  const sites = list(field(cloud.value, "sites"));

  const down = sites.filter((site) => site.up === false);
  if (down.length === 1) items.push({ text: `${str(down[0].hostname)} is down`, tone: "bad", url: cloudUrl });
  else if (down.length > 1) items.push({ text: `${down.length} sites are down`, tone: "bad", url: cloudUrl });
  // A failed Cloudflare refresh means site health is unknown, so it never reads as "nothing needs you".
  if (cloud.error && !down.length) items.push({ text: "Cloudflare not connected", tone: "quiet", url: cloudUrl ?? "https://dash.cloudflare.com/" });

  if (tasks.error) {
    items.push({ text: "Notion tasks not connected", tone: "quiet", url: safeUrl(field(tasks.value, "sourceUrl")) });
  } else {
    const today = dayKey(now);
    const tasksUrl = safeUrl(field(tasks.value, "sourceUrl"));
    const dated = list(field(tasks.value, "tasks")).map((task) => ({ task, at: toDate(task.due) })).filter((row) => row.at);
    const overdue = dated.filter((row) => dayKey(row.at!.date) < today);
    const dueToday = dated.filter((row) => dayKey(row.at!.date) === today);
    if (overdue.length === 1) items.push({ text: `Overdue: ${str(overdue[0].task.title)}`, tone: "bad", url: safeUrl(overdue[0].task.url) });
    else if (overdue.length > 1) items.push({ text: `${overdue.length} overdue tasks`, tone: "bad", url: tasksUrl });
    if (dueToday.length === 1) items.push({ text: `Due today: ${str(dueToday[0].task.title)}`, tone: "warn", url: safeUrl(dueToday[0].task.url) });
    else if (dueToday.length > 1) items.push({ text: `${dueToday.length} tasks due today`, tone: "warn", url: tasksUrl });
  }

  const next = list(field(calendar.value, "events"))
    .map((event) => ({ event, at: toDate(event.at) }))
    .filter((row) => row.at && !row.at.dateOnly && row.at.date > now)
    .sort((a, b) => a.at!.date.getTime() - b.at!.date.getTime())[0];
  if (next) {
    const key = dayKey(next.at!.date);
    const isToday = key === dayKey(now);
    if (isToday || key === dayKey(new Date(now.getTime() + DAY_MS))) {
      const time = `${isToday ? "" : "Tomorrow "}${timeText(next.at!.date)}`;
      items.push({ text: `${time} · ${str(next.event.title)}`, tone: "ok", url: safeUrl(next.event.url), time });
    }
  }

  const newLeads = leads && !leads.error ? num(field(leads.value, "newCount")) ?? 0 : 0;
  if (newLeads > 0) items.push({ text: newLeads === 1 ? "1 new lead" : `${newLeads} new leads`, tone: "warn", url: MESSENGER_URL });
  if (mail.error) items.push(mailProblem(mail.error));
  else {
    const count = num(field(mail.value, "followUpCount")) ?? 0;
    if (count > 0) items.push({ text: count === 1 ? "1 email to answer" : `${count} emails to answer`, tone: "warn", url: safeUrl(field(mail.value, "sourceUrl")) });
  }

  const erroring = sites.filter((site) => site.up !== false && (num(site.errors) ?? 0) > 0);
  if (erroring.length === 1) {
    const count = num(erroring[0].errors)!;
    items.push({ text: `${str(erroring[0].worker) || str(erroring[0].hostname)} has ${count} Worker error${count === 1 ? "" : "s"}`, tone: "warn", url: cloudUrl });
  } else if (erroring.length > 1) items.push({ text: `${erroring.length} sites logged Worker errors`, tone: "warn", url: cloudUrl });

  // Workspace health items (#359-#362) come last, so they never push mail or Worker errors past the five-item limit (#362).
  items.push(...workspace);
  return items.slice(0, DASHBOARD_LIMITS.today);
}

/* ---------- KPI cards ---------- */

export interface KpiCard {
  id: string;
  label: string;
  /** Null when the source never produced a value; shown as "—", never 0. */
  value: number | null;
  detail: string;
  /** healthy, attention (needs the owner), or stale (last load failed). */
  /** Card status (#370 kit trio): `broken` for overdue work, `attention` when it needs the owner. */
  tone: "healthy" | "attention" | "broken" | "stale";
  chip: { text: string; tone: Tone };
  freshness: string;
  /**
   * Short line shown on a stale card, such as "Gmail refused access · 2 days
   * old", so the reason and age are visible without opening the panel. Null
   * when the card is current.
   */
  staleNote: string | null;
  sourceUrl: string | null;
  /** Where the source link goes, such as "Notion" (#339): read to screen readers, since the whole card is the link. */
  sourceName: string;
  /** Tasks the card counted (#300), so it can open them: title, database, status, due and link. */
  items?: DueItem[];
  /** How the value is worked out (#300), shown as a tooltip and read by screen readers. */
  hint?: string;
}

/** One counted task on the Tasks due card (#300). */
export interface DueItem { title: string; source: string; status: string; due: string; url: string | null; overdue: boolean; group: string }

/**
 * Tasks due card detail and list (#300): "2 overdue · 3 this week · from My
 * Tasks, Client work". Snapshots saved before #300 have no split, so the
 * detail falls back to the old wording and the list is built from `tasks`.
 */
export function tasksDue(tasks: Section, now: Date, goals: Section = { value: null, updatedAt: null, error: null }): { detail: string; items: DueItem[]; count: number | null; storyOverdue: number } {
  const overdue = num(field(tasks.value, "overdueCount"));
  const week = num(field(tasks.value, "weekCount"));
  const sources = (Array.isArray(field(tasks.value, "sources")) ? field(tasks.value, "sources") as unknown[] : []).map(str).filter(Boolean);
  const today = dayKey(now);
  const rows = list(field(tasks.value, "dueTasks"));
  const items = (rows.length ? rows : list(field(tasks.value, "tasks"))).map((task) => {
    const at = toDate(task.due);
    const source = str(task.source) || "Notion";
    return { title: str(task.title) || "Untitled", source, status: str(task.status), due: str(task.due), url: safeUrl(task.url), overdue: Boolean(at) && dayKey(at!.date) < today, group: source };
  });
  // GitHub stories (#300): open issues in each goal's milestone, grouped under the goal and named by repo#n.
  // Each takes its milestone's due date, so it splits into overdue or this week like a Notion task.
  // Stories due after this week are left out, so the count always equals overdue + this week + no due date,
  // and a story is counted once even when two goals share its milestone (the first goal keeps it).
  const weekEnd = dayKey(new Date(now.getTime() + 7 * DAY_MS));
  const seen = new Set<string>();
  const stories: DueItem[] = list(field(goals.value, "goals")).flatMap((goal) => list(goal.stories).map((story) => {
    const due = /^\d{4}-\d{2}-\d{2}$/.test(str(story.due)) ? str(story.due) : "";
    return { title: str(story.title) || "Untitled", source: str(story.ref) || "GitHub", status: "Open", due, url: safeUrl(story.url), overdue: Boolean(due) && due < today, group: str(goal.name) || "Goal" };
  })).filter((story) => {
    const key = story.source === "GitHub" ? `${story.url ?? ""}|${story.title}` : story.source;
    if (seen.has(key) || (story.due && story.due > weekEnd)) return false;
    seen.add(key);
    return true;
  });
  const storyOverdue = stories.filter((story) => story.overdue).length;
  const storyWeek = stories.filter((story) => story.due && story.due >= today).length;
  const undated = stories.filter((story) => !story.due).length;
  const notionCount = num(field(tasks.value, "dueCount"));
  const count = notionCount === null && !stories.length ? null : (notionCount ?? 0) + stories.length;
  const split = (overdue === null || week === null ? "Assigned to me" : `${overdue + storyOverdue} overdue · ${week + storyWeek} this week`) + (undated ? ` · ${undated} no due date` : "");
  const from = [...(stories.length ? [`${stories.length} GitHub stor${stories.length === 1 ? "y" : "ies"}`] : []), ...sources];
  return { detail: from.length ? `${split} · from ${from.join(", ")}` : split, items: [...stories, ...items], count, storyOverdue };
}

/** How old saved data is, in plain words ("2 days old"), or "no saved data". */
export function ageText(updatedAt: string | null, now: Date): string {
  const at = updatedAt ? Date.parse(updatedAt) : NaN;
  if (Number.isNaN(at)) return "no saved data";
  const hours = Math.max(0, Math.floor((now.getTime() - at) / 3_600_000));
  if (hours < 1) return "under an hour old";
  if (hours < 24) return `${hours} h old`;
  const days = Math.floor(hours / 24);
  return `${days} ${days === 1 ? "day" : "days"} old`;
}

/**
 * Builds one KPI card. A failed source is stale and its chip says "Needs you",
 * the same word as its source card (#375), or "Unavailable" with no saved data; the note gives the last good data's
 * age. A source that loaded but has no readable count is also
 * shown as unavailable, never as a confirmed zero ("Clear").
 */
function card(id: string, label: string, part: Section, value: number | null, detail: string, clear: string, need: string | null, sourceUrl: string | null, name: string, now: Date): KpiCard {
  const base = { id, label, value, detail, freshness: freshness(part), staleNote: null, sourceUrl, sourceName: name };
  if (part.error) {
    // First sentence of the plain-language reason, then the data's age.
    const reason = friendlyError(part.error, name).split(/\.\s/)[0].replace(/\.$/, "");
    return { ...base, tone: "stale", chip: part.updatedAt ? { text: "Needs you", tone: "warn" } : { text: "Unavailable", tone: "quiet" }, staleNote: `${reason} · ${ageText(part.updatedAt, now)}` };
  }
  if (value === null) return { ...base, tone: "stale", chip: { text: "Unavailable", tone: "quiet" }, staleNote: `${name} sent no count` };
  // Overdue is Broken in the status key and the Today line, so the card matches (#370).
  if (need && value > 0) return need === "Overdue" ? { ...base, tone: "broken", chip: { text: need, tone: "bad" } } : { ...base, tone: "attention", chip: { text: need, tone: "warn" } };
  return { ...base, tone: "healthy", chip: { text: clear, tone: "ok" } };
}

/**
 * The five KPI cards in review order: active projects, tasks due, Gmail
 * follow-ups, hosted sites, and site errors (Worker errors in 24 hours plus
 * sites down, the fifth card of the Owner Dashboard Architecture review order).
 */
export function kpiCards(snapshot: DashboardSnapshot | null, now: Date = new Date()): KpiCard[] {
  const projects = section(snapshot, "projects");
  const tasks = section(snapshot, "tasks");
  const mail = section(snapshot, "mail");
  const cloud = section(snapshot, "cloudflare");
  const cloudUrl = safeUrl(field(cloud.value, "sourceUrl"));
  const errors = num(field(cloud.value, "errorCount"));
  const down = num(field(cloud.value, "downCount"));
  // A missing part is unknown, not zero: a partial total that adds up to 0 is
  // shown as unavailable rather than "Healthy", and the detail names what is missing.
  const known = (errors ?? 0) + (down ?? 0);
  const partial = errors === null || down === null;
  const siteProblems = errors === null && down === null ? null : partial && known === 0 ? null : known;
  const unread = num(field(cloud.value, "errorSitesUnread")) ?? 0;
  const siteDetail = !partial ? `Worker errors in 24 h plus sites down${unread ? ` · ${unread} ${unread === 1 ? "Worker" : "Workers"} not read` : ""}` : errors === null ? "Sites down · Worker errors unavailable" : "Worker errors in 24 h · sites down unavailable";
  const due = tasksDue(tasks, now, section(snapshot, "goals"));
  const stories = due.items.filter((item) => item.status === "Open" && /#\d+$/.test(item.source)).length;
  const notionDue = num(field(tasks.value, "dueCount"));
  return [
    { ...card("projects", "Active projects", projects, num(field(projects.value, "activeCount")), "In progress", "Current", null, safeUrl(field(projects.value, "sourceUrl")), "Notion", now),
      hint: "Projects in the Notion project list whose Status is In progress." },
    { ...card("tasks", "Tasks due", tasks, due.count, due.detail, "Clear", (num(field(tasks.value, "overdueCount")) ?? 0) > 0 || due.storyOverdue > 0 ? "Overdue" : "Needs attention", safeUrl(field(tasks.value, "sourceUrl")), "Notion", now), items: due.items,
      hint: `${stories} open GitHub ${stories === 1 ? "story" : "stories"} in goal milestones (overdue, due within 7 days or with no due date) + ${notionDue ?? "unknown"} Notion ${notionDue === 1 ? "task" : "tasks"} assigned to you and due within 7 days (overdue included).` },
    { ...card("mail", "Mail follow-ups", mail, num(field(mail.value, "followUpCount")), "Labeled for action", "Clear", "Needs reply", safeUrl(field(mail.value, "sourceUrl")), "Gmail", now),
      hint: "Gmail threads carrying the follow-up label." },
    { ...card("sites", "Hosted sites", cloud, num(field(cloud.value, "hostedCount")), "Production hostnames", "Tracked", null, cloudUrl, "Cloudflare", now),
      hint: "Production hostnames mapped on the Projects tab of the configuration Sheet." },
    { ...card("site-errors", "Site errors", cloud, siteProblems, siteDetail, "Healthy", "Needs a look", cloudUrl, "Cloudflare", now),
      hint: `${errors ?? "Unknown"} Worker errors in the last 24 hours + ${down ?? "unknown"} ${down === 1 ? "site" : "sites"} failing the uptime check.` },
  ];
}

/* ---------- Panels ---------- */

/**
 * Healthy-state summary for the Site health panel. Counts only sites a check
 * confirmed up, and names unchecked ones, so "3 up" is never claimed for
 * sites nobody checked. Without a site list it reports the hosted count as
 * "hosted", not "up".
 */
export function siteHealthSummary(cloud: Section): string {
  const sites = list(field(cloud.value, "sites"));
  if (!sites.length) {
    const hosted = num(field(cloud.value, "hostedCount"));
    return hosted === null ? "Count unavailable" : `${hosted} hosted`;
  }
  const up = sites.filter((site) => site.up === true).length;
  const unchecked = sites.filter((site) => site.up !== true && site.up !== false).length;
  return unchecked ? `${up} up · ${unchecked} not checked` : `${up} up`;
}

/** One account's line in the Site health cron status (#336). */
export interface CronLine { label: string; text: string; tone: "" | "bad" | "quiet"; detail: string }

/**
 * Cron status lines for the Site health panel (#336), one per Cloudflare
 * account: "Crons 3 of 5", red at or over the limit, "3+ of 5" while some
 * Workers are still unread, and "Cron usage unavailable" when the count is
 * unknown. `detail` names the Workers holding the crons. Snapshots saved
 * before #336 have no cron data and give no lines.
 */
export function cronLines(cloud: Section): CronLine[] {
  return list(field(cloud.value, "crons")).map((row) => {
    const used = num(row.used);
    const limit = num(row.limit) ?? 5;
    const pending = num(row.pending) ?? 0;
    const workers = list(row.workers).map((worker) => `${str(worker.name)}: ${Array.isArray(worker.crons) ? worker.crons.length : 0}`);
    const detail = [workers.join(" · "), pending ? `${pending} Worker${pending === 1 ? "" : "s"} not read yet` : ""].filter(Boolean).join(" · ");
    if (used === null) return { label: str(row.label), text: str(row.note) || "Cron usage unavailable", tone: "quiet", detail };
    return { label: str(row.label), text: `Crons ${used}${pending ? "+" : ""} of ${limit}`, tone: used >= limit ? "bad" : "", detail: detail || "No Cron Triggers" };
  });
}

/** `status` is the Notion status of a task (#269); empty for calendar events. */
export interface NextUpRow { title: string; url: string | null; at: string; category: string; status: string }

/**
 * Tasks due and upcoming events together, soonest first (overdue tasks lead),
 * at most six. Events that already started (timed) or fell on an earlier day
 * (all-day) are dropped so they never take a slot; overdue tasks stay.
 */
export function nextUpRows(snapshot: DashboardSnapshot | null, now: Date): NextUpRow[] {
  const today = dayKey(now);
  const upcoming = (at: string) => {
    const date = toDate(at);
    return Boolean(date) && (date!.dateOnly ? dayKey(date!.date) >= today : date!.date > now);
  };
  const tasks = list(field(section(snapshot, "tasks").value, "tasks")).map((task) => ({ title: str(task.title), url: safeUrl(task.url), at: str(task.due), category: str(task.source) || "Task", status: str(task.status) }));
  const events = list(field(section(snapshot, "calendar").value, "events")).map((event) => ({ title: str(event.title), url: safeUrl(event.url), at: str(event.at), category: str(event.category) || "Event", status: "" })).filter((event) => upcoming(event.at));
  return [...tasks, ...events]
    .filter((row) => toDate(row.at))
    .sort((a, b) => toDate(a.at)!.date.getTime() - toDate(b.at)!.date.getTime())
    .slice(0, DASHBOARD_LIMITS.nextUp);
}

export interface ActivityRow { title: string; url: string | null; at: string; category: string; project: string }

/** Activity from the last 14 days, newest first as saved; items without a project group under "Other". */
export function recentActivity(snapshot: DashboardSnapshot | null, now: Date): ActivityRow[] {
  const since = now.getTime() - DASHBOARD_LIMITS.recentDays * DAY_MS;
  return list(field(section(snapshot, "activity").value, "items"))
    .filter((item) => (toDate(item.at)?.date.getTime() ?? -Infinity) >= since)
    .map((item) => ({ title: str(item.title), url: safeUrl(item.url), at: str(item.at), category: str(item.category) || "Update", project: str(item.project) || "Other" }));
}

/** Project filter chips: "All" first, then projects by count (then name). Hidden by the page when fewer than two projects. */
export function projectFilters(rows: ActivityRow[]): { value: string; label: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.project, (counts.get(row.project) ?? 0) + 1);
  const projects = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name, count]) => ({ value: name, label: name, count }));
  return [{ value: "", label: "All", count: rows.length }, ...projects];
}

/* ---------- Activity grid and week comparison (#269) ---------- */

/** One day of the activity grid; `count` is null for days that have not happened yet. */
export interface GridDay { date: string; count: number | null; level: 0 | 1 | 2 | 3 | 4 }

/**
 * The saved 13 weeks of daily activity counts as Sunday-to-Saturday columns,
 * for the grid in Recent progress. `level` shades a day relative to the
 * busiest one (0 is none, 4 the busiest quarter). `summary` is the text
 * equivalent read to screen readers. Null when the snapshot has no daily
 * counts, so the page shows nothing rather than an empty grid.
 */
export function activityGrid(snapshot: DashboardSnapshot | null): { weeks: GridDay[][]; total: number; activeDays: number; summary: string } | null {
  const days = list(field(section(snapshot, "activity").value, "days")).filter((day) => DATE_ONLY.test(str(day.date)));
  if (!days.length) return null;
  const max = Math.max(1, ...days.map((day) => num(day.count) ?? 0));
  const cells: GridDay[] = days.map((day) => {
    const count = num(day.count);
    return { date: str(day.date), count, level: (!count ? 0 : Math.min(4, Math.ceil((count / max) * 4))) as GridDay["level"] };
  });
  const weeks: GridDay[][] = [];
  for (let index = 0; index < cells.length; index += 7) weeks.push(cells.slice(index, index + 7));
  const past = cells.filter((day) => day.count !== null);
  const total = past.reduce((sum, day) => sum + (day.count ?? 0), 0);
  const activeDays = past.filter((day) => (day.count ?? 0) > 0).length;
  const busiest = past.reduce<GridDay | null>((best, day) => ((day.count ?? 0) > (best?.count ?? 0) ? day : best), null);
  const summary = `${total} ${total === 1 ? "item" : "items"} on ${activeDays} of ${past.length} days over ${weeks.length} weeks`
    + (busiest ? `; busiest day ${dateText(busiest.date)} with ${busiest.count}` : "");
  return { weeks, total, activeDays, summary };
}

/**
 * Activity in the last 7 days against the 7 before, from the saved daily
 * counts, in the owner's time zone. Null when the counts are missing.
 */
export function weekTrend(snapshot: DashboardSnapshot | null, now: Date): { thisWeek: number; lastWeek: number; text: string } | null {
  const days = list(field(section(snapshot, "activity").value, "days"));
  if (!days.length) return null;
  const counts = new Map(days.map((day) => [str(day.date), num(day.count) ?? 0]));
  const noon = new Date(`${dayKey(now)}T12:00:00Z`).getTime();
  const sum = (from: number) => Array.from({ length: 7 }, (_, index) => counts.get(new Date(noon - (from + index) * DAY_MS).toISOString().slice(0, 10)) ?? 0).reduce((a, b) => a + b, 0);
  const thisWeek = sum(0);
  const lastWeek = sum(7);
  const change = thisWeek - lastWeek;
  return { thisWeek, lastWeek, text: `${thisWeek} in the last 7 days · ${lastWeek} the week before${change ? ` (${change > 0 ? "up" : "down"} ${Math.abs(change)})` : " (no change)"}` };
}

/** One day of the Calendar panel (#300). `time` is "9:00 AM – 10:00 AM" or "All day". */
export interface CalendarDay { day: string; label: string; events: { title: string; time: string; calendar: string; category: string; url: string | null; kind: "event" | "task"; status: string }[] }

/** The week shown on the Calendar panel (#300): its Monday, Sunday, a label and all seven days. */
export interface CalendarWeek { start: string; end: string; label: string; days: CalendarDay[] }

/** How many weeks either side of this one the refresh reads, so Previous and Next stay inside the saved data. */
export const CALENDAR_WEEKS_AROUND = 1;

/** A `YYYY-MM-DD` key moved by whole days (read at noon UTC, so it never slips a day). */
const shiftDay = (key: string, days: number) => new Date(Date.parse(`${key}T12:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/**
 * The Calendar panel's week (#300): Monday to Sunday in the owner's time zone,
 * `offset` weeks from this one. Every day is listed, empty or not. Each day
 * has its calendar events (from the calendar section's `week` list, in start
 * order, with start and end times) and then the Notion tasks due that day
 * (`dueTasks`, falling back to `tasks`).
 */
export function calendarWeek(snapshot: DashboardSnapshot | null, now: Date, offset = 0): CalendarWeek {
  const today = dayKey(now);
  const back = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7;
  const start = shiftDay(today, offset * 7 - back);
  const keys = Array.from({ length: 7 }, (_, index) => shiftDay(start, index));
  const label = (key: string) => (key === today ? "Today" : format(new Date(`${key}T12:00:00Z`), { weekday: "long", month: "short", day: "numeric" }));
  const days = new Map<string, CalendarDay>(keys.map((key) => [key, { day: key, label: label(key), events: [] }]));
  for (const event of list(field(section(snapshot, "calendar").value, "week"))) {
    const at = toDate(event.at);
    const end = toDate(event.end);
    if (!at) continue;
    const day = days.get(dayKey(at.date));
    if (!day) continue;
    const time = event.allDay === true ? "All day" : `${timeText(at.date)}${end ? ` – ${timeText(end.date)}` : ""}`;
    day.events.push({ title: str(event.title) || "Untitled event", time, calendar: str(event.calendar), category: str(event.category) || "Meeting", url: safeUrl(event.url), kind: "event", status: "" });
  }
  const taskValue = section(snapshot, "tasks").value;
  const due = Array.isArray(field(taskValue, "dueTasks")) ? list(field(taskValue, "dueTasks")) : list(field(taskValue, "tasks"));
  for (const task of due) {
    const date = toDate(task.due);
    if (!date) continue;
    const day = days.get(date.dateOnly ? str(task.due).slice(0, 10) : dayKey(date.date));
    if (!day) continue;
    day.events.push({ title: str(task.title) || "Untitled task", time: date.dateOnly ? "Due" : `Due ${timeText(date.date)}`, calendar: str(task.source) || "Task", category: "Task", url: safeUrl(task.url), kind: "task", status: str(task.status) });
  }
  const short = (key: string, options: Intl.DateTimeFormatOptions) => format(new Date(`${key}T12:00:00Z`), options);
  const end = keys[6];
  const sameMonth = start.slice(0, 7) === end.slice(0, 7);
  return { start, end, label: `${short(start, { month: "short", day: "numeric" })} – ${sameMonth ? short(end, { day: "numeric" }) : short(end, { month: "short", day: "numeric" })}`, days: [...days.values()] };
}

/** "5,120 requests in 24 h", or "" when the site has no Worker analytics. */
export function requestsText(site: Record<string, unknown>): string {
  const requests = num(site.requests);
  return requests === null ? "" : `${requests.toLocaleString("en-US")} request${requests === 1 ? "" : "s"} in 24 h`;
}

/**
 * Colour group for a Notion status (#300), so statuses read apart at a glance:
 * `done`, `blocked`, `active` (in progress or review), `todo` (not started), or `other`.
 */
export function statusTone(status: string): "done" | "blocked" | "active" | "todo" | "other" {
  const text = status.toLowerCase();
  if (/done|complete|shipped|closed/.test(text)) return "done";
  if (/block|stuck|wait|hold/.test(text)) return "blocked";
  if (/progress|doing|review|active|started/.test(text) && !/not started/.test(text)) return "active";
  if (/not started|to ?do|backlog|next|planned|ready/.test(text)) return "todo";
  return "other";
}

/* ---------- Source cards and short answer (#375) ---------- */

/** One "Where each source stands" card (#375): a source, its status in the key's terms, one plain line and when it last loaded. */
export interface SourceStatus { id: SectionName; label: string; tool: string; tone: Tone; word: string; note: string; updatedAt: string | null }

/** The sources shown as cards, in reading order, with the tool each one comes from. */
const SOURCE_CARDS: { id: SectionName; label: string; tool: string }[] = [
  { id: "tasks", label: "Tasks", tool: "Notion" },
  { id: "projects", label: "Projects", tool: "Notion" },
  { id: "calendar", label: "Calendar", tool: "Google Calendar" },
  { id: "mail", label: "Mail follow-ups", tool: "Gmail" },
  { id: "cloudflare", label: "Site health", tool: "Cloudflare" },
  { id: "hosted", label: "Hosted projects", tool: "Cloudflare" },
  { id: "activity", label: "Activity", tool: "GitHub and Notion" },
  { id: "goals", label: "Goals", tool: "Notion" },
  { id: "devtime", label: "Hours", tool: "Time Log" },
  { id: "recaps", label: "Recaps", tool: "Gmail" },
  { id: "drive", label: "Drive files", tool: "Google Drive" },
  { id: "notionPages", label: "Notion pages", tool: "Notion" },
  { id: "documents", label: "Work folders", tool: "Google Drive" },
];

/**
 * Status of every source (#375), in the status key's words: Broken for an overdue task or a
 * site that is down, Needs you for a source that failed its last refresh or whose data is stale
 * (pass `stale`, the `sourceAges` rows, #213), Not connected for one never set up, and Fine otherwise.
 */
export function sourceStatuses(snapshot: DashboardSnapshot | null, now: Date, stale: { section: SectionName; stale: boolean; at: string; days: number }[] = []): SourceStatus[] {
  return SOURCE_CARDS.map(({ id, label, tool: listed }) => {
    const part = section(snapshot, id);
    // PORT-337: Projects and Goals name GemLife once it feeds them.
    const tool = field(part.value, "source") === "GemLife" ? "GemLife" : listed;
    const base = { id, label, tool, updatedAt: part.updatedAt };
    if (part.error) {
      const unset = !part.updatedAt && /not configured|not set up/i.test(part.error);
      return unset ? { ...base, tone: "quiet" as Tone, word: "Not connected", note: friendlyError(part.error, label) }
        : { ...base, tone: "warn" as Tone, word: "Needs you", note: friendlyError(part.error, label) };
    }
    const overdue = id === "tasks" ? Math.max(num(field(part.value, "overdueCount")) ?? 0, tasksDue(part, now, section(snapshot, "goals")).items.filter((item) => item.overdue).length) : 0;
    if (overdue > 0) return { ...base, tone: "bad" as Tone, word: "Broken", note: `${overdue} overdue ${overdue === 1 ? "task" : "tasks"}.` };
    const down = id === "cloudflare" ? num(field(part.value, "downCount")) ?? 0 : 0;
    if (down > 0) return { ...base, tone: "bad" as Tone, word: "Broken", note: `${down} ${down === 1 ? "site is" : "sites are"} down.` };
    // #213: a source the Stale data panel calls stale is not "current", even when its read succeeded.
    const old = stale.find((age) => age.section === id && age.stale);
    if (old) return { ...base, tone: "warn" as Tone, word: "Needs you", note: `Loaded, but the newest data is ${old.days} ${old.days === 1 ? "day" : "days"} old (${dateText(old.at)}).` };
    return { ...base, tone: "ok" as Tone, word: "Fine", note: "Loaded and current." };
  });
}

/** The band's one-line short answer (#375), from the Today items: how many need the owner and how many are broken. */
export function shortAnswer(items: TodayItem[]): string {
  const broken = items.filter((item) => item.tone === "bad").length;
  const waiting = items.filter((item) => item.tone === "warn").length;
  if (!broken && !waiting) return "Nothing needs you right now. Everything below is for reference.";
  const parts = [broken ? `${broken} ${broken === 1 ? "thing is" : "things are"} broken` : "", waiting ? `${waiting} ${waiting === 1 ? "thing needs" : "things need"} your step` : ""].filter(Boolean);
  return `${parts.join(" and ")}. They're listed first, most urgent at the top.`;
}

/**
 * Whether a dashboard section's body shows (#502): always on wider screens; on phones only once opened, so the
 * page opens with every heading and its one-line summary and the owner unfolds what she needs.
 */
export const sectionShown = (phone: boolean, open: boolean): boolean => !phone || open;
