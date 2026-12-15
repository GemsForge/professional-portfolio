/** R2 storage and public font delivery for owner-selected Brand kit uses (#243). */
import { isOwner } from "./media-server.ts";
import { validateBrandKit, brandAssetType, type BrandKitSaved } from "./brand-kit-content.ts";
import { BRAND_APPLICATION_API, PUBLIC_BRAND_FONT, SURFACES, activeBrandSurface, brandSurfaceProblem, defaultBrandApplication, renderBrandApplicationCss, validateBrandApplication, type BrandApplication } from "./brand-application.ts";

const SETTINGS_KEY = "studio/brand-application.json";
const KIT_KEY = "brand-kit/kit.json";
const PRIVATE = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: PRIVATE });

/** Reads only a saved, valid kit. Storage failures leave all surfaces on their defaults. */
export async function readBrandApplication(env: Cloudflare.Env) {
  try {
    if (!env.BUCKET) throw new Error("Storage unavailable");
    const [settingsObject, kitObject] = await Promise.all([env.BUCKET.get(SETTINGS_KEY), env.BUCKET.get(KIT_KEY)]);
    const saved = kitObject ? await kitObject.json<BrandKitSaved>() : null;
    const checked = saved ? validateBrandKit(saved.content) : null;
    const kit = checked?.ok ? checked.content : null;
    const raw = settingsObject ? await settingsObject.json<BrandApplication>() : null;
    // Retain switches when the kit changes so each affected surface can explain its fallback.
    const shape = raw ? validateBrandApplication({ ...raw, enabled: defaultBrandApplication().enabled }, null) : null;
    const settings = shape?.value && raw && SURFACES.every((key) => typeof raw.enabled?.[key] === "boolean")
      ? { ...shape.value, enabled: Object.fromEntries(SURFACES.map((key) => [key, raw.enabled[key]])) as BrandApplication["enabled"] }
      : defaultBrandApplication();
    return { settings, kit, savedAt: checked?.ok ? saved!.savedAt : null, settingsEtag: settingsObject?.etag ?? null, revision: (settingsObject?.etag ?? "") + ":" + (kitObject?.etag ?? ""), unavailable: false };
  } catch {
    return { settings: defaultBrandApplication(), kit: null, savedAt: null, settingsEtag: null, revision: "", unavailable: true };
  }
}

/** Reports effective surface state without exposing contacts or other kit content. */
function status(state: Awaited<ReturnType<typeof readBrandApplication>>) {
  return { settings: state.settings, revision: state.revision, savedAt: state.savedAt, colors: state.kit?.colors ?? [],
    unavailable: state.unavailable, problems: Object.fromEntries(SURFACES.map((surface) => [surface,
      state.unavailable ? "Brand kit storage is unavailable." : brandSurfaceProblem(surface, state.settings, state.kit)])) };
}

/** Owner-only settings API. Writes require the page's own origin and a valid complete mapping. */
export async function brandApplicationRequest(request: Request, env: Cloudflare.Env): Promise<Response> {
  if (!isOwner(request)) return json({ error: "Only the portfolio owner can change Brand kit settings." }, request.headers.get("oai-authenticated-user-id") ? 403 : 401);
  const url = new URL(request.url);
  if (url.pathname !== BRAND_APPLICATION_API) return json({ error: "Not found." }, 404);
  if (!env.BUCKET) return json({ error: "Brand kit storage is unavailable." }, 503);
  if (request.method === "GET") {
    const state = await readBrandApplication(env);
    return json({ ...status(state), emailPalette: resolveEmailPalette(state) });
  }
  if (request.method !== "PUT") return json({ error: "Method not allowed." }, 405);
  if (request.headers.get("Origin") !== url.origin) return json({ error: "Please submit from this website." }, 403);
  const body = await request.json().catch(() => null);
  const state = await readBrandApplication(env);
  if (state.unavailable) return json({ error: "Brand kit storage is unavailable." }, 503);
  // Compare the revision the editor loaded before attempting the conditional write.
  if (request.headers.get("X-Brand-Revision") !== state.revision) return json({ error: "Settings changed in another window. Reload and try again." }, 409);
  const result = validateBrandApplication(body, state.kit);
  if (!result.value) return json({ error: result.error }, 422);
  const modeChanged = JSON.stringify([result.value.light, result.value.dark]) !== JSON.stringify([state.settings.light, state.settings.dark]);
  const emailChanged = JSON.stringify(result.value.email) !== JSON.stringify(state.settings.email);
  for (const surface of ["studio", "siteColors", "email"] as const) {
    if ((surface === "email" ? emailChanged : modeChanged)) {
      const problem = brandSurfaceProblem(surface, result.value, state.kit);
      if (problem) return json({ error: surface + ": " + problem }, 422);
    }
  }
  const written = await env.BUCKET.put(SETTINGS_KEY, JSON.stringify(result.value), {
    onlyIf: state.settingsEtag ? { etagMatches: state.settingsEtag } : { etagDoesNotMatch: "*" },
  });
  if (!written) return json({ error: "Settings changed in another window. Reload and try again." }, 409);
  // Return the new revision so the next save from this editor remains valid.
  return json(status({ ...state, settings: result.value, settingsEtag: written.etag,
    revision: written.etag + ":" + state.revision.split(":")[1] }));
}

/** Serves only the currently applied heading or body font, with its verified type. */
export async function publicBrandFontRequest(request: Request, env: Cloudflare.Env): Promise<Response> {
  const missing = () => new Response("Not found.", { status: 404, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
  if (request.method !== "GET" && request.method !== "HEAD") return missing();
  const id = new URL(request.url).pathname.slice(PUBLIC_BRAND_FONT.length);
  const type = brandAssetType(id);
  if (!type?.startsWith("font/") || !env.BUCKET) return missing();
  const state = await readBrandApplication(env);
  if (!activeBrandSurface("siteFonts", state.settings, state.kit) ||
      ![state.kit.type.headings.file?.id, state.kit.type.body.file?.id].includes(id)) return missing();
  const object = await env.BUCKET.get("brand-kit/assets/" + id);
  if (!object) return missing();
  return new Response(request.method === "HEAD" ? null : object.body, { headers: {
    "Content-Type": type, "X-Content-Type-Options": "nosniff", "Cache-Control": "public, max-age=60",
    "Content-Security-Policy": "default-src 'none'; sandbox",
  } });
}

// A single cached block per bucket and surface. R2 etags invalidate it after either save.
const blocks = new WeakMap<R2Bucket, Map<boolean, { revision: string; css: string }>>();
/** Returns a complete validated CSS block or an empty string on any storage failure. */
export async function brandApplicationCss(env: Cloudflare.Env, studio: boolean): Promise<string> {
  const state = await readBrandApplication(env);
  if (!env.BUCKET || state.unavailable) return "";
  let cache = blocks.get(env.BUCKET);
  if (!cache) { cache = new Map(); blocks.set(env.BUCKET, cache); }
  const hit = cache.get(studio);
  if (hit && hit.revision === state.revision) return hit.css;
  const css = renderBrandApplicationCss(state.settings, state.kit, studio);
  cache.set(studio, { revision: state.revision, css });
  return css;
}

/** Supplies only a validated email palette to the owner Templates tool. */
export async function brandEmailPalette(env: Cloudflare.Env) {
  return resolveEmailPalette(await readBrandApplication(env));
}

/** Maps the checked email roles to the renderer's colors. */
function resolveEmailPalette(state: Awaited<ReturnType<typeof readBrandApplication>>) {
  if (!activeBrandSurface("email", state.settings, state.kit)) return null;
  const color = (role: keyof BrandApplication["email"]) => state.kit!.colors.find((c) => c.name === state.settings.email[role])!.hex;
  return { header: color("header"), canvas: color("canvas"), surface: color("canvas"), text: color("text"),
    accent: color("accent"), onDark: color("onDark"), eyebrow: color("onDark"), divider: color("accent") };
}
