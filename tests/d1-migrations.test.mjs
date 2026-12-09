/**
 * Covers the inbox migration config (#234): it names the same database the
 * deploy binds, points at the repository's migrations, and stays off when the
 * inbox is off.
 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { MIGRATIONS_DIR, migrationsConfigFor, parseArgs } from "../scripts/d1-migrations.mjs";
import { inquiryConfigFor } from "../scripts/deploy-target.mjs";

const id = "0123abcd-4567-89ab-cdef-0123456789ab";

test("returns null when the inbox is off", () => {
  assert.equal(migrationsConfigFor({ DEPLOY_TARGET: "staging" }), null);
  assert.equal(migrationsConfigFor({ DEPLOY_TARGET: "production", INQUIRIES_DB_ID: "  " }), null);
});

test("names the same database the deploy binds, per target", () => {
  for (const target of ["staging", "production"]) {
    const env = { DEPLOY_TARGET: target, INQUIRIES_DB_ID: id };
    const [bound] = inquiryConfigFor(env).d1_databases;
    const [database] = migrationsConfigFor(env).d1_databases;
    assert.equal(database.database_name, `gemsforge-inquiries-${target}`);
    assert.equal(database.database_name, bound.database_name);
    assert.equal(database.database_id, bound.database_id);
    assert.equal(database.binding, "INQUIRIES_DB");
  }
});

test("points at the repository migrations folder by absolute path", () => {
  const [database] = migrationsConfigFor({ DEPLOY_TARGET: "staging", INQUIRIES_DB_ID: id }).d1_databases;
  assert.equal(database.migrations_dir, MIGRATIONS_DIR);
  assert.ok(existsSync(`${MIGRATIONS_DIR}/0001_inquiries.sql`));
});

test("rejects a malformed database ID", () => {
  assert.throws(() => migrationsConfigFor({ DEPLOY_TARGET: "staging", INQUIRIES_DB_ID: "not-an-id" }), /INQUIRIES_DB_ID/);
});

test("parses the output path", () => {
  assert.equal(parseArgs([]).out, ".wrangler/d1-migrations.json");
  assert.equal(parseArgs(["--out", "x.json"]).out, "x.json");
  assert.throws(() => parseArgs(["--out"]));
  assert.throws(() => parseArgs(["--bogus", "x"]));
});
