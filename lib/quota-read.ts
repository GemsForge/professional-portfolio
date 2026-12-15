/** Bounded retries for dashboard reads (#408). Writes and token exchanges never use this helper. */
import { quotaRetry } from "./integration-register.ts";
import type { Budget, Fetcher } from "./owner-dashboard-sources.ts";

/** Reads at most twice, spending the same subrequest budget as the caller.
 * Explicit long-window exhaustion suppresses further reads of that API in this refresh.
 */
export async function quotaRead(fetcher: Fetcher, budget: Budget, url: string, init: RequestInit,
  wait: (ms: number) => Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms)), readOnlyPost = false): Promise<Response> {
  if (init.method && init.method.toUpperCase() !== "GET" && !(readOnlyPost && init.method.toUpperCase() === "POST")) throw new Error("Quota retries require a read.");
  const parsed = new URL(url);
  const scope = parsed.origin + "/" + parsed.pathname.split("/")[1];
  if (budget.exhausted.has(scope)) throw new Error("Source API quota exhausted; retry after its reset.");
  for (let attempt = 0; ; attempt++) {
    budget.take();
    const response = await fetcher(url, init);
    if (response.status !== 429 && response.status !== 403) return response;
    const body = await response.clone().text().catch(() => "");
    const long = /(?:daily|monthly|per.day|per.month|insufficient.quota|quota.exhausted|billing.limit)/i.test(body);
    const rate = response.status === 429 || /(?:userRateLimitExceeded|rateLimitExceeded|rate.limit.exceeded)/i.test(body);
    if (!rate && !long) return response;
    if (long) budget.exhausted.add(scope);
    const retry = response.headers.get("Retry-After");
    const decision = quotaRetry(429, retry, long);
    if (!long && attempt === 0 && (decision.delayMs !== null || !retry)) {
      await wait(decision.delayMs ?? 250);
      continue;
    }
    const hint = retry && /^\d{1,8}$/.test(retry.trim()) ? ` Retry after ${retry.trim()} seconds.` : "";
    throw new Error(`Source API quota exceeded (HTTP ${response.status}).${hint}`);
  }
}
