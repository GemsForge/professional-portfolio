"use client";

import { useEffect, useState } from "react";
import { BOOKING_API, SIGNATURE_BOOKING_URL, type BookingContent } from "@/lib/booking-content";
import { DEFAULT_HOMEPAGE_CONTENT, HOMEPAGE_LIMITS, SITE_CONTENT_API, requestJson, type HomepageContent, type HomepageFieldError, type HomepageLink } from "@/lib/homepage-content";
import { OWNER_PROFILE_API, profileFromSite, validateOwnerProfile, type OwnerProfile } from "@/lib/owner-profile";

const JSON_HEADERS = { Accept: "application/json", "Content-Type": "application/json" };
const GET_JSON = { headers: { Accept: "application/json" }, cache: "no-store" } as const;
/** Input id for a field path such as `links.1.href`. */
const inputId = (field: string) => `profile-${field.replace(/\./g, "-")}`;

/** Labelled text input for one profile field, with its inline error. */
function ProfileField({ field, label, value, max, errors, onChange, inputMode }: {
  field: string; label: string; value: string; max: number; errors: HomepageFieldError[];
  onChange: (value: string) => void; inputMode?: "url";
}) {
  const error = errors.find((item) => item.field === field)?.message;
  return (
    <div className="home-field">
      <label htmlFor={inputId(field)}>{label}</label>
      <input id={inputId(field)} type="text" inputMode={inputMode} value={value} maxLength={max + 20} aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${inputId(field)}-error` : undefined} onChange={(event) => onChange(event.currentTarget.value)} />
      {error ? <p className="home-error" id={`${inputId(field)}-error`}>{error}</p> : null}
    </div>
  );
}

/**
 * Settings → Owner profile (#238): who the owner is, entered once.
 *
 * Until a profile is saved the form starts from what the site shows now (the
 * published homepage and booking link). Saving stores it for the owner only;
 * the Site content and Booking link editors then fill their matching fields
 * from it, and visitors see a change only after that page is published.
 */
export function OwnerProfileSection() {
  const [profile, setProfile] = useState<OwnerProfile>(profileFromSite(DEFAULT_HOMEPAGE_CONTENT, SIGNATURE_BOOKING_URL));
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [errors, setErrors] = useState<HomepageFieldError[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(true);

  useEffect(() => {
    let active = true;
    void (async () => {
      const saved = await requestJson<{ profile: OwnerProfile | null; savedAt: string | null }>(OWNER_PROFILE_API, GET_JSON);
      if (!active) return;
      if (saved.data?.profile) { setProfile(saved.data.profile); setSavedAt(saved.data.savedAt); }
      else {
        // No profile yet: start from what visitors see now, so saving changes nothing by accident.
        const [home, booking] = await Promise.all([
          requestJson<{ draft: { content: HomepageContent } | null; published: { content: HomepageContent } | null }>(SITE_CONTENT_API, GET_JSON),
          requestJson<{ draft: { content: BookingContent } | null; published: { content: BookingContent } | null }>(BOOKING_API, GET_JSON),
        ]);
        if (!active) return;
        const page = home.data?.published?.content ?? home.data?.draft?.content ?? DEFAULT_HOMEPAGE_CONTENT;
        const url = booking.data?.published?.content.url ?? booking.data?.draft?.content.url ?? SIGNATURE_BOOKING_URL;
        setProfile(profileFromSite(page, url));
        setMessage(saved.error ?? "Not saved yet. These values come from the live site; save them to make this your profile.");
      }
      setBusy(false);
    })();
    return () => { active = false; };
  }, []);

  const update = <K extends keyof OwnerProfile>(key: K, value: OwnerProfile[K]) => setProfile((current) => ({ ...current, [key]: value }));
  const setLink = (index: number, patch: Partial<HomepageLink>) => update("links", profile.links.map((link, i) => (i === index ? { ...link, ...patch } : link)));

  /** Validates, then saves the profile for the owner only. */
  const save = async () => {
    const local = validateOwnerProfile(profile);
    if (!local.ok) { setErrors(local.errors); setMessage("Fix the highlighted fields and try again."); return; }
    setBusy(true);
    const { data, error, errors: serverErrors } = await requestJson<{ profile: OwnerProfile; savedAt: string }>(OWNER_PROFILE_API, {
      method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ profile: local.profile }),
    });
    setBusy(false);
    if (!data) { setErrors(serverErrors ?? []); setMessage(error ?? "Could not save the profile."); return; }
    setProfile(data.profile);
    setSavedAt(data.savedAt);
    setErrors([]);
    setMessage("Profile saved. Site content and Booking link now use it; publish those pages to show it to visitors.");
  };

  const groupError = errors.find((item) => item.field === "links")?.message;

  return (
    <form className="settings-card" aria-labelledby="profile-heading" noValidate onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <div className="settings-card-head">
        <h2 id="profile-heading">Owner profile</h2>
        <button type="submit" className="studio-button settings-card-action" disabled={busy}>Save</button>
      </div>
      <p className="home-hint">Set these once. Site content and Booking link fill their matching fields from here; each page still goes live when you publish it.</p>
      <p className="home-hint">{savedAt ? `Saved ${new Date(savedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}.` : null}</p>
      <ProfileField field="name" label="Name" value={profile.name} max={HOMEPAGE_LIMITS.name} errors={errors} onChange={(value) => update("name", value)} />
      <ProfileField field="role" label="Role" value={profile.role} max={HOMEPAGE_LIMITS.role} errors={errors} onChange={(value) => update("role", value)} />
      <ProfileField field="location" label="Location" value={profile.location} max={HOMEPAGE_LIMITS.location} errors={errors} onChange={(value) => update("location", value)} />
      <fieldset className="home-group">
        <legend>Profile links</legend>
        {groupError ? <p className="home-error">{groupError}</p> : null}
        {profile.links.map((link, index) => (
          <div className="home-row home-link-row" key={index}>
            <ProfileField field={`links.${index}.label`} label={`Link ${index + 1} text`} value={link.label} max={HOMEPAGE_LIMITS.linkLabel} errors={errors} onChange={(label) => setLink(index, { label })} />
            <ProfileField field={`links.${index}.href`} label={`Link ${index + 1} address`} value={link.href} max={HOMEPAGE_LIMITS.href} errors={errors} onChange={(href) => setLink(index, { href })} />
            <button type="button" className="home-remove" disabled={profile.links.length === 1} onClick={() => update("links", profile.links.filter((_, i) => i !== index))}>Remove link {index + 1}</button>
          </div>
        ))}
        <button type="button" className="studio-button studio-button-secondary" disabled={profile.links.length >= HOMEPAGE_LIMITS.links}
          onClick={() => update("links", [...profile.links, { label: "", href: "" }])}>Add a link</button>
      </fieldset>
      <ProfileField field="bookingUrl" label="Booking page link" inputMode="url" value={profile.bookingUrl} max={HOMEPAGE_LIMITS.href} errors={errors} onChange={(value) => update("bookingUrl", value)} />
      <p className="home-status" role="status" aria-live="polite">{message}</p>
    </form>
  );
}
