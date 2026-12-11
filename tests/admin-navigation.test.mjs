import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { OWNER_EMAILS, adminPageRequest, isOwner, ownerPageGate } from '../lib/media-server.ts';
import { ASSETS_MANAGER_PATH, isStudioPath, resolveStudioRoute } from '../lib/studio-routes.ts';
import { renderStudioNav, studioNavCurrentLabel } from '../lib/studio-nav.ts';
import { summarizeStudioStats, studioNextActions } from '../lib/studio-stats.ts';
import { AVAILABLE_STUDIO_TOOLS, PLANNED_STUDIO_TOOLS, STUDIO_TOOLS, plannedStudioTool } from '../lib/studio-tools.ts';
// Owner requests use the active site's first owner, so they pass for any site (#165).
import { SITE_CONFIG } from '../lib/site-config.mjs';
import { siteSource } from "./site-page-source.mjs";

const site = 'https://www.gemsforge.com';
const ownerHeaders = {
  'oai-authenticated-user-id': 'owner-site-id',
  'oai-authenticated-user-email': SITE_CONFIG.ownerEmails[0],
};
const ownerRequest = (path, headers = ownerHeaders, method = 'GET') =>
  new Request(`${site}${path}`, { method, headers });

test('Manage Project Assets remains protected and does not expose identity data', async () => {
  const manager = '<main>private owner workspace</main>';
  const anonymous = adminPageRequest(ownerRequest('/admin/', {}), manager);
  assert.equal(anonymous.status, 302);
  assert.equal(new URL(anonymous.headers.get('location')).searchParams.get('return_to'), '/admin/');
  assert.equal(anonymous.headers.get('cache-control'), 'private, no-store');

  const otherUser = adminPageRequest(adminRequest('/admin/', {
    'oai-authenticated-user-id': 'other-user-id',
    'oai-authenticated-user-email': 'other@example.com',
  }), manager);
  assert.equal(otherUser.status, 403);
  assert.equal(await otherUser.text(), 'This workspace is available only to the portfolio owner.');

  const owner = adminPageRequest(ownerRequest('/admin/'), manager);
  assert.equal(owner.status, 200);
  assert.equal(owner.headers.get('cache-control'), 'private, no-store');
  assert.equal(owner.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.equal(await owner.text(), manager);
});

// #190: Cloudflare Access admits both owner addresses, so the Worker must too.
test('every owner email opens the studio and any other identity is refused', async () => {
  // GemsForge's exact list is pinned in tests/site-config.test.mjs; here the
  // Worker must admit every owner of the active site, in any letter case.
  assert.deepEqual([...OWNER_EMAILS].sort(), [...SITE_CONFIG.ownerEmails].sort());
  for (const email of [...SITE_CONFIG.ownerEmails, SITE_CONFIG.ownerEmails.at(-1).toUpperCase()]) {
    const headers = { 'oai-authenticated-user-id': 'owner-site-id', 'oai-authenticated-user-email': email };
    assert.equal(isOwner(ownerRequest('/admin/site-content', headers)), true, email);
    assert.equal(ownerPageGate(ownerRequest('/admin/site-content', headers)), null, email);
  }
  const stranger = ownerPageGate(ownerRequest('/admin/site-content', {
    'oai-authenticated-user-id': 'other-user-id',
    'oai-authenticated-user-email': 'someone@gemsforge.com',
  }));
  assert.equal(stranger.status, 403);
  assert.equal(isOwner(ownerRequest('/admin/', { 'oai-authenticated-user-email': 'forgekeeper@gemsforge.com' })), false, 'an email without a verified identity is not the owner');
  assert.equal(ownerPageGate(ownerRequest('/admin/', {})).status, 302);
});

test('Manage Project Assets gives both upload steps the same panel and a clear Wiki file note', async () => {
  const [manager, workflow, directory] = await Promise.all([
    readFile(new URL('../lib/image-manager.html', import.meta.url), 'utf8'),
    readFile(new URL('../public/assets/manage-project-assets.js', import.meta.url), 'utf8'),
    readFile(new URL('../components/knowledge-directory.tsx', import.meta.url), 'utf8'),
  ]);

  assert.match(manager, /<title>Manage Project Assets/);
  assert.match(manager, /<h1>Manage Project Assets<\/h1>/);
  assert.match(manager, /Project Assets Manager/);
  assert.match(manager, /Wiki Page Uploader/);
  assert.equal((manager.match(/class="ws-panel"/g) || []).length, 3);
  assert.match(manager, /<aside class="ws-callout" id="wiki-uploader-help" role="note"/);
  assert.match(manager, /Accepted files · up to 20 MB/);
  assert.match(manager, /id="upload-form"/);
  assert.match(manager, /<form id="wiki-upload-form"\s+action="\/api\/knowledge"/);
  assert.match(manager, /<select id="wiki-folder" name="folder" required/);
  assert.match(manager, /<h2 id="wiki-uploader-heading">Wiki Page Uploader<\/h2>/);
  assert.match(manager, /<p id="message" role="status" aria-live="polite"><\/p>/);
  assert.match(manager, /<label for="image">Attachment file<\/label>\s*<input type="file" id="image"[^>]*aria-describedby="media-uploader-help paste-help"/);
  assert.match(manager, /<p class="sub" id="project-assets-description">Upload, edit, publish, or remove portfolio attachments\.<\/p>/);
  assert.match(manager, /<p class="sub" id="wiki-uploader-description">Uploads are saved to your owner-only Developer Wiki\.<\/p>/);
  assert.match(manager, /aria-describedby="wiki-uploader-description wiki-uploader-help"/);
  // Every visible field caption must be a label bound to its control.
  for (const [, id] of manager.matchAll(/<div class="ws-field[^"]*">\s*<(?:input|select|textarea)[^>]*id="([^"]+)"/g)) assert.fail(`#${id} has no label`);
  for (const [, id] of manager.matchAll(/<label for="([^"]+)"/g)) assert.match(manager, new RegExp(`id="${id}"`));
  const ids = [...manager.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => id);
  assert.equal(new Set(ids).size, ids.length, 'admin workspace IDs must remain unique for label and description references');
  assert.doesNotMatch(manager, /separate tab/);
  const uploaderView = directory.split('if (uploaderOnly) {')[1]?.split('async function deleteReference')[0] ?? '';
  assert.doesNotMatch(uploaderView, /className="eyebrow"|<h1\b|Accepted files:/);
  assert.match(workflow, /fetch\("\/api\/knowledge", \{ method: "POST", body: new FormData\(wikiForm\)/);
  assert.match(workflow, /new URLSearchParams\(window\.location\.search\)\.get\("folder"\)/);
  assert.match(workflow, /\["handbooks\/git", "Git and GitHub"\]/);
});

test('generated footer links to Admin without client-side identity checks', async () => {
  const [home, generatedPages, stylesheet] = await Promise.all([
    siteSource('/'),
    readFile(new URL('../lib/static-pages.json', import.meta.url), 'utf8'),
    readFile(new URL('../static-source/assets/site.css', import.meta.url), 'utf8'),
  ]);

  assert.doesNotMatch(home, /href="\/admin\/?"/);
  assert.doesNotMatch(stylesheet, /\.footer\s+nav\s*\{\s*display\s*:\s*none\s*;?\s*\}/);

  for (const page of Object.values(JSON.parse(generatedPages))) {
    if (page.includes('<nav aria-label="Footer navigation">')) {
      const footer = page.match(/<nav aria-label="Footer navigation">([\s\S]*?)<\/nav>/)?.[1];
      assert.ok(footer, 'generated footer navigation exists');
      assert.match(footer, /<a href="\/admin\/">Admin<\/a>/);
      assert.match(footer, /<a href="\/knowledge\/">Dev Wiki<\/a>/);
      assert.equal((footer.match(/>Admin<\/a>/g) || []).length, 1);
      assert.doesNotMatch(page, /admin-navigation\.js/);
    }
  }
});

function adminRequest(path, headers) {
  return ownerRequest(path, headers);
}

const route = (path) => resolveStudioRoute(new URL(`${site}${path}`));

test('studio routes: /admin is the workspace home and the asset manager keeps its deep links', () => {
  assert.deepEqual(route('/admin'), { kind: 'app', returnTo: '/admin' });
  // Footer and bookmarked /admin/ links reach the home through one redirect.
  assert.deepEqual(route('/admin/'), { kind: 'redirect', location: `${site}/admin` });
  assert.deepEqual(route('/admin/assets/'), { kind: 'assets', returnTo: '/admin/assets/' });
  assert.deepEqual(route('/admin/assets'), { kind: 'redirect', location: `${site}/admin/assets/` });
  // Links written before the workspace home existed still open the right manager step.
  assert.deepEqual(route('/admin/?step=wiki-uploader'), { kind: 'redirect', location: `${site}/admin/assets/?step=wiki-uploader` });
  assert.deepEqual(route('/admin/?step=wiki-uploader&folder=handbooks%2Fgit'), {
    kind: 'redirect', location: `${site}/admin/assets/?step=wiki-uploader&folder=handbooks%2Fgit`,
  });
  assert.deepEqual(route('/admin/assets/?step=wiki-uploader'), { kind: 'assets', returnTo: '/admin/assets/?step=wiki-uploader' });
  // React owner routes keep the established no-trailing-slash form.
  assert.deepEqual(route('/admin/knowledge/'), { kind: 'redirect', location: `${site}/admin/knowledge` });
  assert.deepEqual(route('/admin/knowledge/handbooks/'), { kind: 'redirect', location: `${site}/admin/knowledge/handbooks` });
  assert.deepEqual(route('/admin/handbooks'), { kind: 'app', returnTo: '/admin/handbooks' });
  assert.deepEqual(route('/admin/brand-kit/'), { kind: 'redirect', location: `${site}/admin/brand-kit` });
  assert.deepEqual(route('/admin/knowledge/read?id=abc'), { kind: 'app', returnTo: '/admin/knowledge/read?id=abc' });
  // Unknown owner paths are gated, then 404; they never reach the public catch-all.
  assert.deepEqual(route('/admin/unknown-tool'), { kind: 'notFound', returnTo: '/admin/unknown-tool' });
  assert.deepEqual(route('/admin/unknown-tool/'), { kind: 'notFound', returnTo: '/admin/unknown-tool/' });
  assert.deepEqual(route('/admin/knowledge/a/b'), { kind: 'notFound', returnTo: '/admin/knowledge/a/b' });
  for (const tool of STUDIO_TOOLS) assert.notEqual(route(tool.href).kind, 'notFound', `${tool.href} is a known route`);
});

test('every studio destination is owner-gated for anonymous and non-owner visitors', () => {
  assert.equal(isStudioPath('/admin'), true);
  assert.equal(isStudioPath('/admin/anything/else'), true);
  assert.equal(isStudioPath('/administrator/'), false);
  assert.equal(isStudioPath('/knowledge/'), false);
  const otherHeaders = { 'oai-authenticated-user-id': 'other-user-id', 'oai-authenticated-user-email': 'other@example.com' };
  const destinations = ['/admin', '/admin/assets/', '/admin/unknown-tool', ...STUDIO_TOOLS.map((tool) => tool.href)];
  for (const path of destinations) {
    assert.ok(isStudioPath(new URL(`${site}${path}`).pathname), `${path} must live under /admin`);
    const decision = route(path);
    if (decision.kind === 'redirect') continue; // Redirects render nothing; their target is checked below.
    const anonymous = ownerPageGate(ownerRequest(path, {}), decision.returnTo);
    assert.equal(anonymous?.status, 302, `${path} redirects anonymous visitors to sign in`);
    assert.equal(new URL(anonymous.headers.get('location')).searchParams.get('return_to'), decision.returnTo);
    assert.equal(ownerPageGate(ownerRequest(path, otherHeaders), decision.returnTo)?.status, 403, `${path} denies non-owners`);
    assert.equal(ownerPageGate(ownerRequest(path), decision.returnTo), null, `${path} opens for the owner`);
  }
  for (const tool of STUDIO_TOOLS) {
    const decision = route(tool.href);
    assert.notEqual(decision.kind, 'redirect', `${tool.label} links to its canonical URL`);
  }
});

test('studio registry separates available tools from planned ones', () => {
  assert.deepEqual(AVAILABLE_STUDIO_TOOLS.map((tool) => tool.id), ['project-assets', 'wiki-uploader', 'dev-wiki', 'site-content', 'content-promotion', 'booking', 'brand-kit', 'templates', 'inbox', 'dashboard', 'settings']);
  assert.deepEqual(PLANNED_STUDIO_TOOLS, [], 'every studio tool is available (#159, #160, #164, #167, #168)');
  assert.equal(new Set(STUDIO_TOOLS.map((tool) => tool.id)).size, STUDIO_TOOLS.length);
  assert.ok(AVAILABLE_STUDIO_TOOLS.every((tool) => tool.href.startsWith(ASSETS_MANAGER_PATH) || tool.href.startsWith('/admin/knowledge') || ['/admin/site-content', '/admin/content-promotion', '/admin/booking', '/admin/brand-kit', '/admin/templates', '/admin/inbox', '/admin/dashboard', '/admin/settings'].includes(tool.href)));
  assert.ok(PLANNED_STUDIO_TOOLS.every((tool) => tool.plannedScope?.length));
  assert.equal(plannedStudioTool('project-assets'), undefined);
  assert.equal(plannedStudioTool('brand-kit'), undefined, 'the brand kit is available (#159)');
  assert.equal(plannedStudioTool('templates'), undefined, 'templates is available (#160)');
});

test('one studio navigation renderer serves every studio page', () => {
  const nav = renderStudioNav('brand-kit');
  assert.match(nav, /^<nav class="studio-nav" aria-label="Studio workspace">/);
  assert.match(nav, /<a class="studio-brand" href="\/admin"><img src="\/assets\/gemsforge-crest\.webp" alt=""/);
  assert.match(nav, /<details class="studio-menu" open>/, 'menu is open without scripts');
  assert.match(nav, /<span class="studio-menu-current">Brand kit<\/span>/);
  assert.equal((nav.match(/aria-current="page"/g) || []).length, 1);
  assert.match(nav, /<a class="studio-nav-link" href="\/admin\/brand-kit" aria-current="page">/);
  assert.equal((nav.match(/studio-chip-planned">.*?<\/svg>Planned</g) || []).length, PLANNED_STUDIO_TOOLS.length);
  assert.match(nav, /<p class="studio-nav-heading" id="studio-nav-available">Available tools<\/p>/);
  assert.doesNotMatch(nav, /studio-nav-planned/, 'no empty Planned group when nothing is planned');
  for (const tool of STUDIO_TOOLS) assert.ok(nav.includes(`href="${tool.href.replace('&', '&amp;')}"`), `${tool.label} is in the nav`);
  // The asset manager's panel switch relies on these attributes.
  const assets = renderStudioNav('wiki-uploader');
  assert.match(assets, /href="\/admin\/assets\/" data-workspace-step="project-assets"/);
  assert.match(assets, /href="\/admin\/assets\/\?step=wiki-uploader" aria-current="page" data-workspace-step="wiki-uploader"/);
  assert.doesNotMatch(assets, /Walkthrough uploader|href="\/knowledge\/"/, 'no dead or public-only links');
  assert.match(renderStudioNav('home'), /href="\/admin" aria-current="page"><svg class="studio-icon"[^>]*aria-hidden="true"[^>]*>.*?<\/svg><span class="studio-nav-label">Studio home/);
  assert.equal(studioNavCurrentLabel('unknown'), 'Studio home');
});

test('studio home status lines count drafts and stay blank when an API is unavailable', () => {
  assert.deepEqual(summarizeStudioStats(null, null), {});
  assert.deepEqual(summarizeStudioStats(
    [{ published: false }, { published: true }, { published: false }],
    [{ published: false }, { published: true }, {}],
  ), {
    'project-assets': '2 drafts waiting to publish · 1 live',
    'wiki-uploader': '1 draft reference waiting to publish',
    'dev-wiki': '2 published references',
  });
  assert.deepEqual(summarizeStudioStats([{ published: true }], []), {
    'project-assets': '1 attachment live, no drafts waiting',
    'wiki-uploader': 'No draft references waiting',
    'dev-wiki': '0 published references',
  });
});

test('studio home attention list shows only waiting work and never claims all clear without data', () => {
  const paths = { assets: '/admin/assets/', wikiUploader: '/admin/assets/?step=wiki-uploader' };
  assert.deepEqual(studioNextActions(null, null, paths), { status: 'unavailable' });
  assert.deepEqual(studioNextActions([{ published: true }], [{}, { published: true }], paths), { status: 'ready', items: [], partial: false });
  const next = studioNextActions(
    [{ published: false }, { published: true }],
    [{ published: false }, { published: false }, {}],
    paths,
  );
  assert.equal(next.status, 'ready');
  assert.equal(next.partial, false);
  assert.deepEqual(next.items.map((item) => [item.id, item.count, item.title, item.href]), [
    ['publish-references', 2, '2 draft wiki references', paths.wikiUploader],
    ['publish-assets', 1, '1 project asset draft', paths.assets],
  ]);
  const partial = studioNextActions(null, [{ published: false }], paths);
  assert.equal(partial.status === 'ready' && partial.partial, true, 'one unreadable API is flagged');
});

test('studio pages label planned tools and every owner surface links back to the studio home', async () => {
  const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
  const [workspace, manager, directory, worker] = await Promise.all([
    read('../components/studio-workspace.tsx'),
    read('../lib/image-manager.html'),
    read('../components/knowledge-directory.tsx'),
    read('../build/sites-worker.ts'),
  ]);
  assert.match(workspace, /aria-label="Studio workspace"/);
  assert.match(workspace, /renderStudioNavInner\(activeId\)/);
  assert.match(workspace, /<PlannedChip \/>/);
  assert.doesNotMatch(workspace, /PlannedStudioToolPage/, 'the unused planned-tool placeholder page was removed (#160)');
  assert.doesNotMatch(workspace, /<form\b|fetch\(/, 'planned pages must not edit or publish anything');
  assert.match(workspace, /PLANNED_STUDIO_TOOLS\.length \?/, 'the home hides the Planned section when nothing is planned');
  assert.match(manager, /<!--STUDIO_NAV-->/);
  assert.match(manager, /<!--STUDIO_NAV_STYLES-->/);
  assert.doesNotMatch(manager, /data-workspace-step="walkthrough-uploader"|class="ws-side"/);
  assert.match(worker, /renderStudioNav\("wiki-uploader"\)/);
  // Owner wiki views sit in the studio frame (#235), whose nav and crumbs lead home, so the old in-page links are gone.
  assert.doesNotMatch(directory, /<a href="\/admin">Studio home<\/a>/);
  assert.doesNotMatch(directory, /href=\{?["`]\/admin\/\?step=/, 'wiki links point at the asset manager directly');
  assert.match(worker, /if\(isStudioPath\(url\.pathname\)\)/);
});

test('every studio page shares the GemsForge Studio top bar with the portfolio links (#235)', async () => {
  const [workspace, manager, worker, theme] = await Promise.all([
    readFile(new URL('../components/studio-workspace.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../lib/image-manager.html', import.meta.url), 'utf8'),
    readFile(new URL('../build/sites-worker.ts', import.meta.url), 'utf8'),
    readFile(new URL('../static-source/assets/theme.js', import.meta.url), 'utf8'),
  ]);
  const { renderStudioTopbar } = await import('../lib/studio-nav.ts');
  const { SITE_NAV_LINKS, DEV_WIKI_LINK } = await import('../lib/site-nav.ts');
  const bar = renderStudioTopbar('project-assets');
  assert.match(bar, /<span>GemsForge Studio<\/span>/);
  assert.match(bar, /<li aria-current="page">Project assets<\/li>/);
  for (const [href, label] of [...SITE_NAV_LINKS, DEV_WIKI_LINK]) assert.ok(bar.includes(`<a href="${href}">${label}</a>`), label);
  assert.match(bar, /data-theme-toggle-slot/);
  assert.match(theme, /document\.querySelector\("\[data-theme-toggle-slot\]"\)/);
  // The React top bar renders the same brand and links.
  assert.match(workspace, /<span>GemsForge Studio<\/span>/);
  assert.match(workspace, /\[\.\.\.SITE_NAV_LINKS, DEV_WIKI_LINK\]\.map/);
  assert.match(workspace, /import "@\/components\/studio-shell\.css";/);
  // Manage Project Assets uses the studio app frame instead of the site header, card and footer.
  assert.match(manager, /<div class="studio-page studio-app">\s*<!--STUDIO_TOPBAR-->\s*<div class="studio-body">/);
  assert.doesNotMatch(manager, /class="sp-topbar"|creator-footer|class="page-wrap"/);
  assert.match(worker, /\$\{studioNavCss\}\\n\$\{studioShellCss\}/);
  assert.match(worker, /renderStudioTopbar\("project-assets"\)/);
});

test('the studio home keeps waiting work in a side panel beside the tool cards (#235)', async () => {
  const workspace = await readFile(new URL('../components/studio-workspace.tsx', import.meta.url), 'utf8');
  assert.match(workspace, /className="ws-grid ws-grid-aside studio-home-grid"/);
  assert.match(workspace, /<div className="studio-home-aside">\s*<StudioNextActions \/>/);
});

test('studio pages drop the public site section spacing without overriding panel padding (#235)', async () => {
  const shell = await readFile(new URL('../components/studio-shell.css', import.meta.url), 'utf8');
  // :where() keeps the reset at class specificity, so .dash-panel, .promo-card and similar keep their own padding.
  assert.match(shell, /\.studio-main :where\(section\)\{padding-block:0\}/);
  const script = await readFile(new URL('../public/assets/manage-project-assets.js', import.meta.url), 'utf8');
  assert.match(script, /\.studio-crumbs \[aria-current\]/, 'switching Project assets panels renames the breadcrumb');
});

test('stacked studio pages start right under the menu, even when short (#251)', async () => {
  const shell = await readFile(new URL('../components/studio-shell.css', import.meta.url), 'utf8');
  // Without align-content:start the stacked grid shares spare height between the menu row and the page, so a short page's heading drops mid-screen.
  assert.match(shell, /@media \(max-width:900px\)\{[^}]*\.studio-body\{grid-template-columns:1fr;align-content:start\}/);
});

test('the Dev Wiki library uses the GemsForge Studio frame and panel layout (#235)', async () => {
  const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
  const [directory, index, moduleRoute, handbooks, studioCss, publicPage] = await Promise.all([
    read('../components/knowledge-directory.tsx'),
    read('../app/admin/knowledge/page.tsx'),
    read('../app/admin/knowledge/[module]/page.tsx'),
    read('../app/admin/handbooks/page.tsx'),
    read('../app/admin/studio.css'),
    read('../app/knowledge/page.tsx'),
  ]);
  for (const page of [index, moduleRoute, handbooks]) {
    assert.match(page, /<StudioShell activeId="dev-wiki">/);
    assert.match(page, /GemsForge Studio"/);
  }
  assert.match(publicPage, /<KnowledgeDirectory publicMode \/>/);
  const ownerView = directory.split('if (!publicMode) {')[1]?.split('\n  return (\n    <>')[0] ?? '';
  assert.match(ownerView, /createPortal\(actions, actionsSlot\)/);
  assert.match(ownerView, /className="ws-grid ws-pane-grid wiki-studio-grid"/);
  assert.match(ownerView, /className="ws-grid ws-grid-aside wiki-module-grid"/);
  assert.match(ownerView, /aria-label="Wiki modules"/);
  assert.doesNotMatch(ownerView, /<SiteHeader|<SiteFooter|<main\b/, 'the studio shell supplies the header and main landmark');
  assert.match(directory, /<SiteHeader pathname="\/knowledge\/" \/>/);
  assert.match(studioCss, /\.knowledge-studio \.wiki-rail\{grid-area:outline/);
});

test('the handbook reader uses the GemsForge Studio frame and panel layout for the owner (#235)', async () => {
  const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
  const [reader, moduleRoute, studioCss, publicReader] = await Promise.all([
    read('../components/knowledge-reader.tsx'),
    read('../app/admin/knowledge/[module]/page.tsx'),
    read('../app/admin/studio.css'),
    read('../app/knowledge/[id]/page.tsx'),
  ]);
  assert.match(moduleRoute, /<StudioShell activeId="dev-wiki">\s*<KnowledgeReader id=\{id\} \/>/);
  assert.match(publicReader, /<KnowledgeReader id=\{id\} publicMode \/>/);
  const ownerView = reader.split('if (studio) {')[1]?.split('\n  return <>')[0] ?? '';
  assert.match(ownerView, /createPortal\(actions, actionsSlot\)/);
  assert.match(ownerView, /className="ws-grid ws-pane-grid reader-studio-grid"/);
  assert.match(ownerView, /<nav className="reader-pages"/);
  assert.match(ownerView, /<aside className="ws-aside reader-contents" aria-label="Handbook navigation">/);
  assert.doesNotMatch(ownerView, /<SiteHeader|<SiteFooter|<main\b|reader-view-menu/, 'the studio shell supplies the header and main landmark');
  assert.match(reader, /aria-orientation=\{studio \? "vertical" : undefined\}/);
  assert.match(reader, /event\.key === "ArrowDown"/);
  assert.match(studioCss, /\.reader-pages\{grid-area:outline/);
  assert.match(ownerView, /\{download\}Markdown/);
  assert.match(studioCss, /\.ws-bar-optional\{position:absolute/);
});

test('the old standalone uploader URL opens the Wiki uploader step inside the Studio shell (#285)', () => {
  const at = (path) => resolveStudioRoute(new URL(`https://www.gemsforge.com${path}`));
  assert.deepEqual(at('/admin/knowledge/uploader'), { kind: 'redirect', location: 'https://www.gemsforge.com/admin/assets/?step=wiki-uploader' });
  assert.deepEqual(at('/admin/knowledge/uploader/'), { kind: 'redirect', location: 'https://www.gemsforge.com/admin/assets/?step=wiki-uploader' });
  assert.deepEqual(at('/admin/knowledge/uploader?folder=developer-notes&x=1'), { kind: 'redirect', location: 'https://www.gemsforge.com/admin/assets/?step=wiki-uploader&folder=developer-notes' });
  // The destination is the gated asset manager, which the worker renders with the Wiki uploader marked current.
  assert.equal(at('/admin/assets/?step=wiki-uploader').kind, 'assets');
  // Follow the redirect the way the worker does (ownerWorkspaceRequest): resolve the new location, then gate it.
  const hop = at('/admin/knowledge/uploader?folder=developer-notes');
  const landing = resolveStudioRoute(new URL(hop.location));
  assert.equal(landing.kind, 'assets');
  const signedOut = adminPageRequest(new Request(hop.location), '<html></html>', landing.returnTo);
  assert.equal(signedOut.status, 302, 'signed-out visits are sent to sign-in, not shown the uploader');
  assert.equal(new URL(signedOut.headers.get('location')).searchParams.get('return_to'), '/admin/assets/?step=wiki-uploader&folder=developer-notes', 'sign-in returns to the Wiki uploader step');
  // Other knowledge modules still render normally.
  assert.equal(at('/admin/knowledge/handbooks').kind, 'app');
});

test('phones get readable top-bar labels and the portfolio links inside the Studio menu (#284)', async () => {
  const nav = renderStudioNav('site-content');
  const group = nav.match(/<ul class="studio-nav-list studio-nav-portfolio" aria-labelledby="studio-nav-portfolio">(.*?)<\/ul>/)?.[1] ?? '';
  for (const label of ['Home', 'Projects', 'About', 'Contact', 'Dev Wiki']) assert.match(group, new RegExp(`>${label}</span></a>`), label);
  assert.ok(nav.indexOf('studio-nav-portfolio') > nav.indexOf('<details class="studio-menu" open>'), 'the group sits inside the phone menu');
  const shell = await readFile(new URL('../components/studio-shell.css', import.meta.url), 'utf8');
  const phone = shell.slice(shell.lastIndexOf('@media (max-width:700px)'));
  assert.match(phone, /\.studio-topbar \.studio-site-links\{display:none\}/);
  assert.match(phone, /\.studio-topbar-brand span\{position:absolute;width:1px/);
  assert.match(phone, /\.studio-topbar-actions:empty\{display:none\}/);
  const menuCss = await readFile(new URL('../components/studio-nav.css', import.meta.url), 'utf8');
  assert.match(menuCss, /\.studio-nav \.studio-nav-portfolio\{display:none\}/, 'hidden on wider screens, where the top bar shows the links');
});
