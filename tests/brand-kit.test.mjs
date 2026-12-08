import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  BRAND_AUDIENCE_RULES,
  BRAND_CONTACTS,
  BRAND_PALETTE,
  BRAND_SOURCE,
  BRAND_TEXT_PAIRS,
  contrastRatio,
} from '../lib/brand-guide.ts';
import { STUDIO_TOOLS } from '../lib/studio-tools.ts';

/**
 * Brand kit (#159): the mirror of the Drive BRAND.md keeps its source
 * version, accessible color pairs, audience rules, and contact roles, and the
 * page stays read-only behind the /admin owner gate.
 */

test('the mirror records which Drive BRAND.md revision it reflects', () => {
  assert.equal(BRAND_SOURCE.title, 'BRAND.md');
  assert.match(BRAND_SOURCE.driveFileId, /^[\w-]{20,}$/);
  assert.ok(!Number.isNaN(Date.parse(BRAND_SOURCE.modifiedTime)));
  assert.match(BRAND_SOURCE.reconciledOn, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(BRAND_SOURCE.url.startsWith(`https://drive.google.com/file/d/${BRAND_SOURCE.driveFileId}/`));
});

test('every approved text pair uses palette colors, passes AA, and matches the ratio BRAND.md states', () => {
  const hexes = BRAND_PALETTE.map((color) => color.hex);
  assert.deepEqual(hexes, ['#1f2a22', '#365e3c', '#5f6b66', '#f4f4f2', '#ffffff']);
  for (const pair of BRAND_TEXT_PAIRS) {
    assert.ok(hexes.includes(pair.text) && hexes.includes(pair.background), `${pair.text} on ${pair.background}`);
    const actual = contrastRatio(pair.text, pair.background);
    assert.ok(actual >= 4.5, `${pair.text} on ${pair.background} is ${actual}`);
    assert.ok(Math.abs(actual - pair.ratio) < 0.02, `${pair.text} on ${pair.background}: stated ${pair.ratio}, computed ${actual.toFixed(2)}`);
  }
});

test('the three audience rules and four contact roles match BRAND.md', () => {
  assert.deepEqual(BRAND_AUDIENCE_RULES.map((rule) => [rule.id, rule.rule]), [
    ['correspondence', 'GemsForge branding only.'],
    ['review', "GemsForge header, notes, and footer around the client's work. Preserve the client work exactly as it will ship."],
    ['final', 'Client branding only; remove all GemsForge marks.'],
  ]);
  assert.deepEqual(BRAND_CONTACTS.map((contact) => contact.address), [
    'diamond@gemsforge.com', 'hello@gemsforge.com', 'forgekeeper@gemsforge.com', 'diamondbrown.tech@gmail.com',
  ]);
});

test('the brand kit is an available, owner-gated studio tool that saves through its owner API (#240)', async () => {
  const tool = STUDIO_TOOLS.find((item) => item.id === 'brand-kit');
  assert.equal(tool.status, 'available');
  assert.equal(tool.href, '/admin/brand-kit');
  const [page, component] = await Promise.all([
    readFile(new URL('../app/admin/brand-kit/page.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/brand-kit.tsx', import.meta.url), 'utf8'),
  ]);
  assert.match(page, /robots: \{ index: false, follow: false \}/);
  assert.match(page, /<StudioShell activeId="brand-kit">/);
  assert.match(component, /<form id=\{FORM_ID\}/);
  assert.match(component, /BRAND_KIT_API/);
  assert.doesNotMatch(component, /dangerouslySetInnerHTML/);
  // Audience rules, previews and platform treatments stay read-only (#240 non-goal).
  for (const id of ['brand-audience-heading', 'brand-previews-heading', 'brand-platforms-heading']) {
    const start = component.indexOf(`id="${id}"`);
    const section = component.slice(start, component.indexOf('</section>', start));
    assert.ok(start > 0, id);
    assert.doesNotMatch(section, /<input|<textarea|onChange/, `${id} has no fields`);
  }
});

/**
 * Collects the text color and background each `.bp-*` class sets, applying
 * the stylesheet's rules in source order so later rules override earlier
 * ones. Only plain class selectors are considered; descendant selectors such
 * as `.bp-email-body p` set spacing only and carry no colors.
 */
function previewClassColors(css) {
  const colors = new Map();
  for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const color = body.match(/(?:^|;)color:(#[0-9a-f]{6})/)?.[1];
    const background = body.match(/background:(#[0-9a-f]{6})/)?.[1];
    if (!color && !background) continue;
    for (const selector of selectors.split(',').map((item) => item.trim())) {
      if (!/^\.bp-[\w-]+$/.test(selector)) continue;
      const entry = colors.get(selector.slice(1)) ?? {};
      colors.set(selector.slice(1), { ...entry, ...(color && { color }), ...(background && { background }) });
    }
  }
  return colors;
}

test('every preview element renders an approved pair, including color-only rules on an inherited background', async () => {
  const [css, component] = await Promise.all([
    readFile(new URL('../app/admin/studio.css', import.meta.url), 'utf8'),
    readFile(new URL('../components/brand-kit.tsx', import.meta.url), 'utf8'),
  ]);
  const colors = previewClassColors(css);
  assert.ok(colors.get('bp-doc-h')?.color && !colors.get('bp-doc-h').background, 'fixture: a color-only rule exists');
  // Walk the preview JSX as a tag tree so each element inherits the nearest
  // ancestor's text color and background, as the browser cascade would.
  const previews = component.slice(component.indexOf('className="brand-previews"'), component.indexOf('id="brand-platforms-heading"'));
  const stack = [];
  let checked = 0;
  for (const [, closing, attributes, selfClosing] of previews.matchAll(/<(\/?)[a-z]+\b([^>]*?)(\/?)>/g)) {
    if (closing) { stack.pop(); continue; }
    const parent = stack.at(-1) ?? {};
    const own = (attributes.match(/className="([^"]*)"/)?.[1] ?? '').split(/\s+/)
      .reduce((style, name) => ({ ...style, ...colors.get(name) }), {});
    const element = { color: own.color ?? parent.color, background: own.background ?? parent.background };
    if (own.color || own.background) {
      assert.ok(element.color && element.background, `${attributes.trim()} needs a resolved color and background`);
      assert.ok(BRAND_TEXT_PAIRS.some((pair) => pair.text === element.color && pair.background === element.background), `${attributes.trim()}: ${element.color} on ${element.background}`);
      checked += 1;
    }
    if (!selfClosing) stack.push(element);
  }
  assert.ok(checked >= 10, `checked ${checked} preview elements`);
});

test('brand tables keep their headers and table semantics on narrow screens', async () => {
  const [css, component] = await Promise.all([
    readFile(new URL('../app/admin/studio.css', import.meta.url), 'utf8'),
    readFile(new URL('../components/brand-kit.tsx', import.meta.url), 'utf8'),
  ]);
  assert.doesNotMatch(css, /\.brand-table (?:thead|tr|th|td)[^{]*\{[^}]*display:(?:none|grid|block|flex)/, 'no table part is hidden or re-displayed');
  assert.match(css, /\.brand-table-scroll\{[^}]*overflow-x:auto/);
  assert.match(component, /className="brand-table-scroll" role="region" aria-label=\{label\} tabIndex=\{0\}/);
  const tables = component.match(/<table className="brand-table">/g) ?? [];
  const regions = component.match(/<TableRegion label="[^"]+">\s*<table className="brand-table">/g) ?? [];
  assert.equal(tables.length, 2, 'computed text pairs and platform treatments');
  assert.equal(regions.length, tables.length, 'every brand table sits in a labelled scroll region');
});

test('the brand kit shows one section at a time beside its source details (#235)', async () => {
  const kit = await readFile(new URL('../components/brand-kit.tsx', import.meta.url), 'utf8');
  const outline = await readFile(new URL('../components/workspace-outline.tsx', import.meta.url), 'utf8');
  const css = await readFile(new URL('../app/admin/studio.css', import.meta.url), 'utf8');
  assert.match(kit, /<WorkspaceOutline\b/);
  assert.match(kit, /className="ws-grid ws-pane-grid brand-grid"/);
  assert.match(kit, /<aside className="ws-aside brand-source"/);
  assert.match(outline, /aria-current=\{item\.id === current \? "true" : undefined\}/);
  assert.match(outline, /aria-controls=\{controls\}/);
  // Wide tables scroll inside their wrapper instead of stretching the pane past the screen.
  assert.match(css, /\.ws-pane\{[^}]*grid-template-columns:minmax\(0,1fr\)/);
});
