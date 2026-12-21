/**
 * GemLife data source (PORT-337): the owner's hosted database, reached
 * through its Cloudflare Tunnel with an Access service token.
 *
 * Getters: projects, goals and services. Setter: {@link setGoal} saves one
 * new goal through GemLife's validated route. {@link isOn} says whether the
 * three GemLife secrets are set; until they are, the refresh reads Notion.
 * The routes are an assumed contract until GemsForge/GemsForgeAPI#580 ships
 * (see `lib/owner-dashboard-gemlife.ts`).
 */
import type { SourceContext } from "./context.ts";
import { gemlifeOn, loadLifeGoals, loadLifeProjects, loadLifeServices, saveLifeGoal, type GoalInput, type LifeGoal, type LifeProject, type LifeService } from "../owner-dashboard-gemlife.ts";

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
