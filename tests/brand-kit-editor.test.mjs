import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  BRAND_KIT_API,
  BRAND_LIMITS,
  DEFAULT_BRAND_KIT,
  approvedBrandPairs,
  brandSectionOf,
  renderBrandBook,
  renderBrandMarkdown,
  sniffBrandUpload,
  validateBrandKit,
} from '../lib/brand-kit-content.ts';
import { BRAND_PALETTE, contrastRatio } from '../lib/brand-guide.ts';
import { brandKitRequest } from '../lib/brand-kit-server.ts';

/**
 * Editable Brand kit (#240): validation, computed contrast pairs, the two
 * downloads, and the owner-only API with uploads, saves, conflicts and restore.
 */

/** In-memory R2 stand-in with etag-conditional and `If-None-Match: *` (create-only) writes. */
class Bucket {
  data = new Map(); version = 0;
  async put(key, value, options = {}) { const old = this.data.get(key); const cond = options.onlyIf; if (cond instanceof Headers ? cond.get('If-None-Match') === '*' && old : cond && old?.etag !== cond.etagMatches) return null; const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value; const etag = String(++this.version); this.data.set(key, { bytes, etag }); return { etag }; }
  async get(key) { const item = this.data.get(key); return item ? { etag: item.etag, body: item.bytes, json: async () => JSON.parse(new TextDecoder().decode(item.bytes)) } : null; }
  async list({ prefix }) { return { objects: [...this.data.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false }; }
}

const site = 'https://www.gemsforge.com';
const owner = { 'oai-authenticated-user-id': 'owner', 'oai-authenticated-user-email': 'forgekeeper@gemsforge.com', Origin: site };
function call(env, path = '', { method = 'GET', body, headers = owner } = {}) {
  const init = { method, headers: { ...headers } };
  if (body instanceof FormData) init.body = body;
  else if (body) { init.body = JSON.stringify(body); init.headers['Content-Type'] = 'application/json'; }
  return brandKitRequest(new Request(site + BRAND_KIT_API + path, init), env);
}
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const WOFF2 = new Uint8Array([...new TextEncoder().encode('wOF2'), 0, 1, 2]);
const upload = (env, bytes, kind, name = 'file.bin', type = 'application/octet-stream') => {
  const form = new FormData();
  form.set('file', new File([bytes], name, { type }));
  form.set('kind', kind);
  return call(env, '/assets', { method: 'POST', body: form });
};
const clone = (value) => JSON.parse(JSON.stringify(value));

test('the starting kit is today\'s BRAND.md mirror and validates as is', () => {
  assert.deepEqual(DEFAULT_BRAND_KIT.colors.map((color) => color.hex), BRAND_PALETTE.map((color) => color.hex));
  const checked = validateBrandKit(DEFAULT_BRAND_KIT);
  assert.equal(checked.ok, true);
  assert.deepEqual(checked.content, DEFAULT_BRAND_KIT);
});

test('validation normalizes colors and names every bad field, mapped to its editor section', () => {
  const kit = clone(DEFAULT_BRAND_KIT);
  kit.colors[0].hex = '365E3D';
  const fixed = validateBrandKit(kit);
  assert.equal(fixed.ok, true);
  assert.equal(fixed.content.colors[0].hex, '#365e3d');

  const bad = clone(DEFAULT_BRAND_KIT);
  bad.identity.name = '';
  bad.colors[1].hex = 'green';
  bad.colors[2].hex = bad.colors[0].hex;
  bad.type.headings.family = 'Evil"; } body { x';
  bad.type.body.fallback = 'url(x)';
  bad.contacts[0].address = 'not-an-email';
  bad.logo = { id: '../secret.json', alt: 'x' };
  bad.banners = [{ id: '00000000-0000-4000-8000-000000000000.png', alt: '', label: 'Header' }];
  const result = validateBrandKit(bad);
  assert.equal(result.ok, false);
  const fields = result.errors.map((error) => error.field).sort();
  assert.deepEqual(fields, ['banners.0.alt', 'colors.1.hex', 'colors.2.hex', 'contacts.0.address', 'identity.name', 'logo', 'type.body.fallback', 'type.headings.family'].sort());
  assert.deepEqual([...new Set(fields.map(brandSectionOf))].sort(), ['contacts', 'logo', 'palette', 'type']);
  assert.equal(validateBrandKit({ ...clone(DEFAULT_BRAND_KIT), colors: [] }).ok, false, 'a palette needs a color');
});

test('approved pairs are computed from the palette: every pair passes AA and nothing passing is left out', () => {
  const pairs = approvedBrandPairs(DEFAULT_BRAND_KIT.colors);
  assert.ok(pairs.length >= 8);
  for (const pair of pairs) assert.ok(contrastRatio(pair.text.hex, pair.background.hex) >= 4.5);
  const colors = DEFAULT_BRAND_KIT.colors;
  const passing = colors.flatMap((a) => colors.filter((b) => b !== a && contrastRatio(a.hex, b.hex) >= 4.5)).length;
  assert.equal(pairs.length, passing);
  assert.deepEqual(approvedBrandPairs([{ name: 'A', hex: '#777777', role: '' }, { name: 'B', hex: '#888888', role: '' }]), []);
});

test('uploads are recognized by their bytes, so SVG and renamed files are refused', () => {
  assert.equal(sniffBrandUpload(PNG, 'image'), 'png');
  assert.equal(sniffBrandUpload(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), 'image'), 'jpg');
  assert.equal(sniffBrandUpload(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 '), 'image'), 'webp');
  assert.equal(sniffBrandUpload(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg">'), 'image'), null);
  assert.equal(sniffBrandUpload(PNG, 'font'), null);
  assert.equal(sniffBrandUpload(WOFF2, 'font'), 'woff2');
  assert.equal(sniffBrandUpload(new Uint8Array([0, 1, 0, 0, 9]), 'font'), 'ttf');
});

test('BRAND.md and the brand book escape every value and carry the computed pairs', () => {
  const kit = clone(DEFAULT_BRAND_KIT);
  kit.identity.name = 'Gems <script>alert(1)</script> | Forge';
  kit.voice = ['Use *plain* words'];
  const markdown = renderBrandMarkdown(kit, '2026-12-08T10:00:00.000Z', '2026-12-08T11:00:00.000Z');
  assert.match(markdown, /^# Gems \\<script\\>alert\(1\)\\<\/script\\> \\\| Forge brand guide/);
  assert.match(markdown, /\| Deep green-black \| White \| 14\.87:1 \|/);
  assert.match(markdown, /- Use \\\*plain\\\* words/);
  assert.match(markdown, /## Authoring by platform/);

  const book = renderBrandBook(kit, new Map(), null, '2026-12-08T11:00:00.000Z');
  assert.doesNotMatch(book, /<script>alert/);
  assert.match(book, /<title>Gems &lt;script&gt;alert\(1\)&lt;\/script&gt; \| Forge brand book<\/title>/);
  assert.match(book, /@media print\{/);
  assert.match(book, /onclick="window\.print\(\)"/);
  assert.doesNotMatch(book, /https?:\/\/(?!www\.w3\.org)/, 'the book loads nothing from the network');
  const withLogo = { ...kit, logo: { id: '00000000-0000-4000-8000-000000000000.png', alt: 'GemsForge diamond logo' } };
  const embedded = renderBrandBook(withLogo, new Map([[withLogo.logo.id, 'data:image/png;base64,AAAA']]), null);
  assert.match(embedded, /<img class="cover-logo" src="data:image\/png;base64,AAAA" alt="GemsForge diamond logo">/);
});

test('anonymous and non-owner users cannot read, download or change the kit, and cross-origin writes are refused', async () => {
  const env = { BUCKET: new Bucket() };
  for (const [path, method] of [['', 'GET'], ['/book', 'GET'], ['/brand.md', 'GET'], ['/assets/x.png', 'GET'], ['', 'PUT'], ['/restore', 'POST'], ['/assets', 'POST']]) {
    const body = method === 'GET' ? undefined : {};
    assert.equal((await call(env, path, { method, body, headers: { Origin: site } })).status, 401, path);
    const other = await call(env, path, { method, body, headers: { 'oai-authenticated-user-id': 'x', 'oai-authenticated-user-email': 'other@example.com', Origin: site } });
    assert.equal(other.status, 403, path);
    assert.equal(other.headers.get('Cache-Control'), 'private, no-store');
  }
  assert.equal((await call(env, '', { method: 'PUT', body: { content: DEFAULT_BRAND_KIT, baseSavedAt: null }, headers: { ...owner, Origin: 'https://evil.example' } })).status, 403);
  assert.equal((await upload({ BUCKET: env.BUCKET }, PNG, 'image')).status, 201, 'same-origin owner upload works');
});

test('uploads are typed by content, served owner-only with nosniff, and must exist before a save uses them', async () => {
  const env = { BUCKET: new Bucket() };
  const svg = await upload(env, new TextEncoder().encode('<svg onload="alert(1)"/>'), 'image', 'logo.png', 'image/png');
  assert.equal(svg.status, 415);
  const tooBig = await upload(env, new Uint8Array(3 * 1024 * 1024 + 1).fill(1), 'image');
  assert.equal(tooBig.status, 413);
  const image = await (await upload(env, PNG, 'image', 'logo.png')).json();
  assert.match(image.asset.id, /^[0-9a-f-]{36}\.png$/);
  const served = await call(env, `/assets/${image.asset.id}`);
  assert.equal(served.headers.get('Content-Type'), 'image/png');
  assert.equal(served.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal((await call(env, '/assets/..%2Fkit.json')).status, 404);

  const kit = { ...clone(DEFAULT_BRAND_KIT), logo: { id: '11111111-1111-4111-8111-111111111111.png', alt: 'Logo' } };
  assert.equal((await call(env, '', { method: 'PUT', body: { content: kit, baseSavedAt: null } })).status, 422, 'missing file');
  kit.logo.id = image.asset.id;
  assert.equal((await call(env, '', { method: 'PUT', body: { content: kit, baseSavedAt: null } })).status, 200);
  const book = await call(env, '/book');
  assert.match(book.headers.get('Content-Disposition'), /attachment; filename="gemsforge-brand-book\.html"/);
  assert.match(await book.text(), /src="data:image\/png;base64,/);
  assert.equal((await call(env, '/book?view=1')).headers.get('Content-Disposition'), 'inline');
  const markdown = await call(env, '/brand.md');
  assert.equal(markdown.headers.get('Content-Disposition'), 'attachment; filename="BRAND.md"');
  assert.match(await markdown.text(), /- Primary logo: Logo/);
});

test('saves are versioned, a stale window gets 409, and restore brings back an earlier save', async () => {
  const env = { BUCKET: new Bucket() };
  const start = await (await call(env)).json();
  assert.equal(start.kit, null);
  assert.deepEqual(start.defaults, DEFAULT_BRAND_KIT);

  const first = clone(DEFAULT_BRAND_KIT);
  first.identity.tagline = 'Websites that work';
  const one = await (await call(env, '', { method: 'PUT', body: { content: first, baseSavedAt: null } })).json();
  const stale = await call(env, '', { method: 'PUT', body: { content: first, baseSavedAt: null } });
  assert.equal(stale.status, 409, 'a second window that loaded before the first save is refused');

  const second = clone(first);
  second.colors.push({ name: 'Gold', hex: '#f3ca70', role: 'Highlights' });
  const two = await (await call(env, '', { method: 'PUT', body: { content: second, baseSavedAt: one.saved.savedAt } })).json();
  assert.ok(two.saved.savedAt > one.saved.savedAt);

  const listed = await (await call(env)).json();
  assert.equal(listed.versions.length, 2);
  assert.ok(!('content' in listed.versions[0]), 'history lists versions without their content');
  const oldest = listed.versions.at(-1);
  const restored = await (await call(env, '/restore', { method: 'POST', body: { versionId: oldest.versionId, baseSavedAt: two.saved.savedAt } })).json();
  assert.equal(restored.saved.content.colors.length, DEFAULT_BRAND_KIT.colors.length);
  const after = await (await call(env)).json();
  assert.equal(after.versions[0].restoredFrom, oldest.versionId);
  assert.equal((await call(env, '/restore', { method: 'POST', body: { versionId: oldest.versionId, baseSavedAt: two.saved.savedAt } })).status, 409);
});

test('the worker routes the Brand kit API before static pages, and the editor keeps its panel layout', async () => {
  const [worker, editor, page] = await Promise.all([
    readFile(new URL('../build/sites-worker.ts', import.meta.url), 'utf8'),
    readFile(new URL('../components/brand-kit.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/admin/brand-kit/page.tsx', import.meta.url), 'utf8'),
  ]);
  assert.ok(worker.indexOf('BRAND_KIT_API') < worker.indexOf('isStudioPath(url.pathname)'));
  assert.match(editor, /<AppShellActions>\{actions\}<\/AppShellActions>/);
  assert.match(editor, /type="submit" form=\{FORM_ID\}/);
  assert.match(editor, /flushSync\(\(\) => setSection\(brandSectionOf\(error\.field\)\)\)/);
  assert.match(editor, /href=\{`\$\{BRAND_KIT_API\}\/book`\} download/);
  assert.match(editor, /href=\{`\$\{BRAND_KIT_API\}\/brand\.md`\} download/);
  assert.doesNotMatch(page, /Read-only/);
});

test('logo rules and voice read as a list with Edit, keep a description under the label, and open for editing on errors', async () => {
  const [kit, field] = await Promise.all([
    readFile(new URL('../components/brand-kit.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/brand-rules-field.tsx', import.meta.url), 'utf8'),
  ]);
  assert.match(kit, /rulesField\("logoRules", "Logo rules", "How the logo may be placed/);
  assert.match(kit, /rulesField\("voice", "Voice guidelines", "How GemsForge sounds/);
  assert.doesNotMatch(kit, /linesField/, 'no plain textarea lists remain');
  assert.match(field, /const open = editing \|\| invalid;/, 'errors keep the textarea open so the summary can focus it');
  assert.match(field, /className="home-hint brand-rules-description" id=\{descriptionId\}/);
  assert.match(field, />Edit<span className="visually-hidden">/);
});

test('brand colors and contact identities read as summaries with Edit, and errors keep them open', async () => {
  const [kit, hook] = await Promise.all([
    readFile(new URL('../components/brand-kit.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../hooks/use-section-edit.ts', import.meta.url), 'utf8'),
  ]);
  assert.match(hook, /open: editing \|\| invalid,/, 'a section with errors stays open so the summary can focus the field');
  assert.match(kit, /const colorsEdit = useSectionEdit\(errors\.some\(\(error\) => brandSectionOf\(error\.field\) === "palette"\)/);
  assert.match(kit, /const contactsEdit = useSectionEdit\(errors\.some\(\(error\) => brandSectionOf\(error\.field\) === "contacts"\)/);
  assert.match(kit, /\{editToggle\(colorsEdit, "brand colors"\)\}/);
  assert.match(kit, /\{editToggle\(contactsEdit, "contact identities"\)\}/);
  assert.match(kit, /<ul className="brand-color-view" aria-labelledby="brand-palette-heading">/);
  assert.match(kit, /<dl className="brand-contact-view" aria-labelledby="brand-contacts-heading">/);
  assert.match(kit, /Your palette, in the order it should appear\./);
  assert.match(kit, /Which address to send from for each kind of message\./);
});

test('the code font role is validated, defaulted for older kits, and printed in both downloads', async () => {
  const older = clone(DEFAULT_BRAND_KIT);
  delete older.type.code;
  const checked = validateBrandKit(older);
  assert.equal(checked.ok, true, 'a kit saved before the code role still validates');
  assert.equal(checked.content.type.code.family, 'Menlo');

  const bad = clone(DEFAULT_BRAND_KIT);
  bad.type.code = { family: 'Fira<Code>', fallback: 'monospace', file: null };
  const refused = validateBrandKit(bad);
  assert.equal(refused.ok, false);
  assert.ok(refused.errors.some((error) => error.field === 'type.code.family'));
  assert.equal(brandSectionOf('type.code.family'), 'type');

  const kit = clone(DEFAULT_BRAND_KIT);
  kit.type.code = { family: 'JetBrains Mono', fallback: 'Menlo, monospace', file: null };
  assert.match(renderBrandMarkdown(kit, null), /^- Code: JetBrains Mono \(fallback: Menlo, monospace\)$/m);
  const book = renderBrandBook(kit, new Map(), null);
  assert.match(book, /<p class="muted">Code<\/p>/);
  assert.match(book, /code\{font-family:"JetBrains Mono", Menlo, monospace;/);

  const editor = await readFile(new URL('../components/brand-kit.tsx', import.meta.url), 'utf8');
  assert.match(editor, /BRAND_FONT_ROLES\.map\(\(\{ role, label \}\) => <div key=\{role\}>\{fontField\(role, label\)\}<\/div>\)/);
  assert.match(editor, /code: loaded\.type\.code \?\? DEFAULT_CODE_FONT/, 'older kits show the default code font in the editor');
});

test('owner-added font types need a name and at least one platform, and print in both downloads', async () => {
  const older = clone(DEFAULT_BRAND_KIT);
  delete older.type.custom;
  assert.deepEqual(validateBrandKit(older).content.type.custom, [], 'kits saved before added font types have none');

  const kit = clone(DEFAULT_BRAND_KIT);
  kit.type.custom = [{ label: 'Display', family: 'Playfair Display', fallback: 'Georgia, serif', file: null, platforms: ['canva', 'not-a-platform', 'gmail'] }];
  const checked = validateBrandKit(kit);
  assert.equal(checked.ok, true);
  assert.deepEqual(checked.content.type.custom[0].platforms, ['gmail', 'canva'], 'unknown platform ids are dropped and the rest kept in platform order');
  assert.match(renderBrandMarkdown(checked.content, null), /^- Display \(Gmail, Canva\): Playfair Display \(fallback: Georgia, serif\)$/m);
  assert.match(renderBrandBook(checked.content, new Map(), null), /<p class="muted">Display · Gmail, Canva<\/p>/);

  const bad = clone(DEFAULT_BRAND_KIT);
  bad.type.custom = [
    { label: '', family: 'Inter', fallback: '', file: null, platforms: [] },
    { label: 'Headings', family: 'Inter', fallback: '', file: null, platforms: ['canva'] },
  ];
  const refused = validateBrandKit(bad);
  assert.equal(refused.ok, false);
  const fields = refused.errors.map((error) => error.field);
  assert.ok(fields.includes('type.custom.0.label'));
  assert.ok(fields.includes('type.custom.0.platforms'));
  assert.ok(fields.includes('type.custom.1.label'), 'an added type cannot reuse a fixed role name');
  assert.equal(brandSectionOf('type.custom.0.platforms'), 'type');

  const tooMany = clone(DEFAULT_BRAND_KIT);
  tooMany.type.custom = Array.from({ length: BRAND_LIMITS.customFonts + 1 }, (_, index) => ({ label: `Type ${index}`, family: 'Inter', fallback: '', file: null, platforms: ['canva'] }));
  assert.ok(validateBrandKit(tooMany).errors.some((error) => error.field === 'type.custom'));

  const editor = await readFile(new URL('../components/brand-kit.tsx', import.meta.url), 'utf8');
  assert.match(editor, />Add a font type<\/Button>/);
  assert.match(editor, /BRAND_FONT_PLATFORMS\.map\(\(platform\) =>/);
  assert.match(editor, /<FieldGroup legend="Used on"/);
});
