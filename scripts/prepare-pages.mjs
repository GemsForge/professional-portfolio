import { cp, readdir } from "node:fs/promises";
import { siApple, siDotnet, siMui, siMoq, siOpenjdk, siPostgresql, siSpotify, siTestinglibrary, siVitest } from "simple-icons";
// Node 22.13+ strips the catalog's TypeScript types at import time; no runtime
// transpiler or JSX dependency is needed for this build-time-only module.
import { renderDependencyGroup } from "./auralogbook-dependencies.mts";
import { LEGACY_REDIRECTS, SITE_ORIGIN, applySocialMetadata, renderRobots } from "./site-metadata.mjs";
import { cardSetSentinel, fillTemplate } from "../lib/page-content.ts";
import { HOME_PROJECT_SLUGS, PORTFOLIO_POSTS, PROJECTS, PROJECT_FOCUS_LABELS, renderProjectCards } from "./project-catalog.mts";
import { renderCaseStudyPages, renderProductMarkup, renderSitePages } from "./render-case-studies.mjs";
import { applySiteRedesign } from "./site-redesign.mjs";
import { SITE_CONFIG, assertValidSiteConfig } from "../lib/site-config.mjs";
import { renderVisitorThemesCss } from "../lib/site-theme.ts";
// Outputs are replaced in one step, so parallel test processes never read a partial file (#533).
import { isAtomicTempFile, writeFileAtomic } from "./write-file-atomic.mjs";

// Stop the build (this runs as `prebuild`) before anything is written when the
// active site configuration is invalid or carries a secret (#165).
assertValidSiteConfig(SITE_CONFIG);

const pages = {};
/** Local brand artwork and Simple Icons marks used by the Aura Logbook technology pills. */
const TECH_PILL_MARKS = {
  "C#": { image: "/assets/auralogbook-stack/csharp.png" },
  ".NET": { icon: siDotnet },
  React: { image: "/assets/auralogbook-stack/react.png" },
  "React Native · Expo": { image: "/assets/auralogbook-stack/react.png" },
  TypeScript: { image: "/assets/auralogbook-stack/typescript.png" },
  Redux: { image: "/assets/auralogbook-stack/redux.png" },
  "Redux Toolkit": { image: "/assets/auralogbook-stack/redux.png" },
  "Redux Toolkit · RTK Query": { image: "/assets/auralogbook-stack/redux.png" },
  "C#": { image: "/assets/auralogbook-stack/csharp.png" },
  MUI: { icon: siMui },
  "MUI · Joy UI": { icon: siMui },
  PostgreSQL: { icon: siPostgresql },
  SQLite: { image: "/assets/auralogbook-stack/sqlite.png" },
  Dapper: { image: "/assets/auralogbook-stack/dapper.png" },
  JWT: { image: "/assets/auralogbook-stack/jwt-bearer.png" },
  "Spotify API": { icon: siSpotify },
  "Spotify Web API · OAuth": { icon: siSpotify },
  Vitest: { icon: siVitest },
  "Testing Library": { icon: siTestinglibrary },
  "xUnit": { image: "/assets/auralogbook-stack/xunit.jpg" },
  Moq: { icon: siMoq },
  Java: { icon: siOpenjdk },
  Notion: { image: "/assets/auralogbook-stack/notion.png" },
  "Notion API": { image: "/assets/auralogbook-stack/notion.png" },
  "Apple Shortcuts": { icon: siApple },
};

/**
 * Escapes catalog text for use inside a double-quoted HTML attribute, so alt text or
 * labels containing quotes, ampersands, or angle brackets cannot break the markup.
 */
function attr(value) {
  return String(value).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Renders a tool label and any available brand mark using the project-card pill assets. */
function renderTechPillContents(tool) {
  const mark = TECH_PILL_MARKS[tool];
  const logo = mark?.image
    ? `<img src="${mark.image}" alt="" loading="lazy" decoding="async">`
    : mark?.icon
      ? `<svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" style="--tech-color:#${mark.icon.hex}"><path fill="currentColor" d="${mark.icon.path}"></path></svg>`
      : "";
  return `${logo}<span>${tool}</span>`;
}

/** Renders a tool as the same pill used on project cards. */
function renderTechPill(tool) {
  return `<span class="tech-chip">${renderTechPillContents(tool)}</span>`;
}

/**
 * Project posts are the only posts featured on the profile. The grid and the
 * post views both render from this list, so Next/Previous (which cycles through
 * every rendered post view) can never reach a post without a grid tile. The
 * catalog's process and Tech Stack entries stay as data but are not rendered.
 */
const GRID_POSTS = PORTFOLIO_POSTS.filter((post) => post.category === "project");

/** Title-bar text for each project tile (Direction D); facts come from the case studies. */
const TILE_TITLES = {
  auralogbook: "Aura Logbook · React + .NET",
  "notion-api-shortcuts": "Notion API integration",
  "75-hard-automation": "75 Days · 13 Shortcuts",
  "hair-log": "Hair Care Log · Notion API",
  "dynamic-folder-structures": "Dynamic Folder Structures",
  "apple-ecosystem": "Apple-native system",
};

/** Curated project tile images take precedence over the first walkthrough screenshot. */
const TILE_IMAGES = {
  auralogbook: { src: PROJECTS.auralogbook.image, width: 1513, height: 1039 },
  "75-hard-automation": { src: "/assets/75-days-shortcuts-overview.png", width: 636, height: 1406, position: "top" },
};

/**
 * Non-project posts placed after the named project slug. They open an
 * experience highlight or an existing project post, so they never add a post
 * view (Next/Previous still cycles through project posts only).
 */
const FEATURE_TILES = {
  auralogbook: [
    `<a class="sp-feature-tile sp-tile-quote" href="/work/enterprise-applications/" data-highlight-link="adp" aria-label="Quote post: at ADP, developer onboarding went from two weeks to three days. Open the ADP highlight."><span class="sp-tile-eyebrow"><span class="sp-wide">ADP · Developer enablement</span><span class="sp-narrow">ADP onboarding</span></span><span class="sp-tile-quote-text"><span class="sp-wide">Onboarding: two weeks <span aria-hidden="true">→</span> three days.</span><span class="sp-narrow">2 weeks <span aria-hidden="true">→</span> 3 days</span></span><span class="sp-tile-note">Setup guides new developers actually used.</span></a>`,
  ],
  "75-hard-automation": [
    `<a class="sp-feature-tile sp-tile-text" href="/about/" data-highlight-link="army" aria-label="Text post: Army National Guard service since 2013. Open the Army Guard highlight."><span class="sp-tile-eyebrow"><span class="sp-wide">Army National Guard</span><span class="sp-narrow">Army Guard</span></span><span class="sp-tile-quote-text"><span class="sp-wide">Serving in the Army since 2013.</span><span class="sp-narrow">Army since 2013</span></span><span class="sp-tile-note">Service, readiness, accountability.</span></a>`,
  ],
};

/** A simplified, labeled request body; it shows the payload shape, never real IDs or secrets. */
const NOTION_CODE = `{
  "parent": {
    "database_id": "<span class="sp-code-mark">…</span>"
  },
  "properties": {
    "Name": { "title": [ … ] },
    "Status": { "select": … }
  }
}`;

/** Phone-width version of the request body: the same shape, collapsed to fit a ~125px tile. */
const NOTION_CODE_SHORT = `{
  "parent": {…},
  "properties": {…}
}`;

/** Renders the visual inside a project tile: pinned art, a code block, or an image. */
function renderTileVisual(post, index) {
  if (post.slug === "notion-api-shortcuts") {
    return `<span class="sp-code" aria-hidden="true"><span class="sp-code-head"><span>POST /v1/pages</span><span class="sp-wide">Simplified</span></span><span class="sp-code-body"><span class="sp-wide">${NOTION_CODE}</span><span class="sp-narrow">${NOTION_CODE_SHORT}</span></span></span>`;
  }
  // A walkthrough made entirely of real screens supplies the card picture as well.
  const firstScreen = post.walkthrough?.length && post.walkthrough.every((step) => step.screenshot) ? post.walkthrough[0].screenshot : null;
  const image = TILE_IMAGES[post.slug] ?? (firstScreen ? { src: firstScreen.src, width: 720, height: 720, position: "top" } : { src: post.image, width: 720, height: 720 });
  const position = image.position ? ` style="object-position:center ${image.position}"` : "";
  const pin = index === 0 ? `<span class="sp-tile-pin" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M16 3H8l1 2v5l-3 4h5v7l1 1 1-1v-7h5l-3-4V5z"></path></svg></span>` : "";
  return `<img src="${image.src}" alt="" width="${image.width}" height="${image.height}"${position} loading="${index < 3 ? "eager" : "lazy"}">${pin}`;
}

/** Emits the 3 × 3 profile grid: project tiles in catalog order with feature posts between them. */
function renderCreatorGrid() {
  return GRID_POSTS.map((post, index) => {
    const fallback = post.caseStudy ?? "#posts";
    const pinned = index === 0 ? "Pinned. " : "";
    const label = `${pinned}${post.title}. ${post.eyebrow}. ${post.caption}`;
    const tile = `<a class="creator-post-tile tile-${post.slug}" href="${fallback}" data-post-link="${post.slug}" aria-label="Open post: ${attr(label)}">${renderTileVisual(post, index)}<span class="sp-tile-bar">${TILE_TITLES[post.slug] ?? post.title}</span></a>`;
    // Owner-hideable slot (#93, lib/homepage-content.ts): hiding a post removes its tile and its feature tiles.
    return `<!--post:${post.slug}-->${tile}${(FEATURE_TILES[post.slug] ?? []).join("")}<!--/post:${post.slug}-->`;
  }).join("");
}

/**
 * Emits one story view per grid post, in grid order. Reading order puts evidence
 * first: title and summary, case-study/source links, role and status, then
 * engineering decisions and stack. On phones, the walkthrough image remains
 * directly beside its controls after those recruiter-scan details.
 */
function renderPostViews() {
  return GRID_POSTS.map((post) => {
    const chips = post.tools.map(renderTechPill).join("");
    const decisions = post.decisions.map((decision) => `<li>${decision}</li>`).join("");
    const links = [
      post.caseStudy ? `<a class="post-action-link post-action-primary" href="${post.caseStudy}">Read the case study</a>` : "",
      post.source ? `<a class="post-action-link" href="${post.source}" target="_blank" rel="noopener noreferrer">View source <span class="visually-hidden">(opens in a new tab)</span></a>` : "",
    ].filter(Boolean).join("");
    const actions = links ? `<nav class="post-actions" aria-label="Project links">${links}</nav>` : "";
    const facts = post.role && post.evidence ? `<dl class="post-facts"><div><dt>My role</dt><dd>${post.role}</dd></div><div><dt>${post.evidenceLabel ?? "Evidence &amp; status"}</dt><dd>${post.evidence}</dd></div></dl>` : "";
    const decisionsSection = post.decisions.length ? `<section class="post-decisions"><h3>${post.decisionsTitle ?? "Decisions that shaped it"}</h3><ul>${decisions}</ul></section>` : "";
    const techSection = `<section class="post-tools"><h3>Stack</h3><div class="post-tool-list">${chips}</div></section>`;
    // Phones move the picture into this slot, directly above the walkthrough (see creator-profile.js).
    const mobileVisualSlot = `<div class="post-mobile-visual" data-mobile-visual></div>`;
    // Steps carry their real screenshot and any explicitly useful marker as data.
    const steps = post.walkthrough ?? [];
    const allReal = steps.length > 0 && steps.every((step) => step.screenshot);
    const someReal = steps.some((step) => step.screenshot);
    const stepItem = (step, stepIndex) => {
      const shot = step.screenshot;
      const data = shot ? ` data-step-screenshot="${attr(shot.src)}" data-step-screenshot-alt="${attr(shot.alt)}"${shot.hotspot ? ` data-step-hotspot-x="${shot.hotspot.x}" data-step-hotspot-y="${shot.hotspot.y}" data-step-hotspot-label="${attr(shot.hotspot.label)}"` : ""}` : "";
      return `<li data-walkthrough-step="${stepIndex}"${data}><div><h4>${step.title}</h4><p>${step.detail}</p></div></li>`;
    };
    const disclaimer = allReal ? "" : someReal
      ? `<p class="walkthrough-disclaimer">Illustrated steps follow the documented project flow; screenshots come from the app.</p>`
      : `<p class="walkthrough-disclaimer">A guided prototype based on the documented project flow; not a live production app.</p>`;
    // Step controls follow the image in reading order so they remain easy to reach on touch screens.
    const walkthrough = steps.length ? `<section class="walkthrough" aria-labelledby="walkthrough-${post.slug}"><div class="walkthrough-heading"><h3 id="walkthrough-${post.slug}">Product walkthrough</h3></div><ol class="walkthrough-steps" data-walkthrough="${post.slug}">${steps.map(stepItem).join("")}</ol><p class="walkthrough-status" data-walkthrough-status aria-live="polite"></p><p class="visually-hidden" data-step-announce aria-live="polite"></p>${disclaimer}</section>` : "";
    // Only add a plus marker when a step defines a useful point to explore.
    const visualHotspots = steps.map((step, stepIndex) => step.hotspot ? `<button type="button" class="visual-hotspot" data-visual-hotspot="${stepIndex}" data-hotspot-label="${attr(step.hotspot.label)}" data-hotspot-detail="${attr(step.detail)}" style="--hotspot-x:${step.hotspot.x}%;--hotspot-y:${step.hotspot.y}%" aria-label="Explore: ${attr(step.hotspot.label)}"><span aria-hidden="true">+</span></button>` : "").join("");
    // Touch-friendly carousel controls sit below the image; dots communicate position without replacing labels.
    const stepNav = steps.length > 1 ? `<nav class="post-step-controls" aria-label="Walkthrough image controls"><button type="button" class="post-step-arrow post-step-prev" data-step-prev aria-label="Previous step">Previous</button><button type="button" class="post-step-arrow post-step-next" data-step-next aria-label="Next step">Next</button></nav>` : "";
    const opening = allReal ? { src: steps[0].screenshot.src, alt: steps[0].screenshot.alt } : { src: post.image, alt: post.imageAlt };
    const zoomLabel = `Open ${post.title} walkthrough image in the enlarged viewer`;
    const visual = `<figure class="post-main-visual${allReal ? " is-step-screenshot" : ""}"><div class="post-visual-stage"><button type="button" class="post-image-zoom" data-post-image-zoom aria-label="${attr(zoomLabel)}"><img src="${attr(opening.src)}" alt="${attr(opening.alt)}" width="960" height="960"></button>${visualHotspots}</div>${stepNav}</figure>`;
    // Owner-hideable slot (#93): removed together with the post's grid tile.
    return `<!--postview:${post.slug}--><article class="post-story" data-post-view="${post.slug}" aria-labelledby="post-title-${post.slug}" hidden><template class="post-visual-template">${visual}</template><div class="post-story-topline"><span>${post.eyebrow}</span></div><h2 id="post-title-${post.slug}">${post.title}</h2><p class="post-lead">${post.caption}</p>${actions}${facts}${decisionsSection}${techSection}${mobileVisualSlot}${walkthrough}<nav class="post-sequence" aria-label="Browse other posts"><button type="button" data-adjacent-post="previous">Previous post</button><button type="button" data-adjacent-post="next">Next post</button></nav></article><!--/postview:${post.slug}-->`;
  }).join("");
}

// Shipped & Selling products (#153): rendered once from content/products/. The section goes on the Projects
// page only. A product's "Live · For sale" badge goes on its project card on every route that renders project
// cards (/, /portfolio/, /portfolio/projects/); see renderProjectCards for which pages have cards today.
const productMarkup = await renderProductMarkup(Object.keys(PROJECTS));

/**
 * Adds the catalog-driven parts of a site page, then finalizes it: the creator
 * grid and post stories on the profile home (and its /portfolio/ alias), and
 * project cards, product badges, and the products section on the Projects page.
 *
 * @param {string} route Route the page is served at.
 * @param {string} html Page HTML (or editable template) rendered from its components/pages/ component.
 * @returns {string} The finished page.
 */
function buildSitePage(route, html) {
  let text = html;
  if (route === "/" || route === "/portfolio/" || route === "/portfolio/projects/") {
    const projects = route === "/" || route === "/portfolio/"
      ? HOME_PROJECT_SLUGS.map((slug) => PROJECTS[slug])
      : Object.values(PROJECTS);

    if (route === "/" || route === "/portfolio/") {
      text = text.replace(
        /<div id="creator-post-grid" class="creator-post-grid" aria-label="Portfolio posts"><\/div>/,
        // The empty slot after the catalog tiles takes a tile for each published case study created in Studio
        // (#258); the Worker fills it (homepageWithCreatedProjects in lib/page-content-server.ts).
        `<div id="creator-post-grid" class="creator-post-grid" aria-label="Portfolio posts">${renderCreatorGrid()}<!--created-posts--><!--/created-posts--></div>`,
      );
      // Keep the full story catalog mounted separately so filtering and the dialog can move one story without losing the others.
      text = text.replace('<div id="post-stories"></div>', `<div id="post-stories">${renderPostViews()}</div>`);
      if (!text.includes('data-post-view="auralogbook"') || !text.includes("creator-profile.js")) {
        throw new Error("Creator posts were not rendered into the profile page.");
      }
    }

    // Badges follow the card: any project card rendered on these routes gets its product badge. The homepage and
    // /portfolio/ currently have no card placeholders (they show the creator grid), so only the Projects page is marked.
    text = renderProjectCards(text, projects, productMarkup.badges);
    if (route === "/portfolio/projects/") {
      if (!text.includes("<!--products-->")) throw new Error("The Projects page has no <!--products--> slot.");
      text = text.replace("<!--products-->", productMarkup.showcase);
    }
  }
  return finalizePage(route, text);
}

/**
 * Applies the transforms every generated page shares.
 * Case study pages arrive here already rendered from React components, so
 * only dependency-group, shared-shell, metadata, and theme work happens here.
 *
 * @param {string} route Route the page is served at.
 * @param {string} html Page HTML before the shared transforms.
 * @returns {string} The finished page.
 */
function finalizePage(route, html) {
  let text = html;

  // Dependency-group slots (Aura Logbook and 75 Days of Discipline) expand into technology badges.
  text = text.replace(
    /<div data-dependency-group="([a-zA-Z0-9-]+)"><\/div>/g,
    (_match, groupId) => renderDependencyGroup(groupId),
  );
  if (text.includes("data-dependency-group=")) {
    throw new Error(`A dependency group was not rendered in ${route}.`);
  }

  if (text.includes('<nav aria-label="Footer navigation">')) {
    text = text.replace(
      '<nav aria-label="Footer navigation">',
      // Keep the owner tools and public Wiki reachable from every generated portfolio footer.
      '<nav aria-label="Footer navigation"><a href="/admin/">Admin</a><a href="/knowledge/">Dev Wiki</a>',
    );
  }

  // Every page except the social-profile home gets the shared redesign shell (#131).
  text = applySiteRedesign(text, route);

  // Social previews run last so they read the final title and description.
  text = applySocialMetadata(text, route);

  // Visitor theme rules (#287): scoped under html[data-visitor-theme], so Forest pages are unchanged.
  if (!text.includes("/assets/site-themes.css")) text = text.replace("</head>", '<link rel="stylesheet" href="/assets/site-themes.css"></head>');
  // Theme boot + toggle for static pages; it must run in <head> so a stored choice applies before paint.
  if (!text.includes("/assets/theme.js")) text = text.replace("</head>", '<script src="/assets/theme.js"></script></head>');

  return text;
}

// Site pages are React components (components/pages/, #255), rendered to static HTML here.
// The homepage component also renders the /portfolio/ alias, so the two pages cannot drift apart.
//
// Each page's editable-text template (#257) goes through the same transforms, so the
// Worker can fill it with published text; see lib/page-content.ts.
/**
 * Cuts the project cards out of the Projects page's editable template (#258),
 * so the owner can reorder and hide them: the run of cards becomes one
 * card-set placeholder, and each card's finished markup is kept with its slug
 * and heading. Cards are found by their built shape (`renderProjectCards`); the
 * caller's byte-for-byte check catches any card this misses.
 *
 * @param {string} template The built Projects page template.
 * @returns {{ template: string, cardSets: import("../lib/page-content.ts").PageCardSet[] }}
 * @throws When the cards are not one unbroken run of known projects.
 */
function extractProjectCards(template) {
  const cards = [...template.matchAll(/<article class="project[^"]*"[^>]*>.*?<\/article>/gs)];
  const start = cards[0]?.index ?? -1;
  const run = cards.map((match) => match[0]).join("");
  if (!cards.length || template.slice(start, start + run.length) !== run) throw new Error("The Projects page cards are not one unbroken run.");
  const set = {
    key: "cardOrder",
    group: "Projects",
    label: "Project cards",
    cards: cards.map(([html]) => {
      const id = /href="\/portfolio\/projects\/([a-z0-9-]+)\/"/.exec(html)?.[1];
      if (!id || !PROJECTS[id]) throw new Error("A Projects page card does not link to a catalog project.");
      // The card's own heading names it in the editor, so the owner sees the same title as on the page.
      const name = /<h3>([^<]*)<\/h3>/.exec(html)?.[1].replace(/&amp;/g, "&").replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"');
      if (!name) throw new Error(`The ${id} project card has no heading to name it by.`);
      return { id, name, html };
    }),
  };
  return { template: template.slice(0, start) + cardSetSentinel(0) + template.slice(start + run.length), cardSets: [set] };
}

/** Choices a layout can ask for in Studio's "New page" form (#258), by the name used in `PAGE_LAYOUTS`. */
const LAYOUT_CHOICES = {
  // The Projects page filter a created case study belongs to; the same focus areas as catalog projects.
  focus: { key: "focus", label: "Focus", options: PROJECT_FOCUS_LABELS },
};
/**
 * First path segments a top-level created page may never use, whether or not
 * a page is built there today: the Worker's own paths, the app's routes, and
 * static folders.
 */
const RESERVED_SEGMENTS = ["api", "go", "admin", "knowledge", "assets", "portfolio", "work", "_next", "cdn-cgi", "sitemap", "robots", "favicon", "index", "sign-in", "sign-out", "login", "logout"];

const sitePages = await renderSitePages(PROJECTS);
/** @type {import("../lib/page-content.ts").PageTemplates} */
const pageTemplates = { pages: [], routes: {}, layouts: {}, builtRoutes: [], reservedSegments: [] };
/** Card sets cut out of a page's template, by the page's base route. */
const pageCardSets = new Map();
for (const [baseRoute, { html, template, fields, lists, images, sectionSets, layout }] of sitePages) {
  // A layout for Studio-created pages (#258) is a template only: never a served page or a sitemap entry.
  if (layout) {
    const built = buildSitePage(baseRoute, template);
    if (fillTemplate(built, { fields, lists, images, sectionSets }) !== buildSitePage(baseRoute, html)) throw new Error(`The ${layout.id} layout template changed during the build transforms.`);
    if (layout.card?.imageSlot && !images?.some((image) => image.key === layout.card.imageSlot)) throw new Error(`The ${layout.id} layout's card uses an unknown image "${layout.card.imageSlot}".`);
    // The Worker swaps the stand-in route for the new page's own, so the stand-in must only ever appear as that whole route.
    const slug = baseRoute.split("/").at(-2);
    if (built.split(slug).length !== built.split(baseRoute).length) throw new Error(`The ${layout.id} layout uses its stand-in slug outside its route.`);
    // A card's text comes from the layout's own fields, so a renamed field fails here rather than leaving a card blank.
    const missing = Object.values(layout.card?.fields ?? {}).filter((key) => !fields.some((field) => field.key === key));
    if (missing.length) throw new Error(`The ${layout.id} layout's card uses unknown field(s): ${missing.join(", ")}.`);
    const choice = layout.choice ? LAYOUT_CHOICES[layout.choice] : undefined;
    if (layout.choice && !choice) throw new Error(`The ${layout.id} layout asks for an unknown choice "${layout.choice}".`);
    pageTemplates.layouts[layout.id] = { name: layout.name, route: baseRoute, template: built, fields, lists, ...(images ? { images } : {}), ...(sectionSets ? { sectionSets } : {}), ...(layout.card ? { card: layout.card } : {}), ...(choice ? { choice } : {}) };
    continue;
  }
  // The alias points search engines at the homepage, so the two URLs are not indexed as duplicates.
  const routes = baseRoute === "/" ? { "/": "", "/portfolio/": `<link rel="canonical" href="${SITE_ORIGIN}/">` } : { [baseRoute]: "" };
  for (const [route, extraHead] of Object.entries(routes)) {
    const withHead = (text) => (extraHead ? text.replace("</head>", `${extraHead}</head>`) : text);
    pages[route] = buildSitePage(route, withHead(html));
    // Retired routes redirect before any page is served, so their text is not offered for editing.
    if ((!fields.length && !lists.length) || LEGACY_REDIRECTS[baseRoute]) continue;
    // The Projects page's cards are placed by the owner's arrangement rather than fixed in the template.
    const { template: built, cardSets } = baseRoute === "/portfolio/projects/"
      ? extractProjectCards(buildSitePage(route, withHead(template)))
      : { template: buildSitePage(route, withHead(template)), cardSets: undefined };
    if (fillTemplate(built, { fields, lists, cardSets, sectionSets }) !== pages[route]) throw new Error(`The editable template for ${route} changed during the build transforms.`);
    pageTemplates.routes[route] = { page: baseRoute, template: built };
    if (cardSets) pageCardSets.set(baseRoute, cardSets);
  }
  if ((fields.length || lists.length) && !LEGACY_REDIRECTS[baseRoute]) {
    const title = /<title>([^<]*)<\/title>/.exec(html)?.[1] ?? baseRoute;
    pageTemplates.pages.push({ route: baseRoute, name: baseRoute === "/" ? "Homepage" : title.replace(/ · Diamond Brown$/, "").replace(/&amp;/g, "&"), fields, lists, ...(pageCardSets.has(baseRoute) ? { cardSets: pageCardSets.get(baseRoute) } : {}), ...(sectionSets ? { sectionSets } : {}) });
  }
}
// Case studies are React components (components/case-studies/, #132), rendered to static HTML here.
for (const [route, html] of await renderCaseStudyPages(PROJECTS)) {
  if (pages[route]) throw new Error(`${route} has both a site page and a case study component.`);
  pages[route] = finalizePage(route, html);
}
await writeFileAtomic("lib/static-pages.json", JSON.stringify(pages));
// Every address the build serves or redirects, so a Studio-created page can never take one (#258).
pageTemplates.builtRoutes = Object.keys(pages).sort();
const appFolders = (await readdir("app", { withFileTypes: true })).filter((entry) => entry.isDirectory() && /^[a-z0-9-]+$/.test(entry.name)).map((entry) => entry.name);
pageTemplates.reservedSegments = [...new Set([...RESERVED_SEGMENTS, ...appFolders, ...Object.keys(pages).map((route) => route.split("/")[1]).filter(Boolean)])].sort();
await writeFileAtomic("lib/page-templates.json", JSON.stringify(pageTemplates));
// The owner asset manager lists these step titles so an upload can target a walkthrough step.
const walkthroughSteps = Object.fromEntries(GRID_POSTS.filter((post) => post.walkthrough?.length).map((post) => [post.slug, post.walkthrough.map((step) => step.title)]));
await writeFileAtomic("lib/walkthrough-steps.json", `${JSON.stringify(walkthroughSteps, null, 2)}\n`);
// Visitor theme stylesheet (#287), regenerated from the catalog so it can never drift from lib/site-theme.ts.
await writeFileAtomic("static-source/assets/site-themes.css", renderVisitorThemesCss());
// Skip another build's in-flight temp files, which vanish mid-copy (#533).
await cp("static-source/assets", "public/assets", { recursive: true, filter: (source) => !isAtomicTempFile(source) });
// Static crawler files are served from public/ ahead of the page fallback.
await writeFileAtomic("public/robots.txt", renderRobots());
// sitemap.xml is no longer a static file: the Worker renders it from these routes plus the pages
// created and published in Studio (#258). A static file would be served before the Worker runs.
console.log(`Prepared ${Object.keys(pages).length} portfolio pages.`);
