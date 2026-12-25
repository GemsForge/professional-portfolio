import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { createElement as h, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AppShell, AppShellActions, Breadcrumb } from '@gemsforge/ui';
import { PLANNED_CHIP_HTML, STUDIO_FRAME_CLASS, STUDIO_NAV_LABEL, STUDIO_SITE_LINKS, STUDIO_SKIP_LABEL, renderStudioFrame, studioCrumbs, studioNavGroups } from '../lib/studio-nav.ts';
import { PLANNED_STUDIO_TOOLS, STUDIO_TOOLS } from '../lib/studio-tools.ts';
import { studioIconSvg } from '../lib/studio-icons.ts';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

/** The React frame's props for `AppShell`, as components/studio-frame.tsx passes them (checked below). */
function reactFrame(activeId) {
  const icon = ({ icon, iconClass }) => h('span', { className: 'studio-icon-wrap', dangerouslySetInnerHTML: { __html: studioIconSvg(icon, iconClass) } });
  return renderToStaticMarkup(h(AppShell, {
    className: STUDIO_FRAME_CLASS, variant: 'sections', skipLabel: STUDIO_SKIP_LABEL, navLabel: STUDIO_NAV_LABEL,
    nav: studioNavGroups(activeId).map(({ label, items }) => ({ label, items: items.map((item) => ({ href: item.href, label: item.label, current: item.current, icon: icon(item) })) })),
    brand: h(Fragment, null,
      h('a', { className: 'studio-brand', href: '/admin' }, h('img', { src: '/assets/gemsforge-crest.webp', alt: '', width: 28, height: 28 }), h('span', null, 'GemsForge Studio')),
      h(Breadcrumb, { items: studioCrumbs(activeId) })),
    actions: h(Fragment, null,
      h('nav', { className: 'studio-site-links', 'aria-label': 'Portfolio navigation' }, h('ul', null, STUDIO_SITE_LINKS.map(([href, label]) => h('li', { key: href }, h('a', { href }, label))))),
      h('div', { className: 'studio-theme-slot', 'data-theme-toggle-slot': true })),
    children: h('h1', null, 'Page'),
  }));
}

/** Tags with sorted attributes, generated ids numbered in order, and the static page's own attributes removed. */
function normalize(html) {
  const ids = new Map();
  const id = (value) => { if (!ids.has(value)) ids.set(value, `id${ids.size}`); return ids.get(value); };
  return html.replace(/<(\w+)((?:\s+[\w-]+(?:="[^"]*")?)*)\s*\/?>/g, (_, tag, attrs) => {
    const list = [...attrs.matchAll(/([\w-]+)(?:="([^"]*)")?/g)]
      .filter(([, name]) => name !== 'data-workspace-step' && name !== 'data-theme-toggle-slot')
      .map(([, name, value = '']) => `${name.toLowerCase()}="${['id', 'aria-controls', 'aria-labelledby'].includes(name) && value !== 'main' ? id(value) : value}"`);
    return `<${tag} ${list.sort().join(' ')}>`;
  }).replace(/<\/(path|circle|rect|img|polyline|line)>/g, '');
}

test('the static frame matches what AppShell renders, so Manage Project Assets looks like every other page (#539)', () => {
  for (const activeId of ['home', 'project-assets', 'wiki-uploader', 'dashboard']) {
    const react = reactFrame(activeId);
    const upToMain = react.slice(react.indexOf('<a class="gf-skip"'), react.indexOf('<main'));
    assert.equal(normalize(renderStudioFrame(activeId)), normalize(upToMain), `${activeId}: update renderStudioFrame to match @gemsforge/ui`);
  }
});

test('the static page wraps the frame in the same root and main as AppShell (#539)', async () => {
  const manager = await read('lib/image-manager.html');
  const react = reactFrame('project-assets');
  const [, rootClass] = react.match(/<div class="([^"]+)" data-menu="closed">/);
  assert.ok(manager.includes(`<div class="${rootClass}" data-menu="closed">\n      <!--STUDIO_FRAME-->`), rootClass);
  assert.match(react, /<main class="gf-shell__main" id="main" tabindex="-1">/);
  assert.match(manager, /<main id="main" class="gf-shell__main ws-main" tabindex="-1">/);
  assert.match(manager, /<script src="\/assets\/studio-frame\.js" defer><\/script>/);
  const worker = await read('build/sites-worker.ts');
  assert.match(worker, /\$\{libraryCss\}\\n\$\{studioFrameCss\}/);
  for (const step of ['project-assets', 'wiki-uploader']) assert.ok(worker.includes(`renderStudioFrame("${step}")`), step);
});

test('every Studio page renders inside the library AppShell, fed from the tool registry (#539)', async () => {
  const [frame, workspace] = await Promise.all([read('components/studio-frame.tsx'), read('components/studio-workspace.tsx')]);
  assert.match(frame, /^"use client";/);
  assert.match(frame, /import \{ AppShell, Breadcrumb, type AppShellLinkProps \} from "@gemsforge\/ui";/);
  assert.match(frame, /nav=\{studioNavGroups\(activeId\)\.map/);
  assert.match(frame, /<Breadcrumb items=\{studioCrumbs\(activeId\)\} \/>/);
  assert.match(frame, /fullScreenToggle=\{dashboard\}\s+fullScreen=\{fullScreen\}\s+onFullScreenChange=\{setFullScreen\}/);
  assert.match(workspace, /<StudioFrame activeId=\{activeId\}>\{Children\.map\(children, \(child\) => <Suspense>\{child\}<\/Suspense>\)\}<\/StudioFrame>/);
  for (const source of [frame, workspace]) assert.doesNotMatch(source, /studio-topbar|className="studio-nav"|studio-crumbs/, 'no old frame markup');
});

test('the menu groups list every tool once and mark one current page (#539)', () => {
  const groups = studioNavGroups('brand-kit');
  assert.deepEqual(groups.map(({ label }) => label), ['Studio', 'Available tools', ...(PLANNED_STUDIO_TOOLS.length ? ['Planned'] : []), 'Portfolio site', 'Account']);
  const items = groups.flatMap((group) => group.items);
  assert.deepEqual(items.filter((item) => item.current).map((item) => item.label), ['Brand kit']);
  for (const tool of STUDIO_TOOLS) assert.equal(items.filter((item) => item.href === tool.href).length, 1, tool.label);
  assert.equal(items.filter((item) => item.planned).length, PLANNED_STUDIO_TOOLS.length);
  assert.match(PLANNED_CHIP_HTML, /studio-chip-planned">.*<\/svg>Planned<\/span>$/);
  assert.deepEqual(studioCrumbs('home'), [{ label: 'Studio home' }]);
  assert.deepEqual(studioCrumbs('settings'), [{ label: 'Home', href: '/admin' }, { label: 'Settings' }]);
});

test('page actions use AppShellActions, which renders nothing until the frame has mounted (#539)', async () => {
  assert.equal(renderToStaticMarkup(h(AppShellActions, null, 'Save')), '');
  for (const name of ['booking-editor', 'brand-kit', 'content-promotion', 'email-template-generator', 'homepage-editor', 'page-text-editor']) {
    const source = await read(`components/${name}.tsx`);
    assert.match(source, /<AppShellActions>\{actions\}<\/AppShellActions>/, name);
    assert.doesNotMatch(source, /createPortal/, name);
  }
});

test('the public Dev Wiki never downloads the component library; its owner view loads the actions on demand (#539)', async () => {
  for (const name of ['knowledge-directory', 'knowledge-reader']) {
    const source = await read(`components/${name}.tsx`);
    assert.match(source, /<StudioActions>\{actions\}<\/StudioActions>/, name);
    assert.doesNotMatch(source, /from "@gemsforge\/ui"/, name);
  }
  assert.match(await read('components/studio-actions.tsx'), /lazy\(\(\) => import\("@gemsforge\/ui"\)/);
});

test('the static drawer script opens, closes and returns focus like AppShell (#539)', async () => {
  const script = await read('public/assets/studio-frame.js');
  assert.match(script, /closeButton\.focus\(\)/);
  assert.match(script, /if \(returnFocus\) menu\.focus\(\)/);
  assert.match(script, /event\.key !== "Escape"/);
  assert.match(script, /"focusout"/);
  assert.match(script, /aria-expanded", "true"/);
});
