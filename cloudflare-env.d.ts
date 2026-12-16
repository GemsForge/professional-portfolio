/** The Brand kit links to the live BRAND Google Doc. BRAND.md is a superseded
 * history copy, and the retired Drive write requires no Worker secret.
 */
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
    /** Refresh token of the Messenger's own Gmail grant (#251; Worker secret, never in Git). See docs/owner-inbox.md. */
    MESSENGER_GOOGLE_REFRESH_TOKEN?: string;
    /** Gmail label the Messenger reads (#251); defaults to `Messenger`. */
    MESSENGER_GMAIL_LABEL?: string;
    /** `on` runs the Worker refresh cron for every source, Google included (#211, #212); production build var, off by default. */
    DASHBOARD_WORKER_REFRESH?: string;
    /** Read-only source tokens for the Worker refresh (#211; Worker secrets, never in Git). GITHUB_TOKEN_<OWNER> overrides GITHUB_TOKEN per owner. */
    NOTION_TOKEN?: string;
    NOTION_USER_ID?: string;
    GITHUB_TOKEN?: string;
    CLOUDFLARE_TOKEN?: string;
    CLOUDFLARE_ACCOUNT_ID?: string;
    /** Read-only Google grant from the owner's one-time consent (#212; Worker secrets, never in Git). See scripts/google-consent.mjs. */
    GOOGLE_CLIENT_ID?: string;
    GOOGLE_CLIENT_SECRET?: string;
    GOOGLE_REFRESH_TOKEN?: string;
    /** ID of the dashboard configuration Sheet the Worker reads once the Google grant is set (#212). */
    DASHBOARD_CONFIG_SHEET_ID?: string;
  }
}
