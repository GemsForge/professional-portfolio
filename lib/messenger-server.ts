/**
 * Messenger Worker handlers (#251). Storage is the #167 `INQUIRIES_DB` D1
 * database: each inbound message is an `inquiries` row and each change an
 * `inquiry_events` row, so #167 retention, deletion, and backups cover the
 * Messenger too. Schema: `migrations/0001_inquiries.sql` and
 * `migrations/0002_messenger.sql`. Rules live in `lib/messenger-content.ts`;
 * the runbook is docs/owner-inbox.md.
 *
 * Owner routes (owner only, `private, no-store`, writes same-origin):
 * - `GET   /api/owner/messenger?status=&channel=&q=&before=`  conversations, latest activity first,
 *   `CONVERSATION_PAGE_SIZE` per page; `nextCursor` (or null) is the next page's `before`
 * - `GET   /api/owner/messenger/thread?email=`               every message and event for one sender
 * - `PATCH /api/owner/messenger/thread?email=`               `{ status }` for the whole conversation
 * - `POST  /api/owner/messenger/thread/reply-opened?email=`  `{ kind: "plain" | "template" }` records the handoff
 *
 * Single-message changes (status, next action, notes, delete) keep using the
 * #167 routes under `/api/owner/inquiries/<id>`.
 *
 * Email channel: `receiveMessengerEmail` is the Worker's `email()` handler for
 * Cloudflare Email Routing. It never rejects mail.
 */
import PostalMime from "postal-mime";
import { INQUIRY_STATUSES, LIMITS, STATUS_LABELS, type InquiryStatus } from "./inquiry-content.ts";
import type { InquiryEnv } from "./inquiry-server.ts";
import {
  CHANNELS, CONVERSATION_PAGE_SIZE, EMAIL_CONSENT, EMAIL_RATE_LIMIT, MAX_EMAIL_BYTES, OWNER_MESSENGER_API, REPLY_KINDS, SUBJECT_LIMIT,
  conversationKey, inboundEmailRecord, type Channel, type Conversation, type ParsedEmail, type ReplyKind, type TimelineEvent,
} from "./messenger-content.ts";
import { isOwner } from "./media-server.ts";

/** Messenger settings: the #167 inbox ones plus the optional forwarding address. */
export interface MessengerEnv extends InquiryEnv {
  /**
   * Verified Email Routing destination that receives a copy of every email
   * routed to the Worker, so routing an address here never hides mail from
   * the owner's mailbox.
   */
  MESSENGER_FORWARD_TO?: string;
}

const PRIVATE_HEADERS = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };
const ownerJson = (body: unknown, status = 200) => Response.json(body, { status, headers: PRIVATE_HEADERS });
const ID = /^[a-f0-9-]{36}$/;

type Row = Record<string, unknown>;

/** Escapes LIKE wildcards so owner searches match literally. */
const likePattern = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** Reads a `before` cursor (`<lastAt>|<latestId>`); anything malformed means "first page". */
function parseCursor(value: string | null): { at: string; id: string } | null {
  if (!value) return null;
  const [at, id] = value.split("|");
  return at && !Number.isNaN(Date.parse(at)) && id && ID.test(id) ? { at, id } : null;
}

/**
 * One row per sender: the latest message plus counts over the whole
 * conversation. `conversation_status` is `new` while any message is new,
 * otherwise the latest message's status (`conversationStatus` in
 * messenger-content). `scope` limits which senders appear (search, channel);
 * the counts always cover the sender's whole conversation.
 */
const CONVERSATIONS_SQL = (scope: string) => `WITH ranked AS (
  SELECT i.*,
    ROW_NUMBER() OVER (PARTITION BY email ORDER BY created_at DESC, id DESC) AS rn,
    COUNT(*) OVER (PARTITION BY email) AS message_count,
    SUM(status = 'new') OVER (PARTITION BY email) AS new_count,
    MIN(CASE WHEN status = 'new' THEN created_at END) OVER (PARTITION BY email) AS waiting_since,
    MAX(channel = 'site-contact') OVER (PARTITION BY email) AS has_form,
    MAX(channel = 'email') OVER (PARTITION BY email) AS has_email
  FROM inquiries i ${scope}
), latest AS (
  SELECT *, CASE WHEN new_count > 0 THEN 'new' ELSE status END AS conversation_status FROM ranked WHERE rn = 1
)`;

const toConversation = (row: Row): Conversation => ({
  email: String(row.email),
  name: String(row.name),
  status: row.conversation_status as InquiryStatus,
  topic: String(row.topic),
  preview: String(row.message).replace(/\s+/g, " ").slice(0, 160),
  lastAt: String(row.created_at),
  waitingSince: row.waiting_since ? String(row.waiting_since) : null,
  messageCount: Number(row.message_count),
  newCount: Number(row.new_count),
  channels: CHANNELS.filter((channel) => (channel === "email" ? row.has_email : row.has_form)) as Channel[],
  nextAction: String(row.next_action),
  latestId: String(row.id),
});

/** Messenger owner API; see the module comment for routes. */
export async function messengerOwnerRequest(request: Request, env: MessengerEnv, now = new Date()): Promise<Response> {
  if (!isOwner(request)) {
    return ownerJson({ error: "Only the portfolio owner can read messages." }, request.headers.get("oai-authenticated-user-id") ? 403 : 401);
  }
  const db = env.INQUIRIES_DB;
  if (!db) return ownerJson({ error: "The message database is not set up yet. See docs/owner-inbox.md.", setup: true }, 503);
  const url = new URL(request.url);
  const path = url.pathname.slice(OWNER_MESSENGER_API.length);

  if (path === "" || path === "/") {
    if (request.method !== "GET") return ownerJson({ error: "Method not allowed." }, 405);
    return listConversations(db, url.searchParams);
  }
  if (path !== "/thread" && path !== "/thread/reply-opened") return ownerJson({ error: "Not found." }, 404);
  const email = conversationKey(url.searchParams.get("email"));
  if (!email) return ownerJson({ error: "Not found." }, 404);
  const messages = (await db.prepare("SELECT * FROM inquiries WHERE email = ? ORDER BY created_at, id").bind(email).all<Row>()).results;
  if (!messages.length) return ownerJson({ error: "That conversation no longer exists." }, 404);

  if (request.method === "GET" && path === "/thread") {
    const events = (await db.prepare(`SELECT e.id, e.inquiry_id, e.at, e.kind, e.detail FROM inquiry_events e
      JOIN inquiries i ON i.id = e.inquiry_id WHERE i.email = ? ORDER BY e.at, e.id`).bind(email).all<Row>()).results;
    return ownerJson(threadBody(email, messages, events));
  }

  if (request.headers.get("Origin") !== url.origin) return ownerJson({ error: "Please make changes from this website." }, 403);
  const at = now.toISOString();
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;

  if (request.method === "PATCH" && path === "/thread") {
    const status = body?.status;
    if (!(INQUIRY_STATUSES as readonly unknown[]).includes(status)) return ownerJson({ error: "Choose a valid status." }, 422);
    const changed = messages.filter((row) => row.status !== status);
    if (changed.length) {
      await db.batch(changed.flatMap((row) => [
        db.prepare("UPDATE inquiries SET status = ?, status_changed_at = ?, updated_at = ? WHERE id = ?").bind(status, at, at, row.id),
        db.prepare("INSERT INTO inquiry_events (inquiry_id, at, kind, detail) VALUES (?, ?, 'status', ?)")
          .bind(row.id, at, `${row.status} → ${status} (whole conversation)`),
      ]));
    }
    return ownerJson({ updated: changed.length, status, label: STATUS_LABELS[status as InquiryStatus] });
  }

  if (request.method === "POST" && path === "/thread/reply-opened") {
    const kind = body?.kind;
    if (kind !== "plain" && kind !== "template") return ownerJson({ error: "Choose plain or template." }, 422);
    const latest = messages[messages.length - 1]!;
    await db.prepare("INSERT INTO inquiry_events (inquiry_id, at, kind, detail) VALUES (?, ?, 'reply-opened', ?)")
      .bind(latest.id, at, REPLY_KINDS[kind as ReplyKind]).run();
    return ownerJson({ recorded: true });
  }
  return ownerJson({ error: "Method not allowed." }, 405);
}

/** The conversation list, filtered and paged. */
async function listConversations(db: D1Database, params: URLSearchParams): Promise<Response> {
  const status = params.get("status") ?? "";
  const channel = params.get("channel") ?? "";
  const q = (params.get("q") ?? "").trim().slice(0, LIMITS.search);
  const scope: string[] = [];
  const scopeArgs: unknown[] = [];
  if ((CHANNELS as readonly string[]).includes(channel)) {
    scope.push("email IN (SELECT email FROM inquiries WHERE channel = ?)");
    scopeArgs.push(channel);
  }
  if (q) {
    // A sender appears when any of their messages matches.
    const like = likePattern(q);
    scope.push(`email IN (SELECT email FROM inquiries WHERE name LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\'
      OR topic LIKE ? ESCAPE '\\' OR message LIKE ? ESCAPE '\\' OR next_action LIKE ? ESCAPE '\\')`);
    scopeArgs.push(like, like, like, like, like);
  }
  const where: string[] = [];
  const args: unknown[] = [];
  if ((INQUIRY_STATUSES as readonly string[]).includes(status)) { where.push("conversation_status = ?"); args.push(status); }
  else if (status !== "all") where.push("conversation_status <> 'spam'");
  const before = parseCursor(params.get("before"));
  if (before) { where.push("(created_at < ? OR (created_at = ? AND id < ?))"); args.push(before.at, before.at, before.id); }

  const cte = CONVERSATIONS_SQL(scope.length ? `WHERE ${scope.join(" AND ")}` : "");
  const sql = `${cte} SELECT * FROM latest ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY created_at DESC, id DESC LIMIT ${CONVERSATION_PAGE_SIZE + 1}`;
  const { results } = await db.prepare(sql).bind(...scopeArgs, ...args).all<Row>();
  const page = results.slice(0, CONVERSATION_PAGE_SIZE).map(toConversation);
  const last = page[page.length - 1];
  const counts = await db.prepare(`${CONVERSATIONS_SQL("")} SELECT conversation_status AS status, COUNT(*) AS n FROM latest GROUP BY conversation_status`)
    .all<{ status: string; n: number }>();
  return ownerJson({
    conversations: page,
    nextCursor: results.length > CONVERSATION_PAGE_SIZE && last ? `${last.lastAt}|${last.latestId}` : null,
    counts: Object.fromEntries(counts.results.map((row) => [row.status, Number(row.n)])),
  });
}

/** One conversation: header facts, messages oldest first, and their events. */
function threadBody(email: string, messages: Row[], events: Row[]) {
  const latest = messages[messages.length - 1]!;
  const statuses = messages.map((row) => row.status as InquiryStatus);
  return {
    conversation: {
      email,
      name: String(latest.name),
      status: statuses.includes("new") ? "new" : statuses[statuses.length - 1],
      topic: String(latest.topic),
      latestId: String(latest.id),
      messageCount: messages.length,
    },
    messages: messages.map((row) => ({
      id: String(row.id), createdAt: String(row.created_at), channel: String(row.channel), topic: String(row.topic),
      message: String(row.message), status: row.status as InquiryStatus, nextAction: String(row.next_action),
      consentAt: String(row.consent_at), consentVersion: String(row.consent_version),
    })),
    events: events.map((row): TimelineEvent => ({ id: Number(row.id), inquiryId: String(row.inquiry_id), at: String(row.at), kind: String(row.kind), detail: String(row.detail) })),
  };
}

/** The parts of Cloudflare's `ForwardableEmailMessage` the handler uses. */
export interface InboundMessage {
  from: string;
  rawSize: number;
  raw: ReadableStream<Uint8Array>;
  headers: Headers;
  forward(to: string): Promise<unknown>;
}

/** What the handler did with one email; logged, never returned to the sender. */
export type EmailOutcome = { stored: boolean; forwarded: boolean; reason?: string };

/** SHA-256 of the salted sender address; the rate limit never keeps the address itself. */
async function senderHash(salt: string, sender: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt}:email:${sender}`));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Email Routing handler. Order matters:
 * 1. Forward to `MESSENGER_FORWARD_TO` first, so the owner's mailbox never
 *    depends on parsing or storage succeeding.
 * 2. Parse (`parse` is injectable for tests), then skip auto-replies, bounces,
 *    list mail, and mail without a valid sender.
 * 3. Reserve a per-sender rate slot (`EMAIL_RATE_LIMIT`) in one statement.
 * 4. Store the message as channel `email`, ignoring a repeat `Message-ID`.
 * Mail is never rejected: a skipped email still reached the forward address.
 */
export async function receiveMessengerEmail(
  message: InboundMessage, env: MessengerEnv, now = new Date(),
  parse: (raw: ReadableStream<Uint8Array>) => Promise<ParsedEmail> = (raw) => PostalMime.parse(raw) as Promise<ParsedEmail>,
): Promise<EmailOutcome> {
  const forwardTo = env.MESSENGER_FORWARD_TO?.trim();
  let forwarded = false;
  if (forwardTo) {
    try { await message.forward(forwardTo); forwarded = true; }
    catch (error) { console.error("Messenger: forwarding failed", error instanceof Error ? error.message : error); }
  }
  const db = env.INQUIRIES_DB;
  if (!db) return { stored: false, forwarded, reason: "no-database" };

  const parsed: ParsedEmail = message.rawSize > MAX_EMAIL_BYTES
    ? {
      // Too large to parse in a Worker: keep the headers and point to the mailbox.
      headers: [...message.headers].map(([key, value]) => ({ key: key.toLowerCase(), value })),
      subject: message.headers.get("subject") ?? "",
      messageId: message.headers.get("message-id") ?? "",
      text: "This email was too large to store here. Open it in your mailbox.",
    }
    : await parse(message.raw);
  const inbound = inboundEmailRecord(parsed, message.from);
  if (!inbound.ok) return { stored: false, forwarded, reason: inbound.reason };
  const { name, email, topic, message: text, sourceRef } = inbound.record;
  const at = now.toISOString();

  const key = await senderHash(env.INQUIRY_HASH_SALT ?? "", email);
  const since = new Date(now.getTime() - EMAIL_RATE_LIMIT.windowHours * 3_600_000).toISOString();
  const slot = await db.prepare(`INSERT INTO inquiry_rate (key_hash, at)
      SELECT ?, ? WHERE (SELECT COUNT(*) FROM inquiry_rate WHERE key_hash = ? AND at > ?) < ?
      RETURNING rowid AS slot`).bind(key, at, key, since, EMAIL_RATE_LIMIT.max).first<{ slot: number }>();
  if (!slot) return { stored: false, forwarded, reason: "rate-limited" };

  const id = crypto.randomUUID();
  const inserted = await db.prepare(`INSERT OR IGNORE INTO inquiries
      (id, created_at, updated_at, channel, name, email, topic, message, consent_at, consent_version, status, next_action, status_changed_at, source_ref)
      VALUES (?, ?, ?, 'email', ?, ?, ?, ?, ?, ?, 'new', '', ?, ?) RETURNING id`)
    .bind(id, at, at, name, email, topic.slice(0, SUBJECT_LIMIT), text, at, EMAIL_CONSENT, at, sourceRef).first<{ id: string }>();
  if (!inserted) {
    // Same Message-ID already stored (for example a routing retry); give the slot back.
    await db.prepare("DELETE FROM inquiry_rate WHERE rowid = ?").bind(slot.slot).run();
    return { stored: false, forwarded, reason: "duplicate" };
  }
  await db.prepare("INSERT INTO inquiry_events (inquiry_id, at, kind, detail) VALUES (?, ?, 'received', 'Email')").bind(id, at).run();
  return { stored: true, forwarded };
}

export { OWNER_MESSENGER_API };
