/**
 * GitHub data source (#468): every dashboard read of GitHub, plus its one write.
 *
 * Getters: project board stages and merged pull requests, goal milestones,
 * commit hours, the newest commit day, owner waits, the release gap, the
 * shared-rules inventory and per-project delivery. Setter: {@link setRelease}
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

/** Starts the release workflow for the picked commits. The owner's click in Studio is the approval. */
export const setRelease = (ctx: Pick<SourceContext, "fetcher"> & { env: ReleaseEnv }, picks: { repo: string; sha: string }[]) =>
  dispatchRelease(ctx.fetcher, ctx.env, picks);
