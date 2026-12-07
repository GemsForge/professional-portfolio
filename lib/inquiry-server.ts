/**
 * Owner inbox Worker handlers (#167). Storage is the `INQUIRIES_DB` D1
 * database (decision D1 in docs/studio-architecture.md); the schema is
 * `migrations/0001_inquiries.sql`. Rules and wording live in
 * `lib/inquiry-content.ts`; the runbook is docs/owner-inbox.md.
 *
 * The feature is **off** until every setting exists: `INQUIRIES_DB`,
 * `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`, and `INQUIRY_HASH_SALT`.
 * Until then the Contact page shows no form and the public API answers 503,
 * so deploys stay safe before the owner creates those resources.
 *
 * Routes:
 * - `POST   /api/inquiries`                       public; same-origin, Turnstile, honeypot, rate limit.
 *                                                 The response never contains stored data.
 * - `GET    /api/owner/inquiries?status=&q=`      owner; newest first, at most 100
 * - `GET    /api/owner/inquiries/<id>`            owner; the inquiry and its audit events
 * - `PATCH  /api/owner/inquiries/<id>`            owner; `{ status?, nextAction?, note? }`
 * - `POST   /api/owner/inquiries/<id>/reply-opened`  owner; records the reply handoff
 * - `DELETE /api/owner/inquiries/<id>`            owner; removes the inquiry and its events
 *
 * Owner responses are `private, no-store`, `noindex`; owner writes must be same-origin.
 */
import {
  CONSENT_VERSION, INQUIRY_API, INQUIRY_STATUSES, LIMITS, OWNER_INQUIRY_API, RATE_LIMIT, RETENTION,
  applyInquiryForm, cutoff, monthsBefore, validateOwnerUpdate, validateSubmission, type InquiryStatus,
} from "./inquiry-content.ts";
import { isOwner } from "./media-server.ts";

/** Settings the inbox needs; all optional so the Worker runs without them. */
export interface InquiryEnv {
  INQUIRIES_DB?: D1Database;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  INQUIRY_HASH_SALT?: string;
}

/** Stored inquiry as the owner sees it. */
export interface Inquiry {
  id: string;
  createdAt: string;
  updatedAt: string;
  channel: string;
  name: string;
  email: string;
  topic: string;
  message: string;
  consentAt: string;
  consentVersion: string;
  status: InquiryStatus;
  nextAction: string;
  statusChangedAt: string;
}

export interface InquiryEvent { id: number; at: string; kind: string; detail: string }

const TURNSTILE_VERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const PUBLIC_HEADERS = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };
const PRIVATE_HEADERS = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };
const ID = /^[a-f0-9-]{36}$/;
const UNAVAILABLE = "The message form is not available right now. Please use Email Diamond instead.";

/** True when every setting the inbox needs is present. */
export function inquiriesEnabled(env: InquiryEnv): boolean {
  return Boolean(env.INQUIRIES_DB && env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY && env.INQUIRY_HASH_SALT);
}

const publicJson = (body: unknown, status = 200) => Response.json(body, { status, headers: PUBLIC_HEADERS });
const ownerJson = (body: unknown, status = 200) => Response.json(body, { status, headers: PRIVATE_HEADERS });

/** SHA-256 of the salted sender address, so the rate limit never stores an IP. */
async function senderHash(salt: string, ip: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt}:${ip}`));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Asks Turnstile whether the token is valid. Any network or parsing problem counts as a failure. */
async function turnstileOk(secret: string, token: string, ip: string, fetchImpl: typeof fetch): Promise<boolean> {
  if (!token) return false;
  try {
    const body = new FormData();
    body.set("secret", secret);
    body.set("response", token);
    if (ip) body.set("remoteip", ip);
    const response = await fetchImpl(TURNSTILE_VERIFY, { method: "POST", body });
    const result = await response.json() as { success?: boolean };
    return result.success === true;
  } catch {
    return false;
  }
}

/**
 * Public Contact form submission. Checks run cheapest first: configuration,
 * same origin, validation, honeypot, rate limit, then Turnstile. A filled
 * honeypot gets the normal success reply so bots learn nothing, but nothing
 * is stored. `fetchImpl` is injectable for tests.
 */
export async function inquiryPublicRequest(request: Request, env: InquiryEnv, now = new Date(), fetchImpl: typeof fetch = (...args) => fetch(...args)): Promise<Response> {
  if (request.method !== "POST") return publicJson({ error: "Method not allowed." }, 405);
  if (!inquiriesEnabled(env)) return publicJson({ error: UNAVAILABLE }, 503);
  const db = env.INQUIRIES_DB!;
  const url = new URL(request.url);
  if (request.headers.get("Origin") !== url.origin) return publicJson({ error: "Please send the form from this website." }, 403);
  const length = Number(request.headers.get("Content-Length") ?? 0);
  if (length > 16_384) return publicJson({ error: "That message is too long." }, 413);
  const checked = validateSubmission(await request.json().catch(() => null));
  if (!checked.ok) return publicJson({ error: "Fix the highlighted fields and try again.", errors: checked.errors }, 422);
  const accepted = publicJson({ ok: true, message: "Thanks, your message was sent. I usually reply within two working days." });
  if (checked.honeypot) return accepted;

  const ip = request.headers.get("CF-Connecting-IP") ?? "";
  const key = await senderHash(env.INQUIRY_HASH_SALT!, ip || "unknown");
  const since = new Date(now.getTime() - RATE_LIMIT.windowHours * 3_600_000).toISOString();
  const recent = await db.prepare("SELECT COUNT(*) AS n FROM inquiry_rate WHERE key_hash = ? AND at > ?").bind(key, since).first<{ n: number }>();
  if ((recent?.n ?? 0) >= RATE_LIMIT.max) return publicJson({ error: "You’ve sent several messages today. Please use Email Diamond instead." }, 429);
  if (!(await turnstileOk(env.TURNSTILE_SECRET_KEY!, checked.token, ip, fetchImpl))) {
    return publicJson({ error: "Please complete the verification check and send again." }, 400);
  }

  const at = now.toISOString();
  const id = crypto.randomUUID();
  const { name, email, topic, message } = checked.submission;
  await db.batch([
    db.prepare(`INSERT INTO inquiries (id, created_at, updated_at, channel, name, email, topic, message, consent_at, consent_version, status, next_action, status_changed_at)
      VALUES (?, ?, ?, 'site-contact', ?, ?, ?, ?, ?, ?, 'new', '', ?)`).bind(id, at, at, name, email, topic, message, at, CONSENT_VERSION, at),
    db.prepare("INSERT INTO inquiry_events (inquiry_id, at, kind, detail) VALUES (?, ?, 'received', 'Contact form')").bind(id, at),
    db.prepare("INSERT INTO inquiry_rate (key_hash, at) VALUES (?, ?)").bind(key, at),
  ]);
  return accepted;
}

type Row = Record<string, unknown>;
const toInquiry = (row: Row): Inquiry => ({
  id: String(row.id), createdAt: String(row.created_at), updatedAt: String(row.updated_at), channel: String(row.channel),
  name: String(row.name), email: String(row.email), topic: String(row.topic), message: String(row.message),
  consentAt: String(row.consent_at), consentVersion: String(row.consent_version), status: row.status as InquiryStatus,
  nextAction: String(row.next_action), statusChangedAt: String(row.status_changed_at),
});

/** Owner inbox API; see the module comment for routes. */
export async function inquiryOwnerRequest(request: Request, env: InquiryEnv, now = new Date()): Promise<Response> {
  if (!isOwner(request)) {
    return ownerJson({ error: "Only the portfolio owner can read inquiries." }, request.headers.get("oai-authenticated-user-id") ? 403 : 401);
  }
  const db = env.INQUIRIES_DB;
  if (!db) return ownerJson({ error: "The inbox database is not set up yet. See docs/owner-inbox.md.", setup: true }, 503);
  const url = new URL(request.url);
  const [id, action, extra] = url.pathname.slice(OWNER_INQUIRY_API.length).split("/").filter(Boolean);
  if (extra || (id && !ID.test(id))) return ownerJson({ error: "Not found." }, 404);

  if (request.method === "GET" && !id) {
    const status = url.searchParams.get("status") ?? "";
    const q = (url.searchParams.get("q") ?? "").trim().slice(0, LIMITS.search);
    const where: string[] = [];
    const args: unknown[] = [];
    if ((INQUIRY_STATUSES as readonly string[]).includes(status)) { where.push("status = ?"); args.push(status); }
    else if (status !== "all") where.push("status <> 'spam'");
    if (q) {
      // LIKE wildcards typed by the owner are matched literally.
      const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      where.push("(name LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\' OR message LIKE ? ESCAPE '\\' OR next_action LIKE ? ESCAPE '\\')");
      args.push(like, like, like, like);
    }
    const sql = `SELECT * FROM inquiries ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY created_at DESC LIMIT 100`;
    const { results } = await db.prepare(sql).bind(...args).all<Row>();
    const counts = await db.prepare("SELECT status, COUNT(*) AS n FROM inquiries GROUP BY status").all<{ status: string; n: number }>();
    return ownerJson({
      inquiries: results.map(toInquiry),
      counts: Object.fromEntries(counts.results.map((row) => [row.status, row.n])),
    });
  }
  if (!id) return ownerJson({ error: "Method not allowed." }, 405);

  const row = await db.prepare("SELECT * FROM inquiries WHERE id = ?").bind(id).first<Row>();
  if (!row) return ownerJson({ error: "That inquiry no longer exists." }, 404);
  const inquiry = toInquiry(row);

  if (request.method === "GET" && !action) {
    const { results } = await db.prepare("SELECT id, at, kind, detail FROM inquiry_events WHERE inquiry_id = ? ORDER BY id").bind(id).all<InquiryEvent>();
    return ownerJson({ inquiry, events: results });
  }

  if (request.headers.get("Origin") !== url.origin) return ownerJson({ error: "Please make changes from this website." }, 403);
  const at = now.toISOString();

  if (request.method === "POST" && action === "reply-opened") {
    await db.prepare("INSERT INTO inquiry_events (inquiry_id, at, kind, detail) VALUES (?, ?, 'reply-opened', ?)").bind(id, at, "Reply draft opened in Gmail").run();
    return ownerJson({ recorded: true });
  }
  if (request.method === "PATCH" && !action) {
    const checked = validateOwnerUpdate(await request.json().catch(() => null));
    if (!checked.ok) return ownerJson({ error: checked.error }, 422);
    const { status, nextAction, note } = checked.update;
    const statements: D1PreparedStatement[] = [];
    const event = (kind: string, detail: string) => db.prepare("INSERT INTO inquiry_events (inquiry_id, at, kind, detail) VALUES (?, ?, ?, ?)").bind(id, at, kind, detail);
    if (status && status !== inquiry.status) {
      statements.push(db.prepare("UPDATE inquiries SET status = ?, status_changed_at = ?, updated_at = ? WHERE id = ?").bind(status, at, at, id));
      statements.push(event("status", `${inquiry.status} → ${status}`));
    }
    if (nextAction !== undefined && nextAction !== inquiry.nextAction) {
      statements.push(db.prepare("UPDATE inquiries SET next_action = ?, updated_at = ? WHERE id = ?").bind(nextAction, at, id));
      statements.push(event("next-action", nextAction || "(cleared)"));
    }
    if (note) statements.push(event("note", note));
    if (statements.length) await db.batch(statements);
    const updated = await db.prepare("SELECT * FROM inquiries WHERE id = ?").bind(id).first<Row>();
    return ownerJson({ inquiry: toInquiry(updated!) });
  }
  if (request.method === "DELETE" && !action) {
    await db.batch([
      db.prepare("DELETE FROM inquiry_events WHERE inquiry_id = ?").bind(id),
      db.prepare("DELETE FROM inquiries WHERE id = ?").bind(id),
    ]);
    return ownerJson({ deleted: true });
  }
  return ownerJson({ error: "Method not allowed." }, 405);
}

/**
 * Retention (owner decision, #167): spam 30 days after it was marked spam,
 * closed inquiries 24 calendar months after closing, and rate-limit hashes after 24
 * hours. Runs from the Worker's daily cron; safe to run any time.
 */
export async function purgeExpiredInquiries(db: D1Database, now = new Date()): Promise<{ deleted: number }> {
  const spam = cutoff(now, RETENTION.spamDays);
  const closed = monthsBefore(now, RETENTION.closedMonths);
  const expired = "(status = 'spam' AND status_changed_at < ?) OR (status = 'closed' AND status_changed_at < ?)";
  const results = await db.batch([
    db.prepare(`DELETE FROM inquiry_events WHERE inquiry_id IN (SELECT id FROM inquiries WHERE ${expired})`).bind(spam, closed),
    db.prepare(`DELETE FROM inquiries WHERE ${expired}`).bind(spam, closed),
    db.prepare("DELETE FROM inquiry_rate WHERE at < ?").bind(new Date(now.getTime() - RATE_LIMIT.windowHours * 3_600_000).toISOString()),
  ]);
  return { deleted: results[1]?.meta?.changes ?? 0 };
}

/** The Contact page visitors receive: the built page, with the form only when the inbox is fully set up. */
export function contactPageWithInquiryForm(env: InquiryEnv, html: string): string {
  return applyInquiryForm(html, inquiriesEnabled(env) ? env.TURNSTILE_SITE_KEY! : null);
}

export { INQUIRY_API, OWNER_INQUIRY_API };
