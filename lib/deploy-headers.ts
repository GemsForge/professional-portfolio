/**
 * Deployment stamp for Worker responses (#162/#163).
 *
 * Every response the Worker produces carries `X-Deploy-Environment` and
 * `X-Deploy-Sha`, taken from the build-time vars written by `vite.config.ts`
 * (see `scripts/deploy-environments.mjs`). The deploy workflow's smoke check
 * reads them to prove the live site serves the merged commit. Staging also
 * adds `X-Robots-Tag: noindex, nofollow` so it never competes with production
 * in search results. Static files served directly by the assets layer skip
 * the Worker and so carry no stamp.
 */

type DeployEnv = { DEPLOY_ENVIRONMENT?: string; DEPLOY_SHA?: string };

/**
 * Returns `response` with the deployment headers added. Redirect and other
 * responses with immutable headers are copied first; bodies stream unchanged.
 *
 * @param response Response produced by the site.
 * @param env Worker environment holding `DEPLOY_ENVIRONMENT` and `DEPLOY_SHA`.
 */
export function withDeployHeaders(response: Response, env: DeployEnv): Response {
  if (!env.DEPLOY_ENVIRONMENT) return response;
  // WebSocket upgrades must be returned as-is.
  if (response.status === 101) return response;
  const stamped = new Response(response.body, response);
  stamped.headers.set("X-Deploy-Environment", env.DEPLOY_ENVIRONMENT);
  stamped.headers.set("X-Deploy-Sha", env.DEPLOY_SHA || "local");
  if (env.DEPLOY_ENVIRONMENT !== "production") stamped.headers.set("X-Robots-Tag", "noindex, nofollow");
  return stamped;
}
