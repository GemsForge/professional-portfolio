/**
 * GitHub data source (#468): every dashboard read of GitHub, plus its one write.
 *
 * Getters: project board stages and merged pull requests, goal milestones,
 * commit hours, the newest commit day, owner waits, the release gap, the
 * shared-rules inventory, per-project delivery and the Dev engine picks (#508: PRs opened, proof
 * the rules are used, shared skills and components built) and the scheduled agents with their
 * prompt versions (#511). Setter: {@link setRelease}
 * starts the release workflow (the only GitHub write Studio makes).
 *
 * Each function is the one place its read happens; the refresh and the
 * Studio routes call these, never the loaders behind them.
 */
import type { SourceContext, DashboardConfig } from "./context.ts";
import { loadGitHub, type GitHubProgress } from "../owner-dashboard-sources.ts";
import { loadCommitDevTime, loadLastCommitDay, loadMilestones, type DevTimeValue, type MilestoneProgress } from "../owner-dashboard-status.ts";
import { loadOwnerWaits, loadReleaseGap, type OwnerWaitsValue, type ReleaseGapValue } from "../owner-dashboard-workspace.ts";
import { loadSharedRules } from "../owner-dashboard-shared-rules.ts";
import type { RulesInventory } from "../shared-rules.ts";
import { readProjectDelivery } from "../owner-dashboard-project-delivery.ts";
import type { ProjectDelivery } from "../owner-dashboard-projects.ts";
import { dispatchRelease, type ReleaseEnv } from "../owner-dashboard-release.ts";
import { loadAgentSchedules, loadPrsOpened, loadRulesProof, loadSharedSkills, loadUiComponents, type AgentSchedulesValue, type PrsOpenedValue, type RulesProofValue, type SharedSkillsValue, type UiComponentsValue } from "../owner-dashboard-engine.ts";

/** Project board stage counts, open PRs and merged PRs since `sinceDay`; resumes from `cursor` when the last run hit the budget. */
export const getProjectBoards = (ctx: SourceContext, config: DashboardConfig, sinceDay: string, resume: Pick<GitHubProgress, "projectIds" | "cursor"> | Record<string, never> = {}): Promise<GitHubProgress> =>
  loadGitHub(ctx.fetcher, ctx.budget, ctx.env, config, sinceDay, { projectIds: resume.projectIds, cursor: resume.cursor, now: ctx.now });

/** Progress for each goal milestone URL. */
export const getMilestones = (ctx: SourceContext, urls: string[]): Promise<Record<string, MilestoneProgress>> =>
  loadMilestones(ctx.fetcher, ctx.budget, ctx.env, urls, ctx.now);

/** Weekly hours estimated from commits, used when no Time Log Sheet is set. */
export const getCommitHours = (ctx: SourceContext, repos: string[]): Promise<DevTimeValue> =>
  loadCommitDevTime(ctx.fetcher, ctx.budget, ctx.env, repos, ctx.now);

/** The newest day with a commit across `repos` (YYYY-MM-DD, or empty). */
export const getLastCommitDay = (ctx: SourceContext, repos: string[]): Promise<string> =>
  loadLastCommitDay(ctx.fetcher, ctx.budget, ctx.env, repos);

/** Pull requests and issues waiting on the owner, per account owner. */
export const getOwnerWaits = (ctx: SourceContext, owners: string[]): Promise<OwnerWaitsValue> =>
  loadOwnerWaits(ctx.fetcher, ctx.budget, ctx.env, owners);

/** What is merged to staging but not released, per repository. */
export const getReleaseGap = (ctx: SourceContext, repos: string[], prior: unknown = null): Promise<ReleaseGapValue> =>
  loadReleaseGap(ctx.fetcher, ctx.budget, ctx.env, repos, prior, ctx.now);

/** Which shared-rules version each repository has installed. */
export const getSharedRules = (ctx: SourceContext, prior: RulesInventory | null): Promise<RulesInventory> =>
  loadSharedRules(ctx.fetcher, ctx.budget, ctx.env, prior, ctx.now);

/** Delivery details per project page (stories, PRs, release state). */
export const getProjectDelivery = (ctx: SourceContext, prior?: ProjectDelivery): Promise<ProjectDelivery> =>
  readProjectDelivery(ctx.fetcher, ctx.budget, ctx.env, ctx.now, prior);

/** PRs opened in `repos` since `since` (YYYY-MM-DD), from GitHub search counts (#508). */
export const getPrsOpened = (ctx: SourceContext, repos: readonly string[], since: string): Promise<PrsOpenedValue> =>
  loadPrsOpened(ctx.fetcher, ctx.budget, ctx.env, repos, since);

/** Merged story PRs of the last 7 days scanned for their Rules used line, per owner (#508). */
export const getRulesProof = (ctx: SourceContext, owners: readonly string[]): Promise<RulesProofValue> =>
  loadRulesProof(ctx.fetcher, ctx.budget, ctx.env, owners, ctx.now);

/** The shared skills in GemsForge/platform on staging (#508). */
export const getSharedSkills = (ctx: SourceContext): Promise<SharedSkillsValue> =>
  loadSharedSkills(ctx.fetcher, ctx.budget, ctx.env);

/** Components built in GemsForge/ui: contracts on each branch and the newest publish tag (#508). */
export const getUiComponents = (ctx: SourceContext): Promise<UiComponentsValue> =>
  loadUiComponents(ctx.fetcher, ctx.budget, ctx.env);

/** Scheduled agents from the GemsForge/platform schedule file, with each prompt file's last commit (#511). */
export const getAgentSchedules = (ctx: SourceContext): Promise<AgentSchedulesValue> =>
  loadAgentSchedules(ctx.fetcher, ctx.budget, ctx.env);

/** Starts the release workflow for the picked commits. The owner's click in Studio is the approval. */
export const setRelease = (ctx: Pick<SourceContext, "fetcher"> & { env: ReleaseEnv }, picks: { repo: string; sha: string }[]) =>
  dispatchRelease(ctx.fetcher, ctx.env, picks);
