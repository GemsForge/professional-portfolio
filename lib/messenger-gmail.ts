/**
 * Messenger Gmail channel (#251). The owner's Google Workspace mailbox is the
 * email channel; no extra mail service, MX change, or per-email cost.
 *
 * - **Reading:** a Gmail filter puts the `Messenger` label (or
 *   `MESSENGER_GMAIL_LABEL`) on mail the Messenger should show. A Worker cron
 *   (`MESSENGER_CRON`) calls {@link syncMessengerGmail}, which reads new
 *   labelled messages and stores each as an `email` message. Mail stays in
 *   Gmail untouched: the sync never changes labels, marks read, or deletes.
 * - **Sending:** {@link sendGmailMessage} sends a reply typed in the
 *   Messenger (or a quick reply) from the owner's Gmail, in the sender's
 *   Gmail thread when known, so it also appears in Gmail's Sent mail. Only
 *   the owner's Send and quick-reply buttons call it (#251, replacing the
 *   #167 drafts-only rule at the owner's request).
 * - **Drafting:** {@link createGmailDraft} saves the "What I need from you"
 *   template as a draft to review and send in Gmail.
 * - **Your replies from Gmail:** each sync also looks in Sent mail for replies
 *   to open conversations, stores them in the thread, and marks those
 *   conversations Replied (`lib/messenger-status.ts`).
 * - **Automatic acknowledgment:** each sync also sends one short "got your
 *   message" note to new conversations left unopened for 10 minutes
 *   ({@link autoAcknowledge}). It is the only mail sent without a click, once
 *   per address; the Messenger page has an on/off switch.
 * - **Design:** sent mail uses the owner's reply design from Gmail drafts
 *   (`lib/messenger-reply-template.ts`), or plain text without it.
 *
 * Access is the Messenger's own Google grant (`MESSENGER_GOOGLE_REFRESH_TOKEN`,
 * from `node scripts/google-consent.mjs <client.json> --messenger`) on the same
 * OAuth client as the dashboard, so the dashboard grant stays read-only and
 * each grant can be revoked on its own. `gmail.compose` covers sending and
 * drafts, so no new consent is needed for the Send button.
 */
import PostalMime from "postal-mime";
import { exchangeRefreshToken, findGmailLabel, GRANT_EXPIRED } from "./owner-dashboard-google.ts";
import { Budget, type Fetcher } from "./owner-dashboard-sources.ts";
import { REPLY_FROM } from "./inquiry-content.ts";
import type { InquiryEnv } from "./inquiry-server.ts";
import { INBOUND_STATUS_SQL, OPEN_STATUSES, REPLY_LIMIT, adoptThread, autoAckEnabled, conversationThread, recordReply } from "./messenger-status.ts";
import { REPLY_TEMPLATE_SUBJECT, fillReplyTemplate, mimeBase64, mimeHeader, templateReplyMime, type InlinePart, type ReplyTemplate } from "./messenger-reply-template.ts";
import {
  ACK_TIMING, AUTO_ACK, QUICK_REPLIES, DEFAULT_GMAIL_LABEL, FORM_CONFIRMATIONS, FORM_CONFIRMATION_LIMITS, formConfirmationSubject, EMAIL_CONSENT, ackText, replySubjectFor, EMAIL_RATE_LIMIT, GMAIL_QUERY, GMAIL_RAW_LIMIT, GMAIL_SYNC_BATCH, SUBJECT_LIMIT,
  inboundEmailRecord, type ParsedEmail,
} from "./messenger-content.ts";

/** Scopes of the Messenger grant: read labelled mail and save drafts. Must match the consent helper's `MESSENGER_SCOPES`. */
export const MESSENGER_GOOGLE_SCOPES = [
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.compose",
] as const;

/** Settings for the Gmail channel; all optional so the Worker runs without them. */
export interface MessengerGmailEnv extends InquiryEnv {
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  /** Refresh token of the Messenger grant (Worker secret, never in Git). */
  MESSENGER_GOOGLE_REFRESH_TOKEN?: string;
  /** Gmail label to read; defaults to `Messenger`. */
  MESSENGER_GMAIL_LABEL?: string;
  /** Subject of the Gmail draft used as the reply design; defaults to `REPLY_TEMPLATE_SUBJECT`. */
  MESSENGER_REPLY_TEMPLATE?: string;
  /** `off` stops the automatic acknowledgment of unopened new conversations. */
  MESSENGER_AUTO_ACK?: string;
}

/** Shown when the Messenger grant is missing. */
export const GMAIL_NOT_SET = "Gmail is not connected to the Messenger yet. See docs/owner-inbox.md.";

const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";

/** True when the Messenger grant is set, so the Worker may read Gmail and save drafts. */
export function messengerGmailConfigured(env: MessengerGmailEnv): boolean {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.MESSENGER_GOOGLE_REFRESH_TOKEN);
}

/** Access token for the Messenger grant (one request). */
async function accessToken(fetcher: Fetcher, budget: Budget, env: MessengerGmailEnv): Promise<string> {
  if (!messengerGmailConfigured(env)) throw new Error(GMAIL_NOT_SET);
  return exchangeRefreshToken(fetcher, budget, { clientId: env.GOOGLE_CLIENT_ID!, clientSecret: env.GOOGLE_CLIENT_SECRET!, refreshToken: env.MESSENGER_GOOGLE_REFRESH_TOKEN! });
}

/** Authenticated Gmail request; 401 means the grant was revoked or expired. */
async function gmail(fetcher: Fetcher, budget: Budget, token: string, path: string, init: { method?: string; body?: unknown } = {}): Promise<Record<string, unknown>> {
  budget.take();
  const response = await fetcher(`${GMAIL}${path}`, {
    method: init.method ?? "GET",
    headers: { Authorization: `Bearer ${token}`, ...(init.body === undefined ? {} : { "Content-Type": "application/json" }) },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (response.status === 401) throw new Error(GRANT_EXPIRED);
  if (!response.ok) throw new Error(`Gmail returned HTTP ${response.status}`);
  return await response.json() as Record<string, unknown>;
}

/** Decodes Gmail's base64url `raw` field to bytes for the MIME parser. */
export function base64UrlBytes(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  const binary = atob(base64);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

/** SHA-256 of the salted sender address; the rate limit never keeps the address itself. */
async function senderHash(salt: string, sender: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt}:email:${sender}`));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** What happened to one email. */
export type StoreOutcome = { stored: true } | { stored: false; reason: "automated" | "no-sender" | "rate-limited" | "duplicate" };

/**
 * Stores one parsed email as an `email` message. Skips automated and list
 * mail and mail without a valid sender, applies the per-sender rate limit
 * (`EMAIL_RATE_LIMIT`, reserved in one statement), and ignores a repeated
 * `sourceRef`. Exported for tests.
 */
export async function storeInboundEmail(
  db: D1Database, env: InquiryEnv, parsed: ParsedEmail,
  source: { envelopeFrom?: string; ref: string; thread?: string | null; receivedAt?: Date | null }, now: Date,
): Promise<StoreOutcome> {
  const inbound = inboundEmailRecord(parsed, source.envelopeFrom ?? "");
  if (!inbound.ok) return { stored: false, reason: inbound.reason };
  const { name, email, topic, message } = inbound.record;
  const at = now.toISOString();
  // When Gmail received it, so ordering, the Sent-mail check, and the
  // auto-acknowledgment window see the real time, not the sync time.
  const received = source.receivedAt && source.receivedAt.getTime() <= now.getTime() ? source.receivedAt.toISOString() : at;
  const key = await senderHash(env.INQUIRY_HASH_SALT ?? "", email);
  const since = new Date(now.getTime() - EMAIL_RATE_LIMIT.windowHours * 3_600_000).toISOString();
  const slot = await db.prepare(`INSERT INTO inquiry_rate (key_hash, at)
      SELECT ?, ? WHERE (SELECT COUNT(*) FROM inquiry_rate WHERE key_hash = ? AND at > ?) < ?
      RETURNING rowid AS slot`).bind(key, at, key, since, EMAIL_RATE_LIMIT.max).first<{ slot: number }>();
  if (!slot) return { stored: false, reason: "rate-limited" };
  const id = crypto.randomUUID();
  const inserted = await db.prepare(`INSERT OR IGNORE INTO inquiries
      (id, created_at, updated_at, channel, name, email, topic, message, consent_at, consent_version, status, next_action, status_changed_at, source_ref, source_thread)
      VALUES (?, ?, ?, 'email', ?, ?, ?, ?, ?, ?, ${INBOUND_STATUS_SQL}, '', ?, ?, ?) RETURNING id`)
    .bind(id, received, at, name, email, topic.slice(0, SUBJECT_LIMIT), message, at, EMAIL_CONSENT, email, at, source.ref, source.thread ?? null).first<{ id: string }>();
  if (!inserted) {
    await db.prepare("DELETE FROM inquiry_rate WHERE rowid = ?").bind(slot.slot).run();
    return { stored: false, reason: "duplicate" };
  }
  await db.prepare("INSERT INTO inquiry_events (inquiry_id, at, kind, detail) VALUES (?, ?, 'received', 'Email (Gmail)')").bind(id, at).run();
  return { stored: true };
}

/**
 * Result of one sync run, logged by the cron. `replies` counts your sent
 * replies found in Gmail; `acknowledged` counts automatic acknowledgments sent.
 */
export interface SyncResult { stored: number; skipped: Record<string, number>; replies?: number; acknowledged?: number; note?: string }

/**
 * Sends the automatic acknowledgment ({@link AUTO_ACK}, in the reply design)
 * to new conversations nobody has opened: every message still New, the
 * latest between `ACK_TIMING.afterMinutes` and `maxAgeHours` old, and no
 * reply or acknowledgment ever sent to that address, and at least one message
 * by email (Contact-form senders get {@link confirmContactForm} instead). At most
 * `ACK_TIMING.perRun` per run. Spam and opened conversations are never
 * acknowledged. The switch on the Messenger page (or `MESSENGER_AUTO_ACK=off`)
 * turns this off. Only Messenger conversations are considered, never the rest
 * of the mailbox. The status stays New.
 */
async function autoAcknowledge(db: D1Database, env: MessengerGmailEnv, fetcher: Fetcher, budget: Budget, token: string, now: Date, parse: Parse): Promise<number> {
  if (!(await autoAckEnabled(db, env.MESSENGER_AUTO_ACK))) return 0;
  const latestBy = new Date(now.getTime() - ACK_TIMING.afterMinutes * 60_000).toISOString();
  const notBefore = new Date(now.getTime() - ACK_TIMING.maxAgeHours * 3_600_000).toISOString();
  const { results } = await db.prepare(`SELECT email FROM inquiries GROUP BY email
      HAVING SUM(status <> 'new') = 0 AND SUM(channel = 'email') > 0 AND MAX(created_at) <= ? AND MAX(created_at) >= ?
        AND email NOT IN (SELECT i.email FROM messenger_replies r JOIN inquiries i ON i.id = r.inquiry_id)
      ORDER BY MAX(created_at) LIMIT ?`).bind(latestBy, notBefore, ACK_TIMING.perRun).all<{ email: string }>();
  if (!results.length || budget.used + 3 > budget.max) return 0;
  // A missing draft means plain text; a failure to read it means wait for the next run.
  let template: ReplyTemplate | null;
  try {
    template = await loadReplyTemplate(fetcher, budget, token, env, parse);
  } catch (error) {
    console.warn("Messenger: the Reply design could not be read; acknowledgments wait for the next run.", error);
    return 0;
  }
  let sent = 0;
  for (const { email } of results) {
    if (budget.used + 1 > budget.max) break;
    const latest = await db.prepare("SELECT name, topic FROM inquiries WHERE email = ? ORDER BY created_at DESC, id DESC LIMIT 1").bind(email).first<{ name: string; topic: string }>();
    const thread = await conversationThread(db, email);
    if (!latest) continue;
    const reply = { to: email, subject: thread?.subject ?? replySubjectFor(latest.topic), text: ackText(latest.name, AUTO_ACK), threadId: thread?.threadId ?? null };
    let result: { id: string; threadId: string };
    try {
      result = await sendWithToken(fetcher, budget, token, reply, template);
    } catch (error) {
      // Nothing was sent. Gmail refusing this one message (a 4xx such as a bad
      // address) skips only this person, so one address can't hold up everyone
      // else; anything else (expired grant, 429, 5xx) stops the run for a retry.
      const refused = error instanceof Error && /^Gmail returned HTTP 4\d\d$/.test(error.message) && error.message !== "Gmail returned HTTP 429";
      console.warn(`Messenger: an automatic acknowledgment was not sent; ${refused ? "skipping that address" : "retrying next run"}.`, error);
      if (refused) continue;
      break;
    }
    sent += 1;
    try {
      await recordReply(db, email, { subject: reply.subject, body: reply.text, at: now.toISOString(), sourceRef: result.id ? `gmail:${result.id}` : null, kind: "auto-ack" }, "automatic acknowledgment", now);
      if (!thread) await adoptThread(db, email, result.threadId);
    } catch (error) {
      // It was sent but not stored. The Sent-mail check finds it next run and
      // stores it as an acknowledgment (ackKind), so it is never sent twice.
      console.warn("Messenger: an acknowledgment was sent but not stored; the Sent-mail check will record it.", error);
      break;
    }
  }
  return sent;
}

/**
 * The kind of a mail found in Sent: `auto-ack` when its text is one of the
 * Messenger's own automatic replies (one that was sent but not stored, see
 * {@link autoAcknowledge}), `ack` for a quick reply, else `reply`. Only
 * `reply` marks the conversation Replied. Exported for tests.
 */
export function ackKind(body: string): "reply" | "ack" | "auto-ack" {
  const text = body.replace(/\s+/g, " ").trim();
  // Exactly "Hi <first name>, <line>", as ackText writes it; anything more is a real reply.
  const sentLine = (line: string) => { const rest = /^Hi \S+, (.*)$/.exec(text)?.[1]; return rest === line.replace(/\s+/g, " ").trim(); };
  if (sentLine(AUTO_ACK) || Object.values(FORM_CONFIRMATIONS).some(sentLine)) return "auto-ack";
  if (QUICK_REPLIES.some((quick) => sentLine(quick.text))) return "ack";
  return "reply";
}

/** Open conversations checked for a reply in Gmail's Sent mail per sync run (one search each). */
export const REPLY_CHECK_BATCH = 10;

/**
 * Drops the quoted earlier mail a reply usually carries ("On … wrote:" and
 * `>` lines), so the thread shows only what you wrote. Exported for tests.
 */
export function replyText(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  // An "On … wrote:" line (one line or wrapped onto two) counts only when quoted (`>`) lines follow it.
  const quotedAfter = (index: number) => lines.slice(index).find((line) => line.trim())?.startsWith(">") ?? false;
  const cut = lines.findIndex((line, index) => (/^On .+wrote:\s*$/.test(line.trim()) && quotedAfter(index + 1))
    || (/^On .+/.test(line.trim()) && /wrote:\s*$/.test(lines[index + 1] ?? "") && quotedAfter(index + 2))
    || /^-{2,}\s*Original Message/i.test(line.trim()));
  const kept = (cut === -1 ? lines : lines.slice(0, cut)).filter((line) => !line.startsWith(">"));
  return kept.join("\n").trim().slice(0, REPLY_LIMIT);
}

/**
 * Finds replies you sent from Gmail to open (New or Needs reply)
 * conversations: one Sent-mail search per conversation for mail to that
 * address after their latest message, then one fetch per reply not stored
 * yet. Each found reply is stored and marks the conversation Replied. Stops
 * early when the run's request budget is nearly used. Never changes Gmail.
 */
async function syncSentReplies(db: D1Database, fetcher: Fetcher, budget: Budget, token: string, now: Date, parse: (raw: Uint8Array) => Promise<ParsedEmail>): Promise<number> {
  const open = OPEN_STATUSES.map((status) => `'${status}'`).join(",");
  const { results } = await db.prepare(`SELECT email, MAX(created_at) AS last_in FROM inquiries
      GROUP BY email HAVING SUM(status IN (${open})) > 0 ORDER BY last_in DESC LIMIT ?`).bind(REPLY_CHECK_BATCH).all<{ email: string; last_in: string }>();
  let found = 0;
  for (const conversation of results) {
    if (budget.used + 2 > budget.max) break;
    const after = Math.floor(Date.parse(conversation.last_in) / 1000);
    const params = new URLSearchParams({ q: `in:sent to:${conversation.email} after:${after}`, maxResults: "3" });
    const sent = ((await gmail(fetcher, budget, token, `/messages?${params}`)).messages as { id: string }[] | undefined) ?? [];
    for (const item of [...sent].reverse()) {
      const ref = `gmail:${item.id}`;
      if (await db.prepare("SELECT 1 FROM messenger_replies WHERE source_ref = ?").bind(ref).first()) continue;
      if (budget.used + 1 > budget.max) break;
      const full = await gmail(fetcher, budget, token, `/messages/${item.id}?format=raw`);
      const parsed = await parse(base64UrlBytes(String(full.raw ?? "")));
      const at = Number(full.internalDate) ? new Date(Number(full.internalDate)).toISOString() : now.toISOString();
      const body = replyText(parsed.text ?? "");
      const stored = await recordReply(db, conversation.email, { subject: parsed.subject ?? "", body, at, sourceRef: ref, kind: ackKind(body) }, "your reply in Gmail", now);
      if (stored) found += 1;
    }
  }
  return found;
}

/**
 * Reads new mail with the Messenger label and stores it. Steps: one token
 * request, one label lookup, two searches (under and over `GMAIL_RAW_LIMIT`),
 * then one request per message not stored yet. Messages already stored are
 * found by `source_ref` (`gmail:<id>`), so each run only fetches new mail and
 * a failed run is simply retried next time. Never changes the mailbox.
 */
export async function syncMessengerGmail(env: MessengerGmailEnv, now = new Date(), fetcher: Fetcher = (...args) => fetch(...args), parse: Parse = postalParse): Promise<SyncResult> {
  const db = env.INQUIRIES_DB;
  if (!db || !messengerGmailConfigured(env)) return { stored: 0, skipped: {}, note: "not configured" };
  const budget = new Budget();
  const token = await accessToken(fetcher, budget, env);
  const labelName = (env.MESSENGER_GMAIL_LABEL ?? DEFAULT_GMAIL_LABEL).trim();
  const labels = (await gmail(fetcher, budget, token, "/labels")).labels as { id: string; name: string }[] | undefined;
  // Same matching as the dashboard: a decorated name such as "💬 Messenger" still counts.
  const label = findGmailLabel(labels, labelName);
  if (!label) throw new Error(`Create the Gmail label "${labelName}" and a filter that applies it.`);

  const search = async (size: string) => {
    const params = new URLSearchParams({ labelIds: label.id, q: `${GMAIL_QUERY} ${size}`, maxResults: String(GMAIL_SYNC_BATCH) });
    return ((await gmail(fetcher, budget, token, `/messages?${params}`)).messages as { id: string; threadId: string }[] | undefined) ?? [];
  };
  const small = await search(`smaller:${GMAIL_RAW_LIMIT}`);
  const large = await search(`larger:${GMAIL_RAW_LIMIT}`);
  const all = [...small.map((m) => ({ ...m, large: false })), ...large.map((m) => ({ ...m, large: true }))];
  const refs = all.map((m) => `gmail:${m.id}`);
  const known = new Set(refs.length ? (await db.prepare(`SELECT source_ref FROM inquiries WHERE source_ref IN (${refs.map(() => "?").join(",")})`).bind(...refs).all<{ source_ref: string }>()).results.map((row) => row.source_ref) : []);
  const result: SyncResult = { stored: 0, skipped: {} };
  const skip = (reason: string) => { result.skipped[reason] = (result.skipped[reason] ?? 0) + 1; };
  // Oldest first, so conversations keep their order when several arrive at once.
  for (const item of all.filter((m) => !known.has(`gmail:${m.id}`)).reverse()) {
    if (budget.used >= budget.max) { result.note = "more mail waits for the next run"; break; }
    let parsed: ParsedEmail;
    let internalDate: unknown;
    if (item.large) {
      const meta = await gmail(fetcher, budget, token, `/messages/${item.id}?format=metadata`);
      internalDate = meta.internalDate;
      const headers = ((meta.payload as { headers?: { name: string; value: string }[] } | undefined)?.headers ?? []).map((h) => ({ key: h.name.toLowerCase(), value: h.value }));
      const from = headers.find((h) => h.key === "from")?.value ?? "";
      const address = /<([^>]+)>/.exec(from)?.[1] ?? from;
      parsed = {
        headers, subject: headers.find((h) => h.key === "subject")?.value ?? "",
        from: { address: address.trim(), name: from.replace(/<[^>]+>/, "").replace(/"/g, "").trim() },
        text: "This email is over 1 MB, so only its sender and subject are here. Open it in Gmail.",
      };
    } else {
      const full = await gmail(fetcher, budget, token, `/messages/${item.id}?format=raw`);
      internalDate = full.internalDate;
      parsed = await parse(base64UrlBytes(String(full.raw ?? "")));
    }
    const receivedAt = Number(internalDate) ? new Date(Number(internalDate)) : null;
    const outcome = await storeInboundEmail(db, env, parsed, { ref: `gmail:${item.id}`, thread: item.threadId, receivedAt }, now);
    if (outcome.stored) result.stored += 1; else skip(outcome.reason);
  }
  // After new mail, so a reply you sent is compared with their latest message.
  const replies = await syncSentReplies(db, fetcher, budget, token, now, parse);
  if (replies) result.replies = replies;
  // Last, so a reply you already sent from Gmail means no acknowledgment.
  const acknowledged = await autoAcknowledge(db, env, fetcher, budget, token, now, parse);
  if (acknowledged) result.acknowledged = acknowledged;
  return result;
}

/**
 * Emails the person who just sent the Contact form a confirmation for their
 * topic ({@link FORM_CONFIRMATIONS}) from the owner's Gmail, in the Reply
 * design, like the Capital Tax Pros contact confirmation. It joins the
 * contact's Gmail thread, or starts the one later replies join, and shows in the Messenger thread as an
 * automatic reply (the status stays New). Skipped when Gmail is not
 * connected, the sender is marked spam, automatic replies are switched off, this address got mail from
 * the Messenger in the last day, or `FORM_CONFIRMATION_LIMITS.perDay` were
 * already sent. Runs after the form has answered (`waitUntil`); errors are
 * the caller's to log.
 */
export async function confirmContactForm(env: MessengerGmailEnv, submission: { email: string; name: string; topic: string }, now = new Date(), fetcher: Fetcher = (...args) => fetch(...args), parse: Parse = postalParse): Promise<boolean> {
  const db = env.INQUIRIES_DB;
  if (!db || !messengerGmailConfigured(env) || !(await autoAckEnabled(db, env.MESSENGER_AUTO_ACK))) return false;
  // Never to someone you marked as spam (their new message stays spam).
  const latest = await db.prepare("SELECT status FROM inquiries WHERE email = ? ORDER BY created_at DESC, id DESC LIMIT 1").bind(submission.email).first<{ status: string }>();
  if (!latest || latest.status === "spam") return false;
  const line = FORM_CONFIRMATIONS[submission.topic as keyof typeof FORM_CONFIRMATIONS] ?? FORM_CONFIRMATIONS["Something else"];
  const since = new Date(now.getTime() - FORM_CONFIRMATION_LIMITS.perAddressHours * 3_600_000).toISOString();
  const recent = await db.prepare(`SELECT 1 FROM messenger_replies r JOIN inquiries i ON i.id = r.inquiry_id WHERE i.email = ? AND r.at > ? LIMIT 1`).bind(submission.email, since).first();
  if (recent) return false;
  const today = await db.prepare("SELECT COUNT(*) AS n FROM messenger_replies WHERE kind = 'auto-ack' AND at > ?").bind(new Date(now.getTime() - 86_400_000).toISOString()).first<{ n: number }>();
  if (Number(today?.n ?? 0) >= FORM_CONFIRMATION_LIMITS.perDay) return false;
  const budget = new Budget(8);
  const token = await accessToken(fetcher, budget, env);
  let template: ReplyTemplate | null = null;
  try {
    template = await loadReplyTemplate(fetcher, budget, token, env, parse);
  } catch (error) {
    console.warn("Messenger: the Reply design could not be read; confirming in plain text.", error);
  }
  // A known contact's confirmation joins their existing Gmail thread (Gmail
  // needs a matching subject for that); otherwise it starts the thread.
  const thread = await conversationThread(db, submission.email);
  const subject = thread ? thread.subject : formConfirmationSubject(submission.name);
  const reply = { to: submission.email, subject, text: ackText(submission.name, line), threadId: thread?.threadId ?? null };
  const sent = await sendWithToken(fetcher, budget, token, reply, template);
  await recordReply(db, submission.email, { subject: reply.subject, body: reply.text, at: now.toISOString(), sourceRef: sent.id ? `gmail:${sent.id}` : null, kind: "auto-ack" }, "Contact form confirmation", now);
  await adoptThread(db, submission.email, sent.threadId);
  return true;
}

/** Header value (RFC 2047 when not plain ASCII) and UTF-8 base64 body, from the shared MIME helpers. */
const headerValue = mimeHeader;
const base64Body = (text: string) => mimeBase64(new TextEncoder().encode(text));

/**
 * The draft as a MIME message: plain text and HTML alternatives, UTF-8,
 * base64 bodies. No From header, so Gmail uses the account's default
 * address and signature settings. Exported for tests.
 */
export function draftMime({ to, subject, text, html }: { to: string; subject: string; text: string; html: string }, boundary = `messenger-${crypto.randomUUID()}`): string {
  return [
    `To: ${headerValue(to)}`,
    `Subject: ${headerValue(subject)}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    base64Body(text),
    `--${boundary}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    base64Body(html),
    `--${boundary}--`,
    "",
  ].join("\r\n");
}

/**
 * A plain-text reply as MIME: UTF-8, base64 body. No From header, so Gmail
 * sends from the account's default address. Exported for tests.
 */
export function replyMime({ to, subject, text }: { to: string; subject: string; text: string }): string {
  return [
    `To: ${headerValue(to)}`,
    `Subject: ${headerValue(subject)}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    base64Body(text),
    "",
  ].join("\r\n");
}

/** Gmail's base64url `raw` encoding of a MIME message (UTF-8 safe). */
const rawMessage = (mime: string) => btoa(mime).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** A reply to send: the typed text, and the sender's Gmail thread when known. */
export interface OutgoingReply { to: string; subject: string; text: string; threadId?: string | null }
type Parse = (raw: Uint8Array) => Promise<ParsedEmail>;
const postalParse: Parse = (raw) => PostalMime.parse(raw) as Promise<ParsedEmail>;

/**
 * Reads the reply design: the Gmail draft whose subject is
 * `MESSENGER_REPLY_TEMPLATE` (default {@link REPLY_TEMPLATE_SUBJECT}). Two
 * requests. Null when there is no such draft or it has no HTML.
 */
async function loadReplyTemplate(fetcher: Fetcher, budget: Budget, token: string, env: MessengerGmailEnv, parse: Parse): Promise<ReplyTemplate | null> {
  const subject = (env.MESSENGER_REPLY_TEMPLATE ?? REPLY_TEMPLATE_SUBJECT).trim().replace(/"/g, "");
  const list = await gmail(fetcher, budget, token, `/drafts?${new URLSearchParams({ q: `subject:"${subject}"`, maxResults: "5" })}`);
  const drafts = (list.drafts as { id: string }[] | undefined) ?? [];
  for (const draft of drafts) {
    const full = await gmail(fetcher, budget, token, `/drafts/${draft.id}?format=raw`);
    const raw = String((full.message as { raw?: string } | undefined)?.raw ?? "");
    if (!raw) continue;
    const parsed = await parse(base64UrlBytes(raw));
    if ((parsed.subject ?? "").trim() !== subject || !parsed.html) continue;
    const inline: InlinePart[] = [];
    for (const item of (parsed.attachments ?? []) as { contentId?: string; mimeType?: string; filename?: string | null; content?: ArrayBuffer | Uint8Array | string }[]) {
      if (!item.contentId || !item.content || typeof item.content === "string") continue;
      inline.push({ contentId: item.contentId, mimeType: item.mimeType ?? "application/octet-stream", filename: item.filename ?? "image", content: item.content instanceof Uint8Array ? item.content : new Uint8Array(item.content) });
    }
    return { html: parsed.html, inline };
  }
  return null;
}

/** Sends one reply with an existing token, in the branded design when `template` fits, else as plain text. */
async function sendWithToken(fetcher: Fetcher, budget: Budget, token: string, reply: OutgoingReply, template: ReplyTemplate | null): Promise<{ id: string; threadId: string; branded: boolean }> {
  const html = template ? fillReplyTemplate(template, reply.text) : null;
  const mime = html && template ? templateReplyMime({ ...reply, html, inline: template.inline }) : replyMime(reply);
  const result = await gmail(fetcher, budget, token, "/messages/send", { method: "POST", body: { raw: rawMessage(mime), ...(reply.threadId ? { threadId: reply.threadId } : {}) } });
  return { id: String(result.id ?? ""), threadId: String(result.threadId ?? ""), branded: Boolean(html) };
}

/**
 * Sends a reply from the owner's Gmail, in the branded reply design read
 * from Gmail drafts (plain text when that draft is missing), in the sender's
 * Gmail thread when `threadId` is known. Four requests at most. Called only
 * by the owner's Send and quick-reply buttons. Returns Gmail's ids.
 */
export async function sendGmailMessage(env: MessengerGmailEnv, reply: OutgoingReply, fetcher: Fetcher = (...args) => fetch(...args), parse: Parse = postalParse): Promise<{ id: string; threadId: string; branded: boolean }> {
  const budget = new Budget(8);
  const token = await accessToken(fetcher, budget, env);
  let template: ReplyTemplate | null = null;
  try {
    template = await loadReplyTemplate(fetcher, budget, token, env, parse);
  } catch (error) {
    // Still send what you typed, as plain text; the response says it went unbranded.
    console.warn("Messenger: the Reply design could not be read; sending plain text.", error);
  }
  return sendWithToken(fetcher, budget, token, reply, template);
}

/**
 * Saves a draft in the owner's Gmail (one token request plus one draft
 * request) and returns a link that opens it. `threadId` joins the sender's
 * Gmail thread when the conversation came from Gmail.
 */
export async function createGmailDraft(env: MessengerGmailEnv, draft: { to: string; subject: string; text: string; html: string; threadId?: string | null }, fetcher: Fetcher = (...args) => fetch(...args)): Promise<{ draftId: string; openUrl: string }> {
  const budget = new Budget(5);
  const token = await accessToken(fetcher, budget, env);
  const raw = rawMessage(draftMime(draft));
  const result = await gmail(fetcher, budget, token, "/drafts", { method: "POST", body: { message: { raw, ...(draft.threadId ? { threadId: draft.threadId } : {}) } } });
  const messageId = String((result.message as { id?: string } | undefined)?.id ?? "");
  return { draftId: String(result.id ?? ""), openUrl: `https://mail.google.com/mail/?authuser=${encodeURIComponent(REPLY_FROM)}#drafts${messageId ? `?compose=${encodeURIComponent(messageId)}` : ""}` };
}
