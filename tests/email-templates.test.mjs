import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { BRAND_PALETTE, BRAND_TEXT_PAIRS } from '../lib/brand-guide.ts';
import {
  DEFAULT_EMAIL_FIELDS,
  EMAIL_COLORS,
  EMAIL_LIST_CHAR_LIMIT,
  EMAIL_LIST_LINE_LIMIT,
  exportFileName,
  renderEmailHtml,
  renderEmailText,
  safeHttpsUrl,
  validateEmailFields,
} from '../lib/email-templates.ts';
import { STUDIO_TOOLS } from '../lib/studio-tools.ts';

/**
 * Templates (#160): the "What I need from you" email validates, escapes,
 * keeps HTML and plain text in step, has one headline and no signature, and
 * the page stays owner-gated, read-only, and storage-free.
 */
const filled = (patch = {}) => ({
  ...DEFAULT_EMAIL_FIELDS,
  firstName: 'Jordan',
  project: 'the booking site',
  milestone: 'the design review',
  needed: 'Signed agreement | Sign the attached agreement and reply with the PDF\nBrand colors | Confirm the two greens you want on the homepage',
  review: 'Homepage draft | Check the wording and reply with changes',
  folderUrl: 'https://drive.google.com/drive/folders/abc123',
  files: 'the proposal',
  uploadFolder: '03 Source assets',
  nextTasks: 'Draft the homepage\nSet up hosting',
  dueDate: 'Friday, December 11',
  requiredItem: 'the signed agreement',
  ...patch,
});

test('a blank form blocks export and names every required field', () => {
  const fields = validateEmailFields(DEFAULT_EMAIL_FIELDS).map((error) => error.field);
  for (const field of ['firstName', 'project', 'milestone', 'dueDate', 'requiredItem', 'files', 'uploadFolder', 'folderUrl']) assert.ok(fields.includes(field), field);
  assert.ok(!fields.includes('subject'), 'the saved subject is prefilled');
  assert.deepEqual(validateEmailFields(filled()), []);
});

test('the folder link must be plain https, and turning the folder off drops its requirements', () => {
  for (const url of ['http://example.com', 'javascript:alert(1)', 'https://example.com/"onmouseover="x', 'https://user:pass@example.com', 'https:\\\\example.com', 'example.com']) {
    assert.equal(safeHttpsUrl(url), null, url);
    assert.ok(validateEmailFields(filled({ folderUrl: url })).some((error) => error.field === 'folderUrl'), url);
  }
  assert.deepEqual(validateEmailFields(filled({ includeFolder: false, folderUrl: '', files: '', uploadFolder: '' })), []);
  assert.doesNotMatch(renderEmailHtml(filled({ includeFolder: false })), /Review your project folder|The folder includes/);
});

test('checklists need at least one row, and every row needs a label', () => {
  assert.ok(validateEmailFields(filled({ needed: '', review: '  \n ' })).some((error) => error.field === 'needed'));
  assert.ok(validateEmailFields(filled({ review: '| no label' })).some((error) => error.field === 'review'));
});

test('the example checklist rows must be replaced or deleted before export', () => {
  assert.deepEqual(validateEmailFields(filled()), [], 'a completed email has no errors');
  const preset = validateEmailFields(filled({ needed: DEFAULT_EMAIL_FIELDS.needed, review: DEFAULT_EMAIL_FIELDS.review }));
  assert.ok(preset.some((error) => error.field === 'needed' && /replace or delete the 4 example rows/.test(error.message)));
  assert.ok(preset.some((error) => error.field === 'review' && /replace or delete the 2 example rows/.test(error.message)));
  const one = `Real item | Something specific\n  agreement OR approval|What to review or sign, and how to return it  `;
  assert.ok(validateEmailFields(filled({ needed: one })).some((error) => error.field === 'needed' && /the example row before sending/.test(error.message)), 'case and spacing edits alone still count as the example');
  assert.deepEqual(validateEmailFields(filled({ needed: 'Agreement or approval | Sign the attached agreement by Friday' })), [], 'an edited example is accepted');
});

test('multi-line fields have character and line limits with clear messages', () => {
  for (const field of ['needed', 'review', 'nextTasks']) {
    const long = `Label | ${'x'.repeat(EMAIL_LIST_CHAR_LIMIT)}`;
    assert.ok(validateEmailFields(filled({ [field]: long })).some((error) => error.field === field && /characters or fewer\.$/.test(error.message)), `${field} characters`);
    const many = Array.from({ length: EMAIL_LIST_LINE_LIMIT + 1 }, (_, index) => `Item ${index + 1} | detail`).join('\n');
    assert.ok(validateEmailFields(filled({ [field]: many })).some((error) => error.field === field && error.message.endsWith(`at most ${EMAIL_LIST_LINE_LIMIT} lines.`)), `${field} lines`);
    const atLimit = Array.from({ length: EMAIL_LIST_LINE_LIMIT }, (_, index) => `Item ${index + 1} | detail`).join('\n');
    assert.deepEqual(validateEmailFields(filled({ [field]: atLimit })), [], `${field} at the limit is fine`);
  }
});

test('every color in the email comes from the brand palette, in approved text pairs', () => {
  const palette = BRAND_PALETTE.map((color) => color.hex);
  for (const fields of [filled(), filled({ includeFolder: false, includeSecurity: false }), DEFAULT_EMAIL_FIELDS]) {
    const html = renderEmailHtml(fields).toLowerCase();
    const hexes = html.match(/#[0-9a-f]{3,8}\b/g) ?? [];
    assert.ok(hexes.length > 0);
    for (const hex of hexes) assert.ok(palette.includes(hex), `${hex} is not a BRAND_PALETTE color`);
  }
  assert.ok(Object.values(EMAIL_COLORS).every((hex) => palette.includes(hex)));
  const approved = (text, background) => BRAND_TEXT_PAIRS.some((pair) => pair.text === text && pair.background === background);
  for (const [text, background] of [
    [EMAIL_COLORS.text, EMAIL_COLORS.surface],
    [EMAIL_COLORS.accent, EMAIL_COLORS.surface],
    [EMAIL_COLORS.onDark, EMAIL_COLORS.header],
    [EMAIL_COLORS.eyebrow, EMAIL_COLORS.header],
    [EMAIL_COLORS.onDark, EMAIL_COLORS.accent],
  ]) assert.ok(approved(text, background), `${text} on ${background}`);
});

test('the client component gets only the sender and revision, never the brand guide contacts or source', async () => {
  const [page, component] = await Promise.all([
    readFile(new URL('../app/admin/templates/page.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/email-template-generator.tsx', import.meta.url), 'utf8'),
  ]);
  assert.match(component, /^"use client";/);
  assert.doesNotMatch(component, /from "@\/lib\/brand-guide"|BRAND_CONTACTS|BRAND_SOURCE/, 'no brand-guide import in the client bundle');
  assert.doesNotMatch(page, /"use client"/, 'the page stays a server component');
  assert.match(page, /import \{ BRAND_CONTACTS, BRAND_SOURCE \} from "@\/lib\/brand-guide";/);
  assert.match(page, /<EmailTemplateGenerator senderAddress=\{senderAddress\} brandRevision=\{brandRevision\} \/>/);
});

test('editing any field clears a stale status message', async () => {
  const component = await readFile(new URL('../components/email-template-generator.tsx', import.meta.url), 'utf8');
  const setter = component.match(/const set = [\s\S]*?\n  \};/)?.[0] ?? '';
  assert.match(setter, /setFields\(/);
  assert.match(setter, /setStatus\(\{ message: "", error: false \}\)/, 'a field change resets the status line');
  assert.doesNotMatch(component, /onChange=\{\(event\) => setFields\(/, 'every input goes through set()');
});

test('user values are escaped and cannot add markup, links, or attributes', () => {
  const html = renderEmailHtml(filled({ firstName: '<img src=x onerror=alert(1)>', needed: 'Sign <b>this</b> | "quoted" & more', project: "O'Neil & Co" }));
  assert.doesNotMatch(html, /<img|<b>|<[^>]*onerror/, "no live tag or handler");
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /<strong>Sign &lt;b&gt;this&lt;\/b&gt;<\/strong> — &quot;quoted&quot; &amp; more/);
  assert.match(html, /O&#39;Neil &amp; Co/);
  const links = [...html.matchAll(/<a href="([^"]*)"/g)].map((match) => match[1]);
  assert.deepEqual(links, ['https://drive.google.com/drive/folders/abc123'], 'only the validated folder link');
  assert.doesNotMatch(html, /<script|\son\w+="/i, "no scripts or event-handler attributes");
});

test('exported output has one headline matching the subject, no placeholders, and no signature', () => {
  const fields = filled({ subject: 'Next steps for your site' });
  const html = renderEmailHtml(fields);
  const text = renderEmailText(fields);
  assert.equal((html.match(/<h1\b/g) || []).length, 1);
  assert.match(html, /<title>Next steps for your site<\/title>/);
  assert.match(html, /<h1 [^>]*>Next steps for your site<\/h1>/);
  assert.equal(text.split('\n')[0], 'Next steps for your site');
  for (const output of [html, text]) {
    assert.doesNotMatch(output, /\[[A-Z ]+\]/, 'no bracketed placeholders');
    assert.doesNotMatch(output, /diamond@|forgekeeper@|Book a call|--\s*$/m, 'no signature');
    assert.match(output, /Thanks,(<\/p>|$)/);
  }
  assert.ok(html.trimEnd().endsWith('</html>'));
  assert.ok(text.endsWith('Thanks,'));
});

test('HTML and plain text carry the same content', () => {
  const fields = filled();
  const html = renderEmailHtml(fields);
  const text = renderEmailText(fields);
  for (const piece of ['Hi Jordan,', 'Needed before I can continue', 'Please review', 'What I’m handling next', 'Friday, December 11', 'the signed agreement', 'Draft the homepage', 'For your security']) {
    assert.ok(html.includes(piece), `html: ${piece}`);
    assert.ok(text.includes(piece), `text: ${piece}`);
  }
  assert.match(text, /☐ Signed agreement — Sign the attached agreement and reply with the PDF/);
  assert.match(text, /Review your project folder: https:\/\/drive\.google\.com\/drive\/folders\/abc123/);
  assert.doesNotMatch(renderEmailText(filled({ includeSecurity: false })), /For your security/);
  assert.doesNotMatch(renderEmailHtml(filled({ includeSecurity: false })), /For your security/);
});

test('the download name comes from the project', () => {
  assert.equal(exportFileName(filled({ project: 'The Booking Site!' })), 'GemsForge_What_I_Need_From_You_the-booking-site.html');
  assert.equal(exportFileName(filled({ project: '' })), 'GemsForge_What_I_Need_From_You.html');
});

test('the Templates tool is available, owner-gated, and never sends or stores anything', async () => {
  const tool = STUDIO_TOOLS.find((item) => item.id === 'templates');
  assert.equal(tool.status, 'available');
  assert.equal(tool.href, '/admin/templates');
  const [page, component] = await Promise.all([
    readFile(new URL('../app/admin/templates/page.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/email-template-generator.tsx', import.meta.url), 'utf8'),
  ]);
  assert.match(page, /robots: \{ index: false, follow: false \}/);
  assert.match(page, /<StudioShell activeId="templates">/);
  assert.doesNotMatch(component, /fetch\(|localStorage|sessionStorage|indexedDB|document\.cookie|mailto:|dangerouslySetInnerHTML/);
  assert.match(component, /<iframe [^>]*sandbox=""/, 'the preview runs no scripts');
  assert.match(component, /<time dateTime=\{brandRevision\.dateTime\}>\{brandRevision\.label\}<\/time>/, 'brand-guide version is shown');
  assert.match(page, /BRAND_SOURCE\.modifiedTime/, 'the page supplies the brand-guide version');
  assert.match(component, /WHAT_I_NEED_SOURCE\.capture/, 'template source is shown');
});

test('the templates editor uses the panel layout and routes errors to their section (#235)', async () => {
  const component = await readFile(new URL('../components/email-template-generator.tsx', import.meta.url), 'utf8');
  assert.match(component, /actionsSlot \? createPortal\(actions, actionsSlot\) : actions/);
  assert.match(component, /type="submit" form=\{FORM_ID\}/);
  assert.match(component, /<WorkspaceOutline label="Email sections"/);
  // A blocked export opens the first problem's section; summary links open their field's section before focusing it.
  assert.match(component, /setSection\(sectionOf\(errors\[0\]\.field\)\)/);
  assert.match(component, /flushSync\(\(\) => setSection\(sectionOf\(error\.field\)\)\);\s*document\.getElementById\(fieldId\(error\.field\)\)\?\.focus\(\);/);
});
