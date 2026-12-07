/**
 * Booking link settings (#168): the "Book a call" button on the Contact page.
 *
 * Pure and isomorphic. The server (`lib/booking-server.ts`) validates with it
 * and the studio page shows the same errors. The setting follows the #158
 * draft → preview → publish → restore model, stored under
 * `site-content/booking/` in each environment's R2 bucket.
 *
 * Invariants:
 * - The built default is **disabled**: the public page shows no booking
 *   button until the owner publishes one, so an unverified link never goes live.
 * - Only Google Calendar appointment pages are accepted (the service the
 *   owner's email signature already links to). Other hosts, http, credentials
 *   in the URL, and markup in the label are rejected.
 * - The button always sits beside the email link, which is the fallback when
 *   the booking service is unavailable.
 */

/** Owner API for the booking setting. */
export const BOOKING_API = "/api/site-content/booking";

/** The owner's Google booking page, from the "Book a call" button in the GemsForge email signature. */
export const SIGNATURE_BOOKING_URL = "https://calendar.app.google/25pAaShqFkorw8r66";

/** What the owner edits. */
export interface BookingContent {
  /** Show the button on the public Contact page. */
  enabled: boolean;
  /** Google Calendar appointment page. */
  url: string;
  /** Visible button text. */
  label: string;
}

export interface BookingFieldError {
  field: "enabled" | "url" | "label" | "content";
  message: string;
}

export type BookingValidation =
  | { ok: true; content: BookingContent }
  | { ok: false; errors: BookingFieldError[] };

/** Built-in setting: off, pre-filled with the signature link so the owner only has to check and enable it. */
export const DEFAULT_BOOKING_CONTENT: BookingContent = Object.freeze({
  enabled: false,
  url: SIGNATURE_BOOKING_URL,
  label: "Book a call",
}) as BookingContent;

export const BOOKING_LABEL_MAX = 40;

/** True for Google Calendar booking pages: `calendar.app.google/<id>` or `calendar.google.com/calendar/appointments/...`. */
export function isGoogleBookingUrl(value: string): boolean {
  let url: URL;
  try { url = new URL(value); } catch { return false; }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
  if (url.hostname === "calendar.app.google") return /^\/[A-Za-z0-9_-]{6,64}\/?$/.test(url.pathname);
  if (url.hostname === "calendar.google.com") return url.pathname.startsWith("/calendar/appointments/");
  return false;
}

/**
 * Checks booking settings from an untrusted source. Unknown fields are
 * rejected and text is trimmed. A disabled setting must still hold a valid
 * URL, so enabling it later cannot publish a broken link.
 */
export function validateBookingContent(input: unknown): BookingValidation {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { ok: false, errors: [{ field: "content", message: "Send the booking settings as an object." }] };
  }
  const record = input as Record<string, unknown>;
  const errors: BookingFieldError[] = [];
  const unknown = Object.keys(record).filter((key) => !["enabled", "url", "label"].includes(key));
  if (unknown.length) errors.push({ field: "content", message: `Unsupported fields: ${unknown.join(", ")}.` });
  if (typeof record.enabled !== "boolean") errors.push({ field: "enabled", message: "Choose whether the button is shown." });
  const url = typeof record.url === "string" ? record.url.trim() : "";
  if (!isGoogleBookingUrl(url)) {
    errors.push({ field: "url", message: "Use your Google Calendar booking page link (https://calendar.app.google/… or https://calendar.google.com/calendar/appointments/…)." });
  }
  const label = typeof record.label === "string" ? record.label.trim() : "";
  if (!label || label.length > BOOKING_LABEL_MAX || /[<>\u0000-\u001f\u007f]/.test(label)) {
    errors.push({ field: "label", message: `Button text is required, plain text, and at most ${BOOKING_LABEL_MAX} characters.` });
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, content: { enabled: record.enabled as boolean, url, label } };
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Button markup for the Contact page slot; empty when disabled. */
export function renderBookingButton(content: BookingContent): string {
  if (!content.enabled) return "";
  return `<a class="button booking-link" href="${escapeHtml(content.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(content.label)}<span class="visually-hidden"> (opens the Google Calendar booking page in a new tab; if it is unavailable, use Email Diamond)</span></a>`;
}

const SLOT = /<!--booking-->[\s\S]*?<!--\/booking-->/;

/**
 * Puts the button into the Contact page's `<!--booking-->` slot. The page is
 * returned unchanged when it has no slot, so a template change can never
 * break the page.
 */
export function applyBookingContent(html: string, content: BookingContent): string {
  if (!SLOT.test(html)) return html;
  return html.replace(SLOT, `<!--booking-->${renderBookingButton(content)}<!--/booking-->`);
}

/** True when the form differs from the saved draft (compared field by field, so key order does not matter). */
export function bookingFormDirty(content: BookingContent, draft: { content: BookingContent } | null): boolean {
  return !draft || content.enabled !== draft.content.enabled || content.url !== draft.content.url || content.label !== draft.content.label;
}

/**
 * Why Publish is unavailable in the booking editor, or null when it may run.
 *
 * Publish only ever makes the saved draft live, and the preview shows that
 * saved draft, so the owner must save (which refreshes the preview) before
 * publishing: unsaved edits would otherwise go live without being previewed
 * (#168 "preview before publish"). With no draft there is nothing to publish.
 *
 * @param content The form's current, possibly unsaved, setting.
 * @param draft The saved draft, or null when none exists.
 * @returns A sentence for the Publish button's `aria-describedby` hint, or null.
 */
export function bookingPublishBlocker(content: BookingContent, draft: { content: BookingContent } | null): string | null {
  if (!draft) return "Save a draft first. Publish makes the saved draft live after you check it in the preview.";
  if (bookingFormDirty(content, draft)) return "You have unsaved changes. Save the draft and check the preview before publishing.";
  return null;
}
