"use client";

import { BRAND_APPLICATION_API, SURFACES, brandSurfaceProblem, type BrandApplication } from "@/lib/brand-application";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { EmptyState } from "@/components/ui-states";
import { createPortal, flushSync } from "react-dom";
import { BrandGuideLink } from "@/components/brand-drive-update";
import { BrandRulesField } from "@/components/brand-rules-field";
import { WorkspaceOutline } from "@/components/workspace-outline";
import { useSectionEdit, type SectionEdit } from "@/hooks/use-section-edit";
import { useStudioActionsSlot } from "@/hooks/use-studio-actions-slot";
import {
  BRAND_AUDIENCE_RULES,
  BRAND_AUDIENCE_TEST,
  BRAND_PLATFORMS,
  BRAND_GUIDE_DOC,
  BRAND_SOURCE,
} from "@/lib/brand-guide";
import {
  AA_CONTRAST,
  BRAND_FONT_PLATFORMS,
  BRAND_FONT_ROLES,
  BRAND_KIT_API,
  BRAND_LIMITS,
  DEFAULT_CODE_FONT,
  brandPlatformLabels,
  approvedBrandPairs,
  brandFieldId,
  brandFontStack,
  brandSectionOf,
  validateBrandKit,
  type BrandBanner,
  type BrandCustomFont,
  type BrandFont,
  type BrandFontRole,
  type BrandImage,
  type BrandKitContent,
  type BrandKitFieldError,
  type BrandKitSaved,
  type BrandKitVersion,
} from "@/lib/brand-kit-content";
import { requestJson } from "@/lib/homepage-content";

/**
 * Brand kit sections in the outline (#235, #240). The first four are edited
 * here; audience rules, previews and platform treatments stay read-only.
 */
type BrandSectionId = "logo" | "palette" | "type" | "contacts" | "audience" | "previews" | "platforms";
const BRAND_SECTIONS: readonly { id: BrandSectionId; label: string }[] = [
  { id: "logo", label: "Logo and banners" },
  { id: "palette", label: "Brand colors" },
  { id: "type", label: "Type and voice" },
  { id: "contacts", label: "Contact identities" },
  { id: "audience", label: "Whose brand goes on it" },
  { id: "previews", label: "Previews" },
  { id: "platforms", label: "Platform treatments" },
];
/** Id of the pane the outline switches, and of the form the top bar's Save submits. */
const PANE_ID = "brand-pane";
const FORM_ID = "brand-form";
const JSON_HEADERS = { Accept: "application/json", "Content-Type": "application/json" };
/** Where an uploaded file is served from, owner-only. */
const assetUrl = (id: string) => `${BRAND_KIT_API}/assets/${encodeURIComponent(id)}`;
const HEX = /^#[0-9a-f]{6}$/i;

/** Formats the mirrored Drive revision time in UTC so the label never shifts with the viewer's time zone. */
function sourceRevision() {
  return new Date(BRAND_SOURCE.modifiedTime).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }) + " UTC";
}

/**
 * Keyboard-reachable, labelled scroll container for a brand table (#159).
 *
 * The tables keep real table layout and header semantics at every width; on
 * narrow screens they scroll sideways inside this region instead of being
 * restyled into grids. `tabIndex={0}` lets keyboard users scroll it, and the
 * `region` role with `label` tells screen-reader users what they are in.
 */
function TableRegion({ label, children }: { label: string; children: ReactNode }) {
  return <div className="brand-table-scroll" role="region" aria-label={label} tabIndex={0}>{children}</div>;
}

/**
 * Focuses the input for a field path, or the nearest list it belongs to
 * (`voice.3` falls back to the `voice` text area).
 */
function focusField(field: string) {
  for (let parts = field.split("."); parts.length; parts = parts.slice(0, -1)) {
    const element = document.getElementById(brandFieldId(parts.join(".")));
    if (element) { element.focus(); return; }
  }
}

/** Uploads one file to the Brand kit store; returns the stored id and name, or an error message. */
async function uploadAsset(file: File, kind: "image" | "font"): Promise<{ id: string; name: string } | string> {
  const form = new FormData();
  form.set("file", file);
  form.set("kind", kind);
  const response = await fetch(`${BRAND_KIT_API}/assets`, { method: "POST", body: form, headers: { Accept: "application/json" } }).catch(() => null);
  const data = await response?.json().catch(() => null) as { asset?: { id: string; name: string }; error?: string } | null;
  return response?.ok && data?.asset ? data.asset : data?.error ?? "Could not upload that file. Try again.";
}

/** A font in the kit: one of the fixed roles, or `custom.N` for the Nth owner-added font type. */
type FontKey = BrandFontRole | `custom.${number}`;

/** Reads the font a key points at. */
function fontAt(content: BrandKitContent, key: FontKey): BrandFont | BrandCustomFont {
  return key.startsWith("custom.") ? content.type.custom[Number(key.slice(7))] : content.type[key as BrandFontRole];
}

/** Returns a copy of the kit with the keyed font's fields replaced by `next`. */
function withFont(draft: BrandKitContent, key: FontKey, next: Partial<BrandCustomFont>): BrandKitContent {
  if (!key.startsWith("custom.")) {
    const role = key as BrandFontRole;
    return { ...draft, type: { ...draft.type, [role]: { ...draft.type[role], ...next } } };
  }
  const index = Number(key.slice(7));
  return { ...draft, type: { ...draft.type, custom: draft.type.custom.map((font, at) => (at === index ? { ...font, ...next } : font)) } };
}

/**
 * Owner Brand kit editor (#240), formerly a read-only mirror of BRAND.md (#159).
 *
 * The owner edits the logo and banners (uploads with alt text), brand colors
 * (approved text pairs are computed, not typed), fonts (family, fallback and
 * an optional uploaded file) with voice guidelines, and contact identities.
 * Save keeps the kit in R2 for the studio's downloads (the live guide is the
 * BRAND Google Doc, #369); History restores
 * an earlier save. The side panel downloads the brand book (one HTML file that
 * prints to PDF) and a generated BRAND.md, both from the last save.
 *
 * One kit only, and a reference: saving does not restyle the studio, the
 * site or Templates (see `lib/brand-kit-content.ts`); driving the app from it
 * needs new studio settings.
 *
 * Audience rules, previews and platform treatments stay read-only from
 * `lib/brand-guide.ts`. Panel layout (#235): the outline picks one section,
 * draft state, History and Save sit in the studio top bar, and an error
 * summary link opens the section that holds the field before focusing it.
 */
export function BrandKit() {
  const [section, setSection] = useState<BrandSectionId>("logo");
  const [application, setApplication] = useState<BrandApplication | null>(null);
  const [content, setContent] = useState<BrandKitContent | null>(null);
  const [saved, setSaved] = useState<BrandKitSaved | null>(null);
  const [baseline, setBaseline] = useState("");
  const [versions, setVersions] = useState<Omit<BrandKitVersion, "content">[]>([]);
  const [errors, setErrors] = useState<BrandKitFieldError[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(true);
  const [uploading, setUploading] = useState<string | null>(null);
  const historyRef = useRef<HTMLDialogElement>(null);
  const actionsSlot = useStudioActionsSlot();

  useEffect(() => {
    let active = true;
    void requestJson<{ settings: BrandApplication }>(BRAND_APPLICATION_API, { cache: "no-store" })
      .then(({ data }) => { if (active && data) setApplication(data.settings); });
    return () => { active = false; };
  }, []);

  const load = useCallback(async () => {
    const { data, error } = await requestJson<{ kit: BrandKitSaved | null; versions: Omit<BrandKitVersion, "content">[]; defaults: BrandKitContent }>(BRAND_KIT_API, { headers: { Accept: "application/json" }, cache: "no-store" });
    if (data) {
      const loaded = data.kit?.content ?? data.defaults;
      // Kits saved before the code role or added font types existed lack them; show the defaults until the next save.
      const start = { ...loaded, type: { ...loaded.type, code: loaded.type.code ?? DEFAULT_CODE_FONT, custom: loaded.type.custom ?? [] } };
      setSaved(data.kit);
      setVersions(data.versions);
      setContent(start);
      setBaseline(JSON.stringify(start));
    } else setMessage(error ?? "Could not load the Brand kit.");
    setBusy(false);
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => (active ? load() : null));
    return () => { active = false; };
  }, [load]);

  const brandWarnings = application && content ? SURFACES.filter((surface) => application.enabled[surface])
    .map((surface) => ({ surface, problem: brandSurfaceProblem(surface, application, content) })).filter((item) => item.problem) : [];
  const dirty = !!content && JSON.stringify(content) !== baseline;
  // Warn before leaving with unsaved edits; uploads are kept, but the kit is not saved until Save.
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const fieldError = (field: string) => errors.find((error) => error.field === field)?.message;
  /** Props that tie an input to its error message, if it has one. */
  const invalid = (field: string) => fieldError(field) ? { "aria-invalid": true, "aria-describedby": `${brandFieldId(field)}-error` } : {};
  const errorText = (field: string) => fieldError(field) ? <p className="home-error" id={`${brandFieldId(field)}-error`}>{fieldError(field)}</p> : null;
  const issues = (id: BrandSectionId) => errors.filter((error) => brandSectionOf(error.field) === id).length;
  const update = (change: (draft: BrandKitContent) => BrandKitContent) => setContent((current) => (current ? change(current) : current));
  // Colors and contact identities show read-only until Edit (#240); a section with errors stays open so the
  // summary can focus the field. Edit focuses the first field, or the Add button when the list is empty.
  const firstOr = (fieldId: string, heading: string) => () =>
    document.getElementById(fieldId) ?? document.querySelector<HTMLElement>(`[aria-labelledby="${heading}"] .studio-button`);
  const colorsEdit = useSectionEdit(errors.some((error) => brandSectionOf(error.field) === "palette"), firstOr(brandFieldId("colors.0.name"), "brand-palette-heading"));
  const fontsEdit = useSectionEdit(errors.some((error) => error.field.startsWith("type")), () => document.getElementById(brandFieldId("type.headings.family")));
  const contactsEdit = useSectionEdit(errors.some((error) => brandSectionOf(error.field) === "contacts"), firstOr(brandFieldId("contacts.0.address"), "brand-contacts-heading"));
  /** Edit or Done for a read-only section; Done is hidden while errors keep the section open. */
  const editToggle = (edit: SectionEdit, label: string) => edit.open
    ? (edit.locked ? null : <button type="button" className="home-remove" onClick={() => edit.setEditing(false)}>Done<span className="visually-hidden"> editing {label}</span></button>)
    : <button ref={edit.editRef} type="button" className="home-remove" onClick={() => edit.setEditing(true)}>Edit<span className="visually-hidden"> {label}</span></button>;

  /** Validates, then saves; on errors opens the first one's section and focuses the summary. */
  const save = async () => {
    if (!content) return;
    const local = validateBrandKit(content);
    if (!local.ok) {
      flushSync(() => { setErrors(local.errors); setSection(brandSectionOf(local.errors[0].field)); });
      setMessage("Fix the highlighted fields and try again.");
      document.getElementById("brand-error-heading")?.focus();
      return;
    }
    setBusy(true);
    const { data, error, errors: serverErrors } = await requestJson<{ saved: BrandKitSaved }>(BRAND_KIT_API, {
      method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ content: local.content, baseSavedAt: saved?.savedAt ?? null }),
    });
    setBusy(false);
    if (!data) { setErrors((serverErrors as BrandKitFieldError[] | undefined) ?? []); setMessage(error ?? "Could not save the Brand kit."); return; }
    setErrors([]);
    setSaved(data.saved);
    setContent(data.saved.content);
    setBaseline(JSON.stringify(data.saved.content));
    const affected = application ? SURFACES.filter((surface) => application.enabled[surface] && brandSurfaceProblem(surface, application, data.saved.content)) : [];
    setMessage(affected.length ? "Saved. These surfaces use their built-in fallback: " + affected.join(", ") + "." : "Saved. Downloads now use this version.");
    const { data: fresh } = await requestJson<{ versions: Omit<BrandKitVersion, "content">[] }>(BRAND_KIT_API, { headers: { Accept: "application/json" }, cache: "no-store" });
    if (fresh) setVersions(fresh.versions);
  };

  /** Makes an earlier save the kit again; asks first when there are unsaved edits. */
  const restore = async (versionId: string) => {
    if (dirty && !window.confirm("Restoring replaces your unsaved changes. Restore this version?")) return;
    setBusy(true);
    const { data, error } = await requestJson<{ saved: BrandKitSaved }>(`${BRAND_KIT_API}/restore`, {
      method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ versionId, baseSavedAt: saved?.savedAt ?? null }),
    });
    setMessage(data ? "Restored. That version is the Brand kit again." : error ?? "Could not restore.");
    historyRef.current?.close();
    await load();
  };

  /** Uploads an image and places it with `place`; keeps the field's alt text if it had one. */
  const uploadImage = async (field: string, file: File | undefined, place: (picture: BrandImage) => void, previous: BrandImage | null) => {
    if (!file) return;
    setUploading(field);
    const result = await uploadAsset(file, "image");
    setUploading(null);
    if (typeof result === "string") { setErrors([{ field, message: result }]); setMessage(result); return; }
    setErrors((current) => current.filter((error) => error.field !== field));
    place({ id: result.id, alt: previous?.alt ?? "" });
    setMessage("Uploaded. Add alt text, then save.");
  };

  /** Uploads a font file for one typeface role. */
  const uploadFont = async (key: FontKey, file: File | undefined) => {
    if (!file) return;
    const field = `type.${key}.file`;
    setUploading(field);
    const result = await uploadAsset(file, "font");
    setUploading(null);
    if (typeof result === "string") { setErrors([{ field, message: result }]); setMessage(result); return; }
    setErrors((current) => current.filter((error) => error.field !== field));
    update((draft) => withFont(draft, key, { file: { id: result.id, name: result.name } }));
    setMessage("Font uploaded. Save to keep it.");
  };

  const draftState = busy && !content ? "Loading…" : dirty ? "Unsaved changes" : saved ? `Saved ${new Date(saved.savedAt).toLocaleString()}` : "Not saved yet: starting from BRAND.md";
  const actions = (
    <div className="ws-actions">
      <p className="ws-draft-state">{draftState}</p>
      <button type="button" className="ws-bar-button" onClick={() => historyRef.current?.showModal()}>History</button>
      <button type="submit" form={FORM_ID} className="ws-bar-button ws-bar-primary" disabled={busy || !content}>Save</button>
    </div>
  );

  if (!content) {
    return <div className="brand-kit ws-editor">{actionsSlot ? createPortal(actions, actionsSlot) : actions}<p className="home-status" role="status" aria-live="polite">{message || "Loading the Brand kit…"}</p></div>;
  }

  const pairs = approvedBrandPairs(content.colors);
  // Uploaded fonts preview under their own names so they never clash with fonts the page already uses.
  const previewFamily = (key: FontKey) => `brand-kit-preview-${key.replace(".", "-")}`;
  /** Sample text for a font preview; the code role shows characters that are easy to confuse. */
  const specimenText = (key: FontKey) => (key === "code" ? "const a = 0O; 1lI {}" : "Aa The quick brown fox");
  const previewStack = (key: FontKey, font: BrandFont) => (font.file ? `"${previewFamily(key)}", ` : "") + brandFontStack(font);
  const fontKeys: FontKey[] = [...BRAND_FONT_ROLES.map(({ role }) => role), ...content.type.custom.map((_, index) => `custom.${index}` as const)];
  const fontFaces = fontKeys.filter((key) => fontAt(content, key).file)
    .map((key) => `@font-face{font-family:"${previewFamily(key)}";src:url("${assetUrl(fontAt(content, key).file!.id)}");font-display:swap}`).join("");
  const customIndex = (key: FontKey) => (key.startsWith("custom.") ? Number(key.slice(7)) : -1);

  /** One image slot (logo, dark logo or banner): preview, upload, alt text, and Remove. */
  const imageField = (field: string, label: string, picture: BrandImage | null, place: (picture: BrandImage | null) => void, hint: string, dark = false) => (
    <div className="brand-image-field">
      <div className={`brand-image-preview${dark ? " is-dark" : ""}`}>
        {/* Owner-only uploads served by the Brand kit API; next/image would need a loader for that private route. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {picture ? <img src={assetUrl(picture.id)} alt="" /> : <span className="home-hint">No file yet</span>}
      </div>
      <div className="brand-image-controls">
        <div className="home-field">
          <label htmlFor={brandFieldId(field)}>{label}</label>
          <input id={brandFieldId(field)} type="file" accept="image/png,image/jpeg,image/webp" disabled={uploading === field} {...invalid(field)}
            onChange={(event) => { void uploadImage(field, event.currentTarget.files?.[0], place, picture); event.currentTarget.value = ""; }} />
          <p className="home-hint">{uploading === field ? "Uploading…" : hint}</p>
          {errorText(field)}
        </div>
        {picture ? <>
          <div className="home-field">
            <label htmlFor={brandFieldId(`${field}.alt`)}>Alt text</label>
            <input id={brandFieldId(`${field}.alt`)} type="text" value={picture.alt} maxLength={160} {...invalid(`${field}.alt`)}
              onChange={(event) => place({ ...picture, alt: event.currentTarget.value })} />
            {errorText(`${field}.alt`)}
          </div>
          <button type="button" className="home-remove" onClick={() => place(null)}>Remove {label.toLowerCase()}</button>
        </> : null}
      </div>
    </div>
  );

  /**
   * A one-per-line list (logo rules, voice) shown read-only with an Edit button.
   * Errors can name the list or one line in it (`voice.3`); either keeps it open for editing.
   */
  const rulesField = (field: "logoRules" | "voice", label: string, description: string, hint: string) => {
    const lineErrors = errors.filter((error) => error.field === field || error.field.startsWith(`${field}.`));
    return (
      <BrandRulesField id={brandFieldId(field)} label={label} description={description} hint={hint}
        rules={content[field]} invalid={lineErrors.length > 0}
        inputProps={lineErrors.length ? { "aria-invalid": true, "aria-describedby": lineErrors.map((error) => `${brandFieldId(error.field)}-error`).join(" ") } : {}}
        errors={<>{errorText(field)}{content[field].map((_, index) => errorText(`${field}.${index}`))}</>}
        onChange={(lines) => update((draft) => ({ ...draft, [field]: lines }))} />
    );
  };

  /** Family, fallback and optional font file for one typeface role. */
  /** Platform checkboxes and the name field for an owner-added font type. */
  const customFontFields = (index: number, font: BrandCustomFont) => {
    const field = `type.custom.${index}`;
    const set = (next: Partial<BrandCustomFont>) => update((draft) => withFont(draft, `custom.${index}`, next));
    return <>
      <div className="home-field">
        <label htmlFor={brandFieldId(`${field}.label`)}>Font type name</label>
        <input id={brandFieldId(`${field}.label`)} type="text" value={font.label} maxLength={40} {...invalid(`${field}.label`)} onChange={(event) => set({ label: event.currentTarget.value })} />
        <p className="home-hint">Such as Display, Captions or Signature.</p>
        {errorText(`${field}.label`)}
      </div>
      <fieldset className="brand-font-platforms" id={brandFieldId(`${field}.platforms`)} tabIndex={-1} aria-describedby={fieldError(`${field}.platforms`) ? `${brandFieldId(`${field}.platforms`)}-error` : undefined}>
        <legend>Used on</legend>
        {BRAND_FONT_PLATFORMS.map((platform) => (
          <label key={platform.id} className="brand-font-platform">
            <input type="checkbox" checked={font.platforms.includes(platform.id)}
              onChange={(event) => { const on = event.currentTarget.checked; set({ platforms: BRAND_FONT_PLATFORMS.filter((item) => item.id === platform.id ? on : font.platforms.includes(item.id)).map((item) => item.id) }); }} />
            {platform.label}
          </label>
        ))}
        {errorText(`${field}.platforms`)}
      </fieldset>
    </>;
  };

  const fontField = (key: FontKey, label: string) => {
    const font = fontAt(content, key);
    const role = key;
    const index = customIndex(key);
    const set = (next: Partial<BrandFont>) => update((draft) => withFont(draft, key, next));
    return (
      <fieldset className="brand-font">
        <legend>{label}</legend>
        {index >= 0 ? customFontFields(index, font as BrandCustomFont) : null}
        <p className="brand-specimen" style={{ fontFamily: previewStack(role, font) }} aria-hidden="true">{specimenText(role)}</p>
        <div className="home-field">
          <label htmlFor={brandFieldId(`type.${role}.family`)}>Font family</label>
          <input id={brandFieldId(`type.${role}.family`)} type="text" value={font.family} maxLength={60} {...invalid(`type.${role}.family`)} onChange={(event) => set({ family: event.currentTarget.value })} />
          {errorText(`type.${role}.family`)}
        </div>
        <div className="home-field">
          <label htmlFor={brandFieldId(`type.${role}.fallback`)}>Fallback fonts</label>
          <input id={brandFieldId(`type.${role}.fallback`)} type="text" value={font.fallback} maxLength={120} {...invalid(`type.${role}.fallback`)} onChange={(event) => set({ fallback: event.currentTarget.value })} />
          <p className="home-hint">Separate with commas, such as Arial, Helvetica, sans-serif.</p>
          {errorText(`type.${role}.fallback`)}
        </div>
        <div className="home-field">
          <label htmlFor={brandFieldId(`type.${role}.file`)}>Font file (optional)</label>
          <input id={brandFieldId(`type.${role}.file`)} type="file" accept=".woff2,.woff,.ttf,.otf" disabled={uploading === `type.${role}.file`} {...invalid(`type.${role}.file`)}
            onChange={(event) => { void uploadFont(role, event.currentTarget.files?.[0]); event.currentTarget.value = ""; }} />
          <p className="home-hint">{uploading === `type.${role}.file` ? "Uploading…" : font.file ? `Using ${font.file.name}.` : "WOFF2, WOFF, TTF or OTF, up to 2 MB. Upload only fonts your licence lets you embed."}</p>
          {errorText(`type.${role}.file`)}
          {font.file ? <button type="button" className="home-remove" onClick={() => set({ file: null })}>Remove font file</button> : null}
        </div>
        {index >= 0 ? (
          <button type="button" className="home-remove" onClick={() => update((draft) => ({ ...draft, type: { ...draft.type, custom: draft.type.custom.filter((_, at) => at !== index) } }))}>
            Remove font type<span className="visually-hidden"> {label}</span>
          </button>
        ) : null}
      </fieldset>
    );
  };

  return (
    <div className="brand-kit home-editor ws-editor">
      {brandWarnings.length ? <div role="status" className="home-error">Saving this kit leaves these surfaces on their built-in fallback.
        <ul>{brandWarnings.map(({ surface, problem }) => <li key={surface}>{surface}: {problem}</li>)}</ul>
      </div> : null}
      {actionsSlot ? createPortal(actions, actionsSlot) : actions}
      {fontFaces ? <style>{fontFaces}</style> : null}
      <p className="home-status" role="status" aria-live="polite">{message}</p>
      {errors.length ? (
        <div className="home-error-summary" role="alert" aria-labelledby="brand-error-heading">
          <h2 id="brand-error-heading" tabIndex={-1}>Fix {errors.length === 1 ? "this field" : `these ${errors.length} fields`}</h2>
          <ul>{errors.map((error) => (
            <li key={error.field + error.message}>
              <a href={`#${brandFieldId(error.field)}`} onClick={(event) => {
                // The field may sit in a hidden section: render it first, then focus it.
                event.preventDefault();
                flushSync(() => setSection(brandSectionOf(error.field)));
                focusField(error.field);
              }}>{error.message}</a>
            </li>
          ))}</ul>
        </div>
      ) : null}
      <div className="ws-grid ws-pane-grid brand-grid">
        <WorkspaceOutline label="Brand kit sections" current={section} controls={PANE_ID} onSelect={setSection}
          sections={BRAND_SECTIONS.map((item) => ({ ...item, badge: issues(item.id) ? `${issues(item.id)} to fix` : undefined }))} />
        <form id={FORM_ID} className="ws-pane" noValidate aria-label="Brand kit" onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <div id={PANE_ID} className="brand-pane">
          <section aria-labelledby="brand-logo-heading" hidden={section !== "logo"}>
            <h2 id="brand-logo-heading">Logo and banners</h2>
            <div className="brand-row-2">
              <div className="home-field">
                <label htmlFor={brandFieldId("identity.name")}>Brand name</label>
                <input id={brandFieldId("identity.name")} type="text" value={content.identity.name} maxLength={80} {...invalid("identity.name")}
                  onChange={(event) => update((draft) => ({ ...draft, identity: { ...draft.identity, name: event.currentTarget.value } }))} />
                {errorText("identity.name")}
              </div>
              <div className="home-field">
                <label htmlFor={brandFieldId("identity.tagline")}>Tagline (optional)</label>
                <input id={brandFieldId("identity.tagline")} type="text" value={content.identity.tagline} maxLength={160} {...invalid("identity.tagline")}
                  onChange={(event) => update((draft) => ({ ...draft, identity: { ...draft.identity, tagline: event.currentTarget.value } }))} />
                {errorText("identity.tagline")}
              </div>
            </div>
            {imageField("logo", "Logo", content.logo, (picture) => update((draft) => ({ ...draft, logo: picture })), "PNG, JPEG or WebP, up to 3 MB. SVG is not accepted.")}
            {imageField("logoOnDark", "Logo for dark backgrounds", content.logoOnDark, (picture) => update((draft) => ({ ...draft, logoOnDark: picture })), "Optional. Shown on a dark tile in the brand book.", true)}
            {rulesField("logoRules", "Logo rules", "How the logo may be placed, sized and colored. They print in the brand book and BRAND.md.", "One rule per line. Saved with the rest of the kit.")}
            <h3>Banners</h3>
            <p className="home-hint">Up to {BRAND_LIMITS.banners}. The first banner also appears on the brand book cover.</p>
            {errorText("banners")}
            {content.banners.map((banner, index) => {
              const place = (picture: BrandImage | null) => update((draft) => ({ ...draft, banners: picture ? draft.banners.map((item, i) => (i === index ? { ...item, ...picture } : item)) : draft.banners.filter((_, i) => i !== index) }));
              return (
                <div className="brand-banner" key={banner.id}>
                  {imageField(`banners.${index}`, `Banner ${index + 1}`, banner, place, "Replace with a new file, or remove it.")}
                  <div className="home-field">
                    <label htmlFor={brandFieldId(`banners.${index}.label`)}>Banner {index + 1} label</label>
                    <input id={brandFieldId(`banners.${index}.label`)} type="text" value={banner.label} maxLength={60} placeholder="Email header" {...invalid(`banners.${index}.label`)}
                      onChange={(event) => update((draft) => ({ ...draft, banners: draft.banners.map((item, i) => (i === index ? { ...item, label: event.currentTarget.value } : item)) }))} />
                    {errorText(`banners.${index}.label`)}
                  </div>
                </div>
              );
            })}
            {content.banners.length < BRAND_LIMITS.banners ? (
              <div className="home-field">
                <label htmlFor={brandFieldId("banners.new")}>Add a banner</label>
                <input id={brandFieldId("banners.new")} type="file" accept="image/png,image/jpeg,image/webp" disabled={uploading === "banners.new"} {...invalid("banners.new")}
                  onChange={(event) => { void uploadImage("banners.new", event.currentTarget.files?.[0], (picture) => update((draft) => ({ ...draft, banners: [...draft.banners, { ...picture, label: "" } as BrandBanner] })), null); event.currentTarget.value = ""; }} />
                <p className="home-hint">{uploading === "banners.new" ? "Uploading…" : "PNG, JPEG or WebP, up to 3 MB."}</p>
                {errorText("banners.new")}
              </div>
            ) : null}
          </section>

          <section aria-labelledby="brand-palette-heading" hidden={section !== "palette"}>
            <div className="brand-section-head">
              <h2 id="brand-palette-heading">Brand colors</h2>
              {editToggle(colorsEdit, "brand colors")}
            </div>
            <p className="home-hint brand-rules-description">Your palette, in the order it should appear. The text pairs below are worked out from these colors.</p>
            {errorText("colors")}
            {colorsEdit.open ? <>
            <p className="home-hint">Up to {BRAND_LIMITS.colors} colors.</p>
            <ol className="brand-color-list">
              {content.colors.map((color, index) => {
                const set = (next: Partial<typeof color>) => update((draft) => ({ ...draft, colors: draft.colors.map((item, i) => (i === index ? { ...item, ...next } : item)) }));
                const move = (to: number) => update((draft) => { const colors = [...draft.colors]; const [item] = colors.splice(index, 1); colors.splice(to, 0, item); return { ...draft, colors }; });
                const name = color.name || `Color ${index + 1}`;
                return (
                  <li key={index} className="brand-color-row">
                    <span className="brand-swatch" style={{ background: HEX.test(color.hex) ? color.hex : "transparent" }} aria-hidden="true" />
                    <div className="home-field">
                      <label htmlFor={brandFieldId(`colors.${index}.name`)}>Name</label>
                      <input id={brandFieldId(`colors.${index}.name`)} type="text" value={color.name} maxLength={40} {...invalid(`colors.${index}.name`)} onChange={(event) => set({ name: event.currentTarget.value })} />
                      {errorText(`colors.${index}.name`)}
                    </div>
                    <div className="home-field brand-hex">
                      <label htmlFor={brandFieldId(`colors.${index}.hex`)}>Hex</label>
                      <div className="brand-hex-inputs">
                        <input type="color" aria-label={`Pick ${name}`} value={HEX.test(color.hex) ? color.hex : "#000000"} onChange={(event) => set({ hex: event.currentTarget.value })} />
                        <input id={brandFieldId(`colors.${index}.hex`)} type="text" value={color.hex} maxLength={7} spellCheck={false} {...invalid(`colors.${index}.hex`)} onChange={(event) => set({ hex: event.currentTarget.value })} />
                      </div>
                      {errorText(`colors.${index}.hex`)}
                    </div>
                    <div className="home-field brand-role">
                      <label htmlFor={brandFieldId(`colors.${index}.role`)}>Role</label>
                      <input id={brandFieldId(`colors.${index}.role`)} type="text" value={color.role} maxLength={160} {...invalid(`colors.${index}.role`)} onChange={(event) => set({ role: event.currentTarget.value })} />
                      {errorText(`colors.${index}.role`)}
                    </div>
                    <div className="brand-row-actions">
                      <button type="button" className="home-remove" disabled={index === 0} aria-label={`Move ${name} up`} onClick={() => move(index - 1)}>Up</button>
                      <button type="button" className="home-remove" disabled={index === content.colors.length - 1} aria-label={`Move ${name} down`} onClick={() => move(index + 1)}>Down</button>
                      <button type="button" className="home-remove" disabled={content.colors.length === 1} aria-label={`Remove ${name}`} onClick={() => update((draft) => ({ ...draft, colors: draft.colors.filter((_, i) => i !== index) }))}>Remove</button>
                    </div>
                  </li>
                );
              })}
            </ol>
            <button type="button" className="studio-button studio-button-secondary" disabled={content.colors.length >= BRAND_LIMITS.colors}
              onClick={() => update((draft) => ({ ...draft, colors: [...draft.colors, { name: "", hex: "#365e3c", role: "" }] }))}>Add a color</button>
            </> : (
              <ul className="brand-color-view" aria-labelledby="brand-palette-heading">
                {content.colors.map((color, index) => (
                  <li key={index}>
                    <span className="brand-swatch" style={{ background: HEX.test(color.hex) ? color.hex : "transparent" }} aria-hidden="true" />
                    <span className="brand-color-view-text">
                      <strong>{color.name || `Color ${index + 1}`}</strong>
                      <code>{color.hex}</code>
                      <span className="home-hint">{color.role || "No role given"}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <TableRegion label="Text pairs that pass AA">
            <table className="brand-table">
              <caption>Text pairs that pass WCAG 2.1 AA ({AA_CONTRAST}:1), strongest first</caption>
              <thead><tr><th scope="col">Sample</th><th scope="col">Text</th><th scope="col">Background</th><th scope="col">Contrast</th></tr></thead>
              <tbody>
                {pairs.map((pair) => (
                  <tr key={pair.text.hex + pair.background.hex}>
                    <td><span className="brand-pair" style={{ color: pair.text.hex, background: pair.background.hex }}>Aa sample</span></td>
                    <td>{pair.text.name || pair.text.hex}</td>
                    <td>{pair.background.name || pair.background.hex}</td>
                    <td>{pair.ratio.toFixed(2)}:1</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </TableRegion>
            <p className="home-hint">{pairs.length ? "Any combination not listed falls below 4.5:1 and must not carry text." : "No two colors reach 4.5:1 yet. Add a darker or lighter color before using the palette for text."}</p>
          </section>

          <section aria-labelledby="brand-type-heading" hidden={section !== "type"}>
            <h2 id="brand-type-heading">Type and voice</h2>
            <div className="brand-section-head">
              <h3 id="brand-fonts-heading">Fonts</h3>
              {editToggle(fontsEdit, "fonts")}
            </div>
            <p className="home-hint brand-rules-description">Heading, body and code typefaces, plus any font types you add for specific platforms, with fallbacks for devices that do not have them. They print in the brand book and BRAND.md.</p>
            {fontsEdit.open ? <>
            <div className="brand-fonts">
              {BRAND_FONT_ROLES.map(({ role, label }) => <div key={role}>{fontField(role, label)}</div>)}
              {content.type.custom.map((font, index) => <div key={`custom-${index}`}>{fontField(`custom.${index}`, font.label.trim() || `Added font type ${index + 1}`)}</div>)}
            </div>
            {/* The id lets the error summary focus this button for the `type.custom` (too many types) error. */}
            <button id={brandFieldId("type.custom")} type="button" className="studio-button studio-button-secondary" disabled={content.type.custom.length >= BRAND_LIMITS.customFonts}
              onClick={() => {
                update((draft) => ({ ...draft, type: { ...draft.type, custom: [...draft.type.custom, { label: "", family: "", fallback: "", file: null, platforms: [] }] } }));
                // Focus the newest row after it renders, even after quick repeated clicks.
                requestAnimationFrame(() => [...document.querySelectorAll<HTMLInputElement>('[id^="brand-type-custom-"][id$="-label"]')].pop()?.focus());
              }}>Add a font type</button>
            {content.type.custom.length >= BRAND_LIMITS.customFonts ? <p className="home-hint">Up to {BRAND_LIMITS.customFonts} added font types.</p> : null}
            <div className="home-field">
              <label htmlFor={brandFieldId("type.notes")}>Type notes (optional)</label>
              <input id={brandFieldId("type.notes")} type="text" value={content.type.notes} maxLength={400} {...invalid("type.notes")}
                onChange={(event) => update((draft) => ({ ...draft, type: { ...draft.type, notes: event.currentTarget.value } }))} />
              <p className="home-hint">For example, which font a platform uses instead.</p>
              {errorText("type.notes")}
            </div>
            </> : <>
              <ul className="brand-font-view" aria-labelledby="brand-fonts-heading">
                {fontKeys.map((key) => {
                  const font = fontAt(content, key);
                  const added = "platforms" in font ? font : null;
                  return (
                    <li key={key}>
                      <span className="brand-font-view-role">{added ? added.label : BRAND_FONT_ROLES.find((item) => item.role === key)?.label}</span>
                      {added ? <p className="home-hint">Used on {brandPlatformLabels(added.platforms).join(", ") || "no platform yet"}</p> : null}
                      <p className="brand-specimen" style={{ fontFamily: previewStack(key, font) }} aria-hidden="true">{specimenText(key)}</p>
                      <p className="brand-font-view-family"><strong>{font.family || "No family yet"}</strong>{font.fallback ? <> <span className="home-hint">then {font.fallback}</span></> : null}</p>
                      <p className="home-hint">{font.file ? `Font file: ${font.file.name}` : "No font file; uses installed fonts."}</p>
                    </li>
                  );
                })}
              </ul>
              {content.type.notes.trim() ? <p className="brand-contact-note"><strong>Type notes:</strong> {content.type.notes}</p> : null}
            </>}
            {rulesField("voice", "Voice guidelines", "How GemsForge sounds in email, proposals and docs. They print in the brand book and BRAND.md.", "One guideline per line. Saved with the rest of the kit.")}
          </section>

          <section aria-labelledby="brand-contacts-heading" hidden={section !== "contacts"}>
            <div className="brand-section-head">
              <h2 id="brand-contacts-heading">Contact identities</h2>
              {editToggle(contactsEdit, "contact identities")}
            </div>
            <p className="home-hint brand-rules-description">Which address to send from for each kind of message. They print in the brand book and BRAND.md.</p>
            {errorText("contacts")}
            {contactsEdit.open ? <>
            <ol className="brand-contact-list">
              {content.contacts.map((contact, index) => {
                const set = (next: Partial<typeof contact>) => update((draft) => ({ ...draft, contacts: draft.contacts.map((item, i) => (i === index ? { ...item, ...next } : item)) }));
                return (
                  <li key={index} className="brand-contact-row">
                    <div className="home-field">
                      <label htmlFor={brandFieldId(`contacts.${index}.address`)}>Address</label>
                      <input id={brandFieldId(`contacts.${index}.address`)} type="email" value={contact.address} maxLength={120} {...invalid(`contacts.${index}.address`)} onChange={(event) => set({ address: event.currentTarget.value })} />
                      {errorText(`contacts.${index}.address`)}
                    </div>
                    <div className="home-field">
                      <label htmlFor={brandFieldId(`contacts.${index}.role`)}>Use it for</label>
                      <input id={brandFieldId(`contacts.${index}.role`)} type="text" value={contact.role} maxLength={240} {...invalid(`contacts.${index}.role`)} onChange={(event) => set({ role: event.currentTarget.value })} />
                      {errorText(`contacts.${index}.role`)}
                    </div>
                    <button type="button" className="home-remove" aria-label={`Remove ${contact.address || `address ${index + 1}`}`} onClick={() => update((draft) => ({ ...draft, contacts: draft.contacts.filter((_, i) => i !== index) }))}>Remove</button>
                  </li>
                );
              })}
            </ol>
            <button type="button" className="studio-button studio-button-secondary" disabled={content.contacts.length >= BRAND_LIMITS.contacts}
              onClick={() => update((draft) => ({ ...draft, contacts: [...draft.contacts, { address: "", role: "" }] }))}>Add an address</button>
            <div className="home-field">
              <label htmlFor={brandFieldId("contactNote")}>Note (optional)</label>
              <textarea id={brandFieldId("contactNote")} rows={3} value={content.contactNote} maxLength={400} {...invalid("contactNote")}
                onChange={(event) => update((draft) => ({ ...draft, contactNote: event.currentTarget.value }))} />
              {errorText("contactNote")}
            </div>
            </> : <>
              {content.contacts.length ? (
                <dl className="brand-contact-view" aria-labelledby="brand-contacts-heading">
                  {content.contacts.map((contact, index) => (
                    <div key={index}><dt>{contact.address || "No address"}</dt><dd>{contact.role || "No use given"}</dd></div>
                  ))}
                </dl>
              ) : <EmptyState className="brand-rules-empty" message="No addresses yet." hint="Choose Edit to add them." />}
              {content.contactNote.trim() ? <p className="brand-contact-note"><strong>Note:</strong> {content.contactNote}</p> : null}
            </>}
          </section>

          <section aria-labelledby="brand-audience-heading" hidden={section !== "audience"}>
            <h2 id="brand-audience-heading">Whose brand goes on it</h2>
            <p className="home-hint">{BRAND_AUDIENCE_TEST}</p>
            <div className="brand-audience">
              {BRAND_AUDIENCE_RULES.map((rule) => (
                <article key={rule.id} className={`brand-audience-card brand-audience-${rule.id}`} aria-labelledby={`audience-${rule.id}`}>
                  <h3 id={`audience-${rule.id}`}>{rule.category}</h3>
                  <p><strong>{rule.rule}</strong></p>
                  <p className="home-hint">For example: {rule.examples}</p>
                </article>
              ))}
            </div>
          </section>

          <section aria-labelledby="brand-previews-heading" hidden={section !== "previews"}>
            <h2 id="brand-previews-heading">Previews</h2>
            <p className="home-hint">Representative examples built from the rules above. They are illustrations, not the saved Gmail template or a client&rsquo;s real work.</p>
            <div className="brand-previews">
              <figure className="brand-preview">
                <figcaption>Correspondence email (GemsForge only)</figcaption>
                <div className="bp-email">
                  <div className="bp-email-banner">Your site is ready for review</div>
                  <div className="bp-email-body">
                    <p>Hi Jordan,</p>
                    <p>The new booking page is live on the review link. I need two things from you by Friday: approval of the copy and the final logo file.</p>
                    <span className="bp-button">Open the review link</span>
                    <p>Thanks,<br />Diamond</p>
                  </div>
                </div>
              </figure>
              <figure className="brand-preview">
                <figcaption>Review copy (GemsForge frame around client work)</figcaption>
                <div className="bp-review">
                  <div className="bp-review-head">GemsForge · Review copy · Example Client homepage</div>
                  <div className="bp-review-client" role="img" aria-label="Placeholder for the client's work, shown exactly as it will ship">Client work, unchanged</div>
                  <div className="bp-review-foot">Notes: check the hero headline. Reply to diamond@gemsforge.com.</div>
                </div>
              </figure>
              <figure className="brand-preview">
                <figcaption>Document (proposal, invoice, handoff note)</figcaption>
                <div className="bp-doc">
                  <p className="bp-doc-title">Website handoff note</p>
                  <p className="bp-doc-h">What you own</p>
                  <p>Your domain, hosting account, and source files are in your name.</p>
                  <p className="bp-doc-muted">Prepared by GemsForge · December 2026</p>
                </div>
              </figure>
            </div>
            <p className="home-hint">A final client asset carries only the client&rsquo;s brand, so it has no GemsForge preview here.</p>
          </section>

          <section aria-labelledby="brand-platforms-heading" hidden={section !== "platforms"}>
            <h2 id="brand-platforms-heading">Platform treatments</h2>
            <p className="home-hint">Choose the audience rule first, then the platform treatment. These are treatments, not separate brands.</p>
            <TableRegion label="Platform treatments">
            <table className="brand-table">
              <thead><tr><th scope="col">Platform</th><th scope="col">Treatment</th><th scope="col">Check before sharing</th></tr></thead>
              <tbody>{BRAND_PLATFORMS.map((row) => <tr key={row.platform}><th scope="row">{row.platform}</th><td>{row.treatment}</td><td>{row.check}</td></tr>)}</tbody>
            </table>
            </TableRegion>
          </section>
          </div>
        </form>
        <aside className="ws-aside brand-source" aria-labelledby="brand-export-heading">
          <h2 id="brand-export-heading">Downloads</h2>
          <p className="home-hint">{dirty ? "You have unsaved changes. Downloads use the last save, so save first." : saved ? "From the version saved " + new Date(saved.savedAt).toLocaleString() + "." : "From the starting values until you save."}</p>
          <a className="studio-button" href={`${BRAND_KIT_API}/book`} download>Download brand book</a>
          <a className="studio-button studio-button-secondary" href={`${BRAND_KIT_API}/book?view=1`} target="_blank" rel="noopener">Open to print as PDF<span className="visually-hidden"> (opens in a new tab)</span></a>
          <a className="studio-button studio-button-secondary" href={`${BRAND_KIT_API}/brand.md`} download>Download BRAND.md</a>
          <BrandGuideLink />
          <h2 id="brand-source-heading">Source</h2>
          <dl aria-labelledby="brand-source-heading">
            <div><dt>Live guide</dt><dd><a href={BRAND_GUIDE_DOC.url} target="_blank" rel="noopener noreferrer">{BRAND_GUIDE_DOC.title} Google Doc<span className="visually-hidden"> (opens Google Docs in a new tab)</span></a>, since 13 Dec 2026. BRAND.md is a superseded history copy.</dd></div>
            <div><dt>Started from</dt><dd><a href={BRAND_SOURCE.url} target="_blank" rel="noopener noreferrer">{BRAND_SOURCE.title}<span className="visually-hidden"> (opens Google Drive in a new tab)</span></a>, revision <time dateTime={BRAND_SOURCE.modifiedTime}>{sourceRevision()}</time></dd></div>
            <div><dt>Read-only here</dt><dd>Audience rules, previews and platform treatments.</dd></div>
          </dl>
        </aside>
      </div>
      {/* Saved versions open in a modal dialog from the top bar's History button. */}
      <dialog ref={historyRef} className="home-history ws-history" aria-labelledby="brand-history-heading">
        <div className="ws-history-head">
          <h2 id="brand-history-heading">Saved versions</h2>
          <button type="button" className="home-remove" onClick={() => historyRef.current?.close()}>Close</button>
        </div>
        {versions.length ? (
          <ol>
            {versions.map((version) => (
              <li key={version.versionId}>
                <span>{new Date(version.savedAt).toLocaleString()}{version.restoredFrom ? " (restored)" : ""}</span>
                <button type="button" className="studio-button studio-button-secondary" disabled={busy || version.savedAt === saved?.savedAt} onClick={() => void restore(version.versionId)}>
                  {version.savedAt === saved?.savedAt ? "Current" : "Restore"}
                </button>
              </li>
            ))}
          </ol>
        ) : <p className="home-hint">Nothing saved yet. Your first save starts the history.</p>}
      </dialog>
    </div>
  );
}
