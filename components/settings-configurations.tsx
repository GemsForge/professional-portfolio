"use client";

// Native anchors on purpose: owner routes use full browser navigation, like the rest of the studio.
/* eslint-disable @next/next/no-html-link-for-pages */
import { useCallback, useEffect, useState } from "react";
import { BOOKING_API, BOOKING_LABEL_MAX, DEFAULT_BOOKING_CONTENT, bookingPublishBlocker, validateBookingContent, type BookingContent, type BookingFieldError } from "@/lib/booking-content";
import type { BookingDraft, BookingVersion } from "@/lib/booking-server";
import { BRAND_SOURCE } from "@/lib/brand-guide";
import { BRAND_KIT_API } from "@/lib/brand-kit-content";
import { PROMOTION_API, type ImportRecord } from "@/lib/content-package";
import { SITE_CONTENT_API, requestJson, sameHomepageContent, type HomepageDraft, type HomepageVersion } from "@/lib/homepage-content";
import { AVAILABLE_STUDIO_TOOLS } from "@/lib/studio-tools";
import { useOwnerProfile } from "@/hooks/use-owner-profile";

const JSON_HEADERS = { Accept: "application/json", "Content-Type": "application/json" };
const GET_JSON = { headers: { Accept: "application/json" }, cache: "no-store" } as const;

/** Short local date and time for status lines. */
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/**
 * Settings → Configurations (#238): the booking link edited in place, then a
 * one-line live status for every other setting, each opening its own tool.
 * Nothing here repeats the sidebar's plain list of links.
 */
export function ConfigurationsSection() {
  return (
    <section className="settings-card" aria-labelledby="configurations-heading">
      <h2 id="configurations-heading">Configurations</h2>
      <BookingSetting />
      <ConfigurationStatus />
    </section>
  );
}

/**
 * The Contact page "Book a call" button, edited in Settings.
 *
 * Keeps the #168 contract of `lib/booking-server.ts`: Save stores a private
 * draft, Preview opens the real Contact page with that draft, and Publish
 * makes that exact saved draft live (blocked while the form has unsaved
 * changes). History and restore stay in the full Booking tool.
 */
function BookingSetting() {
  const [content, setContent] = useState<BookingContent>(DEFAULT_BOOKING_CONTENT);
  const [draft, setDraft] = useState<BookingDraft | null>(null);
  const [published, setPublished] = useState<BookingVersion | null>(null);
  const [errors, setErrors] = useState<BookingFieldError[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(true);
  // The booking URL comes from the owner profile in Settings (#238) once one is saved; the form copies it into the draft.
  const { profile } = useOwnerProfile();
  const [profileApplied, setProfileApplied] = useState(false);
  if (profile && !profileApplied && !busy) {
    setProfileApplied(true);
    setContent((current) => ({ ...current, url: profile.bookingUrl }));
  }

  const load = useCallback(async () => {
    const { data, error } = await requestJson<{ draft: BookingDraft | null; published: BookingVersion | null }>(BOOKING_API, GET_JSON);
    if (data) {
      setDraft(data.draft);
      setPublished(data.published);
      setContent(data.draft?.content ?? data.published?.content ?? DEFAULT_BOOKING_CONTENT);
    } else setMessage(error ?? "Could not load the booking setting.");
    setBusy(false);
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => (active ? load() : null));
    return () => { active = false; };
  }, [load]);

  const fieldError = (field: BookingFieldError["field"]) => errors.find((error) => error.field === field)?.message;

  /** Validates, then saves the private draft (409 from the server if another window saved since). */
  const save = async () => {
    const local = validateBookingContent(content);
    if (!local.ok) { setErrors(local.errors); setMessage("Fix the highlighted fields and try again."); return; }
    setBusy(true);
    const { data, error, errors: serverErrors } = await requestJson<{ draft: BookingDraft }>(BOOKING_API, {
      method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ content: local.content, baseSavedAt: draft?.savedAt ?? null }),
    });
    setBusy(false);
    if (!data) { setErrors((serverErrors as BookingFieldError[] | undefined) ?? []); setMessage(error ?? "Could not save."); return; }
    setDraft(data.draft);
    setContent(data.draft.content);
    setErrors([]);
    setMessage("Draft saved. Preview it, then publish. Visitors still see the published Contact page.");
  };

  const publishBlocked = bookingPublishBlocker(content, draft);

  /** Publishes the saved draft; never saves first. */
  const publish = async () => {
    if (publishBlocked || !draft) return;
    setBusy(true);
    const { data, error } = await requestJson<{ published: BookingVersion }>(`${BOOKING_API}/publish`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ savedAt: draft.savedAt }) });
    setMessage(data ? (data.published.content.enabled ? "Published. The Book a call button is live on the Contact page." : "Published. The booking button is now hidden.") : error ?? "Could not publish.");
    await load();
  };

  const live = published?.content ?? DEFAULT_BOOKING_CONTENT;

  return (
    <form className="settings-subcard" aria-labelledby="booking-setting-heading" noValidate onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <div className="settings-card-head">
        <h3 id="booking-setting-heading">Booking link</h3>
        <a className="studio-button studio-button-secondary settings-card-action" href="/admin/booking" aria-label="Open the Booking link tool for history and restore">History</a>
      </div>
      <p className="home-hint">Live now: {live.enabled ? `shown as “${live.label}”` : "hidden"} on the Contact page.</p>
      <label className="booking-toggle">
        <input type="checkbox" checked={content.enabled} onChange={(event) => setContent({ ...content, enabled: event.currentTarget.checked })} />
        Show the button on the Contact page
      </label>
      <div className="home-field">
        <label htmlFor="settings-booking-url">Booking page link</label>
        <input id="settings-booking-url" type="text" inputMode="url" value={content.url} readOnly={!!profile} aria-invalid={!!fieldError("url")} aria-describedby={fieldError("url") ? "settings-booking-url-error" : undefined}
          onChange={(event) => setContent({ ...content, url: event.currentTarget.value })} />
        {fieldError("url") ? <p className="home-error" id="settings-booking-url-error">{fieldError("url")}</p> : null}
        {profile ? <p className="home-hint">From your owner profile; change it in the Owner profile section.</p> : null}
      </div>
      <div className="home-field">
        <label htmlFor="settings-booking-label">Button text</label>
        <input id="settings-booking-label" type="text" maxLength={BOOKING_LABEL_MAX} value={content.label} aria-invalid={!!fieldError("label")} aria-describedby={fieldError("label") ? "settings-booking-label-error" : undefined}
          onChange={(event) => setContent({ ...content, label: event.currentTarget.value })} />
        {fieldError("label") ? <p className="home-error" id="settings-booking-label-error">{fieldError("label")}</p> : null}
      </div>
      <div className="settings-actions">
        <button type="submit" className="studio-button studio-button-secondary" disabled={busy}>Save draft</button>
        {/* Owner-only preview of the saved draft on the real Contact page; opens beside Studio. */}
        {draft ? <a className="studio-button studio-button-secondary" href={`${BOOKING_API}/preview?source=draft`} target="_blank" rel="noopener">Preview</a> : null}
        <button type="button" className="studio-button" disabled={busy || !!publishBlocked}
          aria-describedby={publishBlocked ? "settings-booking-publish-hint" : undefined} onClick={() => void publish()}>Publish</button>
      </div>
      {publishBlocked ? <p className="home-hint" id="settings-booking-publish-hint">{publishBlocked}</p> : null}
      <p className="home-status" role="status" aria-live="polite">{message}</p>
    </form>
  );
}

/** One status row: the tool it opens and what is true about it now. */
interface StatusRow { id: string; status: string }

/** Reads the homepage's published version and whether a newer draft is waiting. */
async function siteContentStatus(): Promise<string> {
  const { data } = await requestJson<{ draft: HomepageDraft | null; published: HomepageVersion | null }>(SITE_CONTENT_API, GET_JSON);
  if (!data) return "Status unavailable right now.";
  const base = data.published ? `Published ${when(data.published.publishedAt)}.` : "Built-in homepage text; nothing published yet.";
  const waiting = data.draft && (!data.published || !sameHomepageContent(data.draft.content, data.published.content));
  return waiting ? `${base} Unpublished draft saved ${when(data.draft!.savedAt)}.` : base;
}

/** Reads the latest homepage import and whether it has been published. */
async function promotionStatus(): Promise<string> {
  const { data } = await requestJson<{ imports: ImportRecord[] }>(`${PROMOTION_API}/imports`, GET_JSON);
  if (!data) return "Status unavailable right now.";
  const latest = data.imports[0];
  if (!latest) return "No homepage imports yet.";
  return `Last import ${when(latest.importedAt)}; ${latest.publishedAs ? "published" : "not published yet"}.`;
}

/** Reads when the Brand kit (#240) was last saved, or says it still uses the built-in BRAND.md values. */
async function brandKitStatus(): Promise<string> {
  const { data } = await requestJson<{ kit: { savedAt: string } | null }>(BRAND_KIT_API, GET_JSON);
  if (!data) return "Status unavailable right now.";
  return data.kit ? `Saved ${when(data.kit.savedAt)}.` : `Built-in kit from ${BRAND_SOURCE.title} (Drive revision ${when(BRAND_SOURCE.modifiedTime)}); nothing saved yet.`;
}

/**
 * Live status for the settings that keep their own tools. Site content,
 * Content promotion and Brand kit are read from their owner APIs; Templates
 * and Project assets have no single saved state, so their line says what they are.
 */
function ConfigurationStatus() {
  const [rows, setRows] = useState<StatusRow[]>([
    { id: "site-content", status: "Checking…" },
    { id: "content-promotion", status: "Checking…" },
    { id: "brand-kit", status: "Checking…" },
    { id: "templates", status: "Built-in client email template; nothing to configure." },
    { id: "project-assets", status: "Uploads are published per project in the assets manager." },
  ]);

  useEffect(() => {
    let active = true;
    void Promise.all([siteContentStatus(), promotionStatus(), brandKitStatus()]).then(([site, promotion, brand]) => {
      if (!active) return;
      const live: Record<string, string> = { "site-content": site, "content-promotion": promotion, "brand-kit": brand };
      setRows((current) => current.map((row) => (row.id in live ? { ...row, status: live[row.id] } : row)));
    });
    return () => { active = false; };
  }, []);

  return (
    <div className="settings-subcard">
      <h3 id="config-status-heading">Other settings</h3>
      <ul className="settings-links" aria-labelledby="config-status-heading">
        {rows.map((row) => {
          const tool = AVAILABLE_STUDIO_TOOLS.find((entry) => entry.id === row.id);
          return tool ? (
            <li key={row.id}>
              <a href={tool.href}><strong>{tool.label}</strong></a>
              <span>{row.status}</span>
            </li>
          ) : null;
        })}
      </ul>
    </div>
  );
}
