/**
 * Automatic conversation statuses for the Messenger (#251), so the owner can
 * scan the list and see where each conversation stands without setting
 * anything by hand:
 *
 * | Status      | Stored as | Set when                                                          |
 * | ----------- | --------- | ----------------------------------------------------------------- |
 * | New         | `new`     | They wrote and you have not opened it since. Automatic.           |
 * | Needs reply | `triaged` | You opened it and they wrote last. Automatic ({@link markOpened}). |
 * | Replied     | `replied` | You wrote last: sent from the Messenger, or found in Gmail's Sent |
 * |             |           | mail by the sync ({@link recordReply}). Automatic.                 |
 * | Closed      | `closed`  | You close it. Their next message makes it New again.              |
 * | Spam        | `spam`    | You mark it spam. Their later messages arrive as spam too.        |
 *
 * A conversation's status is `new` while any message is new, otherwise its
 * latest message's status (`conversationStatus` in messenger-content). A
 * Gmail draft is only noted in the history, because it may never be sent; the
 * status changes when the sent reply shows up.
 */
import { STATUS_LABELS, type InquiryStatus } from "./inquiry-content.ts";
import { replySubjectFor } from "./messenger-content.ts";

/** Statuses that still need you; the sync checks these for replies you sent from Gmail. */
export const OPEN_STATUSES = ["new", "triaged"] as const;
/** Longest reply body kept or sent, in characters. */
export const REPLY_LIMIT = 20_000;

/** History wording for a status change, e.g. "New → Needs reply (opened)". */
export function statusChangeDetail(from: string, to: string, why: string): string {
  const label = (status: string) => STATUS_LABELS[status as InquiryStatus] ?? status;
  return `${label(from)} → ${label(to)} (${why})`;
}

/**
 * Status for a message arriving now: `spam` when the sender's conversation is
 * spam, otherwise `new`. An SQL expression with one bound parameter (the
 * sender address) for the INSERT statements.
 */
export const INBOUND_STATUS_SQL = `COALESCE((SELECT CASE status WHEN 'spam' THEN 'spam' ELSE 'new' END
  FROM inquiries WHERE email = ? ORDER BY created_at DESC, id DESC LIMIT 1), 'new')`;

/**
 * Moves every message of `email`'s conversation whose status is in `from` to
 * `to`, and records one history line on the latest message when anything
 * changed. Returns how many messages changed.
 */
export async function moveConversation(db: D1Database, email: string, from: readonly string[], to: InquiryStatus, why: string, now: Date): Promise<number> {
  const at = now.toISOString();
  const rows = (await db.prepare("SELECT id, status FROM inquiries WHERE email = ? ORDER BY created_at, id").bind(email).all<{ id: string; status: string }>()).results;
  const latest = rows[rows.length - 1];
  const moving = rows.filter((row) => from.includes(row.status) && row.status !== to);
  if (!latest || !moving.length) return 0;
  // The conversation's status before the change: `new` while any message is new, else the latest one's.
  const before = rows.some((row) => row.status === "new") ? "new" : latest.status;
  await db.batch([
    ...moving.map((row) => db.prepare("UPDATE inquiries SET status = ?, status_changed_at = ?, updated_at = ? WHERE id = ?").bind(to, at, at, row.id)),
    db.prepare("INSERT INTO inquiry_events (inquiry_id, at, kind, detail) VALUES (?, ?, 'status', ?)").bind(latest.id, at, statusChangeDetail(before, to, why)),
  ]);
  return moving.length;
}

/** Opening a conversation: New becomes Needs reply. */
export function markOpened(db: D1Database, email: string, now: Date): Promise<number> {
  return moveConversation(db, email, ["new"], "triaged", "opened", now);
}

/**
 * A reply you sent, as stored and shown in the thread. `kind` `ack` (quick
 * reply) and `auto-ack` (sent by the sync) only acknowledge, so they leave
 * the status alone; `reply` (the default) marks the conversation Replied.
 */
export interface SentReply { subject: string; body: string; at: string; sourceRef: string | null; kind?: "reply" | "ack" | "auto-ack" }

/**
 * Stores a reply you sent on the sender's latest message and, for a real
 * reply, marks the conversation Replied when it is New or Needs reply. A
 * reply already stored (same `sourceRef`) changes nothing. Returns whether it
 * was new.
 */
export async function recordReply(db: D1Database, email: string, reply: SentReply, why: string, now: Date): Promise<boolean> {
  const latest = await db.prepare("SELECT id FROM inquiries WHERE email = ? ORDER BY created_at DESC, id DESC LIMIT 1").bind(email).first<{ id: string }>();
  if (!latest) return false;
  const kind = reply.kind ?? "reply";
  const stored = await db.prepare(`INSERT OR IGNORE INTO messenger_replies (inquiry_id, at, subject, body, source_ref, kind)
      VALUES (?, ?, ?, ?, ?, ?) RETURNING id`).bind(latest.id, reply.at, reply.subject.slice(0, 200), reply.body.slice(0, REPLY_LIMIT), reply.sourceRef, kind).first<{ id: number }>();
  if (!stored) return false;
  if (kind === "reply") await moveConversation(db, email, OPEN_STATUSES, "replied", why, now);
  return true;
}

/**
 * Whether automatic replies go out (Contact-form confirmations and the
 * 10-minute email acknowledgment): the owner's switch on
 * the Messenger page (`messenger_settings` key `auto-ack`), on until the
 * owner turns it off (owner decision, 9 Dec 2026: everyone who sends the
 * Contact form gets an email automatically). The Worker variable
 * `MESSENGER_AUTO_ACK=off` forces it off.
 */
export async function autoAckEnabled(db: D1Database, envSetting?: string): Promise<boolean> {
  if ((envSetting ?? "").trim().toLowerCase() === "off") return false;
  const row = await db.prepare("SELECT value FROM messenger_settings WHERE key = 'auto-ack'").first<{ value: string }>();
  return row?.value !== "off";
}

/** Turns the automatic acknowledgment on or off from the Messenger page. */
export async function setAutoAck(db: D1Database, on: boolean, now: Date): Promise<void> {
  await db.prepare(`INSERT INTO messenger_settings (key, value, updated_at) VALUES ('auto-ack', ?, ?)
      ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).bind(on ? "on" : "off", now.toISOString()).run();
}

/**
 * The Gmail thread a conversation's mail goes into, and the subject to send
 * with (Gmail only keeps a message in a thread when the subject matches).
 * An emailed thread replies to that email's subject. A Contact-form thread
 * was started by your first sent mail (usually the confirmation, "Thanks for
 * reaching out, …"), so it replies to that mail's subject. Null when there
 * is no thread yet.
 */
export async function conversationThread(db: D1Database, email: string): Promise<{ threadId: string; subject: string } | null> {
  const row = await db.prepare("SELECT source_thread, channel, topic FROM inquiries WHERE email = ? AND source_thread IS NOT NULL ORDER BY created_at DESC, id DESC LIMIT 1")
    .bind(email).first<{ source_thread: string; channel: string; topic: string }>();
  if (!row) return null;
  if (row.channel === "email") return { threadId: row.source_thread, subject: replySubjectFor(row.topic) };
  const first = await db.prepare(`SELECT r.subject FROM messenger_replies r JOIN inquiries i ON i.id = r.inquiry_id
      WHERE i.email = ? AND r.source_ref IS NOT NULL AND r.subject <> '' ORDER BY r.at, r.id LIMIT 1`).bind(email).first<{ subject: string }>();
  return { threadId: row.source_thread, subject: replySubjectFor(first?.subject ?? row.topic) };
}

/**
 * Gives a conversation without a Gmail thread (Contact form) the thread its
 * first sent mail started, so later replies and their answers stay in it.
 */
export async function adoptThread(db: D1Database, email: string, threadId: string): Promise<void> {
  if (!threadId) return;
  await db.prepare(`UPDATE inquiries SET source_thread = ? WHERE id = (SELECT id FROM inquiries WHERE email = ? ORDER BY created_at DESC, id DESC LIMIT 1)
      AND NOT EXISTS (SELECT 1 FROM inquiries WHERE email = ? AND source_thread IS NOT NULL)`).bind(threadId, email, email).run();
}
