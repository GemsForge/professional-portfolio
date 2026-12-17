/**
 * Cloudflare data source (#468): site health, hosted projects and cron usage.
 * Read-only; Studio never writes to Cloudflare.
 */
import type { SourceContext, DashboardConfig } from "./context.ts";
import { loadCloudflare, loadCronUsage, type CronCache, type WorkerScriptRef } from "../owner-dashboard-sources.ts";
import { loadHosted } from "../owner-dashboard-status.ts";

/** Uptime, 24-hour errors and last deploy for each mapped site. */
export const getSites = (ctx: SourceContext, config: DashboardConfig) =>
  loadCloudflare(ctx.fetcher, ctx.budget, ctx.env, config, ctx.now);

/** Every Worker and Pages project per account, joined with this run's site checks. Fills `scripts` for {@link getCronUsage}. */
export const getHosted = (ctx: SourceContext, accounts: { id: string; label: string }[], sites: Parameters<typeof loadHosted>[4], external: Parameters<typeof loadHosted>[5], scripts?: Map<string, WorkerScriptRef[]>) =>
  loadHosted(ctx.fetcher, ctx.budget, ctx.env, accounts, sites, external, scripts);

/** Cron Triggers used per account against the plan limit, reusing saved schedules where nothing changed. */
export const getCronUsage = (ctx: SourceContext, accounts: { id: string; label: string }[], scripts: Map<string, WorkerScriptRef[]>, cache: CronCache, limit: number) =>
  loadCronUsage(ctx.fetcher, ctx.budget, ctx.env, accounts, scripts, cache, { now: ctx.now, limit });
