import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { DEFAULT_SITE_THEME, SITE_THEMES, SITE_THEME_API, SITE_THEME_IDS, applySiteTheme, contrastRatio, renderSiteThemeCss, siteTheme, siteThemePublishBlocker, validateSiteThemeContent } from '../lib/site-theme.ts';
import { SITE_THEME_CACHE_MS, publishedSiteTheme, resetSiteThemeCache, siteThemeRequest } from '../lib/site-theme-server.ts';
import { isStudioAppRoute } from '../lib/studio-routes.ts';
import { AVAILABLE_STUDIO_TOOLS } from '../lib/studio-tools.ts';

/**
 * Studio Settings and the published site theme (#238): the catalog, contrast,
 * validation, CSS injection, the owner-only draft → publish → restore API,
 * the visitor read path, and the Settings page wiring.
 */

/** In-memory R2 stand-in with etag-conditional and `If-None-Match: *` (create-only) writes. */
class Bucket {
  data = new Map(); version = 0; reads = 0;
  async put(key, value, options = {}) { const old = this.data.get(key); const cond = options.onlyIf; if (cond instanceof Headers ? cond.get('If-None-Match') === '*' && old : cond && old?.etag !== cond.etagMatches) return null; const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value; const etag = String(++this.version); this.data.set(key, { bytes, etag }); return { etag }; }
  async get(key) { this.reads += 1; const item = this.data.get(key); return item ? { etag: item.etag, body: item.bytes, json: async () => JSON.parse(new TextDecoder().decode(item.bytes)) } : null; }
  async list({ prefix }) { return { objects: [...this.data.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false }; }
}

const site = 'https://www.gemsforge.com';
const owner = { 'oai-authenticated-user-id': 'owner', 'oai-authenticated-user-email': 'forgekeeper@gemsforge.com', Origin: site };
const pages = JSON.parse(await readFile(new URL('../lib/static-pages.json', import.meta.url), 'utf8'));
const context = { homeHtml: pages['/'] };
function call(env, path = '', { method = 'GET', body, headers = owner } = {}) {
  const init = { method, headers: { ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) } };
  if (body) init.body = JSON.stringify(body);
  return siteThemeRequest(new Request(site + SITE_THEME_API + path, init), env, context);
}

test('the catalog lists Forest first as the default and shares Aura Logbook theme names', () => {
  assert.deepEqual(SITE_THEMES.map((theme) => theme.id), [...SITE_THEME_IDS]);
  assert.equal(DEFAULT_SITE_THEME, 'forest');
  for (const name of ['ocean', 'sunset', 'amethyst', 'midnight']) assert.ok(SITE_THEME_IDS.includes(name), name);
  assert.equal(siteTheme('nope').id, 'forest', 'unknown ids fall back to the default');
});

test('Forest mirrors the built stylesheets, so the default injects nothing', async () => {
  const css = await readFile(new URL('../static-source/assets/site.css', import.meta.url), 'utf8');
  const forest = siteTheme('forest');
  for (const value of [forest.light.bg, forest.light.ink, forest.light.accent, forest.dark.bg, forest.dark.accent]) assert.ok(css.includes(value), value);
  assert.equal(renderSiteThemeCss('forest'), '');
  assert.equal(applySiteTheme(pages['/'], 'forest'), pages['/']);
});

test('every theme keeps WCAG AA text contrast and a visible focus ring in light and dark', () => {
  for (const theme of SITE_THEMES) {
    for (const mode of ['light', 'dark']) {
      const p = theme[mode];
      for (const [name, fg, bg] of [['ink', p.ink, p.bg], ['ink on surface', p.ink, p.surface], ['muted', p.muted, p.bg], ['muted on surface-3', p.muted, p.surface3], ['accent', p.accent, p.bg], ['accent on surface', p.accent, p.surface], ['gold ink', p.goldInk, p.bg]]) {
        assert.ok(contrastRatio(fg, bg) >= 4.5, `${theme.id} ${mode} ${name}: ${contrastRatio(fg, bg).toFixed(2)}`);
      }
      assert.ok(contrastRatio(p.focus, p.bg) >= 3, `${theme.id} ${mode} focus`);
    }
    for (const [name, fg] of [['on band', theme.onBand], ['muted on band', theme.onBandMuted], ['gold on band', theme.gold]]) {
      assert.ok(contrastRatio(fg, theme.band) >= 4.5, `${theme.id} ${name}`);
    }
  }
});

test('only catalog themes validate, with no extra fields', () => {
  assert.deepEqual(validateSiteThemeContent({ theme: 'ocean' }), { ok: true, content: { theme: 'ocean' } });
  for (const bad of [null, [], 'ocean', { theme: 'Ocean' }, { theme: 'aurora' }, { theme: 'ocean', css: 'x' }, {}]) {
    assert.equal(validateSiteThemeContent(bad).ok, false, JSON.stringify(bad));
  }
});

test('a non-default theme adds one style at the end of head for light, OS dark and chosen dark', () => {
  const html = applySiteTheme(pages['/'], 'ocean');
  assert.match(html, /<html data-site-theme="ocean"/);
  assert.equal((html.match(/<style id="site-theme">/g) || []).length, 1);
  assert.match(html, /<style id="site-theme">[^<]*<\/style><\/head>/);
  const css = renderSiteThemeCss('ocean');
  assert.match(css, /(^|\n)html:root\{--bg:#eef3f5;/);
  assert.match(css, /@media \(prefers-color-scheme:dark\)\{html:root:not\(\[data-theme="light"\]\)\{--bg:#0f171c;/);
  assert.match(css, /html:root\[data-theme="dark"\]\{--bg:#0f171c;/);
  assert.match(css, /html body\.rd\{--rd-bg:#eef3f5;.*--rd-forest:#14232b/);
  assert.match(css, /html :is\(\.studio-nav,\.studio-page\)\{--studio-forest:#14232b;--studio-forest-2:#1d4e63;--studio-on:#eef3f5;/, 'the Studio top bar and nav use the band colors');
  assert.equal(applySiteTheme('<p>no head</p>', 'ocean'), '<p>no head</p>');
});

test('publish requires a saved, unchanged draft, like Booking', () => {
  assert.match(siteThemePublishBlocker({ theme: 'ocean' }, null), /Save a draft first/);
  assert.match(siteThemePublishBlocker({ theme: 'sunset' }, { content: { theme: 'ocean' } }), /unsaved changes/);
  assert.equal(siteThemePublishBlocker({ theme: 'ocean' }, { content: { theme: 'ocean' } }), null);
});

test('the theme API is owner-only and same-origin for writes', async () => {
  const env = { BUCKET: new Bucket() };
  assert.equal((await call(env, '', { headers: {} })).status, 401);
  assert.equal((await call(env, '', { headers: { 'oai-authenticated-user-id': 'someone', 'oai-authenticated-user-email': 'x@example.com' } })).status, 403);
  assert.equal((await call(env, '', { method: 'PUT', body: { content: { theme: 'ocean' }, baseSavedAt: null }, headers: { ...owner, Origin: 'https://evil.example' } })).status, 403);
  assert.equal((await call({}, '')).status, 503);
  assert.equal((await call(env, '', { method: 'PUT', body: { content: { theme: 'neon' }, baseSavedAt: null } })).status, 422);
});

test('save, preview, publish and restore keep drafts private until published', async () => {
  resetSiteThemeCache();
  const env = { BUCKET: new Bucket() };
  const saved = await (await call(env, '', { method: 'PUT', body: { content: { theme: 'amethyst' }, baseSavedAt: null } })).json();
  assert.equal(saved.draft.content.theme, 'amethyst');
  assert.equal(await publishedSiteTheme(env), 'forest', 'a draft never reaches visitors');
  const preview = await (await call(env, '/preview?source=draft')).text();
  assert.match(preview, /data-site-theme="amethyst"/);
  assert.equal((await call(env, '/publish', { method: 'POST', body: { savedAt: 'stale' } })).status, 409);
  const first = await (await call(env, '/publish', { method: 'POST', body: { savedAt: saved.draft.savedAt } })).json();
  assert.equal(await publishedSiteTheme(env), 'amethyst', 'publishing clears this isolate\'s cache');
  const next = await (await call(env, '', { method: 'PUT', body: { content: { theme: 'midnight' }, baseSavedAt: saved.draft.savedAt } })).json();
  assert.equal((await call(env, '', { method: 'PUT', body: { content: { theme: 'ocean' }, baseSavedAt: saved.draft.savedAt } })).status, 409, 'a stale save is refused');
  await call(env, '/publish', { method: 'POST', body: { savedAt: next.draft.savedAt } });
  assert.equal(await publishedSiteTheme(env), 'midnight');
  const restored = await (await call(env, '/restore', { method: 'POST', body: { versionId: first.published.versionId, baseSavedAt: next.draft.savedAt } })).json();
  assert.equal(restored.published.content.theme, 'amethyst');
  assert.equal(await publishedSiteTheme(env), 'amethyst');
  const state = await (await call(env)).json();
  assert.equal(state.versions.length, 3);
});

test('visitors read the published theme at most once per cache window and fall back on errors', async () => {
  resetSiteThemeCache();
  const bucket = new Bucket();
  await bucket.put('site-content/theme/published.json', JSON.stringify({ versionId: 'v', publishedAt: '', content: { theme: 'sunset' } }));
  const env = { BUCKET: bucket };
  assert.equal(await publishedSiteTheme(env, 1000), 'sunset');
  const reads = bucket.reads;
  assert.equal(await publishedSiteTheme(env, 1000 + SITE_THEME_CACHE_MS - 1), 'sunset');
  assert.equal(bucket.reads, reads, 'served from cache');
  await bucket.put('site-content/theme/published.json', JSON.stringify({ content: { theme: 'neon' } }));
  assert.equal(await publishedSiteTheme(env, 1000 + SITE_THEME_CACHE_MS), 'forest', 'invalid stored value falls back');
  resetSiteThemeCache();
  assert.equal(await publishedSiteTheme({ BUCKET: { get: async () => { throw new Error('down'); } } }), 'forest');
  resetSiteThemeCache();
});

test('the worker serves the theme API and themes public pages and the studio', async () => {
  const worker = await readFile(new URL('../build/sites-worker.ts', import.meta.url), 'utf8');
  assert.ok(worker.indexOf('url.pathname === SITE_THEME_API') < worker.indexOf('url.pathname === SITE_CONTENT_API'), 'theme API is matched before the broader site-content prefix');
  assert.match(worker, /return themed\(page\);/);
  assert.match(worker, /handler\.fetch\(request, env, ctx\)\)\.then\(\(response: Response\)=>themedReactPage\(response,env\)\)/);
  assert.match(worker, /return handler\.fetch\(request, env, ctx\)\.then\(\(response: Response\)=>themedReactPage\(response,env\)\)\.then\(privateOwnerPage\);/, 'studio React pages carry the theme and stay private');
  assert.match(worker, /return themedReactPage\(adminPageRequest\(request, managerPages\[/, 'the static Project assets page carries the theme');
});

test('Settings is an owner route in the studio with theme, configurations, identity, preferences and projects', async () => {
  assert.equal(isStudioAppRoute('/admin/settings'), true);
  const tool = AVAILABLE_STUDIO_TOOLS.find((entry) => entry.id === 'settings');
  assert.equal(tool?.href, '/admin/settings');
  assert.equal(tool?.issue, 238);
  const [page, settings] = await Promise.all([
    readFile(new URL('../app/admin/settings/page.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/studio-settings.tsx', import.meta.url), 'utf8'),
  ]);
  assert.match(page, /<StudioShell activeId="settings">/);
  assert.match(page, /title: "Settings · GemsForge Studio"/);
  for (const label of ['Site theme', 'Configurations', 'Site identity', 'Studio preferences', 'Connected projects']) assert.match(settings, new RegExp(`label: "${label}"`));
  assert.match(settings, /<div className="ws-grid ws-pane-grid">/);
  assert.match(settings, /createPortal\(actions, actionsSlot\)/);
  assert.match(settings, /type="submit" form=\{FORM_ID\}/);
  assert.match(settings, /CONFIGURATION_TOOL_IDS = \["booking"/, 'Configurations links to Booking and the other setting tools');
  assert.match(settings, /const APPEARANCE_KEY = "gf-theme"/, 'device appearance shares the toggle\'s storage key');
  assert.match(settings, /<input className="sr-only" type="radio" name="site-theme"/, "color buttons keep a real, focusable radio for keyboards and screen readers");
  assert.match(settings, /<ThemeChip id=\{theme.id\} live=\{theme.id === live.id\} \/>/);
  assert.match(settings, /useEffect\(\(\) => \{\s*applyLiveTheme\(content\.theme\);\s*applyLiveTheme\(content\.theme, previewRef\.current\?\.contentDocument\);\s*\}, \[content\.theme\]\)/, 'the Studio and the preview repaint on every pick, before saving');
  assert.match(settings, /Previewing in Studio only: visitors see \$\{live\.label\} until you publish\./);
  assert.match(settings, /onLoad=\{\(event\) => applyLiveTheme\(content\.theme, event\.currentTarget\.contentDocument\)\}/, 'a reloaded preview keeps the picked theme');
});
