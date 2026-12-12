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
 * Id of the page-actions slot in the studio top bar (#235). The shell
 * (`components/studio-workspace.tsx`) renders it empty; a tool's client
 * component may portal its actions into it, such as Site content's draft
 * status, History, Save draft and Publish, so they stay on screen while the
 * owner scrolls. Kept here so client components can import it without
 * pulling in the server-rendered shell.
 */
export const STUDIO_ACTIONS_SLOT_ID = "studio-topbar-actions";

/**
 * What the worker should do with an `/admin` request:
 * - `redirect`: permanent (308) redirect to a canonical URL; no gate needed because nothing renders.
 * - `assets`: gate, then serve the Manage Project Assets HTML.
 * - `app`: gate, then render the React route (studio home, planned tools, owner Dev Wiki).
 * - `notFound`: gate, then answer a private 404. Unknown owner paths must not
 *   reach the React catch-all, which would render the public home page.
 * `returnTo` is the sign-in return path for the owner gate.
 */
export type StudioRoute =
  | { kind: "redirect"; location: string }
  | { kind: "assets"; returnTo: string }
  | { kind: "app"; returnTo: string }
  | { kind: "notFound"; returnTo: string };

/**
 * React owner routes that exist under `app/admin/`. Keep in step with that
 * folder: a path not matched here is answered with a private 404.
 * `/admin/knowledge/<module>` covers the `[module]` route. `/admin/knowledge/uploader` is matched too, but
 * `resolveStudioRoute` redirects it to the Studio's Wiki uploader step first (#285).
 */
const STUDIO_APP_ROUTES: readonly RegExp[] = [
  /^\/admin$/,
  /^\/admin\/(handbooks|site-content|content-promotion|booking|brand-kit|templates|inbox|dashboard|settings)$/,
  /^\/admin\/knowledge(\/[^/]+)?$/,
];

/** True when `pathname` (no trailing slash) is a React route under `app/admin/`. */
export function isStudioAppRoute(pathname: string): boolean {
  return STUDIO_APP_ROUTES.some((pattern) => pattern.test(pathname));
}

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
 * - `/admin/knowledge/uploader` redirects to the asset manager's Wiki uploader step (#285).
 * - Known React routes (`isStudioAppRoute`) have no trailing slash, matching
 *   the established `/admin/knowledge` routes; any other path is `notFound`.
 */
/** Old standalone uploader URL (#285); it rendered the uploader without the Studio shell. */
export const LEGACY_WIKI_UPLOADER_PATH = "/admin/knowledge/uploader";

/**
 * Where the legacy uploader URL now goes: the Wiki uploader step of the asset manager, inside the Studio
 * shell. A `folder` query is kept, because that step preselects it (public/assets/manage-project-assets.js).
 */
export function wikiUploaderLocation(url: URL): string {
  const target = new URL(ASSETS_MANAGER_PATH, url);
  target.searchParams.set("step", "wiki-uploader");
  const folder = url.searchParams.get("folder");
  if (folder) target.searchParams.set("folder", folder);
  return target.toString();
}

export function resolveStudioRoute(url: URL): StudioRoute {
  const { pathname, search, searchParams } = url;
  const at = (path: string) => new URL(path + search, url).toString();
  if (pathname === STUDIO_HOME_PATH || pathname === "/admin/") {
    if (searchParams.has("step") || searchParams.has("folder")) return { kind: "redirect", location: at(ASSETS_MANAGER_PATH) };
    if (pathname === STUDIO_HOME_PATH) return { kind: "app", returnTo: STUDIO_HOME_PATH };
    return { kind: "redirect", location: at(STUDIO_HOME_PATH) };
  }
  // One uploader page (#285): the old direct URL opens the shelled Wiki uploader step.
  if (pathname === LEGACY_WIKI_UPLOADER_PATH || pathname === `${LEGACY_WIKI_UPLOADER_PATH}/`) return { kind: "redirect", location: wikiUploaderLocation(url) };
  if (pathname === "/admin/assets") return { kind: "redirect", location: at(ASSETS_MANAGER_PATH) };
  if (pathname === ASSETS_MANAGER_PATH) return { kind: "assets", returnTo: ASSETS_MANAGER_PATH + search };
  if (pathname.endsWith("/")) {
    const canonical = pathname.slice(0, -1);
    // Only canonicalize routes that exist, so an unknown path 404s without a redirect hop.
    return isStudioAppRoute(canonical) ? { kind: "redirect", location: at(canonical) } : { kind: "notFound", returnTo: pathname + search };
  }
  if (!isStudioAppRoute(pathname)) return { kind: "notFound", returnTo: pathname + search };
  return { kind: "app", returnTo: pathname + search };
}
