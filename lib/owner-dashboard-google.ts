import { quotaRead } from "./quota-read.ts";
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
 *   (label counts, never message content).
 *
 * Every request goes through the run's {@link Budget}. Errors are short,
 * plain-language messages; an expired or revoked grant says so, and callers
 * keep the last good configuration instead of failing the page.
 */
import { DASHBOARD_TIME_ZONE } from "./owner-dashboard.ts";
import { Budget, newest, validateConfig, type DashboardConfig, type Fetcher } from "./owner-dashboard-sources.ts";
import { CLIENT_DAYS_AHEAD, clientCommitment, type ClientDate } from "./owner-dashboard-workspace.ts";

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
  const response = await quotaRead(fetcher, budget, url, { headers: { Authorization: `Bearer ${accessToken}` } });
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
 * and `CronLimit` (#336: Cron Triggers allowed per Cloudflare account, 5 on Workers Free).
 * `DriveRootTarget` (#509) is the most files and folders the owner wants in the My Drive root.
 * When a key is absent, the value from the last saved configuration is kept.
 * `TimeLogSheetId` (#304) also tells a blank value from a missing row: a row
 * whose Value is blank clears the saved ID (Hours falls back to commit
 * estimates), while no row at all keeps the last saved ID.
 */
export const SETTINGS_TAB = "Settings";
/**
 * Optional list tabs (#510) and their columns: read in the same batch as the required tabs when
 * they exist, never with an extra request. A missing tab leaves its list null ("Not set up").
 * `ScriptProperties` (#511) is written by an Apps Script project: its name and each Script
 * property's name, never a value.
 */
export const LIST_TABS = { Renewals: ["Service", "Plan", "RenewalDate"], Booking: ["Page", "Link", "EventTitle"], Notebooks: ["Name", "Link"], ScriptProperties: ["Project", "Property"] } as const;

/**
 * True when a ScriptProperties cell reads like a property name (#511): letters, digits and `_`,
 * `.` or `-` between them, at most 64 characters, and no run of 20 or more letters and digits
 * that mixes both, which is what a token or key looks like. Anything else is dropped before the
 * configuration is saved, so a value pasted into the tab by mistake is never stored or shown.
 */
export const scriptPropertyName = (name: string) =>
  name.length <= 64 && /^[A-Za-z][A-Za-z0-9]*(?:[_.-][A-Za-z0-9]+)*$/.test(name)
  && !(name.match(/[A-Za-z0-9]{20,}/g) ?? []).some((run) => /\d/.test(run) && /[A-Za-z]/.test(run));

type Row = Record<string, string>;

/**
 * Turns a tab's rows into objects keyed by its header row; blank rows are dropped. Sheets omits trailing empty cells.
 * The header is the first row with at least two filled cells (#345), so a title band above it (a title row, a
 * one-line description, blank spacers: each one filled cell at most, merged or not) is skipped. Every
 * configuration tab has two or more columns.
 */
export function tabRows(values: unknown): Row[] {
  if (!Array.isArray(values) || !values.length) return [];
  const cells = (values as unknown[]).map((row) => (Array.isArray(row) ? row : []).map((cell) => String(cell ?? "").trim()));
  const start = cells.findIndex((row) => row.filter(Boolean).length >= 2);
  if (start < 0) return [];
  const [names, ...rows] = cells.slice(start);
  return rows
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
    // Lists on optional tabs (#510): a tab that isn't there is null, so its card says what to add.
    // They are capped at 200 rows here, so a long optional list can't make the required mappings fail validation.
    lists: {
      renewals: tabs.Renewals?.slice(0, 200) ?? null, booking: tabs.Booking?.slice(0, 200) ?? null, notebooks: tabs.Notebooks?.slice(0, 200) ?? null,
      // Names only (#511): a cell that doesn't read like a property name is dropped here, before anything is saved.
      scriptProperties: tabs.ScriptProperties?.map((row) => ({ Project: (row.Project ?? "").slice(0, 80), Property: (row.Property ?? "").trim() }))
        .filter((row) => scriptPropertyName(row.Property)).slice(0, 200) ?? null,
    },
    // Status panels (#300): GoalsSource, GoalsBoardLink, TimeLogSheetId; CronLimit (#336) for a paid Cloudflare plan.
    status: {
      goalsSource: settings.GoalsSource || prior?.status?.goalsSource || "",
      goalsBoard: settings.GoalsBoardLink || prior?.status?.goalsBoard || "",
      // A present row wins even when blank, so the owner can switch the Time Log off (#304).
      timeLogSheetId: "TimeLogSheetId" in settings ? settings.TimeLogSheetId : prior?.status?.timeLogSheetId || "",
      cronLimit: settings.CronLimit || prior?.status?.cronLimit || "",
      // Stale threshold in days (#360).
      staleDays: settings.StaleDays || prior?.status?.staleDays || "",
      // Client dates (#361): a present row wins even when blank, so the list can be switched off.
      clientNames: "ClientNames" in settings ? settings.ClientNames : prior?.status?.clientNames ?? "",
      // Doc health (#362): a present NextDocAudit row wins even when blank ("Not scheduled").
      docCatalogSource: settings.DocCatalogSource || prior?.status?.docCatalogSource || "",
      docCatalogLink: settings.DocCatalogLink || prior?.status?.docCatalogLink || "",
      nextDocAudit: "NextDocAudit" in settings ? settings.NextDocAudit : prior?.status?.nextDocAudit ?? "",
      // Drive cleanup (#509): a present DriveRootTarget row wins even when blank ("No target set").
      driveRootTarget: "DriveRootTarget" in settings ? settings.DriveRootTarget : prior?.status?.driveRootTarget ?? "",
    },
  });
}

/**
 * Reads the configuration Sheet with two requests: the tab list, then every
 * needed tab in one batch (display values, like `getDisplayValues`), including the optional
 * Settings and {@link LIST_TABS} tabs that exist.
 */
export async function loadSheetConfig(fetcher: Fetcher, budget: Budget, env: GoogleEnv, accessToken: string, prior: DashboardConfig | null): Promise<DashboardConfig> {
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(env.DASHBOARD_CONFIG_SHEET_ID ?? "")}`;
  const meta = await googleGet(fetcher, budget, `${base}?fields=sheets.properties.title`, accessToken);
  const titles = new Set(((meta.sheets as { properties?: { title?: string } }[] | undefined) ?? []).map((sheet) => sheet.properties?.title ?? ""));
  const missing = REQUIRED_TABS.find((tab) => !titles.has(tab));
  if (missing) throw new Error(`Missing configuration tab: ${missing}`);
  // Settings and the #510 list tabs ride in the same batch when they exist: no extra request.
  const wanted = [...REQUIRED_TABS, ...[SETTINGS_TAB, ...Object.keys(LIST_TABS)].filter((tab) => titles.has(tab))];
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
/** An event in the Calendar panel's next seven days (#300): end time, all-day flag and the event's own link. */
export interface WeekEvent { title: string; at: string; end: string; allDay: boolean; calendar: string; url: string }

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
 * Reads the enabled calendars (one request per page, usually one each) from 13 weeks back to the end
 * of next week. `week` holds last, this and next week's events for the Calendar panel (#300). Returns the next 8 upcoming events and every past milestone, with
 * booking slots titled "Available" or "Busy" left out.
 */
export async function loadCalendar(fetcher: Fetcher, budget: Budget, accessToken: string, config: DashboardConfig, now: Date) {
  if (!config.calendars.length) throw new Error("Select at least one work calendar.");
  const timeMin = new Date(now.getTime() - ACTIVITY_WEEKS * 7 * 86_400_000).toISOString();
  // Calendar panel (#300): this week, plus one week either side so Previous and Next have data.
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: DASHBOARD_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const monday = new Date(Date.parse(`${today}T12:00:00Z`) - ((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7) * 86_400_000).toISOString().slice(0, 10);
  const windowStart = Date.parse(allDayStart(new Date(Date.parse(`${monday}T12:00:00Z`) - 7 * 86_400_000).toISOString().slice(0, 10)));
  const windowEnd = Date.parse(allDayStart(new Date(Date.parse(`${monday}T12:00:00Z`) + 14 * 86_400_000).toISOString().slice(0, 10)));
  // Read 30 days ahead (#361) so client handoffs and deadlines show early; same requests, more events per page.
  const timeMax = new Date(Math.max(windowEnd, now.getTime() + CLIENT_DAYS_AHEAD * 86_400_000)).toISOString();
  const events: CalendarEvent[] = [];
  const week: WeekEvent[] = [];
  /** Client dates (#361): only the client, a keyword and the start; the title itself is not kept. */
  const clientEvents: Omit<ClientDate, "source">[] = [];
  // Stale data (#360, QA): when any read event last changed, so a fresh read of an untouched calendar still reads as old.
  const updated: string[] = [];
  for (const source of config.calendars) {
    // Google may page well below maxResults, so follow nextPageToken; each page is one budgeted request.
    const items: { id?: string; summary?: string; htmlLink?: string; updated?: string; status?: string; description?: string; attendees?: { self?: boolean; responseStatus?: string }[]; start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string } }[] = [];
    let pageToken = "";
    do {
      const query = new URLSearchParams({ timeMin, timeMax, singleEvents: "true", orderBy: "startTime", maxResults: "2500", fields: "items(id,summary,start,end,htmlLink,updated,status,description,attendees(self,responseStatus)),nextPageToken" });
      if (pageToken) query.set("pageToken", pageToken);
      const result = await googleGet(fetcher, budget, `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(source.CalendarId)}/events?${query}`, accessToken, `Selected calendar is inaccessible: ${source.Label}`);
      items.push(...((result.items as typeof items | undefined) ?? []));
      pageToken = typeof result.nextPageToken === "string" ? result.nextPageToken : "";
    } while (pageToken);
    for (const item of items) {
      if (typeof item.updated === "string") updated.push(item.updated);
      const title = item.summary ?? "";
      // Booking feeds publish open slots as "Available"/"Busy" events; they are not work items.
      if (/^(available|busy)$/i.test(title.trim())) continue;
      const at = item.start?.dateTime ? new Date(item.start.dateTime).toISOString() : item.start?.date ? allDayStart(item.start.date) : "";
      if (!at) continue;
      events.push({ id: item.id ?? "", title, at, category: source.Label, url: CALENDAR_URL });
      // Client dates (#361, QA): only events marked as client commitments; the description is read here, never kept.
      const facts = { title, description: item.description, status: item.status, selfResponse: item.attendees?.find((guest) => guest.self)?.responseStatus };
      const client = Date.parse(at) >= now.getTime() - 86_400_000 ? clientCommitment(facts, config.status.clientNames) : null;
      if (client) clientEvents.push({ ...client, at });
      // Calendar panel (#300): events in the previous, current or next Monday-to-Sunday week, from the same response.
      const allDay = !item.start?.dateTime;
      const end = item.end?.dateTime ? new Date(item.end.dateTime).toISOString() : item.end?.date ? allDayStart(item.end.date) : at;
      if (Date.parse(end) > windowStart && Date.parse(at) < windowEnd) {
        week.push({ title, at, end, allDay, calendar: source.Label, url: typeof item.htmlLink === "string" && item.htmlLink.startsWith("https://") ? item.htmlLink : CALENDAR_URL });
      }
    }
  }
  events.sort((a, b) => a.at.localeCompare(b.at));
  return {
    events: events.filter((event) => Date.parse(event.at) >= now.getTime()).slice(0, 8),
    recentMilestones: events.filter((event) => Date.parse(event.at) < now.getTime() && isMilestone(event)),
    week: week.sort((a, b) => a.at.localeCompare(b.at)).slice(0, 200),
    clientEvents: clientEvents.sort((a, b) => a.at.localeCompare(b.at)).slice(0, 40),
    sourceUrl: CALENDAR_URL,
    newestAt: newest(updated),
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
    folders.push({ label: source.Label, project: source.Project, url: `https://drive.google.com/drive/folders/${encodeURIComponent(source.FolderId)}`, files });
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
