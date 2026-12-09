/**
 * Owner inbox rules (#167), shared by the Worker (`lib/inquiry-server.ts`), the
 * owner inbox page, and the public Contact form. Pure and isomorphic.
 *
 * Owner decisions recorded on issue #167 (2026-12-07):
 * - Retention: spam is deleted 30 days after it is marked spam; closed
 *   inquiries 24 months after they are closed. The owner can delete sooner.
 * - Replies are written from `forgekeeper@gemsforge.com`; nothing is sent
 *   automatically.
 * - The form sits beside the Email Diamond link, which stays the fallback.
 * - Spam protection: Cloudflare Turnstile, a honeypot field, and a per-sender
 *   rate limit on a salted hash (no IP address is stored).
 */

/** Public endpoint the Contact form posts to. */
export const INQUIRY_API = "/api/inquiries";
/** Owner-only inbox API. */
export const OWNER_INQUIRY_API = "/api/owner/inquiries";

/** Address the owner replies from (owner decision, #167). */
export const REPLY_FROM = "forgekeeper@gemsforge.com";

/** Version of the consent wording below; stored with every inquiry. */
export const CONSENT_VERSION = "2026-12-07";
/** What the visitor agrees to. Change CONSENT_VERSION whenever this changes. */
export const CONSENT_TEXT =
  "I agree that GemsForge stores this message to reply to me. It is deleted 24 months after the conversation is closed, or sooner on request.";

/** Spam is kept 30 days after it is marked spam; closed inquiries 24 calendar months after closing. */
export const RETENTION = { spamDays: 30, closedMonths: 24 } as const;
/** Accepted submissions per sender hash in 24 hours. */
export const RATE_LIMIT = { max: 5, windowHours: 24 } as const;

export const INQUIRY_TOPICS = ["A role or interview", "A client project", "Something else"] as const;
export type InquiryTopic = (typeof INQUIRY_TOPICS)[number];

/**
 * Message statuses. New, Needs reply (stored as `triaged`), and Replied are set
 * automatically by the Messenger (#251, `lib/messenger-status.ts`); Closed and
 * Spam are yours. `waiting` was retired in migration 0003 (it meant Replied);
 * the database still allows it so a rolled-back Worker keeps working.
 */
export const INQUIRY_STATUSES = ["new", "triaged", "replied", "closed", "spam"] as const;
export type InquiryStatus = (typeof INQUIRY_STATUSES)[number];

/** Owner-facing status names. */
export const STATUS_LABELS: Record<InquiryStatus, string> = {
  new: "New",
  triaged: "Needs reply",
  replied: "Replied",
  closed: "Closed",
  spam: "Spam",
};

export const LIMITS = { name: 100, email: 254, message: 4000, nextAction: 280, note: 1000, search: 100 } as const;

export interface InquirySubmission {
  name: string;
  email: string;
  topic: InquiryTopic;
  message: string;
}

export interface FieldError {
  field: "name" | "email" | "topic" | "message" | "consent" | "form";
  message: string;
}

export type SubmissionCheck =
  | { ok: true; submission: InquirySubmission; honeypot: boolean; token: string }
  | { ok: false; errors: FieldError[] };

/** A reply-able address; shared with the Messenger email channel (#251). */
export const EMAIL_PATTERN = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[A-Za-z]{2,}$/;
/** Control characters other than tab and newline never belong in a message. */
export const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

/**
 * Checks a Contact form submission from an untrusted source. Text is trimmed,
 * `\r\n` becomes `\n`, and every field has a length cap. `website` is the
 * honeypot: humans never see it, so any value marks the request as automated.
 */
export function validateSubmission(input: unknown): SubmissionCheck {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { ok: false, errors: [{ field: "form", message: "Send the form as JSON." }] };
  }
  const record = input as Record<string, unknown>;
  const text = (value: unknown) => (typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim() : "");
  const name = text(record.name);
  const email = text(record.email).toLowerCase();
  const topic = text(record.topic);
  const message = text(record.message);
  const errors: FieldError[] = [];
  if (!name || name.length > LIMITS.name || CONTROL_CHARS.test(name) || name.includes("\n")) {
    errors.push({ field: "name", message: `Enter your name (up to ${LIMITS.name} characters).` });
  }
  if (!EMAIL_PATTERN.test(email) || email.length > LIMITS.email) errors.push({ field: "email", message: "Enter an email address I can reply to, like name@example.com." });
  if (!(INQUIRY_TOPICS as readonly string[]).includes(topic)) errors.push({ field: "topic", message: "Choose what this is about." });
  if (message.length < 10 || message.length > LIMITS.message || CONTROL_CHARS.test(message)) {
    errors.push({ field: "message", message: `Write a message between 10 and ${LIMITS.message} characters.` });
  }
  if (record.consent !== true) errors.push({ field: "consent", message: "Agree to the storage note so I can keep your message and reply." });
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    submission: { name, email, topic: topic as InquiryTopic, message },
    honeypot: typeof record.website === "string" && record.website.trim() !== "",
    token: typeof record.turnstileToken === "string" ? record.turnstileToken : "",
  };
}

export interface OwnerUpdate {
  status?: InquiryStatus;
  nextAction?: string;
  note?: string;
}

/** Checks an owner PATCH body. At least one field must be present. */
export function validateOwnerUpdate(input: unknown): { ok: true; update: OwnerUpdate } | { ok: false; error: string } {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return { ok: false, error: "Send the change as JSON." };
  const record = input as Record<string, unknown>;
  const update: OwnerUpdate = {};
  if (record.status !== undefined) {
    if (!(INQUIRY_STATUSES as readonly unknown[]).includes(record.status)) return { ok: false, error: "Choose a valid status." };
    update.status = record.status as InquiryStatus;
  }
  if (record.nextAction !== undefined) {
    if (typeof record.nextAction !== "string" || record.nextAction.trim().length > LIMITS.nextAction) return { ok: false, error: `Keep the next action under ${LIMITS.nextAction} characters.` };
    update.nextAction = record.nextAction.trim();
  }
  if (record.note !== undefined) {
    if (typeof record.note !== "string" || !record.note.trim() || record.note.trim().length > LIMITS.note) return { ok: false, error: `Notes are 1 to ${LIMITS.note} characters.` };
    update.note = record.note.trim();
  }
  if (!Object.keys(update).length) return { ok: false, error: "Nothing to change." };
  return { ok: true, update };
}

/**
 * Gmail compose link that writes the reply from `REPLY_FROM`, with the
 * visitor's address and a `Re:` subject filled in. Opening it sends nothing.
 */
export function replyComposeUrl(inquiry: { email: string; topic: string; name: string }): string {
  const subject = /^re:/i.test(inquiry.topic) ? inquiry.topic : `Re: ${inquiry.topic}`;
  return gmailComposeUrl({ to: inquiry.email, subject, body: `Hi ${inquiry.name.split(/\s+/)[0]},\n\n` });
}

/**
 * Gmail compose link signed in as `REPLY_FROM`. Used by the inbox reply and
 * by Templates when the Messenger hands over a contact (#251). Opening it
 * sends nothing; the owner reviews and sends in Gmail.
 */
export function gmailComposeUrl({ to, subject, body = "" }: { to: string; subject: string; body?: string }): string {
  const url = new URL("https://mail.google.com/mail/");
  url.searchParams.set("authuser", REPLY_FROM);
  url.searchParams.set("view", "cm");
  url.searchParams.set("fs", "1");
  url.searchParams.set("to", to);
  url.searchParams.set("su", subject);
  if (body) url.searchParams.set("body", body);
  return url.toString();
}

/** ISO time `days` before `now`; rows older than this are past retention. */
export function cutoff(now: Date, days: number): string {
  return new Date(now.getTime() - days * 86_400_000).toISOString();
}

/**
 * ISO time `months` calendar months before `now` (UTC), so "24 months" holds
 * across leap years. A day that does not exist in the target month clamps to
 * that month's last day (for example 31 March minus one month is 28 or 29 February).
 */
export function monthsBefore(now: Date, months: number): string {
  const target = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, 1, now.getUTCHours(), now.getUTCMinutes(), now.getUTCSeconds(), now.getUTCMilliseconds()));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(now.getUTCDate(), lastDay));
  return target.toISOString();
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/**
 * The Contact form markup for the `<!--inquiry-->` slot. Every field has a
 * visible label, required fields say so, and results are announced through a
 * polite status region. The honeypot is hidden from people and assistive tech.
 * `/assets/inquiry-form.js` submits it; without JavaScript the note points to
 * the email link.
 */
export function renderInquiryForm(siteKey: string): string {
  const topics = INQUIRY_TOPICS.map((topic) => `<option>${escapeHtml(topic)}</option>`).join("");
  return `<section class="inquiry" aria-labelledby="inquiry-heading">
<h3 id="inquiry-heading">Or send a message here</h3>
<form class="inquiry-form" data-inquiry-form data-endpoint="${INQUIRY_API}" novalidate>
<p class="inquiry-hint">All fields are required.</p>
<div class="inquiry-field"><label for="inquiry-name">Your name</label><input id="inquiry-name" name="name" autocomplete="name" maxlength="${LIMITS.name}" required></div>
<div class="inquiry-field"><label for="inquiry-email">Email to reply to</label><input id="inquiry-email" name="email" type="email" autocomplete="email" maxlength="${LIMITS.email}" required></div>
<div class="inquiry-field"><label for="inquiry-topic">What it’s about</label><select id="inquiry-topic" name="topic" required><option value="">Choose one</option>${topics}</select></div>
<div class="inquiry-field"><label for="inquiry-message">Message</label><textarea id="inquiry-message" name="message" rows="6" minlength="10" maxlength="${LIMITS.message}" required></textarea></div>
<div class="inquiry-trap" aria-hidden="true"><label for="inquiry-website">Leave this empty</label><input id="inquiry-website" name="website" tabindex="-1" autocomplete="off"></div>
<div class="inquiry-consent"><input id="inquiry-consent" name="consent" type="checkbox" required><label for="inquiry-consent">${escapeHtml(CONSENT_TEXT)}</label></div>
<div class="cf-turnstile" data-sitekey="${escapeHtml(siteKey)}" data-theme="auto"></div>
<button class="button" type="submit">Send message</button>
<p class="inquiry-status" role="status" aria-live="polite"></p>
<noscript><p>This form needs JavaScript. Please use Email Diamond instead.</p></noscript>
</form>
<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>
<script src="/assets/inquiry-form.js" defer></script>
</section>`;
}

const SLOT = /<!--inquiry-->[\s\S]*?<!--\/inquiry-->/;

/** Fills the Contact page slot; the page is unchanged when it has no slot. */
export function applyInquiryForm(html: string, siteKey: string | null): string {
  if (!SLOT.test(html)) return html;
  return html.replace(SLOT, () => `<!--inquiry-->${siteKey ? renderInquiryForm(siteKey) : ""}<!--/inquiry-->`);
}
