/** Configuration for Studio project tabs (#364). Unbound sources stay hidden. */
export interface ProjectDashboardConfig {
  slug: string;
  name: string;
  githubRepos: readonly string[];
  cloudflareProjects?: readonly string[];
  notionGoalPage?: string;
  notionTaskDatabase?: string;
  timeLogLabel?: string;
  recapLabel?: string;
  releaseLanes?: { staging: string; production: string };
  uiLibraryCompleteness?: boolean;
}

/** Stable slugs are part of the bookmarked dashboard URL. */
export const PROJECT_DASHBOARDS: readonly ProjectDashboardConfig[] = [
  { slug: "aura-logbook", name: "Aura Logbook", githubRepos: ["GemsForge/aura-logbook-api"], timeLogLabel: "Aura Logbook", releaseLanes: { staging: "staging", production: "master" } },
  { slug: "ui-library", name: "UI library", githubRepos: ["GemsForge/ui"], timeLogLabel: "GemsForge UI", releaseLanes: { staging: "staging", production: "master" }, uiLibraryCompleteness: true },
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

/** A bad or old bookmark falls back to Overview. */
export function projectDashboard(slug: string | null): ProjectDashboardConfig | undefined {
  return PROJECT_DASHBOARDS.find((project) => project.slug === slug);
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

/** A non-draft release to the production branch is an explicit owner action. */
export function ownerReleaseActions(project: ProjectDashboardConfig, data: ProjectDelivery | null): ProjectPull[] {
  const branches = project.releaseLanes;
  if (!branches || !data) return [];
  return project.githubRepos.flatMap((repo) => (data.repos[repo]?.pulls ?? [])
    .filter((pull) => !pull.draft && pull.base === branches.production && /^chore\/\d+-release-/.test(pull.head)));
}

/** Do not turn an old, unreadable or truncated list into a verified count. */
export function completeProjectMetric(project: ProjectDashboardConfig, data: ProjectDelivery | null, count: "openIssues" | "openPulls"): number | null {
  if (!data || !project.githubRepos.length) return null;
  const totals = project.githubRepos.map((repo) => !data.errors[repo] ? data.repos[repo]?.[count] : undefined);
  return totals.every((total) => typeof total === "number") ? totals.reduce<number>((sum, total) => sum + (total ?? 0), 0) : null;
}
