#!/usr/bin/env node
/**
 * Local Messenger data for `npm run dev` (#251).
 *
 * Usage: npm run dev:seed   (then reload /admin/inbox; no restart is needed)
 *
 * Applies this repository's `migrations/` to the local-only inbox database the
 * dev server binds (`LOCAL_INQUIRIES_DB` in scripts/deploy-target.mjs), then
 * replaces its sample conversations with a fresh set dated relative to now.
 * Everything stays in `.wrangler/state` on this machine: the commands use
 * `--local`, the database ID is a placeholder that matches no Cloudflare
 * database, and the sample senders use reserved example.* domains.
 *
 * Only rows whose ID starts with `SAMPLE_PREFIX` are replaced, so messages you
 * add while testing locally are kept.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { LOCAL_INQUIRIES_DB } from "./deploy-target.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
/** Where the dev server (Cloudflare Vite plugin) keeps local bindings. */
export const LOCAL_STATE_DIR = ".wrangler/state";
/**
 * Prefix of every sample row ID; reseeding replaces only these rows. IDs stay
 * UUID-shaped because the owner API only accepts those (#167).
 */
export const SAMPLE_PREFIX = "5a3e0000-0000-4000-8000-";

/**
 * Wrangler config naming only the local inbox database and the repository's
 * migrations folder, for `wrangler d1 ... --local`.
 * @returns {{ name: string, compatibility_date: string, d1_databases: object[] }}
 */
export function localDatabaseConfig() {
  return {
    name: "gemsforge-inquiries-local",
    compatibility_date: "2026-01-01",
    d1_databases: [{ ...LOCAL_INQUIRIES_DB, migrations_dir: resolve(ROOT, "migrations") }],
  };
}

/** SQL string literal. */
const q = (value) => (value === null ? "NULL" : `'${String(value).replaceAll("'", "''")}'`);

/**
 * Sample conversations: every status, both channels, a multi-message thread
 * with a note and sent replies, and one long-waiting new sender. Statuses
 * follow the automatic rules in lib/messenger-status.ts.
 * Each message is `[hoursAgo, channel, topic, text, status, nextAction]`;
 * each event is `[messageIndex, hoursAgo, kind, detail]`; each sent reply is
 * `[messageIndex, hoursAgo, subject, body, kind?]` (kind defaults to `reply`).
 */
const SAMPLES = [
  {
    name: "Ada Lovelace", email: "ada@example.com",
    messages: [
      [120, "site-contact", "Website redesign", "Hi Diamond, I own a bakery in Atlanta and need a new website with online pre-orders. Can we talk this week?", "replied", ""],
      [60, "email", "Re: Website redesign", "Great call today! Send me the list of what you need and I will gather it.", "replied", ""],
      [2, "email", "Re: What I need from you", "Here are the logo files and the bakery photos you asked for. The menu PDF is coming Friday.\n\n[2 attachments not stored here. They are in your mailbox.]", "new", "Send the design review link"],
    ],
    events: [
      [0, 118, "status", "New → Needs reply (opened)"],
      [0, 117, "status", "Needs reply → Replied (sent from the Messenger)"],
      [1, 58, "reply-opened", "Template saved as a Gmail draft: What I need from you"],
      [1, 57, "note", "Wants pre-orders live before Valentine’s Day."],
      [1, 56, "status", "New → Replied (your reply in Gmail)"],
    ],
    replies: [
      [0, 117, "Re: Website redesign", "Hi Ada,\n\nYes! I have Thursday at 2pm open. Does that work for a 30-minute call?\n\nDiamond"],
      [1, 56, "What I need from you", "Hi Ada,\n\nHere is what I need to start: your logo, a few photos of the bakery, and the menu.\n\nDiamond"],
    ],
  },
  {
    name: "Marcus Reed", email: "marcus@example.org",
    messages: [[30, "email", "Portfolio site quote", "Hi! I run a small photography studio and want a portfolio site with booking. What would that cost, and how long would it take?", "new", ""]],
    events: [],
    replies: [[0, 29.8, "Re: Portfolio site quote", "Hi Marcus,\n\nThank you for your message. I’ve received it and will respond within one business day.", "auto-ack"]],
  },
  {
    name: "Priya Shah", email: "priya@example.net",
    messages: [
      [96, "site-contact", "Tax firm client portal", "We need a secure portal where clients upload tax documents. Is that something you build?", "triaged", ""],
      [80, "site-contact", "Re: Tax firm client portal", "Thanks for the call. I will send the intake form fields by Monday.", "triaged", "Follow up Monday if no fields"],
    ],
    events: [[0, 94, "status", "New → Needs reply (opened)"], [1, 79, "status", "New → Needs reply (opened)"], [1, 79, "next-action", "Follow up Monday if no fields"]],
  },
  {
    name: "Jo Kim", email: "jo@example.com",
    messages: [[200, "site-contact", "Speaking invite", "Would you speak at our March meetup about building with Cloudflare Workers?", "replied", ""]],
    events: [[0, 190, "status", "New → Replied (sent from the Messenger)"]],
    replies: [[0, 190, "Re: Speaking invite", "Hi Jo,\n\nI would love to. Send me the date and the expected audience size.\n\nDiamond"]],
  },
  {
    name: "Sam Ortiz", email: "sam@example.org",
    messages: [
      [600, "email", "Logo refresh", "Could you refresh our logo for the spring menu?", "closed", ""],
      [500, "email", "Re: Logo refresh", "All set, thank you so much!", "closed", ""],
    ],
    events: [[0, 550, "status", "New → Replied (sent from the Messenger)"], [1, 499, "status", "New → Closed (set by you)"]],
    replies: [[0, 550, "Re: Logo refresh", "Hi Sam,\n\nHappy to. Here are two directions to pick from.\n\nDiamond"]],
  },
  {
    name: "Win Big Today", email: "promo@example.net",
    messages: [[10, "site-contact", "Guaranteed SEO ranking", "We can get you to #1 on Google in 7 days. Reply now!", "spam", ""]],
    events: [[0, 9, "status", "New → Spam (set by you)"]],
  },
];

/** UUID-shaped ID of sample person `p`, message `m` (both zero-based). */
const sampleId = (p, m) => `${SAMPLE_PREFIX}${String(p + 1).padStart(6, "0")}${String(m + 1).padStart(6, "0")}`;

/**
 * SQL that replaces the sample rows with `SAMPLES`, dated relative to `now`.
 * @param {Date} [now]
 * @returns {string}
 */
export function sampleMessengerSql(now = new Date()) {
  const at = (hoursAgo) => new Date(now.getTime() - hoursAgo * 3_600_000).toISOString();
  const lines = [
    `DELETE FROM inquiry_events WHERE inquiry_id LIKE '${SAMPLE_PREFIX}%';`,
    `DELETE FROM messenger_replies WHERE inquiry_id LIKE '${SAMPLE_PREFIX}%';`,
    `DELETE FROM inquiries WHERE id LIKE '${SAMPLE_PREFIX}%';`,
  ];
  SAMPLES.forEach((person, p) => {
    person.messages.forEach(([hoursAgo, channel, topic, text, status, nextAction], m) => {
      const id = sampleId(p, m);
      const created = at(hoursAgo);
      const email = channel === "email";
      lines.push(`INSERT INTO inquiries (id, created_at, updated_at, channel, name, email, topic, message, consent_at, consent_version, status, next_action, status_changed_at, source_ref, source_thread) VALUES (${[
        id, created, created, channel, person.name, person.email, topic, text, created, email ? "email" : "sample", status, nextAction, created,
        email ? `gmail:${id}` : null, email ? `sample-thread-${p + 1}` : null,
      ].map(q).join(", ")});`);
      lines.push(`INSERT INTO inquiry_events (inquiry_id, at, kind, detail) VALUES (${[id, created, "received", email ? "Email (Gmail)" : "Contact form"].map(q).join(", ")});`);
    });
    for (const [m, hoursAgo, kind, detail] of person.events) {
      lines.push(`INSERT INTO inquiry_events (inquiry_id, at, kind, detail) VALUES (${[sampleId(p, m), at(hoursAgo), kind, detail].map(q).join(", ")});`);
    }
    for (const [m, hoursAgo, subject, body, kind = "reply"] of person.replies ?? []) {
      lines.push(`INSERT INTO messenger_replies (inquiry_id, at, subject, body, source_ref, kind) VALUES (${[sampleId(p, m), at(hoursAgo), subject, body, null, kind].map(q).join(", ")});`);
    }
  });
  return `${lines.join("\n")}\n`;
}

/** Runs one Wrangler command against the local database; throws on failure. */
function wrangler(args) {
  const result = spawnSync("npx", ["wrangler", ...args], { cwd: ROOT, stdio: "inherit", env: { ...process.env, CI: "true", WRANGLER_SEND_METRICS: "false" } });
  if (result.status !== 0) throw new Error(`wrangler ${args.slice(0, 3).join(" ")} failed.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    const configPath = resolve(ROOT, ".wrangler/local-inquiries.json");
    const seedPath = resolve(ROOT, ".wrangler/local-inquiries-seed.sql");
    mkdirSync(dirname(configPath), { recursive: true });
    writeFileSync(configPath, `${JSON.stringify(localDatabaseConfig(), null, 2)}\n`);
    writeFileSync(seedPath, sampleMessengerSql());
    const local = ["--local", "--config", configPath, "--persist-to", resolve(ROOT, LOCAL_STATE_DIR)];
    wrangler(["d1", "migrations", "apply", "INQUIRIES_DB", ...local]);
    wrangler(["d1", "execute", "INQUIRIES_DB", ...local, "--file", seedPath]);
    console.log(`Seeded ${SAMPLES.length} sample conversations into the local Messenger database. Open or reload /admin/inbox on the dev server.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
