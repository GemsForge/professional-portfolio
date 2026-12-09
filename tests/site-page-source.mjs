import { PROJECTS } from "../scripts/project-catalog.mts";
import { renderSitePages } from "../scripts/render-case-studies.mjs";

/** One render per test process, shared by every caller. */
let rendered;

/**
 * Returns a site page as rendered from its components/pages/ component (#255),
 * before the shared build transforms in scripts/prepare-pages.mjs. Tests use
 * it where they previously read the page's hand-written static-source HTML.
 *
 * @param {string} route Registered route, e.g. `/about/` or `/`.
 * @returns {Promise<string>} Rendered document HTML.
 */
export async function siteSource(route) {
  rendered ??= renderSitePages(PROJECTS);
  const html = (await rendered).get(route)?.html;
  if (html === undefined) throw new Error(`No site page is registered for ${route}.`);
  return html;
}
