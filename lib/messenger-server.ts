/**
 * The Messenger's owner API (#251, #543), under `OWNER_MESSENGER_API`. Every
 * request is owner-checked, writes must come from this website, and answers
 * are `private, no-store`.
 *
 * - `GET   /settings`  `{ settings: { autoAck } }`, or 503 with `setup: true` while the database is missing
 * - `PUT   /settings`  `{ autoAck: boolean }` the automatic replies switch
 * - `POST  /draft`     `{ to, fields }` renders the "What I need from you" email on the server and
 *   saves it as a Gmail draft (never sends); 503 until Gmail is connected
 * - everything else    `@gemsforge/messenger`: conversations, replies, notes, templates, trash
 *
 * The runbook is docs/owner-inbox.md.
 */
import type { InquiryStatus } from "./inquiry-content.ts";
import { OWNER_MESSENGER_API, contactAddress } from "./messenger-content.ts";
import { DEFAULT_EMAIL_FIELDS, renderEmailHtml, renderEmailText, validateEmailFields, type EmailFields } from "./email-templates.ts";
import { GMAIL_NOT_SET, connectGmail, createGmailDraft, messengerGmailConfigured, webFetch, type MessengerGmailEnv } from "./messenger-gmail.ts";
import { autoAckEnabled, createMessengerStore, setAutoAck, threadOf } from "./messenger-store.ts";
import type { Fetcher } from "./owner-dashboard-sources.ts";
import { isOwner } from "./media-server.ts";
import { studioMessenger } from "./messenger.ts";

const PRIVATE_HEADERS = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };
const ownerJson = (body: unknown, status = 200) => Response.json(body, { status, headers: PRIVATE_HEADERS });

type Row = Record<string, unknown>;

/**
 * One row per sender: the latest message plus counts over the whole
 * conversation. `conversation_status` is `new` while any message is new,
 * otherwise the latest message's status, as the shared messenger counts it.
 */
const CONVERSATIONS_SQL = `WITH ranked AS (
  SELECT i.*,
    ROW_NUMBER() OVER (PARTITION BY email ORDER BY created_at DESC, id DESC) AS rn,
    SUM(status = 'new') OVER (PARTITION BY email) AS new_count,
    MIN(CASE WHEN status IN ('new', 'triaged') THEN created_at END) OVER (PARTITION BY email) AS waiting_since
  FROM inquiries i WHERE deleted_at IS NULL
), latest AS (
  SELECT *, CASE WHEN new_count > 0 THEN 'new' ELSE status END AS conversation_status FROM ranked WHERE rn = 1
)`;

/**
 * Open conversations for the owner dashboard's Leads panel (#269): how many
 * have an unread message (`new`), how many are marked "Needs reply"
 * (`triaged`), the oldest unanswered message, and the three latest. Spam,
 * replied and closed conversations and the trash are left out. Read-only.
 *
 * @param db - The inquiries database.
 * @returns Counts and the latest three open conversations (name, topic, time, status).
 */
export async function openConversations(db: D1Database): Promise<{ newCount: number; waitingCount: number; waitingSince: string | null; conversations: { name: string; topic: string; at: string; status: InquiryStatus }[] }> {
  const { results } = await db.prepare(`${CONVERSATIONS_SQL} SELECT name, topic, created_at, conversation_status, waiting_since FROM latest
    WHERE conversation_status IN ('new', 'triaged') ORDER BY created_at DESC, id DESC LIMIT 500`).all<Row>();
  const waiting = results.map((row) => (row.waiting_since ? String(row.waiting_since) : "")).filter(Boolean).sort();
  return {
    newCount: results.filter((row) => row.conversation_status === "new").length,
    waitingCount: results.filter((row) => row.conversation_status === "triaged").length,
    waitingSince: waiting[0] ?? null,
    conversations: results.slice(0, 3).map((row) => ({ name: String(row.name), topic: String(row.topic), at: String(row.created_at), status: row.conversation_status as InquiryStatus })),
  };
}

/** Messenger owner API; see the module comment for routes. */
export async function messengerOwnerRequest(request: Request, env: MessengerGmailEnv, fetcher: Fetcher = webFetch): Promise<Response> {
  if (!isOwner(request)) {
    return ownerJson({ error: "Only the portfolio owner can read messages." }, request.headers.get("oai-authenticated-user-id") ? 403 : 401);
  }
  const db = env.INQUIRIES_DB;
  if (!db) return ownerJson({ error: "The message database is not set up yet. See docs/owner-inbox.md.", setup: true }, 503);
  const url = new URL(request.url);
  const path = url.pathname.slice(OWNER_MESSENGER_API.length);
  if (path !== "/settings" && path !== "/draft") {
    return await studioMessenger(env, db, connectGmail(env, { fetcher })).handle(request) ?? ownerJson({ error: "Not found." }, 404);
  }

  if (path === "/settings" && request.method === "GET") return ownerJson({ settings: { autoAck: await autoAckEnabled(db, env.MESSENGER_AUTO_ACK) } });
  if (request.method !== (path === "/settings" ? "PUT" : "POST")) return ownerJson({ error: "Method not allowed." }, 405);
  if (request.headers.get("Origin") !== url.origin) return ownerJson({ error: "Please make changes from this website." }, 403);
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (path === "/draft") return saveDraft(body, env, db, fetcher);
  if (typeof body?.autoAck !== "boolean") return ownerJson({ error: "Send autoAck as true or false." }, 422);
  await setAutoAck(db, body.autoAck);
  return ownerJson({ settings: { autoAck: await autoAckEnabled(db, env.MESSENGER_AUTO_ACK) } });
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
 * Saves the "What I need from you" email as a Gmail draft to `to`. The server
 * renders the HTML and text from validated fields (never client HTML), joins
 * the person's Gmail thread when there is one, and adds the draft to the
 * conversation's history when one exists.
 */
async function saveDraft(body: Record<string, unknown> | null, env: MessengerGmailEnv, db: D1Database, fetcher: Fetcher): Promise<Response> {
  if (!messengerGmailConfigured(env)) return ownerJson({ error: GMAIL_NOT_SET, setup: true }, 503);
  const to = contactAddress(typeof body?.to === "string" ? body.to : null);
  const fields = emailFields(body?.fields);
  if (!to || !fields) return ownerJson({ error: "Send an address and the template fields." }, 422);
  const errors = validateEmailFields(fields);
  if (errors.length) return ownerJson({ error: `Fix ${errors.length === 1 ? "1 field" : `${errors.length} fields`} before saving a draft.`, errors }, 422);
  const { url } = await createGmailDraft(connectGmail(env, { fetcher }), { to, subject: fields.subject.trim(), text: renderEmailText(fields), html: renderEmailHtml(fields), threadRef: await threadOf(db, to) });
  const store = createMessengerStore(db);
  const latest = (await store.findMessages({ by: "email", value: to }, { trashed: false })).pop();
  if (latest) await store.insertEvent({ messageId: latest.id, at: new Date().toISOString(), kind: "draft", text: url });
  return ownerJson({ saved: true, openUrl: url });
}

export { OWNER_MESSENGER_API };
