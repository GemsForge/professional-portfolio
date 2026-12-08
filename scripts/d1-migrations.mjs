#!/usr/bin/env node
/**
 * Inbox database migrations and backups for a deploy target (#234), modeled on
 * the tax client site, whose deploys run `wrangler d1 migrations apply` before
 * `wrangler deploy`.
 *
 * Usage: node scripts/d1-migrations.mjs [--out <path>]
 *
 * Reads DEPLOY_TARGET and INQUIRIES_DB_ID (the same variables the deploy
 * workflows pass to `inquiryConfigFor`), writes a minimal Wrangler config that
 * names only the inbox database and this repository's `migrations/` folder, and
 * prints the database name. Prints nothing and writes nothing when the inbox is
 * off (no INQUIRIES_DB_ID), so workflow steps can skip themselves.
 *
 * A separate config is needed because the deploy config Wrangler generates
 * lives in `dist/server/`, where a relative `migrations_dir` would not find
 * the repository's migrations.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { inquiryConfigFor } from "./deploy-target.mjs";

/** Repository folder holding the ordered D1 migration files. */
export const MIGRATIONS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

/** Default location of the generated config; `.wrangler/` is git-ignored. */
export const DEFAULT_CONFIG_PATH = ".wrangler/d1-migrations.json";

/**
 * Builds the Wrangler config for migrating or exporting the inbox database.
 *
 * @param {Record<string, string | undefined>} env - Build environment, usually `process.env`.
 * @param {string} [migrationsDir] - Absolute path of the migrations folder.
 * @returns {{ name: string, compatibility_date: string, d1_databases: object[] } | null}
 *   The config, or `null` when the inbox is off for this target. The database
 *   name and ID come from `inquiryConfigFor`, so they always match the binding
 *   the deploy uses; a malformed ID throws there.
 */
export function migrationsConfigFor(env = {}, migrationsDir = MIGRATIONS_DIR) {
  const [database] = inquiryConfigFor(env).d1_databases;
  if (!database) return null;
  return {
    name: `${database.database_name}-migrations`,
    compatibility_date: "2026-01-01",
    d1_databases: [{ ...database, migrations_dir: migrationsDir }],
  };
}

/**
 * Parses CLI arguments.
 * @param {string[]} args - Arguments after the script path.
 * @returns {{ out: string }} Where to write the config.
 * @throws {Error} On an unknown option or a missing `--out` value.
 */
export function parseArgs(args) {
  const options = { out: DEFAULT_CONFIG_PATH };
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] !== "--out" || !args[index + 1]) throw new Error("Usage: node scripts/d1-migrations.mjs [--out <path>]");
    options.out = args[index + 1];
    index += 1;
  }
  return options;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    const { out } = parseArgs(process.argv.slice(2));
    const config = migrationsConfigFor(process.env);
    if (config) {
      mkdirSync(dirname(resolve(out)), { recursive: true });
      writeFileSync(out, `${JSON.stringify(config, null, 2)}\n`);
      console.log(config.d1_databases[0].database_name);
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
