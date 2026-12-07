/**
 * Google access for the owner dashboard Worker (#212, slice A).
 *
 * The Worker holds one read-only Google grant from the owner's one-time
 * consent (`scripts/google-consent.mjs`): an OAuth client ID and secret plus
 * a refresh token, all Worker secrets. Each refresh run swaps the refresh
 * token for a short-lived access token (one request) and uses it for the
 * Google readers. Nothing is written back to Google.
 *
 * This slice reads the configuration Sheet, the same tabs `readConfig_` in
 * Apps Script reads, so the Worker no longer depends on the Apps Script push
 * for its mappings. The calendar, mail and Drive readers follow in later
 * slices of #212.
 *
 * Every request goes through the run's {@link Budget}. Errors are short,
 * plain-language messages; an expired or revoked grant says so, and callers
 * keep the last good configuration instead of failing the page.
 */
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
  budget.take();
  const response = await fetcher("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: env.GOOGLE_CLIENT_ID!,
      client_secret: env.GOOGLE_CLIENT_SECRET!,
      refresh_token: env.GOOGLE_REFRESH_TOKEN!,
    }).toString(),
  });
  const result = await response.json().catch(() => ({})) as { access_token?: unknown; error?: unknown };
  if (result.error === "invalid_grant") throw new Error(GRANT_EXPIRED);
  if (!response.ok || typeof result.access_token !== "string") throw new Error(`Google sign-in returned HTTP ${response.status}`);
  return result.access_token;
}

/** Authenticated read-only Google GET. */
async function googleGet(fetcher: Fetcher, budget: Budget, url: string, accessToken: string): Promise<Record<string, unknown>> {
  budget.take();
  const response = await fetcher(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (response.status === 401) throw new Error(GRANT_EXPIRED);
  if (!response.ok) throw new Error(`Google API returned HTTP ${response.status}`);
  return await response.json() as Record<string, unknown>;
}

/* ---------- Configuration Sheet ---------- */

/** Tabs `readConfig_` requires; a missing one fails the read, as in Apps Script. */
export const REQUIRED_TABS = ["Projects", "NotionTasks", "Calendars", "DriveFolders", "Highlights"] as const;
/**
 * Optional `Settings` tab (`Key`, `Value` columns) for values Apps Script keeps
 * in code: `NotionProjectSource`, `ProjectsLink`, `TasksLink`, `CloudflareLink`.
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
