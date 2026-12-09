/**
 * Local Messenger database for `npm run dev` (#251): the dev-only binding and
 * the sample data `scripts/seed-local-messenger.mjs` writes.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { LOCAL_INQUIRIES_DB, devInquiryDatabases, inquiryConfigFor } from "../scripts/deploy-target.mjs";
import { SAMPLE_PREFIX, localDatabaseConfig, sampleMessengerSql } from "../scripts/seed-local-messenger.mjs";

/** An in-memory database with every repository migration applied, in order. */
function migrated() {
  const db = new DatabaseSync(":memory:");
  const dir = new URL("../migrations/", import.meta.url);
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".sql")).sort()) db.exec(readFileSync(new URL(file, dir), "utf8"));
  return db;
}

test("dev binds a local-only inbox database unless a real one is configured", () => {
  assert.deepEqual(devInquiryDatabases({}), [{ ...LOCAL_INQUIRIES_DB }]);
  const real = "e88f8bd4-ae31-48ff-a2cc-eb029c20c383";
  assert.equal(devInquiryDatabases({ INQUIRIES_DB_ID: real })[0].database_id, real, "a configured database wins");
  assert.deepEqual(inquiryConfigFor({}).d1_databases, [], "builds and deploys still bind nothing without INQUIRIES_DB_ID");
  assert.match(LOCAL_INQUIRIES_DB.database_id, /^00000000-0000-4000-8000-/, "a placeholder ID that matches no Cloudflare database");
  assert.equal(localDatabaseConfig().d1_databases[0].database_id, LOCAL_INQUIRIES_DB.database_id, "the seed script opens the same local database");
});

test("the sample data fits the schema, covers the Messenger, and reseeds in place", () => {
  const db = migrated();
  db.exec("INSERT INTO inquiries (id, created_at, updated_at, name, email, topic, message, consent_at, consent_version, status_changed_at) VALUES ('mine', 'x', 'x', 'Me', 'me@example.com', 't', 'm', 'x', 'v', 'x')");
  const now = new Date("2026-12-09T12:00:00Z");
  db.exec(sampleMessengerSql(now));
  db.exec(sampleMessengerSql(now));
  const rows = db.prepare(`SELECT * FROM inquiries WHERE id LIKE '${SAMPLE_PREFIX}%'`).all();
  assert.equal(rows.length, 10, "reseeding replaces the samples instead of adding more");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM inquiries WHERE id = 'mine'").get().n, 1, "your own local rows are kept");
  assert.equal(new Set(rows.map((row) => row.email)).size, 6);
  assert.deepEqual([...new Set(rows.map((row) => row.status))].sort(), ["closed", "new", "replied", "spam", "triaged"]);
  assert.deepEqual([...new Set(rows.map((row) => row.channel))].sort(), ["email", "site-contact"]);
  assert.ok(rows.every((row) => /@example\.(com|org|net)$/.test(row.email)), "reserved example domains only");
  assert.ok(rows.every((row) => /^[a-f0-9-]{36}$/.test(row.id)), "IDs the owner API accepts, so notes and status changes work locally");
  assert.ok(rows.every((row) => row.created_at < now.toISOString()), "dated before now");
  const kinds = db.prepare(`SELECT DISTINCT kind FROM inquiry_events WHERE inquiry_id LIKE '${SAMPLE_PREFIX}%'`).all().map((row) => row.kind).sort();
  assert.deepEqual(kinds, ["next-action", "note", "received", "reply-opened", "status"]);
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM messenger_replies WHERE inquiry_id LIKE '${SAMPLE_PREFIX}%'`).get().n, 4, "sent replies are reseeded in place too");
  assert.match(sampleMessengerSql(now), /Valentine’s Day/, "text with quotes and apostrophes is escaped");
});
