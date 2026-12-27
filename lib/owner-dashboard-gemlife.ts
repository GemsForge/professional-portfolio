/**
 * GemLife readers and the Goal save for the owner dashboard (PORT-337).
 *
 * GemLife is the owner's hosted database, behind a Cloudflare Tunnel and
 * Access. The Worker reaches it with an Access service token, the way
 * dev-wiki's proxy reaches its API, and with GemLife's own client token. Four
 * Worker secrets switch it on: `GEMLIFE_API_URL`, `GEMLIFE_ACCESS_CLIENT_ID`,
 * `GEMLIFE_ACCESS_CLIENT_SECRET` and `GEMLIFE_CLIENT_TOKEN`. Until all four are set nothing here runs
 * and the dashboard reads Notion exactly as before.
 *
 * **Assumed contract.** The GemLife routes are built in
 * GemsForge/GemsForgeAPI#580, which had not shipped when this was written
 * (owner decision, 19 Dec 2026: build against a stub). Every assumption
 * about the routes lives in this file, so a different route or field name
 * there is a change here only:
 *
 * | Call                               | Reply                                   |
 * | ---------------------------------- | --------------------------------------- |
 * | `GET  /api/dashboard/projects`     | `{ projects: [...] }` or a bare list    |
 * | `GET  /api/dashboard/goals`        | `{ goals: [...] }` or a bare list       |
 * | `GET  /api/dashboard/services`     | `{ services: [...] }` or a bare list    |
 * | `POST /api/dashboard/goals`        | the saved goal, bare or as `{ goal }`   |
 *
 * Row fields are camelCase: `id`, `name`, `status`, `updatedAt`, `url`; a
 * project or goal may carry `notionPageId` (kept by the Notion import, #578);
 * a goal carries `projectId`, `scope`, `nextStep`, `progress`, and `githubRepo` with
 * `milestoneNumber` (or a ready `milestoneUrl`).
 *
 * **Privacy.** No GemLife address or token ever leaves this module: error
 * messages name the problem without the URL, links that point at the GemLife
 * host are dropped from every row, and nothing is logged.
 */
import { newest, type Budget, type Fetcher, type NotionProject } from "./owner-dashboard-sources.ts";
import type { GoalRow } from "./owner-dashboard-status.ts";

/** The Worker secrets that switch GemLife on. */
export interface GemLifeEnv { GEMLIFE_API_URL?: string; GEMLIFE_ACCESS_CLIENT_ID?: string; GEMLIFE_ACCESS_CLIENT_SECRET?: string; GEMLIFE_CLIENT_TOKEN?: string }

/** The assumed GemLife routes (see the file comment). */
export const GEMLIFE_ROUTES = { projects: "/api/dashboard/projects", goals: "/api/dashboard/goals", services: "/api/dashboard/services" } as const;

/** Shown when the Tunnel, Access or GemLife itself does not answer. */
export const GEMLIFE_UNREACHABLE = "GemLife could not be reached.";
/** Shown when Cloudflare Access turns the service token away (a redirect to its sign-in page, or its own 401/403 page). */
export const GEMLIFE_REFUSED = "GemLife refused the dashboard's Access token.";
/** Shown when GemLife itself turns the client token away: unknown, revoked, or without the scope for this call. */
export const GEMLIFE_TOKEN_REFUSED = "GemLife refused the dashboard's client token.";
/** Shown when the reply is not the JSON the dashboard expects. */
export const GEMLIFE_UNREADABLE = "GemLife sent a reply the dashboard could not read.";

/** True when all four GemLife secrets are set; otherwise the dashboard stays on Notion. */
export const gemlifeOn = (env: GemLifeEnv): boolean => Boolean(env.GEMLIFE_API_URL?.trim() && env.GEMLIFE_ACCESS_CLIENT_ID && env.GEMLIFE_ACCESS_CLIENT_SECRET && env.GEMLIFE_CLIENT_TOKEN?.trim());

/** GemLife answered and turned the request down (a validation failure); `reason` is safe to show the owner. */
export class GemLifeRejected extends Error {
  readonly reason: string;
  constructor(reason: string) { super("GemLife did not accept the request."); this.reason = reason; }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
/** A trimmed, length-limited string; GemLife ids may be numbers. */
const text = (value: unknown, max = 300): string => (typeof value === "string" ? value.trim().slice(0, max) : typeof value === "number" && Number.isFinite(value) ? String(value) : "");

/** The API root as a URL, or an error that never repeats the address. */
function apiRoot(env: GemLifeEnv): URL {
  try {
    const root = new URL((env.GEMLIFE_API_URL ?? "").trim());
    if (root.protocol === "https:") return root;
  } catch { /* fall through to the same message */ }
  throw new Error("The GemLife address in the Worker secrets is not an https address.");
}

/** A row's link, kept only when it is https and does not point at GemLife itself. */
function publicLink(value: unknown, env: GemLifeEnv): string {
  try {
    const link = new URL(text(value, 500));
    return link.protocol === "https:" && link.host !== apiRoot(env).host ? link.toString() : "";
  } catch { return ""; }
}

/** Removes URLs and bare host names from a reason GemLife gave, so no address reaches the page. */
const safeReason = (value: unknown) => text(value, 200)
  .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, "")              // any URL
  .replace(/\b[\w-]+(?:\.[\w-]+)+(?::\d+)?(?:\/\S*)?/g, "") // bare hosts, IP addresses, host:port
  .replace(/\s+/g, " ").trim();

/**
 * One request to GemLife with the Access service token, counted against the
 * run's budget. Redirects are not followed: Access answers an unknown token
 * with a redirect to its sign-in page, which must never be read as data.
 * Throws {@link GemLifeRejected} for a 400, 409 or 422 and a plain error
 * (without the address) for everything else.
 */
export async function gemlifeRequest(fetcher: Fetcher, budget: Budget, env: GemLifeEnv, path: string, init: { method?: "GET" | "POST"; body?: unknown } = {}): Promise<unknown> {
  const root = apiRoot(env);
  budget.take();
  let response: Response;
  try {
    response = await fetcher(`${root.origin}${root.pathname.replace(/\/+$/, "")}${path}`, {
      method: init.method ?? "GET",
      headers: {
        Accept: "application/json", "User-Agent": "GemsForge-Owner-Dashboard",
        "CF-Access-Client-Id": env.GEMLIFE_ACCESS_CLIENT_ID ?? "", "CF-Access-Client-Secret": env.GEMLIFE_ACCESS_CLIENT_SECRET ?? "",
        Authorization: `Bearer ${(env.GEMLIFE_CLIENT_TOKEN ?? "").trim()}`,
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      redirect: "manual",
    });
  } catch {
    throw new Error(GEMLIFE_UNREACHABLE);
  }
  if (response.status >= 300 && response.status < 400) throw new Error(GEMLIFE_REFUSED);
  if (response.status === 401 || response.status === 403) {
    // GemLife explains a refusal as JSON with a `reason`; Access answers with a page of its own.
    const body = await response.json().catch(() => null);
    throw new Error(isRecord(body) && typeof body.reason === "string" ? GEMLIFE_TOKEN_REFUSED : GEMLIFE_REFUSED);
  }
  if (response.status === 400 || response.status === 409 || response.status === 422) {
    const body = await response.json().catch(() => null);
    throw new GemLifeRejected(safeReason(isRecord(body) ? body.reason ?? body.error : "") || "Check the fields and try again.");
  }
  if (response.status < 200 || response.status >= 300) throw new Error(`GemLife returned HTTP ${response.status}`);
  try { return await response.json(); } catch { throw new Error(GEMLIFE_UNREADABLE); }
}

/** The rows of a list reply: a bare list, or the list under `key`. */
function rowsOf(body: unknown, key: string): Record<string, unknown>[] {
  const rows = Array.isArray(body) ? body : isRecord(body) ? body[key] : undefined;
  if (!Array.isArray(rows)) throw new Error(GEMLIFE_UNREADABLE);
  return rows.filter(isRecord).slice(0, 500);
}

/**
 * A GemLife project as the Projects panel needs it. `id` is the key the
 * configuration Sheet maps repositories by: the Notion page id while the
 * imported row still carries one, else the GemLife id. `gemlifeId` is what a
 * Goal's `projectId` points at.
 */
export interface LifeProject extends NotionProject { gemlifeId: string }
/**
 * A GemLife goal: the Goals panel's row plus the project it belongs to. Like a
 * project, `id` is the Notion page id while the imported row carries one (the
 * project pages find their goal by it), else the GemLife id in `gemlifeId`.
 */
export interface LifeGoal extends GoalRow { gemlifeId: string; projectId: string }
/** A GemLife service (a client offering) as the Services panel shows it. */
export interface LifeService { id: string; name: string; status: string; category: string; url: string; editedAt: string }

const projectFrom = (row: Record<string, unknown>, env: GemLifeEnv): LifeProject => ({
  id: text(row.notionPageId, 64) || text(row.id, 64), gemlifeId: text(row.id, 64), name: text(row.name),
  status: text(row.status, 60), url: publicLink(row.url, env), editedAt: text(row.updatedAt, 40),
});

/** The GitHub milestone link of a goal: its own `milestoneUrl`, or one built from `githubRepo` and `milestoneNumber`. */
function milestoneLink(row: Record<string, unknown>): string {
  const ready = text(row.milestoneUrl);
  if (/^https:\/\/github\.com\//i.test(ready)) return ready;
  const repo = text(row.githubRepo, 140);
  const number = Number(row.milestoneNumber);
  return /^[\w.-]+\/[\w.-]+$/.test(repo) && Number.isInteger(number) && number > 0 ? `https://github.com/${repo}/milestone/${number}` : "";
}

const goalFrom = (row: Record<string, unknown>, env: GemLifeEnv): LifeGoal => ({
  id: text(row.notionPageId, 64) || text(row.id, 64), gemlifeId: text(row.id, 64), name: text(row.name), status: text(row.status, 60), scope: text(row.scope, 60), url: publicLink(row.url, env),
  editedAt: text(row.updatedAt, 40), milestone: milestoneLink(row),
  progress: typeof row.progress === "number" && Number.isFinite(row.progress) ? row.progress : null,
  nextStep: text(row.nextStep), checklist: null, projectId: text(row.projectId, 64),
});

/** Every project in GemLife (one request; named rows only). */
export async function loadLifeProjects(fetcher: Fetcher, budget: Budget, env: GemLifeEnv): Promise<LifeProject[]> {
  return rowsOf(await gemlifeRequest(fetcher, budget, env, GEMLIFE_ROUTES.projects), "projects").map((row) => projectFrom(row, env)).filter((row) => row.name);
}

/** Every goal in GemLife (one request; named rows only). */
export async function loadLifeGoals(fetcher: Fetcher, budget: Budget, env: GemLifeEnv): Promise<LifeGoal[]> {
  return rowsOf(await gemlifeRequest(fetcher, budget, env, GEMLIFE_ROUTES.goals), "goals").map((row) => goalFrom(row, env)).filter((row) => row.name);
}

/** Every service in GemLife (one request; named rows only). */
export async function loadLifeServices(fetcher: Fetcher, budget: Budget, env: GemLifeEnv): Promise<LifeService[]> {
  return rowsOf(await gemlifeRequest(fetcher, budget, env, GEMLIFE_ROUTES.services), "services").map((row) => ({
    id: text(row.id, 64), name: text(row.name), status: text(row.status, 60), category: text(row.category ?? row.type, 60),
    url: publicLink(row.url ?? row.website, env), editedAt: text(row.updatedAt, 40),
  })).filter((row) => row.name);
}

/** Services section value: up to 50 services by name, the total, and the newest edit for Stale data. */
export function composeServices(services: LifeService[]) {
  const rows = [...services].sort((a, b) => a.name.localeCompare(b.name));
  return {
    services: rows.slice(0, 50).map(({ id, name, status, category, url }) => ({ id, name, status, category, url })),
    count: rows.length, source: "GemLife", newestAt: newest(services.map((row) => row.editedAt)),
  };
}

/* ---------- Matching Notion (the week before the Notion reads are removed) ---------- */

/** How GemLife compared with Notion on the last tick that read both. */
export interface SourceMatch {
  /** Rows that differ (a name on one side only, or a different status); null when that list was not compared yet. */
  projects: number | null; goals: number | null;
  /** When both lists were last compared. */
  checkedAt: string;
  /** Since when projects and goals have matched without a break, or null while they differ. */
  since: string | null;
}

type Named = { name: string; status: string };

/** How many rows differ between two lists, matched by name (case and spacing ignored) and compared by status. */
export function sourceDiff(notion: Named[], life: Named[]): number {
  const key = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
  const byName = (rows: Named[]) => new Map(rows.map((row) => [key(row.name), row.status.trim().toLowerCase()]));
  const a = byName(notion), b = byName(life);
  return [...new Set([...a.keys(), ...b.keys()])].filter((name) => a.get(name) !== b.get(name)).length;
}

/**
 * The match after one tick. A list that was not read on either side this tick
 * keeps its last count, so one failed read neither claims a match nor resets
 * the week; `since` restarts whenever something differs.
 */
export function nextMatch(prior: SourceMatch | undefined, diff: { projects: number | null; goals: number | null }, at: string): SourceMatch | undefined {
  if (diff.projects === null && diff.goals === null) return prior;
  const projects = diff.projects ?? prior?.projects ?? null;
  const goals = diff.goals ?? prior?.goals ?? null;
  return { projects, goals, checkedAt: at, since: projects === 0 && goals === 0 ? prior?.since ?? at : null };
}

/* ---------- Saving a Goal ---------- */

/** The statuses a new goal can start in; they are the ones the Goals panel counts. */
export const GOAL_STATUSES = ["Next", "In progress", "Blocked"] as const;

/** A new goal as the dashboard form sends it. */
export interface GoalInput { name: string; projectId: string; status: (typeof GOAL_STATUSES)[number]; scope: string; nextStep: string; githubRepo: string; milestoneNumber: number | null }
/** One problem with one field, in the shape the Studio forms already show. */
export interface GoalFieldError { field: keyof GoalInput; message: string }

/**
 * Checks a new goal before anything is sent. GemLife validates again on its
 * side; this only gives the owner the problem next to the field. A goal needs
 * a name and a project (no goal is left without a project, #578).
 */
export function validateGoal(raw: unknown): { ok: true; goal: GoalInput } | { ok: false; errors: GoalFieldError[] } {
  const value = isRecord(raw) ? raw : {};
  const errors: GoalFieldError[] = [];
  const name = text(value.name, 500), projectId = text(value.projectId, 64), scope = text(value.scope, 500), nextStep = text(value.nextStep, 1000), githubRepo = text(value.githubRepo, 500);
  const status = GOAL_STATUSES.find((option) => option === value.status);
  const rawNumber = value.milestoneNumber === "" || value.milestoneNumber === undefined ? null : value.milestoneNumber;
  const milestoneNumber = rawNumber === null ? null : Number(rawNumber);
  if (!name) errors.push({ field: "name", message: "Give the goal a name." });
  else if (name.length > 120) errors.push({ field: "name", message: "Keep the name to 120 characters or fewer." });
  if (!projectId) errors.push({ field: "projectId", message: "Choose the project this goal belongs to." });
  if (!status) errors.push({ field: "status", message: `Choose a status: ${GOAL_STATUSES.join(", ")}.` });
  if (scope.length > 60) errors.push({ field: "scope", message: "Keep the scope to 60 characters or fewer." });
  if (nextStep.length > 300) errors.push({ field: "nextStep", message: "Keep the next step to 300 characters or fewer." });
  if (githubRepo && !/^[\w.-]+\/[\w.-]+$/.test(githubRepo)) errors.push({ field: "githubRepo", message: "Write the repository as owner/name." });
  if (milestoneNumber !== null && (!Number.isInteger(milestoneNumber) || milestoneNumber < 1)) errors.push({ field: "milestoneNumber", message: "The milestone number is a whole number, 1 or more." });
  else if (milestoneNumber !== null && !githubRepo) errors.push({ field: "githubRepo", message: "Name the repository the milestone is in." });
  if (errors.length || !status) return { ok: false, errors };
  return { ok: true, goal: { name, projectId, status, scope, nextStep, githubRepo, milestoneNumber } };
}

/** An id as GemLife sent it: a number only when turning it into one loses nothing ("007" and ids past 2^53 stay text). */
const wireId = (id: string): string | number => (String(Number(id)) === id && Number.isSafeInteger(Number(id)) ? Number(id) : id);

/**
 * Saves a new goal through GemLife's validated route (one request; nothing
 * writes SQL). Empty optional fields are left out, because GemLife's create
 * routes refuse fields they do not know but accept missing ones. Returns the
 * goal as GemLife saved it, or as sent when the reply carries no row.
 */
export async function saveLifeGoal(fetcher: Fetcher, budget: Budget, env: GemLifeEnv, goal: GoalInput, now: Date): Promise<LifeGoal> {
  const body: Record<string, unknown> = { name: goal.name, projectId: wireId(goal.projectId), status: goal.status };
  if (goal.scope) body.scope = goal.scope;
  if (goal.nextStep) body.nextStep = goal.nextStep;
  if (goal.githubRepo) body.githubRepo = goal.githubRepo;
  if (goal.milestoneNumber !== null) body.milestoneNumber = goal.milestoneNumber;
  const reply = await gemlifeRequest(fetcher, budget, env, GEMLIFE_ROUTES.goals, { method: "POST", body });
  const saved = isRecord(reply) && isRecord(reply.goal) ? reply.goal : isRecord(reply) ? reply : {};
  const sent = { ...body, projectId: goal.projectId, updatedAt: now.toISOString() };
  const row = goalFrom({ ...sent, ...saved }, env);
  return row.name ? row : goalFrom(sent, env);
}
