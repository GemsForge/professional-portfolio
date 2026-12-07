declare namespace Cloudflare {
  interface Env {
    DB?: D1Database;
    BUCKET?: R2Bucket;
    /** Cloudflare Access team URL, e.g. https://gemsforge.cloudflareaccess.com (self-hosting only). */
    ACCESS_TEAM_DOMAIN?: string;
    /** Cloudflare Access application Audience (AUD) tag (self-hosting only). */
    ACCESS_AUD?: string;
    /** Owner inbox database (#167); absent until the owner creates it. See docs/owner-inbox.md. */
    INQUIRIES_DB?: D1Database;
    /** Turnstile site key for the Contact form (public identifier). */
    TURNSTILE_SITE_KEY?: string;
    /** Turnstile secret (Worker secret, never in Git). */
    TURNSTILE_SECRET_KEY?: string;
    /** Salt for the hashed rate-limit key (Worker secret, never in Git). */
    INQUIRY_HASH_SALT?: string;
    /** Shared HMAC key for Apps Script snapshot pushes (#210; Worker secret, never in Git). See docs/owner-dashboard-ingest.md. */
    DASHBOARD_INGEST_SECRET?: string;
    /** `on` lets the Worker refresh Notion, GitHub and Cloudflare itself (#211); production build var, off by default. */
    DASHBOARD_WORKER_REFRESH?: string;
    /** Read-only source tokens for the Worker refresh (#211; Worker secrets, never in Git). GITHUB_TOKEN_<OWNER> overrides GITHUB_TOKEN per owner. */
    NOTION_TOKEN?: string;
    NOTION_USER_ID?: string;
    GITHUB_TOKEN?: string;
    CLOUDFLARE_TOKEN?: string;
    CLOUDFLARE_ACCOUNT_ID?: string;
  }
}
