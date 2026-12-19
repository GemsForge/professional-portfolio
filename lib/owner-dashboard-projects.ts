/**
 * Configuration for one Studio project page (#364, #470). Unbound sources stay hidden or
 * read "Not connected" with the source they need; a page never shows sample numbers.
 */
export interface ProjectDashboardConfig {
  /** Stable bookmark slug: `/admin/dashboard?project=<slug>`. Never rename one; add an alias instead. */
  slug: string;
  name: string;
  /** Shorter slugs that open the same page (#470), such as `aura` for `aura-logbook`. */
  aliases?: readonly string[];
  /** Repositories read for delivery data. Empty for a project with no repository (its GitHub parts read "Not connected"). */
  githubRepos: readonly string[];
  /** The page also shows the Google section (#470): Apps Script, secrets, booking, notebooks and Google Sites. */
  googleWorkspace?: boolean;
  cloudflareProjects?: readonly string[];
  notionGoalPage?: string;
  notionTaskDatabase?: string;
  timeLogLabel?: string;
  recapLabel?: string;
  releaseLanes?: { staging: string; production: string };
  uiLibraryCompleteness?: boolean;
}

const LANES = { staging: "staging", production: "master" } as const;

/**
 * The nine project pages, in the picker's order (owner's picks on #470, 17 Dec 2026).
 * Slugs are part of the bookmarked dashboard URL: `aura-logbook` and `ui-library` keep their
 * #364 bookmarks, with `aura` and `ui` as aliases. Every repository listed here costs one
 * budgeted GitHub request on the progress tick, read oldest first (see `readProjectDelivery`).
 * Gem Life Console reads only its GitHub repository; no GemLife data is read or written (#337).
 */
export const PROJECT_DASHBOARDS: readonly ProjectDashboardConfig[] = [
  { slug: "portfolio", name: "Portfolio and Studio", githubRepos: ["GemsForge/professional-portfolio"], releaseLanes: { staging: "staging", production: "main" } },
  { slug: "devwiki", name: "Dev Wiki", githubRepos: ["GemsForge/dev-wiki-api"], releaseLanes: LANES },
  { slug: "aura-logbook", aliases: ["aura"], name: "Aura Logbook", githubRepos: ["GemsForge/aura-logbook-api"], timeLogLabel: "Aura Logbook", releaseLanes: LANES },
  { slug: "tax", name: "Tax Client Platform", githubRepos: ["GemsForge-LLC/tax-client-platform"], releaseLanes: LANES },
  { slug: "engine", name: "Dev Engine (platform)", githubRepos: ["GemsForge/platform"], releaseLanes: LANES },
  { slug: "ui-library", aliases: ["ui"], name: "UI Library", githubRepos: ["GemsForge/ui"], timeLogLabel: "GemsForge UI", releaseLanes: LANES, uiLibraryCompleteness: true },
  { slug: "google", name: "Google Workspace", githubRepos: [], googleWorkspace: true },
  { slug: "gemlife", name: "GemsForge API / Gem Life Console", githubRepos: ["GemsForge/GemsForgeAPI"], releaseLanes: LANES },
  { slug: "manual", name: "Gem Life Manual", githubRepos: [] },
];

/** A project's logo for the dashboard (#377). `src` is null when the logo file isn't in the repository yet. */
export interface ProjectLogo { key: "gemsforge" | "aura-logbook" | "capital-tax-pros"; src: string | null; mark: string; }

/**
 * Picks the logo shown in front of a project name (#377). Aura Logbook and
 * Capital Tax Pros have their own logos; every other project (Portfolio,
 * GemsForge, DevWiki, UI library…) is a GemsForge project and uses its logo.
 * Capital Tax Pros' tile comes from the client's site icon (client-seed icon-192).
 */
export function projectLogo(name: string): ProjectLogo {
  if (/aura/i.test(name)) return { key: "aura-logbook", src: "/assets/auralogbook-tour/aura-logbook-approved.webp", mark: "AL" };
  if (/capital\s*tax/i.test(name)) return { key: "capital-tax-pros", src: "/assets/project-logos/capital-tax-pros.png", mark: "CTP" };
  return { key: "gemsforge", src: "/assets/gemsforge-logo.png", mark: "GF" };
}

/** Board stages in the one order every project lane uses (#377), first to last. */
export const STAGE_ORDER = ["backlog", "todo", "ready", "in progress", "in review", "approved", "done"] as const;

/**
 * Sorts a lane's stage counts into STAGE_ORDER (#377), so Backlog, In review
 * and Done sit in the same place on every row whatever order the board sent.
 * Names are matched without case or spaces ("To do" = "Todo"); an unknown stage
 * keeps its place among the other unknowns, after the known ones before Done.
 */
export function orderStages<T>(stages: readonly (readonly [string, T])[]): [string, T][] {
  const norm = (name: string) => name.toLowerCase().replace(/[\s_-]+/g, " ").replace(/^to do$/, "todo").trim();
  const done = STAGE_ORDER.indexOf("done");
  const rank = (name: string) => { const i = (STAGE_ORDER as readonly string[]).indexOf(norm(name)); return i === -1 ? done - 0.5 : i; };
  return stages.map((row, index) => ({ row, index })).sort((a, b) => rank(a.row[0]) - rank(b.row[0]) || a.index - b.index).map(({ row }) => [row[0], row[1]]);
}

/**
 * The project page a `?project=` value opens: its slug or one of its aliases, ignoring case.
 * `overview`, an empty value and a bad or old bookmark fall back to Overview (undefined).
 */
export function projectDashboard(slug: string | null): ProjectDashboardConfig | undefined {
  const key = slug?.trim().toLowerCase();
  if (!key) return undefined;
  return PROJECT_DASHBOARDS.find((project) => project.slug === key || project.aliases?.includes(key));
}

/** Relative URLs retain the existing owner gate and work with browser history. */
export const projectDashboardHref = (slug?: string) => slug ? `/admin/dashboard?project=${encodeURIComponent(slug)}` : "/admin/dashboard";

/** Records projected from configured repositories, without credentials or raw API payloads. */
export interface ProjectStory { title: string; url: string; at: string; labels: string[]; }
export interface ProjectPull { title: string; url: string; head: string; base: string; draft: boolean; }
export interface RepoDelivery {
  repo: string;
  at: string;
  openIssues: number;
  closedIssues: number;
  openPulls: number;
  issues: ProjectStory[];
  pulls: ProjectPull[];
  staging: string;
  production: string;
}
export interface ProjectDelivery {
  repos: Record<string, RepoDelivery>;
  errors: Record<string, string>;
}

/**
 * A release branch by the GemsForge convention: `chore/<KEY>-<issue>-release-<date>` (for example
 * `chore/PORT-505-release-2026-12-18`), or the older `chore/<issue>-release-<date>` (QA on #470).
 */
export const RELEASE_BRANCH = /^chore\/(?:[A-Za-z][A-Za-z0-9]*-)?\d+-release-/;

/** A non-draft release to the production branch is an explicit owner action. */
export function ownerReleaseActions(project: ProjectDashboardConfig, data: ProjectDelivery | null): ProjectPull[] {
  const branches = project.releaseLanes;
  if (!branches || !data) return [];
  return project.githubRepos.flatMap((repo) => (data.repos[repo]?.pulls ?? [])
    .filter((pull) => !pull.draft && pull.base === branches.production && RELEASE_BRANCH.test(pull.head)));
}

/** Do not turn an old, unreadable or truncated list into a verified count. */
export function completeProjectMetric(project: ProjectDashboardConfig, data: ProjectDelivery | null, count: "openIssues" | "openPulls"): number | null {
  if (!data || !project.githubRepos.length) return null;
  const totals = project.githubRepos.map((repo) => !data.errors[repo] ? data.repos[repo]?.[count] : undefined);
  return totals.every((total) => typeof total === "number") ? totals.reduce<number>((sum, total) => sum + (total ?? 0), 0) : null;
}
