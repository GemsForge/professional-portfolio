/**
 * Short links (#610): `/go/<name>` answers with a small page that carries its
 * own link-preview tags and opens the destination.
 *
 * - **Why a page, not a redirect:** Messages and other preview tools follow
 *   server redirects, so they would show the destination's card. They read this
 *   page's tags and do not run its script (Apple TN3156).
 * - **Why storage, not code:** this repository is public, so destinations live in
 *   each environment's private bucket as `short-links/<name>.json`. See docs/short-links.md.
 */

/** Public path prefix; `go` is a reserved segment, so a Studio-created page can never take it. */
export const SHORT_LINK_PATH = "/go/";
/** Neutral GemsForge picture used when a link names none (1200×630). */
export const DEFAULT_LINK_IMAGE = "/assets/social/link-card.jpg";
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const IMAGE = /^\/assets\/social\/[a-z0-9-]+\.(?:jpg|png)$/;

/** One saved link. `image` is a 1200×630 file under `/assets/social/`. */
export interface ShortLink { url: string; title: string; description: string; image: string; imageAlt: string }

const escapeHtml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Returns a usable link, or null when the record has no title or no `https` destination. */
export function readShortLink(value: unknown): ShortLink | null {
  const record = (value ?? {}) as Record<string, unknown>;
  const text = (key: string) => (typeof record[key] === "string" ? (record[key] as string).trim() : "");
  const title = text("title");
  if (!title || !URL.canParse(text("url"))) return null;
  const url = new URL(text("url"));
  if (url.protocol !== "https:" || url.username || url.password) return null;
  return { url: url.href, title, description: text("description"), image: IMAGE.test(text("image")) ? text("image") : DEFAULT_LINK_IMAGE, imageAlt: text("imageAlt") || "GemsForge" };
}

const STYLE = `:root{color-scheme:light dark}*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:light-dark(#f4f4f2,#121915);color:light-dark(#1f2a22,#eef2ee);font:17px/1.6 "Avenir Next",Avenir,"Segoe UI",sans-serif;text-align:center}main{max-width:34rem}img{display:block;margin:0 auto 20px}h1{font:700 clamp(26px,6vw,36px)/1.15 Georgia,serif;margin:0 0 12px;text-wrap:balance}p{margin:0 0 24px}a{display:inline-block;background:#365e3c;color:#fff;font-weight:600;text-decoration:none;border-radius:8px;padding:12px 22px}a:focus-visible{outline:3px solid light-dark(#1f2a22,#f0c46a);outline-offset:3px}`;

/** The page shell shared by a link, an unknown name and an outage. */
function page(head: string, title: string, text: string, href: string, label: string, status: number, method: string): Response {
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><link rel="icon" type="image/png" sizes="32x32" href="/assets/gemsforge-favicon-32.png"><link rel="apple-touch-icon" sizes="180x180" href="/assets/gemsforge-apple-touch-icon-180.png">${head}<style>${STYLE}</style></head><body><main><img src="/assets/gemsforge-logo.png" alt="" width="72" height="72"><h1>${escapeHtml(title)}</h1>${text ? `<p>${escapeHtml(text)}</p>` : ""}<a href="${escapeHtml(href)}">${label}</a></main></body></html>`;
  return new Response(method === "HEAD" ? null : html, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", ...(status === 503 ? { "Retry-After": "120" } : {}) },
  });
}

/** Answers `/go/<name>`: the link's page, 404 for an unknown name, or 503 when storage is unavailable. */
export async function shortLinkRequest(request: Request, env: { BUCKET?: Pick<R2Bucket, "get"> }): Promise<Response> {
  const { method } = request;
  if (method !== "GET" && method !== "HEAD") return new Response("Method not allowed.", { status: 405, headers: { Allow: "GET, HEAD" } });
  const url = new URL(request.url);
  const name = url.pathname.slice(SHORT_LINK_PATH.length).replace(/\/$/, "");
  let link: ShortLink | null = null;
  try {
    if (!env.BUCKET) throw new Error("No storage");
    const object = NAME.test(name) && name.length <= 60 ? await env.BUCKET.get(`short-links/${name}.json`) : null;
    link = object ? readShortLink(await object.json()) : null;
  } catch {
    return page("", "This link isn't available right now", "Please try again in a few minutes.", "/", "Go to GemsForge", 503, method);
  }
  if (!link) return page("", "This link doesn't work", "Check the address, or ask the person who sent it to you.", "/", "Go to GemsForge", 404, method);
  const image = new URL(link.image, url).href;
  const tag = (kind: "property" | "name", key: string, value: string) => (value ? `<meta ${kind}="${key}" content="${escapeHtml(value)}">` : "");
  const head = [
    tag("name", "description", link.description),
    tag("property", "og:type", "website"), tag("property", "og:site_name", "GemsForge"),
    tag("property", "og:title", link.title), tag("property", "og:description", link.description),
    tag("property", "og:url", url.origin + SHORT_LINK_PATH + name),
    tag("property", "og:image", image), tag("property", "og:image:width", "1200"), tag("property", "og:image:height", "630"), tag("property", "og:image:alt", link.imageAlt),
    tag("name", "twitter:card", "summary_large_image"), tag("name", "twitter:title", link.title), tag("name", "twitter:description", link.description), tag("name", "twitter:image", image),
    // "<" is escaped so a saved address can't close the script tag.
    `<script>location.replace(${JSON.stringify(link.url).replace(/</g, "\\u003c")})</script>`,
  ].join("");
  return page(head, link.title, link.description, link.url, "Open it", 200, method);
}
