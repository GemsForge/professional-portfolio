import vinext from "vinext";
import { defineConfig } from "vite";
import hostingConfig from "./.openai/hosting.json";
import { readExecutionProfile } from "./scripts/execution-profile.mjs";
import { readLocalPort } from "./scripts/local-runtime-config.mjs";
import { cronsFor, dashboardRefreshVarsFor, devInquiryDatabases, inquiryConfigFor, resolveDeployTarget, workerConfigFor } from "./scripts/deploy-target.mjs";
import { sites } from "./build/sites-vite-plugin";
import { connectorPreview } from "./build/connector-preview-plugin.mjs";

const SITE_CREATOR_PLACEHOLDER_DATABASE_ID =
  "00000000-0000-4000-8000-000000000000";

const { d1, r2 } = hostingConfig;

// Production unless DEPLOY_TARGET=staging; staging values come from the GitHub
// `staging` environment and may never match production (#162).
const resolvedTarget = resolveDeployTarget(process.env);
const deployTarget = workerConfigFor(resolvedTarget, r2);
// Owner dashboard Worker refresh switch (#211): production only, off unless the GitHub variable says on.
const dashboardVars = dashboardRefreshVarsFor(resolvedTarget.target, process.env);
// Owner inbox D1 binding and Turnstile site key for this environment (#167); empty until set up.
const inquiryConfig = inquiryConfigFor(process.env);

// macOS Seatbelt blocks FSEvents, so Codex previews need polling for HMR.
const isCodexSeatbeltSandbox = process.env.CODEX_SANDBOX === "seatbelt";
const managedLinux = readExecutionProfile() === "managed-linux";

const localBindingConfig = {
  name: deployTarget.name,
  main: "./build/sites-worker.ts",
  // Cloudflare Access settings for the owner-only admin (non-secret identifiers),
  // plus the deployment target and commit the Worker reports at /__version.
  vars: { ...deployTarget.vars, ...inquiryConfig.vars, ...dashboardVars },
  workers_dev: true,
  // Serve the portfolio on the target's custom domains from this Worker.
  routes: deployTarget.routes,
  compatibility_flags: ["nodejs_compat"],
  // Daily owner-inbox retention run (#167) on every target, plus the
  // production-only dashboard refresh (#211). Both are no-ops until set up.
  triggers: { crons: cronsFor(resolvedTarget.target) },
  d1_databases: [
    ...(d1
      ? [
          {
            binding: d1,
            database_name: "site-creator-d1",
            database_id: SITE_CREATOR_PLACEHOLDER_DATABASE_ID,
          },
        ]
      : []),
    ...inquiryConfig.d1_databases,
  ],
  // Self-hosted bucket in the owner's Cloudflare account; staging has its own.
  r2_buckets: deployTarget.r2_buckets,
};

export default defineConfig(async ({ command }) => {
  // Use Miniflare's local Request.cf placeholder unless fetching is requested.
  process.env.CLOUDFLARE_CF_FETCH_ENABLED ??= "false";
  process.env.WRANGLER_SEND_METRICS ??= "false";

  // Keep Wrangler and Miniflare state project-local. These are non-secret tool
  // settings; application environment belongs in ignored `.env*` files.
  process.env.WRANGLER_WRITE_LOGS ??= "false";
  process.env.WRANGLER_LOG_PATH ??= ".wrangler/logs";
  process.env.WRANGLER_REGISTRY_PATH ??= ".wrangler/dev-registry";
  process.env.MINIFLARE_REGISTRY_PATH ??= ".wrangler/registry";

  // Wrangler snapshots its log path while the Cloudflare plugin is imported.
  const { cloudflare } = await import("@cloudflare/vite-plugin");

  return {
    server: {
      port: readLocalPort(),
      ...(managedLinux
        ? { host: "0.0.0.0", allowedHosts: ["terminal.local"] }
        : {}),
      ...(isCodexSeatbeltSandbox
        ? { watch: { useFsEvents: false, usePolling: true } }
        : {}),
    },
    plugins: [
      vinext(),
      sites({ mockAuth: !managedLinux }),
      connectorPreview(),
      cloudflare({
        viteEnvironment: { name: "rsc", childEnvironments: ["ssr"] },
        inspectorPort: false,
        config: {
          ...localBindingConfig,
          ...(command === "serve"
            ? {
                // Dev only (#251): without INQUIRIES_DB_ID, bind a local-only inbox
                // database so the Messenger loads; `npm run dev:seed` fills it.
                d1_databases: [
                  ...localBindingConfig.d1_databases.filter((database) => database.binding !== "INQUIRIES_DB"),
                  ...devInquiryDatabases(process.env),
                ],
                services: [
                  {
                    binding: "CONNECTORS",
                    service: "sites-connector-preview",
                    entrypoint: "ConnectorPreview",
                  },
                ],
              }
            : {}),
        },
        ...(command === "serve"
          ? {
              auxiliaryWorkers: [
                {
                  config: {
                    name: "sites-connector-preview",
                    main: "./build/connector-preview-worker.mjs",
                    compatibility_date: "2026-05-15",
                  },
                },
              ],
            }
          : {}),
      }),
    ],
  };
});
