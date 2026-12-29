/**
 * The Messenger's connection to the owner's Gmail (#251): one Google grant,
 * the reply design, sending, and drafts. What is read from Gmail and when is
 * in `lib/messenger-jobs.ts`.
 *
 * - **Sending:** {@link gmailOutgoing} sends what the shared messenger wrote,
 *   in the person's Gmail thread when known, so it also appears in Sent mail.
 * - **Drafting:** the same adapter, and {@link createGmailDraft} for the "What
 *   I need from you" email, save a draft to review and send in Gmail.
 * - **Design:** {@link GmailConnection.design} reads the owner's Reply design
 *   from Gmail drafts (`lib/messenger-reply-template.ts`).
 *
 * Access is the Messenger's own Google grant (`MESSENGER_GOOGLE_REFRESH_TOKEN`,
 * from `node scripts/google-consent.mjs <client.json> --messenger`) on the same
 * OAuth client as the dashboard, so the dashboard grant stays read-only and
 * each grant can be revoked on its own. `gmail.compose` covers sending and
 * drafts. Nothing here changes labels, marks mail read, or deletes.
 */
import PostalMime from "postal-mime";
import type { OutgoingMail } from "@gemsforge/messenger";
import { exchangeRefreshToken, GRANT_EXPIRED } from "./owner-dashboard-google.ts";
import { Budget, type Fetcher } from "./owner-dashboard-sources.ts";
import { REPLY_FROM } from "./inquiry-content.ts";
import type { InquiryEnv } from "./inquiry-server.ts";
import { REPLY_TEMPLATE_SUBJECT, emailMime, type InlinePart, type ReplyTemplate } from "./messenger-reply-template.ts";
import type { ParsedEmail } from "./messenger-content.ts";

/** Scopes of the Messenger grant: read labelled mail, send, and save drafts. Must match the consent helper's `MESSENGER_SCOPES`. */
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
  /** `off` stops every automatic reply. */
  MESSENGER_AUTO_ACK?: string;
}

/** Shown when the Messenger grant is missing. */
export const GMAIL_NOT_SET = "Gmail is not connected to the Messenger yet. See docs/owner-inbox.md.";

const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";

export type Parse = (raw: Uint8Array) => Promise<ParsedEmail>;
/** Reads a raw email. */
export const postalParse: Parse = (raw) => PostalMime.parse(raw) as Promise<ParsedEmail>;
export const webFetch: Fetcher = (...args) => fetch(...args);

/** True when the Messenger grant is set, so the Worker may read Gmail, send and save drafts. */
export function messengerGmailConfigured(env: MessengerGmailEnv): boolean {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.MESSENGER_GOOGLE_REFRESH_TOKEN);
}

/** Gmail for one request or cron run: one access token, one read of the design, one request budget. */
export interface GmailConnection {
  budget: Budget;
  /** An authenticated request to the Gmail API. Throws `Gmail returned HTTP <status>` when Gmail refuses it. */
  call(path: string, init?: { method?: string; body?: unknown }): Promise<Record<string, unknown>>;
  /** The Reply design from Gmail drafts, or null when there is no such draft or it has no HTML. */
  design(): Promise<ReplyTemplate | null>;
  parse: Parse;
}

/** Opens Gmail with the Messenger grant. Nothing is requested before the first call. */
export function connectGmail(env: MessengerGmailEnv, { fetcher = webFetch, parse = postalParse, budget = new Budget(8) }: { fetcher?: Fetcher; parse?: Parse; budget?: Budget } = {}): GmailConnection {
  let token: Promise<string> | undefined;
  let design: Promise<ReplyTemplate | null> | undefined;
  const signIn = async () => {
    if (!messengerGmailConfigured(env)) throw new Error(GMAIL_NOT_SET);
    return exchangeRefreshToken(fetcher, budget, { clientId: env.GOOGLE_CLIENT_ID!, clientSecret: env.GOOGLE_CLIENT_SECRET!, refreshToken: env.MESSENGER_GOOGLE_REFRESH_TOKEN! });
  };
  const call: GmailConnection["call"] = async (path, init = {}) => {
    const access = await (token ??= signIn());
    budget.take();
    const response = await fetcher(`${GMAIL}${path}`, {
      method: init.method ?? "GET",
      headers: { Authorization: `Bearer ${access}`, ...(init.body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    // 401 means the grant was revoked or expired.
    if (response.status === 401) throw new Error(GRANT_EXPIRED);
    if (!response.ok) throw new Error(`Gmail returned HTTP ${response.status}`);
    return await response.json() as Record<string, unknown>;
  };
  return { budget, call, parse, design: () => (design ??= readDesign(call, parse, env)) };
}

/** Reads the draft whose subject is `MESSENGER_REPLY_TEMPLATE` (default {@link REPLY_TEMPLATE_SUBJECT}), with its inline images. */
async function readDesign(call: GmailConnection["call"], parse: Parse, env: MessengerGmailEnv): Promise<ReplyTemplate | null> {
  const subject = (env.MESSENGER_REPLY_TEMPLATE ?? REPLY_TEMPLATE_SUBJECT).trim().replace(/"/g, "");
  const list = await call(`/drafts?${new URLSearchParams({ q: `subject:"${subject}"`, maxResults: "5" })}`);
  for (const draft of (list.drafts as { id: string }[] | undefined) ?? []) {
    const full = await call(`/drafts/${draft.id}?format=raw`);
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

/** Decodes Gmail's base64url `raw` field to bytes for the MIME parser. */
export function base64UrlBytes(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}
/** Gmail's base64url `raw` encoding of a MIME message (ASCII). */
const rawMessage = (mime: string) => btoa(mime).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

interface GmailEmail { to: string; subject: string; text: string; html: string; threadRef: string | null }

/** The message as Gmail's API takes it. `threadId` keeps it in the person's thread. */
const gmailMessage = ({ threadRef, ...email }: GmailEmail, inline: InlinePart[] = []) => ({ raw: rawMessage(emailMime({ ...email, inline })), ...(threadRef ? { threadId: threadRef } : {}) });

/** Saves a draft in the owner's Gmail and returns a link that opens it. Never sends. */
export async function createGmailDraft(gmail: GmailConnection, email: GmailEmail, inline: InlinePart[] = []): Promise<{ url: string }> {
  const result = await gmail.call("/drafts", { method: "POST", body: { message: gmailMessage(email, inline) } });
  const messageId = String((result.message as { id?: string } | undefined)?.id ?? "");
  return { url: `https://mail.google.com/mail/?authuser=${encodeURIComponent(REPLY_FROM)}#drafts${messageId ? `?compose=${encodeURIComponent(messageId)}` : ""}` };
}

/**
 * How the shared messenger sends and drafts. Attaches the design's images
 * the email uses; the design was read to write the email, so this asks Gmail
 * for nothing more.
 */
export function gmailOutgoing(gmail: GmailConnection): OutgoingMail {
  const inline = async (html: string) => (html.includes("cid:") ? (await gmail.design())?.inline : undefined);
  return {
    async send(email) {
      const result = await gmail.call("/messages/send", { method: "POST", body: gmailMessage(email, await inline(email.html)) });
      return { sourceRef: result.id ? `gmail:${result.id}` : null, threadRef: result.threadId ? String(result.threadId) : null };
    },
    async saveDraft(email) {
      return createGmailDraft(gmail, email, await inline(email.html));
    },
  };
}
