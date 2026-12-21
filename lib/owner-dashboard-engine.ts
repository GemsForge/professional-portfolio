/**
 * Dev engine picks read from GitHub (#508): PRs opened, proof the rules are used, the shared
 * skills in GemsForge/platform and the components built in GemsForge/ui.
 *
 * These were "Not connected" on #470. Each loader makes a few read-only GitHub requests with the
 * dashboard's existing token (`GITHUB_TOKEN`, or `GITHUB_TOKEN_<OWNER>`), counted on the run's
 * {@link Budget}; no new scope or secret. The refresh runs them last on the Notion tick, so a run
 * that reaches the request limit only stops these sections, which keep their last value.
 *
 * Nothing here invents a number: a repository or owner that could not be read is named in
 * `unread`, never counted as 0, and when nothing could be read the loader throws, so the section
 * keeps its last good value with the error. Pull request bodies are never returned: only the
 * fields parsed from their "Rules used" line, and the links of PRs that lack one.
 *
 * #511 adds the scheduled agents: the schedule file in GemsForge/platform (PLAT-282) and the last
 * commit of each agent's prompt file, its prompt version (owner decision, 21 Dec 2026).
 */
import { BudgetExceeded, githubToken, jsonRequest, type Budget, type Fetcher, type SourceEnv } from "./owner-dashboard-sources.ts";
import { quotaRead } from "./quota-read.ts";

const API = "https://api.github.com";
const DAY_MS = 86_400_000;
/** GitHub refuses search queries longer than 256 characters. */
export const SEARCH_QUERY_LIMIT = 256;
/** The repository that holds the shared skills, and the folder they live in. */
export const PLATFORM_SKILLS = { repo: "GemsForge/platform", ref: "staging", path: "skills" } as const;
/** GemsForge/ui: its component contracts (each has a catalog story) and its two branches. */
export const UI_LIBRARY = { repo: "GemsForge/ui", path: "packages/ui/contracts", staging: "staging", production: "master", tagPrefix: "@gemsforge/ui@" } as const;
/** Days of merged pull requests the rules proof scans. */
export const RULES_PROOF_DAYS = 7;
/** Most pull requests a rules-proof search returns per owner (one GitHub search page). */
export const RULES_PROOF_PAGE = 100;

const headers = { Accept: "application/vnd.github+json" };
const ownerOf = (repo: string) => repo.split("/")[0];
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 180);

/** PRs opened in the dashboard repositories since `since`; `unread` repositories are not in `count`. */
export interface PrsOpenedValue { since: string; count: number; repos: string[]; unread: string[]; error: string | null }

/**
 * Search queries for the PRs opened since `since`, one per owner (each owner may need its own
 * token), splitting an owner's `repo:` qualifiers wherever a query would pass GitHub's
 * 256-character limit. Exported for tests.
 */
export function openedQueries(repos: readonly string[], since: string): { owner: string; repos: string[]; q: string }[] {
  const base = `is:pr created:>=${since}`;
  const groups: { owner: string; repos: string[]; q: string }[] = [];
  for (const owner of [...new Set(repos.map(ownerOf))]) {
    let current: { owner: string; repos: string[]; q: string } | null = null;
    for (const repo of repos.filter((name) => ownerOf(name) === owner)) {
      const part = ` repo:${repo}`;
      if (!current || current.q.length + part.length > SEARCH_QUERY_LIMIT) { current = { owner, repos: [], q: base }; groups.push(current); }
      current.repos.push(repo); current.q += part;
    }
  }
  return groups;
}

/**
 * PRs opened (#508): one GitHub search per query group, reading `total_count` only. A group that
 * fails leaves its repositories in `unread`; when every group fails, the read throws.
 */
export async function loadPrsOpened(fetcher: Fetcher, budget: Budget, env: SourceEnv, repos: readonly string[], since: string): Promise<PrsOpenedValue> {
  let count = 0, read = 0;
  const unread: string[] = [];
  let lastError: unknown = null;
  for (const group of openedQueries(repos, since)) {
    try {
      const result = await jsonRequest(fetcher, budget, `${API}/search/issues?q=${encodeURIComponent(group.q)}&per_page=1`, githubToken(env, group.owner), { headers });
      const total = result.total_count;
      if (typeof total !== "number" || !Number.isInteger(total) || total < 0) throw new Error("GitHub returned an unreadable pull request count.");
      count += total; read += 1;
    } catch (error) { lastError = error; unread.push(...group.repos); }
  }
  if (!read) throw lastError instanceof Error ? lastError : new Error("No repository to count.");
  return { since, count, repos: [...repos], unread, error: unread.length ? errorText(lastError) : null };
}

/** The fields of one "Rules used" line, or null when the body has none. */
export interface RulesLine { block: string | null; role: string | null; skills: string[]; agent: string | null }

/**
 * Parses a PR body's "Rules used" line (`Rules used: block v0.23.0 · role builder · skills a, b ·
 * agent Claude Code`). Only these fields leave the body; anything that doesn't look like a
 * version, role, skill name or agent name is dropped.
 */
export function parseRulesLine(body: unknown): RulesLine | null {
  if (typeof body !== "string") return null;
  // The colon is required, so prose such as "Rules used line is missing" is not a line (#508 QA).
  const match = /^[ \t>*_-]*(?:\*\*)?Rules used(?:\*\*)?:(?:\*\*)?[ \t]*(.*)$/im.exec(body);
  if (!match) return null;
  const parts = match[1].replace(/[`*]/g, "").split(/\s+·\s+|\s+\|\s+/).map((part) => part.trim());
  const value = (key: string) => parts.find((part) => part.toLowerCase().startsWith(`${key} `))?.slice(key.length + 1).trim() ?? null;
  const block = value("block");
  const role = value("role");
  const agent = value("agent");
  const skills = (value("skills") ?? "").split(",").map((name) => name.trim()).filter((name) => /^[a-z0-9][\w:.-]{0,59}$/i.test(name) && name.toLowerCase() !== "none");
  const line = {
    block: block && /^v?\d+\.\d+(?:\.\d+)?$/.test(block) ? (block.startsWith("v") ? block : `v${block}`) : null,
    role: role && /^[a-z][\w -]{0,29}$/i.test(role) ? role.toLowerCase() : null,
    skills: [...new Set(skills)],
    agent: agent && /^[\w .()-]{1,40}$/.test(agent) ? agent : null,
  };
  // An unfilled template ("block <version> · agent <tool>") parses to nothing: not a line.
  return line.block || line.agent ? line : null;
}

/** Proof the rules are used: merged story PRs scanned for their Rules used line. */
export interface RulesProofValue {
  since: string;
  /** Merged PRs GitHub found in the window, across the owners read. */
  total: number;
  /** PRs whose bodies were scanned (up to {@link RULES_PROOF_PAGE} per owner, newest first). */
  scanned: number;
  /** Scanned PRs with a Rules used line. */
  withLine: number;
  versions: { name: string; count: number }[];
  skills: { name: string; count: number }[];
  /** Newest scanned PRs without the line (at most 8): title, link and repository. */
  missing: { title: string; url: string; repo: string }[];
  owners: string[];
  unread: string[];
  error: string | null;
}

const tally = (names: string[]) => [...names.reduce((map, name) => map.set(name, (map.get(name) ?? 0) + 1), new Map<string, number>())]
  .map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

/**
 * Proof the rules are used (#508): one search per owner for PRs merged into `staging` in the last
 * {@link RULES_PROOF_DAYS} days, newest first, scanning each body for its Rules used line. An owner
 * that fails is named in `unread`; when every owner fails, the read throws.
 */
export async function loadRulesProof(fetcher: Fetcher, budget: Budget, env: SourceEnv, owners: readonly string[], now: Date): Promise<RulesProofValue> {
  const since = new Date(now.getTime() - RULES_PROOF_DAYS * DAY_MS).toISOString().slice(0, 10);
  let total = 0, read = 0;
  const lines: (RulesLine | null)[] = [];
  const missing: RulesProofValue["missing"] = [];
  const unread: string[] = [];
  let lastError: unknown = null;
  for (const owner of owners) {
    try {
      const q = `is:pr is:merged base:staging merged:>=${since} user:${owner}`;
      const result = await jsonRequest(fetcher, budget, `${API}/search/issues?q=${encodeURIComponent(q)}&sort=created&order=desc&per_page=${RULES_PROOF_PAGE}`, githubToken(env, owner), { headers });
      if (typeof result.total_count !== "number" || !Array.isArray(result.items)) throw new Error("GitHub returned an unreadable search result.");
      total += result.total_count; read += 1;
      for (const item of result.items as { title?: unknown; html_url?: unknown; body?: unknown; repository_url?: unknown }[]) {
        const line = parseRulesLine(item.body);
        lines.push(line);
        const url = typeof item.html_url === "string" && item.html_url.startsWith("https://github.com/") ? item.html_url : null;
        if (!line && url && missing.length < 8) {
          missing.push({ title: typeof item.title === "string" ? item.title.slice(0, 140) : "Untitled pull request", url, repo: url.replace("https://github.com/", "").split("/pull/")[0] });
        }
      }
    } catch (error) { lastError = error; unread.push(owner); }
  }
  if (!read) throw lastError instanceof Error ? lastError : new Error("No owner to scan.");
  const found = lines.filter((line): line is RulesLine => Boolean(line));
  return {
    since, total, scanned: lines.length, withLine: found.length,
    versions: tally(found.flatMap((line) => line.block ? [line.block] : [])),
    skills: tally(found.flatMap((line) => line.skills)).slice(0, 12),
    missing, owners: [...owners], unread, error: unread.length ? errorText(lastError) : null,
  };
}

/** Folder or file names in one GitHub contents listing. */
async function contents(fetcher: Fetcher, budget: Budget, env: SourceEnv, repo: string, path: string, ref: string, type: "dir" | "file") {
  const response = await jsonRequest(fetcher, budget, `${API}/repos/${repo}/contents/${path}?ref=${encodeURIComponent(ref)}`, githubToken(env, ownerOf(repo)), { headers }) as unknown;
  // jsonRequest returns the parsed body; a folder listing is an array.
  if (!Array.isArray(response)) throw new Error(`GitHub returned no folder listing for ${repo}/${path}.`);
  return (response as { type?: unknown; name?: unknown }[]).filter((row) => row.type === type && typeof row.name === "string").map((row) => row.name as string);
}

/** The shared skills in GemsForge/platform: each folder under `skills/` on `staging`. */
export interface SharedSkillsValue { skills: string[]; sourceUrl: string }

/** Shared skills in platform (#508): one contents request. */
export async function loadSharedSkills(fetcher: Fetcher, budget: Budget, env: SourceEnv): Promise<SharedSkillsValue> {
  const { repo, ref, path } = PLATFORM_SKILLS;
  const skills = (await contents(fetcher, budget, env, repo, path, ref, "dir")).filter((name) => /^[\w.-]{1,60}$/.test(name)).sort();
  return { skills, sourceUrl: `https://github.com/${repo}/tree/${ref}/${path}` };
}

/** Components built in GemsForge/ui: contracts on each branch and the newest publish tag. */
export interface UiComponentsValue {
  /** Components with a contract on the production branch (released). */
  released: string[];
  /** Components with a contract on staging only (built, not released yet). */
  stagingOnly: string[];
  /** Newest `@gemsforge/ui@` tag version, or null when none was found. */
  version: string | null;
  sourceUrl: string;
}

const semver = (value: string) => value.split(".").slice(0, 3).map((part) => Number.parseInt(part, 10) || 0);
const newer = (a: string, b: string) => { const [x, y] = [semver(a), semver(b)]; for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] > y[i]; return false; };

/**
 * Components built (#508): the component contracts in GemsForge/ui on staging and production (two
 * contents requests; GemsForge/ui's accessibility test makes every contract appear in a catalog
 * story, so a contract is evidence that the component is built), and the newest publish tag (one
 * request). Closed stories are not counted.
 */
export async function loadUiComponents(fetcher: Fetcher, budget: Budget, env: SourceEnv): Promise<UiComponentsValue> {
  const { repo, path, staging, production, tagPrefix } = UI_LIBRARY;
  const names = async (ref: string) => (await contents(fetcher, budget, env, repo, path, ref, "file"))
    .filter((name) => name.endsWith(".contract.json")).map((name) => name.replace(/\.contract\.json$/, "")).sort();
  const released = await names(production);
  const built = await names(staging);
  const tags = await jsonRequest(fetcher, budget, `${API}/repos/${repo}/tags?per_page=100`, githubToken(env, ownerOf(repo)), { headers }) as unknown;
  if (!Array.isArray(tags)) throw new Error("GitHub returned no tag list for GemsForge/ui.");
  let version: string | null = null;
  for (const tag of tags as { name?: unknown }[]) {
    if (typeof tag.name !== "string" || !tag.name.startsWith(tagPrefix)) continue;
    const candidate = tag.name.slice(tagPrefix.length);
    // Releases only: a prerelease (1.0.0-beta.1) would tie with its release and could win (#508 QA).
    if (/^\d+\.\d+\.\d+$/.test(candidate) && (!version || newer(candidate, version))) version = candidate;
  }
  return { released, stagingOnly: built.filter((name) => !released.includes(name)), version, sourceUrl: `https://github.com/${repo}/tree/${staging}/${path}` };
}

/** The schedule of every scheduled agent, kept in GemsForge/platform (#511, PLAT-282). */
export const AGENT_SCHEDULES = { repo: "GemsForge/platform", ref: "staging", path: "agents/automations/schedules.json" } as const;
/** Most agents a schedule file may list; more are not shown. */
export const MAX_AGENTS = 30;

/** One scheduled agent, as the dashboard shows it. Strings are "" when the file leaves them out. */
export interface AgentSchedule {
  name: string;
  /** What runs it, such as "Claude scheduled task". */
  runsOn: string;
  /** "cloud" or "mac", or "" when the file doesn't say. */
  where: "cloud" | "mac" | "";
  timeZone: string;
  /** "daily", "weekdays" or days such as "mon, thu". */
  days: string;
  /** Run times, HH:MM in `timeZone`. Empty for an agent that runs every few hours instead. */
  times: string[];
  /** "2h" for every two hours, between `between[0]` and `between[1]`; "" when `times` is used. */
  every: string;
  between: string[];
  /** The file its saved prompt reads, in GemsForge/platform. */
  promptFile: string;
  /** True when the saved prompt only loads `promptFile` on each run, so it always runs the newest. */
  readsLive: boolean;
  /** The commit of `promptFile` the saved prompt was last applied from, or "". */
  appliedCommit: string;
  /** The prompt file's last commit on staging (its prompt version), or "" when it was not read. */
  version: string;
  versionAt: string;
  /** Whether the agent runs the newest prompt version; null when that can't be told. */
  onNewest: boolean | null;
}

/** The schedule file (#511): `present` is false until PLAT-282 adds it. */
export interface AgentSchedulesValue {
  present: boolean;
  agents: AgentSchedule[];
  /** False when the prompt versions could not be read; the schedules still show. */
  versionsRead: boolean;
  file: string;
  sourceUrl: string;
}

const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");
const clock = (value: unknown) => (typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : "");
const DAY_NAMES = new Set(["mon", "tue", "wed", "thu", "fri", "sat", "sun"]);

/**
 * One agent from the schedule file, or null when it has no name or no usable prompt file path.
 * Every field is checked and capped; anything unexpected is dropped, never shown. Exported for tests.
 */
export function agentSchedule(raw: unknown): Omit<AgentSchedule, "version" | "versionAt" | "onNewest"> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  const name = text(row.name, 80);
  const promptFile = text(row.promptFile, 200);
  if (!name || !/^[\w./-]+$/.test(promptFile) || promptFile.split("/").includes("..")) return null;
  const days = Array.isArray(row.days) ? row.days.map((day) => text(day, 3).toLowerCase()).filter((day) => DAY_NAMES.has(day)).join(", ")
    : ["daily", "weekdays"].includes(text(row.days, 10)) ? text(row.days, 10) : "";
  const every = typeof row.every === "string" && /^([1-9]|1\d|2[0-4])h$/.test(row.every) ? row.every : "";
  const between = Array.isArray(row.between) ? row.between.map(clock) : [];
  const applied = text(row.appliedCommit, 40).toLowerCase();
  return {
    name, runsOn: text(row.runsOn, 80), where: row.where === "cloud" || row.where === "mac" ? row.where : "",
    timeZone: text(row.timeZone, 40) || "America/New_York", days,
    times: Array.isArray(row.times) ? row.times.map(clock).filter(Boolean).slice(0, 24) : [],
    every, between: every && between.length === 2 && between.every(Boolean) ? between : [],
    promptFile, readsLive: row.readsLive === true, appliedCommit: /^[0-9a-f]{7,40}$/.test(applied) ? applied : "",
  };
}

/** Whether an agent runs its newest prompt: always when it reads the file live, else when its applied commit is the newest. */
export const onNewestPrompt = (agent: Pick<AgentSchedule, "readsLive" | "appliedCommit">, version: string): boolean | null =>
  agent.readsLive ? (version ? true : null) : agent.appliedCommit && version ? version.startsWith(agent.appliedCommit) : null;

/**
 * Scheduled agents (#511): the schedule file from GemsForge/platform `staging` (one request; a
 * missing file is `present: false`, so the card says what to add), then the last commit of each
 * prompt file in one GraphQL request. A failed version read keeps the schedules and marks
 * `versionsRead` false, so "on the newest rules" shows as unknown, never as yes.
 */
export async function loadAgentSchedules(fetcher: Fetcher, budget: Budget, env: SourceEnv): Promise<AgentSchedulesValue> {
  const { repo, ref, path } = AGENT_SCHEDULES;
  const base = { file: `${repo}/${path}`, sourceUrl: `https://github.com/${repo}/blob/${ref}/${path}` };
  const token = githubToken(env, ownerOf(repo));
  if (!token) throw new Error("Read-only API token is not configured.");
  const response = await quotaRead(fetcher, budget, `${API}/repos/${repo}/contents/${path}?ref=${encodeURIComponent(ref)}`,
    { headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github.raw+json", "User-Agent": "GemsForge-Owner-Dashboard" } });
  if (response.status === 404) return { ...base, present: false, agents: [], versionsRead: false };
  if (!response.ok) throw new Error(`Source API returned HTTP ${response.status}`);
  let parsed: unknown;
  try { parsed = JSON.parse(await response.text()); } catch { throw new Error(`${path} is not valid JSON.`); }
  const list = parsed && typeof parsed === "object" && Array.isArray((parsed as { agents?: unknown }).agents) ? (parsed as { agents: unknown[] }).agents : null;
  if (!list) throw new Error(`${path} has no agents list.`);
  const agents = list.map(agentSchedule).filter((agent): agent is NonNullable<typeof agent> => agent !== null).slice(0, MAX_AGENTS);
  const files = [...new Set(agents.map((agent) => agent.promptFile))];
  let versions: Record<string, { oid: string; at: string }> = {};
  let versionsRead = false;
  if (files.length) {
    try {
      const [owner, name] = repo.split("/");
      const vars = files.map((_, index) => `$p${index}:String!`).join(",");
      const fields = files.map((_, index) => `f${index}:history(first:1,path:$p${index}){nodes{oid committedDate}}`).join(" ");
      const result = await jsonRequest(fetcher, budget, `${API}/graphql`, token, {
        method: "POST", readOnly: true, headers,
        body: { query: `query($owner:String!,$name:String!,$ref:String!,${vars}){repository(owner:$owner,name:$name){object(expression:$ref){... on Commit{${fields}}}}}`,
          variables: { owner, name, ref, ...Object.fromEntries(files.map((file, index) => [`p${index}`, file])) } },
      });
      const commit = (result.data as { repository?: { object?: Record<string, { nodes?: { oid?: unknown; committedDate?: unknown }[] }> | null } } | undefined)?.repository?.object;
      if (!commit) throw new Error("GitHub returned no commit history.");
      versions = Object.fromEntries(files.flatMap((file, index) => {
        const node = commit[`f${index}`]?.nodes?.[0];
        return typeof node?.oid === "string" ? [[file, { oid: node.oid, at: typeof node.committedDate === "string" ? node.committedDate : "" }]] : [];
      }));
      versionsRead = true;
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
    }
  }
  return {
    ...base, present: true, versionsRead,
    agents: agents.map((agent) => {
      const version = versions[agent.promptFile]?.oid ?? "";
      return { ...agent, version, versionAt: versions[agent.promptFile]?.at ?? "", onNewest: versionsRead ? onNewestPrompt(agent, version) : agent.readsLive ? true : null };
    }),
  };
}
