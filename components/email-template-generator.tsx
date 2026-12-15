"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import Link from "next/link";
import {
  DEFAULT_EMAIL_FIELDS,
  EMAIL_FIELD_LABELS,
  WHAT_I_NEED_SOURCE,
  exportFileName,
  renderEmailHtml,
  renderEmailText,
  validateEmailFields,
  type EmailFields,
} from "@/lib/email-templates";
import { BRAND_APPLICATION_API } from "@/lib/brand-application";
import { type EMAIL_COLORS } from "@/lib/email-templates";
import { gmailComposeUrl } from "@/lib/inquiry-content";
import { OWNER_MESSENGER_API, templatePrefill } from "@/lib/messenger-content";
import { requestJson } from "@/lib/homepage-content";
import { useStudioActionsSlot } from "@/hooks/use-studio-actions-slot";
import { WorkspaceOutline } from "@/components/workspace-outline";

/** Input id for a field; error summary links target it. */
const fieldId = (field: keyof EmailFields) => `email-${field}`;

/** Id of the form, so the top bar's Copy email button can submit it from outside. */
const FORM_ID = "email-form";
/** Id of the inspector the outline switches. */
const INSPECTOR_ID = "email-inspector";

/** Inspector sections (#235); each groups related email fields. */
type SectionId = "message" | "checklists" | "folder" | "next";
const SECTIONS: readonly { id: SectionId; label: string; fields: readonly (keyof EmailFields)[] }[] = [
  { id: "message", label: "Message", fields: ["subject", "firstName", "project", "milestone"] },
  { id: "checklists", label: "Checklists", fields: ["needed", "review"] },
  { id: "folder", label: "Project folder", fields: ["includeFolder", "folderUrl", "files", "uploadFolder"] },
  { id: "next", label: "Next steps and timing", fields: ["nextTasks", "dueDate", "requiredItem", "includeSecurity"] },
];

/** Section that holds `field`, so an error can open the right one. */
function sectionOf(field: keyof EmailFields): SectionId {
  return SECTIONS.find((section) => section.fields.includes(field))?.id ?? "message";
}

/**
 * Values the server page reads from `lib/brand-guide.ts` and passes in, so
 * this client component never imports the brand guide's contact list or Drive
 * source into a public static chunk.
 */
export interface EmailTemplateGeneratorProps {
  /** The one sender address shown in the "check before sending" hint. */
  senderAddress: string;
  /** The mirrored BRAND.md revision: ISO timestamp for `<time>` and its display label. */
  brandRevision: { dateTime: string; label: string };
}

/**
 * Owner Templates tool (#160): fills the "What I need from you" client email,
 * previews it at desktop or phone width, and copies or downloads HTML and
 * plain text. Export is blocked until `validateEmailFields` passes, so output
 * never carries placeholders or an unsafe link. Nothing is saved or sent:
 * fields live only in this page's memory and are gone on reload.
 *
 * Opened from the Messenger (#251) with `?to=&firstName=&project=`, it
 * pre-fills the name and project and can save the email as a draft in the
 * owner's Gmail (`POST /api/owner/messenger/draft`), or fall back to a
 * Gmail compose link. Nothing is sent.
 *
 * Any field change clears the status line, so a stale "Fix N fields" or
 * "copied" message never outlives the content it described.
 *
 * Layout (#235): a section outline, the live preview, and an inspector that
 * shows one section's fields at a time. Copy and Download sit in the studio
 * top bar. A blocked export opens the section with the first problem, and each
 * error-summary link opens its field's section before moving focus there.
 */
export function EmailTemplateGenerator({ senderAddress, brandRevision }: EmailTemplateGeneratorProps) {
  const [palette, setPalette] = useState<Partial<Record<keyof typeof EMAIL_COLORS, string>> | undefined>();
  const [paletteReady, setPaletteReady] = useState(false);
  const [fields, setFields] = useState<EmailFields>(DEFAULT_EMAIL_FIELDS);
  const [device, setDevice] = useState<"desktop" | "phone">("desktop");
  const [status, setStatus] = useState<{ message: string; error: boolean }>({ message: "", error: false });
  const [showErrors, setShowErrors] = useState(false);
  const [section, setSection] = useState<SectionId>("message");
  /** Contact address when the Messenger opened this page for a reply (#251); offers a Gmail draft to it. */
  const [replyTo, setReplyTo] = useState<string | null>(null);
  /** Link to the Gmail draft saved for `replyTo`, once saved. */
  const [draftUrl, setDraftUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const actionsSlot = useStudioActionsSlot();

  // A Messenger "Reply with template" link carries ?to=&firstName=&project=.
  // Read once after mount (the page is statically rendered); invalid values are dropped.
  useEffect(() => {
    const prefill = templatePrefill(window.location.search);
    if (!prefill.to && !prefill.firstName && !prefill.project) return;
    queueMicrotask(() => {
      setReplyTo(prefill.to);
      setFields((current) => ({ ...current, firstName: prefill.firstName || current.firstName, project: prefill.project || current.project }));
    });
  }, []);
  // Read the current owner palette once for preview and every export path.
  useEffect(() => {
    let active = true;
    void requestJson<{ emailPalette: Partial<Record<keyof typeof EMAIL_COLORS, string>> | null }>(BRAND_APPLICATION_API, { cache: "no-store" })
      .then(({ data }) => { if (active) { setPalette(data?.emailPalette ?? undefined); setPaletteReady(true); } });
    return () => { active = false; };
  }, []);
  const errors = useMemo(() => validateEmailFields(fields), [fields]);
  const html = useMemo(() => renderEmailHtml(fields, palette), [fields, palette]);

  /** Updates one field and clears the status line, which described the previous content. */
  const set = <K extends keyof EmailFields>(key: K, value: EmailFields[K]) => {
    setFields((current) => ({ ...current, [key]: value }));
    setStatus({ message: "", error: false });
  };
  const errorFor = (field: keyof EmailFields) => (showErrors ? errors.find((error) => error.field === field) : undefined);

  /** Blocks export and shows every problem when the email is not ready. */
  const ready = () => {
    if (!paletteReady) return false;
    if (!errors.length) return true;
    setShowErrors(true);
    setSection(sectionOf(errors[0].field));
    setStatus({ message: `Fix ${errors.length === 1 ? "1 field" : `${errors.length} fields`} before copying or exporting.`, error: true });
    return false;
  };

  const copyFormatted = async () => {
    if (!ready()) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({
        "text/html": new Blob([html], { type: "text/html" }),
        "text/plain": new Blob([renderEmailText(fields)], { type: "text/plain" }),
      })]);
      setStatus({ message: "Formatted email copied. Paste it into Gmail or Apple Mail, then check the live signature and sender.", error: false });
    } catch {
      setStatus({ message: "This browser blocked formatted copying. Download the HTML instead.", error: true });
    }
  };

  const copyPlain = async () => {
    if (!ready()) return;
    try {
      await navigator.clipboard.writeText(renderEmailText(fields));
      setStatus({ message: "Plain text copied.", error: false });
    } catch {
      setStatus({ message: "This browser blocked clipboard access. Download the HTML instead.", error: true });
    }
  };

  const download = () => {
    if (!ready()) return;
    const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = exportFileName(fields);
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus({ message: "HTML downloaded. Open it and check it before using.", error: false });
  };

  /**
   * Saves the email as a draft in the owner's Gmail through the Messenger
   * (#251). The server renders the template from these fields and never
   * sends; the owner opens the draft, checks it, and sends in Gmail.
   */
  const saveDraft = async () => {
    if (!replyTo || !ready()) return;
    setSaving(true);
    const { data, error } = await requestJson<{ openUrl: string }>(`${OWNER_MESSENGER_API}/draft`, {
      method: "POST", headers: { Accept: "application/json", "Content-Type": "application/json" }, body: JSON.stringify({ to: replyTo, fields }),
    });
    setSaving(false);
    if (data) {
      setDraftUrl(data.openUrl);
      setStatus({ message: `Draft saved in Gmail for ${replyTo}. Open it, check it, and send it from Gmail.`, error: false });
    } else {
      setStatus({ message: `${error ?? "Could not save the draft."} You can still copy the email and use the Gmail link.`, error: true });
    }
  };

  /** Labelled text input or textarea with its inline error. */
  const field = (key: keyof EmailFields, options: { multiline?: boolean; hint?: string; type?: "text" | "url"; rows?: number } = {}) => {
    const error = errorFor(key);
    const hintId = `${fieldId(key)}-hint`;
    const errorId = `${fieldId(key)}-error`;
    const describedBy = [options.hint ? hintId : "", error ? errorId : ""].filter(Boolean).join(" ") || undefined;
    const common = {
      id: fieldId(key),
      value: fields[key] as string,
      "aria-invalid": error ? true : undefined,
      "aria-describedby": describedBy,
    };
    return (
      <div className="home-field">
        <label htmlFor={fieldId(key)}>{EMAIL_FIELD_LABELS[key]}</label>
        {options.hint ? <p className="home-hint" id={hintId}>{options.hint}</p> : null}
        {options.multiline
          ? <textarea {...common} rows={options.rows ?? 4} onChange={(event) => set(key, event.target.value as never)} />
          : <input {...common} type={options.type ?? "text"} onChange={(event) => set(key, event.target.value as never)} />}
        {error ? <p className="home-error" id={errorId}>{error.message}</p> : null}
      </div>
    );
  };

  const shown = SECTIONS.find((item) => item.id === section) ?? SECTIONS[0];
  const issues = (id: SectionId) => (showErrors ? errors.filter((error) => sectionOf(error.field) === id).length : 0);

  // Copy and Download, portalled into the studio top bar so they never scroll
  // away. Labels are short so all three fit one row on a phone. "Copy email"
  // copies the formatted email, with a plain-text version alongside, and submits the
  // form by its id.
  const actions = (
    <div className="ws-actions">
      <p className="ws-draft-state">Not saved: this tab only</p>
      <button type="button" className="ws-bar-button" onClick={() => void copyPlain()}>Copy text</button>
      <button type="button" className="ws-bar-button" onClick={download}>Download HTML</button>
      <button type="submit" form={FORM_ID} className="ws-bar-button ws-bar-primary">Copy email</button>
    </div>
  );

  return (
    <div className="home-editor ws-editor">
      {actionsSlot ? createPortal(actions, actionsSlot) : actions}
      <div className="ws-status-row">
        <dl className="home-state">
          <div><dt>Template</dt><dd>{WHAT_I_NEED_SOURCE.name} · from the {WHAT_I_NEED_SOURCE.capture}</dd></div>
          <div><dt>Brand guide</dt><dd>BRAND.md revision of <time dateTime={brandRevision.dateTime}>{brandRevision.label}</time>, correspondence treatment</dd></div>
        </dl>
        {replyTo ? (
          <div className="email-reply-to">
            <p>
              Replying to <strong>{replyTo}</strong> from the Messenger. Save the email as a Gmail draft, or copy it and{" "}
              <a href={gmailComposeUrl({ to: replyTo, subject: fields.subject.trim() || DEFAULT_EMAIL_FIELDS.subject })} target="_blank" rel="noopener noreferrer">
                start a blank Gmail draft<span className="visually-hidden"> (opens Gmail in a new tab)</span>
              </a>. <Link href="/admin/inbox">Back to the Messenger</Link>
            </p>
            <div className="home-actions">
              <button type="button" className="studio-button" disabled={saving} onClick={() => void saveDraft()}>{saving ? "Saving…" : "Save as Gmail draft"}</button>
              {draftUrl ? (
                <a className="studio-button studio-button-secondary" href={draftUrl} target="_blank" rel="noopener noreferrer">
                  Open the draft<span className="visually-hidden"> (opens Gmail in a new tab)</span>
                </a>
              ) : null}
            </div>
          </div>
        ) : null}
        <p className={`home-status${status.error ? " email-status-error" : ""}`} role="status" aria-live="polite">{status.message || (errors.length ? "Fill the required fields to copy or export." : "Ready to copy or download.")}</p>
      </div>

      {showErrors && errors.length ? (
        <div className="home-error-summary" role="alert" aria-labelledby="email-error-heading">
          <h2 id="email-error-heading">Fix {errors.length === 1 ? "this field" : `these ${errors.length} fields`}</h2>
          <ul>{errors.map((error) => (
            <li key={error.field + error.message}>
              <a href={`#${fieldId(error.field)}`} onClick={(event) => {
                // The field may sit in a hidden section: render it first, then focus it.
                event.preventDefault();
                flushSync(() => setSection(sectionOf(error.field)));
                document.getElementById(fieldId(error.field))?.focus();
              }}>{error.message}</a>
            </li>
          ))}</ul>
        </div>
      ) : null}

      <div className="ws-grid">
        <WorkspaceOutline label="Email sections" current={section} controls={INSPECTOR_ID} onSelect={setSection}
          sections={SECTIONS.map((item) => ({ id: item.id, label: item.label, badge: issues(item.id) ? `${issues(item.id)} to fix` : undefined }))} />

        <section className="home-preview ws-preview" aria-labelledby="email-preview-heading">
          <div className="ws-preview-head">
            <h2 id="email-preview-heading">Live preview</h2>
            <div className="home-device" role="group" aria-label="Preview width">
              <button type="button" aria-pressed={device === "desktop"} onClick={() => setDevice("desktop")}>Desktop</button>
              <button type="button" aria-pressed={device === "phone"} onClick={() => setDevice("phone")}>Phone (375px)</button>
            </div>
          </div>
          <p className="home-hint">Message body only, with no signature. Check it again in the sending app, especially on a phone.</p>
          <p className="email-subject"><strong>Subject:</strong> {fields.subject.trim() || "[SUBJECT]"}</p>
          <div className={`home-frame home-frame-${device}`}>
            {/* Empty sandbox: the preview runs no scripts and cannot reach this page. */}
            <iframe title={`Email preview, ${device} width`} sandbox="" srcDoc={html} />
          </div>
        </section>

        <form id={FORM_ID} className="home-form ws-inspector" aria-labelledby="email-form-heading" noValidate onSubmit={(event) => { event.preventDefault(); void copyFormatted(); }}>
          <div className="ws-inspector-body" id={INSPECTOR_ID}>
            <h2 id="email-form-heading">{shown.label}</h2>
            {section === "message" ? (
              <>
                {field("subject", { hint: "Also used as the email's only headline." })}
                {field("firstName")}
                {field("project")}
                {field("milestone")}
              </>
            ) : null}
            {section === "checklists" ? (
              <>
                {field("needed", { multiline: true, rows: 6, hint: "One item per line: Label | explanation. Delete lines you don't need." })}
                {field("review", { multiline: true, hint: "Optional. Same format." })}
              </>
            ) : null}
            {section === "folder" ? (
              <>
                <label className="email-check"><input type="checkbox" checked={fields.includeFolder} onChange={(event) => set("includeFolder", event.target.checked)} /> {EMAIL_FIELD_LABELS.includeFolder}</label>
                {fields.includeFolder ? (
                  <>
                    {field("folderUrl", { type: "url", hint: "A full https:// link." })}
                    {field("files", { hint: "For example: proposal and review notes" })}
                    {field("uploadFolder", { hint: "For example: 03 Source assets" })}
                  </>
                ) : null}
              </>
            ) : null}
            {section === "next" ? (
              <>
                {field("nextTasks", { multiline: true, hint: "Optional. One task or milestone per line." })}
                {field("dueDate", { hint: "For example: Friday, December 11" })}
                {field("requiredItem", { hint: "For example: signed agreement" })}
                <label className="email-check"><input type="checkbox" checked={fields.includeSecurity} onChange={(event) => set("includeSecurity", event.target.checked)} /> {EMAIL_FIELD_LABELS.includeSecurity}</label>
              </>
            ) : null}
          </div>
          <p className="home-hint ws-inspector-footer">Nothing is saved or sent from here; fields are cleared on reload. Direct client email comes from {senderAddress}. Check the From and Reply-To addresses and the app&rsquo;s live signature before sending.</p>
        </form>
      </div>
    </div>
  );
}
