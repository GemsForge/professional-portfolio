/**
 * Build-time opt-in for the site-wide redesign (#131).
 *
 * Every generated page except the social-profile home ("/" and its
 * "/portfolio/" alias) receives the same profile-style top bar, the `rd` body
 * class that scopes redesign.css, and the progressive-enhancement script. The
 * top bar lives here, not in each source page, so navigation and its active
 * state cannot drift between pages.
 */

/** Routes that keep the social-profile design untouched. */
export const PROFILE_ROUTES = new Set(["/", "/portfolio/"]);

/**
 * Primary navigation, in display order: [href, label, isActive(route)]. It keeps
 * the pre-redesign destinations (Projects, About, Résumé, Contact) and adds Home;
 * career pages under /work/ are reached from the profile and Projects pages.
 */
const NAV_LINKS = [
  ["/", "Home", () => false],
  ["/portfolio/projects/", "Projects", (route) => route.startsWith("/portfolio/projects/")],
  ["/about/", "About", (route) => route === "/about/"],
  ["/assets/diamond-brown-resume.pdf", "Résumé", () => false],
  ["/contact/", "Contact", (route) => route === "/contact/" || route === "/contacts/"],
];

/**
 * Renders the shared top bar for a route, with the same SiteHeader classes as
 * components/site-header.tsx (#291). The avatar links home, so phones may
 * hide the text Home link (see redesign.css); the active link gets
 * aria-current="page".
 */
export function renderTopBar(route) {
  const links = NAV_LINKS.map(([href, label, isActive]) =>
    `<a href="${href}"${isActive(route) ? ' aria-current="page"' : ""}>${label}</a>`,
  ).join("");
  return `<header class="site-header"><nav class="site-header-inner" aria-label="Portfolio navigation"><a class="site-handle" href="/" aria-label="Diamond Brown portfolio home"><img class="avatar avatar-36 avatar-ring" src="/assets/profile-avatar-320.jpg" alt="" width="36" height="36"><span>diamond.brown</span></a><div class="site-header-links">${links}</div></nav></header>`;
}

/**
 * Renders the shared footer in its compact variant (`site-footer-compact`,
 * #291; components/site-footer.tsx is the full one). Primary nav lives in the top bar, so the footer
 * carries only the utility links: the owner Admin tools, the public Dev Wiki,
 * and back-to-top.
 */
export function renderFooter() {
  return `<footer class="site-footer site-footer-compact"><div class="site-footer-inner"><div class="site-footer-brand"><img class="avatar avatar-36 logo-on-light" src="/assets/brandmark.png" alt="" width="36" height="36"><img class="avatar avatar-36 logo-on-dark" src="/assets/gemsforge-logo-on-dark.png" alt="" width="36" height="36"><span>© 2026 GemsForge</span></div><nav aria-label="Footer navigation"><a href="/admin/">Admin</a><a href="/knowledge/">Dev Wiki</a><a href="#main">Back to top</a></nav></div></footer>`;
}

/**
 * Applies the redesign shell to one generated page. Idempotent: pages whose
 * source already links the stylesheet or script are not given duplicates.
 *
 * @param {string} html Generated page HTML.
 * @param {string} route Route the page is served at.
 * @returns {string} HTML with the redesign shell, or the input for profile routes.
 */
export function applySiteRedesign(html, route) {
  if (PROFILE_ROUTES.has(route)) return html;
  let text = html.replace(/<header[^>]*>[\s\S]*?<\/header>/, renderTopBar(route));
  text = text.replace(/<footer[\s\S]*?<\/footer>/, renderFooter());
  if (!text.includes("/assets/redesign.css")) {
    text = text.replace("</head>", '<link rel="stylesheet" href="/assets/redesign.css"></head>');
  }
  if (!text.includes("/assets/projects-redesign.js")) {
    text = text.replace("</head>", '<script src="/assets/projects-redesign.js" defer></script></head>');
  }
  return text.replace(/<body(?: class="([^"]*)")?>/, (_match, classes = "") => {
    const list = new Set(classes.split(/\s+/).filter(Boolean));
    list.add("rd");
    return `<body class="${[...list].join(" ")}">`;
  });
}
