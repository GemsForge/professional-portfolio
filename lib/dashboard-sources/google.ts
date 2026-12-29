/**
 * Google data source (#468): the configuration Sheet, Calendar, Drive, Gmail
 * and the Time Log Sheet, all through one read-only grant. #509 adds the Google
 * Workspace picks: Apps Script projects, secret-looking files, the My Drive root,
 * labels in use and the inbox sample (metadata only, no new scope). #511 adds mail volume, from
 * a sample of the newest messages with the same `gmail.metadata` scope.
 *
 * {@link getGoogleToken} swaps the refresh token for an access token once per
 * run; the other getters take that token. Read-only; Studio never writes to Google.
 */
import type { SourceContext, DashboardConfig } from "./context.ts";
import { googleAccessToken, googleConfigured, loadCalendar, loadDocuments, loadMail, loadSheetConfig, GOOGLE_NOT_SET } from "../owner-dashboard-google.ts";
import { loadRecaps, loadRecentDrive, loadTimeLog, loadTimeLogStatus } from "../owner-dashboard-status.ts";
import { loadAppsScript, loadDriveCleanup, loadInboxThreads, loadMailLabels, loadMailVolume, loadRawSecrets } from "../owner-dashboard-google-picks.ts";

export { GOOGLE_NOT_SET };

/** True when the Google grant secrets are set. */
export const hasGoogle = (ctx: Pick<SourceContext, "env">) => googleConfigured(ctx.env);

/** A short-lived access token for this run. */
export const getGoogleToken = (ctx: SourceContext): Promise<string> =>
  googleAccessToken(ctx.fetcher, ctx.budget, ctx.env);

/** The mappings from the configuration Sheet; keeps `prior` values for tabs that fail. */
export const getSheetConfig = (ctx: SourceContext, token: string, prior: DashboardConfig | null): Promise<DashboardConfig> =>
  loadSheetConfig(ctx.fetcher, ctx.budget, ctx.env, token, prior);

/** Today's and upcoming events from the mapped calendars. */
export const getCalendar = (ctx: SourceContext, token: string, config: DashboardConfig) =>
  loadCalendar(ctx.fetcher, ctx.budget, token, config, ctx.now);

/** Files in the mapped work folders. */
export const getDocuments = (ctx: SourceContext, token: string, config: DashboardConfig) =>
  loadDocuments(ctx.fetcher, ctx.budget, token, config);

/** Drive files edited recently in the mapped folders. */
export const getRecentDrive = (ctx: SourceContext, token: string, folders: DashboardConfig["folders"]) =>
  loadRecentDrive(ctx.fetcher, ctx.budget, token, folders);

/** Unread and follow-up label counts (metadata only, never message content). */
export const getMail = (ctx: SourceContext, token: string) =>
  loadMail(ctx.fetcher, ctx.budget, token);

/** The newest work recap sent per project. */
export const getRecaps = (ctx: SourceContext, token: string) =>
  loadRecaps(ctx.fetcher, ctx.budget, token, ctx.now);

/** Weekly hours from the Time Log Sheet. */
export const getTimeLog = (ctx: SourceContext, token: string, sheetId: string) =>
  loadTimeLog(ctx.fetcher, ctx.budget, token, sheetId, ctx.now);

/** The newest logged day and the Weekly note from the Time Log Sheet. */
export const getTimeLogStatus = (ctx: SourceContext, token: string, sheetId: string) =>
  loadTimeLogStatus(ctx.fetcher, ctx.budget, token, sheetId);

/** Apps Script projects in Drive (#509). */
export const getAppsScript = (ctx: SourceContext, token: string) =>
  loadAppsScript(ctx.fetcher, ctx.budget, token);

/** Files the owner owns whose names look like secrets: names and links only (#509). */
export const getRawSecrets = (ctx: SourceContext, token: string) =>
  loadRawSecrets(ctx.fetcher, ctx.budget, token);

/** Files and folders in the My Drive root, against the `DriveRootTarget` Settings value (#509). */
export const getDriveCleanup = (ctx: SourceContext, token: string, config: DashboardConfig) =>
  loadDriveCleanup(ctx.fetcher, ctx.budget, token, config.status.driveRootTarget);

/** Gmail user labels with their thread counts, and the inbox total (#509). */
export const getMailLabels = (ctx: SourceContext, token: string) =>
  loadMailLabels(ctx.fetcher, ctx.budget, token);

/** The newest inbox threads: how many look unanswered and how many have no label (#509). */
export const getInboxThreads = (ctx: SourceContext, token: string, inboxTotal: number | null) =>
  loadInboxThreads(ctx.fetcher, ctx.budget, token, inboxTotal);

/** Mail received per day for the last 7 days, from the newest 500 inbox messages; days the sample misses are unknown (#511). */
export const getMailVolume = (ctx: SourceContext, token: string) =>
  loadMailVolume(ctx.fetcher, ctx.budget, token, ctx.now);
