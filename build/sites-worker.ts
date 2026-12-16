import pages from "../lib/static-pages.json";
import { LEGACY_REDIRECTS, renderSitemap } from "../scripts/site-metadata.mjs";
import manager from "../lib/image-manager.html?raw";
import studioNavCss from "../components/studio-nav.css?raw";
import studioShellCss from "../components/studio-shell.css?raw";
import { renderStudioNav, renderStudioTopbar } from "../lib/studio-nav";
import {adminPageRequest,mediaRequest,ownerPageGate} from "../lib/media-server";
import {knowledgeRequest,publicKnowledgeRequest} from "../lib/knowledge-server";
import { SITE_CONTENT_API, publishedHomepage, siteContentRequest } from "../lib/site-content-server";
import { PAGE_CONTENT_API, isStoredPageRoute, pageContentRequest, publishedCreatedPages, publishedPageText, storedPageResponse, homepageWithCreatedProjects } from "../lib/page-content-server";
import { PROMOTION_API } from "../lib/content-package";
import { contentPromotionRequest } from "../lib/content-promotion-server";
import { BOOKING_API } from "../lib/booking-content";
import { bookingRequest, publishedContactPage } from "../lib/booking-server";
import { STUDIO_THEME_API, renderSiteThemeCss } from "../lib/site-theme";
import { PUBLIC_SITE_THEME_API, publicSiteThemeRequest, savedStudioTheme, studioThemeRequest } from "../lib/studio-theme-server";
import { OWNER_PROFILE_API } from "../lib/owner-profile";
import { ownerProfileRequest } from "../lib/owner-profile-server";
import { BRAND_KIT_API } from "../lib/brand-kit-content";
import { BRAND_APPLICATION_API, PUBLIC_BRAND_FONT } from "../lib/brand-application";
import { brandApplicationRequest, publicBrandFontRequest, readBrandApplication, brandApplicationCss } from "../lib/brand-application-server";
import { brandKitRequest } from "../lib/brand-kit-server";
import { isStudioPath, resolveStudioRoute } from "../lib/studio-routes";
import { OWNER_DASHBOARD_API } from "../lib/owner-dashboard";
import { ownerDashboardRequest } from "../lib/owner-dashboard-server";
import { REFRESH_CRON, groupForTime, refreshGroup, workerRefreshOn } from "../lib/owner-dashboard-refresh";
import { googleConfigured } from "../lib/owner-dashboard-google";
import { INQUIRY_API, OWNER_INQUIRY_API, contactPageWithInquiryForm, inquiryOwnerRequest, inquiryPublicRequest, purgeExpiredInquiries, retentionTickDue } from "../lib/inquiry-server";
import { OWNER_MESSENGER_API, messengerOwnerRequest } from "../lib/messenger-server";
import { confirmContactForm, syncMessengerGmail } from "../lib/messenger-gmail";
import { MESSENGER_CRON } from "../lib/messenger-content";
import {PROJECT_OPTIONS_HTML} from "../lib/project-registry.ts";
import walkthroughSteps from "../lib/walkthrough-steps.json";
import handler from "vinext/server/fetch-handler";
import { runWithConnectorBinding } from "../lib/connector-context";
import type { ConnectorBinding } from "../lib/connector-contract.mjs";
import { accessAuthRedirect, withAccessIdentity } from "../lib/cloudflare-access";

// Step titles come from the build; "<" is escaped so the JSON cannot close its script tag.
const WALKTHROUGH_STEPS_JSON = JSON.stringify(walkthroughSteps).replace(/</g, "\\u003c");
const managerPage = manager
  .replace("<!--PROJECT_OPTIONS-->", PROJECT_OPTIONS_HTML)
  .replace("<!--WALKTHROUGH_STEPS-->", `<script id="walkthrough-steps" type="application/json">${WALKTHROUGH_STEPS_JSON}</script>`)
  .replace("<!--STUDIO_NAV_STYLES-->", () => `<style>${studioNavCss}\n${studioShellCss}</style>`);

/**
 * Manage Project Assets in the studio app shell: the shared top bar and
 * navigation (lib/studio-nav.ts), marking the requested step as the current
 * page. Both variants are built once.
 */
const managerPages = {
  "project-assets": managerPage
    .replace("<!--STUDIO_TOPBAR-->", () => renderStudioTopbar("project-assets"))
    .replace("<!--STUDIO_NAV-->", () => renderStudioNav("project-assets")),
  "wiki-uploader": managerPage
    .replace("<!--STUDIO_TOPBAR-->", () => renderStudioTopbar("wiki-uploader"))
    .replace("<!--STUDIO_NAV-->", () => renderStudioNav("wiki-uploader")),
};

/** Prevents owner-only HTML from being cached or indexed after the identity gate. */
function privateOwnerPage(response: Response) {
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', 'private, no-store');
  headers.set('X-Robots-Tag', 'noindex, nofollow');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

/**
 * Adds the owner's Studio theme (#238) to a Studio HTML page: the theme's
 * `<style id="site-theme">` goes at the end of `<head>`, so it is in place
 * before first paint. Non-HTML responses (such as the sign-in redirect) and
 * the default theme pass through unchanged. Public pages never call this.
 */
async function studioThemedPage(response: Response, env: Cloudflare.Env): Promise<Response> {
  if (!(response.headers.get('Content-Type') ?? '').includes('text/html')) return response;
  const state = await readBrandApplication(env);
  const theme = state.unavailable || state.settings.enabled.studio ? "forest" : await savedStudioTheme(env);
  const css = state.settings.enabled.studio ? await brandApplicationCss(env, true) : renderSiteThemeCss(theme);
  if (!css && !state.settings.enabled.studio) return response;
  return new HTMLRewriter()
    .on('html', { element(element) {
      element.setAttribute('data-site-theme', theme);
      if (state.settings.enabled.studio) element.setAttribute('data-brand-studio', 'true');
    } })
    .on('head', { element(element) {
      if (css) element.append(`<style id="${state.settings.enabled.studio ? "brand-studio-theme" : "site-theme"}">${css}</style>`, { html: true });
    } })
    .transform(response);
}

/**
 * Serves an owner studio request using the rules in `lib/studio-routes.ts`.
 * Canonical redirects happen first; every rendered route then passes the
 * owner gate, and React responses are marked private and unindexed. Every
 * Studio page, including Project assets, carries the owner's Studio theme.
 */
function ownerWorkspaceRequest(request: Request, url: URL, env: Cloudflare.Env, ctx: ExecutionContext<{ CONNECTORS?: ConnectorBinding }>) {
  const route = resolveStudioRoute(url);
  if (route.kind === 'redirect') return Response.redirect(route.location, 308);
  if (route.kind === 'assets') return studioThemedPage(adminPageRequest(request, managerPages[url.searchParams.get('step') === 'wiki-uploader' ? 'wiki-uploader' : 'project-assets'], route.returnTo), env);
  const gate = ownerPageGate(request, route.returnTo);
  if (gate) return gate;
  // Unknown owner paths stay private and answer 404 instead of the public home page.
  if (route.kind === 'notFound') return new Response('Not found.', { status: 404, headers: { 'Cache-Control': 'private, no-store', 'Content-Type': 'text/plain; charset=utf-8', 'X-Robots-Tag': 'noindex, nofollow' } });
  return handler.fetch(request, env, ctx).then((response: Response)=>studioThemedPage(response,env)).then(privateOwnerPage);
}

const site = {
  fetch(request: Request, env: Cloudflare.Env, ctx: ExecutionContext<{ CONNECTORS?: ConnectorBinding }>) {
    const url = new URL(request.url);
    if (url.pathname.startsWith(PUBLIC_BRAND_FONT)) return publicBrandFontRequest(request, env).catch(() => new Response("Not found.", { status: 404 }));
    if (url.pathname === BRAND_APPLICATION_API) return brandApplicationRequest(request, env).catch(() => Response.json({ error: "Brand kit settings are unavailable." }, { status: 500, headers: { "Cache-Control": "private, no-store" } }));
    // Public Wiki reads share a read-only endpoint; uploads and mutations stay on the owner API.
    if(url.pathname === '/api/public/knowledge' || url.pathname.startsWith('/api/public/knowledge/')) {
      return publicKnowledgeRequest(request,env).catch(()=>Response.json({error:'Unable to complete this action. Please try again.'},{status:500,headers:{'Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow'}}));
    }
    // Keep the knowledge API out of static routes so authorization runs on every request.
    if(url.pathname === '/api/knowledge' || url.pathname.startsWith('/api/knowledge/')) {
      return knowledgeRequest(request,env).catch(()=>Response.json({error:'Unable to complete this action. Please try again.'},{status:500,headers:{'Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow'}}));
    }
    // The Studio theme's name only, read-only, for the Dev Wiki (#308); writes stay on the owner API below.
    if(url.pathname === PUBLIC_SITE_THEME_API) {
      // publicSiteThemeRequest falls back to the default theme itself, so it needs no catch here.
      return publicSiteThemeRequest(request,env);
    }
    // Owner-only Studio theme (#238); public pages never read it.
    if(url.pathname === STUDIO_THEME_API) {
      return studioThemeRequest(request,env).catch(()=>Response.json({error:'Unable to complete this action. Please try again.'},{status:500,headers:{'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow'}}));
    }
    // Owner-only profile (#238): Settings saves it; page editors copy it into their own drafts.
    if(url.pathname === OWNER_PROFILE_API) {
      return ownerProfileRequest(request,env).catch(()=>Response.json({error:'Unable to complete this action. Please try again.'},{status:500,headers:{'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow'}}));
    }
    // Owner-only Brand kit (#240): the saved kit, its uploaded files, and the brand book and BRAND.md downloads.
    if(url.pathname === BRAND_KIT_API || url.pathname.startsWith(BRAND_KIT_API + '/')) {
      return brandKitRequest(request,env).catch(()=>Response.json({error:'Unable to complete this action. Please try again.'},{status:500,headers:{'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow'}}));
    }
    // Owner-only booking link setting (#168); drafts and previews never leave it.
    if(url.pathname === BOOKING_API || url.pathname.startsWith(BOOKING_API + '/')) {
      return bookingRequest(request,env,{contactHtml:(pages as Record<string,string>)['/contact/']}).catch(()=>Response.json({error:'Unable to complete this action. Please try again.'},{status:500,headers:{'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow'}}));
    }
    // Owner-only homepage content API (#158); drafts and previews never leave it.
    if(url.pathname === SITE_CONTENT_API || url.pathname.startsWith(SITE_CONTENT_API + '/')) {
      return siteContentRequest(request,env,{homeHtml:(pages as Record<string,string>)['/']}).catch(()=>Response.json({error:'Unable to complete this action. Please try again.'},{status:500,headers:{'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow'}}));
    }
    // Owner-only page text API (#257); drafts and previews never leave it.
    if(url.pathname === PAGE_CONTENT_API || url.pathname.startsWith(PAGE_CONTENT_API + '/')) {
      return pageContentRequest(request,env).catch(()=>Response.json({error:'Unable to complete this action. Please try again.'},{status:500,headers:{'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow'}}));
    }
    // Owner-only content promotion between environments (#164); imports land as drafts only.
    if(url.pathname === PROMOTION_API || url.pathname.startsWith(PROMOTION_API + '/')) {
      const deploy = env as unknown as DeployVars;
      return contentPromotionRequest(request,env,{deployTarget:deploy.DEPLOY_TARGET,deploySha:deploy.DEPLOY_SHA}).catch(()=>Response.json({error:'Unable to complete this action. Please try again.'},{status:500,headers:{'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow'}}));
    }
    // Contact form submissions (#167): public, but the response never returns stored data.
    if(url.pathname === INQUIRY_API) {
      // The Messenger's confirmation email goes out after the visitor has their answer (#251).
      const confirm = (submission: { email: string; name: string; topic: string }) => ctx.waitUntil(confirmContactForm(env, submission).catch((error) => console.error('Messenger: Contact form confirmation failed', error)));
      return inquiryPublicRequest(request,env,undefined,undefined,confirm).catch(()=>Response.json({error:'Your message could not be sent. Please use Email Diamond instead.'},{status:500,headers:{'Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow'}}));
    }
    // Owner-only dashboard snapshot (#209); read-only, never cached, never public.
    if(url.pathname === OWNER_DASHBOARD_API || url.pathname.startsWith(OWNER_DASHBOARD_API + '/')) {
      return ownerDashboardRequest(request,env).catch(()=>Response.json({error:'Unable to load the dashboard. Please try again.'},{status:500,headers:{'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow'}}));
    }
    // Owner inbox API (#167); every request is owner-checked inside.
    if(url.pathname === OWNER_INQUIRY_API || url.pathname.startsWith(OWNER_INQUIRY_API + '/')) {
      return inquiryOwnerRequest(request,env).catch(()=>Response.json({error:'Unable to complete this action. Please try again.'},{status:500,headers:{'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow'}}));
    }
    // Messenger API (#251): conversations per sender; every request is owner-checked inside.
    if(url.pathname === OWNER_MESSENGER_API || url.pathname.startsWith(OWNER_MESSENGER_API + '/')) {
      return messengerOwnerRequest(request,env).catch(()=>Response.json({error:'Unable to complete this action. Please try again.'},{status:500,headers:{'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow'}}));
    }
    if(url.pathname === '/api/media' || url.pathname.startsWith('/api/media/')) {
      return mediaRequest(request,env).catch(()=>Response.json({error:'Unable to complete this action. Please try again.'},{status:500,headers:{'Cache-Control':'no-store'}}));
    }
    // Owner studio workspace. Every /admin route is owner-only: the shared gate
    // runs before any page renders, including unknown paths, which then 404
    // privately instead of falling through to public routes.
    if(isStudioPath(url.pathname)) {
      return ownerWorkspaceRequest(request, url, env, ctx);
    }
    // Wiki documents are public; owner-only upload and management routes remain under /admin/knowledge/.
    if(url.pathname.startsWith('/knowledge/') && url.pathname !== '/knowledge/') {
      if (url.pathname.endsWith('/')) {
        url.pathname = url.pathname.slice(0, -1);
        return Response.redirect(url.toString(), 308);
      }
      return handler.fetch(request, env, ctx);
    }
    // The sitemap lists every prepared page plus the pages the owner created and published in
    // Studio (#258); if storage is unavailable it still lists the prepared pages.
    if(url.pathname === '/sitemap.xml' && (request.method==='GET'||request.method==='HEAD')) {
      return publishedCreatedPages(env).then((created)=>{
        const headers={'Content-Type':'application/xml; charset=utf-8','Cache-Control':'public, max-age=300'};
        return new Response(request.method==='HEAD' ? null : renderSitemap([...Object.keys(pages), ...created.map((page)=>page.route)]),{headers});
      });
    }
    const route = url.pathname.endsWith('/') ? url.pathname : url.pathname + '/';
    // Retired public routes keep inbound links working via a permanent redirect.
    const legacyTarget = (LEGACY_REDIRECTS as Record<string,string>)[route];
    if (legacyTarget) return Response.redirect(new URL(legacyTarget, url).toString(), 301);
    const builtPage = (pages as Record<string,string>)[route];
    if(builtPage && (request.method==='GET'||request.method==='HEAD')) {
      const headers={'Content-Type':'text/html; charset=utf-8','Cache-Control':'public, max-age=0, must-revalidate'};
      if(request.method==='HEAD') return new Response(null,{headers});
      // Text the owner published in Site content replaces the built text (#257); without any, the built page is served.
      return publishedPageText(env,route).then(async (text)=>{
        const page = text ?? builtPage;
        // The homepage and its /portfolio/ alias carry the owner's published profile content (#158).
        // Published case studies created in Studio get a tile at the end of its post grid (#258).
        if(route==='/'||route==='/portfolio/') return new Response(await publishedHomepage(env,await homepageWithCreatedProjects(env,page)),{headers});
        // The Contact page carries the owner's published booking button, if any (#168), and the
        // message form once the inbox is fully set up (#167); each fills its own comment slot.
        if(route==='/contact/') return new Response(contactPageWithInquiryForm(env,await publishedContactPage(env,page)),{headers});
        return new Response(page,{headers});
      });
    }
    /** Everything that is not a prepared or created page: the framework app, with the connector binding. */
    const appResponse = () => {
      let binding = ctx.props?.CONNECTORS;
      // Local preview emulates the same request-scoped capability. This branch and
      // the auxiliary service binding are absent from production builds.
      if (import.meta.env.DEV && !binding && env.CONNECTORS) {
        const preview = env.CONNECTORS;
        const expiresAt = Date.now() + 60_000;
        binding = {
          async getContext() {
            if (Date.now() >= expiresAt) return { status: "request_context_expired" };
            return preview.getContext?.() ?? { status: "binding_unavailable" };
          },
          async invoke(connectorId, actionName, args) {
            if (Date.now() >= expiresAt) {
              return { status: "request_context_expired", message: "This request has expired. Please try again." };
            }
            return preview.invoke(connectorId, actionName, args);
          },
        };
      }
      return runWithConnectorBinding(binding, () => handler.fetch(request, env, ctx));
    };
    // Pages the owner created in Studio (#258) are served from storage at their own address. Only
    // addresses shaped like one are looked up, and built pages above always win.
    if((request.method==='GET'||request.method==='HEAD') && isStoredPageRoute(route)) {
      return storedPageResponse(env, route).then((created)=>{
        if(!created) return appResponse();
        return request.method==='HEAD' ? new Response(null,{status:created.status,headers:created.headers}) : created;
      });
    }
    return appResponse();
  },
};

/**
 * Self-hosted entry point. Outside local dev (where the Sites Vite plugin mocks
 * identity), every request passes through the Cloudflare Access bridge: spoofed
 * `oai-authenticated-user-*` headers are stripped and trusted ones are derived
 * from a verified Access JWT. ChatGPT sign-in/out paths map to Access.
 */
export default {
  async fetch(request: Request, env: Cloudflare.Env, ctx: ExecutionContext<{ CONNECTORS?: ConnectorBinding }>) {
    if (import.meta.env.DEV) return publicBrandPage(request, await site.fetch(request, env, ctx), env);
    const deploy = env as unknown as DeployVars;
    const url = new URL(request.url);
    // Lets smoke checks confirm which commit and environment a host serves (#162).
    if (url.pathname === '/__version') {
      return Response.json(
        { target: deploy.DEPLOY_TARGET || 'production', sha: deploy.DEPLOY_SHA || null },
        { headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' } },
      );
    }
    const redirect = accessAuthRedirect(url);
    const response = redirect ?? await site.fetch(await withAccessIdentity(request, env), env, ctx);
    const branded = await publicBrandPage(request, response, env);
    return deploy.DEPLOY_TARGET === 'staging' ? noIndex(branded) : branded;
  },
  /**
   * Crons (`cronsFor` in scripts/deploy-target.mjs):
   * - Every 10 minutes, every target: the Messenger Gmail sync (#251). Does
   *   nothing until the Messenger Google grant and `INQUIRIES_DB` exist.
   * - Daily, production only: applies the #167 inbox retention rules. Does
   *   nothing until the `INQUIRIES_DB` database exists. Staging has no cron for
   *   it (#327) and runs it from the Messenger tick between 03:10 and 03:19 UTC.
   * - Every 5 minutes, production only: refreshes one owner dashboard source
   *   group in rotation (#211). Does nothing until `DASHBOARD_WORKER_REFRESH`
   *   is `on`. Since the Apps Script push is gone (#212), the Worker is the only
   *   writer, so a Cloudflare-group run without the Google secrets (once every
   *   15 minutes) logs an error for Workers Logs.
   */
  async scheduled(controller: ScheduledController, env: Cloudflare.Env, ctx: ExecutionContext) {
    if (controller.cron === REFRESH_CRON) {
      if (!workerRefreshOn(env)) return;
      const group = groupForTime(controller.scheduledTime);
      if (group === "cloudflare" && !googleConfigured(env)) console.error("Owner dashboard: Google access is not set up, so calendar, mail, work folders and the Sheet mappings are not refreshing. See docs/owner-dashboard-refresh.md.");
      // Log anything short of a clean run (#269), so a skipped or failed refresh shows in Workers Logs instead of only as stale data.
      ctx.waitUntil(refreshGroup(group, env)
        .then((result) => { if (result.skipped || Object.keys(result.errors).length) console.error("Owner dashboard: refresh incomplete", JSON.stringify(result)); })
        .catch((error) => console.error("Owner dashboard: refresh failed", group, error instanceof Error ? error.message : error)));
      return;
    }
    if (controller.cron === MESSENGER_CRON) {
      // Staging's daily retention (#327), in its own waitUntil so a failure can't stop the Gmail sync.
      if (env.INQUIRIES_DB && (env as unknown as DeployVars).DEPLOY_TARGET === 'staging' && retentionTickDue(controller.scheduledTime)) {
        ctx.waitUntil(purgeExpiredInquiries(env.INQUIRIES_DB).then(() => undefined).catch((error) => console.error("Inbox retention failed", error instanceof Error ? error.message : error)));
      }
      // Messenger Gmail channel (#251): reads newly labelled mail. Does nothing until the Messenger grant and INQUIRIES_DB exist.
      ctx.waitUntil(syncMessengerGmail(env)
        .then((result) => { if (result.stored || Object.keys(result.skipped).length || result.note) console.log("Messenger: Gmail sync", result); })
        .catch((error) => console.error("Messenger: Gmail sync failed", error instanceof Error ? error.message : error)));
      return;
    }
    if (env.INQUIRIES_DB) ctx.waitUntil(purgeExpiredInquiries(env.INQUIRIES_DB).then(() => undefined));
  },
};

/** Build-time Worker vars written by `scripts/deploy-target.mjs`. */
type DeployVars = { DEPLOY_TARGET?: string; DEPLOY_SHA?: string };

/** Keeps every staging response, including redirects, out of search indexes. */
function noIndex(response: Response) {
  const copy = new Response(response.body, response);
  copy.headers.set('X-Robots-Tag', 'noindex, nofollow');
  return copy;
}

/** Adds validated public colors and fonts before the head is sent. Unchanged pages pass through. */
async function publicBrandPage(request: Request, response: Response, env: Cloudflare.Env): Promise<Response> {
  const path = new URL(request.url).pathname;
  if (path.startsWith("/admin") || path.startsWith("/api/") || !response.headers.get("Content-Type")?.includes("text/html")) return response;
  const css = await brandApplicationCss(env, false);
  if (!css) return response;
  return new HTMLRewriter().on("head", { element(element) {
    element.append('<style id="brand-application">' + css + '</style>', { html: true });
  } }).transform(response);
}
