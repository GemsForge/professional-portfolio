/**
 * Google access for the owner dashboard Worker (#212, slice A).
 *
 * The Worker holds one read-only Google grant from the owner's one-time
 * consent (`scripts/google-consent.mjs`): an OAuth client ID and secret plus
 * a refresh token, all Worker secrets. Each refresh run swaps the refresh
 * token for a short-lived access token (one request) and uses it for the
 * Google readers. Nothing is written back to Google.
 *
 * Readers, each a port of its Apps Script loader:
 * - configuration Sheet (`readConfig_`, slice A), the Worker's only source
 *   of mappings now that the Apps Script push is gone (slice D);
 * - calendar (`loadCalendar_`) and work folders (`loadDocuments_`), slice B;
 * - mail follow-ups (`loadMail_`), slice C, with `gmail.metadata` only
 *   (label counts, never message content);
 * - weekly hours from the GemsForge Time Log Sheet (#298), with the same
 *   `spreadsheets.readonly` scope as the configuration Sheet.
 *
 * Every request goes through the run's {@link Budget}. Errors are short,
 * plain-language messages; an expired or revoked grant says so, and callers
 * keep the last good configuration instead of failing the page.
 */
import { DASHBOARD_TIME_ZONE } from "./owner-dashboard.ts";
import { Budget, validateConfig, type DashboardConfig, type Fetcher } from "./owner-dashboard-sources.ts";

/** Worker secrets for the Google grant and the Sheet to read. */
export interface GoogleEnv {
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GOOGLE_REFRESH_TOKEN?: string;
  /** ID of the "GemsForge Owner Dashboard Configuration" Sheet (the part of its URL after `/d/`). */
  DASHBOARD_CONFIG_SHEET_ID?: string;
}

/** The read-only scopes the consent helper asks for; the Worker never needs more. */
export const GOOGLE_SCOPES = [
  "https://www.googleapis.com/auth/gmail.metadata",
  "https://www.googleapis.com/auth/calendar.readonly",
  "https://www.googleapis.com/auth/drive.metadata.readonly",
  "https://www.googleapis.com/auth/spreadsheets.readonly",
] as const;

/** Shown on the Google sections when the Google secrets are not all set, so stale values are flagged (#212). */
export const GOOGLE_NOT_SET = "Google access is not set up.";

/** Shown when Google refuses the refresh token, so the owner knows to consent again. */
export const GRANT_EXPIRED = "Google access has expired or was revoked. Run the consent helper again.";

/** True when every Google secret is set, so the Worker should read Google itself. */
export function googleConfigured(env: GoogleEnv): boolean {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.GOOGLE_REFRESH_TOKEN && env.DASHBOARD_CONFIG_SHEET_ID);
}

/**
 * Exchanges the stored refresh token for an access token (one request).
 * Throws {@link GRANT_EXPIRED} when Google answers `invalid_grant`, which is
 * what a revoked, expired or password-reset grant looks like.
 */
export async function googleAccessToken(fetcher: Fetcher, budget: Budget, env: GoogleEnv): Promise<string> {
  if (!googleConfigured(env)) throw new Error("Google access is not set up.");
  return exchangeRefreshToken(fetcher, budget, { clientId: env.GOOGLE_CLIENT_ID!, clientSecret: env.GOOGLE_CLIENT_SECRET!, refreshToken: env.GOOGLE_REFRESH_TOKEN! });
}

/**
 * Swaps any refresh token issued to the owner's OAuth client for an access
 * token (one request). Shared by the dashboard grant and the separate
 * Messenger Gmail grant (#251), so each grant can be revoked on its own.
 * Throws {@link GRANT_EXPIRED} on `invalid_grant`.
 */
export async function exchangeRefreshToken(fetcher: Fetcher, budget: Budget, grant: { clientId: string; clientSecret: string; refreshToken: string }): Promise<string> {
  budget.take();
  const response = await fetcher("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: grant.clientId,
      client_secret: grant.clientSecret,
      refresh_token: grant.refreshToken,
    }).toString(),
  });
  const result = await response.json().catch(() => ({})) as { access_token?: unknown; error?: unknown };
  if (result.error === "invalid_grant") throw new Error(GRANT_EXPIRED);
  if (!response.ok || typeof result.access_token !== "string") throw new Error(`Google sign-in returned HTTP ${response.status}`);
  return result.access_token;
}

/** Authenticated read-only Google GET. */
async function googleGet(fetcher: Fetcher, budget: Budget, url: string, accessToken: string, notFound?: string): Promise<Record<string, unknown>> {
  budget.take();
  const response = await fetcher(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (response.status === 401) throw new Error(GRANT_EXPIRED);
  // Only 404 means "not visible to this grant"; 403 is also quota or a disabled API, so it keeps its status.
  if (notFound && response.status === 404) throw new Error(notFound);
  if (!response.ok) throw new Error(`Google API returned HTTP ${response.status}`);
  return await response.json() as Record<string, unknown>;
}

/* ---------- Configuration Sheet ---------- */

/** Tabs `readConfig_` requires; a missing one fails the read, as in Apps Script. */
export const REQUIRED_TABS = ["Projects", "NotionTasks", "Calendars", "DriveFolders", "Highlights"] as const;
/**
 * Optional `Settings` tab (`Key`, `Value` columns) for values Apps Script keeps
 * in code: `NotionProjectSource`, `ProjectsLink`, `TasksLink`, `CloudflareLink`,
 * and `TimeLogSheetId` (#298), the Time Log Sheet the Hours panel reads.
 * When a key is absent, the value from the last saved configuration is kept.
 */
export const SETTINGS_TAB = "Settings";

type Row = Record<string, string>;

/** Turns a tab's rows into objects keyed by its header row; blank rows are dropped. Sheets omits trailing empty cells. */
export function tabRows(values: unknown): Row[] {
  if (!Array.isArray(values) || !values.length) return [];
  const [header, ...rows] = values as unknown[][];
  const names = (Array.isArray(header) ? header : []).map((cell) => String(cell ?? "").trim());
  return rows
    .map((row) => (Array.isArray(row) ? row : []).map((cell) => String(cell ?? "").trim()))
    .filter((row) => row.some(Boolean))
    .map((row) => Object.fromEntries(names.map((name, index) => [name, row[index] ?? ""])));
}

const enabled = (rows: Row[]) => rows.filter((row) => (row.Enabled ?? "").toLowerCase() === "yes");

/**
 * Builds the Worker configuration from the Sheet tabs, keeping `prior` values
 * for anything the Sheet does not hold yet. Exported for tests.
 */
export function configFromTabs(tabs: Record<string, Row[]>, prior: DashboardConfig | null) {
  const settings = Object.fromEntries((tabs[SETTINGS_TAB] ?? []).map((row) => [row.Key, row.Value]));
  return validateConfig({
    notionProjectSource: settings.NotionProjectSource || prior?.notionProjectSource || "",
    sourceLinks: {
      projects: settings.ProjectsLink || prior?.sourceLinks.projects || "",
      tasks: settings.TasksLink || prior?.sourceLinks.tasks || "",
      cloudflare: settings.CloudflareLink || prior?.sourceLinks.cloudflare || "",
    },
    projects: enabled(tabs.Projects ?? []),
    taskSources: enabled(tabs.NotionTasks ?? []),
    calendars: enabled(tabs.Calendars ?? []),
    folders: enabled(tabs.DriveFolders ?? []),
    highlights: tabs.Highlights ?? [],
    timeLogSheetId: settings.TimeLogSheetId || prior?.timeLogSheetId || "",
  });
}

/**
 * Reads the configuration Sheet with two requests: the tab list, then every
 * needed tab in one batch (display values, like `getDisplayValues`).
 */
export async function loadSheetConfig(fetcher: Fetcher, budget: Budget, env: GoogleEnv, accessToken: string, prior: DashboardConfig | null): Promise<DashboardConfig> {
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(env.DASHBOARD_CONFIG_SHEET_ID ?? "")}`;
  const meta = await googleGet(fetcher, budget, `${base}?fields=sheets.properties.title`, accessToken);
  const titles = new Set(((meta.sheets as { properties?: { title?: string } }[] | undefined) ?? []).map((sheet) => sheet.properties?.title ?? ""));
  const missing = REQUIRED_TABS.find((tab) => !titles.has(tab));
  if (missing) throw new Error(`Missing configuration tab: ${missing}`);
  const wanted = [...REQUIRED_TABS, ...(titles.has(SETTINGS_TAB) ? [SETTINGS_TAB] : [])];
  const query = wanted.map((tab) => `ranges=${encodeURIComponent(`'${tab}'`)}`).join("&");
  const batch = await googleGet(fetcher, budget, `${base}/values:batchGet?${query}&valueRenderOption=FORMATTED_VALUE&majorDimension=ROWS`, accessToken);
  const ranges = (batch.valueRanges as { values?: unknown }[] | undefined) ?? [];
  const tabs = Object.fromEntries(wanted.map((tab, index) => [tab, tabRows(ranges[index]?.values)]));
  const check = configFromTabs(tabs, prior);
  if (!check.ok) throw new Error(`The configuration Sheet was rejected: ${check.error}`);
  return check.config;
}

/* ---------- Calendar (port of loadCalendar_) ---------- */

/** How far back past events are read for Recent progress (13 weeks, the activity grid). */
const ACTIVITY_WEEKS = 13;
/** Calendar titles starting with this (💼) are owner-marked accomplishments. */
export const MILESTONE_PREFIX = "\u{1F4BC}";
const CALENDAR_URL = "https://calendar.google.com/calendar/u/0/r";

export interface CalendarEvent { id: string; title: string; at: string; category: string; url: string }

/**
 * Start of an all-day event: midnight on that date in the owner's time zone,
 * as `getStartTime()` gives it in Apps Script. Exported for tests.
 */
export function allDayStart(date: string): string {
  // Midnight can fall on either side of a DST change (8 Mar, 1 Nov), so try the
  // offsets in force at noon on this day and the day before, and keep the one
  // that really is 00:00 on this date in the owner's zone.
  const offsetAt = (instant: Date) => new Intl.DateTimeFormat("en-US", { timeZone: DASHBOARD_TIME_ZONE, timeZoneName: "longOffset" })
    .formatToParts(instant).find((part) => part.type === "timeZoneName")?.value.replace("GMT", "") || "+00:00";
  const local = new Intl.DateTimeFormat("en-CA", { timeZone: DASHBOARD_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const noon = new Date(`${date}T12:00:00Z`);
  const candidates = [offsetAt(new Date(noon.getTime() - 86_400_000)), offsetAt(noon)].map((offset) => new Date(`${date}T00:00:00${offset}`));
  const midnight = candidates.find((instant) => local.format(instant).replace(/\D/g, "") === `${date.replace(/-/g, "")}0000`) ?? candidates[1];
  return midnight.toISOString();
}

/** True for owner-marked accomplishments or events on a milestone calendar, as `isMilestone_`. */
export function isMilestone(event: Pick<CalendarEvent, "title" | "category">): boolean {
  return event.title.trim().startsWith(MILESTONE_PREFIX) || /milestone|accomplishment/i.test(event.category);
}

/**
 * Reads the enabled calendars (one request per page, usually one each) from 13 weeks back to 7 days
 * ahead. Returns the next 8 upcoming events and every past milestone, with
 * booking slots titled "Available" or "Busy" left out.
 */
export async function loadCalendar(fetcher: Fetcher, budget: Budget, accessToken: string, config: DashboardConfig, now: Date) {
  if (!config.calendars.length) throw new Error("Select at least one work calendar.");
  const timeMin = new Date(now.getTime() - ACTIVITY_WEEKS * 7 * 86_400_000).toISOString();
  const timeMax = new Date(now.getTime() + 7 * 86_400_000).toISOString();
  const events: CalendarEvent[] = [];
  for (const source of config.calendars) {
    // Google may page well below maxResults, so follow nextPageToken; each page is one budgeted request.
    const items: { id?: string; summary?: string; start?: { dateTime?: string; date?: string } }[] = [];
    let pageToken = "";
    do {
      const query = new URLSearchParams({ timeMin, timeMax, singleEvents: "true", orderBy: "startTime", maxResults: "2500", fields: "items(id,summary,start),nextPageToken" });
      if (pageToken) query.set("pageToken", pageToken);
      const result = await googleGet(fetcher, budget, `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(source.CalendarId)}/events?${query}`, accessToken, `Selected calendar is inaccessible: ${source.Label}`);
      items.push(...((result.items as typeof items | undefined) ?? []));
      pageToken = typeof result.nextPageToken === "string" ? result.nextPageToken : "";
    } while (pageToken);
    for (const item of items) {
      const title = item.summary ?? "";
      // Booking feeds publish open slots as "Available"/"Busy" events; they are not work items.
      if (/^(available|busy)$/i.test(title.trim())) continue;
      const at = item.start?.dateTime ? new Date(item.start.dateTime).toISOString() : item.start?.date ? allDayStart(item.start.date) : "";
      if (!at) continue;
      events.push({ id: item.id ?? "", title, at, category: source.Label, url: CALENDAR_URL });
    }
  }
  events.sort((a, b) => a.at.localeCompare(b.at));
  return {
    events: events.filter((event) => Date.parse(event.at) >= now.getTime()).slice(0, 8),
    recentMilestones: events.filter((event) => Date.parse(event.at) < now.getTime() && isMilestone(event)),
    sourceUrl: CALENDAR_URL,
  };
}

/* ---------- Work folders (port of loadDocuments_) ---------- */

/**
 * Lists each enabled Drive folder's three most recently changed files (one
 * request per folder). Drive answers a search in a folder the grant cannot
 * see either with no files or with 404; the 404 is reported by name. No
 * enabled folder is an error, as in Apps Script, so the section keeps its value.
 */
export async function loadDocuments(fetcher: Fetcher, budget: Budget, accessToken: string, config: DashboardConfig) {
  if (!config.folders.length) throw new Error("Select at least one work folder.");
  const folders = [];
  for (const source of config.folders) {
    const query = new URLSearchParams({
      q: `'${source.FolderId.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}' in parents and trashed = false`,
      orderBy: "modifiedTime desc", pageSize: "3", fields: "files(name,webViewLink,modifiedTime)",
      includeItemsFromAllDrives: "true", supportsAllDrives: "true",
    });
    const result = await googleGet(fetcher, budget, `https://www.googleapis.com/drive/v3/files?${query}`, accessToken, `Selected folder is inaccessible: ${source.Label}`);
    const files = ((result.files as { name?: string; webViewLink?: string; modifiedTime?: string }[] | undefined) ?? [])
      .slice(0, 3).map((file) => ({ name: file.name ?? "", url: file.webViewLink ?? "", modifiedAt: file.modifiedTime ?? "" }));
    folders.push({ label: source.Label, url: `https://drive.google.com/drive/folders/${encodeURIComponent(source.FolderId)}`, files });
  }
  return { folders, sourceUrl: "https://drive.google.com/drive/my-drive" };
}

/* ---------- Mail follow-ups (port of loadMail_) ---------- */

/** The Gmail label the owner applies to threads that need a reply, as `DASHBOARD.followUpLabel`. */
export const FOLLOW_UP_LABEL = "Dashboard/Follow-up";

/**
 * Comparable form of a Gmail label name: lower case, with emoji, symbols and
 * spaces dropped from the start of each path part. Gmail lets the owner
 * decorate labels ("🏷️ Dashboard/Follow-up"), and an exact match then reports
 * a label that is really there as missing (the dashboard said "Gmail not
 * connected" while Google access worked). Letters, digits and the `/`
 * nesting still have to match. Exported for tests.
 */
export function labelKey(name: string): string {
  return name.split("/").map((part) => part.replace(/^[^\p{L}\p{N}]+/u, "").trim().toLowerCase()).join("/");
}

/** The Gmail label named `name`, ignoring case and a leading emoji or symbol on each part; exact names win. */
export function findGmailLabel<T extends { id?: string; name?: string }>(labels: T[] | undefined, name: string): T | undefined {
  const list = labels ?? [];
  const key = labelKey(name);
  return list.find((item) => item.name === name) ?? list.find((item) => labelKey(item.name ?? "") === key);
}

/**
 * A Gmail label name without leading decoration: emoji, symbols and spaces
 * before the first letter or digit are dropped, so "🏷️ Dashboard/Follow-up"
 * reads as "Dashboard/Follow-up". Exported for tests.
 */
export const plainLabel = (name: string) => name.replace(/^[^\p{L}\p{N}]+/u, "").trim();

/**
 * Counts threads under {@link FOLLOW_UP_LABEL} (two requests: the label list,
 * then that label's totals). A missing label is an error, as in Apps Script,
 * so the section keeps its last good count with a note.
 */
export async function loadMail(fetcher: Fetcher, budget: Budget, accessToken: string) {
  const base = "https://gmail.googleapis.com/gmail/v1/users/me/labels";
  const list = await googleGet(fetcher, budget, base, accessToken);
  const label = findGmailLabel(list.labels as { id?: string; name?: string }[] | undefined, FOLLOW_UP_LABEL);
  if (!label?.id) throw new Error(`Create Gmail label ${FOLLOW_UP_LABEL}.`);
  const detail = await googleGet(fetcher, budget, `${base}/${encodeURIComponent(label.id)}`, accessToken);
  // A malformed total is an error, so the card keeps its last good count instead of showing "Clear".
  const count = Number(detail.threadsTotal ?? 0);
  if (!Number.isInteger(count) || count < 0) throw new Error("Gmail returned an unreadable follow-up count.");
  return {
    followUpCount: count,
    // Link to the label as Gmail names it, so a decorated name still opens the right list.
    sourceUrl: `https://mail.google.com/mail/u/0/#label/${encodeURIComponent(label.name ?? FOLLOW_UP_LABEL)}`,
  };
}

/* ---------- Hours from the Time Log (#298) ---------- */

/** Time Log tab of blocks estimated from activity (commits, sessions, sent mail). */
export const TIME_LOG_BLOCKS_TAB = "Blocks";
/** Time Log tab of blocks the owner logs by hand. Optional: older Time Logs lack it. */
export const TIME_LOG_MANUAL_TAB = "Manual log";
/** Weeks kept in the `hours` section: this week and the seven before it. */
export const HOURS_WEEKS = 8;

/**
 * Rows of a Time Log tab keyed by its header row. The tabs start with a title
 * and a subtitle row, so the header is the first row whose first cell is
 * "Date"; rows above it are skipped. Exported for tests.
 */
export function timeLogRows(values: unknown): Row[] {
  if (!Array.isArray(values)) return [];
  const start = values.findIndex((row) => Array.isArray(row) && String(row[0] ?? "").trim().toLowerCase() === "date");
  return start < 0 ? [] : tabRows(values.slice(start));
}

/** Monday (`YYYY-MM-DD`) of the week holding a `YYYY-MM-DD` date. */
export function mondayOf(date: string): string {
  const day = new Date(`${date}T12:00:00Z`);
  return new Date(day.getTime() - ((day.getUTCDay() + 6) % 7) * 86_400_000).toISOString().slice(0, 10);
}

/** Hours between two "H:MM" clock times, across midnight when the end is earlier; null when unreadable. */
function clockHours(start: string, end: string): number | null {
  const minutes = (text: string) => { const match = /^(\d{1,2}):(\d{2})$/.exec(text.trim()); return match ? Number(match[1]) * 60 + Number(match[2]) : null; };
  const from = minutes(start); const to = minutes(end);
  if (from === null || to === null) return null;
  return ((to - from + 1440) % 1440) / 60;
}

/** A row's hours: the hours cell when it is a number, otherwise end minus start; negative or unreadable rows count as none. */
function rowHours(row: Row, column: string): number {
  const cell = Number((row[column] ?? "").replace(",", "."));
  const hours = row[column] && Number.isFinite(cell) ? cell : clockHours(row["Start (ET)"] ?? "", row["End (ET)"] ?? "") ?? 0;
  return hours > 0 && hours < 24 ? hours : 0;
}

const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * Builds the `hours` section from the two Time Log tabs: the last
 * {@link HOURS_WEEKS} Monday-start weeks ending with this week in the owner's
 * time zone, each with estimated (Blocks) and hand-logged (Manual log) hours
 * kept apart, this week's hours by project, and this week's billable
 * hand-logged hours. Rows without a `YYYY-MM-DD` date are skipped. Pure;
 * exported for tests.
 */
export function hoursFromTabs(blocks: Row[], manual: Row[], now: Date, sheetId: string) {
  const thisWeek = mondayOf(new Intl.DateTimeFormat("en-CA", { timeZone: DASHBOARD_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(now));
  const weeks = Array.from({ length: HOURS_WEEKS }, (_, index) => new Date(Date.parse(`${thisWeek}T12:00:00Z`) - (HOURS_WEEKS - 1 - index) * 7 * 86_400_000).toISOString().slice(0, 10));
  const totals = new Map(weeks.map((week) => [week, { estimated: 0, logged: 0 }]));
  const projects = new Map<string, { estimated: number; logged: number }>();
  let billable = 0;
  const add = (rows: Row[], kind: "estimated" | "logged", hoursColumn: string, projectColumn: string) => {
    for (const row of rows) {
      const date = (row.Date ?? "").trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      const week = totals.get(mondayOf(date));
      const hours = rowHours(row, hoursColumn);
      if (!week || !hours) continue;
      week[kind] += hours;
      if (mondayOf(date) !== thisWeek) continue;
      const name = (row[projectColumn] ?? "").trim() || "Unassigned";
      const project = projects.get(name) ?? { estimated: 0, logged: 0 };
      project[kind] += hours;
      projects.set(name, project);
      if (kind === "logged" && /^(yes|y|true|billable)$/i.test((row["Billable?"] ?? "").trim())) billable += hours;
    }
  };
  add(blocks, "estimated", "Est. hours", "Project");
  add(manual, "logged", "Hours", "Client / project");
  return {
    weeks: weeks.map((week) => ({ week, estimated: round2(totals.get(week)!.estimated), logged: round2(totals.get(week)!.logged) })),
    projects: [...projects].map(([project, hours]) => ({ project, estimated: round2(hours.estimated), logged: round2(hours.logged) }))
      .sort((a, b) => b.estimated + b.logged - (a.estimated + a.logged) || a.project.localeCompare(b.project)),
    billable: round2(billable),
    sourceUrl: `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId)}/edit`,
  };
}

/**
 * Reads the Time Log Sheet's Blocks and Manual log tabs in one batch request
 * (display values). A Time Log without a Manual log tab answers 400 to that
 * batch, so it is read again with Blocks alone (a second request).
 */
export async function loadHours(fetcher: Fetcher, budget: Budget, accessToken: string, config: DashboardConfig, now: Date) {
  if (!config.timeLogSheetId) throw new Error("Not configured");
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.timeLogSheetId)}/values:batchGet?valueRenderOption=FORMATTED_VALUE&majorDimension=ROWS`;
  const range = (tab: string) => `&ranges=${encodeURIComponent(`'${tab}'`)}`;
  const notFound = "The Time Log Sheet is not shared with the dashboard (HTTP 404).";
  let batch: Record<string, unknown>;
  let tabs = [TIME_LOG_BLOCKS_TAB, TIME_LOG_MANUAL_TAB];
  try {
    batch = await googleGet(fetcher, budget, base + tabs.map(range).join(""), accessToken, notFound);
  } catch (error) {
    if (!(error instanceof Error) || !/HTTP 400/.test(error.message)) throw error;
    tabs = [TIME_LOG_BLOCKS_TAB];
    batch = await googleGet(fetcher, budget, base + range(TIME_LOG_BLOCKS_TAB), accessToken, notFound);
  }
  const ranges = (batch.valueRanges as { values?: unknown }[] | undefined) ?? [];
  const blocks = timeLogRows(ranges[0]?.values);
  if (!blocks.length && !(Array.isArray(ranges[0]?.values) && ranges[0].values.length)) throw new Error("The Time Log has no Blocks tab rows.");
  return hoursFromTabs(blocks, tabs.length > 1 ? timeLogRows(ranges[1]?.values) : [], now, config.timeLogSheetId);
}
