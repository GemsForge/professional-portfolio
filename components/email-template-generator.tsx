"use client";

import { useMemo, useState } from "react";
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

/** Input id for a field; error summary links target it. */
const fieldId = (field: keyof EmailFields) => `email-${field}`;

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
 * Any field change clears the status line, so a stale "Fix N fields" or
 * "copied" message never outlives the content it described.
 */
export function EmailTemplateGenerator({ senderAddress, brandRevision }: EmailTemplateGeneratorProps) {
  const [fields, setFields] = useState<EmailFields>(DEFAULT_EMAIL_FIELDS);
  const [device, setDevice] = useState<"desktop" | "phone">("desktop");
  const [status, setStatus] = useState<{ message: string; error: boolean }>({ message: "", error: false });
  const [showErrors, setShowErrors] = useState(false);
  const errors = useMemo(() => validateEmailFields(fields), [fields]);
  const html = useMemo(() => renderEmailHtml(fields), [fields]);

  /** Updates one field and clears the status line, which described the previous content. */
  const set = <K extends keyof EmailFields>(key: K, value: EmailFields[K]) => {
    setFields((current) => ({ ...current, [key]: value }));
    setStatus({ message: "", error: false });
  };
  const errorFor = (field: keyof EmailFields) => (showErrors ? errors.find((error) => error.field === field) : undefined);

  /** Blocks export and shows every problem when the email is not ready. */
  const ready = () => {
    if (!errors.length) return true;
    setShowErrors(true);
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

  return (
    <div className="home-editor">
      <dl className="home-state">
        <div><dt>Template</dt><dd>{WHAT_I_NEED_SOURCE.name} · from the {WHAT_I_NEED_SOURCE.capture}</dd></div>
        <div><dt>Brand guide</dt><dd>BRAND.md revision of <time dateTime={brandRevision.dateTime}>{brandRevision.label}</time>, correspondence treatment</dd></div>
        <div><dt>Saved</dt><dd>Nothing. Fields stay in this tab only and are cleared on reload.</dd></div>
      </dl>

      {showErrors && errors.length ? (
        <div className="home-error-summary" role="alert" aria-labelledby="email-error-heading">
          <h2 id="email-error-heading">Fix {errors.length === 1 ? "this field" : `these ${errors.length} fields`}</h2>
          <ul>{errors.map((error) => <li key={error.field + error.message}><a href={`#${fieldId(error.field)}`}>{error.message}</a></li>)}</ul>
        </div>
      ) : null}

      <div className="home-columns">
        <form className="home-form" aria-labelledby="email-form-heading" noValidate onSubmit={(event) => { event.preventDefault(); void copyFormatted(); }}>
          <h2 id="email-form-heading">Write the message</h2>
          {field("subject", { hint: "Also used as the email's only headline." })}
          {field("firstName")}
          {field("project")}
          {field("milestone")}
          <fieldset className="home-group">
            <legend>Checklists</legend>
            {field("needed", { multiline: true, rows: 6, hint: "One item per line: Label | explanation. Delete lines you don't need." })}
            {field("review", { multiline: true, hint: "Optional. Same format." })}
          </fieldset>
          <fieldset className="home-group">
            <legend>Project folder</legend>
            <label className="email-check"><input type="checkbox" checked={fields.includeFolder} onChange={(event) => set("includeFolder", event.target.checked)} /> {EMAIL_FIELD_LABELS.includeFolder}</label>
            {fields.includeFolder ? (
              <>
                {field("folderUrl", { type: "url", hint: "A full https:// link." })}
                {field("files", { hint: "For example: proposal and review notes" })}
                {field("uploadFolder", { hint: "For example: 03 Source assets" })}
              </>
            ) : null}
          </fieldset>
          <fieldset className="home-group">
            <legend>Next steps and timing</legend>
            {field("nextTasks", { multiline: true, hint: "Optional. One task or milestone per line." })}
            {field("dueDate", { hint: "For example: Friday, December 11" })}
            {field("requiredItem", { hint: "For example: signed agreement" })}
            <label className="email-check"><input type="checkbox" checked={fields.includeSecurity} onChange={(event) => set("includeSecurity", event.target.checked)} /> {EMAIL_FIELD_LABELS.includeSecurity}</label>
          </fieldset>
          <div className="home-actions">
            <button type="submit" className="studio-button">Copy formatted email</button>
            <button type="button" className="studio-button studio-button-secondary" onClick={() => void copyPlain()}>Copy plain text</button>
            <button type="button" className="studio-button studio-button-secondary" onClick={download}>Download HTML</button>
          </div>
          <p className={`home-status${status.error ? " email-status-error" : ""}`} role="status" aria-live="polite">{status.message || (errors.length ? "Fill the required fields to copy or export." : "Ready to copy or download.")}</p>
          <p className="home-hint">Nothing is sent from here. Direct client email comes from {senderAddress}; check the From and Reply-To addresses and the app&rsquo;s live signature before sending.</p>
        </form>

        <section className="home-preview" aria-labelledby="email-preview-heading">
          <h2 id="email-preview-heading">Live preview</h2>
          <p className="home-hint">Message body only, with no signature. Check it again in the sending app, especially on a phone.</p>
          <div className="home-device" role="group" aria-label="Preview width">
            <button type="button" aria-pressed={device === "desktop"} onClick={() => setDevice("desktop")}>Desktop</button>
            <button type="button" aria-pressed={device === "phone"} onClick={() => setDevice("phone")}>Phone (375px)</button>
          </div>
          <p className="email-subject"><strong>Subject:</strong> {fields.subject.trim() || "[SUBJECT]"}</p>
          <div className={`home-frame home-frame-${device}`}>
            {/* Empty sandbox: the preview runs no scripts and cannot reach this page. */}
            <iframe title={`Email preview, ${device} width`} sandbox="" srcDoc={html} />
          </div>
        </section>
      </div>
    </div>
  );
}
