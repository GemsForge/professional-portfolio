/**
 * Owner-only Goal save for the dashboard (PORT-337).
 *
 * Route (behind the dashboard's owner gate, `private, no-store`, `noindex`):
 * - `GET /api/owner-dashboard/goals` → `{ enabled, projects, statuses }`: whether
 *   GemLife is connected, and the projects a goal can belong to, from the copy
 *   the last refresh saved (no outside request).
 * - `POST /api/owner-dashboard/goals` with `{ name, projectId, status, scope?,
 *   nextStep?, githubRepo?, milestoneNumber? }`: same-origin only. Checks the
 *   fields, saves the goal through GemLife's validated route (one request) and
 *   adds it to the saved Goals section. Answers 201 `{ saved, shown, goal }`.
 *
 * Failures never repeat GemLife's address: 400 with field `errors` for a goal
 * that fails the checks here, 422 when GemLife turns it down, 502 when GemLife
 * cannot be reached (nothing was saved) and 503 while GemLife is not connected.
 */
import { OWNER_DASHBOARD_API } from "./owner-dashboard.ts";
import { STATE_KEY } from "./owner-dashboard-keys.ts";
import { GOAL_STATUSES, GemLifeRejected, gemlifeOn, validateGoal, type GemLifeEnv } from "./owner-dashboard-gemlife.ts";
import { addSavedGoal, type WorkerState } from "./owner-dashboard-refresh.ts";
import { gemlife as gemlifeSource, sourceContext, Budget, type Fetcher, type SourceEnv } from "./dashboard-sources/index.ts";
import type { GoogleEnv } from "./owner-dashboard-google.ts";

/** Owner-only goals route; every response is private and uncached. */
export const OWNER_DASHBOARD_GOALS_API = `${OWNER_DASHBOARD_API}/goals`;

/** What the Goal form needs before it opens. */
export interface GoalFormOptions { enabled: boolean; projects: { id: string; name: string }[]; statuses: readonly string[] }

const PRIVATE_HEADERS = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: PRIVATE_HEADERS });

/** The GemLife projects saved by the last refresh, by name; each `id` is the GemLife id a goal's `projectId` takes. */
async function savedProjects(bucket: R2Bucket | undefined): Promise<{ id: string; name: string }[]> {
  const object = bucket ? await bucket.get(STATE_KEY) : null;
  const state = object ? await object.json<WorkerState>().catch(() => null) : null;
  return (state?.gemlife?.projects ?? []).filter((row) => row.gemlifeId).map((row) => ({ id: row.gemlifeId, name: row.name })).sort((a, b) => a.name.localeCompare(b.name));
}

/** Answers `/api/owner-dashboard/goals`; the caller has already checked the owner. `fetcher` is injectable for tests. */
export async function goalsRequest(request: Request, env: GemLifeEnv & SourceEnv & GoogleEnv & { BUCKET?: R2Bucket }, fetcher: Fetcher, now: Date): Promise<Response> {
  const enabled = gemlifeOn(env);
  if (request.method === "GET") {
    return json({ enabled, projects: enabled ? await savedProjects(env.BUCKET) : [], statuses: GOAL_STATUSES } satisfies GoalFormOptions);
  }
  if (request.method !== "POST") return json({ error: "Save a goal with POST." }, 405);
  if (request.headers.get("Origin") !== new URL(request.url).origin) return json({ error: "Please save the goal from this website." }, 403);
  if (!enabled) return json({ error: "GemLife is not connected yet, so goals can’t be saved from here." }, 503);
  const check = validateGoal(await request.json().catch(() => null));
  if (!check.ok) return json({ error: "Check the highlighted fields.", errors: check.errors }, 400);
  // The project must be one GemLife listed on the last refresh, so a goal is never saved against a project that is not there.
  const projects = await savedProjects(env.BUCKET);
  if (!projects.some((project) => project.id === check.goal.projectId)) {
    return json({ error: "Check the highlighted fields.", errors: [{ field: "projectId", message: "Choose a project from the list." }] }, 400);
  }
  try {
    // One write, with a small budget of its own: a save never retries on its own.
    const goal = await gemlifeSource.setGoal(sourceContext(env, { fetcher, now, budget: new Budget(1) }), check.goal);
    const shown = env.BUCKET ? await addSavedGoal(env.BUCKET, goal, now).catch(() => false) : false;
    return json({ saved: true, shown, goal: { name: goal.name, status: goal.status } }, 201);
  } catch (error) {
    if (error instanceof GemLifeRejected) return json({ error: `GemLife did not accept the goal: ${error.reason}` }, 422);
    return json({ error: `${error instanceof Error ? error.message : "GemLife could not be reached."} The goal was not saved.` }, 502);
  }
}
