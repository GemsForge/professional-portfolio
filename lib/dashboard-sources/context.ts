/**
 * Shared context for the dashboard data sources (#468).
 *
 * Every getter and setter in `lib/dashboard-sources/` takes one
 * {@link SourceContext}: the request function, the run's request budget
 * (Workers Free allows 50 subrequests per run), the Worker secrets and the
 * run's clock. Tests pass a stub `fetcher` and a fixed `now`, so no getter
 * ever reaches the network in a test.
 */
import { Budget, type Fetcher, type SourceEnv } from "../owner-dashboard-sources.ts";
import type { GoogleEnv } from "../owner-dashboard-google.ts";
import type { GemLifeEnv } from "../owner-dashboard-gemlife.ts";

export { Budget, BudgetExceeded, type DashboardConfig, type Fetcher, type SourceEnv } from "../owner-dashboard-sources.ts";

/** What one refresh run hands to every source. */
export interface SourceContext {
  /** Sends one HTTP request; `fetch` in the Worker, a stub in tests. */
  fetcher: Fetcher;
  /** Counts requests so one run stays under the subrequest limit. */
  budget: Budget;
  /** Worker secrets: GitHub, Notion, Cloudflare, Google and GemLife. */
  env: SourceEnv & GoogleEnv & GemLifeEnv;
  /** The run's clock. */
  now: Date;
}

/** Builds a context with a fresh budget; `fetcher` defaults to the global `fetch`. */
export function sourceContext(env: SourceEnv & GoogleEnv & GemLifeEnv, options: { fetcher?: Fetcher; now?: Date; budget?: Budget } = {}): SourceContext {
  return {
    fetcher: options.fetcher ?? ((input, init) => fetch(input, init)),
    budget: options.budget ?? new Budget(),
    env,
    now: options.now ?? new Date(),
  };
}
