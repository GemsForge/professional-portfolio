/**
 * Branded reply template for Messenger mail (#251). The owner designs the
 * look in Gmail: a draft whose subject is {@link REPLY_TEMPLATE_SUBJECT}
 * (override with the Worker variable `MESSENGER_REPLY_TEMPLATE`) holding the
 * green "Client correspondence / REPLY" banner and the signature card. Every
 * reply the Messenger sends (Send, quick replies, automatic acknowledgments)
 * puts the typed text into that design, keeping the logo and icons as inline
 * images. Edit the draft in Gmail to change the design; no deploy needed.
 *
 * Where the text goes: `[MESSAGE]` in the draft if present; otherwise the
 * start of the first section after the banner heading (replacing the blank
 * lines left there). Without the draft, replies go out as plain text.
 */

/** Subject of the Gmail draft used as the reply design. */
export const REPLY_TEMPLATE_SUBJECT = "Reply - Simple w/ Signature";
/** Text in the draft that marks where the message goes. */
export const MESSAGE_MARKER = "[MESSAGE]";

/** An inline image of the template, referenced from its HTML by `cid:`. */
export interface InlinePart { contentId: string; mimeType: string; filename: string; content: Uint8Array }
/** The reply design read from Gmail. */
export interface ReplyTemplate { html: string; inline: InlinePart[] }

/** Escapes text for HTML. */
const escape = (text: string) => text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Plain text as HTML paragraphs: blank lines split paragraphs, single newlines become `<br>`. */
export function textToHtml(text: string): string {
  return text.trim().split(/\n\s*\n/).map((block) => `<p style="margin:0 0 16px">${escape(block.trim()).replace(/\n/g, "<br>")}</p>`).join("");
}

/**
 * The template's HTML with `text` in place, or null when no place is found
 * (then the reply goes out as plain text).
 */
export function fillReplyTemplate(template: ReplyTemplate, text: string): string | null {
  const body = textToHtml(text);
  if (template.html.includes(MESSAGE_MARKER)) return template.html.replace(MESSAGE_MARKER, () => body); // a function, so "$&" in text stays literal
  // First cell after the banner heading; its leading blank lines are the gap
  // left for the message, so the message replaces them rather than sitting below them.
  const slot = /(<\/h1>[\s\S]*?<td\b[^>]*>)(?:\s|<br\s*\/?>)*/i.exec(template.html);
  if (!slot) return null;
  const start = slot.index + slot[1].length;
  const end = slot.index + slot[0].length;
  return `${template.html.slice(0, start)}${body}<br>${template.html.slice(end)}`;
}

/** Base64 of bytes, wrapped at 76 characters as MIME requires. Shared by every Messenger MIME builder. */
export function mimeBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary).replace(/.{76}/g, "$&\r\n");
}

/** Header-safe value (RFC 2047 for non-ASCII). Shared by every Messenger MIME builder. */
export function mimeHeader(value: string): string {
  const clean = value.replace(/[\r\n]+/g, " ").trim();
  return /^[\x20-\x7e]*$/.test(clean) ? clean : `=?UTF-8?B?${btoa(String.fromCharCode(...new TextEncoder().encode(clean)))}?=`;
}

/**
 * The branded reply as MIME: multipart/related with the text and HTML
 * alternatives and the template's inline images. No From header, so Gmail
 * sends from the account's default address. Exported for tests.
 */
export function templateReplyMime({ to, subject, text, html, inline }: { to: string; subject: string; text: string; html: string; inline: InlinePart[] }, id = crypto.randomUUID()): string {
  const related = `related-${id}`;
  const alternative = `alt-${id}`;
  const utf8 = (value: string) => mimeBase64(new TextEncoder().encode(value));
  const lines = [
    `To: ${mimeHeader(to)}`,
    `Subject: ${mimeHeader(subject)}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/related; boundary="${related}"`,
    "",
    `--${related}`,
    `Content-Type: multipart/alternative; boundary="${alternative}"`,
    "",
    `--${alternative}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    utf8(text),
    `--${alternative}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    utf8(html),
    `--${alternative}--`,
  ];
  for (const part of inline) {
    const cid = part.contentId.replace(/^<|>$/g, "");
    // ASCII only, so an image named with accents or emoji can't break the message (btoa throws on non-Latin-1).
    const filename = part.filename.replace(/[^\x20-\x7e]|["\\\r\n]/g, "_") || "image";
    lines.push(
      `--${related}`,
      `Content-Type: ${part.mimeType.replace(/[^\w.+/-]/g, "")}; name="${filename}"`,
      "Content-Transfer-Encoding: base64",
      `Content-ID: <${cid}>`,
      `Content-Disposition: inline; filename="${filename}"`,
      "",
      mimeBase64(part.content),
    );
  }
  lines.push(`--${related}--`, "");
  return lines.join("\r\n");
}
