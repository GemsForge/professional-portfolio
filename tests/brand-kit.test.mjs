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

test('the brand kit is an available, owner-gated, read-only studio tool', async () => {
  const tool = STUDIO_TOOLS.find((item) => item.id === 'brand-kit');
  assert.equal(tool.status, 'available');
  assert.equal(tool.href, '/admin/brand-kit');
  const [page, component] = await Promise.all([
    readFile(new URL('../app/admin/brand-kit/page.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/brand-kit.tsx', import.meta.url), 'utf8'),
  ]);
  assert.match(page, /robots: \{ index: false, follow: false \}/);
  assert.match(page, /<StudioShell activeId="brand-kit">/);
  assert.doesNotMatch(component, /<form\b|fetch\(|method=|dangerouslySetInnerHTML/, 'no editing or API calls');
  // Every preview color pair in the stylesheet must be an approved pair.
  const css = await readFile(new URL('../app/admin/studio.css', import.meta.url), 'utf8');
  for (const [, rule] of css.matchAll(/\.bp-[\w-]+\{([^}]*)\}/g)) {
    const color = rule.match(/(?:^|;)color:(#[0-9a-f]{6})/)?.[1];
    const background = rule.match(/background:(#[0-9a-f]{6})/)?.[1];
    if (color && background) assert.ok(BRAND_TEXT_PAIRS.some((pair) => pair.text === color && pair.background === background), `${color} on ${background}`);
  }
});
