/**
 * Shared R2 keys and switches for the owner dashboard (#209–#211), kept in
 * one module so the ingest and the Worker refresh do not import each other.
 * Nothing under `owner/` is read by a public route.
 */
import type { SectionName } from "./owner-dashboard.ts";

/** The one stored snapshot the studio page reads. */
export const SNAPSHOT_KEY = "owner/dashboard/snapshot.json";
/** R2 custom metadata key holding the timestamp of the last accepted Apps Script push. */
export const INGEST_TIMESTAMP_META = "ingestTimestamp";
/** Sheet mappings pushed by Apps Script; read by every Worker refresh. */
export const CONFIG_KEY = "owner/dashboard/config.json";
/** Raw reader results kept between Worker refresh runs. */
export const STATE_KEY = "owner/dashboard/worker-state.json";
/** Sections the Worker owns while `DASHBOARD_WORKER_REFRESH` is on. */
export const WORKER_SECTIONS: readonly SectionName[] = ["projects", "tasks", "cloudflare", "activity"];
/** Whether the Worker refresh is switched on (`DASHBOARD_WORKER_REFRESH=on`). */
export const workerRefreshOn = (env: { DASHBOARD_WORKER_REFRESH?: string }) => env.DASHBOARD_WORKER_REFRESH === "on";
