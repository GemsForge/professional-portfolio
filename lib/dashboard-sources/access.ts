/**
 * Access data source (#468): token expiry and rate limits for the GitHub and
 * Cloudflare tokens the dashboard uses. Read-only.
 */
import type { SourceContext } from "./context.ts";
import { loadLimits, type LimitsValue } from "../owner-dashboard-workspace.ts";

/** Token expiry dates and the GitHub rate limit; `githubOwner` picks which GitHub token to check. */
export const getLimits = (ctx: SourceContext, githubOwner: string): Promise<LimitsValue> =>
  loadLimits(ctx.fetcher, ctx.budget, ctx.env, githubOwner);
