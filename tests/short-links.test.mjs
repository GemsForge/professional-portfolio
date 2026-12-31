import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { DEFAULT_LINK_IMAGE, readShortLink, shortLinkRequest } from "../lib/short-links-server.ts";

/** Short links with their own preview card (#610). Every record here is synthetic. */
const site = "https://www.gemsforge.com";
const sample = { url: "https://example.com/sample-guide", title: "Your sample guide", description: "Pictures and short steps." };
const env = (records) => ({ BUCKET: { get: async (key) => (key in records ? { json: async () => records[key] } : null) } });
const open = (path, records = { "short-links/sample-guide.json": sample }, init) => shortLinkRequest(new Request(site + path, init), env(records));

test("a saved link carries its own preview tags and opens the destination", async () => {
  for (const path of ["/go/sample-guide", "/go/sample-guide/"]) {
    const response = await open(path);
    const html = await response.text();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Location"), null, "a server redirect would show the destination's card");
    assert.ok(html.includes('<meta property="og:title" content="Your sample guide">'));
    assert.ok(html.includes('<meta property="og:description" content="Pictures and short steps.">'));
    assert.ok(html.includes(`<meta property="og:image" content="${site}${DEFAULT_LINK_IMAGE}">`));
    assert.ok(html.includes(`<meta property="og:url" content="${site}/go/sample-guide">`));
    assert.ok(html.includes('location.replace("https://example.com/sample-guide")'));
    assert.ok(html.includes('<a href="https://example.com/sample-guide">'), "works without scripts");
    assert.doesNotMatch(html, /http-equiv="refresh"/);
    assert.match(response.headers.get("X-Robots-Tag"), /noindex/);
  }
});

test("unknown names and unusable records answer 404, storage trouble 503", async () => {
  for (const path of ["/go/", "/go/missing", "/go/../sample", "/go/Sample-Guide", "/go/a/b"]) assert.equal((await open(path)).status, 404, path);
  for (const url of ["http://example.com/", "javascript:alert(1)", "https://user:pass@example.com/", "nope", undefined]) assert.equal(readShortLink({ ...sample, url }), null, String(url));
  assert.equal(readShortLink({ ...sample, title: " " }), null);
  assert.equal(readShortLink(null), null);
  const request = () => new Request(site + "/go/sample-guide");
  assert.equal((await shortLinkRequest(request(), {})).status, 503);
  assert.equal((await shortLinkRequest(request(), { BUCKET: { get: async () => { throw new Error("down"); } } })).status, 503);
});

test("saved text can't break out of the page, and images stay on this site", async () => {
  const html = await (await open("/go/x", { "short-links/x.json": { url: "https://example.com/?q=</script><b>", title: '"><script>alert(1)</script>', image: "https://elsewhere.example/x.png" } })).text();
  assert.equal(html.match(/<script>/g).length, 1);
  assert.equal(html.match(/<\/script>/g).length, 1);
  assert.ok(html.includes(`content="${site}${DEFAULT_LINK_IMAGE}"`));
});

test("a link uses the neutral picture unless it names its own", () => {
  assert.equal(readShortLink(sample).image, "/assets/social/link-card.jpg");
  assert.equal(readShortLink({ ...sample, image: "/assets/social/guide-card.jpg" }).image, "/assets/social/guide-card.jpg");
});

test("only reads are allowed, and HEAD has no body", async () => {
  assert.equal((await open("/go/sample-guide", undefined, { method: "POST" })).status, 405);
  const head = await open("/go/sample-guide", undefined, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
});

test("the Worker serves /go/, Studio pages can't take it, and both pictures are 1200×630", async () => {
  assert.match(await readFile("build/sites-worker.ts", "utf8"), /startsWith\(SHORT_LINK_PATH\)\) return shortLinkRequest/);
  assert.ok(JSON.parse(await readFile("lib/page-templates.json", "utf8")).reservedSegments.includes("go"));
  for (const path of [DEFAULT_LINK_IMAGE, "/assets/social/guide-card.jpg"]) {
    const image = await readFile("public" + path);
    const frame = image.indexOf(Buffer.from([0xff, 0xc0]));
    assert.deepEqual([image.readUInt16BE(frame + 7), image.readUInt16BE(frame + 5)], [1200, 630], path);
  }
});
