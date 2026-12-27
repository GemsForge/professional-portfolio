/**
 * GemLife data source (PORT-337): the owner's hosted database, reached
 * through its Cloudflare Tunnel with an Access service token and a GemLife client token.
 *
 * Getters: projects, goals and services. Setters, through GemLife's validated
 * routes: {@link setGoal} saves one new goal and {@link changeGoal} edits one
 * (PORT-541). {@link isOn} says whether the four GemLife secrets are set; until
 * they are, the refresh reads Notion. The routes are described in
 * `lib/owner-dashboard-gemlife.ts`.
 */
import type { SourceContext } from "./context.ts";
import { editLifeGoal, gemlifeOn, loadLifeGoals, loadLifeProjects, loadLifeServices, saveLifeGoal, type GoalInput, type LifeGoal, type LifeProject, type LifeService } from "../owner-dashboard-gemlife.ts";

/** True when the GemLife secrets are set. */
export const isOn = (ctx: SourceContext): boolean => gemlifeOn(ctx.env);

/** Every project in GemLife. */
export const getProjects = (ctx: SourceContext): Promise<LifeProject[]> => loadLifeProjects(ctx.fetcher, ctx.budget, ctx.env);

/** Every goal in GemLife. */
export const getGoals = (ctx: SourceContext): Promise<LifeGoal[]> => loadLifeGoals(ctx.fetcher, ctx.budget, ctx.env);

/** Every service in GemLife. */
export const getServices = (ctx: SourceContext): Promise<LifeService[]> => loadLifeServices(ctx.fetcher, ctx.budget, ctx.env);

/** Saves one new goal to GemLife and returns it as saved. */
export const setGoal = (ctx: SourceContext, goal: GoalInput): Promise<LifeGoal> => saveLifeGoal(ctx.fetcher, ctx.budget, ctx.env, goal, ctx.now);

/** Edits one goal in GemLife with only the changed fields; returns it as saved, or null when the reply carries no goal. */
export const changeGoal = (ctx: SourceContext, id: string, changes: Partial<GoalInput>): Promise<LifeGoal | null> => editLifeGoal(ctx.fetcher, ctx.budget, ctx.env, id, changes);
