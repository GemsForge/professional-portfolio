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
 * - `PATCH /api/owner/messenger/thread?email=`               `{ status }` for the whole conversation (your override)
 * - `POST  /api/owner/messenger/thread/opened?email=`        you opened it: New becomes Needs reply
 * - `POST  /api/owner/messenger/thread/reply-opened?email=`  `{ kind: "plain" | "template" }` records a Gmail handoff
 * - `POST  /api/owner/messenger/send`                        `{ to, subject, text, ack? }` sends a reply from your
 *   Gmail, in the reply design (lib/messenger-reply-template.ts), to an existing conversation. A reply marks it
 *   Replied; `ack: true` (quick reply) only acknowledges. 503 until Gmail is connected
 * - `PUT   /api/owner/messenger/settings`                    `{ autoAck: boolean }` the automatic acknowledgment switch;
 *   the list response carries `settings.autoAck`
 * - `POST  /api/owner/messenger/draft`                       `{ to, fields }` renders the "What I need from you"
 *   template on the server and saves it as a Gmail draft (never sends); 503 until Gmail is connected
 *
 * Automatic statuses (New, Needs reply, Replied) are in `lib/messenger-status.ts`.
 *
 * Single-message changes (status, next action, notes, delete) keep using the
 * #167 routes under `/api/owner/inquiries/<id>`. The Gmail channel that feeds
 * the Messenger is `lib/messenger-gmail.ts`.
 */
import { INQUIRY_STATUSES, LIMITS, STATUS_LABELS, type InquiryStatus } from "./inquiry-content.ts";
import type { InquiryEnv } from "./inquiry-server.ts";
import {
  CHANNELS, CONVERSATION_PAGE_SIZE, OWNER_MESSENGER_API, REPLY_KINDS,
  conversationKey, type Channel, type Conversation, type ReplyKind, type TimelineEvent, type TimelineReply,
} from "./messenger-content.ts";
import { DEFAULT_EMAIL_FIELDS, renderEmailHtml, renderEmailText, validateEmailFields, type EmailFields } from "./email-templates.ts";
import { GMAIL_NOT_SET, createGmailDraft, messengerGmailConfigured, sendGmailMessage, type MessengerGmailEnv } from "./messenger-gmail.ts";
import { REPLY_LIMIT, adoptThread, autoAckEnabled, conversationThread, markOpened, moveConversation, recordReply, setAutoAck } from "./messenger-status.ts";
import type { Fetcher } from "./owner-dashboard-sources.ts";
import { isOwner } from "./media-server.ts";

/** Messenger settings: the #167 inbox ones plus the Messenger's Gmail grant. */
export type MessengerEnv = InquiryEnv & MessengerGmailEnv;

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
    MIN(CASE WHEN status IN ('new', 'triaged') THEN created_at END) OVER (PARTITION BY email) AS waiting_since,
    MAX(channel = 'site-contact') OVER (PARTITION BY email) AS has_form,
    MAX(channel = 'email') OVER (PARTITION BY email) AS has_email
  FROM inquiries i ${scope}
), latest AS (
  SELECT *, CASE WHEN new_count > 0 THEN 'new' ELSE status END AS conversation_status FROM ranked WHERE rn = 1
)`;

/**
 * Open conversations for the owner dashboard's Leads panel (#269): how many
 * have an unread message (`new`), how many are marked "Needs reply"
 * (`triaged`), the oldest unanswered message, and the three latest. Spam,
 * replied and closed conversations are left out. Read-only.
 *
 * @param db - The inquiries database.
 * @returns Counts and the latest three open conversations (name, topic, time, status).
 */
export async function openConversations(db: D1Database): Promise<{ newCount: number; waitingCount: number; waitingSince: string | null; conversations: { name: string; topic: string; at: string; status: InquiryStatus }[] }> {
  const { results } = await db.prepare(`${CONVERSATIONS_SQL("")} SELECT name, topic, created_at, conversation_status, waiting_since FROM latest
    WHERE conversation_status IN ('new', 'triaged') ORDER BY created_at DESC, id DESC LIMIT 500`).all<Row>();
  const waiting = results.map((row) => (row.waiting_since ? String(row.waiting_since) : "")).filter(Boolean).sort();
  return {
    newCount: results.filter((row) => row.conversation_status === "new").length,
    waitingCount: results.filter((row) => row.conversation_status === "triaged").length,
    waitingSince: waiting[0] ?? null,
    conversations: results.slice(0, 3).map((row) => ({ name: String(row.name), topic: String(row.topic), at: String(row.created_at), status: row.conversation_status as InquiryStatus })),
  };
}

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
export async function messengerOwnerRequest(request: Request, env: MessengerEnv, now = new Date(), fetcher: Fetcher = (...args) => fetch(...args)): Promise<Response> {
  if (!isOwner(request)) {
    return ownerJson({ error: "Only the portfolio owner can read messages." }, request.headers.get("oai-authenticated-user-id") ? 403 : 401);
  }
  const db = env.INQUIRIES_DB;
  if (!db) return ownerJson({ error: "The message database is not set up yet. See docs/owner-inbox.md.", setup: true }, 503);
  const url = new URL(request.url);
  const path = url.pathname.slice(OWNER_MESSENGER_API.length);

  if (path === "" || path === "/") {
    if (request.method !== "GET") return ownerJson({ error: "Method not allowed." }, 405);
    return listConversations(db, url.searchParams, env);
  }
  if (path === "/settings") {
    if (request.method !== "PUT") return ownerJson({ error: "Method not allowed." }, 405);
    if (request.headers.get("Origin") !== url.origin) return ownerJson({ error: "Please make changes from this website." }, 403);
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    if (typeof body?.autoAck !== "boolean") return ownerJson({ error: "Send autoAck as true or false." }, 422);
    await setAutoAck(db, body.autoAck, now);
    return ownerJson({ settings: { autoAck: await autoAckEnabled(db, env.MESSENGER_AUTO_ACK) } });
  }
  if (path === "/draft") return saveDraft(request, env, db, url, now, fetcher);
  if (path === "/send") return sendReply(request, env, db, url, now, fetcher);
  if (path !== "/thread" && path !== "/thread/reply-opened" && path !== "/thread/opened") return ownerJson({ error: "Not found." }, 404);
  const email = conversationKey(url.searchParams.get("email"));
  if (!email) return ownerJson({ error: "Not found." }, 404);
  const messages = (await db.prepare("SELECT * FROM inquiries WHERE email = ? ORDER BY created_at, id").bind(email).all<Row>()).results;
  if (!messages.length) return ownerJson({ error: "That conversation no longer exists." }, 404);

  if (request.method === "GET" && path === "/thread") {
    const events = (await db.prepare(`SELECT e.id, e.inquiry_id, e.at, e.kind, e.detail FROM inquiry_events e
      JOIN inquiries i ON i.id = e.inquiry_id WHERE i.email = ? ORDER BY e.at, e.id`).bind(email).all<Row>()).results;
    const replies = (await db.prepare(`SELECT r.id, r.inquiry_id, r.at, r.subject, r.body, r.kind FROM messenger_replies r
      JOIN inquiries i ON i.id = r.inquiry_id WHERE i.email = ? ORDER BY r.at, r.id`).bind(email).all<Row>()).results;
    const thread = await conversationThread(db, email);
    return ownerJson(threadBody(email, messages, events, replies, thread?.subject ?? null));
  }

  if (request.headers.get("Origin") !== url.origin) return ownerJson({ error: "Please make changes from this website." }, 403);
  const at = now.toISOString();
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;

  if (request.method === "PATCH" && path === "/thread") {
    const status = body?.status;
    if (!(INQUIRY_STATUSES as readonly unknown[]).includes(status)) return ownerJson({ error: "Choose a valid status." }, 422);
    const updated = await moveConversation(db, email, messages.map((row) => String(row.status)), status as InquiryStatus, "set by you", now);
    return ownerJson({ updated, status, label: STATUS_LABELS[status as InquiryStatus] });
  }

  if (request.method === "POST" && path === "/thread/opened") {
    return ownerJson({ updated: await markOpened(db, email, now) });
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
async function listConversations(db: D1Database, params: URLSearchParams, env: MessengerEnv): Promise<Response> {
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
    settings: { autoAck: await autoAckEnabled(db, env.MESSENGER_AUTO_ACK) },
  });
}

/**
 * One conversation: header facts, messages oldest first, their events, and
 * your sent replies. `replySubject` is the subject that keeps a reply in the
 * conversation's Gmail thread (see conversationThread), or null with no thread yet.
 */
function threadBody(email: string, messages: Row[], events: Row[], replies: Row[], replySubject: string | null) {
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
      replySubject,
    },
    messages: messages.map((row) => ({
      id: String(row.id), createdAt: String(row.created_at), channel: String(row.channel), topic: String(row.topic),
      message: String(row.message), status: row.status as InquiryStatus, nextAction: String(row.next_action),
      consentAt: String(row.consent_at), consentVersion: String(row.consent_version),
    })),
    events: events.map((row): TimelineEvent => ({ id: Number(row.id), inquiryId: String(row.inquiry_id), at: String(row.at), kind: String(row.kind), detail: String(row.detail) })),
    replies: replies.map((row): TimelineReply => ({ id: Number(row.id), inquiryId: String(row.inquiry_id), at: String(row.at), subject: String(row.subject), body: String(row.body), kind: String(row.kind) })),
  };
}

/**
 * Reads a Templates form body. Every `EmailFields` key must be present with
 * the default's type; anything else is refused, so the server renders only
 * what the template allows.
 */
function emailFields(input: unknown): EmailFields | null {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return null;
  const record = input as Record<string, unknown>;
  const fields = { ...DEFAULT_EMAIL_FIELDS };
  for (const key of Object.keys(DEFAULT_EMAIL_FIELDS) as (keyof EmailFields)[]) {
    if (typeof record[key] !== typeof DEFAULT_EMAIL_FIELDS[key]) return null;
    (fields as Record<string, unknown>)[key] = record[key];
  }
  return fields;
}

/**
 * Saves the template as a Gmail draft to `to`. The server renders the HTML
 * and text from validated fields (never client HTML), joins the sender's
 * Gmail thread when their latest Gmail message is known, and records the
 * handoff on the conversation when one exists.
 */
async function saveDraft(request: Request, env: MessengerEnv, db: D1Database, url: URL, now: Date, fetcher: Fetcher): Promise<Response> {
  if (request.method !== "POST") return ownerJson({ error: "Method not allowed." }, 405);
  if (request.headers.get("Origin") !== url.origin) return ownerJson({ error: "Please make changes from this website." }, 403);
  if (!messengerGmailConfigured(env)) return ownerJson({ error: GMAIL_NOT_SET, setup: true }, 503);
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const to = conversationKey(typeof body?.to === "string" ? body.to : null);
  const fields = emailFields(body?.fields);
  if (!to || !fields) return ownerJson({ error: "Send an address and the template fields." }, 422);
  const errors = validateEmailFields(fields);
  if (errors.length) return ownerJson({ error: `Fix ${errors.length === 1 ? "1 field" : `${errors.length} fields`} before saving a draft.`, errors }, 422);
  const latest = await db.prepare("SELECT id, source_thread FROM inquiries WHERE email = ? ORDER BY created_at DESC, id DESC LIMIT 1").bind(to).first<{ id: string; source_thread: string | null }>();
  const thread = await db.prepare("SELECT source_thread FROM inquiries WHERE email = ? AND source_thread IS NOT NULL ORDER BY created_at DESC, id DESC LIMIT 1").bind(to).first<{ source_thread: string }>();
  const draft = await createGmailDraft(env, { to, subject: fields.subject.trim(), text: renderEmailText(fields), html: renderEmailHtml(fields), threadId: thread?.source_thread ?? null }, fetcher);
  if (latest) {
    await db.prepare("INSERT INTO inquiry_events (inquiry_id, at, kind, detail) VALUES (?, ?, 'reply-opened', ?)").bind(latest.id, now.toISOString(), REPLY_KINDS.draft).run();
  }
  return ownerJson({ saved: true, openUrl: draft.openUrl });
}

/**
 * Sends a plain-text reply typed in the Messenger from the owner's Gmail.
 * Only to an address that already has a conversation, so the owner session
 * cannot be used to mail strangers. Joins the sender's latest Gmail thread
 * when known, stores the reply in the thread, and marks the conversation
 * Replied. A Contact-form conversation adopts the Gmail thread its first
 * reply starts, so it stays one thread from then on.
 */
async function sendReply(request: Request, env: MessengerEnv, db: D1Database, url: URL, now: Date, fetcher: Fetcher): Promise<Response> {
  if (request.method !== "POST") return ownerJson({ error: "Method not allowed." }, 405);
  if (request.headers.get("Origin") !== url.origin) return ownerJson({ error: "Please make changes from this website." }, 403);
  if (!messengerGmailConfigured(env)) return ownerJson({ error: GMAIL_NOT_SET, setup: true }, 503);
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const to = conversationKey(typeof body?.to === "string" ? body.to : null);
  const subject = typeof body?.subject === "string" ? body.subject.replace(/[\r\n]+/g, " ").trim() : "";
  const text = typeof body?.text === "string" ? body.text.replace(/\s+$/, "") : "";
  if (!to || !subject || !text.trim()) return ownerJson({ error: "Write a subject and a message first." }, 422);
  if (subject.length > 200 || text.length > REPLY_LIMIT) return ownerJson({ error: "That reply is too long." }, 422);
  const thread = await db.prepare("SELECT source_thread FROM inquiries WHERE email = ? AND source_thread IS NOT NULL ORDER BY created_at DESC, id DESC LIMIT 1").bind(to).first<{ source_thread: string }>();
  if (!(await db.prepare("SELECT 1 FROM inquiries WHERE email = ? LIMIT 1").bind(to).first())) return ownerJson({ error: "That conversation no longer exists." }, 404);
  const ack = body?.ack === true;
  let sent: { id: string; threadId: string; branded: boolean };
  try {
    sent = await sendGmailMessage(env, { to, subject, text, threadId: thread?.source_thread ?? null }, fetcher);
  } catch (error) {
    return ownerJson({ error: `Gmail did not send it: ${error instanceof Error ? error.message : "unknown error"}. Nothing was sent.` }, 502);
  }
  await recordReply(db, to, { subject, body: text, at: now.toISOString(), sourceRef: sent.id ? `gmail:${sent.id}` : null, kind: ack ? "ack" : "reply" }, "sent from the Messenger", now);
  // A Contact-form conversation has no Gmail thread until your first reply
  // starts one; keeping it means every later reply, and their answers, stay in that thread.
  if (!thread) await adoptThread(db, to, sent.threadId);
  return ownerJson({ sent: true, branded: sent.branded });
}

export { OWNER_MESSENGER_API };
