/**
 * Owner-only Goal saves for the dashboard (PORT-337, edits PORT-541).
 *
 * Route (behind the dashboard's owner gate, `private, no-store`, `noindex`):
 * - `GET /api/owner-dashboard/goals` → `{ enabled, projects, statuses, goals,
 *   editStatuses }`: whether GemLife is connected, the projects a goal can belong
 *   to and the goals that can be edited, from the copy the last refresh saved (no
 *   outside request).
 * - `POST /api/owner-dashboard/goals` with `{ name, projectId, status, scope?,
 *   nextStep?, githubRepo?, milestoneNumber? }`: same-origin only. Checks the
 *   fields, saves the goal through GemLife's validated route (one request) and
 *   adds it to the saved Goals section. Answers 201 `{ saved, shown, goal }`.
 * - `PATCH /api/owner-dashboard/goals` with `{ id, changes }`: same-origin only.
 *   `changes` holds only the fields that changed (an emptied one clears it).
 *   Checks them, sends them to GemLife in one request and updates the saved
 *   Goals section. Answers 200 `{ saved, shown, goal }`.
 *
 * Failures never repeat GemLife's address: 400 with field `errors` for a goal
 * that fails the checks here, 422 when GemLife turns it down, 502 when GemLife
 * cannot be reached and 503 while GemLife is not connected. An edit of a goal
 * the saved copy does not list is a 404.
 */
import { OWNER_DASHBOARD_API } from "./owner-dashboard.ts";
import { STATE_KEY } from "./owner-dashboard-keys.ts";
import { GOAL_STATUSES, GemLifeRejected, editStatuses, editableGoal, gemlifeOn, validateGoal, validateGoalEdit, type EditableGoal, type GemLifeEnv, type LifeGoal } from "./owner-dashboard-gemlife.ts";
import { addSavedGoal, type WorkerState } from "./owner-dashboard-refresh.ts";
import { gemlife as gemlifeSource, sourceContext, Budget, type Fetcher, type SourceEnv } from "./dashboard-sources/index.ts";
import type { GoogleEnv } from "./owner-dashboard-google.ts";

/** Owner-only goals route; every response is private and uncached. */
export const OWNER_DASHBOARD_GOALS_API = `${OWNER_DASHBOARD_API}/goals`;

/** What the Goal form needs before it opens; `goals` and `editStatuses` are for editing. */
export interface GoalFormOptions { enabled: boolean; projects: { id: string; name: string }[]; statuses: readonly string[]; goals: EditableGoal[]; editStatuses: readonly string[] }

const PRIVATE_HEADERS = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: PRIVATE_HEADERS });

/** The GemLife projects and goals saved by the last refresh, each by name; a project's `id` is the GemLife id a goal's `projectId` takes. */
async function savedLists(bucket: R2Bucket | undefined): Promise<{ projects: { id: string; name: string }[]; goals: LifeGoal[] }> {
  const object = bucket ? await bucket.get(STATE_KEY) : null;
  const state = object ? await object.json<WorkerState>().catch(() => null) : null;
  return {
    projects: (state?.gemlife?.projects ?? []).filter((row) => row.gemlifeId).map((row) => ({ id: row.gemlifeId, name: row.name })).sort((a, b) => a.name.localeCompare(b.name)),
    goals: (state?.gemlife?.goals ?? []).filter((row) => row.gemlifeId).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

const UNKNOWN_PROJECT = { error: "Check the highlighted fields.", errors: [{ field: "projectId", message: "Choose a project from the list." }] };

/** One edit (PORT-541), after the owner, origin and connection checks. */
async function editGoal(body: unknown, projects: { id: string }[], goals: LifeGoal[], env: GemLifeEnv & SourceEnv & GoogleEnv & { BUCKET?: R2Bucket }, fetcher: Fetcher, now: Date): Promise<Response> {
  const { id, changes } = (typeof body === "object" && body !== null ? body : {}) as { id?: unknown; changes?: unknown };
  // Only a goal GemLife listed can be changed, so the page never chooses the address of the request.
  const goal = goals.find((row) => row.gemlifeId === id);
  if (!goal) return json({ error: "That goal is not in the saved GemLife list. Refresh the dashboard, then try again." }, 404);
  const check = validateGoalEdit(changes, editableGoal(goal), editStatuses(goals));
  if (!check.ok) return json(check.errors.length ? { error: "Check the highlighted fields.", errors: check.errors } : { error: check.error }, 400);
  const { projectId } = check.changes;
  if (projectId !== undefined && !projects.some((project) => project.id === projectId)) return json(UNKNOWN_PROJECT, 400);
  try {
    const saved = await gemlifeSource.changeGoal(sourceContext(env, { fetcher, now, budget: new Budget(1) }), goal.gemlifeId, check.changes);
    const shown = saved && env.BUCKET ? await addSavedGoal(env.BUCKET, saved, now).catch(() => false) : false;
    return json({ saved: true, shown, goal: { name: saved?.name ?? check.changes.name ?? goal.name, status: saved?.status ?? check.changes.status ?? goal.status } });
  } catch (error) {
    if (error instanceof GemLifeRejected) return json({ error: `GemLife did not accept the change: ${error.reason}` }, 422);
    // A request that got no answer may still have been saved; sending the same edit again is safe.
    return json({ error: `${error instanceof Error ? error.message : "GemLife could not be reached."} The change may not have been saved.` }, 502);
  }
}

/** Answers `/api/owner-dashboard/goals`; the caller has already checked the owner. `fetcher` is injectable for tests. */
export async function goalsRequest(request: Request, env: GemLifeEnv & SourceEnv & GoogleEnv & { BUCKET?: R2Bucket }, fetcher: Fetcher, now: Date): Promise<Response> {
  const enabled = gemlifeOn(env);
  if (request.method === "GET") {
    const { projects, goals } = enabled ? await savedLists(env.BUCKET) : { projects: [], goals: [] };
    return json({ enabled, projects, statuses: GOAL_STATUSES, goals: goals.map(editableGoal), editStatuses: editStatuses(goals) } satisfies GoalFormOptions);
  }
  if (request.method !== "POST" && request.method !== "PATCH") return json({ error: "Save a goal with POST, or change one with PATCH." }, 405);
  if (request.headers.get("Origin") !== new URL(request.url).origin) return json({ error: "Please save the goal from this website." }, 403);
  if (!enabled) return json({ error: "GemLife is not connected yet, so goals can’t be saved from here." }, 503);
  const body: unknown = await request.json().catch(() => null);
  const { projects, goals } = await savedLists(env.BUCKET);
  if (request.method === "PATCH") return editGoal(body, projects, goals, env, fetcher, now);
  const check = validateGoal(body);
  if (!check.ok) return json({ error: "Check the highlighted fields.", errors: check.errors }, 400);
  // The project must be one GemLife listed on the last refresh, so a goal is never saved against a project that is not there.
  if (!projects.some((project) => project.id === check.goal.projectId)) {
    return json(UNKNOWN_PROJECT, 400);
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
