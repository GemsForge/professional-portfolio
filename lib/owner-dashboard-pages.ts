/**
 * The main dashboard and the nine project pages, built from the owner's picks (#470, 17 Dec 2026).
 *
 * Every rule the two views share lives here, so the screen only lays out what these return:
 * the picker's options, the parts that read GitHub delivery data across repositories (stages,
 * stale work, merges per day), the "where the chain breaks, and who fixes it" cards, a project
 * page's own Today list and short answer, and the picks that have no data source yet.
 *
 * Nothing here invents a number. A part without a source is listed in {@link MISSING_SOURCES}
 * and shows as "Not connected" with the source it needs; a count that could not be read is
 * `null`, never 0.
 */
import { DASHBOARD_LIMITS, dayKey, field, friendlyError, list, notSetUp, safeUrl, section, str, type DashboardSnapshot, type SectionName, type TodayItem, type Tone } from "./owner-dashboard.ts";
import { ownerReleaseActions, PROJECT_DASHBOARDS, type ProjectDashboardConfig, type ProjectDelivery, type ProjectPull, type ProjectStory } from "./owner-dashboard-projects.ts";
import { isAccessError, ownerWaitGroups, refusedSources, releaseGapRows, tokenLines } from "./owner-dashboard-workspace.ts";
import { isRulesInventory, rulesState, type RulesRepo } from "./shared-rules.ts";

const DAY_MS = 86_400_000;

/** The saved delivery section, with the merged pull requests the GitHub tick adds to it. */
export type SavedProjectDelivery = ProjectDelivery & { merges?: { repo: string; at: string; url: string; title: string }[]; partialMerges?: string[] };

/** One picker option. `value` "" is Overview; the rest are project slugs, in the owner's order. */
export interface PickerOption { value: string; label: string }

/** The project picker's options (#470): Overview first, then the nine project pages. */
export const DASHBOARD_PICKER: readonly PickerOption[] = [
  { value: "", label: "Overview (all projects)" },
  ...PROJECT_DASHBOARDS.map((project) => ({ value: project.slug, label: project.name })),
];

/**
 * Picks the owner wants that no saved source can fill yet (#470). Each one renders as a
 * "Not connected" card or tile that names the source it needs, never sample data: `source`
 * is the short name a tile shows, `need` the sentence a card shows. The list is the scope of
 * the follow-up story that connects them.
 */
export const MISSING_SOURCES = {
  appsScript: { title: "Apps Script projects", source: "Apps Script API", need: "Needs a read of the owner's Apps Script projects (Apps Script API, script.projects list)." },
  rawSecrets: { title: "Raw secret file in Drive", source: "a Drive secrets scan", need: "Needs a Drive search for files that look like secrets (names only, never contents)." },
  sharedSkills: { title: "Shared skills in platform", source: "a platform skills read", need: "Needs a GitHub read of the skills folders in GemsForge/platform." },
  agentRules: { title: "Scheduled agents on the newest rules", source: "agent prompt versions", need: "Needs each scheduled agent's prompt version from GemsForge/platform." },
  scheduledAgents: { title: "Scheduled agents", source: "agent schedules", need: "Needs the scheduled agents' run times (Recap, Scrum Master and the others) from GemsForge/platform." },
  rulesProof: { title: "Proof the rules are used", source: "a PR body scan", need: "Needs a scan of pull request bodies for their Rules used line and the skills they name." },
  renewals: { title: "Subscription renewals", source: "a renewals list", need: "Needs a renewals list (service, plan, renewal date), for example a Renewals tab on the configuration Sheet." },
  uiComponents: { title: "Components built", source: "the UI catalog", need: "Needs the @gemsforge/ui catalog and package registry; closed stories alone are not evidence." },
  mailVolume: { title: "Mail volume", source: "Gmail counts", need: "Needs Gmail message counts per day (Gmail API, labels and history)." },
  mailLabels: { title: "Labels in use", source: "Gmail labels", need: "Needs Gmail's label list with thread counts." },
  unanswered: { title: "Threads that look unanswered", source: "a Gmail thread read", need: "Needs a Gmail read of threads whose last message is not yours. Mail to answer counts threads labelled for follow-up." },
  unlabelled: { title: "Inbox mail with no label", source: "Gmail inbox counts", need: "Needs Gmail's inbox count with and without user labels." },
  driveCleanup: { title: "Drive cleanup status", source: "a My Drive root read", need: "Needs a Drive read of files in the My Drive root and a cleanup target." },
  driveFolders: { title: "Drive folder hierarchy", source: "project Drive folders", need: "Needs this project's Drive folders added to its dashboard configuration." },
  secrets: { title: "Secrets: Owner Dashboard Script properties", source: "Script property names", need: "Needs the Apps Script project's property names (values are never read or shown)." },
  booking: { title: "Booking", source: "booking pages", need: "Needs the booking pages (the discovery call, client booking pages and the portfolio Book a call button) and their next bookings." },
  notebooks: { title: "Gemini notebooks", source: "a notebooks list", need: "Needs the planned notebooks list and which ones exist." },
  claudeThreads: { title: "Claude threads", source: "a Claude threads list", need: "Needs a list of Claude threads that touched this project's repositories." },
} as const satisfies Record<string, { title: string; source: string; need: string }>;

export type MissingSource = keyof typeof MISSING_SOURCES;

/** Story labels that mean work has started on a story. */
const ACTIVE_LABELS = new Set(["in progress", "in review", "ready for pr", "changes requested", "qa"]);
/** A story untouched this many days counts as stale work. */
export const STALE_STORY_DAYS = 14;

/** The saved delivery data, or null for snapshots written before it existed. */
export function savedDelivery(snapshot: DashboardSnapshot | null): SavedProjectDelivery | null {
  const part = section(snapshot, "projectDelivery");
  return field(part.value, "repos") && field(part.value, "errors") ? part.value as SavedProjectDelivery : null;
}

/** Every configured repository, once, in picker order. */
export const DASHBOARD_REPOS: readonly string[] = [...new Set(PROJECT_DASHBOARDS.flatMap((project) => project.githubRepos))];

/** A story with the repository it came from. */
export type RepoStory = ProjectStory & { repo: string };

/** Open stories saved for these repositories (all configured repositories by default). */
export function deliveryStories(saved: SavedProjectDelivery | null, repos: readonly string[] = DASHBOARD_REPOS): RepoStory[] {
  return repos.flatMap((repo) => (saved?.repos[repo]?.issues ?? []).map((story) => ({ ...story, repo })));
}

/** Stories with a label that says work has started. */
export function inProgressStories(stories: readonly RepoStory[]): RepoStory[] {
  return stories.filter((story) => story.labels.some((label) => ACTIVE_LABELS.has(label)));
}

/** Stories labelled as planned or for later, oldest update first as GitHub sends them. */
export function plannedStories(stories: readonly RepoStory[]): RepoStory[] {
  return stories.filter((story) => story.labels.some((label) => label === "future" || label === "backlog" || label === "planned" || label === "ready"));
}

/**
 * Stale work: open stories untouched for {@link STALE_STORY_DAYS} days or more, split into the
 * ones that look finished (QA, done, ready for review) and the ones never started.
 */
export function staleWork(stories: readonly RepoStory[], now: Date): { finished: RepoStory[]; notStarted: RepoStory[]; count: number } {
  const old = stories.filter((story) => { const at = Date.parse(story.at); return Number.isFinite(at) && now.getTime() - at >= STALE_STORY_DAYS * DAY_MS; });
  return {
    finished: old.filter((story) => story.labels.some((label) => label === "qa" || label === "done" || label === "ready for review")),
    notStarted: old.filter((story) => story.labels.some((label) => label === "backlog" || label === "planned" || label === "ready" || label === "future")),
    count: old.length,
  };
}

/** Whether every one of these repositories has a full saved story list (not cut at the first 60). */
export function storiesComplete(saved: SavedProjectDelivery | null, repos: readonly string[] = DASHBOARD_REPOS): boolean {
  return repos.every((repo) => { const row = saved?.repos[repo]; return Boolean(row) && row!.openIssues === row!.issues.length; });
}

/**
 * Merged pull requests per day for the last seven days (Eastern days, oldest first). `known` is
 * false when GitHub's merge list is missing or partial for any of the repositories, so the chart
 * says so instead of showing low bars.
 */
export function mergesPerDay(saved: SavedProjectDelivery | null, now: Date, repos?: readonly string[]): { known: boolean; days: { day: string; count: number }[]; total: number; merges: NonNullable<SavedProjectDelivery["merges"]> } {
  const days = Array.from({ length: 7 }, (_, i) => dayKey(new Date(now.getTime() - (6 - i) * DAY_MS)));
  const inScope = (repo: string) => !repos || repos.some((name) => name.toLowerCase() === repo.toLowerCase());
  const merges = (saved?.merges ?? []).filter((row) => inScope(row.repo) && days.includes(dayKey(new Date(row.at))));
  const scope = repos ?? DASHBOARD_REPOS;
  const known = Boolean(saved?.merges) && scope.every((repo) => !saved?.partialMerges?.includes(repo)) && (!repos || repos.every((repo) => Boolean(saved?.repos[repo])));
  return { known, days: days.map((day) => ({ day, count: merges.filter((row) => dayKey(new Date(row.at)) === day).length })), total: merges.length, merges };
}

/** Merged pull requests saved since the earliest one the GitHub tick kept, with that day. */
export function mergedSince(saved: SavedProjectDelivery | null): { count: number; since: string } | null {
  const merges = saved?.merges;
  if (!merges) return null;
  const since = merges.map((row) => dayKey(new Date(row.at))).sort()[0] ?? "";
  return { count: merges.length, since };
}

/** Open pull requests saved for these repositories, or null when any list is missing or cut short. */
export function openPulls(saved: SavedProjectDelivery | null, repos: readonly string[] = DASHBOARD_REPOS): (ProjectPull & { repo: string })[] | null {
  if (!repos.length || repos.some((repo) => !saved?.repos[repo] || saved.repos[repo].openPulls !== saved.repos[repo].pulls.length)) return null;
  return repos.flatMap((repo) => saved!.repos[repo].pulls.map((pull) => ({ ...pull, repo })));
}

/** Release pull requests waiting on the owner's yes, from Waiting on you; null before the first read. */
export function releasesWaiting(snapshot: DashboardSnapshot | null): number | null {
  const part = section(snapshot, "ownerWaits");
  if (part.value === null) return null;
  return ownerWaitGroups(snapshot).find((group) => group.kind === "release")?.items.length ?? 0;
}

/** Shared rules for some repositories: the newest platform version and how many repositories run it on both branches. */
export function rulesCoverage(snapshot: DashboardSnapshot | null, repos: readonly string[]): { reference: string | null; current: number; total: number; rows: RulesRepo[] } | null {
  const value = section(snapshot, "sharedRules").value;
  if (!isRulesInventory(value)) return null;
  const wanted = new Set(repos.map((repo) => repo.toLowerCase()));
  const rows = (Array.isArray(value.repos) ? value.repos : []).filter((row) => wanted.has(row.name.toLowerCase()));
  const current = rows.filter((row) => rulesState(row.staging, value.reference) === "current" && rulesState(row.live, value.reference) === "current").length;
  return { reference: value.reference, current, total: repos.length, rows };
}

/** One place the chain breaks: what, why, who takes the next step and where to start. */
export interface ChainBreak { id: string; what: string; why: string; who: { tone: "you" | "agent"; text: string }; tone: "bad" | "warn"; url: string | null }

/** Sections whose failed refresh counts as a break in the chain, with the name the card uses. */
const SOURCE_NAMES: Partial<Record<SectionName, string>> = {
  projects: "Notion projects", tasks: "Notion tasks", calendar: "Google Calendar", mail: "Gmail follow-ups", cloudflare: "Cloudflare site health",
  hosted: "Cloudflare hosting", goals: "Notion goals", devtime: "Hours", recaps: "Gmail recaps", drive: "Drive files", notionPages: "Notion pages",
  documents: "Drive work folders", timeLog: "Time Log", limits: "Limits and access", ownerWaits: "GitHub waiting on you", releaseGap: "GitHub release gap",
  docHealth: "Doc Catalog", sharedRules: "Shared agent rules",
};

/**
 * Where the chain breaks, and who fixes it (#470, picked for both views). Refused access and
 * expired tokens are the owner's to fix (only the owner holds the settings); a source that failed
 * for another reason gets an agent's fix story; a repository the request budget did not reach
 * fixes itself on a later refresh. With `repos`, only that project's repositories count.
 */
export function chainBreaks(snapshot: DashboardSnapshot | null, now: Date, repos?: readonly string[]): ChainBreak[] {
  const breaks: ChainBreak[] = [];
  if (!snapshot) return breaks;
  if (!repos) {
    const refused = refusedSources(snapshot);
    for (const row of refused) breaks.push({ id: `refused-${row.source}`, what: row.source, why: `Access refused. ${row.fix}`, who: { tone: "you", text: "update the setting named here" }, tone: "bad", url: "#dash-limits-heading" });
    for (const line of tokenLines(snapshot, now).filter((token) => token.tone === "bad")) {
      breaks.push({ id: `token-${line.setting}`, what: line.service, why: `${line.setting}: ${line.text}.`, who: { tone: "you", text: "renew the token" }, tone: "bad", url: "#dash-limits-heading" });
    }
    for (const [name, label] of Object.entries(SOURCE_NAMES) as [SectionName, string][]) {
      const part = section(snapshot, name);
      // Refused access is already listed above, with its setting.
      if (!snapshot.sections[name] || !part.error || notSetUp(part) || isAccessError(part.error)) continue;
      breaks.push({ id: `source-${name}`, what: label, why: `${friendlyError(part.error, label)} The last good data stays on screen, marked stale.`, who: { tone: "agent", text: "opens a fix story from this error" }, tone: "warn", url: null });
    }
  }
  const saved = savedDelivery(snapshot);
  for (const repo of repos ?? DASHBOARD_REPOS) {
    const error = saved?.errors[repo];
    if (!error) continue;
    const budget = /budget/i.test(error);
    breaks.push({ id: `delivery-${repo}`, what: repo, why: `${error}${saved?.repos[repo] ? " Its last details stay on screen." : ""}`,
      who: budget ? { tone: "agent", text: "reads it on the next refresh" } : { tone: "you", text: `check GITHUB_TOKEN_${repo.split("/")[0].toUpperCase().replace(/[^A-Z0-9]/g, "_")} or GITHUB_TOKEN can read it` },
      tone: budget ? "warn" : "bad", url: `https://github.com/${repo}` });
  }
  const rules = repos ? rulesCoverage(snapshot, repos) : (() => { const value = section(snapshot, "sharedRules").value; return isRulesInventory(value) ? { reference: value.reference, rows: value.repos } : null; })();
  for (const row of rules?.rows ?? []) {
    const states = [rulesState(row.staging, rules!.reference), rulesState(row.live, rules!.reference)];
    if (!states.some((state) => state === "behind" || state === "not installed")) continue;
    breaks.push({ id: `rules-${row.name}`, what: row.name, why: `Shared rules ${states.includes("not installed") ? "not installed" : "behind"} (staging ${states[0]}, production ${states[1]}).`,
      who: row.installPr ? { tone: "you", text: "merge the install PR" } : { tone: "agent", text: "runs the platform installer" }, tone: "warn", url: row.installPr ?? `https://github.com/${row.name}` });
  }
  return breaks;
}

/** Today items sorted most urgent first (#470): Broken, then Needs you, then Not connected, then the rest. */
export function urgentFirst(items: readonly TodayItem[]): TodayItem[] {
  const rank: Record<Tone, number> = { bad: 0, warn: 1, quiet: 2, ok: 3 };
  return items.map((item, index) => ({ item, index })).sort((a, b) => rank[a.item.tone] - rank[b.item.tone] || a.index - b.index).map(({ item }) => item);
}

/**
 * A project page's Today list (#470, "Only this project"): release pull requests waiting on the
 * owner, reviews and decisions in its repositories, stories merged to staging but not live, and
 * repositories GitHub could not read. Most urgent first, at most five.
 */
export function projectToday(snapshot: DashboardSnapshot | null, project: ProjectDashboardConfig): TodayItem[] {
  const items: TodayItem[] = [];
  const saved = savedDelivery(snapshot);
  const own = (repo: string) => project.githubRepos.some((name) => name.toLowerCase() === repo.toLowerCase());
  for (const repo of project.githubRepos) if (saved?.errors[repo] && !/budget/i.test(saved.errors[repo])) items.push({ text: `GitHub could not read ${repo}`, tone: "bad", url: `https://github.com/${repo}` });
  const releases = ownerReleaseActions(project, saved);
  for (const pull of releases) items.push({ text: `Release waits on your yes: ${pull.title}`, tone: "warn", url: pull.url });
  const listed = new Set(releases.map((pull) => pull.url));
  for (const group of ownerWaitGroups(snapshot)) for (const wait of group.items) {
    if (!own(wait.repo) || listed.has(wait.url)) continue;
    items.push({ text: `${group.label}: ${wait.title}`, tone: "warn", url: wait.url });
  }
  for (const row of releaseGapRows(snapshot).rows) {
    if (!own(row.repo) || !row.ahead || releases.length) continue;
    items.push({ text: `${row.stories.length || row.ahead} ${row.stories.length === 1 || (!row.stories.length && row.ahead === 1) ? (row.stories.length ? "story is" : "commit is") : (row.stories.length ? "stories are" : "commits are")} on staging, not live`, tone: "warn", url: safeUrl(row.compareUrl) });
  }
  return urgentFirst(items).slice(0, DASHBOARD_LIMITS.today);
}

/** A project page's short answer (#470), for example "1 release waits on your yes; 2 stories are planned next." */
export function projectShortAnswer(snapshot: DashboardSnapshot | null, project: ProjectDashboardConfig): string {
  if (!project.githubRepos.length) return project.googleWorkspace ? "Google data that has a source is below; the rest says what it needs." : "This project has no repository or data source connected yet.";
  const saved = savedDelivery(snapshot);
  if (!saved) return "Waiting for the first project refresh.";
  const releases = ownerReleaseActions(project, saved).length;
  const planned = plannedStories(deliveryStories(saved, project.githubRepos)).length;
  const parts = [
    releases ? `${releases} ${releases === 1 ? "release waits" : "releases wait"} on your yes` : "No release waits on you",
    `${planned} ${planned === 1 ? "story is" : "stories are"} planned next`,
  ];
  return `${parts.join("; ")}.`;
}

/** Google Sites among the hosted projects (#470, Google page tile); null before Hosted projects is read. */
export function googleSites(snapshot: DashboardSnapshot | null): number | null {
  const part = section(snapshot, "hosted");
  if (part.value === null) return null;
  return list(field(part.value, "projects")).filter((row) => str(row.host) === "google-sites").length;
}

/** Days between a story's last update and now, for its list note. */
export const daysOld = (at: string, now: Date): number | null => { const t = Date.parse(at); return Number.isFinite(t) ? Math.max(0, Math.floor((now.getTime() - t) / DAY_MS)) : null; };
