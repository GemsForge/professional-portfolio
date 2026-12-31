import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const header = await readFile("components/site-header.tsx", "utf8");
const footer = await readFile("components/site-footer.tsx", "utf8");
const renderer = await readFile("components/portfolio-page.tsx", "utf8");
const projectCard = await readFile("components/project-card.tsx", "utf8");
const knowledgeDirectory = await readFile("components/knowledge-directory.tsx", "utf8");
const knowledgeReader = await readFile("components/knowledge-reader.tsx", "utf8");
const catalog = await readFile("scripts/project-catalog.mts", "utf8");
const caseStudyShell = await readFile("components/case-studies/case-study-shell.tsx", "utf8");
const rootRoute = await readFile("app/page.tsx", "utf8");
const route = await readFile("app/[...slug]/page.tsx", "utf8");
const worker = await readFile("build/sites-worker.ts", "utf8");
const css = await readFile("static-source/assets/site.css", "utf8");

test("the routed portfolio page owns the shared shell", () => {
  assert.match(renderer, /<SiteHeader pathname=\{pathname\} \/>/);
  assert.match(renderer, /<SiteFooter \/>/);
  assert.equal((renderer.match(/<SiteHeader/g) ?? []).length, 1);
  assert.equal((renderer.match(/<SiteFooter/g) ?? []).length, 1);
  assert.match(renderer, /cleanPage\(page\)/);
  assert.match(renderer, /replace\(\/<header/);
  assert.match(renderer, /replace\(\/<footer/);
});

test("the catch-all route delegates every view to the shared renderer", () => {
  assert.match(route, /PortfolioPage/);
  assert.match(route, /params/);
  assert.match(rootRoute, /PortfolioPage/);
  assert.match(rootRoute, /pathname="\/"/);
});

test("shared navigation exposes accessible active state for nested project routes", () => {
  assert.match(header, /aria-label="Portfolio navigation"/);
  assert.match(header, /pathname\.startsWith\("\/portfolio\/projects\/"\)/);
  assert.match(header, /aria-current=\{isActive\(href\) \? "page"/);
  assert.match(header, /handbookReader\?: boolean/);
  assert.match(header, /handbookReader \|\| pathname\.startsWith\("\/knowledge"\) \? "Portfolio" : "Dev Wiki"/);
  assert.match(header, /href=\{handbookReader \|\| pathname\.startsWith\("\/knowledge"\) \? "\/" : "\/knowledge"\}/);
  // The owner reader sits in the GemsForge Studio frame (#235), so only the public reader renders the site header.
  assert.match(knowledgeReader, /<SiteHeader pathname="\/knowledge\/" handbookReader \/>/);
  assert.match(footer, /aria-label="Footer navigation"/);
  assert.match(footer, /wikiMode \? "Portfolio" : "Dev Wiki"/);
  assert.match(knowledgeDirectory, /<SiteFooter wikiMode \/>/);
  assert.match(knowledgeReader, /<SiteFooter wikiMode \/>/);
  assert.match(renderer, /href="#main"|id="main"/);
});

test("site and owner navigation use native anchors for reliable full-page routing", () => {
  for (const component of [header, footer, projectCard, knowledgeDirectory, knowledgeReader]) {
    assert.doesNotMatch(component, /from ["']next\/link["']/);
    assert.match(component, /<a\b[^>]*href=/);
  }
  assert.match(footer, /<a href="\/admin\/">Admin<\/a>/);
  assert.match(footer, /href=\{wikiMode \? "\/" : "\/knowledge\/"\}/);
  assert.doesNotMatch(knowledgeDirectory, /All handbooks →/);
  assert.doesNotMatch(knowledgeDirectory, /id="all-references"|aria-label="Developer Wiki documents"/);
});

test("normal-click destinations remain present in the generated portfolio route map", async () => {
  const pages = JSON.parse(await readFile("lib/static-pages.json", "utf8"));
  for (const pathname of ["/", "/portfolio/projects/", "/about/", "/contact/"]) {
    assert.ok(pages[pathname], `normal navigation destination is missing: ${pathname}`);
  }
  // /admin/ is the studio home; the asset manager is served at /admin/assets/ (#157).
  assert.match(worker, /if\(isStudioPath\(url\.pathname\)\)/);
  assert.match(worker, /adminPageRequest\(request, managerPages\[/);
  for (const pathname of ["/admin/knowledge/"]) {
    assert.match(knowledgeDirectory, new RegExp(`href=[\"']${pathname.replaceAll("/", "\\/")}`));
  }
});

test("the generated page catalog includes the required public routes", async () => {
  const pages = JSON.parse(await readFile("lib/static-pages.json", "utf8"));
  for (const pathname of [
    "/",
    "/about/",
    "/contact/",
    "/portfolio/projects/",
    "/work/",
    "/portfolio/projects/auralogbook/",
  ]) {
    assert.ok(pages[pathname], `missing generated route ${pathname}`);
  }
});

test("project cards consume the shared catalog and are mounted on all project indexes", () => {
  assert.match(projectCard, /ProjectDefinition/);
  assert.match(projectCard, /project\.name|project\.cardTitle/);
  assert.match(projectCard, /project\.description/);
  assert.match(projectCard, /project\.preTitle/);
  assert.match(projectCard, /project\.technologies\.map/);
  assert.match(projectCard, /project\.image/);
  assert.match(projectCard, /project\.slug/);
  assert.match(projectCard, /Object\.values\(PROJECTS\)/);
  assert.match(renderer, /ProjectCardGrid/);
  assert.match(renderer, /HOME_PROJECT_SLUGS/);
  assert.match(catalog, /"auralogbook"/);
  assert.match(catalog, /"75-hard-automation"/);
  assert.match(catalog, /"apple-ecosystem"/);
  assert.match(projectCard, /Explore more projects/);
  assert.match(projectCard, /\/portfolio\/projects\//);
  assert.match(renderer, /pathname === "\/portfolio\/projects\/"/);
  // Case study heroes read name, pre-title, lead, and image from the catalog (#132).
  assert.match(caseStudyShell, /\{project\.preTitle\}/);
  assert.match(caseStudyShell, /\{project\.description\}/);
  assert.match(caseStudyShell, /src=\{project\.image\}/);
  assert.match(catalog, /renderProjectCard/);
});

test("portfolio project cards render labeled technology marks in both page renderers", () => {
  for (const source of [catalog, projectCard]) {
    assert.match(source, /from "simple-icons"/);
    for (const icon of ["siApple", "siNotion", "siReact", "siTypescript", "siDotnet", "siMui", "siRedux"]) {
      assert.ok(source.includes(icon), `missing official Simple Icons export: ${icon}`);
    }
  }
  assert.match(catalog, /technologies: \{ label: string; icon\?: string \}\[\]/);
  assert.match(catalog, /class="tech-chip"/);
  assert.match(catalog, /<svg aria-hidden="true" focusable="false" viewBox="0 0 24 24">/);
  assert.match(projectCard, /project\.technologies\.map/);
  assert.match(projectCard, /aria-label="Technologies and project themes"/);
  assert.match(css, /\.tech-chip\{[\s\S]*?font-size:12px/);
});

test("project-card labels render without a decorative arrow", () => {
  assert.match(catalog, /cardLinkLabel: "Explore Aura Logbook"/);
  assert.doesNotMatch(catalog, /cardLinkLabel: "Explore Aura Logbook ↗"/);
  // #100: the CSS-generated ↗ rendered as an emoji on Apple devices, so links carry no arrow.
  assert.doesNotMatch(css, /\.worklink:after\{content:/);
  assert.match(projectCard, /project\.cardLinkLabel/);
});

/**
 * #100: links and buttons carry no decorative arrow glyphs (↗ → ← ↑ ↓), which
 * render as emoji on some platforms. Arrows inside explanatory text, such as
 * "2 weeks → 3 days", are content and stay.
 */
test("generated pages have no decorative arrows in links or buttons", async () => {
  const pages = JSON.parse(await readFile("lib/static-pages.json", "utf8"));
  // A decorative arrow leads or trails the label ("← Back", "Explore ↗"), optionally in its own span.
  const leading = /<(?:a|button)\b[^>]*>\s*(?:<span\b[^>]*>)?\s*[↗→←↑↓]/;
  const trailing = /[↗→←↑↓]\s*(?:<\/span>)?\s*<\/(?:a|button)>/;
  for (const [route, html] of Object.entries(pages)) {
    assert.doesNotMatch(html, leading, `${route} has a leading arrow in a link or button`);
    assert.doesNotMatch(html, trailing, `${route} has a trailing arrow in a link or button`);
  }
  for (const source of [caseStudyShell, projectCard, knowledgeDirectory, knowledgeReader]) {
    assert.doesNotMatch(source, /[↗→←↑↓]\s*<\/a>|<a\b[^>]*>\s*[↗→←↑↓]/);
  }
});

test("portfolio cards and actions use the shared glass and focus treatments", () => {
  assert.match(css, /--glass:rgba\(/);
  assert.match(css, /\.project\{[^}]*linear-gradient/);
  assert.match(css, /\.project:hover\{[^}]*translateY\(-5px\)/);
  // Buttons are pills through the shared shape scale (#280).
  assert.match(css, /--radius-pill:999px/);
  assert.match(css, /\.button\{[^}]*border-radius:var\(--radius-pill\)/);
  assert.match(css, /prefers-reduced-motion:reduce/);
  assert.match(css, /a:focus-visible,button:focus-visible,summary:focus-visible/);
});

/** The approved shape scale and heading font (#280): one radius per role, Georgia for h1-h3 only. */
test('the shape scale and Georgia headings come from shared variables (#280)', async () => {
  const css = await readFile(new URL('../static-source/assets/site.css', import.meta.url), 'utf8');
  const redesign = await readFile(new URL('../static-source/assets/redesign.css', import.meta.url), 'utf8');
  for (const token of ['--radius-ctl:8px', '--radius-card:20px', '--radius-pill:999px']) assert.ok(css.includes(token), token);
  // Only headings switch to Georgia (--heading-font); --serif stays the body face, so lead text, number tiles and labels keep Avenir.
  assert.match(css, /--serif:var\(--font\);--heading-font:Georgia/);
  // The shared tokens use --heading for a color. A font under that name makes their titles and labels lose it (#547).
  assert.doesNotMatch(css, /--heading\s*:|var\(--heading\)/);
  for (const h of ['h1', 'h2', 'h3']) assert.match(css, new RegExp(`(^|[}\\s])${h}\\{font-family:var\\(--heading-font\\)`), `${h} uses the heading face`);
  assert.match(css, /\.post-lead\{[^}]*var\(--serif\)/, 'the post lead keeps the body face');
  assert.match(redesign, /--rd-display:"Avenir Next"/, 'case-study numbers, counts and labels keep Avenir');
  assert.match(redesign, /--rd-heading:Georgia/);
  assert.match(redesign, /body\.rd h1,body\.rd h2,body\.rd h3\{font-family:var\(--rd-heading\)/);
  const studio = await readFile(new URL('../app/admin/studio.css', import.meta.url), 'utf8');
  assert.match(css, /\.code\{[^}]*border-radius:4px/, 'code blocks keep their small radius');
  // QA-PP follow-up: the dashboard week buttons (#300), the brand-kit image box and the walkthrough screenshot frame.
  assert.match(studio, /\.dash-week-button\{[^}]*border-radius:var\(--radius-pill\)/, 'calendar Previous/Next are pills');
  assert.match(studio, /\.brand-image-field\{[^}]*border-radius:var\(--radius-card\)/, 'the brand-kit image box is a card');
  assert.match(css, /#post-dialog \.is-step-screenshot \.post-visual-stage\{[^}]*border-radius:calc\(var\(--radius-card\) - 6px\)/, 'the screenshot frame matches the image stage');
  for (const file of [studio, css]) assert.doesNotMatch(file, /\.(dash-week-button|brand-image-field)\{[^}]*border-radius:\d+px/);
  // Inquiry fields take the control radius from the shared Field rule (#289).
  for (const sel of ['\\.sp-button', ':where\\(\\.home-field,\\.inquiry-field[^)]*\\) :is\\([^{]*', '\\.creator-page \\.post-dialog']) {
    assert.match(css, new RegExp(`${sel}\\{[^}]*border-radius:var\\(--radius-(pill|ctl|card)\\)`), sel);
  }
});

test("phone headings scale with the viewport so long words never split mid-word (#283)", async () => {
  const css = await readFile("static-source/assets/site.css", "utf8");
  // The h1 rule must sit inside a phone media block: match the whole block, from its opening brace to the brace that closes it.
  assert.match(css, /@media\(max-width:650px\)\{h1\{font-size:clamp\(34px,10\.5vw,54px\);letter-spacing:-1\.5px\}\}/);
  assert.ok(css.lastIndexOf("h1{font-size:clamp(34px,10.5vw,54px)") > css.indexOf("h1{font-size:clamp(54px,6vw,86px)"), "the phone rule comes after the 54px base");
});

test("every footer carries both marks and dark mode shows the dark-background one (#606)", async () => {
  const css = await readFile("static-source/assets/site.css", "utf8");
  const pages = JSON.parse(await readFile("lib/static-pages.json", "utf8"));
  const footers = [["React pages", await readFile("components/site-footer.tsx", "utf8")], ...Object.entries(pages)];
  for (const [route, source] of footers) {
    assert.match(source, /logo-on-light" src="\/assets\/brandmark\.png"/, route);
    assert.match(source, /logo-on-dark" src="\/assets\/gemsforge-logo-on-dark\.png"/, route);
  }
  // Both ways into dark mode: the site's toggle, and the OS setting when the visitor hasn't chosen light.
  for (const root of [':root[data-theme="dark"]', ':root:not([data-theme="light"])']) {
    assert.ok(css.includes(`${root} .site-footer-brand .logo-on-light{display:none}`), root);
    assert.ok(css.includes(`${root} .site-footer-brand .avatar.logo-on-dark{display:inline-grid}`), root);
  }
});
