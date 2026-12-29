/**
 * The look of Messenger mail (#251), and the MIME messages Gmail sends. The
 * owner designs the look in Gmail: a draft whose subject is
 * {@link REPLY_TEMPLATE_SUBJECT} (override with the Worker variable
 * `MESSENGER_REPLY_TEMPLATE`) holding the green "Client correspondence /
 * REPLY" banner and the signature card. The shared messenger puts every
 * reply, quick reply, automatic reply and custom template into that design,
 * with its logo and icons as inline images. Edit the draft in Gmail to change
 * the design; no deploy needed.
 *
 * Where the words go: `[MESSAGE]` in the draft if present; otherwise the
 * start of the first section after the banner heading (replacing the blank
 * lines left there). Without the draft, mail goes out undecorated.
 */

/** Subject of the Gmail draft used as the reply design. */
export const REPLY_TEMPLATE_SUBJECT = "Reply - Simple w/ Signature";
/** Text in the draft that marks where the message goes. */
export const MESSAGE_MARKER = "[MESSAGE]";
/** Where `@gemsforge/messenger` puts the words in a design. */
export const DESIGN_MARKER = "{{message}}";

/** An inline image of the design, referenced from its HTML by `cid:`. */
export interface InlinePart { contentId: string; mimeType: string; filename: string; content: Uint8Array }
/** The reply design read from Gmail. */
export interface ReplyTemplate { html: string; inline: InlinePart[] }

/**
 * The draft's HTML with {@link DESIGN_MARKER} where the words go, or null
 * when it has no place for them (then mail goes out undecorated).
 */
export function replyDesign(html: string): string | null {
  if (html.includes(MESSAGE_MARKER)) return html.replace(MESSAGE_MARKER, DESIGN_MARKER);
  // First cell after the banner heading; its leading blank lines are the gap
  // left for the message, so the message replaces them rather than sitting below them.
  const slot = /(<\/h1>[\s\S]*?<td\b[^>]*>)(?:\s|<br\s*\/?>)*/i.exec(html);
  if (!slot) return null;
  return `${html.slice(0, slot.index)}${slot[1]}${DESIGN_MARKER}<br>${html.slice(slot.index + slot[0].length)}`;
}

/** Base64 of bytes, wrapped at 76 characters as MIME requires. */
function mimeBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary).replace(/.{76}/g, "$&\r\n");
}

/** Header-safe value (RFC 2047 for non-ASCII). */
function mimeHeader(value: string): string {
  const clean = value.replace(/[\r\n]+/g, " ").trim();
  return /^[\x20-\x7e]*$/.test(clean) ? clean : `=?UTF-8?B?${btoa(String.fromCharCode(...new TextEncoder().encode(clean)))}?=`;
}

/**
 * An email as MIME: plain text and HTML alternatives, plus the inline images
 * its HTML uses (a custom template written as a whole page uses none of the
 * design's). No From header, so Gmail sends from the account's default address.
 */
export function emailMime({ to, subject, text, html, inline = [] }: { to: string; subject: string; text: string; html: string; inline?: InlinePart[] }, id: string = crypto.randomUUID()): string {
  const related = `related-${id}`;
  const alternative = `alt-${id}`;
  const cid = (part: InlinePart) => part.contentId.replace(/^<|>$/g, "");
  const images = inline.filter((part) => html.includes(`cid:${cid(part)}`));
  const body = (type: string, value: string) => [
    `--${alternative}`,
    `Content-Type: ${type}; charset=UTF-8`,
    "Content-Transfer-Encoding: base64",
    "",
    mimeBase64(new TextEncoder().encode(value)),
  ];
  const lines = [
    `To: ${mimeHeader(to)}`,
    `Subject: ${mimeHeader(subject)}`,
    "MIME-Version: 1.0",
    ...(images.length ? [`Content-Type: multipart/related; boundary="${related}"`, "", `--${related}`] : []),
    `Content-Type: multipart/alternative; boundary="${alternative}"`,
    "",
    ...body("text/plain", text),
    ...body("text/html", html),
    `--${alternative}--`,
  ];
  for (const part of images) {
    // ASCII only, so an image named with accents or emoji can't break the message (btoa throws on non-Latin-1).
    const filename = part.filename.replace(/[^\x20-\x7e]|["\\\r\n]/g, "_") || "image";
    lines.push(
      `--${related}`,
      `Content-Type: ${part.mimeType.replace(/[^\w.+/-]/g, "")}; name="${filename}"`,
      "Content-Transfer-Encoding: base64",
      `Content-ID: <${cid(part)}>`,
      `Content-Disposition: inline; filename="${filename}"`,
      "",
      mimeBase64(part.content),
    );
  }
  if (images.length) lines.push(`--${related}--`);
  return [...lines, ""].join("\r\n");
}
