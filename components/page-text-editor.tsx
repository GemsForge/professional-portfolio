"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { useStudioActionsSlot } from "@/hooks/use-studio-actions-slot";
import { pageApi, usePageTextEditor } from "@/hooks/use-page-text-editor";
import { EDITABLE_ATTRIBUTE, PAGE_CONTENT_API, PAGE_TEXT_MAX, type PageField, type PageFieldError } from "@/lib/page-content";
import { requestJson } from "@/lib/homepage-content";

/** A page as the picker lists it. */
interface PageSummary {
  route: string;
  name: string;
  fieldCount: number;
}

const FORM_ID = "page-text-form";

/** Input id for a field key in the side panel; keys contain dots, which are valid in ids. */
const inputId = (key: string) => `page-text-${key}`;

function when(iso: string) {
  return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/**
 * Styles injected into the edit-mode preview so editable text is easy to find.
 * Text is outlined on hover and focus; changed text keeps a solid marker, and
 * text with an error is marked in red as well as described in the summary.
 * Cleared text keeps a visible, clickable "Type here" box so it can be refilled.
 */
const FRAME_STYLE = `
[${EDITABLE_ATTRIBUTE}]{cursor:text;border-radius:3px;outline:1px dashed transparent;outline-offset:2px;transition:outline-color .15s}
body:hover [${EDITABLE_ATTRIBUTE}]{outline-color:rgba(127,127,127,.45)}
[${EDITABLE_ATTRIBUTE}]:hover{outline:2px dashed #c9a227}
[${EDITABLE_ATTRIBUTE}]:focus{outline:3px solid #c9a227;background:rgba(201,162,39,.12)}
[${EDITABLE_ATTRIBUTE}][data-changed]{box-shadow:inset 0 -2px 0 #c9a227}
[${EDITABLE_ATTRIBUTE}][aria-invalid=true]{outline:3px solid #b3261e}
[${EDITABLE_ATTRIBUTE}]:empty{display:inline-block;min-width:6ch;min-height:1em;outline:2px dashed #b3261e}
[${EDITABLE_ATTRIBUTE}]:empty::before{content:"Type here";opacity:.55;font-style:italic}
`;

/**
 * Site content editor for the text on every site page (#257).
 *
 * Shows the real page in an edit-mode preview where each piece of text can be
 * clicked and typed over in place. Text that is not shown on the page (the
 * search title and description, image descriptions, screen reader labels, and
 * text in closed dialogs) is listed beside it. Same save draft → publish →
 * restore flow as the homepage header editor; links, images, and layout stay
 * in code. Actions portal into the studio top bar, so mount only one editor
 * that does so at a time.
 */
export function PageTextEditor() {
  const [pages, setPages] = useState<PageSummary[] | null>(null);
  const [route, setRoute] = useState("/about/");
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    void requestJson<{ pages: PageSummary[] }>(PAGE_CONTENT_API, { headers: { Accept: "application/json" }, cache: "no-store" }).then(({ data, error }) => {
      if (!data) return setLoadError(error ?? "Could not load the site pages.");
      setPages(data.pages);
      if (!data.pages.some((page) => page.route === "/about/") && data.pages[0]) setRoute(data.pages[0].route);
    });
  }, []);

  if (!pages) return <p className="home-status" role="status">{loadError || "Loading site pages…"}</p>;

  return (
    <div className="page-text-editor">
      <div className="home-field page-text-picker">
        <label htmlFor="page-text-page">Page</label>
        <select id="page-text-page" value={route} onChange={(event) => setRoute(event.target.value)}>
          {pages.map((page) => <option key={page.route} value={page.route}>{page.name} ({page.route})</option>)}
        </select>
      </div>
      {/* Keyed by route so switching pages starts from that page's saved state. */}
      <PageTextWorkspace key={route} route={route} />
    </div>
  );
}

/** Editable text runs in the preview document, by field key. */
function spansIn(doc: Document | null | undefined) {
  const byKey = new Map<string, HTMLElement[]>();
  doc?.querySelectorAll<HTMLElement>(`[${EDITABLE_ATTRIBUTE}]`).forEach((span) => {
    const key = span.getAttribute(EDITABLE_ATTRIBUTE) ?? "";
    byKey.set(key, [...(byKey.get(key) ?? []), span]);
  });
  return byKey;
}

/** One page: the click-to-edit preview, the panel for text not on the page, actions, and history. */
function PageTextWorkspace({ route }: { route: string }) {
  const editor = usePageTextEditor(route);
  const { page, text, draft, published, versions, status, message, errors, dirty, publishable, busy, update } = editor;
  const frameRef = useRef<HTMLIFrameElement>(null);
  const historyRef = useRef<HTMLDialogElement>(null);
  const actionsSlot = useStudioActionsSlot();
  /** Keys of fields shown (visible) on the page; null until the preview has loaded. */
  const [onPage, setOnPage] = useState<Set<string> | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  /**
   * The preview's address is fixed when the page first loads; after that the
   * editor writes text into it directly, so it never reloads and keeps its scroll.
   */
  const [frameSrc, setFrameSrc] = useState<string | null>(null);
  if (page && frameSrc === null) setFrameSrc(pageApi(route, "preview", `&source=${draft ? "draft" : "published"}&mode=edit`));

  /** Makes every marked text run in the loaded preview editable and wires it to the editor state. */
  const attach = useCallback(() => {
    const doc = frameRef.current?.contentDocument;
    if (!doc || !page) return;
    const style = doc.createElement("style");
    style.textContent = FRAME_STYLE;
    doc.head.appendChild(style);
    // Links, buttons, and forms would leave the page or open its dialogs; while editing, a click only places the cursor.
    doc.addEventListener("click", (event) => {
      if ((event.target as Element | null)?.closest?.("a, button, summary, label")) event.preventDefault();
    }, true);
    doc.addEventListener("submit", (event) => event.preventDefault(), true);

    const byKey = spansIn(doc);
    const visible = new Set<string>();
    for (const [key, spans] of byKey) {
      const field = page.fields.find((item) => item.key === key);
      if (!field) continue;
      for (const span of spans) {
        if (span.getClientRects().length) visible.add(key);
        try { span.contentEditable = "plaintext-only"; } catch { span.contentEditable = "true"; }
        span.spellcheck = true;
        span.setAttribute("role", "textbox");
        span.setAttribute("aria-label", `${field.group}: ${field.label}`);
        span.addEventListener("focus", () => setSelected(key));
        // Page text is one line: Enter and Escape finish editing instead of adding a break.
        span.addEventListener("keydown", (event) => {
          if (event.key === "Enter" || event.key === "Escape") { event.preventDefault(); span.blur(); }
          // Select all selects only this text, not the whole page.
          if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "a") {
            event.preventDefault();
            const range = doc.createRange();
            range.selectNodeContents(span);
            doc.getSelection()?.removeAllRanges();
            doc.getSelection()?.addRange(range);
          }
        });
        // Paste as one line of plain text at the cursor, so line breaks never reach the text
        // and the cursor is not reset when the editor tidies them afterwards.
        span.addEventListener("paste", (event) => {
          event.preventDefault();
          const pasted = (event.clipboardData?.getData("text/plain") ?? "").replace(/\s*[\r\n]+\s*/g, " ");
          if (!doc.execCommand("insertText", false, pasted)) {
            const range = doc.getSelection()?.getRangeAt(0);
            if (!range) return;
            range.deleteContents();
            range.insertNode(doc.createTextNode(pasted));
            range.collapse(false);
            span.dispatchEvent(new Event("input", { bubbles: true }));
          }
        });
        span.addEventListener("input", () => {
          const value = (span.textContent ?? "").replace(/\s*\n\s*/g, " ");
          // Browsers can leave a stray <br> or empty text node behind; clear them so :empty shows the "Type here" box.
          if (!value) span.textContent = "";
          // A field can appear more than once (e.g. a label repeated in a menu); keep every copy in step.
          for (const copy of byKey.get(key) ?? []) if (copy !== span) copy.textContent = value;
          update(key, value);
        });
      }
    }
    setOnPage(visible);
  }, [page, update]);

  // Mirror the working text into the preview: covers Reset, Discard, the side panel, and restores.
  useEffect(() => {
    if (!page || !onPage) return;
    const byKey = spansIn(frameRef.current?.contentDocument);
    for (const field of page.fields) {
      const value = text[field.key] ?? field.default;
      const invalid = errors.some((error) => error.field === field.key);
      for (const span of byKey.get(field.key) ?? []) {
        if (span.textContent !== value) span.textContent = value;
        span.toggleAttribute("data-changed", value !== field.default);
        if (invalid) span.setAttribute("aria-invalid", "true"); else span.removeAttribute("aria-invalid");
      }
    }
  }, [errors, onPage, page, text]);

  if (!page) return <p className="home-status" role="status" aria-live="polite">{message}</p>;

  /** Focuses a field wherever it is edited: in the page if shown there, otherwise in the side panel. */
  const focusField = (key: string) => {
    // Prefer a copy that is on screen; any copy will do, since cleared text still renders as a "Type here" box.
    const spans = onPage?.has(key) ? spansIn(frameRef.current?.contentDocument).get(key) ?? [] : [];
    const span = spans.find((item) => item.getClientRects().length) ?? spans[0];
    if (span) {
      span.scrollIntoView({ block: "center", behavior: "smooth" });
      span.focus();
    } else {
      document.getElementById(inputId(key))?.focus();
    }
  };

  const besideFields = onPage ? page.fields.filter((field) => !onPage.has(field.key)) : [];
  const besideGroups = [...new Set(besideFields.map((field) => field.group))];
  const selectedField = page.fields.find((field) => field.key === selected);
  const changedCount = page.fields.filter((field) => (text[field.key] ?? field.default) !== field.default).length;
  const draftState = dirty ? "Unsaved changes" : draft ? `Draft saved ${when(draft.savedAt)}` : "No draft saved";

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void editor.save();
  };

  const actions = (
    <div className="ws-actions">
      <p className="ws-draft-state">{draftState}</p>
      <button type="button" className="ws-bar-button" onClick={() => historyRef.current?.showModal()}>History</button>
      <button type="submit" form={FORM_ID} className="ws-bar-button" disabled={busy}>{status === "saving" ? "Saving…" : "Save draft"}</button>
      <button type="button" className="ws-bar-button ws-bar-primary" disabled={busy || !publishable} onClick={() => void editor.publish()}>
        {status === "publishing" ? "Publishing…" : dirty ? "Save and publish" : "Publish draft"}
      </button>
    </div>
  );

  return (
    <div className="home-editor ws-editor">
      {actionsSlot ? createPortal(actions, actionsSlot) : actions}

      <div className="ws-status-row">
        <dl className="home-state">
          <div><dt>Visitors see</dt><dd>{published ? `Version published ${when(published.publishedAt)}` : "The built-in text (nothing published yet)"}</dd></div>
          <div><dt>Changed from built-in</dt><dd>{changedCount === 1 ? "1 piece of text" : `${changedCount} pieces of text`}</dd></div>
        </dl>
        <p className="home-status" role="status" aria-live="polite">{message}</p>
      </div>

      {errors.length ? <ErrorSummary errors={errors} onPick={focusField} /> : null}

      <div className="page-text-layout">
        <section className="page-text-canvas" aria-labelledby="page-text-canvas-heading">
          <div className="page-text-canvas-head">
            <h2 id="page-text-canvas-heading">{page.name}</h2>
            <p className="home-hint">Click any outlined text on the page and type. Enter or Esc finishes. Links and buttons don&apos;t navigate while you edit. <a href={pageApi(route, "preview", "&source=draft")} target="_blank" rel="noopener">Open the saved draft in a new tab</a></p>
          </div>
          {/* Always rendered, so choosing text never shifts the page under the pointer. */}
          <div className="page-text-selected" aria-live="polite">
            {selectedField ? (
              <>
                <p><strong>{selectedField.group} · {selectedField.label}</strong></p>
                {(text[selectedField.key] ?? selectedField.default) !== selectedField.default ? (
                  <p className="home-hint">Built-in: “{selectedField.default}” <button type="button" className="home-remove" onClick={() => update(selectedField.key, selectedField.default)}>Reset</button></p>
                ) : <p className="home-hint">Built-in text.</p>}
              </>
            ) : (
              <>
                <p><strong>No text selected</strong></p>
                <p className="home-hint">Click outlined text on the page to edit it.</p>
              </>
            )}
          </div>
          <div className="home-frame page-text-frame">
            {frameSrc ? <iframe ref={frameRef} title={`${page.name}, editable preview`} src={frameSrc} onLoad={attach} /> : null}
          </div>
        </section>

        <form id={FORM_ID} className="home-form page-text-side" onSubmit={onSubmit} aria-labelledby="page-text-side-heading" noValidate>
          <h2 id="page-text-side-heading">Text not shown on the page</h2>
          <p className="home-hint">Search results and link previews, image descriptions, screen reader labels, and text in closed pop-ups.</p>
          {!onPage ? <p className="home-hint">Loading the page…</p> : besideGroups.map((group) => (
            <fieldset className="home-group" key={group}>
              <legend>{group}</legend>
              {besideFields.filter((field) => field.group === group).map((field) => (
                <TextField key={field.key} field={field} value={text[field.key] ?? field.default} error={errors.find((error) => error.field === field.key)?.message} onChange={(value) => update(field.key, value)} />
              ))}
            </fieldset>
          ))}
          <button type="button" className="home-reset" disabled={busy || !dirty} onClick={editor.discard}>Discard unsaved changes</button>
        </form>
      </div>

      <dialog ref={historyRef} className="home-history ws-history" aria-labelledby="page-text-history-heading">
        <div className="ws-history-head">
          <h2 id="page-text-history-heading">Published versions of {page.name}</h2>
          <button type="button" className="home-remove" onClick={() => historyRef.current?.close()}>Close</button>
        </div>
        {versions.length ? (
          <ol>
            {versions.map((version) => {
              const live = version.versionId === published?.versionId;
              return (
                <li key={version.versionId}>
                  <span>
                    <strong>{when(version.publishedAt)}</strong>
                    {version.restoredFrom ? " · restored from an earlier version" : ""}
                    {live ? <span className="studio-chip studio-chip-live">Live</span> : null}
                  </span>
                  {live ? null : (
                    <button type="button" className="studio-button studio-button-secondary" disabled={busy} onClick={() => {
                      // Restoring replaces the draft; confirm before losing edits that are not published.
                      if (publishable && !window.confirm("Restoring replaces your draft, including edits that are not published. Continue?")) return;
                      void editor.restore(version.versionId);
                      historyRef.current?.close();
                    }}>
                      Restore the version from {when(version.publishedAt)}
                    </button>
                  )}
                </li>
              );
            })}
          </ol>
        ) : <p className="home-hint">Nothing has been published for this page yet. Visitors see the built-in text.</p>}
        <p className="home-hint">Restoring publishes that version again as a new version and makes it your draft. It changes only this page&apos;s text.</p>
      </dialog>
    </div>
  );
}

/** Lists field errors; each link takes the owner to the field, in the page or the side panel. */
function ErrorSummary({ errors, onPick }: { errors: PageFieldError[]; onPick: (key: string) => void }) {
  return (
    <div className="home-error-summary" role="alert">
      <h2>Fix {errors.length === 1 ? "this text" : `these ${errors.length} pieces of text`}</h2>
      <ul>
        {errors.map((error) => (
          <li key={error.field + error.message}>
            <a href={`#${inputId(error.field)}`} onClick={(event) => { event.preventDefault(); onPick(error.field); }}>{error.message}</a>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** One labelled text input for text not shown on the page, with its built-in text, a reset, and any error. */
function TextField({ field, value, error, onChange }: { field: PageField; value: string; error?: string; onChange: (value: string) => void }) {
  const id = inputId(field.key);
  const changed = value !== field.default;
  const describedBy = [changed ? `${id}-default` : "", error ? `${id}-error` : ""].filter(Boolean).join(" ") || undefined;
  const common = { id, value, maxLength: PAGE_TEXT_MAX + 20, "aria-invalid": error ? true : undefined, "aria-describedby": describedBy };
  return (
    <div className="home-field">
      <label htmlFor={id}>{field.label}</label>
      {field.default.length > 60
        ? <textarea {...common} rows={3} onChange={(event) => onChange(event.target.value)} />
        : <input {...common} type="text" onChange={(event) => onChange(event.target.value)} />}
      {changed ? (
        <p className="home-hint" id={`${id}-default`}>
          Built-in: “{field.default}” <button type="button" className="home-remove" onClick={() => onChange(field.default)}>Reset</button>
        </p>
      ) : null}
      {error ? <p className="home-error" id={`${id}-error`}>{error}</p> : null}
    </div>
  );
}
