/** Provider references and owner-verified allowances for the Studio Limits panel (#408).
 * Public documentation describes defaults, never the allowance of a connected account.
 */
export const INTEGRATIONS = [
  { id: "notion", name: "Notion", app: "Owner dashboard", method: "REST", url: "https://developers.notion.com/reference/request-limits", note: "Connection and workspace limits apply. The reported 45 calls/hour is unverified." },
  { id: "resend", name: "Resend", app: "Capital Tax Pros", method: "REST / SMTP", url: "https://resend.com/docs/knowledge-base/account-quotas-and-limits", note: "Sending and API rate limits depend on the account and plan." },
  { id: "gmail", name: "Google Gmail", app: "Owner dashboard", method: "REST / connector", url: "https://developers.google.com/workspace/gmail/api/guides/quotas", note: "API quota units, mail sending limits and MCP requests have separate allowances." },
  { id: "calendar", name: "Google Calendar", app: "Owner dashboard", method: "REST / connector", url: "https://developers.google.com/workspace/calendar/api/guides/quotas", note: "API and MCP quotas have separate scopes." },
  { id: "drive", name: "Google Drive", app: "Owner dashboard", method: "REST / connector", url: "https://developers.google.com/workspace/drive/api/guides/limits", note: "API quota and storage capacity are separate." },
  { id: "docs", name: "Google Docs", app: "Studio", method: "REST / connector", url: "https://developers.google.com/workspace/docs/api/limits", note: "Read and write requests have separate quotas." },
  { id: "sheets", name: "Google Sheets", app: "Owner dashboard", method: "REST / connector", url: "https://developers.google.com/workspace/sheets/api/limits", note: "Read and write requests have separate quotas." },
  { id: "slides", name: "Google Slides", app: "Studio", method: "REST / connector", url: "https://developers.google.com/workspace/slides/api/limits", note: "Read and write requests have separate quotas." },
  { id: "script", name: "Google Apps Script", app: "Unverified", method: "Apps Script", url: "https://developers.google.com/apps-script/guides/services/quotas", note: "Runtime and service quotas vary by account.", candidate: true },
  { id: "forms", name: "Google Forms", app: "Unverified", method: "REST / connector", url: "https://developers.google.com/workspace/forms/api/limits", note: "Read and write quotas apply per project and user.", candidate: true },
  { id: "freeastro", name: "FreeAstroAPI", app: "Aura Logbook", method: "REST", url: "https://www.freeastroapi.com/pricing", note: "Check the subscribed plan and endpoint limits." },
  { id: "freeastrology", name: "FreeAstrologyAPI", app: "Aura Logbook", method: "REST", url: "https://freeastrologyapi.com/pricing", note: "Confirm the plan and daily allowance." },
  { id: "meteo", name: "Open-Meteo", app: "Aura Logbook", method: "REST", url: "https://open-meteo.com/en/terms", note: "Free access has non-commercial terms and rate limits." },
  { id: "spotify", name: "Spotify", app: "Aura Logbook", method: "REST", url: "https://developer.spotify.com/documentation/web-api/concepts/rate-limits", note: "Rate and developer-account quota restrictions may differ." },
  { id: "bible", name: "bible-api.com", app: "Aura Logbook", method: "REST", url: "https://bible-api.com/", note: "No verified account allowance recorded." },
  { id: "quran", name: "Quran Foundation", app: "Aura Logbook", method: "REST", url: "https://api-docs.quran.foundation/docs/tutorials/faq/", note: "Provider advises backoff on HTTP 429." },
  { id: "quran-fallback", name: "Quran.com fallback", app: "Aura Logbook", method: "REST", url: "https://api-docs.quran.com/", note: "Fallback connection; verify its scope and terms." },
  { id: "sefaria", name: "Sefaria", app: "Aura Logbook", method: "REST", url: "https://developers.sefaria.org/", note: "No verified account allowance recorded." },
  { id: "api-bible", name: "API.Bible", app: "Aura Logbook", method: "REST", url: "https://docs.api.bible/common-questions/", note: "Optional translation provider; disabled by default in Aura. Confirm the subscribed plan and commercial terms.", optional: true },
] as const;

/** Published examples checked against the linked provider pages on 14 Dec 2026.
 * These are reference values, never account allowances or measured usage.
 */
export const PUBLIC_LIMITS: Partial<Record<IntegrationId, string[]>> = {
  notion: ["Other workspace plans: 180 requests/minute per connection. Business and Enterprise: 600/minute.", "Data source queries: about 3 requests/second per connection."],
  "resend": ["Plans: Free, Pro, Scale, Enterprise. Default API rate: 10 requests/second per team across keys. Free sending: 3,000 emails/month, 100/day."],
  gmail: ["REST: 1,200,000 quota units/minute per project and 6,000 per user per project.", "MCP has separate query costs and Standard Tier daily limits."],
  calendar: ["REST: 10,000 requests/minute per project and 600 per user per project.", "MCP Standard Tier: 5,000 requests/day per project, midnight Pacific reset."],
  "drive": ["REST: 1,000,000 quota units/minute/project, 325,000/user/project; method costs vary. Storage is separate."],
  docs: ["REST reads: 3,000/minute per project, 300 per user per project. Writes: 600 and 60 respectively.", "MCP Standard Tier: 5,000 requests/day per project, midnight Pacific reset."],
  "sheets": ["REST reads and writes each: 300/minute/project, 60/user/project. Google MCP quotas are separate."],
  "slides": ["REST reads: 3,000/minute/project, 600/user/project; writes 600/project, 60/user/project; thumbnails 300/project, 60/user/project."],
  meteo: ["Free non-commercial API: fewer than 10,000 calls/day, 5,000/hour and 600/minute."],
  bible: ["Public limit: 15 requests per 30 seconds per IP address."],
  "api-bible": ["Starter: 5,000 calls/month. Pro: 150,000 calls/month. Older daily-limit guidance conflicts with current plan documentation."],
  "freeastro": ["Free: 200 requests/day, 1/second. Entry: 50,000/month, 5/second. High: 500,000/month, 10/second."],
  "freeastrology": ["Free Plan: 500 requests/day, 1/second. Vedic Mercury: 50,000/month, 10/second. Vedic Venus: 200,000/month, 100/second. Vedic Saturn: 500,000/month, 1,000/second."],
  "script": ["Consumer / Google Workspace: URL Fetch 20,000 / 100,000 per day; trigger runtime 90 minutes / 6 hours per day; 6 minutes per execution."],
  "forms": ["REST per minute: reads 975/project, 390/user/project; response-list reads 450/project, 180/user/project; writes 375/project, 150/user/project. No daily request cap within per-minute quotas."],
  "spotify": ["Personal-tier numeric quota buckets are unpublished; shared across developer apps. Respect HTTP 429 and Retry-After."],
  "quran": ["Provider currently states no fixed rate limits are enforced. HTTP 429 can still occur; honor Retry-After."],
  "quran-fallback": ["Legacy fallback allowance unverified; do not inherit the Quran Foundation allowance."],
  "sefaria": ["Numeric quota not confirmed. Free API keys are available; keyless usage restrictions are planned for 2027."],
};

/** Quota categories stay separate because their units and reset windows differ. */
export const QUOTA_KINDS = ["rate", "volume", "sending", "storage", "runtime"] as const;
export type QuotaKind = typeof QUOTA_KINDS[number];
export type IntegrationId = typeof INTEGRATIONS[number]["id"];
export type ConnectionMethod = "REST" | "MCP" | "connector" | "SMTP" | "Apps Script";
export const METHODS: readonly ConnectionMethod[] = ["REST", "MCP", "connector", "SMTP", "Apps Script"];

/** A manually verified allowance. Aliases are short display names and must never contain credentials. */
export interface Allowance {
  id: string; integration: IntegrationId; app: string; method: ConnectionMethod;
  environment: "production" | "staging" | "development" | "unknown";
  alias: string; shared: string; kind: QuotaKind; unit: string;
  window: "minute" | "hour" | "day" | "month" | "total" | "unknown";
  timezone: string; plan: "verified" | "configured" | "unknown";
  /** Optional named subscription; absent on older saved records. */
  planName?: string;
  limit: number | null; used: number | null; verifiedAt: string;
  measuredAt: string; resetAt: string; state: "active" | "disabled" | "optional" | "unavailable";
  evidence: "unknown" | "provider console" | "response headers" | "manual report";
}
/** Stored separately from dashboard snapshots so refreshes cannot overwrite owner edits. */
export interface IntegrationRegister { thresholds: number[]; allowances: Allowance[] }
export const EMPTY_REGISTER: IntegrationRegister = { thresholds: [70, 90, 100], allowances: [] };

const aliasPattern = /^[a-zA-Z][a-zA-Z0-9 _-]{0,31}$/;
/** Accept UTC and IANA zone identifiers without treating them as account aliases. */
const timezoneValid = (value: unknown): value is string => {
  if (typeof value !== "string" || value.length > 64) return false;
  if (value === "") return true;
  try { new Intl.DateTimeFormat("en", { timeZone: value }); return true; } catch { return false; }
};
const dateValid = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(v) && Number.isFinite(Date.parse(v));
const amount = (v: unknown): v is number | null => v === null || (typeof v === "number" && Number.isFinite(v) && v >= 0);

/** Rejects unsupported fields, identifiers and inconsistent measurements before storing owner input. */
export function validateRegister(raw: unknown): raw is IntegrationRegister {
  if (!raw || typeof raw !== "object") return false;
  const r = raw as IntegrationRegister;
  if (Object.keys(r).some(k => !["thresholds", "allowances"].includes(k)) ||
    !Array.isArray(r.thresholds) || r.thresholds.length !== 3 ||
    !r.thresholds.every((n, i) => Number.isInteger(n) && n > 0 && n <= 100 && (i === 0 || n > r.thresholds[i - 1])) ||
    !Array.isArray(r.allowances) || r.allowances.length > 150) return false;
  const ids = new Set<string>();
  const shared = new Map<string, string>();
  return r.allowances.every(a => {
    if (!a || typeof a !== "object" || Object.keys(a).some(k => !["planName","id","integration","app","method","environment","alias","shared","kind","unit","window","timezone","plan","limit","used","verifiedAt","measuredAt","resetAt","state","evidence"].includes(k))) return false;
    if (a.planName !== undefined && (typeof a.planName !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9 ._+/-]{0,63}$/.test(a.planName))) return false;
    if (typeof a.id !== "string" || !/^[a-z0-9-]{1,40}$/.test(a.id) || ids.has(a.id)) return false;
    ids.add(a.id);
    if (!INTEGRATIONS.some(p => p.id === a.integration) || !METHODS.includes(a.method) ||
      !["production","staging","development","unknown"].includes(a.environment) ||
      !["active","disabled","optional","unavailable"].includes(a.state) ||
      !["unknown","provider console","response headers","manual report"].includes(a.evidence) || !QUOTA_KINDS.includes(a.kind) ||
      !["minute","hour","day","month","total","unknown"].includes(a.window) ||
      !["verified","configured","unknown"].includes(a.plan) ||
      ![a.app,a.unit].every(v => typeof v === "string" && aliasPattern.test(v)) ||
      !timezoneValid(a.timezone) ||
      ![a.alias,a.shared].every(v => typeof v === "string" && (v === "" || aliasPattern.test(v))) ||
      !amount(a.limit) || !amount(a.used) || ![a.verifiedAt,a.measuredAt,a.resetAt].every(v => v === "" || dateValid(v))) return false;
    if ((a.limit !== null || a.used !== null) && (a.evidence === "unknown" || (!a.alias && !a.shared))) return false;
    if (a.limit !== null && (a.limit === 0 || a.plan === "unknown" || !a.verifiedAt)) return false;
    if (a.used !== null && (!a.measuredAt || !a.verifiedAt || a.window === "unknown")) return false;
    // Shared aliases must describe the same allowance, so views cannot double-count conflicting readings.
    if (a.shared) {
      const signature = JSON.stringify([a.kind,a.unit,a.window,a.timezone,a.limit,a.used,a.measuredAt,a.resetAt]);
      const prior = shared.get(a.shared.toLowerCase());
      if (prior !== undefined && prior !== signature) return false;
      shared.set(a.shared.toLowerCase(), signature);
    }
    return true;
  });
}

/** Computes warnings only for comparable, current measurements; old readings remain visible as stale. */
export function allowanceStatus(a: Allowance, thresholds: number[], now: Date) {
  if (a.state !== "active") return { state: a.state, percent: null, remaining: null, warning: null };
  if (a.used === null || a.limit === null || !a.measuredAt) return { state: "unknown", percent: null, remaining: null, warning: null };
  const measured = Date.parse(a.measuredAt);
  const age = now.getTime() - measured;
  const maxAge = { minute: 60_000, hour: 3_600_000, day: 86_400_000, month: 31 * 86_400_000, total: 7 * 86_400_000, unknown: 0 }[a.window];
  if (!Number.isFinite(age) || age < 0 || age >= maxAge || (a.resetAt && Date.parse(a.resetAt) <= now.getTime())) {
    return { state: "stale", percent: null, remaining: null, warning: null };
  }
  const percent = a.used / a.limit * 100;
  const warning = [...thresholds].reverse().find(n => percent >= n) ?? null;
  return { state: "measured", percent, remaining: Math.max(0, a.limit - a.used), warning };
}

/** Classifies quota responses without exposing provider bodies or retrying long-window exhaustion. */
export function quotaRetry(status: number, retryAfter: string | null, longWindow: boolean, now = Date.now()) {
  if (status !== 429) return { quota: false, delayMs: null };
  let delay: number | null = null;
  if (retryAfter && /^\d+$/.test(retryAfter.trim())) delay = Number(retryAfter) * 1000;
  else if (retryAfter) {
    const parsed = Date.parse(retryAfter);
    if (Number.isFinite(parsed)) delay = Math.max(0, parsed - now);
  }
  // Only short, explicitly retryable waits fit a dashboard refresh budget.
  return { quota: true, delayMs: longWindow ? null : delay !== null && delay <= 2000 ? delay : null };
}

/** Updates the common measurement fields for members of an existing shared pool.
 * Changing the pool name moves the edited entry without changing its former pool.
 */
export function updateAllowance(register: IntegrationRegister, edited: Allowance): IntegrationRegister {
  const prior = register.allowances.find(row => row.id === edited.id);
  const samePool = !!prior?.shared && prior.shared.toLowerCase() === edited.shared.toLowerCase();
  const { kind, unit, window, timezone, limit, used, measuredAt, resetAt } = edited;
  const common = { kind, unit, window, timezone, limit, used, measuredAt, resetAt };
  const allowances = register.allowances.map(row => row.id === edited.id ? edited :
    samePool && row.shared.toLowerCase() === edited.shared.toLowerCase() ? { ...row, ...common } : row);
  if (!prior) allowances.push(edited);
  return { ...register, allowances };
}
