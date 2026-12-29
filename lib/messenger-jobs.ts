/**
 * What the Messenger does without a click (#251, #543):
 *
 * - **Every 10 minutes**, {@link syncMessengerGmail} reads new mail with the
 *   `Messenger` label (or `MESSENGER_GMAIL_LABEL`), finds replies the owner
 *   sent from Gmail to open conversations, and acknowledges new email nobody
 *   opened. Gmail itself is never changed.
 * - **After a Contact form**, {@link confirmContactForm} emails a confirmation.
 * - **Daily**, {@link cleanUpInbox} applies the retention times and empties
 *   what has been in the trash for `TRASH_DAYS`.
 *
 * Storing, statuses and the emails themselves belong to the shared messenger
 * (`lib/messenger.ts`); the rules for *when* to write to someone are here.
 */
import { cleanLine } from "@gemsforge/messenger";
import { findGmailLabel } from "./owner-dashboard-google.ts";
import { Budget, type Fetcher } from "./owner-dashboard-sources.ts";
import { purgeExpiredInquiries } from "./inquiry-server.ts";
import {
  ACK_TIMING, AUTO_ACK, DEFAULT_GMAIL_LABEL, EMAIL_RATE_LIMIT, FORM_CONFIRMATIONS, FORM_CONFIRMATION_LIMITS, GMAIL_QUERY, GMAIL_RAW_LIMIT, GMAIL_SYNC_BATCH, QUICK_REPLIES, SUBJECT_LIMIT,
  formConfirmationSubject, greeting, inboundEmailRecord, type ParsedEmail,
} from "./messenger-content.ts";
import { base64UrlBytes, connectGmail, messengerGmailConfigured, postalParse, webFetch, type GmailConnection, type MessengerGmailEnv, type Parse } from "./messenger-gmail.ts";
import { autoAckEnabled, threadOf } from "./messenger-store.ts";
import { studioMessenger } from "./messenger.ts";

type StudioMessenger = ReturnType<typeof studioMessenger>;

/** What happened to one email. */
export type StoreOutcome = { stored: true } | { stored: false; reason: "automated" | "no-sender" | "rate-limited" | "duplicate" };

/**
 * Result of one sync run, logged by the cron. `replies` counts the owner's
 * replies found in Gmail; `acknowledged` counts automatic acknowledgments sent.
 */
export interface SyncResult { stored: number; skipped: Record<string, number>; replies?: number; acknowledged?: number; note?: string }

/** Which of these Gmail refs are stored already, or were deleted for good. */
async function knownRefs(db: D1Database, table: "inquiries" | "messenger_replies", refs: string[]): Promise<Set<string>> {
  if (!refs.length) return new Set();
  const list = refs.map(() => "?").join(",");
  const { results } = await db.prepare(`SELECT source_ref FROM ${table} WHERE source_ref IN (${list})
      UNION SELECT source_ref FROM messenger_forgotten WHERE kind = '${table === "inquiries" ? "message" : "reply"}' AND source_ref IN (${list})`).bind(...refs, ...refs).all<{ source_ref: string }>();
  return new Set(results.map((row) => row.source_ref));
}

/** SHA-256 of the salted sender address; the rate limit never keeps the address itself. */
async function senderHash(salt: string, sender: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt}:email:${sender}`));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Stores one parsed email as an `email` message. Skips automated and list
 * mail and mail without a valid sender, applies the per-sender rate limit
 * (`EMAIL_RATE_LIMIT`, reserved in one statement), and ignores a repeated
 * `ref`. Exported for tests.
 */
export async function storeInboundEmail(
  messenger: Pick<StudioMessenger, "receive">, db: D1Database, env: MessengerGmailEnv, parsed: ParsedEmail,
  source: { ref: string; thread?: string | null; receivedAt?: Date | null }, now: Date,
): Promise<StoreOutcome> {
  const inbound = inboundEmailRecord(parsed);
  if (!inbound.ok) return { stored: false, reason: inbound.reason };
  const { name, email, topic, message } = inbound.record;
  const at = now.toISOString();
  const key = await senderHash(env.INQUIRY_HASH_SALT ?? "", email);
  const since = new Date(now.getTime() - EMAIL_RATE_LIMIT.windowHours * 3_600_000).toISOString();
  const slot = await db.prepare(`INSERT INTO inquiry_rate (key_hash, at)
      SELECT ?, ? WHERE (SELECT COUNT(*) FROM inquiry_rate WHERE key_hash = ? AND at > ?) < ?
      RETURNING rowid AS slot`).bind(key, at, key, since, EMAIL_RATE_LIMIT.max).first<{ slot: number }>();
  if (!slot) return { stored: false, reason: "rate-limited" };
  const stored = await messenger.receive({
    // When Gmail received it, so ordering, the Sent-mail check, and the
    // acknowledgment window see the real time, not the sync time.
    at: source.receivedAt && source.receivedAt.getTime() <= now.getTime() ? source.receivedAt.toISOString() : at,
    name, email, topic: topic.slice(0, SUBJECT_LIMIT), text: message, channel: "email", sourceRef: source.ref, threadRef: source.thread ?? null,
  });
  if (stored) return { stored: true };
  await db.prepare("DELETE FROM inquiry_rate WHERE rowid = ?").bind(slot.slot).run();
  return { stored: false, reason: "duplicate" };
}

/**
 * The kind of a mail found in Sent: `auto-ack` when its text is one of the
 * Messenger's own automatic replies (one that was sent but not stored),
 * `ack` for a quick reply, else `reply`. Only `reply` marks the conversation
 * Replied. Exported for tests.
 */
export function ackKind(body: string): "reply" | "ack" | "auto-ack" {
  const text = body.replace(/\s+/g, " ").trim();
  // Exactly "Hi <first name>, <line>", as `greeting` writes it; anything more is a real reply.
  const sentLine = (line: string) => /^Hi \S+, (.*)$/.exec(text)?.[1] === line.replace(/\s+/g, " ").trim();
  if (sentLine(AUTO_ACK) || Object.values(FORM_CONFIRMATIONS).some(sentLine)) return "auto-ack";
  if (QUICK_REPLIES.some((quick) => sentLine(quick.text))) return "ack";
  return "reply";
}

/** Open conversations checked for a reply in Gmail's Sent mail per sync run (one search each). */
export const REPLY_CHECK_BATCH = 10;

/**
 * Drops the quoted earlier mail a reply usually carries ("On … wrote:" and
 * `>` lines), so the thread shows only what the owner wrote. Exported for tests.
 */
export function replyText(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  // An "On … wrote:" line (one line or wrapped onto two) counts only when quoted (`>`) lines follow it.
  const quotedAfter = (index: number) => lines.slice(index).find((line) => line.trim())?.startsWith(">") ?? false;
  const cut = lines.findIndex((line, index) => (/^On .+wrote:\s*$/.test(line.trim()) && quotedAfter(index + 1))
    || (/^On .+/.test(line.trim()) && /wrote:\s*$/.test(lines[index + 1] ?? "") && quotedAfter(index + 2))
    || /^-{2,}\s*Original Message/i.test(line.trim()));
  const kept = (cut === -1 ? lines : lines.slice(0, cut)).filter((line) => !line.startsWith(">"));
  return kept.join("\n").trim();
}

/**
 * Finds replies the owner sent from Gmail to open (New or Needs reply)
 * conversations: one Sent-mail search per conversation for mail to that
 * address after their latest message, then one fetch per reply not stored
 * yet. Stops early when the run's request budget is nearly used.
 */
async function syncSentReplies(messenger: StudioMessenger, db: D1Database, gmail: GmailConnection, now: Date): Promise<number> {
  const { budget } = gmail;
  const { results } = await db.prepare(`SELECT email, MAX(created_at) AS last_in FROM inquiries WHERE deleted_at IS NULL
      GROUP BY email HAVING SUM(status IN ('new', 'triaged')) > 0 ORDER BY last_in DESC LIMIT ?`).bind(REPLY_CHECK_BATCH).all<{ email: string; last_in: string }>();
  let found = 0;
  for (const conversation of results) {
    if (budget.used + 2 > budget.max) break;
    const after = Math.floor(Date.parse(conversation.last_in) / 1000);
    const params = new URLSearchParams({ q: `in:sent to:${conversation.email} after:${after}`, maxResults: "3" });
    const sent = ((await gmail.call(`/messages?${params}`)).messages as { id: string; threadId?: string }[] | undefined) ?? [];
    const known = await knownRefs(db, "messenger_replies", sent.map((item) => `gmail:${item.id}`));
    for (const item of sent.filter(({ id }) => !known.has(`gmail:${id}`)).reverse()) {
      if (budget.used + 1 > budget.max) break;
      const full = await gmail.call(`/messages/${item.id}?format=raw`);
      const parsed = await gmail.parse(base64UrlBytes(String(full.raw ?? "")));
      const text = replyText(parsed.text ?? "");
      const at = Number(full.internalDate) ? new Date(Number(full.internalDate)).toISOString() : now.toISOString();
      if (await messenger.recordSentEmail({ to: conversation.email, subject: parsed.subject ?? "", text, at, kind: ackKind(text), sourceRef: `gmail:${item.id}`, threadRef: item.threadId ?? null })) found += 1;
    }
  }
  return found;
}

/**
 * Acknowledges new conversations nobody has opened: every message still New,
 * the latest between `ACK_TIMING.afterMinutes` and `maxAgeHours` old, at
 * least one message by email (Contact form senders get
 * {@link confirmContactForm} instead), and no reply or acknowledgment ever
 * sent to that address, one in the trash included. At most `ACK_TIMING.perRun`
 * per run. The status stays New.
 */
async function autoAcknowledge(env: MessengerGmailEnv, db: D1Database, gmail: GmailConnection, now: Date): Promise<number> {
  if (!(await autoAckEnabled(db, env.MESSENGER_AUTO_ACK))) return 0;
  const { budget } = gmail;
  const latestBy = new Date(now.getTime() - ACK_TIMING.afterMinutes * 60_000).toISOString();
  const notBefore = new Date(now.getTime() - ACK_TIMING.maxAgeHours * 3_600_000).toISOString();
  const { results } = await db.prepare(`SELECT email FROM inquiries WHERE deleted_at IS NULL GROUP BY email
      HAVING SUM(status <> 'new') = 0 AND SUM(channel = 'email') > 0 AND MAX(created_at) <= ? AND MAX(created_at) >= ?
        AND email NOT IN (SELECT i.email FROM messenger_replies r JOIN inquiries i ON i.id = r.inquiry_id)
      ORDER BY MAX(created_at) LIMIT ?`).bind(latestBy, notBefore, ACK_TIMING.perRun).all<{ email: string }>();
  if (!results.length || budget.used + 3 > budget.max) return 0;
  let problem: unknown;
  const messenger = studioMessenger(env, db, gmail, { designRequired: true, onError: (error) => { problem = error; } });
  let sent = 0;
  for (const { email } of results) {
    if (budget.used + 1 > budget.max) break;
    problem = undefined;
    let done: boolean;
    try {
      done = await messenger.autoReply({ to: email, text: greeting(AUTO_ACK) });
    } catch (error) {
      console.warn("Messenger: the Reply design could not be read; acknowledgments wait for the next run.", error instanceof Error ? error.message : error);
      break;
    }
    if (done) sent += 1;
    if (!problem) continue;
    if (done) {
      // It was sent but not stored. The Sent-mail check finds it next run and
      // stores it as an acknowledgment (ackKind), so it is never sent twice.
      console.warn("Messenger: an acknowledgment was sent but not stored; the Sent-mail check will record it.", problem);
      break;
    }
    // Nothing was sent. Gmail refusing this one message (a 4xx such as a bad
    // address) skips only this person, so one address can't hold up everyone
    // else; anything else (expired grant, 429, 5xx) stops the run for a retry.
    const refused = problem instanceof Error && /^Gmail returned HTTP 4(?!29)\d\d$/.test(problem.message);
    console.warn(`Messenger: an automatic acknowledgment was not sent; ${refused ? "skipping that address" : "retrying next run"}.`, problem);
    if (!refused) break;
  }
  return sent;
}

/** Reads one labelled message. A large one (over `GMAIL_RAW_LIMIT`) by its headers only. */
async function readEmail(gmail: GmailConnection, id: string, large: boolean): Promise<{ parsed: ParsedEmail; receivedAt: Date | null }> {
  const full = await gmail.call(`/messages/${id}?format=${large ? "metadata" : "raw"}`);
  const receivedAt = Number(full.internalDate) ? new Date(Number(full.internalDate)) : null;
  if (!large) return { parsed: await gmail.parse(base64UrlBytes(String(full.raw ?? ""))), receivedAt };
  const headers = ((full.payload as { headers?: { name: string; value: string }[] } | undefined)?.headers ?? []).map((h) => ({ key: h.name.toLowerCase(), value: h.value }));
  const header = (key: string) => headers.find((h) => h.key === key)?.value ?? "";
  const from = header("from");
  return {
    receivedAt,
    parsed: {
      headers, subject: header("subject"),
      from: { address: (/<([^>]+)>/.exec(from)?.[1] ?? from).trim(), name: from.replace(/<[^>]+>/, "").replace(/"/g, "").trim() },
      text: "This email is over 1 MB, so only its sender and subject are here. Open it in Gmail.",
    },
  };
}

/**
 * One sync run. Steps: one token request, one label lookup, two searches
 * (under and over `GMAIL_RAW_LIMIT`), then one request per message not stored
 * yet, then the Sent-mail check and the acknowledgments. Messages already
 * stored, or deleted for good, are found by `source_ref` (`gmail:<id>`), so
 * each run only fetches new mail and a failed run is simply retried next time.
 */
export async function syncMessengerGmail(env: MessengerGmailEnv, now = new Date(), fetcher: Fetcher = webFetch, parse: Parse = postalParse): Promise<SyncResult> {
  const db = env.INQUIRIES_DB;
  if (!db || !messengerGmailConfigured(env)) return { stored: 0, skipped: {}, note: "not configured" };
  const budget = new Budget();
  const gmail = connectGmail(env, { fetcher, parse, budget });
  const messenger = studioMessenger(env, db, gmail);
  const labelName = (env.MESSENGER_GMAIL_LABEL ?? DEFAULT_GMAIL_LABEL).trim();
  const labels = (await gmail.call("/labels")).labels as { id: string; name: string }[] | undefined;
  // Same matching as the dashboard: a decorated name such as "💬 Messenger" still counts.
  const label = findGmailLabel(labels, labelName);
  if (!label) throw new Error(`Create the Gmail label "${labelName}" and a filter that applies it.`);

  const search = async (size: string, large: boolean) => {
    const params = new URLSearchParams({ labelIds: label.id, q: `${GMAIL_QUERY} ${size}`, maxResults: String(GMAIL_SYNC_BATCH) });
    return (((await gmail.call(`/messages?${params}`)).messages as { id: string; threadId: string }[] | undefined) ?? []).map((item) => ({ ...item, large }));
  };
  const all = [...await search(`smaller:${GMAIL_RAW_LIMIT}`, false), ...await search(`larger:${GMAIL_RAW_LIMIT}`, true)];
  const known = await knownRefs(db, "inquiries", all.map((item) => `gmail:${item.id}`));
  const result: SyncResult = { stored: 0, skipped: {} };
  // Oldest first, so conversations keep their order when several arrive at once.
  for (const item of all.filter(({ id }) => !known.has(`gmail:${id}`)).reverse()) {
    if (budget.used >= budget.max) { result.note = "more mail waits for the next run"; break; }
    const { parsed, receivedAt } = await readEmail(gmail, item.id, item.large);
    const outcome = await storeInboundEmail(messenger, db, env, parsed, { ref: `gmail:${item.id}`, thread: item.threadId, receivedAt }, now);
    if (outcome.stored) result.stored += 1;
    else result.skipped[outcome.reason] = (result.skipped[outcome.reason] ?? 0) + 1;
  }
  // After new mail, so a reply the owner sent is compared with their latest message.
  const replies = await syncSentReplies(messenger, db, gmail, now);
  if (replies) result.replies = replies;
  // Last, so a reply already sent from Gmail means no acknowledgment.
  const acknowledged = await autoAcknowledge(env, db, gmail, now);
  if (acknowledged) result.acknowledged = acknowledged;
  return result;
}

/**
 * Emails the person who just sent the Contact form a confirmation for their
 * topic ({@link FORM_CONFIRMATIONS}) from the owner's Gmail, in the Reply
 * design. It joins the person's Gmail thread, or starts the one later replies
 * join, and shows in the conversation as an automatic reply (the status stays
 * New). Skipped when Gmail is not connected, automatic replies are switched
 * off, the sender is marked spam, this address got mail from the Messenger in
 * the last day, or `FORM_CONFIRMATION_LIMITS.perDay` were already sent. Runs
 * after the form has answered (`waitUntil`). Returns whether it was sent.
 */
export async function confirmContactForm(env: MessengerGmailEnv, submission: { email: string; name: string; topic: string }, now = new Date(), fetcher: Fetcher = webFetch, parse: Parse = postalParse): Promise<boolean> {
  const db = env.INQUIRIES_DB;
  if (!db || !messengerGmailConfigured(env)) return false;
  // Never to someone marked as spam (their new message stays spam).
  const latest = await db.prepare("SELECT status FROM inquiries WHERE email = ? ORDER BY created_at DESC, id DESC LIMIT 1").bind(submission.email).first<{ status: string }>();
  if (!latest || latest.status === "spam") return false;
  const since = new Date(now.getTime() - FORM_CONFIRMATION_LIMITS.perAddressHours * 3_600_000).toISOString();
  if (await db.prepare("SELECT 1 FROM messenger_replies r JOIN inquiries i ON i.id = r.inquiry_id WHERE i.email = ? AND r.at > ? LIMIT 1").bind(submission.email, since).first()) return false;
  const today = await db.prepare("SELECT COUNT(*) AS n FROM messenger_replies WHERE kind = 'auto-ack' AND at > ?").bind(new Date(now.getTime() - 86_400_000).toISOString()).first<{ n: number }>();
  if (Number(today?.n ?? 0) >= FORM_CONFIRMATION_LIMITS.perDay) return false;
  const line = FORM_CONFIRMATIONS[submission.topic as keyof typeof FORM_CONFIRMATIONS] ?? FORM_CONFIRMATIONS["Something else"];
  return studioMessenger(env, db, connectGmail(env, { fetcher, parse })).autoReply({
    to: submission.email,
    text: greeting(line),
    // Gmail keeps a mail in its thread only when the subject matches, so a known contact gets the thread's.
    subject: await threadOf(db, submission.email) ? undefined : cleanLine(formConfirmationSubject(submission.name), SUBJECT_LIMIT),
  });
}

/** The daily clean-up: the #167 retention times, then what has been in the trash for `TRASH_DAYS`. Safe to run any time. */
export async function cleanUpInbox(env: MessengerGmailEnv, now = new Date()): Promise<{ expired: number; trashed: number }> {
  const db = env.INQUIRIES_DB;
  if (!db) return { expired: 0, trashed: 0 };
  const { deleted } = await purgeExpiredInquiries(db, now);
  return { expired: deleted, trashed: await studioMessenger(env, db, connectGmail(env)).purgeTrash() };
}
