/**
 * Routing rules for the owner studio workspace (`/admin` and below).
 *
 * Kept free of worker and framework imports so the rules can be unit tested
 * directly (tests/admin-navigation.test.mjs); `build/sites-worker.ts` applies
 * the decision, running the owner gate before anything renders.
 */

/** Canonical route of Manage Project Assets, the static owner manager shell. */
export const ASSETS_MANAGER_PATH = "/admin/assets/";

/**
 * Canonical route of the React studio workspace home. Like the other React
 * owner routes it has no trailing slash (the framework redirects `/admin/` to
 * `/admin`), so existing `/admin/` links reach it through one redirect.
 */
export const STUDIO_HOME_PATH = "/admin";

/**
 * What the worker should do with an `/admin` request:
 * - `redirect`: permanent (308) redirect to a canonical URL; no gate needed because nothing renders.
 * - `assets`: gate, then serve the Manage Project Assets HTML.
 * - `app`: gate, then render the React route (studio home, planned tools, owner Dev Wiki).
 * `returnTo` is the sign-in return path for the owner gate.
 */
export type StudioRoute =
  | { kind: "redirect"; location: string }
  | { kind: "assets"; returnTo: string }
  | { kind: "app"; returnTo: string };

/** True for `/admin` and every path below it; all of them are owner-only. */
export function isStudioPath(pathname: string): boolean {
  return pathname === "/admin" || pathname.startsWith("/admin/");
}

/**
 * Resolves an `/admin` URL.
 *
 * - `/admin` is the studio home; `/admin/` redirects to it. Legacy
 *   `/admin/?step=…` or `?folder=…` links, which targeted the asset manager when
 *   it lived at `/admin/`, keep working by redirecting to `/admin/assets/` with
 *   the same query.
 * - `/admin/assets/` is the asset manager (trailing slash, like other static pages).
 * - Every other route is a React route without a trailing slash, matching the
 *   established `/admin/knowledge` routes.
 */
export function resolveStudioRoute(url: URL): StudioRoute {
  const { pathname, search, searchParams } = url;
  const at = (path: string) => new URL(path + search, url).toString();
  if (pathname === STUDIO_HOME_PATH || pathname === "/admin/") {
    if (searchParams.has("step") || searchParams.has("folder")) return { kind: "redirect", location: at(ASSETS_MANAGER_PATH) };
    if (pathname === STUDIO_HOME_PATH) return { kind: "app", returnTo: STUDIO_HOME_PATH };
    return { kind: "redirect", location: at(STUDIO_HOME_PATH) };
  }
  if (pathname === "/admin/assets") return { kind: "redirect", location: at(ASSETS_MANAGER_PATH) };
  if (pathname === ASSETS_MANAGER_PATH) return { kind: "assets", returnTo: ASSETS_MANAGER_PATH + search };
  if (pathname.endsWith("/")) return { kind: "redirect", location: at(pathname.slice(0, -1)) };
  return { kind: "app", returnTo: pathname + search };
}
