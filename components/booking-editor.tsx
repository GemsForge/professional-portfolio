"use client";

import { useCallback, useEffect, useState } from "react";
import { BOOKING_API, BOOKING_LABEL_MAX, DEFAULT_BOOKING_CONTENT, validateBookingContent, type BookingContent, type BookingFieldError } from "@/lib/booking-content";
import type { BookingDraft, BookingVersion } from "@/lib/booking-server";
import { requestJson } from "@/lib/homepage-content";

const JSON_HEADERS = { Accept: "application/json", "Content-Type": "application/json" };

/**
 * Owner editor for the Contact page "Book a call" button (#168).
 *
 * Save keeps a private draft, the preview shows the real Contact page with it,
 * and Publish makes that exact draft live. Turning the button off is publishing
 * with "Show the button" unchecked; Restore republishes an earlier version.
 * The server (`lib/booking-server.ts`) repeats every check.
 */
export function BookingEditor() {
  const [content, setContent] = useState<BookingContent>(DEFAULT_BOOKING_CONTENT);
  const [draft, setDraft] = useState<BookingDraft | null>(null);
  const [published, setPublished] = useState<BookingVersion | null>(null);
  const [versions, setVersions] = useState<BookingVersion[]>([]);
  const [errors, setErrors] = useState<BookingFieldError[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(true);
  const [previewKey, setPreviewKey] = useState(0);

  const load = useCallback(async () => {
    const { data, error } = await requestJson<{ draft: BookingDraft | null; published: BookingVersion | null; versions: BookingVersion[] }>(BOOKING_API, { headers: { Accept: "application/json" }, cache: "no-store" });
    if (data) {
      setDraft(data.draft);
      setPublished(data.published);
      setVersions(data.versions);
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

  /** Validates, then saves the private draft. */
  const save = async (): Promise<BookingDraft | null> => {
    const local = validateBookingContent(content);
    if (!local.ok) { setErrors(local.errors); setMessage("Fix the highlighted fields and try again."); return null; }
    setBusy(true);
    const { data, error, errors: serverErrors } = await requestJson<{ draft: BookingDraft }>(BOOKING_API, {
      method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ content: local.content, baseSavedAt: draft?.savedAt ?? null }),
    });
    setBusy(false);
    if (!data) { setErrors((serverErrors as BookingFieldError[] | undefined) ?? []); setMessage(error ?? "Could not save."); return null; }
    setDraft(data.draft);
    setErrors([]);
    setPreviewKey((key) => key + 1);
    setMessage("Draft saved. Visitors still see the published Contact page.");
    return data.draft;
  };

  /** Saves if needed, then publishes that exact draft. */
  const publishDraft = async () => {
    const dirty = JSON.stringify(content) !== JSON.stringify(draft?.content);
    const current = dirty || !draft ? await save() : draft;
    if (!current) return;
    setBusy(true);
    const { data, error } = await requestJson<{ published: BookingVersion }>(`${BOOKING_API}/publish`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ savedAt: current.savedAt }) });
    setMessage(data ? (data.published.content.enabled ? "Published. The Book a call button is live on the Contact page." : "Published. The booking button is now hidden.") : error ?? "Could not publish.");
    await load();
    setPreviewKey((key) => key + 1);
  };

  const restore = async (versionId: string) => {
    setBusy(true);
    const { data, error } = await requestJson<{ published: BookingVersion }>(`${BOOKING_API}/restore`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ versionId }) });
    setMessage(data ? "Restored and published." : error ?? "Could not restore.");
    await load();
    setPreviewKey((key) => key + 1);
  };

  const live = published?.content ?? DEFAULT_BOOKING_CONTENT;
  return (
    <div className="home-editor">
      <p className="home-status" role="status" aria-live="polite">{message}</p>
      <dl className="home-state">
        <div><dt>Live now</dt><dd>{live.enabled ? `Shown: “${live.label}”` : "Hidden"}</dd></div>
        <div><dt>Draft</dt><dd>{draft ? `Saved ${new Date(draft.savedAt).toLocaleString()}` : "None yet"}</dd></div>
      </dl>
      <div className="home-columns">
        <form className="home-form" aria-labelledby="booking-form-heading" noValidate onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <h2 id="booking-form-heading">Book a call button</h2>
          <p className="home-hint">Pre-filled with the Book a call link from your email signature. Open it to confirm it is the right booking page before you publish.</p>
          <label className="booking-toggle">
            <input type="checkbox" checked={content.enabled} onChange={(event) => setContent({ ...content, enabled: event.currentTarget.checked })} />
            Show the button on the Contact page
          </label>
          <div className="home-field">
            <label htmlFor="booking-url">Booking page link</label>
            <input id="booking-url" type="text" inputMode="url" value={content.url} aria-invalid={!!fieldError("url")} aria-describedby={fieldError("url") ? "booking-url-error" : undefined}
              onChange={(event) => setContent({ ...content, url: event.currentTarget.value })} />
            {fieldError("url") ? <p className="home-error" id="booking-url-error">{fieldError("url")}</p> : null}
            {/* Owner-only check of the destination; external link, so a plain anchor is correct here. */}
            <a className="studio-card-link" href={content.url} target="_blank" rel="noopener noreferrer">Open this booking page to check it</a>
          </div>
          <div className="home-field">
            <label htmlFor="booking-label">Button text</label>
            <input id="booking-label" type="text" maxLength={BOOKING_LABEL_MAX} value={content.label} aria-invalid={!!fieldError("label")} aria-describedby={fieldError("label") ? "booking-label-error" : undefined}
              onChange={(event) => setContent({ ...content, label: event.currentTarget.value })} />
            {fieldError("label") ? <p className="home-error" id="booking-label-error">{fieldError("label")}</p> : null}
          </div>
          <div className="home-actions">
            <button type="submit" className="studio-button" disabled={busy}>Save draft</button>
            <button type="button" className="studio-button studio-button-secondary" disabled={busy} onClick={() => void publishDraft()}>Publish</button>
          </div>
        </form>
        <section className="home-preview" aria-labelledby="booking-preview-heading">
          <h2 id="booking-preview-heading">Preview</h2>
          <p className="home-hint">The real Contact page with your last saved draft.</p>
          <div className="home-frame"><iframe key={previewKey} title="Contact page preview with the draft booking button" src={`${BOOKING_API}/preview?source=draft`} /></div>
        </section>
      </div>
      <section className="home-history" aria-labelledby="booking-history-heading">
        <h2 id="booking-history-heading">Published versions</h2>
        {versions.length ? (
          <ol>
            {versions.map((version) => (
              <li key={version.versionId}>
                <span>{new Date(version.publishedAt).toLocaleString()}: {version.content.enabled ? `shown as “${version.content.label}”` : "hidden"}</span>
                <button type="button" className="studio-button studio-button-secondary" disabled={busy || version.versionId === published?.versionId} onClick={() => void restore(version.versionId)}>
                  {version.versionId === published?.versionId ? "Live" : "Restore"}
                </button>
              </li>
            ))}
          </ol>
        ) : <p className="home-hint">Nothing published yet. The Contact page shows no booking button.</p>}
      </section>
    </div>
  );
}
