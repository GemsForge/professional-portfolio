declare namespace Cloudflare {
  interface Env {
    DB?: D1Database;
    BUCKET?: R2Bucket;
    /** Cloudflare Access team URL, e.g. https://gemsforge.cloudflareaccess.com (self-hosting only). */
    ACCESS_TEAM_DOMAIN?: string;
    /** Cloudflare Access application Audience (AUD) tag (self-hosting only). */
    ACCESS_AUD?: string;
    /** Deployment target written at build time: "production" or "staging" (scripts/deploy-environments.mjs). */
    DEPLOY_ENVIRONMENT?: string;
    /** Source commit SHA written at build time, or "local" outside CI. */
    DEPLOY_SHA?: string;
  }
}
