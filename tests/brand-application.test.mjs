import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_BRAND_KIT } from "../lib/brand-kit-content.ts";
import { SITE_CONFIG } from "../lib/site-config.mjs";
import { contrastRatio } from "../lib/site-theme.ts";
import { EMAIL_COLORS, DEFAULT_EMAIL_FIELDS, renderEmailHtml } from "../lib/email-templates.ts";
import { BRAND_APPLICATION_API, PUBLIC_BRAND_FONT, defaultBrandApplication, brandSurfaceProblem, validateBrandApplication, renderBrandApplicationCss } from "../lib/brand-application.ts";
import { brandApplicationRequest, publicBrandFontRequest, brandEmailPalette, brandApplicationCss } from "../lib/brand-application-server.ts";

const kit = structuredClone(DEFAULT_BRAND_KIT);
const settings = defaultBrandApplication();
settings.dark = { background: "Deep green-black", surface: "Forest green", text: "White", muted: "Off-white", accent: "White", focus: "White" };
const fontId = "00000000-0000-0000-0000-000000000001.woff2";
const origin = "https://portfolio.example";
function bucket() {
  const objects = new Map();
  const etag = value => createHash("sha256").update(value).digest("hex");
  return {
    objects,
    async get(key) {
      if (!objects.has(key)) return null;
      const value = objects.get(key);
      return { etag: etag(value), body: new Blob([value]).stream(), json: async () => JSON.parse(value) };
    },
    async put(key, value, options) {
      const old = objects.get(key);
      if (options?.onlyIf && (options.onlyIf.etagMatches ? options.onlyIf.etagMatches !== etag(old ?? "") : old !== undefined)) return null;
      objects.set(key, value); return { etag: etag(value) };
    },
  };
}
function request(path, method = "GET", body, owner = true, writeOrigin = origin, revision = "") {
  return new Request(origin + path, { method, headers: {
    ...(owner ? { "oai-authenticated-user-id": "synthetic-owner", "oai-authenticated-user-email": SITE_CONFIG.ownerEmails[0] } : {}),
    Origin: writeOrigin, "Content-Type": "application/json", "X-Brand-Revision": revision,
  }, ...(body ? { body: JSON.stringify(body) } : {}) });
}
async function setup() {
  const storage = bucket();
  await storage.put("brand-kit/kit.json", JSON.stringify({ content: kit, savedAt: "2026-12-01T00:00:00Z" }));
  return { BUCKET: storage };
}

test("all mapped text pairs pass AA in both modes and email", () => {
  for (const map of [settings.light, settings.dark]) {
    for (const fg of ["text", "muted", "accent", "focus"]) for (const bg of ["background", "surface"]) {
      const hex = (role) => kit.colors.find((c) => c.name === map[role]).hex;
      assert.ok(contrastRatio(hex(fg), hex(bg)) >= 4.5, fg + " on " + bg);
    }
  }
  for (const surface of ["studio", "siteColors", "email", "siteFonts"]) assert.equal(brandSurfaceProblem(surface, settings, kit), null);
  const hex = (role) => kit.colors.find((c) => c.name === settings.email[role]).hex;
  for (const [fg, bg] of [["text", "canvas"], ["accent", "canvas"], ["onDark", "header"], ["onDark", "accent"]]) {
    assert.ok(contrastRatio(hex(fg), hex(bg)) >= 4.5);
  }
});

test("missing, ambiguous, and low contrast mappings fall back as a whole", () => {
  const invalid = structuredClone(settings);
  invalid.enabled.studio = true;
  invalid.dark.text = invalid.dark.background;
  assert.match(validateBrandApplication(invalid, kit).error, /Dark text on background/);
  assert.equal(renderBrandApplicationCss(invalid, kit, true), "");
  invalid.dark.text = "removed";
  assert.match(brandSurfaceProblem("studio", invalid, kit), /missing/);
  assert.match(brandSurfaceProblem("studio", settings, { ...kit, colors: [...kit.colors, kit.colors[0]] }), /missing/);
  assert.equal(renderBrandApplicationCss(settings, null, false), "");
});

test("owner API protects reads and writes, validates and persists settings", async () => {
  const env = await setup();
  assert.equal((await brandApplicationRequest(request(BRAND_APPLICATION_API, "GET", null, false), env)).status, 401);
  assert.equal((await brandApplicationRequest(request(BRAND_APPLICATION_API, "PUT", settings, true, "https://other.example"), env)).status, 403);
  const next = structuredClone(settings);
  next.enabled = { studio: true, siteColors: true, siteFonts: true, email: true };
  assert.equal((await brandApplicationRequest(request(BRAND_APPLICATION_API, "PUT", next, true, origin, (await (await brandApplicationRequest(request(BRAND_APPLICATION_API), env)).json()).revision), env)).status, 200);
  const state = await (await brandApplicationRequest(request(BRAND_APPLICATION_API), env)).json();
  assert.deepEqual(state.settings.enabled, next.enabled);
  assert.ok(state.emailPalette);
  assert.match(await brandApplicationCss(env, true), /--bg:/);
  assert.match(await brandApplicationCss(env, false), /--heading-font:/);
  assert.doesNotMatch(await brandApplicationCss(env, false), /--heading:/, "--heading is a color in the shared tokens (#547)");
  const palette = await brandEmailPalette(env);
  assert.ok(renderEmailHtml(DEFAULT_EMAIL_FIELDS, palette).includes(palette.header));
  assert.equal(renderEmailHtml(DEFAULT_EMAIL_FIELDS), renderEmailHtml(DEFAULT_EMAIL_FIELDS, EMAIL_COLORS));
  await env.BUCKET.put("brand-kit/kit.json", JSON.stringify({ content: { ...kit, colors: kit.colors.filter((c) => c.name !== "White") }, savedAt: "2026-12-02T00:00:00Z" }));
  assert.equal(await brandEmailPalette(env), null);
  assert.equal(await brandApplicationCss(env, true), "");
});

test("public font route exposes only an applied kit font with nosniff", async () => {
  const env = await setup();
  const withFont = structuredClone(kit);
  withFont.type.headings.file = { id: fontId, name: "Synthetic font" };
  await env.BUCKET.put("brand-kit/kit.json", JSON.stringify({ content: withFont, savedAt: "2026-12-01T00:00:00Z" }));
  await env.BUCKET.put("brand-kit/assets/" + fontId, "synthetic");
  assert.equal((await publicBrandFontRequest(request(PUBLIC_BRAND_FONT + fontId, "GET", null, false), env)).status, 404);
  const next = structuredClone(settings);
  next.enabled.siteFonts = true;
  await brandApplicationRequest(request(BRAND_APPLICATION_API, "PUT", next, true, origin, (await (await brandApplicationRequest(request(BRAND_APPLICATION_API), env)).json()).revision), env);
  const response = await publicBrandFontRequest(request(PUBLIC_BRAND_FONT + fontId, "GET", null, false), env);
  assert.equal(response.headers.get("Content-Type"), "font/woff2");
  assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal((await publicBrandFontRequest(request(PUBLIC_BRAND_FONT + "../kit.json"), env)).status, 404);
});

test("storage errors use built-in fallbacks", async () => {
  const env = { BUCKET: { get: async () => { throw new Error("unavailable"); } } };
  assert.equal(await brandApplicationCss(env, false), "");
  const state = await (await brandApplicationRequest(request(BRAND_APPLICATION_API), env)).json();
  assert.equal(state.unavailable, true);
  assert.equal(await brandEmailPalette(env), null);
});

test("stale brand settings cannot overwrite a newer save", async () => {
  const env = await setup();
  const { revision } = await (await brandApplicationRequest(request(BRAND_APPLICATION_API), env)).json();
  const first = structuredClone(settings);
  first.enabled.siteFonts = true;
  assert.equal((await brandApplicationRequest(request(BRAND_APPLICATION_API, "PUT", first, true, origin, revision), env)).status, 200);
  assert.equal((await brandApplicationRequest(request(BRAND_APPLICATION_API, "PUT", settings, true, origin, revision), env)).status, 409);
  const latest = await (await brandApplicationRequest(request(BRAND_APPLICATION_API), env)).json();
  assert.equal(latest.settings.enabled.siteFonts, true);
  const saved = await (await brandApplicationRequest(request(BRAND_APPLICATION_API, "PUT", first, true, origin, latest.revision), env)).json();
  assert.equal(saved.revision, latest.revision);
});

test("public brand colors outrank saved visitor theme selectors in both modes", () => {
  const next = structuredClone(settings);
  next.enabled.siteColors = true;
  const css = renderBrandApplicationCss(next, kit, false);
  assert.match(css, /html:root\[data-visitor-theme\]:root\{/);
  assert.match(css, /html:root\[data-visitor-theme\]:root\[data-theme="dark"\]/);
  assert.match(css, /html:root\[data-visitor-theme\]:root:not\(\[data-theme="light"\]\)/);
});
