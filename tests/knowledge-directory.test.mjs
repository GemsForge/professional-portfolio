import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { ownerPageGate } from '../lib/media-server.ts';
import { isStudioPath, resolveStudioRoute } from '../lib/studio-routes.ts';
import { knowledgeRequest, publicKnowledgeRequest } from '../lib/knowledge-server.ts';
// Owner requests use the active site's first owner, so they pass for any site (#165).
import { SITE_CONFIG } from '../lib/site-config.mjs';
import { siteSource } from "./site-page-source.mjs";

class Bucket {
  data = new Map();
  textReads = 0;
  async put(key, value) {
    const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value;
    this.data.set(key, bytes);
  }
  async get(key) {
    const bytes = this.data.get(key);
    return bytes ? { body: bytes, text: async () => { this.textReads += 1; return new TextDecoder().decode(bytes); }, json: async () => JSON.parse(new TextDecoder().decode(bytes)) } : null;
  }
  async head(key) {
    const bytes = this.data.get(key);
    return bytes ? { size: bytes.length } : null;
  }
  async list({ prefix }) {
    return { objects: [...this.data.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key })), truncated: false };
  }
  async delete(key) {
    for (const entry of Array.isArray(key) ? key : [key]) this.data.delete(entry);
  }
}

const site = 'https://www.gemsforge.com';
const ownerHeaders = {
  'oai-authenticated-user-id': 'owner-site-id',
  'oai-authenticated-user-email': SITE_CONFIG.ownerEmails[0],
  Origin: site,
};

function request(path, method = 'GET', body, headers = ownerHeaders) {
  return new Request(`${site}${path}`, {
    method,
    headers,
    ...(body ? { body } : {}),
  });
}

function pdfUpload(title = 'Reference guide') {
  const form = new FormData();
  form.set('title', title);
  form.set('folder', 'handbooks/backend');
  form.set('file', new File(['%PDF-1.7 sample'], 'guide.pdf', { type: 'application/pdf' }));
  return form;
}

test('anonymous and non-owner requests cannot inspect directory metadata or direct files', async () => {
  const env = { BUCKET: new Bucket() };
  const anonymous = await knowledgeRequest(request('/api/knowledge', 'GET', undefined, {}), env);
  assert.equal(anonymous.status, 401);
  assert.equal(anonymous.headers.get('cache-control'), 'private, no-store');
  assert.equal(anonymous.headers.get('x-robots-tag'), 'noindex, nofollow');

  const otherUser = {
    'oai-authenticated-user-id': 'another-user',
    'oai-authenticated-user-email': 'other@example.com',
  };
  assert.equal((await knowledgeRequest(request('/api/knowledge', 'GET', undefined, otherUser), env)).status, 403);
  assert.equal((await knowledgeRequest(request('/api/knowledge/00000000-0000-4000-8000-000000000000', 'GET', undefined, {}), env)).status, 401);
});

test('owner can upload, list, and download a private reference', async () => {
  const env = { BUCKET: new Bucket() };
  const created = await knowledgeRequest(request('/api/knowledge', 'POST', pdfUpload()), env);
  assert.equal(created.status, 201);
  const { resource } = await created.json();
  assert.equal(resource.title, 'Reference guide');
  assert.equal(resource.folder, 'handbooks/backend');
  assert.equal(resource.filename, 'guide.pdf');
  assert.equal(resource.contentType, 'application/pdf');
  assert.equal('ownerId' in resource, false);

  const listing = await knowledgeRequest(request('/api/knowledge'), env);
  assert.equal(listing.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual((await listing.json()).resources.map(({ title }) => title), ['Reference guide']);

  const download = await knowledgeRequest(request(`/api/knowledge/${resource.id}`), env);
  assert.equal(download.status, 200);
  assert.equal(download.headers.get('content-type'), 'application/pdf');
  assert.match(download.headers.get('content-disposition'), /attachment; filename="guide.pdf"/);
  assert.equal(download.headers.get('cache-control'), 'private, no-store');
  assert.equal(await download.text(), '%PDF-1.7 sample');

  const deleted = await knowledgeRequest(request(`/api/knowledge/${resource.id}`, 'DELETE'), env);
  assert.equal(deleted.status, 200);
  assert.deepEqual([...env.BUCKET.data.keys()], []);
  assert.equal((await knowledgeRequest(request(`/api/knowledge/${resource.id}`), env)).status, 404);
});

test('owner can download a TAR backup containing original documents and metadata', async () => {
  const env = { BUCKET: new Bucket() };
  const created = await knowledgeRequest(request('/api/knowledge', 'POST', pdfUpload('Backup guide')), env);
  const { resource } = await created.json();

  const anonymous = await knowledgeRequest(request('/api/knowledge/export', 'GET', undefined, {}), env);
  assert.equal(anonymous.status, 401);
  const otherUser = { 'oai-authenticated-user-id': 'another-user', 'oai-authenticated-user-email': 'other@example.com' };
  assert.equal((await knowledgeRequest(request('/api/knowledge/export', 'GET', undefined, otherUser), env)).status, 403);

  const backup = await knowledgeRequest(request('/api/knowledge/export'), env);
  assert.equal(backup.status, 200);
  assert.equal(backup.headers.get('content-type'), 'application/x-tar');
  assert.match(backup.headers.get('content-disposition'), /developer-wiki-backup-\d{4}-\d{2}-\d{2}\.tar/);
  assert.equal(backup.headers.get('cache-control'), 'private, no-store');

  const archive = new Uint8Array(await backup.arrayBuffer());
  const decoder = new TextDecoder();
  assert.equal(decoder.decode(archive.slice(257, 262)), 'ustar');
  const manifestSize = Number.parseInt(decoder.decode(archive.slice(124, 135)).replace(/\0.*$/, ''), 8);
  const manifestStart = 512;
  const manifest = JSON.parse(decoder.decode(archive.slice(manifestStart, manifestStart + manifestSize)));
  assert.equal(manifest.files[0].id, resource.id);
  assert.equal(manifest.files[0].filename, 'guide.pdf');
  assert.equal(manifest.files[0].archivePath, `documents/handbooks/backend/${resource.id}/guide.pdf`);

  const documentHeader = Math.ceil((manifestStart + manifestSize) / 512) * 512;
  const documentName = decoder.decode(archive.slice(documentHeader, documentHeader + 100)).replace(/\0.*$/, '');
  const documentPrefix = decoder.decode(archive.slice(documentHeader + 345, documentHeader + 500)).replace(/\0.*$/, '');
  const documentSize = Number.parseInt(decoder.decode(archive.slice(documentHeader + 124, documentHeader + 135)).replace(/\0.*$/, ''), 8);
  assert.equal([documentPrefix, documentName].filter(Boolean).join('/'), manifest.files[0].archivePath);
  assert.equal(decoder.decode(archive.slice(documentHeader + 512, documentHeader + 512 + documentSize)), '%PDF-1.7 sample');
});

test('backup paths stay unique when separate uploads share a filename', async () => {
  const env = { BUCKET: new Bucket() };
  await knowledgeRequest(request('/api/knowledge', 'POST', pdfUpload('First guide')), env);
  await knowledgeRequest(request('/api/knowledge', 'POST', pdfUpload('Second guide')), env);
  const backup = await knowledgeRequest(request('/api/knowledge/export'), env);
  const archive = new Uint8Array(await backup.arrayBuffer());
  const manifestSize = Number.parseInt(new TextDecoder().decode(archive.slice(124, 135)).replace(/\0.*$/, ''), 8);
  const manifest = JSON.parse(new TextDecoder().decode(archive.slice(512, 512 + manifestSize)));
  assert.equal(manifest.files.length, 2);
  assert.deepEqual(manifest.files.map((file) => file.filename), ['guide.pdf', 'guide.pdf']);
  assert.equal(new Set(manifest.files.map((file) => file.archivePath)).size, 2);
});

test('public Wiki exposes document bodies through read-only routes, not its index metadata', async () => {
  const env = { BUCKET: new Bucket() };
  const form = new FormData();
  form.set('title', 'Personal query notes');
  form.set('folder', 'handbooks/backend');
  form.set('file', new File(['# Private heading\n\nprivate-body-sentinel'], 'notes.md', { type: 'text/markdown' }));
  const created = await knowledgeRequest(request('/api/knowledge', 'POST', form), env);
  const { resource } = await created.json();

  // New uploads are drafts: hidden from the public index and reader until the owner publishes them.
  assert.equal(resource.published, false);
  assert.equal((await (await publicKnowledgeRequest(request('/api/public/knowledge', 'GET', undefined, {}), env)).json()).resources.length, 0);
  assert.equal((await publicKnowledgeRequest(request(`/api/public/knowledge/${resource.id}`, 'GET', undefined, {}), env)).status, 404);
  const publish = new FormData();
  publish.set('published', 'true');
  const published = await (await knowledgeRequest(request(`/api/knowledge/${resource.id}`, 'PATCH', publish), env)).json();
  assert.equal(published.resource.published, true);
  assert.match(published.resource.publishedAt, /^\d{4}-\d{2}-\d{2}T/);

  const response = await publicKnowledgeRequest(request('/api/public/knowledge', 'GET', undefined, {}), env);
  const data = await response.json();
  const serialized = JSON.stringify(data);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(data.resources[0].id, resource.id);
  assert.equal(data.resources[0].title, 'Personal query notes');
  assert.equal('searchText' in data.resources[0], false);
  assert.equal('description' in data.resources[0], false);
  assert.deepEqual(data.resources[0].tags, []);
  assert.doesNotMatch(serialized, /private-body-sentinel|Private heading/);
  assert.equal((await knowledgeRequest(request(`/api/knowledge/${resource.id}`, 'GET', undefined, {}), env)).status, 401);
  const publicDocument = await publicKnowledgeRequest(request(`/api/public/knowledge/${resource.id}`, 'GET', undefined, {}), env);
  assert.equal(publicDocument.status, 200);
  assert.equal(publicDocument.headers.get('cache-control'), 'public, max-age=60');
  assert.match(await publicDocument.text(), /private-body-sentinel/);
  const publicBooklet = await publicKnowledgeRequest(request(`/api/public/knowledge/${resource.id}?format=html`, 'GET', undefined, {}), env);
  assert.equal(publicBooklet.status, 200);
  assert.match(await publicBooklet.text(), /private-body-sentinel/);
  assert.equal((await publicKnowledgeRequest(request('/api/public/knowledge', 'POST', undefined, {}), env)).status, 405);
  assert.equal((await publicKnowledgeRequest(request(`/api/public/knowledge/${resource.id}`, 'DELETE', undefined, {}), env)).status, 405);
});

test('public directory derives tags for older Markdown records without exposing their bodies', async () => {
  const bucket = new Bucket();
  const id = '1a8ef5e2-03b7-4e5c-9f82-888e55dc6c80';
  bucket.data.set(`owner-knowledge/files/${id}`, new TextEncoder().encode('# React reference\n\nUseful TypeScript patterns. private-body-sentinel'));
  bucket.data.set(`owner-knowledge/records/${id}.json`, new TextEncoder().encode(JSON.stringify({
    id,
    title: 'React notes',
    folder: 'handbooks/architecture',
    filename: 'react-notes.md',
    contentType: 'text/markdown',
    size: 73,
    createdAt: '2026-11-07T12:00:00.000Z',
  })));

  const response = await publicKnowledgeRequest(request('/api/public/knowledge', 'GET', undefined, {}), { BUCKET: bucket });
  const data = await response.json();
  assert.deepEqual(data.resources[0].tags, ['React', 'TypeScript']);
  assert.doesNotMatch(JSON.stringify(data), /private-body-sentinel|Useful TypeScript patterns/);
  assert.equal(bucket.textReads, 1);

  await publicKnowledgeRequest(request('/api/public/knowledge', 'GET', undefined, {}), { BUCKET: bucket });
  assert.equal(bucket.textReads, 1, 'the migrated tags prevent subsequent Markdown body reads');
});

test('uploads reject cross-origin and unsupported or invalid files', async () => {
  const bucket = new Bucket();
  const env = { BUCKET: bucket };
  const otherOrigin = { ...ownerHeaders, Origin: 'https://elsewhere.example' };
  assert.equal((await knowledgeRequest(request('/api/knowledge', 'POST', pdfUpload(), otherOrigin), env)).status, 403);

  const invalid = new FormData();
  invalid.set('title', 'Not a PDF');
  invalid.set('folder', 'governance');
  invalid.set('file', new File(['not a PDF'], 'fake.pdf', { type: 'application/pdf' }));
  assert.equal((await knowledgeRequest(request('/api/knowledge', 'POST', invalid), env)).status, 415);
  assert.equal(bucket.data.size, 0);
});

test('HTML reference files are stored for download rather than rendered inline', async () => {
  const env = { BUCKET: new Bucket() };
  const form = new FormData();
  form.set('title', 'Library entry page');
  form.set('folder', 'governance');
  form.set('file', new File(['<h1>Private library</h1>'], 'index.html', { type: 'text/html' }));
  const created = await knowledgeRequest(request('/api/knowledge', 'POST', form), env);
  assert.equal(created.status, 201);
  const { resource } = await created.json();
  const download = await knowledgeRequest(request(`/api/knowledge/${resource.id}`), env);
  assert.equal(download.headers.get('content-type'), 'text/html');
  assert.match(download.headers.get('content-disposition'), /attachment/);
  assert.equal(await download.text(), '<h1>Private library</h1>');
});

test('Markdown HTML downloads use the warm booklet generator contract', async () => {
  const env = { BUCKET: new Bucket() };
  const form = new FormData();
  form.set('title', 'Generated handbook');
  form.set('folder', 'handbooks/backend');
  form.set('file', new File(['# Purpose\n\nA practical guide with [reference links](https://example.com/docs).\n\n## Contracts\n\n| Rule | Example |\n| --- | --- |\n| Auth | Session |\n\n```mermaid\nflowchart TD\n  A[Request] --> B[Response]\n```'], 'guide.md', { type: 'text/markdown' }));
  const created = await knowledgeRequest(request('/api/knowledge', 'POST', form), env);
  const { resource } = await created.json();
  const generated = await knowledgeRequest(request(`/api/knowledge/${resource.id}?format=html`), env);
  const html = await generated.text();
  assert.equal(generated.status, 200);
  assert.match(html, /class="book"/);
  assert.match(html, /id="navigator"/);
  assert.match(html, /href="#section-1"/);
  assert.match(html, /mermaid\.initialize/);
  assert.match(html, /flowchart TD/);
  assert.match(html, /class="table-scroll"/);
  assert.match(html, /<th scope="col">Rule<\/th>/);
  assert.match(html, /<td>Session<\/td>/);
  assert.match(html, /<a href="https:\/\/example.com\/docs" target="_blank" rel="noreferrer">reference links<\/a>/);
  assert.match(html, /Avenir Next/);
});

test('knowledge page gate redirects anonymous users and denies non-owners', async () => {
  const anonymous = ownerPageGate(request('/admin/knowledge', 'GET', undefined, {}), '/admin/knowledge');
  assert.equal(anonymous.status, 302);
  assert.equal(new URL(anonymous.headers.get('location')).searchParams.get('return_to'), '/admin/knowledge');

  const otherUser = {
    'oai-authenticated-user-id': 'another-user',
    'oai-authenticated-user-email': 'other@example.com',
  };
  assert.equal(ownerPageGate(request('/admin/knowledge', 'GET', undefined, otherUser), '/admin/knowledge').status, 403);
  assert.equal(ownerPageGate(request('/admin/knowledge'), '/admin/knowledge'), null);
  const uploaderGate = ownerPageGate(request('/admin/knowledge/uploader', 'GET', undefined, {}), '/admin/knowledge/uploader');
  assert.equal(uploaderGate.status, 302);
  assert.equal(new URL(uploaderGate.headers.get('location')).searchParams.get('return_to'), '/admin/knowledge/uploader');
  assert.equal(ownerPageGate(request('/admin/knowledge/uploader', 'GET', undefined, otherUser), '/admin/knowledge/uploader').status, 403);
  assert.equal(ownerPageGate(request('/admin/knowledge/uploader'), '/admin/knowledge/uploader'), null);
  const [pages, home, worker, route, component, reader] = await Promise.all([
    readFile(new URL('../lib/static-pages.json', import.meta.url), 'utf8'),
    siteSource('/'),
    readFile(new URL('../build/sites-worker.ts', import.meta.url), 'utf8'),
    readFile(new URL('../app/admin/knowledge/page.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/knowledge-directory.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/knowledge-reader.tsx', import.meta.url), 'utf8'),
  ]);
  assert.doesNotMatch(pages, /Knowledge directory|owner-knowledge/);
  assert.doesNotMatch(home, /href="\/admin\/knowledge\/?"/);
  // Owner knowledge routes go through the shared studio gate (lib/studio-routes.ts, #157).
  assert.match(worker, /if\(isStudioPath\(url\.pathname\)\)/);
  assert.deepEqual(resolveStudioRoute(new URL('https://www.gemsforge.com/admin/knowledge')), { kind: 'app', returnTo: '/admin/knowledge' });
  assert.match(worker, /url\.pathname\.startsWith\('\/knowledge\/'\)/);
  const publicReaderRoute = worker.split('// Wiki documents are public')[1]?.split('const route')[0] ?? '';
  assert.doesNotMatch(publicReaderRoute, /ownerPageGate|privateOwnerPage/);
  assert.match(worker, /publicKnowledgeRequest\(request,env\)/);
  assert.match(route, /robots: \{ index: false, follow: false \}/);
  assert.match(component, /export function KnowledgeDirectory/);
  assert.match(component, /publicMode \? "\/api\/public\/knowledge" : "\/api\/knowledge"/);
  assert.match(component, /File name/);
  assert.match(component, /Download/);
  assert.match(reader, /Render Markdown/);
  assert.match(reader, /Markdown source/);
  assert.match(reader, /Download Markdown/);
  assert.match(reader, /publicMode \? "\/api\/public\/knowledge" : "\/api\/knowledge"/);
  assert.match(worker, /knowledgeRequest\(request,env\)/);
});

test('public and owner directories share the existing reader while keeping owner tools gated', async () => {
  const [worker, publicPage, publicReader, ownerHandbooks, directory, reader, footer, generator, adminPage, uploaderPage] = await Promise.all([
    readFile(new URL('../build/sites-worker.ts', import.meta.url), 'utf8'),
    readFile(new URL('../app/knowledge/page.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/knowledge/[id]/page.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/admin/handbooks/page.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/knowledge-directory.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/knowledge-reader.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/site-footer.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../scripts/prepare-pages.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../lib/image-manager.html', import.meta.url), 'utf8'),
    readFile(new URL('../app/admin/knowledge/uploader/page.tsx', import.meta.url), 'utf8'),
  ]);
  assert.match(publicPage, /<KnowledgeDirectory publicMode \/>/);
  assert.match(publicReader, /<KnowledgeReader id=\{id\} publicMode \/>/);
  assert.match(ownerHandbooks, /initialModule="handbooks"/);
  assert.deepEqual(resolveStudioRoute(new URL('https://www.gemsforge.com/admin/handbooks')), { kind: 'app', returnTo: '/admin/handbooks' });
  assert.match(directory, /publicMode \? "\/api\/public\/knowledge" : "\/api\/knowledge"/);
  assert.match(directory, /if \(uploaderOnly\)/);
  assert.doesNotMatch(directory, /initialModule && !publicMode/);
  assert.match(directory, /href="\/admin\/assets\/\?step=wiki-uploader"/);
  // #285: the old standalone uploader URL now opens the shelled Wiki uploader step instead.
  assert.match(uploaderPage, /redirect\(location\.pathname \+ location\.search\)/);
  assert.doesNotMatch(uploaderPage, /<KnowledgeDirectory/);
  assert.equal(isStudioPath('/admin/knowledge/handbooks'), true);
  assert.match(worker, /if\(isStudioPath\(url\.pathname\)\)/);
  assert.match(directory, /aria-label="Saved reference documents table"/);
  assert.match(directory, /onClick=\{\(\) => void deleteReference\(resource\)\}/);
  assert.match(directory, /href=\{readerHref\(resource\.id, true\)\}[\s\S]*?target="_top"[\s\S]*?View/);
  assert.match(directory, /target\.location\.assign\(readerHref\(data\.resource\.id, true\)\)/);
  assert.doesNotMatch(directory, /id="saved-references"/);
  assert.match(reader, /MY DEVELOPER NOTES/);
  assert.match(directory, /Developer Wiki/);
  assert.match(directory, /<time dateTime=\{resource\.createdAt\}>/);
  assert.match(directory, /href="\/api\/knowledge\/export">Download backup/);
  assert.match(directory, /<th scope="col">Date created<\/th>/);
  assert.match(reader, /const PUBLIC_LIBRARY_HREF = "\/knowledge\/";/);
  assert.match(reader, /<a href=\{PUBLIC_LIBRARY_HREF\}>Developer Wiki<\/a>/);
  assert.match(reader, /className="reader-heading is-collapsed"/);
  assert.doesNotMatch(reader, /setReaderHeadingCollapsed/);
  assert.match(footer, /wikiMode \? "Portfolio" : "Dev Wiki"/);
  assert.match(generator, /href="\/knowledge\/">Dev Wiki/);
  assert.match(adminPage, /Manage Project Assets/);
  assert.match(adminPage, /Project Assets Manager/);
  assert.match(adminPage, /Wiki Page Uploader/);
});
