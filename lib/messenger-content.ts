/**
 * This site's own Messenger wording and limits (#251), shared by the Worker
 * and the Studio pages. How conversations, statuses, replies, templates and
 * the trash work is in `@gemsforge/messenger` (#543).
 *
 * Two channels feed the Messenger: the Contact form (`site-contact`) and
 * email the owner's Gmail labels for it (`email`), read by a Worker cron
 * (`lib/messenger-jobs.ts`).
 */
import { CONTROL_CHARS, EMAIL_PATTERN, LIMITS, type InquiryTopic } from "./inquiry-content.ts";
import { safeFirstName } from "@gemsforge/messenger";
import { SIGNATURE_BOOKING_URL } from "./booking-content.ts";

/** Owner-only Messenger API (conversations, one thread, thread changes). */
export const OWNER_MESSENGER_API = "/api/owner/messenger";

/** Channels a message can arrive on, with owner-facing names. */
export const CHANNEL_LABELS: Record<string, string> = {
  "site-contact": "Contact form",
  email: "Email",
};

/** Emails stored per sender address in 24 hours; the rest stay in Gmail, just not in the Messenger. */
export const EMAIL_RATE_LIMIT = { max: 20, windowHours: 24 } as const;
/** Gmail sync cron; must equal `MESSENGER_CRON` in scripts/deploy-target.mjs (a test checks). */
export const MESSENGER_CRON = "*/10 * * * *";
/** Gmail label the owner's filter applies to mail the Messenger should read. */
export const DEFAULT_GMAIL_LABEL = "Messenger";
/**
 * Gmail search for one sync: labelled mail from the last 30 days that the
 * owner did not send. Larger emails (over 1 MB, usually attachments) are
 * read by headers only and stored as a pointer to Gmail.
 */
export const GMAIL_QUERY = "-from:me newer_than:30d";
export const GMAIL_RAW_LIMIT = "1M";
/** Labelled messages one sync looks at; Workers Free allows 50 subrequests a run. */
export const GMAIL_SYNC_BATCH = 20;
/** Subject length kept as the message topic. */
export const SUBJECT_LIMIT = 200;
/** Stored as `consent_version` for email: the sender chose to write, so no form consent applies. */
export const EMAIL_CONSENT = "email";
/** "Hi Ada,", then the text. The shared messenger fills in the name, or "there" when it isn't a plain first name. */
export const greeting = (text: string) => `Hi {{first_name}},\n\n${text}`;

/**
 * Short acknowledgments (#251). Quick replies send one in a click; the sync
 * sends {@link AUTO_ACK} to a new conversation left unopened for
 * `ACK_TIMING.afterMinutes`. Neither changes the status: you still owe a
 * real reply. Each is sent after a {@link greeting}, in the reply design.
 */
export const QUICK_REPLIES = [
  { id: "received", label: "Message received", text: "Thank you for your message. I’ve received it and will respond within one business day." },
  { id: "today", label: "Reply today", text: "Thank you for your message. I’ll respond by the end of the day." },
  { id: "reviewing", label: "Reviewing now", text: "Thank you for sending this. I’m reviewing it now and will follow up with next steps shortly." },
] as const;
/** The automatic acknowledgment's text. */
export const AUTO_ACK = QUICK_REPLIES[0].text;
/**
 * When the sync acknowledges a new conversation: its latest message is at
 * least `afterMinutes` old and unopened, but not older than `maxAgeHours`
 * (so turning it on never mails an old backlog), and you have never replied.
 */
export const ACK_TIMING = { afterMinutes: 10, maxAgeHours: 2, perRun: 5 } as const;
/**
 * Confirmation emailed right after someone sends the Contact form, one per
 * topic (modelled on the Capital Tax Pros contact confirmation, which names
 * the visitor's topic). It does not repeat their message, so a form filled in
 * with someone else's address cannot carry text to them.
 */
export const FORM_CONFIRMATIONS: Record<InquiryTopic, string> = {
  "A role or interview": "Thanks for reaching out about a role. I got your message and usually reply within two working days. If it helps, send the job description or a link to the posting in a reply to this email.",
  // The booking link is written out, so it works even when the email goes out as plain text without the signature's button.
  "A client project": `Thanks for telling me about your project. I got your message and usually reply within two working days with next steps. If you’d rather talk it through, you can book a call: ${SIGNATURE_BOOKING_URL}`,
  "Something else": "Thanks for reaching out. I got your message and usually reply within two working days.",
};
/** Limits on Contact-form confirmations: one per address per day, and a daily total, so the form can't be used to mail lists of strangers. */
export const FORM_CONFIRMATION_LIMITS = { perAddressHours: 24, perDay: 50 } as const;

/**
 * Subject of the Contact-form confirmation. It is the first email they get,
 * so not "Re:"; modelled on the Capital Tax Pros confirmation subject
 * ("Thanks for reaching out, {first name} — {business}").
 */
export function formConfirmationSubject(name: string): string {
  const first = safeFirstName(name);
  return first ? `Thanks for reaching out, ${first} — GemsForge` : "Thanks for reaching out — GemsForge";
}

/** An address in the form it is stored, or null when it is not a valid one. */
export function contactAddress(value: string | null): string | null {
  const email = (value ?? "").trim().toLowerCase();
  return email && email.length <= LIMITS.email && EMAIL_PATTERN.test(email) ? email : null;
}

/**
 * Templates link that pre-fills the "What I need from you" email for a
 * contact: first name, project (the conversation topic, unless it is a
 * generic form topic), and the address Templates offers a Gmail draft to.
 */
export function templateReplyUrl(contact: { email: string; name: string; topic: string }): string {
  const params = new URLSearchParams({ to: contact.email, firstName: contact.name.split(/\s+/)[0] ?? "" });
  const project = contact.topic.replace(/^(re|fwd?):\s*/i, "").trim();
  if (project && !/^(a role or interview|a client project|something else|\(no subject\))$/i.test(project)) params.set("project", project.slice(0, 160));
  return `/admin/templates?${params}`;
}

/** Values Templates accepts from a Messenger link; anything invalid is dropped. */
export function templatePrefill(search: string): { to: string | null; firstName: string; project: string } {
  const params = new URLSearchParams(search);
  const clean = (value: string | null, limit: number) => (value ?? "").replace(CONTROL_CHARS, "").replace(/\s+/g, " ").trim().slice(0, limit);
  return { to: contactAddress(params.get("to")), firstName: clean(params.get("firstName"), 60), project: clean(params.get("project"), 160) };
}

/** Parsed email fields the Messenger reads; matches `postal-mime`'s result shape. */
export interface ParsedEmail {
  headers?: { key: string; value: string }[];
  from?: { address?: string; name?: string } | null;
  subject?: string;
  text?: string;
  html?: string;
  attachments?: unknown[];
}

/** A stored email message, or why it was not stored. */
export type InboundEmail =
  | { ok: true; record: { name: string; email: string; topic: string; message: string } }
  | { ok: false; reason: "automated" | "no-sender" };

const NO_REPLY = /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounces?)([+._-].*)?@/i;

/** True for auto-replies, bounces, and list or bulk mail, which do not start a conversation. */
export function isAutomatedEmail(email: ParsedEmail, sender: string): boolean {
  const header = (key: string) => email.headers?.find((item) => item.key === key)?.value.trim().toLowerCase() ?? "";
  const auto = header("auto-submitted");
  if (auto && auto !== "no") return true;
  if (/^(bulk|list|junk|auto_reply)$/.test(header("precedence"))) return true;
  if (header("list-id") || header("list-unsubscribe") || header("x-autoreply") || header("x-autorespond")) return true;
  return NO_REPLY.test(sender);
}

/** Rough HTML-to-text for emails that have no plain-text part. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>|<\/(p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")
    .replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n");
}

/**
 * Turns a parsed inbound email into a Messenger message. The sender is the
 * `From` address. Text is plain text
 * only, control characters are removed, and the body is capped at
 * `LIMITS.message` with a note that the full email is in the mailbox.
 * Attachments are never stored; the message says how many there were.
 */
export function inboundEmailRecord(email: ParsedEmail): InboundEmail {
  const sender = (email.from?.address ?? "").trim().toLowerCase();
  if (!sender || sender.length > LIMITS.email || !EMAIL_PATTERN.test(sender)) return { ok: false, reason: "no-sender" };
  if (isAutomatedEmail(email, sender)) return { ok: false, reason: "automated" };
  const oneLine = (value: string, limit: number) => value.replace(CONTROL_CHARS, "").replace(/\s+/g, " ").trim().slice(0, limit);
  const name = oneLine(email.from?.name ?? "", LIMITS.name) || sender.split("@")[0]!.slice(0, LIMITS.name);
  const topic = oneLine(email.subject ?? "", SUBJECT_LIMIT) || "(no subject)";
  const raw = email.text?.trim() ? email.text : htmlToText(email.html ?? "");
  let body = raw.replace(/\r\n?/g, "\n").replace(new RegExp(CONTROL_CHARS.source, "g"), "").trim();
  const attachments = email.attachments?.length ?? 0;
  const notes: string[] = [];
  if (attachments) notes.push(`${attachments} attachment${attachments === 1 ? "" : "s"} not stored here. Open the email in your mailbox.`);
  const trimmedNote = "[Trimmed. The full email is in your mailbox.]";
  const room = LIMITS.message - notes.join("\n").length - trimmedNote.length - 4;
  if (body.length > room) {
    notes.unshift(trimmedNote);
    body = body.slice(0, room).trimEnd();
  }
  if (!body) body = "(This email has no text. Open it in your mailbox.)";
  const message = [body, ...notes].join("\n\n");
  return { ok: true, record: { name, email: sender, topic, message } };
}
