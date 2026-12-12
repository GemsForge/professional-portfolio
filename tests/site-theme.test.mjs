import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { DEFAULT_SITE_THEME, SITE_THEMES, SITE_THEME_IDS, STUDIO_THEME_API, contrastRatio, renderSiteThemeCss, siteTheme, validateSiteThemeContent } from '../lib/site-theme.ts';
import { PUBLIC_SITE_THEME_API, allowedSiteThemeOrigins, publicSiteThemeRequest, savedStudioTheme, studioThemeRequest } from '../lib/studio-theme-server.ts';
import { isStudioAppRoute } from '../lib/studio-routes.ts';
import { AVAILABLE_STUDIO_TOOLS } from '../lib/studio-tools.ts';

/**
 * Studio Settings and the Studio theme (#238): the catalog, contrast,
 * validation, the theme CSS, the owner-only save-and-apply API, the worker
 * wiring (Studio pages only; public pages keep the built-in look), and the
 * Settings page.
 */

/** In-memory R2 stand-in: plain puts and gets. */
class Bucket {
  data = new Map();
  async put(key, value) { this.data.set(key, value); return {}; }
  async get(key) { const value = this.data.get(key); return value === undefined ? null : { json: async () => JSON.parse(value) }; }
}

const site = 'https://www.gemsforge.com';
const owner = { 'oai-authenticated-user-id': 'owner', 'oai-authenticated-user-email': 'forgekeeper@gemsforge.com', Origin: site };
function call(env, { method = 'GET', body, headers = owner, path = STUDIO_THEME_API } = {}) {
  const init = { method, headers: { ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) } };
  if (body) init.body = JSON.stringify(body);
  return studioThemeRequest(new Request(site + path, init), env);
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

test('a non-default theme covers the Studio, light, OS dark and chosen dark', () => {
  const css = renderSiteThemeCss('ocean');
  assert.match(css, /(^|\n)html:root\{--bg:#eef3f5;/);
  assert.match(css, /@media \(prefers-color-scheme:dark\)\{html:root:not\(\[data-theme="light"\]\)\{--bg:#0f171c;/);
  assert.match(css, /html:root\[data-theme="dark"\]\{--bg:#0f171c;/);
  assert.match(css, /html :is\(\.studio-nav,\.studio-page\)\{--studio-forest:#14232b;--studio-forest-2:#1d4e63;--studio-on:#eef3f5;/, 'the Studio top bar and nav use the band colors');
});

test('the Studio theme API is owner-only and same-origin for writes', async () => {
  const env = { BUCKET: new Bucket() };
  assert.equal((await call({})).status, 503);
  assert.equal((await call(env, { headers: {} })).status, 401);
  assert.equal((await call(env, { headers: { 'oai-authenticated-user-id': 'someone', 'oai-authenticated-user-email': 'x@example.com' } })).status, 403);
  assert.equal((await call(env, { method: 'PUT', body: { theme: 'ocean' }, headers: { ...owner, Origin: 'https://evil.example' } })).status, 403);
  assert.equal((await call(env, { method: 'PUT', body: { theme: 'neon' } })).status, 422);
  assert.equal((await call(env, { method: 'POST', body: { theme: 'ocean' } })).status, 405);
  assert.equal((await call(env, { path: STUDIO_THEME_API + '/publish' })).status, 404);
  assert.equal(env.BUCKET.data.size, 0, 'refused requests store nothing');
});

test('a pick saves at once, is private, and is what Studio pages read next', async () => {
  const env = { BUCKET: new Bucket() };
  const first = await call(env);
  assert.equal(first.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(await first.json(), { theme: 'forest', defaults: { theme: 'forest' } });
  const saved = await (await call(env, { method: 'PUT', body: { theme: 'amethyst' } })).json();
  assert.equal(saved.saved, true);
  assert.equal(saved.theme, 'amethyst');
  assert.equal(await savedStudioTheme(env), 'amethyst');
  assert.equal((await (await call(env)).json()).theme, 'amethyst');
});

test('the saved Studio theme falls back to Forest on missing, invalid or unreadable storage', async () => {
  assert.equal(await savedStudioTheme({}), 'forest');
  const bucket = new Bucket();
  await bucket.put('studio/theme.json', JSON.stringify({ theme: 'neon' }));
  assert.equal(await savedStudioTheme({ BUCKET: bucket }), 'forest');
  assert.equal(await savedStudioTheme({ BUCKET: { get: async () => { throw new Error('down'); } } }), 'forest');
});

test('the worker themes Studio pages only and serves the Studio theme API', async () => {
  const worker = await readFile(new URL('../build/sites-worker.ts', import.meta.url), 'utf8');
  assert.match(worker, /url\.pathname === STUDIO_THEME_API/);
  assert.match(worker, /return handler\.fetch\(request, env, ctx\)\.then\(\(response: Response\)=>studioThemedPage\(response,env\)\)\.then\(privateOwnerPage\);/, 'studio React pages carry the theme and stay private');
  assert.match(worker, /return studioThemedPage\(adminPageRequest\(request, managerPages\[/, 'the static Project assets page carries the theme');
  assert.equal((worker.match(/studioThemedPage\(/g) || []).length, 3, 'one definition and the two owner-page uses: public pages are never themed');
});

test('Settings is an owner route in the studio with the Studio theme, owner profile, configurations and projects', async () => {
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
  for (const label of ['Owner profile', 'Studio preferences', 'Configurations', 'Connected projects']) assert.match(settings, new RegExp(`label: "${label}"`));
  assert.doesNotMatch(settings, /label: "Site theme"/, 'site themes come later');
  assert.match(settings, /<div className="ws-grid ws-pane-grid ws-pane-only">/, 'outline and pane only');
  assert.doesNotMatch(settings, /<aside/, 'no read-only theme panel: the picker already shows the current theme');
  assert.doesNotMatch(settings, /createPortal|previewRef|\/publish|Publish theme/, 'no draft, preview or publish step');
  assert.match(settings, /import \{ ConfigurationsSection \} from "@\/components\/settings-configurations"/);
  const configurations = await readFile(new URL('../components/settings-configurations.tsx', import.meta.url), 'utf8');
  assert.match(configurations, /bookingPublishBlocker\(content, draft\)/, 'booking in Settings keeps the #168 save → preview → publish contract');
  assert.match(configurations, /`\$\{BOOKING_API\}\/publish`, \{ method: "POST", headers: JSON_HEADERS, body: JSON\.stringify\(\{ savedAt: draft\.savedAt \}\) \}/, 'Publish sends the exact saved draft');
  assert.match(configurations, /href=\{`\$\{BOOKING_API\}\/preview\?source=draft`\}/, 'Preview opens the real Contact page with the draft');
  assert.match(configurations, /requestJson<\{ draft: HomepageDraft \| null; published: HomepageVersion \| null \}>\(SITE_CONTENT_API/, 'Site content status is read live');
  assert.match(configurations, /`\$\{PROMOTION_API\}\/imports`/, 'Content promotion status is read live');
  for (const id of ['site-content', 'content-promotion', 'brand-kit', 'templates', 'project-assets']) assert.match(configurations, new RegExp(`id: "${id}", status:`), id);
  assert.match(settings, /const APPEARANCE_KEY = "gf-theme"/, 'device appearance shares the toggle\'s storage key');
  assert.match(settings, /<input className="sr-only" type="radio" name="studio-theme"/, 'color buttons keep a real, focusable radio for keyboards and screen readers');
  assert.match(settings, /useEffect\(\(\) => \{ if \(loaded\) applyLiveTheme\(theme\); \}, \[loaded, theme\]\)/, 'Studio repaints on every pick, but not with the default while the saved theme loads');
  assert.match(settings, /else \{ setTheme\(saved\);/, 'a failed save puts the saved theme back');
});

/** #308: the Dev Wiki reads the Studio theme's name, read-only, from a public endpoint. */
test('the public site-theme endpoint shares only the theme name, with CORS for Dev Wiki origins', async () => {
  const wiki = 'https://wiki.example.test';
  const read = (env, origin, method = 'GET') => publicSiteThemeRequest(new Request(site + PUBLIC_SITE_THEME_API, { method, headers: origin ? { Origin: origin } : {} }), env);
  const bucket = new Bucket();
  const env = { BUCKET: bucket, DEV_WIKI_ORIGINS: ` ${wiki}/ , https://other.example.test/path, not a url, ftp://files.example.test` };

  let response = await read(env, wiki);
  assert.deepEqual(await response.json(), { theme: DEFAULT_SITE_THEME });
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), wiki);
  assert.equal(response.headers.get('Vary'), 'Origin');

  await bucket.put('studio/theme.json', JSON.stringify({ theme: 'ocean', savedAt: '2026-12-12T00:00:00.000Z' }));
  response = await read(env, 'http://localhost:5174');
  assert.deepEqual(await response.json(), { theme: 'ocean' }, 'no saved time or other record fields');
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), 'http://localhost:5174');

  assert.deepEqual(allowedSiteThemeOrigins(env), ['http://localhost:5174', 'http://127.0.0.1:5174', wiki, 'https://other.example.test'], 'configured origins are normalized; a trailing slash or path still matches, and invalid entries are dropped');

  response = await read(env, 'https://evil.example.test');
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), null);
  assert.deepEqual(await response.json(), { theme: 'ocean' });

  await bucket.put('studio/theme.json', JSON.stringify({ theme: 'neon' }));
  assert.deepEqual(await (await read(env, wiki)).json(), { theme: DEFAULT_SITE_THEME });

  response = await read(env, wiki, 'OPTIONS');
  assert.equal(response.status, 204);
  assert.equal(response.headers.get('Access-Control-Allow-Methods'), 'GET, OPTIONS');
  assert.equal((await read(env, wiki, 'PUT')).status, 405);
  assert.deepEqual(await (await read({}, wiki)).json(), { theme: DEFAULT_SITE_THEME }, 'no storage still answers Forest');

  const worker = await readFile(new URL('../build/sites-worker.ts', import.meta.url), 'utf8');
  assert.match(worker, /if\(url\.pathname === PUBLIC_SITE_THEME_API\)/);
  assert.doesNotMatch(worker, /theme:'forest'/, 'the worker uses the endpoint\'s own default, not a hard-coded theme');
});
