/**
 * Owner profile (#238): who the owner is, set once in Studio Settings and fed
 * into every page editor that shows it.
 *
 * Settings owns these values; page tools own their pages. The Site content
 * editor fills its name, role, location and profile-link fields from the
 * profile (read-only there), and the Booking link tool takes its URL from it.
 * Nothing reaches visitors until that page's own draft is saved and
 * published, so the #158/#168 publish model is unchanged.
 *
 * Pure and isomorphic: the server (`lib/owner-profile-server.ts`), Settings
 * and the page editors share these rules. Field rules reuse the homepage and
 * booking validators so a profile can never hold a value those pages reject.
 */
import { isGoogleBookingUrl } from "./booking-content.ts";
import { DEFAULT_HOMEPAGE_CONTENT, validateHomepageContent, type HomepageContent, type HomepageFieldError, type HomepageLink } from "./homepage-content.ts";

/** Owner-only profile API. */
export const OWNER_PROFILE_API = "/api/studio/profile";

/** What the owner sets once in Settings. */
export interface OwnerProfile {
  name: string;
  role: string;
  location: string;
  /** Profile links in display order (résumé, GitHub, LinkedIn, …). */
  links: HomepageLink[];
  /** Google Calendar booking page used by the Contact page button. */
  bookingUrl: string;
}

export type OwnerProfileValidation =
  | { ok: true; profile: OwnerProfile }
  | { ok: false; errors: HomepageFieldError[] };

/** Homepage fields the profile fills; the Site content editor locks exactly these. */
export const PROFILE_HOMEPAGE_FIELDS = ["name", "role", "location", "links"] as const;

const PROFILE_KEYS: readonly string[] = [...PROFILE_HOMEPAGE_FIELDS, "bookingUrl"];

/**
 * Checks a profile from an untrusted source. Name, role, location and links
 * follow the homepage rules (same limits, plain text, safe link targets);
 * the booking URL must be a Google Calendar booking page. Unknown fields are
 * rejected and text is trimmed.
 */
export function validateOwnerProfile(input: unknown): OwnerProfileValidation {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { ok: false, errors: [{ field: "profile", message: "Send the profile as an object." }] };
  }
  const record = input as Record<string, unknown>;
  const errors: HomepageFieldError[] = [];
  const unknown = Object.keys(record).filter((key) => !PROFILE_KEYS.includes(key));
  if (unknown.length) errors.push({ field: "profile", message: `Unsupported fields: ${unknown.join(", ")}.` });

  // Validate the shared fields inside a complete homepage so the homepage rules apply unchanged.
  const merged = { ...DEFAULT_HOMEPAGE_CONTENT, name: record.name, role: record.role, location: record.location, links: record.links };
  const home = validateHomepageContent(merged);
  if (!home.ok) errors.push(...home.errors.filter((error) => PROFILE_HOMEPAGE_FIELDS.some((field) => error.field === field || error.field.startsWith(`${field}.`))));

  const bookingUrl = typeof record.bookingUrl === "string" ? record.bookingUrl.trim() : "";
  if (!isGoogleBookingUrl(bookingUrl)) {
    errors.push({ field: "bookingUrl", message: "Use your Google Calendar booking page link (https://calendar.app.google/… or https://calendar.google.com/calendar/appointments/…)." });
  }
  if (errors.length || !home.ok) return { ok: false, errors };
  const { name, role, location, links } = home.content;
  return { ok: true, profile: { name, role, location, links, bookingUrl } };
}

/** The homepage with the profile's name, role, location and links in place; every other field is kept. */
export function applyOwnerProfile(content: HomepageContent, profile: OwnerProfile): HomepageContent {
  return { ...content, name: profile.name, role: profile.role, location: profile.location, links: profile.links.map((link) => ({ ...link })) };
}

/** A starting profile from what the site already shows, used until the owner saves one. */
export function profileFromSite(home: HomepageContent, bookingUrl: string): OwnerProfile {
  return { name: home.name, role: home.role, location: home.location, links: home.links.map((link) => ({ ...link })), bookingUrl };
}
