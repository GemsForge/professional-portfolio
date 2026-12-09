"use client";

// Native anchors on purpose: owner routes use full browser navigation, like the rest of the studio.
/* eslint-disable @next/next/no-html-link-for-pages */

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useStudioActionsSlot } from "@/hooks/use-studio-actions-slot";
import { BOOKING_API, BOOKING_LABEL_MAX, DEFAULT_BOOKING_CONTENT, bookingPublishBlocker, validateBookingContent, type BookingContent, type BookingFieldError } from "@/lib/booking-content";
import type { BookingDraft, BookingVersion } from "@/lib/booking-server";
import { useOwnerProfile } from "@/hooks/use-owner-profile";
import { requestJson } from "@/lib/homepage-content";

const JSON_HEADERS = { Accept: "application/json", "Content-Type": "application/json" };
/** Id of the inspector form; the top bar's Save draft button submits it with `form=`. */
const FORM_ID = "booking-form";

/**
 * Owner editor for the Contact page "Book a call" button (#168).
 *
 * Save keeps a private draft, the preview shows the real Contact page with it,
 * and Publish makes that exact draft live. Publish is disabled (with a hint)
 * while the form has unsaved changes, so nothing goes live without first being
 * saved and seen in the refreshed preview. Turning the button off is publishing
 * with "Show the button" unchecked; Restore republishes an earlier version and
 * names the draft it started from, so a draft saved in another window is never
 * silently replaced. The server (`lib/booking-server.ts`) repeats every check.
 *
 * Panel layout (#235): the inspector form and the live preview side by side,
 * with draft state, History, Save draft and Publish portalled into the studio
 * top bar and published versions in a modal History dialog.
 */
export function BookingEditor() {
  const [content, setContent] = useState<BookingContent>(DEFAULT_BOOKING_CONTENT);
  const [draft, setDraft] = useState<BookingDraft | null>(null);
  const [published, setPublished] = useState<BookingVersion | null>(null);
  const [versions, setVersions] = useState<BookingVersion[]>([]);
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
  const [previewKey, setPreviewKey] = useState(0);
  const historyRef = useRef<HTMLDialogElement>(null);
  // The studio top bar's actions slot; null until hydrated, so actions render in place until then.
  const actionsSlot = useStudioActionsSlot();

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
    // Show the stored (trimmed) values so the form matches the draft and Publish unlocks.
    setContent(data.draft.content);
    setErrors([]);
    setPreviewKey((key) => key + 1);
    setMessage("Draft saved. Visitors still see the published Contact page.");
    return data.draft;
  };

  /** Why Publish is disabled (shown as its `aria-describedby` hint), or null. */
  const publishBlocked = bookingPublishBlocker(content, draft);

  /** Publishes the saved draft the preview shows; never saves first (see `bookingPublishBlocker`). */
  const publishDraft = async () => {
    if (publishBlocked || !draft) return;
    setBusy(true);
    const { data, error } = await requestJson<{ published: BookingVersion }>(`${BOOKING_API}/publish`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ savedAt: draft.savedAt }) });
    setMessage(data ? (data.published.content.enabled ? "Published. The Book a call button is live on the Contact page." : "Published. The booking button is now hidden.") : error ?? "Could not publish.");
    await load();
    setPreviewKey((key) => key + 1);
  };

  /**
   * Republishes an earlier version. It sends the savedAt of the draft this
   * editor loaded, so the server refuses (409) if another window saved since;
   * if one saves while the restore runs, the version still goes live but the
   * newer draft is kept and the server's warning is shown. Either way the
   * editor then reloads the current state.
   */
  const restore = async (versionId: string) => {
    setBusy(true);
    const { data, error } = await requestJson<{ published: BookingVersion; draftChanged?: boolean; warning?: string }>(`${BOOKING_API}/restore`, {
      method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ versionId, baseSavedAt: draft?.savedAt ?? null }),
    });
    setMessage(data
      ? (data.draftChanged ? data.warning ?? "Restored and published, but the draft changed in another window, so that newer draft was kept." : "Restored and published.")
      : error ?? "Could not restore.");
    await load();
    setPreviewKey((key) => key + 1);
  };

  const live = published?.content ?? DEFAULT_BOOKING_CONTENT;
  const draftState = draft ? `Draft saved ${new Date(draft.savedAt).toLocaleString()}` : "No draft yet";

  // Draft state, History, Save draft and Publish, portalled into the studio top
  // bar so they never scroll away; Save submits the inspector form by its id.
  const actions = (
    <div className="ws-actions">
      <p className="ws-draft-state">{draftState}</p>
      <button type="button" className="ws-bar-button" onClick={() => historyRef.current?.showModal()}>History</button>
      <button type="submit" form={FORM_ID} className="ws-bar-button" disabled={busy}>Save draft</button>
      <button type="button" className="ws-bar-button ws-bar-primary" disabled={busy || !!publishBlocked}
        aria-describedby={publishBlocked ? "booking-publish-hint" : undefined} onClick={() => void publishDraft()}>Publish</button>
    </div>
  );

  return (
    <div className="home-editor ws-editor">
      {actionsSlot ? createPortal(actions, actionsSlot) : actions}
      <div className="ws-status-row">
        <dl className="home-state">
          <div><dt>Live now</dt><dd>{live.enabled ? `Shown: “${live.label}”` : "Hidden"}</dd></div>
        </dl>
        <p className="home-status" role="status" aria-live="polite">{message}</p>
        {publishBlocked ? <p className="home-hint" id="booking-publish-hint">{publishBlocked}</p> : null}
      </div>
      {/* One section, so there is no outline: the preview and the inspector share the width. */}
      <div className="ws-grid ws-grid-single">
        <form id={FORM_ID} className="home-form ws-inspector" aria-labelledby="booking-form-heading" noValidate onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <div className="ws-inspector-body">
            <h2 id="booking-form-heading">Book a call button</h2>
            <p className="home-hint">Pre-filled with the Book a call link from your email signature. Open it to confirm it is the right booking page before you publish.</p>
            <label className="booking-toggle">
              <input type="checkbox" checked={content.enabled} onChange={(event) => setContent({ ...content, enabled: event.currentTarget.checked })} />
              Show the button on the Contact page
            </label>
            <div className="home-field">
              <label htmlFor="booking-url">Booking page link</label>
              <input id="booking-url" type="text" inputMode="url" value={content.url} readOnly={!!profile} aria-invalid={!!fieldError("url")} aria-describedby={fieldError("url") ? "booking-url-error" : undefined}
                onChange={(event) => setContent({ ...content, url: event.currentTarget.value })} />
              {fieldError("url") ? <p className="home-error" id="booking-url-error">{fieldError("url")}</p> : null}
        {profile ? <p className="home-hint">From your owner profile. <a className="studio-card-link" href="/admin/settings">Change it in Settings</a>, then save and publish here.</p> : null}
              {/* Owner-only check of the destination; external link, so a plain anchor is correct here. */}
              <a className="studio-card-link" href={content.url} target="_blank" rel="noopener noreferrer">Open this booking page to check it</a>
            </div>
            <div className="home-field">
              <label htmlFor="booking-label">Button text</label>
              <input id="booking-label" type="text" maxLength={BOOKING_LABEL_MAX} value={content.label} aria-invalid={!!fieldError("label")} aria-describedby={fieldError("label") ? "booking-label-error" : undefined}
                onChange={(event) => setContent({ ...content, label: event.currentTarget.value })} />
              {fieldError("label") ? <p className="home-error" id="booking-label-error">{fieldError("label")}</p> : null}
            </div>
          </div>
          <p className="home-hint ws-inspector-footer">Save first: Publish makes the saved draft live after you check it in the preview.</p>
        </form>
        <section className="home-preview ws-preview" aria-labelledby="booking-preview-heading">
          <div className="ws-preview-head"><h2 id="booking-preview-heading">Preview</h2></div>
          <p className="home-hint">The real Contact page with your last saved draft.</p>
          <div className="home-frame"><iframe key={previewKey} title="Contact page preview with the draft booking button" src={`${BOOKING_API}/preview?source=draft`} /></div>
        </section>
      </div>
      {/* Published versions open in a modal dialog from the top bar's History button. */}
      <dialog ref={historyRef} className="home-history ws-history" aria-labelledby="booking-history-heading">
        <div className="ws-history-head">
          <h2 id="booking-history-heading">Published versions</h2>
          <button type="button" className="home-remove" onClick={() => historyRef.current?.close()}>Close</button>
        </div>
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
      </dialog>
    </div>
  );
}
