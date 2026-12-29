/**
 * The Studio's storage for the shared messenger (`@gemsforge/messenger`, #543):
 * reads and writes the `INQUIRIES_DB` tables that #167 and #251 created, so no
 * message moved when the screens did. Grouping, statuses and search live in
 * the package; this file only maps rows.
 *
 * | Package        | Table                                                                  |
 * | -------------- | ---------------------------------------------------------------------- |
 * | Message        | `inquiries`; Needs reply is stored as `triaged`                         |
 * | Reply          | `messenger_replies`                                                    |
 * | Note, history  | `inquiry_events`; a saved draft is `reply-opened`, `received` is hidden |
 * | Template       | `messenger_templates`                                                  |
 *
 * `storeTests` and `templateStoreTests` from `@gemsforge/messenger/testing`
 * check both stores (tests/messenger-store.test.mjs).
 */
import type { EventKind, MessengerStore, NewTemplate, ReplyKind, Status, StoredEvent, StoredMessage, StoredReply, StoredTemplate, TemplateFormat, TemplateStatus, TemplateStore } from "@gemsforge/messenger";
import { EMAIL_CONSENT } from "./messenger-content.ts";

type Row = Record<string, unknown>;

/** D1 allows 100 bound values per statement; this leaves room for the others in it. */
const MAX_IDS = 90;
const chunks = (ids: readonly string[]): string[][] => Array.from({ length: Math.ceil(ids.length / MAX_IDS) }, (_, i) => ids.slice(i * MAX_IDS, (i + 1) * MAX_IDS));
const marks = (ids: readonly string[]) => ids.map(() => "?").join(",");

/** `waiting` was retired in migration 0003 (it meant Replied); a rolled-back Worker could still write it. */
const FROM_TABLE: Record<string, Status> = { triaged: "needs-reply", waiting: "replied" };
const toTable = (status: Status) => (status === "needs-reply" ? "triaged" : status);

/**
 * Status for a Contact form message arriving now: `spam` when the sender's
 * conversation is spam (in the trash too), otherwise `new`. An SQL expression
 * with one bound parameter, the sender address. The package applies the same
 * rule to email.
 */
export const INBOUND_STATUS_SQL = `COALESCE((SELECT CASE status WHEN 'spam' THEN 'spam' ELSE 'new' END
  FROM inquiries WHERE email = ? ORDER BY created_at DESC, id DESC LIMIT 1), 'new')`;

/**
 * The conversation's Gmail thread. A Contact form message has none until the
 * first email to that person starts one; `insertReply` then keeps it on the
 * form message. What is in the trash counts only when nothing else has one.
 */
const THREAD_SQL = (email: string) => `(SELECT t.source_thread FROM inquiries t WHERE t.email = ${email} AND t.source_thread IS NOT NULL
  ORDER BY t.deleted_at IS NOT NULL, t.created_at DESC, t.id DESC LIMIT 1)`;

/** The Gmail thread of the conversation with `email`, or null when there is none yet. A conversation in the trash is over: the next message starts anew. */
export async function threadOf(db: D1Database, email: string): Promise<string | null> {
  return (await db.prepare(`SELECT source_thread AS thread FROM inquiries WHERE email = ? AND source_thread IS NOT NULL AND deleted_at IS NULL
    ORDER BY created_at DESC, id DESC LIMIT 1`).bind(email).first<{ thread: string | null }>())?.thread ?? null;
}

const toMessage = (row: Row): StoredMessage => ({
  id: String(row.id),
  at: String(row.created_at),
  name: String(row.name),
  email: String(row.email),
  phone: null,
  topic: String(row.topic),
  text: String(row.message),
  channel: String(row.channel),
  status: FROM_TABLE[String(row.status)] ?? (row.status as Status),
  nextAction: String(row.next_action),
  deletedAt: row.deleted_at ? String(row.deleted_at) : null,
  // A form message never came by email. Its thread belongs to the replies, whose subject keeps the thread together.
  threadRef: row.channel === "site-contact" || !row.source_thread ? null : String(row.source_thread),
});

const toReply = (row: Row): StoredReply => ({
  id: String(row.id), messageId: String(row.inquiry_id), at: String(row.at), kind: row.kind as ReplyKind,
  to: String(row.email), subject: String(row.subject), text: String(row.body),
  threadRef: row.subject && row.thread ? String(row.thread) : null,
});

/** History from before #543 describes a draft in words instead of its link, so it shows as a plain line. */
const toEvent = (row: Row): StoredEvent => {
  const text = String(row.detail);
  const kind: EventKind = row.kind !== "reply-opened" ? row.kind as EventKind : /^https:/i.test(text) || !text ? "draft" : "status";
  return { id: String(row.id), messageId: String(row.inquiry_id), at: String(row.at), kind, text };
};

/** The messenger's store on the owner inbox database. */
export function createMessengerStore(db: D1Database): MessengerStore {
  const trashSql = (trashed: boolean) => `deleted_at IS ${trashed ? "NOT NULL" : "NULL"}`;
  /** Runs one statement per group of ids, all or nothing. */
  const forIds = async (ids: string[], statement: (group: string[]) => D1PreparedStatement[]) => {
    const statements = chunks(ids).flatMap(statement);
    if (statements.length) await db.batch(statements);
  };
  const readIds = async (ids: string[], sql: (list: string) => string): Promise<Row[]> => {
    const parts = await Promise.all(chunks(ids).map((group) => db.prepare(sql(marks(group))).bind(...group).all<Row>()));
    return parts.flatMap((part) => part.results);
  };

  return {
    async listMessages({ trashed, limit, deletedBefore }) {
      const { results } = await db.prepare(`SELECT * FROM inquiries WHERE ${trashSql(trashed)}${deletedBefore ? " AND deleted_at < ?" : ""}
        ORDER BY created_at DESC, id DESC LIMIT ?`).bind(...(deletedBefore ? [deletedBefore] : []), limit).all<Row>();
      return results.map(toMessage);
    },
    async findMessages(contact, { trashed }) {
      if (contact.by === "phone") return [];
      const { results } = await db.prepare(`SELECT * FROM inquiries WHERE ${contact.by === "email" ? "email" : "id"} = ? AND ${trashSql(trashed)}
        ORDER BY created_at, id`).bind(contact.value).all<Row>();
      return results.map(toMessage);
    },
    async latestReplies({ trashed }) {
      const { results } = await db.prepare(`SELECT r.inquiry_id, MAX(r.at) AS at FROM messenger_replies r JOIN inquiries i ON i.id = r.inquiry_id
        WHERE i.${trashSql(trashed)} GROUP BY r.inquiry_id`).all<Row>();
      return results.map((row) => ({ messageId: String(row.inquiry_id), at: String(row.at) }));
    },
    async listReplies(ids) {
      return (await readIds(ids, (list) => `SELECT r.*, i.email, ${THREAD_SQL("i.email")} AS thread FROM messenger_replies r
        JOIN inquiries i ON i.id = r.inquiry_id WHERE r.inquiry_id IN (${list}) ORDER BY r.at, r.id`)).map(toReply);
    },
    async listEvents(ids) {
      return (await readIds(ids, (list) => `SELECT * FROM inquiry_events WHERE inquiry_id IN (${list}) AND kind <> 'received' ORDER BY at, id`)).map(toEvent);
    },
    async insertMessage(message) {
      const email = message.email?.trim().toLowerCase();
      // Every sender here has an address: the form asks for one, and email comes from one.
      if (!email) throw new Error("Messenger: a message needs an email address.");
      const now = new Date().toISOString();
      const row = await db.prepare(`INSERT INTO inquiries
          (id, created_at, updated_at, channel, name, email, topic, message, consent_at, consent_version, status, next_action, status_changed_at, source_ref, source_thread)
          SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?
          WHERE NOT EXISTS (SELECT 1 FROM messenger_forgotten WHERE kind = 'message' AND source_ref = ?)
          ON CONFLICT (source_ref) WHERE source_ref IS NOT NULL DO NOTHING RETURNING *`)
        .bind(crypto.randomUUID(), message.at, now, message.channel, message.name, email, message.topic, message.text, now, EMAIL_CONSENT, toTable(message.status), now, message.sourceRef, message.threadRef, message.sourceRef).first<Row>();
      if (!row) return null;
      await db.prepare("INSERT INTO inquiry_events (inquiry_id, at, kind, detail) VALUES (?, ?, 'received', ?)").bind(row.id, now, message.channel === "email" ? "Email (Gmail)" : message.channel).run();
      return toMessage(row);
    },
    async insertReply(reply) {
      const row = await db.prepare(`INSERT INTO messenger_replies (inquiry_id, at, subject, body, kind, source_ref) SELECT ?, ?, ?, ?, ?, ?
          WHERE NOT EXISTS (SELECT 1 FROM messenger_forgotten WHERE kind = 'reply' AND source_ref = ?)
          ON CONFLICT (source_ref) WHERE source_ref IS NOT NULL DO NOTHING RETURNING id`)
        .bind(reply.messageId, reply.at, reply.subject, reply.text, reply.kind, reply.sourceRef, reply.sourceRef).first<{ id: number }>();
      if (!row) return null;
      // The first email to a Contact form sender starts the thread, and later ones must join it.
      if (reply.threadRef) {
        await db.prepare(`UPDATE inquiries SET source_thread = ? WHERE id = ?
          AND NOT EXISTS (SELECT 1 FROM inquiries o WHERE o.email = inquiries.email AND o.source_thread IS NOT NULL AND o.deleted_at IS NULL)`).bind(reply.threadRef, reply.messageId).run();
      }
      const { messageId, at, kind, to, subject, text, threadRef } = reply;
      return { id: String(row.id), messageId, at, kind, to, subject, text, threadRef };
    },
    async insertEvent(event) {
      const row = await db.prepare("INSERT INTO inquiry_events (inquiry_id, at, kind, detail) VALUES (?, ?, ?, ?) RETURNING id")
        .bind(event.messageId, event.at, event.kind === "draft" ? "reply-opened" : event.kind, event.text).first<{ id: number }>();
      return { ...event, id: String(row!.id) };
    },
    async setStatus(ids, status) {
      const at = new Date().toISOString();
      // `status_changed_at` starts the #167 retention, so it moves only when the status does.
      await forIds(ids, (group) => [db.prepare(`UPDATE inquiries SET status = ?, status_changed_at = ?, updated_at = ? WHERE status <> ? AND id IN (${marks(group)})`)
        .bind(toTable(status), at, at, toTable(status), ...group)]);
    },
    async setNextAction(ids, text) {
      await forIds(ids, (group) => [db.prepare(`UPDATE inquiries SET next_action = ?, updated_at = ? WHERE id IN (${marks(group)})`).bind(text, new Date().toISOString(), ...group)]);
    },
    async setDeleted(ids, at) {
      await forIds(ids, (group) => [db.prepare(`UPDATE inquiries SET deleted_at = ?, updated_at = ? WHERE id IN (${marks(group)})`).bind(at, new Date().toISOString(), ...group)]);
    },
    async moveHistory(fromIds, toId) {
      await forIds(fromIds, (group) => [
        db.prepare(`UPDATE messenger_replies SET inquiry_id = ? WHERE inquiry_id IN (${marks(group)})`).bind(toId, ...group),
        // When a message was received stays with that message.
        db.prepare(`UPDATE inquiry_events SET inquiry_id = ? WHERE kind <> 'received' AND inquiry_id IN (${marks(group)})`).bind(toId, ...group),
        // The thread the replies are in goes with them, so it outlives the message it was kept on. Without replies, the next email starts one.
        db.prepare(`UPDATE inquiries SET source_thread = (SELECT source_thread FROM inquiries WHERE source_thread IS NOT NULL AND id IN (${marks(group)}) ORDER BY created_at DESC, id DESC LIMIT 1)
          WHERE id = ? AND channel = 'site-contact' AND source_thread IS NULL AND EXISTS (SELECT 1 FROM messenger_replies r WHERE r.inquiry_id = inquiries.id)`).bind(...group, toId),
      ]);
    },
    async deleteMessages(ids) {
      await forIds(ids, (group) => [
        db.prepare(`INSERT OR IGNORE INTO messenger_forgotten (kind, source_ref) SELECT 'message', source_ref FROM inquiries WHERE source_ref IS NOT NULL AND id IN (${marks(group)})`).bind(...group),
        db.prepare(`INSERT OR IGNORE INTO messenger_forgotten (kind, source_ref) SELECT 'reply', source_ref FROM messenger_replies WHERE source_ref IS NOT NULL AND inquiry_id IN (${marks(group)})`).bind(...group),
        db.prepare(`DELETE FROM inquiry_events WHERE inquiry_id IN (${marks(group)})`).bind(...group),
        db.prepare(`DELETE FROM messenger_replies WHERE inquiry_id IN (${marks(group)})`).bind(...group),
        db.prepare(`DELETE FROM inquiries WHERE id IN (${marks(group)})`).bind(...group),
      ]);
    },
  };
}

const toTemplate = (row: Row): StoredTemplate => ({
  id: String(row.id), name: String(row.name), subject: String(row.subject), body: String(row.body),
  format: row.format as TemplateFormat, status: row.status as TemplateStatus, updatedAt: String(row.updated_at),
});
/** The columns a template change may set; names in SQL come only from here. */
const TEMPLATE_COLUMNS: Record<keyof NewTemplate, string> = { name: "name", subject: "subject", body: "body", format: "format", status: "status", updatedAt: "updated_at" };

/** The owner's saved templates. */
export function createTemplateStore(db: D1Database): TemplateStore {
  return {
    async listTemplates() {
      return (await db.prepare("SELECT * FROM messenger_templates ORDER BY id").all<Row>()).results.map(toTemplate);
    },
    async insertTemplate({ name, subject, body, format, status, updatedAt }) {
      return toTemplate((await db.prepare("INSERT INTO messenger_templates (name, subject, body, format, status, updated_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING *")
        .bind(name, subject, body, format, status, updatedAt).first<Row>())!);
    },
    async updateTemplate(id, change) {
      const keys = (Object.keys(TEMPLATE_COLUMNS) as (keyof NewTemplate)[]).filter((key) => change[key] !== undefined);
      if (!keys.length) return;
      await db.prepare(`UPDATE messenger_templates SET ${keys.map((key) => `${TEMPLATE_COLUMNS[key]} = ?`).join(", ")} WHERE id = ?`).bind(...keys.map((key) => change[key]), id).run();
    },
    async deleteTemplate(id) {
      await db.prepare("DELETE FROM messenger_templates WHERE id = ?").bind(id).run();
    },
  };
}

/**
 * Whether automatic replies go out (Contact form confirmations and the
 * 10-minute email acknowledgment): the owner's switch on the Messenger page
 * (`messenger_settings` key `auto-ack`), on until the owner turns it off
 * (owner decision, 9 Dec 2026: everyone who sends the Contact form gets an
 * email automatically). The Worker variable `MESSENGER_AUTO_ACK=off` forces
 * it off.
 */
export async function autoAckEnabled(db: D1Database, envSetting?: string): Promise<boolean> {
  if ((envSetting ?? "").trim().toLowerCase() === "off") return false;
  const row = await db.prepare("SELECT value FROM messenger_settings WHERE key = 'auto-ack'").first<{ value: string }>();
  return row?.value !== "off";
}

/** Turns automatic replies on or off from the Messenger page. */
export async function setAutoAck(db: D1Database, on: boolean): Promise<void> {
  await db.prepare(`INSERT INTO messenger_settings (key, value, updated_at) VALUES ('auto-ack', ?, ?)
      ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).bind(on ? "on" : "off", new Date().toISOString()).run();
}
