/**
 * Workspace health (#357 to #362): the dashboard panels that watch the
 * workspace itself rather than the work. Their data is read on the `workspace`
 * refresh tick (see `lib/owner-dashboard-refresh.ts`), which joins the one
 * existing `*\/5` rotation: no new Cron Trigger is added (the owner's account
 * is at its 5-cron limit, #359).
 *
 * Readers here take the shared {@link Budget}; composers are pure, so each
 * rule is unit tested with `node --test`. Nothing here ever writes a token,
 * an account ID or a secret value into the snapshot: refused sources name the
 * setting to fix (`NOTION_TOKEN`), never its value.
 */
import { DASHBOARD_LIMITS, cronLines, dateText, dayKey, field, list, notSetUp, num, safeUrl, section, str, type CronLine, type DashboardSnapshot, type SectionName, type TodayItem } from "./owner-dashboard.ts";
import { Budget, githubToken, jsonRequest, notionRows, notionText, type DashboardConfig, type Fetcher, type NotionRow, type SourceEnv } from "./owner-dashboard-sources.ts";
import { RELEASE_BRANCH } from "./owner-dashboard-projects.ts";

const DAY_MS = 86_400_000;

/* ---------- Limits and access (#359) ---------- */

/** A token's state as its provider reports it. `expiresOn` is null when the provider doesn't say; it is never guessed. */
export interface TokenStatus { service: string; setting: string; status: "active" | "refused" | "unknown"; expiresOn: string | null; note: string | null }
/** GitHub's core API rate limit for the dashboard token. */
export interface RateLimit { limit: number; remaining: number; resetAt: string | null }
/** The `limits` section value. */
export interface LimitsValue { tokens: TokenStatus[]; githubRate: RateLimit | null }

/** Days before a token's expiry at which the dashboard starts warning. */
export const TOKEN_WARN_DAYS = 14;

/** One budgeted request that keeps the response headers (`jsonRequest` drops them). */
async function rawGet(fetcher: Fetcher, budget: Budget, url: string, token: string): Promise<{ status: number; headers: Headers; body: Record<string, unknown> | null }> {
  budget.take();
  const response = await fetcher(url, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json", "User-Agent": "GemsForge-Owner-Dashboard" } });
  const body = await response.json().catch(() => null) as Record<string, unknown> | null;
  return { status: response.status, headers: response.headers, body };
}

/** GitHub's token expiry header ("2026-12-31 00:00:00 UTC") as ISO, or null when GitHub sends none (classic tokens with no expiry). */
export function githubExpiry(header: string | null): string | null {
  if (!header) return null;
  const parsed = Date.parse(header.replace(" UTC", "Z").replace(" ", "T"));
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
}

/** A numeric response header, or null when missing or not a number. */
const headerNum = (value: string | null) => (value && /^\d+$/.test(value.trim()) ? Number(value) : null);

/**
 * Reads the two token checks the providers offer (#359), two requests in all:
 * Cloudflare's `/user/tokens/verify` (status and `expires_on`, when the token
 * has an expiry) and GitHub's `/rate_limit` (core limit, and the
 * `github-authentication-token-expiration` header fine-grained tokens carry).
 * `/rate_limit` doesn't count against the limit. Never throws: a failed check
 * becomes a `refused` or `unknown` row so the panel can say what to fix.
 */
export async function loadLimits(fetcher: Fetcher, budget: Budget, env: SourceEnv, githubOwner: string): Promise<LimitsValue> {
  const tokens: TokenStatus[] = [];
  let githubRate: RateLimit | null = null;

  if (env.CLOUDFLARE_TOKEN) {
    try {
      const { status, body } = await rawGet(fetcher, budget, "https://api.cloudflare.com/client/v4/user/tokens/verify", env.CLOUDFLARE_TOKEN);
      const result = field(body, "result");
      const expires = str(field(result, "expires_on"));
      if (status >= 200 && status < 300 && str(field(result, "status")) === "active") {
        tokens.push({ service: "Cloudflare", setting: "CLOUDFLARE_TOKEN", status: "active", expiresOn: Number.isNaN(Date.parse(expires)) ? null : new Date(expires).toISOString(), note: null });
      } else if (status === 401 || status === 403 || str(field(result, "status"))) {
        // Account-owned tokens can't use the user endpoint; that isn't a refusal of the dashboard's reads.
        tokens.push({ service: "Cloudflare", setting: "CLOUDFLARE_TOKEN", status: "unknown", expiresOn: null, note: "Cloudflare didn’t report this token’s expiry." });
      } else tokens.push({ service: "Cloudflare", setting: "CLOUDFLARE_TOKEN", status: "unknown", expiresOn: null, note: `Token check returned HTTP ${status}.` });
    } catch {
      tokens.push({ service: "Cloudflare", setting: "CLOUDFLARE_TOKEN", status: "unknown", expiresOn: null, note: "Token check couldn’t run this time." });
    }
  }

  const github = githubToken(env, githubOwner);
  if (github) {
    try {
      const { status, headers, body } = await rawGet(fetcher, budget, "https://api.github.com/rate_limit", github);
      const throttled = status === 429 || (status === 403 && headers.get("x-ratelimit-remaining") === "0");
      const reset = headerNum(headers.get("x-ratelimit-reset"));
      // Only a successful probe proves the token works (QA on #379); throttling or an outage is "unknown", never "active".
      if (status >= 200 && status < 300) {
        const core = field(field(body, "resources"), "core");
        const limit = num(field(core, "limit"));
        const remaining = num(field(core, "remaining"));
        const coreReset = num(field(core, "reset"));
        if (limit !== null && remaining !== null) githubRate = { limit, remaining, resetAt: coreReset === null ? null : new Date(coreReset * 1000).toISOString() };
        tokens.push({ service: "GitHub", setting: "GITHUB_TOKEN", status: "active", expiresOn: githubExpiry(headers.get("github-authentication-token-expiration")), note: null });
      } else if (throttled) {
        const limit = headerNum(headers.get("x-ratelimit-limit"));
        if (limit !== null) githubRate = { limit, remaining: 0, resetAt: reset === null ? null : new Date(reset * 1000).toISOString() };
        tokens.push({ service: "GitHub", setting: "GITHUB_TOKEN", status: "unknown", expiresOn: null, note: `GitHub is throttling the token (HTTP ${status}), so it couldn’t be checked; it is checked again on the next refresh.` });
      } else if (status === 401 || status === 403) {
        tokens.push({ service: "GitHub", setting: "GITHUB_TOKEN", status: "refused", expiresOn: null, note: status === 401 ? "GitHub refused the token: it expired or was revoked." : "GitHub refused the token (HTTP 403): it is blocked or lacks access." });
      } else {
        tokens.push({ service: "GitHub", setting: "GITHUB_TOKEN", status: "unknown", expiresOn: null, note: `GitHub’s token check was unavailable (HTTP ${status}); it is checked again on the next refresh.` });
      }
    } catch {
      tokens.push({ service: "GitHub", setting: "GITHUB_TOKEN", status: "unknown", expiresOn: null, note: "Token check couldn’t run this time." });
    }
  }
  return { tokens, githubRate };
}

/** A source the last refresh was refused by, with the setting or permission that fixes it (#359). */
export interface RefusedSource { source: string; fix: string; since: string | null }

/** The setting that fixes each section's access, by the tool it reads. Names only, never values. */
const ACCESS_FIX: Partial<Record<SectionName, { source: string; fix: string }>> = {
  projects: { source: "Notion projects", fix: "NOTION_TOKEN: share the projects list with the dashboard’s Notion integration." },
  tasks: { source: "Notion tasks", fix: "NOTION_TOKEN: share each task database with the dashboard’s Notion integration." },
  goals: { source: "Notion goals", fix: "NOTION_TOKEN: share the goals board with the dashboard’s Notion integration." },
  notionPages: { source: "Notion pages", fix: "NOTION_TOKEN: check the integration still has access to your pages." },
  calendar: { source: "Google Calendar", fix: "GOOGLE_REFRESH_TOKEN: run the Google consent helper again (scripts/google-consent.mjs)." },
  mail: { source: "Gmail", fix: "GOOGLE_REFRESH_TOKEN: run the Google consent helper again (scripts/google-consent.mjs)." },
  documents: { source: "Work folders", fix: "GOOGLE_REFRESH_TOKEN: run the Google consent helper again, or share the folder with your Google account." },
  drive: { source: "Google Drive", fix: "GOOGLE_REFRESH_TOKEN: run the Google consent helper again (scripts/google-consent.mjs)." },
  recaps: { source: "Recaps (Gmail)", fix: "GOOGLE_REFRESH_TOKEN: run the Google consent helper again (scripts/google-consent.mjs)." },
  devtime: { source: "Hours (Time Log)", fix: "GOOGLE_REFRESH_TOKEN: run the consent helper again, or share the Time Log Sheet with your Google account." },
  timeLog: { source: "Time Log", fix: "GOOGLE_REFRESH_TOKEN: run the consent helper again, or share the Time Log Sheet with your Google account." },
  cloudflare: { source: "Cloudflare site health", fix: "CLOUDFLARE_TOKEN: needs Workers Scripts Read and Account Analytics Read on each account." },
  hosted: { source: "Cloudflare hosted projects", fix: "CLOUDFLARE_TOKEN: needs Workers Scripts Read and Pages Read on each account." },
  ownerWaits: { source: "GitHub (waiting on you)", fix: "GITHUB_TOKEN (or GITHUB_TOKEN_<OWNER>): needs read access to issues and pull requests." },
  docHealth: { source: "Doc Catalog", fix: "NOTION_TOKEN: share the Doc Catalog with the dashboard’s Notion integration." },
  releaseGap: { source: "GitHub (release gap)", fix: "GITHUB_TOKEN (or GITHUB_TOKEN_<OWNER>): needs read access to each mapped repository." },
  projectDelivery: { source: "GitHub project details", fix: "GITHUB_TOKEN (or GITHUB_TOKEN_<OWNER>): needs read access to each mapped repository." },
  prsOpened: { source: "GitHub (PRs opened)", fix: "GITHUB_TOKEN (or GITHUB_TOKEN_<OWNER>): needs read access to pull requests in each mapped repository." },
  rulesProof: { source: "GitHub (rules proof)", fix: "GITHUB_TOKEN (or GITHUB_TOKEN_<OWNER>): needs read access to pull requests in each owner's repositories." },
  sharedSkills: { source: "GitHub (platform skills)", fix: "GITHUB_TOKEN (or GITHUB_TOKEN_GEMSFORGE): needs read access to GemsForge/platform." },
  uiComponents: { source: "GitHub (UI components)", fix: "GITHUB_TOKEN (or GITHUB_TOKEN_GEMSFORGE): needs read access to GemsForge/ui." },
  appsScript: { source: "Google Drive (Apps Script)", fix: "GOOGLE_REFRESH_TOKEN: run the Google consent helper again (scripts/google-consent.mjs); the grant needs drive.metadata.readonly." },
  rawSecrets: { source: "Google Drive (secrets scan)", fix: "GOOGLE_REFRESH_TOKEN: run the Google consent helper again (scripts/google-consent.mjs); the grant needs drive.metadata.readonly." },
  driveCleanup: { source: "Google Drive (My Drive root)", fix: "GOOGLE_REFRESH_TOKEN: run the Google consent helper again (scripts/google-consent.mjs); the grant needs drive.metadata.readonly." },
  mailLabels: { source: "Gmail (labels)", fix: "GOOGLE_REFRESH_TOKEN: run the Google consent helper again (scripts/google-consent.mjs); the grant needs gmail.metadata." },
  inboxThreads: { source: "Gmail (inbox sample)", fix: "GOOGLE_REFRESH_TOKEN: run the Google consent helper again (scripts/google-consent.mjs); the grant needs gmail.metadata." },
  renewals: { source: "Configuration Sheet (Renewals)", fix: "GOOGLE_REFRESH_TOKEN: run the Google consent helper again (scripts/google-consent.mjs), or share the configuration Sheet (DASHBOARD_CONFIG_SHEET_ID) with your Google account; the grant needs spreadsheets.readonly." },
  booking: { source: "Configuration Sheet (Booking)", fix: "GOOGLE_REFRESH_TOKEN: run the Google consent helper again (scripts/google-consent.mjs), or share the configuration Sheet (DASHBOARD_CONFIG_SHEET_ID) with your Google account; the grant needs spreadsheets.readonly." },
  scriptProperties: { source: "Configuration Sheet (ScriptProperties)", fix: "GOOGLE_REFRESH_TOKEN: run the Google consent helper again (scripts/google-consent.mjs), or share the configuration Sheet (DASHBOARD_CONFIG_SHEET_ID) with your Google account; the grant needs spreadsheets.readonly." },
  mailVolume: { source: "Gmail (mail volume)", fix: "GOOGLE_REFRESH_TOKEN: run the Google consent helper again (scripts/google-consent.mjs); the grant needs gmail.metadata." },
  agentSchedules: { source: "GitHub (agent schedules)", fix: "GITHUB_TOKEN (or GITHUB_TOKEN_GEMSFORGE): needs read access to GemsForge/platform." },
  notebooks: { source: "Configuration Sheet (Notebooks)", fix: "GOOGLE_REFRESH_TOKEN: run the Google consent helper again (scripts/google-consent.mjs), or share the configuration Sheet (DASHBOARD_CONFIG_SHEET_ID) with your Google account; the grant needs spreadsheets.readonly." },
};

/** An error that means access was refused or a credential is missing, not a passing outage. */
export const isAccessError = (error: string) => /\b(?:HTTP|status|code)\s*:?\s*40[13]\b|\b40[13] (?:Unauthorized|Forbidden)\b|refused|expired or was revoked|token is not configured|is not set up|inaccessible/i.test(error);

/** The setting to fix when this section's access is refused, or undefined for sections without one (#470 chain breaks). */
export const accessFix = (name: SectionName): { source: string; fix: string } | undefined => ACCESS_FIX[name];

/** The lists one read of the configuration Sheet fills (#510), by section, as the Sheet names their tabs. */
export const SHEET_LISTS: Partial<Record<SectionName, string>> = { renewals: "Renewals", booking: "Booking", notebooks: "Notebooks", scriptProperties: "ScriptProperties" };

/**
 * One configuration Sheet read fills every Sheet list (#510), so one failure is one row, not one
 * per list (#522). Rows for those sections whose `same` key matches merge into the first, which
 * gains each list's tab name in `lists`; every other row passes through with no lists.
 */
export function mergeSheetLists<T extends { name: SectionName }>(rows: readonly T[], same: (row: T) => string): (T & { lists: string[] })[] {
  const out: (T & { lists: string[] })[] = [];
  for (const row of rows) {
    const tab = SHEET_LISTS[row.name];
    const into = tab ? out.find((other) => other.lists.length && same(other) === same(row)) : undefined;
    if (into) into.lists.push(tab!);
    else out.push({ ...row, lists: tab ? [tab] : [] });
  }
  return out;
}

/** A merged row's name: "Configuration Sheet (Renewals, Booking, Notebooks)"; a single list keeps its own name. */
export const sheetListsName = (name: string, lists: readonly string[]) => lists.length > 1 ? `Configuration Sheet (${lists.join(", ")})` : name;

/**
 * Every source the last refresh was refused by (#359): sections whose error is
 * an access error, Cloudflare accounts Hosted projects couldn't read, GitHub
 * repositories the token can't read, and a refused token check. Each names the
 * setting or permission to fix. Sections never set up are left to their panels.
 */
export function refusedSources(snapshot: DashboardSnapshot | null): RefusedSource[] {
  const refused: (RefusedSource & { name: SectionName })[] = [];
  for (const [name, fix] of Object.entries(ACCESS_FIX) as [SectionName, { source: string; fix: string }][]) {
    const part = section(snapshot, name);
    if (!snapshot?.sections[name] || notSetUp(part) || !part.error || !isAccessError(part.error)) continue;
    refused.push({ name, ...fix, since: part.updatedAt });
  }
  const rows: RefusedSource[] = mergeSheetLists(refused, (row) => row.fix).map(({ source, fix, since, lists }) => ({ source: sheetListsName(source, lists), fix, since }));
  const hosted = section(snapshot, "hosted");
  for (const account of list(field(hosted.value, "accountErrors"))) {
    const label = str(account.label);
    rows.push({ source: label.includes(".") ? `Cloudflare account behind ${label}` : `Cloudflare account “${label}”`, fix: "CLOUDFLARE_TOKEN: add Workers Scripts Read and Pages Read on that account.", since: hosted.updatedAt });
  }
  for (const project of list(field(section(snapshot, "projects").value, "projects"))) {
    if (/not readable by the dashboard token/i.test(str(project.deliveryStatus)) && str(project.repository)) {
      rows.push({ source: `GitHub ${str(project.repository)}`, fix: "GITHUB_TOKEN (or GITHUB_TOKEN_<OWNER>): give it read access to this repository.", since: section(snapshot, "projects").updatedAt });
    }
  }
  for (const token of list(field(section(snapshot, "limits").value, "tokens"))) {
    if (token.status === "refused") rows.push({ source: `${str(token.service)} token`, fix: `${str(token.setting)}: ${str(token.note) || "create a new token and save it as this Worker secret."}`, since: section(snapshot, "limits").updatedAt });
  }
  return rows;
}

/** One token line in the panel: its expiry in words, and whether it needs the owner soon. */
export interface TokenLine { service: string; setting: string; text: string; tone: "" | "warn" | "bad" | "quiet" }

/**
 * Token expiry lines (#359). "Expires Jan 2 (in 20 days)" when the provider
 * reports a date, Needs you within {@link TOKEN_WARN_DAYS} days, Broken once
 * expired; "No expiry reported" otherwise, never a guessed date.
 */
export function tokenLines(snapshot: DashboardSnapshot | null, now: Date): TokenLine[] {
  return list(field(section(snapshot, "limits").value, "tokens")).map((token) => {
    const base = { service: str(token.service), setting: str(token.setting) };
    if (token.status === "refused") return { ...base, text: "Refused", tone: "bad" as const };
    const at = Date.parse(str(token.expiresOn));
    if (Number.isNaN(at)) return { ...base, text: str(token.note) || "No expiry reported", tone: "quiet" as const };
    const days = Math.ceil((at - now.getTime()) / DAY_MS);
    if (days <= 0) return { ...base, text: `Expired ${dateText(token.expiresOn)}`, tone: "bad" as const };
    return { ...base, text: `Expires ${dateText(str(token.expiresOn).slice(0, 10))} (in ${days} ${days === 1 ? "day" : "days"})`, tone: days <= TOKEN_WARN_DAYS ? "warn" as const : "" as const };
  });
}

/** "4,812 of 5,000 left", with Needs you under 10% left. Null when not read. */
export function rateLine(snapshot: DashboardSnapshot | null): { text: string; tone: "" | "warn" } | null {
  const rate = field(section(snapshot, "limits").value, "githubRate");
  const limit = num(field(rate, "limit"));
  const remaining = num(field(rate, "remaining"));
  if (limit === null || remaining === null) return null;
  return { text: `${remaining.toLocaleString("en-US")} of ${limit.toLocaleString("en-US")} requests left this hour`, tone: remaining < limit * 0.1 ? "warn" : "" };
}

/** Worker request usage for each mapped site; missing analytics is never presented as zero. */
export function siteRequestLines(snapshot: DashboardSnapshot | null): { hostname: string; text: string; measured: boolean }[] {
  return list(field(section(snapshot, "cloudflare").value, "sites")).map((site) => {
    const hostname = str(site.hostname);
    const requests = num(site.requests);
    const worker = str(site.worker);
    return {
      hostname,
      text: !worker ? "Uptime only · request usage unavailable"
        : requests === null ? "Worker request usage unavailable"
          : `${requests.toLocaleString("en-US")} ${requests === 1 ? "request" : "requests"} in 24 h`,
      measured: Boolean(worker) && requests !== null,
    };
  }).filter((line) => line.hostname);
}

/** Limits and access view: account crons, per-site requests, GitHub rate, token states and its status chip. */
export interface LimitsView { crons: CronLine[]; atLimit: number; rate: ReturnType<typeof rateLine>; sites: ReturnType<typeof siteRequestLines>; tokens: TokenLine[]; refused: RefusedSource[]; summary: string; tone: "" | "warn" | "bad" }

/** Builds Limits from saved Cloudflare site analytics and crons plus the workspace token and GitHub checks. */
export function limitsView(snapshot: DashboardSnapshot | null, now: Date): LimitsView {
  const crons = cronLines(section(snapshot, "cloudflare"));
  const atLimit = crons.filter((line) => line.tone === "bad").length;
  const tokens = tokenLines(snapshot, now);
  const refused = refusedSources(snapshot);
  const expiring = tokens.filter((line) => line.tone === "warn" || line.tone === "bad").length;
  const rate = rateLine(snapshot);
  const sites = siteRequestLines(snapshot);
  // The chip names the most urgent problem only, so it stays short beside the title on a phone; the panel lists the rest.
  const issues = refused.length + atLimit + expiring;
  const first = refused.length ? `${refused.length} refused` : atLimit ? "Crons at limit" : expiring ? "Token expiring" : "";
  return { crons, atLimit, rate, sites, tokens, refused, summary: !first ? "Within limits" : issues > (refused.length || 1) ? `${first} · ${issues - (refused.length || 1)} more` : first, tone: refused.length ? "bad" : atLimit || expiring || rate?.tone ? "warn" : "" };
}

/** Today item for Limits and access (#359): one Needs-you line, or none when everything is within limits. */
export function limitsTodayItem(view: LimitsView): TodayItem | null {
  const parts = [view.refused.length ? `${view.refused.length} ${view.refused.length === 1 ? "source" : "sources"} refused` : "", view.atLimit ? "crons at the limit" : "",
    view.tokens.some((line) => line.tone === "warn" || line.tone === "bad") ? "a token expires soon" : ""].filter(Boolean);
  if (!parts.length) return null;
  return { text: `Limits and access: ${parts.join(" · ")}`.slice(0, DASHBOARD_LIMITS.errorLength), tone: "warn", url: "#dash-limits-heading" };
}

/* ---------- Waiting on you (#358) ---------- */

/** What a waiting item needs from the owner, most urgent kind first. */
export type WaitKind = "release" | "review" | "decision";
/** One merge, approval or decision waiting on the owner. */
export interface OwnerWait { kind: WaitKind; repo: string; number: number; title: string; url: string; need: string }
/** The `ownerWaits` section value. `owners` are the GitHub owners searched. */
export interface OwnerWaitsValue { items: OwnerWait[]; owners: string[]; sourceUrl: string }

/** Order and words for each kind of waiting item. */
export const WAIT_KINDS: Record<WaitKind, { label: string; need: string }> = {
  release: { label: "Release to approve", need: "Approve and merge the release" },
  review: { label: "Review requested", need: "Your review is requested" },
  decision: { label: "Decision needed", need: "A decision is needed" },
};

/**
 * The first `Decision needed:` line of an issue body that asks for something,
 * without its label and Markdown, cut to 120 characters. "Decision needed:
 * none" and lines that only mention the phrase don't count. Null when none.
 */
export function decisionLine(body: string): string | null {
  for (const match of body.matchAll(/Decision needed\**\s*:\s*\**\s*(.+)/gi)) {
    const text = match[1].replace(/[*_`]/g, "").replace(/\s+/g, " ").trim();
    if (!text || /^(none|n\/a|no\b)/i.test(text)) continue;
    return text.length > 120 ? `${text.slice(0, 119).trimEnd()}…` : text;
  }
  return null;
}

/**
 * A release PR title by the GemsForge convention (`standards/git-and-release.md`):
 * `chore(<scope>): <KEY>-<issue> release staging to main` (for example
 * `chore(ci): PORT-505 release staging to main`), or the older `#<issue>` form. "release"
 * must follow the issue reference directly, so a staging chore such as
 * `chore(ci): #42 update release documentation` is not a release (QA on #380, #470).
 */
export const isReleaseTitle = (title: string) => /^chore(\([^)]*\))?:\s*(?:#|[A-Z][A-Z0-9]*-)\d+\s+release\b/i.test(title.trim());
/** Production branches a release PR targets; a release search runs once per branch, so a PR into staging never asks for production approval. */
const RELEASE_BASES = ["main", "master"] as const;

/**
 * Searches GitHub for what waits on the owner (#358), four searches per
 * repository owner with that owner's token: open PRs requesting the token
 * user's review, open release PRs into main and into master (by title
 * convention and target branch), and open issues with a `Decision needed:`
 * line. A PR found twice is listed once, under its most urgent kind. One
 * owner's failed search fails the section, so a partial list is never shown
 * as complete.
 */
export async function loadOwnerWaits(fetcher: Fetcher, budget: Budget, env: SourceEnv, owners: string[]): Promise<OwnerWaitsValue> {
  const found = new Map<string, OwnerWait>();
  const rank = (kind: WaitKind) => Object.keys(WAIT_KINDS).indexOf(kind);
  for (const owner of owners) {
    const token = githubToken(env, owner);
    const searches: { kind: WaitKind; q: string }[] = [
      ...RELEASE_BASES.map((base) => ({ kind: "release" as const, q: `is:pr is:open archived:false draft:false user:${owner} base:${base} release in:title` })),
      { kind: "review", q: `is:pr is:open archived:false user:${owner} review-requested:@me` },
      { kind: "decision", q: `is:issue is:open archived:false user:${owner} "Decision needed" in:body` },
    ];
    for (const { kind, q } of searches) {
      const result = await jsonRequest(fetcher, budget, `https://api.github.com/search/issues?${new URLSearchParams({ q, per_page: "30" })}`, token);
      for (const item of list(result.items)) {
        const url = str(item.html_url);
        const title = str(item.title);
        if (!url.startsWith("https://github.com/")) continue;
        if (kind === "release" && !isReleaseTitle(title)) continue;
        const need = kind === "decision" ? decisionLine(str(item.body)) : WAIT_KINDS[kind].need;
        if (!need) continue;
        const prior = found.get(url);
        if (prior && rank(prior.kind) <= rank(kind)) continue;
        found.set(url, { kind, repo: str(item.repository_url).split("/").slice(-2).join("/"), number: num(item.number) ?? 0, title: title.slice(0, 160), url, need });
      }
    }
  }
  const items = [...found.values()].sort((a, b) => rank(a.kind) - rank(b.kind) || a.repo.localeCompare(b.repo) || a.number - b.number);
  return { items, owners, sourceUrl: "https://github.com/pulls/review-requested" };
}

/** Waiting items grouped by kind (#358), in the order release, review, decision; project pages and the Release lanes card read them (#470). */
export function ownerWaitGroups(snapshot: DashboardSnapshot | null): { kind: WaitKind; label: string; items: OwnerWait[] }[] {
  const items = list(field(section(snapshot, "ownerWaits").value, "items")).map((row) => ({
    kind: (Object.hasOwn(WAIT_KINDS, str(row.kind)) ? str(row.kind) : "review") as WaitKind, repo: str(row.repo), number: num(row.number) ?? 0, title: str(row.title), url: str(row.url), need: str(row.need),
  })).filter((row) => row.url.startsWith("https://github.com/"));
  return (Object.keys(WAIT_KINDS) as WaitKind[]).map((kind) => ({ kind, label: WAIT_KINDS[kind].label, items: items.filter((row) => row.kind === kind) })).filter((group) => group.items.length);
}

/** Today item for Waiting on you (#358): the count when above zero, linked to the panel. */
export function ownerWaitsTodayItem(snapshot: DashboardSnapshot | null): TodayItem | null {
  const part = section(snapshot, "ownerWaits");
  if (part.error || part.value === null) return null;
  const waits = ownerWaitGroups(snapshot).flatMap((group) => group.items);
  const count = waits.length;
  // #470: the dashboard has no Waiting on you panel any more, so the item opens the one waiting item, or GitHub's list.
  const url = count === 1 ? waits[0].url : safeUrl(field(part.value, "sourceUrl"));
  return count ? { text: `${count} ${count === 1 ? "approval or decision waits" : "approvals and decisions wait"} on you in GitHub`, tone: "warn", url } : null;
}

/* ---------- Release gap (#357) ---------- */

/** A story PR merged to `staging` but not yet on the production branch. */
export interface GapStory { number: number; title: string; url: string }
/** One repository's release gap: commits and story PRs on `staging` not on `production`. */
/** One repository's gap; `readAt` is when it was last read, so the next refresh can start with the oldest (QA on #381). */
export interface RepoGap { repo: string; production: string; ahead: number; stories: GapStory[]; compareUrl: string; readAt?: string }
/** The `releaseGap` section value. `skipped` names repositories left out and why (no `staging`, unreadable). */
export interface ReleaseGapValue { repos: RepoGap[]; skipped: { repo: string; reason: string; readAt?: string }[] }

/** Story PRs listed per repository; the commit count still counts them all. */
export const GAP_STORY_LIMIT = 10;

const gapQuery = `query($owner:String!,$name:String!){
  repository(owner:$owner,name:$name){
    staging:ref(qualifiedName:"refs/heads/staging"){name}
    main:ref(qualifiedName:"refs/heads/main"){name compare(headRef:"staging"){aheadBy commits(last:50){nodes{messageHeadline messageBody}}}}
    master:ref(qualifiedName:"refs/heads/master"){name compare(headRef:"staging"){aheadBy commits(last:50){nodes{messageHeadline messageBody}}}}
  }
}`;

/**
 * The story PR a commit on `staging` stands for (#357): a merge commit
 * ("Merge pull request #12 from owner/feat/11-x", title in the body) or a
 * squash merge ("feat(ui): #11 add x (#12)"). Merges of a release branch
 * (either naming, see `RELEASE_BRANCH`) or a production branch back into
 * `staging` are not stories. Null otherwise.
 */
export function gapStory(repo: string, headline: string, body: string): GapStory | null {
  const merge = /^Merge pull request #(\d+) from [^/\s]+\/(\S+)/.exec(headline);
  if (merge) {
    if (RELEASE_BRANCH.test(merge[2]) || /^(main|master|staging)$/.test(merge[2])) return null;
    const title = body.split("\n")[0].trim() || merge[2];
    return { number: Number(merge[1]), title: title.slice(0, 160), url: `https://github.com/${repo}/pull/${merge[1]}` };
  }
  const squash = /^(.+?)\s*\(#(\d+)\)$/.exec(headline);
  if (squash && !/\brelease\b/i.test(squash[1])) return { number: Number(squash[2]), title: squash[1].slice(0, 160), url: `https://github.com/${repo}/pull/${squash[2]}` };
  return null;
}

/**
 * Reads what is on `staging` but not yet live (#357), one GitHub GraphQL
 * request per repository so one unreadable repository can't hide the rest.
 * The production branch is `main` or `master` (`main` when both exist). A
 * repository without `staging` or a production branch is skipped without an
 * error; one the token can't read is skipped and named.
 *
 * Rotation (QA on #381): repositories are read oldest first, using each one's
 * `readAt` in the previous value (`prior`), never-read ones before all. When
 * the run's budget is spent, a repository read before keeps its last result
 * (and its old `readAt`, so it goes first next time); only one never read is
 * named "Waiting for the next refresh". So every repository is revisited
 * within a few refreshes without raising the budget.
 */
export async function loadReleaseGap(fetcher: Fetcher, budget: Budget, env: SourceEnv, repos: string[], prior: unknown = null, now = new Date()): Promise<ReleaseGapValue> {
  const value: ReleaseGapValue = { repos: [], skipped: [] };
  const at = now.toISOString();
  // The previous result per repository: a gap row, or a skip with its reason (a pending "Waiting" carries nothing).
  const last = new Map<string, { row?: RepoGap; skip?: { repo: string; reason: string; readAt?: string }; readAt: string }>();
  for (const row of list(field(prior, "repos"))) if (str(row.repo)) last.set(str(row.repo), { row: row as unknown as RepoGap, readAt: str(row.readAt) });
  for (const row of list(field(prior, "skipped"))) if (str(row.repo) && str(row.readAt)) last.set(str(row.repo), { skip: { repo: str(row.repo), reason: str(row.reason), readAt: str(row.readAt) }, readAt: str(row.readAt) });
  const order = [...new Set(repos)].map((repo, index) => ({ repo, index, readAt: last.get(repo)?.readAt ?? "" }))
    .sort((a, b) => a.readAt.localeCompare(b.readAt) || a.index - b.index).map((entry) => entry.repo);
  for (const repo of order) {
    const [owner, name] = repo.split("/");
    if (!owner || !name) continue;
    if (budget.used >= budget.max) {
      const kept = last.get(repo);
      if (kept?.row) value.repos.push(kept.row);
      else if (kept?.skip) value.skipped.push(kept.skip);
      else value.skipped.push({ repo, reason: "Waiting for the next refresh" });
      continue;
    }
    let row: unknown;
    try {
      const result = await jsonRequest(fetcher, budget, "https://api.github.com/graphql", githubToken(env, owner), { method: "POST", body: { query: gapQuery, variables: { owner, name } } });
      row = field(result.data, "repository");
    } catch {
      value.skipped.push({ repo, reason: "Not readable by the dashboard token", readAt: at });
      continue;
    }
    if (!row) { value.skipped.push({ repo, reason: "Not readable by the dashboard token", readAt: at }); continue; }
    if (!field(row, "staging")) { value.skipped.push({ repo, reason: "No staging branch", readAt: at }); continue; }
    const production = field(row, "main") ? "main" : field(row, "master") ? "master" : "";
    if (!production) { value.skipped.push({ repo, reason: "No main or master branch", readAt: at }); continue; }
    const compare = field(field(row, production), "compare");
    const ahead = num(field(compare, "aheadBy")) ?? 0;
    const stories = list(field(field(compare, "commits"), "nodes"))
      .map((commit) => gapStory(repo, str(commit.messageHeadline), str(commit.messageBody)))
      .filter((story): story is GapStory => Boolean(story))
      .reverse()
      .filter((story, index, all) => all.findIndex((other) => other.number === story.number) === index);
    value.repos.push({ repo, production, ahead, stories: stories.slice(0, GAP_STORY_LIMIT), compareUrl: `https://github.com/${repo}/compare/${production}...staging`, readAt: at });
  }
  return value;
}

/** The Release gap panel's rows (#357): repositories with something waiting first, most commits first. */
export function releaseGapRows(snapshot: DashboardSnapshot | null): { rows: RepoGap[]; waiting: number; skipped: { repo: string; reason: string }[] } {
  const value = section(snapshot, "releaseGap").value;
  const rows = list(field(value, "repos")).map((row) => ({
    repo: str(row.repo), production: str(row.production), ahead: num(row.ahead) ?? 0, compareUrl: str(row.compareUrl),
    stories: list(row.stories).map((story) => ({ number: num(story.number) ?? 0, title: str(story.title), url: str(story.url) })).filter((story) => story.url.startsWith("https://github.com/")),
  })).filter((row) => row.repo && row.compareUrl.startsWith("https://github.com/")).sort((a, b) => b.ahead - a.ahead || a.repo.localeCompare(b.repo));
  const skipped = list(field(value, "skipped")).map((row) => ({ repo: str(row.repo), reason: str(row.reason) })).filter((row) => row.repo);
  return { rows, waiting: rows.filter((row) => row.ahead > 0).length, skipped };
}

/* ---------- Stale data (#360) ---------- */

/** Default stale threshold when no `freshness` section has been saved yet; matches `DEFAULT_STALE_DAYS`. */
const STALE_DAYS_FALLBACK = 3;

/** One checked source and how old its newest data is. `section` is the panel it belongs to, for the panel warning. */
/**
 * One watched source's age (#360). `measured` is false when the snapshot has no
 * newest-data time for it yet (saved before the QA fix, or an empty source): it
 * is then neither fresh nor stale, never judged by the fetch time.
 */
export interface SourceAge { id: "timeLog" | "tasks" | "projects" | "goals" | "calendar" | "github"; label: string; section: SectionName; at: string; days: number; stale: boolean; measured: boolean }

/** Calendar days in the owner's time zone between a time (or a `YYYY-MM-DD` day) and now: yesterday is 1. */
function daysSince(at: string, now: Date): number | null {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(at) ? at : Number.isNaN(Date.parse(at)) ? "" : dayKey(new Date(at));
  if (!day) return null;
  return Math.max(0, Math.round((Date.parse(`${dayKey(now)}T12:00:00Z`) - Date.parse(`${day}T12:00:00Z`)) / DAY_MS));
}

/**
 * How old each watched source is (#360): the Time Log's newest logged day,
 * the newest edit in Notion tasks, projects and goals, the newest change to a
 * Google Calendar event (each section's `newestAt`), and when GitHub last
 * answered (its last successful read, per the Plan). The fetch time is never
 * used as the data's age (QA on #382): a loaded section without `newestAt` is
 * listed as not measured. A source is stale at `StaleDays` (default 3) or more
 * days. A source that never loaded is left out: its panel already says "Not set up".
 */
export function sourceAges(snapshot: DashboardSnapshot | null, now: Date): { threshold: number; sources: SourceAge[] } {
  const freshness = section(snapshot, "freshness").value;
  const threshold = num(field(freshness, "staleDays")) ?? STALE_DAYS_FALLBACK;
  const newestOf = (name: SectionName) => str(field(section(snapshot, name).value, "newestAt"));
  const checks: { id: SourceAge["id"]; label: string; section: SectionName; at: string }[] = [
    { id: "timeLog", label: "Time Log (newest logged day)", section: "devtime", at: str(field(section(snapshot, "timeLog").value, "lastLogged")) },
    { id: "tasks", label: "Notion tasks", section: "tasks", at: newestOf("tasks") },
    { id: "projects", label: "Notion projects", section: "projects", at: newestOf("projects") },
    { id: "goals", label: "Notion goals", section: "goals", at: newestOf("goals") },
    { id: "calendar", label: "Google Calendar", section: "calendar", at: newestOf("calendar") },
    { id: "github", label: "GitHub", section: "activity", at: str(field(freshness, "githubReadAt")) },
  ];
  // #482: Notion tasks with no enabled source has no data to age, so it is left out rather than listed as unmeasured.
  const taskSourceNames = field(section(snapshot, "tasks").value, "sources");
  const noTaskSources = Array.isArray(taskSourceNames) && taskSourceNames.length === 0;
  const sources = checks.filter((check) => !(check.id === "tasks" && noTaskSources)).flatMap((check) => {
    const days = check.at ? daysSince(check.at, now) : null;
    if (days !== null) return [{ ...check, days, stale: days >= threshold, measured: true }];
    // Loaded but no newest-data time: say so rather than call it fresh.
    const loaded = check.id !== "timeLog" && check.id !== "github" && section(snapshot, check.section).value !== null;
    return loaded ? [{ ...check, at: "", days: 0, stale: false, measured: false }] : [];
  });
  return { threshold, sources };
}

/** The warning a stale panel shows (#360): "Stale: newest data Dec 9 (4 days ago)"; GitHub says "last read". */
export const staleText = (source: SourceAge) => `Stale: ${source.id === "github" ? "last read" : "newest data"} ${dateText(source.at)} (${source.days} ${source.days === 1 ? "day" : "days"} ago)`;

/** Today item for Stale data (#360): the stale sources by name, linked to the panel. */
export function staleTodayItem(ages: ReturnType<typeof sourceAges>): TodayItem | null {
  const stale = ages.sources.filter((source) => source.stale);
  if (!stale.length) return null;
  const names = stale.map((source) => source.label.replace(/ \(.*\)$/, ""));
  return { text: stale.length === 1 ? `${names[0]} is stale` : `${stale.length} sources are stale: ${names.join(", ")}`, tone: "warn", url: "#dash-stale-heading" };
}

/* ---------- Client dates (#361) ---------- */

/** How far ahead client dates are listed, in days. The calendar read covers the same window. */
export const CLIENT_DAYS_AHEAD = 30;
/** Client dates this close (in days) are flagged "Soon". */
export const CLIENT_SOON_DAYS = 3;

/** A client handoff or deadline as the snapshot keeps it: client name, a keyword and the date only, never the title. */
export interface ClientDate { client: string; what: string; at: string; source: "Calendar" | "Notion task" }
/** The `clientDates` section value. `configured` is false when the Settings tab has no `ClientNames` row. */
export interface ClientDatesValue { configured: boolean; items: ClientDate[] }

/** Keywords that say what a client date is, first match wins; anything else is a "Date". */
const CLIENT_WHAT: [RegExp, string][] = [
  [/hand[\s-]?off/i, "Handoff"], [/deliver/i, "Delivery"], [/deadline/i, "Deadline"], [/launch|go[\s-]?live/i, "Launch"],
  [/review/i, "Review"], [/\bdue\b/i, "Due"], [/meeting|call|check[\s-]?in|sync|kickoff/i, "Meeting"],
];

export { clientNames } from "./owner-dashboard-sources.ts";

/** The calendar marker that makes an event a client commitment (#361, QA): 🤝 in the title, like 💼 marks a milestone. */
export const CLIENT_MARKER = "\u{1F91D}";
/** Prep and holds are work toward a commitment, not the commitment itself, so they are never listed. */
const CLIENT_PREP = /\b(prep|prepare|preparing|hold|placeholder|internal|draft|tentative|block(?:ed)?\s+time)\b/i;

/** The parts of a Google Calendar event the client check reads; nothing here is stored. */
export interface CalendarEventFacts {
  title: string;
  /** Read only to find a `Client: <name>` line; never stored. */
  description?: string;
  /** Google's event status: confirmed, tentative or cancelled. */
  status?: string;
  /** The owner's own reply when the event has guests (accepted, tentative, declined, needsAction). */
  selfResponse?: string;
}

/**
 * Whether a calendar event is an intended client commitment and for whom (#361,
 * QA on #383). A name in a title is not enough: the event must be confirmed,
 * accepted by the owner when it has guests, not prep or a hold, and marked on
 * purpose, either with 🤝 in the title or with a `Client: <name>` line in its
 * description (for a booking with a generic title such as "Discovery call").
 * The client is the named one from that line, else a ClientNames match in the
 * title. Only the client, the keyword and nothing else leave this function.
 */
export function clientCommitment(event: CalendarEventFacts, names: string[]): { client: string; what: string } | null {
  if ((event.status ?? "confirmed") !== "confirmed") return null;
  if (event.selfResponse && event.selfResponse !== "accepted") return null;
  if (CLIENT_PREP.test(event.title)) return null;
  const line = /^\s*client\s*:\s*(.{2,60}?)\s*$/im.exec(event.description ?? "")?.[1] ?? "";
  if (!line && !event.title.includes(CLIENT_MARKER)) return null;
  const what = CLIENT_WHAT.find(([pattern]) => pattern.test(event.title))?.[1] ?? "Date";
  if (line) {
    const known = [...names].sort((a, b) => b.length - a.length).find((name) => name.toLowerCase() === line.toLowerCase());
    return { client: known ?? line, what };
  }
  return clientMatch(event.title, names);
}

/**
 * The client a title names and what the date is (#361), or null. Longer names
 * are tried first so "Capital Tax Pros" wins over "Capital Tax". Only the
 * client name and the keyword leave this function, never the title itself.
 */
export function clientMatch(title: string, names: string[]): { client: string; what: string } | null {
  const lower = title.toLowerCase();
  const client = [...names].sort((a, b) => b.length - a.length).find((name) => {
    const at = lower.indexOf(name.toLowerCase());
    return at !== -1 && !/[a-z0-9]/i.test(lower[at - 1] ?? "") && !/[a-z0-9]/i.test(lower[at + name.length] ?? "");
  });
  if (!client) return null;
  return { client, what: CLIENT_WHAT.find(([pattern]) => pattern.test(title))?.[1] ?? "Date" };
}

/**
 * Client dates (#361), composed on the workspace tick from saved data, with no
 * requests: the calendar's client commitments (`clientEvents`, marked on purpose
 * and already stripped to client, keyword and date, see {@link clientCommitment})
 * and Notion tasks due whose title names a client.
 * Past dates and dates beyond {@link CLIENT_DAYS_AHEAD} days are dropped.
 */
export function composeClientDates(snapshot: DashboardSnapshot | null, names: string[], now: Date): ClientDatesValue {
  const marked = list(field(section(snapshot, "calendar").value, "clientEvents"));
  // Set up by a ClientNames row, or by events already marked with a "Client:" line.
  if (!names.length && !marked.length) return { configured: false, items: [] };
  const today = dayKey(now);
  const last = dayKey(new Date(now.getTime() + CLIENT_DAYS_AHEAD * DAY_MS));
  const calendar = marked.map((row) => ({ client: str(row.client), what: str(row.what) || "Date", at: str(row.at), source: "Calendar" as const }));
  const taskValue = section(snapshot, "tasks").value;
  const tasks = (Array.isArray(field(taskValue, "dueTasks")) ? list(field(taskValue, "dueTasks")) : list(field(taskValue, "tasks"))).flatMap((task) => {
    const match = clientMatch(str(task.title), names);
    return match && str(task.due) ? [{ ...match, what: match.what === "Date" ? "Due" : match.what, at: str(task.due), source: "Notion task" as const }] : [];
  });
  const items = [...calendar, ...tasks].filter((row) => {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(row.at) ? row.at : Number.isNaN(Date.parse(row.at)) ? "" : dayKey(new Date(row.at));
    return row.client && day && day >= today && day <= last;
  }).sort((a, b) => Date.parse(a.at.length === 10 ? `${a.at}T12:00:00Z` : a.at) - Date.parse(b.at.length === 10 ? `${b.at}T12:00:00Z` : b.at));
  return { configured: true, items: items.slice(0, 20) };
}

/** One Client dates row as the panel shows it (#361): days left in words and whether it is soon. */
export interface ClientDateRow extends ClientDate { daysLeft: number; when: string; soon: boolean }

/** The panel's rows (#361), in date order, each with days left ("Today", "Tomorrow", "In 5 days"). */
export function clientDateRows(snapshot: DashboardSnapshot | null, now: Date): { configured: boolean; rows: ClientDateRow[] } {
  const value = section(snapshot, "clientDates").value;
  const today = Date.parse(`${dayKey(now)}T12:00:00Z`);
  const rows = list(field(value, "items")).flatMap((row) => {
    const at = str(row.at);
    const day = /^\d{4}-\d{2}-\d{2}$/.test(at) ? at : Number.isNaN(Date.parse(at)) ? "" : dayKey(new Date(at));
    if (!day || !str(row.client)) return [];
    const daysLeft = Math.round((Date.parse(`${day}T12:00:00Z`) - today) / DAY_MS);
    if (daysLeft < 0) return [];
    const when = daysLeft === 0 ? "Today" : daysLeft === 1 ? "Tomorrow" : `In ${daysLeft} days`;
    return [{ client: str(row.client), what: str(row.what) || "Date", at, source: str(row.source) === "Notion task" ? "Notion task" as const : "Calendar" as const, daysLeft, when, soon: daysLeft <= CLIENT_SOON_DAYS }];
  });
  return { configured: field(value, "configured") !== false, rows };
}

/** Today item for Client dates (#361): the soonest client date within 3 days, plus how many more. */
export function clientDatesTodayItem(view: ReturnType<typeof clientDateRows>): TodayItem | null {
  const soon = view.rows.filter((row) => row.soon);
  if (!soon.length) return null;
  const first = soon[0];
  return { text: `${first.client} ${first.what.toLowerCase()} ${first.when.toLowerCase()}${soon.length > 1 ? ` (+${soon.length - 1} more soon)` : ""}`, tone: "warn", url: "#dash-clients-heading" };
}

/* ---------- Doc health (#362) ---------- */

/** The documentation standard's audit rule: every catalogued doc is audited within 31 days. */
export const DOC_AUDIT_DAYS = 31;
/** The standard's seven tests, in its order (ties in "top failing tests" keep this order). */
export const DOC_TESTS = ["Adequate", "Cataloged", "Retrievable", "Formatted", "Print-ready", "Supports dashboards", "Enforces standards"] as const;
/** Catalog rows read per refresh: two Notion requests at most. */
const DOC_ROW_LIMIT = 200;
/** Failing docs kept in the snapshot; the panel shows the first few and links to the catalog for the rest. */
const DOC_FAILING_LIMIT = 30;

/** A catalogued doc whose audit result is Fail, with the tests it failed and its catalog row. */
export interface FailingDoc { docId: string; title: string; tests: string[]; url: string }
/** The `docHealth` section value: counts by audit result, failing tests, failing docs and the audit dates. */
export interface DocHealthValue {
  catalogUrl: string;
  counts: { pass: number; fail: number; notAudited: number; total: number };
  tests: { test: string; count: number }[];
  failing: FailingDoc[];
  /** Newest "Last audit" date in the catalog (YYYY-MM-DD), or null when none is set. */
  lastAudit: string | null;
  /** The Settings tab's `NextDocAudit` day, or null when not scheduled. */
  nextAudit: string | null;
}

const multiNames = (property: Record<string, unknown> | undefined) =>
  property?.type === "multi_select" ? ((property.multi_select as { name?: string }[] | undefined) ?? []).map((option) => option.name ?? "").filter(Boolean) : [];
const dateStart = (property: Record<string, unknown> | undefined) =>
  property?.type === "date" ? String((property.date as { start?: string } | null)?.start ?? "").slice(0, 10) : "";
/** "DOC-12" from Notion's unique ID property (shown as auto-increment in the app); a plain number also works. */
function docIdText(property: Record<string, unknown> | undefined): string {
  const unique = property?.unique_id as { prefix?: string | null; number?: number | null } | undefined;
  if (unique && typeof unique.number === "number") return unique.prefix ? `${unique.prefix}-${unique.number}` : String(unique.number);
  return typeof property?.number === "number" ? String(property.number) : "";
}

/**
 * Turns Doc Catalog rows into the Doc health value (#362). Archived and
 * Superseded docs are left out; a doc without an audit result counts as
 * Not audited. Exported for tests.
 */
export function docHealthFrom(rows: NotionRow[], catalogUrl: string, nextAudit: string): DocHealthValue {
  const counts = { pass: 0, fail: 0, notAudited: 0, total: 0 };
  const tally = new Map<string, number>();
  const failing: FailingDoc[] = [];
  let lastAudit = "";
  for (const row of rows) {
    const props = row.properties ?? {};
    const status = notionText(props.Status);
    if (status === "Archived" || status === "Superseded") continue;
    counts.total += 1;
    const result = notionText(props["Audit result"]);
    const audited = dateStart(props["Last audit"]);
    if (audited > lastAudit) lastAudit = audited;
    if (result === "Pass") { counts.pass += 1; continue; }
    if (result !== "Fail") { counts.notAudited += 1; continue; }
    counts.fail += 1;
    const tests = multiNames(props["Tests failed"]);
    for (const test of tests) tally.set(test, (tally.get(test) ?? 0) + 1);
    failing.push({ docId: docIdText(props["Doc ID"]), title: notionText(props.Title).slice(0, 120) || "Untitled doc", tests, url: row.url });
  }
  const order = (test: string) => { const index = (DOC_TESTS as readonly string[]).indexOf(test); return index < 0 ? DOC_TESTS.length : index; };
  const tests = [...tally].map(([test, count]) => ({ test, count })).sort((a, b) => b.count - a.count || order(a.test) - order(b.test));
  // Docs failing the most tests first, then by catalog number.
  const docNumber = (doc: FailingDoc) => Number(doc.docId.replace(/\D/g, "")) || 0;
  failing.sort((a, b) => b.tests.length - a.tests.length || docNumber(a) - docNumber(b));
  return { catalogUrl, counts, tests, failing: failing.slice(0, DOC_FAILING_LIMIT), lastAudit: lastAudit || null, nextAudit: nextAudit || null };
}

/**
 * Reads the Doc Catalog (Notion edit source) for the Doc health panel (#362):
 * up to 200 rows, two requests at most. A catalog not shared with the
 * dashboard's Notion integration answers 404 in Notion; that is reported as a
 * refusal so Limits and access names the fix.
 */
export async function loadDocHealth(fetcher: Fetcher, budget: Budget, env: SourceEnv, status: Pick<DashboardConfig["status"], "docCatalogSource" | "docCatalogLink" | "nextDocAudit">): Promise<DocHealthValue> {
  let rows: NotionRow[];
  try {
    rows = await notionRows(fetcher, budget, env, status.docCatalogSource, DOC_ROW_LIMIT);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/HTTP 40[134]\b/.test(message)) throw new Error(`Doc Catalog refused (${message.replace(/^Source API returned /, "")}): share it with the dashboard’s Notion integration.`);
    throw error;
  }
  return docHealthFrom(rows, status.docCatalogLink, status.nextDocAudit);
}

/** Days from today (owner's time zone) to a YYYY-MM-DD day; negative when it has passed. */
const daysUntil = (day: string, now: Date) => Math.round((Date.parse(`${day}T12:00:00Z`) - Date.parse(`${dayKey(now)}T12:00:00Z`)) / 86_400_000);
const addDays = (day: string, days: number) => new Date(Date.parse(`${day}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** The next-audit line (#362): the scheduled day, or "Not scheduled" with the 31-day rule's due day. */
export interface DocAuditLine { scheduled: boolean; day: string | null; daysLeft: number | null; overdue: boolean; text: string }

/** Works out the next-audit line from the saved value and today's date. Exported for tests. */
export function docAuditLine(value: Pick<DocHealthValue, "lastAudit" | "nextAudit">, now: Date): DocAuditLine {
  const when = (days: number) => days === 0 ? "today" : days === 1 ? "tomorrow" : days > 1 ? `in ${days} days` : `${-days} ${days === -1 ? "day" : "days"} overdue`;
  if (value.nextAudit) {
    const days = daysUntil(value.nextAudit, now);
    return { scheduled: true, day: value.nextAudit, daysLeft: days, overdue: days < 0, text: `Next audit ${dateText(value.nextAudit)} (${when(days)})` };
  }
  if (!value.lastAudit) return { scheduled: false, day: null, daysLeft: null, overdue: false, text: "Not scheduled" };
  const due = addDays(value.lastAudit, DOC_AUDIT_DAYS);
  const days = daysUntil(due, now);
  return { scheduled: false, day: due, daysLeft: days, overdue: days < 0, text: `Not scheduled · due by ${dateText(due)} (${when(days)})` };
}

/** The panel's view of the saved section: null until the first read. */
export function docHealthView(snapshot: DashboardSnapshot | null, now: Date): (DocHealthValue & { audit: DocAuditLine }) | null {
  const value = section(snapshot, "docHealth").value as DocHealthValue | null;
  if (!value || typeof value !== "object" || !value.counts) return null;
  return { ...value, tests: Array.isArray(value.tests) ? value.tests : [], failing: Array.isArray(value.failing) ? value.failing : [], audit: docAuditLine(value, now) };
}

/** Today item (#362): only when the audit is overdue or due within 3 days, with the failing count. */
export function docHealthTodayItem(view: ReturnType<typeof docHealthView>): TodayItem | null {
  if (!view || view.audit.daysLeft === null || view.audit.daysLeft > 3) return null;
  const fails = view.counts.fail ? ` · ${view.counts.fail} ${view.counts.fail === 1 ? "doc fails" : "docs fail"}` : "";
  const when = view.audit.overdue ? "overdue" : view.audit.daysLeft === 0 ? "due today" : view.audit.daysLeft === 1 ? "due tomorrow" : `due in ${view.audit.daysLeft} days`;
  return { text: `Doc audit ${when}${fails}`, tone: view.audit.overdue ? "bad" : "warn", url: "#dash-docs-heading" };
}
