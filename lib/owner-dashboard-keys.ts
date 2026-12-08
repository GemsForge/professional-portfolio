/**
 * Shared R2 keys and switches for the owner dashboard (#209–#212), kept in
 * one module so the read API and the Worker refresh do not import each other.
 * Nothing under `owner/` is read by a public route.
 */

/** The one stored snapshot the studio page reads. */
export const SNAPSHOT_KEY = "owner/dashboard/snapshot.json";
/** Sheet mappings, saved by the Worker's own Sheet read (#212); read by every Worker refresh. */
export const CONFIG_KEY = "owner/dashboard/config.json";
/** Raw reader results kept between Worker refresh runs. */
export const STATE_KEY = "owner/dashboard/worker-state.json";
/** Whether the Worker refresh is switched on (`DASHBOARD_WORKER_REFRESH=on`). */
export const workerRefreshOn = (env: { DASHBOARD_WORKER_REFRESH?: string }) => env.DASHBOARD_WORKER_REFRESH === "on";
