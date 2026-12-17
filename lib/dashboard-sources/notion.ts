/**
 * Notion data source (#468): every dashboard read of Notion, plus its one write.
 *
 * Getters: the projects list, My Tasks, goal rows, recently edited pages and
 * the Doc Catalog health. Setter: {@link setGoalProgress} writes Progress and
 * Next step back to goals whose values changed (the only Notion write Studio makes).
 */
import type { SourceContext, DashboardConfig } from "./context.ts";
import { loadNotionProjects, loadTasks, type NotionProject } from "../owner-dashboard-sources.ts";
import { loadGoalRows, loadNotionPages, writeBackGoals, type GoalRow, type GoalView } from "../owner-dashboard-status.ts";
import { loadDocHealth, type DocHealthValue } from "../owner-dashboard-workspace.ts";

/** Every project in the Notion projects list. */
export const getProjects = (ctx: SourceContext, config: DashboardConfig): Promise<NotionProject[]> =>
  loadNotionProjects(ctx.fetcher, ctx.budget, ctx.env, config);

/** Open tasks (overdue and this week) and tasks completed recently. */
export const getTasks = (ctx: SourceContext, config: DashboardConfig) =>
  loadTasks(ctx.fetcher, ctx.budget, ctx.env, config, ctx.now);

/** Every goal in the Goals data source. */
export const getGoals = (ctx: SourceContext, source: string): Promise<GoalRow[]> =>
  loadGoalRows(ctx.fetcher, ctx.budget, ctx.env, source);

/** Writes Progress and Next step to goals whose values changed; returns a note when some could not be written. */
export const setGoalProgress = (ctx: SourceContext, goals: GoalRow[], views: GoalView[]): Promise<string | null> =>
  writeBackGoals(ctx.fetcher, ctx.budget, ctx.env, goals, views);

/** Notion pages edited recently. */
export const getRecentPages = (ctx: SourceContext) =>
  loadNotionPages(ctx.fetcher, ctx.budget, ctx.env);

/** Doc Catalog health: which documents pass each test and when the next audit is. */
export const getDocHealth = (ctx: SourceContext, status: Pick<DashboardConfig["status"], "docCatalogSource" | "docCatalogLink" | "nextDocAudit">): Promise<DocHealthValue> =>
  loadDocHealth(ctx.fetcher, ctx.budget, ctx.env, status);
