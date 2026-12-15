"use client";

// Native anchors on purpose: owner routes use full browser navigation, like the rest of the studio.
/* eslint-disable @next/next/no-html-link-for-pages */

import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { Loading } from "@/components/ui-states";
import { createPortal, flushSync } from "react-dom";
import { useHomepageEditor, type LibraryImage } from "@/hooks/use-homepage-editor";
import {
  CIRCLE_BUILT_IN_IMAGES,
  CIRCLE_FILLS,
  CIRCLE_ICONS,
  CIRCLE_RINGS,
  CIRCLE_STORIES,
  DEFAULT_HOMEPAGE_CONTENT,
  HIDDEN_POSTS_LABEL,
  HOMEPAGE_FIELD_LABELS,
  HOMEPAGE_POSTS,
  HOMEPAGE_LIMITS,
  SITE_CONTENT_API,
  describeRestoreLoss,
  isLastVisiblePost,
  togglePostHidden,
  type HomepageCircle,
  type HomepageContent,
  type HomepageFieldError,
} from "@/lib/homepage-content";
import { useStudioActionsSlot } from "@/hooks/use-studio-actions-slot";
import { useOwnerProfile } from "@/hooks/use-owner-profile";
import { applyOwnerProfile } from "@/lib/owner-profile";
import { WorkspaceOutline } from "@/components/workspace-outline";

/** Input id for a field path such as `links.1.href`; error summary links target it. */
const fieldId = (field: string) => `home-${field.replace(/\./g, "-")}`;
/** Id of the inline error shown under a field. */
const errorId = (field: string) => `${fieldId(field)}-error`;

/** Id of the inspector form; the top bar's Save draft button submits it with `form=`. */
const FORM_ID = "home-form";
/** Id of the inspector body the outline buttons control. */
const INSPECTOR_ID = "home-inspector";

/** Sections of the homepage shown in the editor outline; the inspector shows one at a time (#235). */
type SectionId = "identity" | "stats" | "highlights" | "links" | "photo" | "circles" | "posts";
const SECTIONS: readonly { id: SectionId; label: string; hint: string }[] = [
  { id: "identity", label: "Identity", hint: "Your top bar handle, name, role, focus and location lines. Plain text only." },
  { id: "stats", label: HOMEPAGE_FIELD_LABELS.stats, hint: "Counts beside your name, such as 7 projects. Résumé facts only, never followers or likes." },
  { id: "highlights", label: HOMEPAGE_FIELD_LABELS.highlights, hint: "Short proof lines under your role, one paragraph each." },
  { id: "links", label: HOMEPAGE_FIELD_LABELS.links, hint: "Links must be a site path (such as /about/), an https:// address, or mailto:." },
  { id: "photo", label: HOMEPAGE_FIELD_LABELS.avatar, hint: "The photo beside your name, its alt text, and the greeting typed when a visitor hovers or taps it." },
  { id: "circles", label: HOMEPAGE_FIELD_LABELS.circles, hint: "The circles under your profile: label, link, story, cover image or icon, and colours. Covers are decorative; the label is what screen readers announce." },
  { id: "posts", label: "Project posts", hint: "Choose which project posts appear in the homepage grid." },
];

/**
 * Section that holds a validation field path such as `links.1.href`, so an
 * error can open the section where it can be fixed. Unknown paths fall back to
 * Identity, which holds the single-line fields.
 */
function sectionOf(field: string): SectionId {
  const key = field.split(".")[0];
  if (key === "stats") return "stats";
  if (key === "circles") return "circles";
  if (key === "greeting") return "photo";
  if (key === "highlights") return "highlights";
  if (key === "links") return "links";
  if (key === "avatar") return "photo";
  if (key === "hiddenPosts") return "posts";
  return "identity";
}

/**
 * Moves keyboard focus to an element after React has applied the current
 * update, for example to the row that took the place of a removed one.
 */
function focusAfterRender(id: string) {
  requestAnimationFrame(() => document.getElementById(id)?.focus());
}

/** Formats an ISO time for the owner's locale, e.g. "Dec 7, 2026, 3:04 PM". */
function when(iso: string) {
  return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/** Says where the locked identity fields come from and links to change them (#238). */
function ProfileNote() {
  return (
    <p className="home-hint">
      Filled from your owner profile. <a className="studio-card-link" href="/admin/settings">Change it in Settings</a>, then save and publish here.
    </p>
  );
}

/**
 * Text input bound to one homepage field, with its label, character limit,
 * and inline error wired up for assistive technology.
 */
function TextField({ field, label, value, max, errors, onChange, hint, readOnly }: {
  field: string;
  label: string;
  value: string;
  max: number;
  errors: HomepageFieldError[];
  onChange: (value: string) => void;
  hint?: string;
  /** Set for fields filled from the owner profile in Settings (#238). */
  readOnly?: boolean;
}) {
  const error = errors.find((item) => item.field === field);
  const hintId = `${fieldId(field)}-hint`;
  return (
    <div className="home-field">
      <label htmlFor={fieldId(field)}>{label}</label>
      {hint ? <p className="home-hint" id={hintId}>{hint}</p> : null}
      <input
        id={fieldId(field)}
        type="text"
        value={value}
        maxLength={max + 20}
        readOnly={readOnly}
        aria-invalid={error ? true : undefined}
        aria-describedby={[hint ? hintId : "", error ? errorId(field) : ""].filter(Boolean).join(" ") || undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {error ? <p className="home-error" id={errorId(field)}>{error.message}</p> : null}
    </div>
  );
}

/** Inline error for a list or group (highlights, links, photo). */
function GroupError({ field, errors }: { field: string; errors: HomepageFieldError[] }) {
  const error = errors.find((item) => item.field === field);
  return error ? <p className="home-error" id={errorId(field)}>{error.message}</p> : null;
}

/** A labelled select for a field path, with its inline error; option values are the stored names. */
function SelectField({ field, label, value, options, errors, onChange }: {
  field: string;
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  errors: HomepageFieldError[];
  onChange: (value: string) => void;
}) {
  const error = errors.find((item) => item.field === field);
  return (
    <div className="home-field">
      <label htmlFor={fieldId(field)}>{label}</label>
      <select id={fieldId(field)} value={value} aria-invalid={error ? true : undefined} aria-describedby={error ? errorId(field) : undefined} onChange={(event) => onChange(event.target.value)}>
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
      {error ? <p className="home-error" id={errorId(field)}>{error.message}</p> : null}
    </div>
  );
}

/** Turns a `{ name: label }` list (or `{ name: { label } }`) into select options. */
const optionsOf = (list: Record<string, string | { label: string }>) =>
  Object.entries(list).map(([value, entry]) => ({ value, label: typeof entry === "string" ? entry : entry.label }));

/**
 * Highlight circles editor (#235): one card per circle with its label, link,
 * story, cover (a built-in or published media image, or a built-in icon), and
 * ring and fill colours, plus a live swatch of the circle. Cards can be
 * reordered, removed (one must stay), or added up to the limit. Media images
 * must already be published, because publishing the homepage does not
 * publish a circle's image (`lib/site-content-server.ts` checks this too).
 */
function CirclesEditor({ circles, images, errors, onChange }: {
  circles: HomepageCircle[];
  images: LibraryImage[];
  errors: HomepageFieldError[];
  onChange: (circles: HomepageCircle[]) => void;
}) {
  const imageOptions = [
    ...CIRCLE_BUILT_IN_IMAGES.map((image) => ({ value: image.src, label: image.label })),
    ...images.filter((image) => image.published).map((image) => ({ value: image.url, label: image.alt || "Media library image" })),
  ];
  const set = (index: number, patch: Partial<HomepageCircle>) => onChange(circles.map((circle, i) => (i === index ? { ...circle, ...patch } : circle)));
  const move = (index: number, by: -1 | 1) => {
    const next = [...circles];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    onChange(next);
    focusAfterRender(fieldId(`circles.${index + by}.label`));
  };
  return (
    <fieldset className="home-group">
      <legend>{HOMEPAGE_FIELD_LABELS.circles}</legend>
      <GroupError field="circles" errors={errors} />
      {circles.map((circle, index) => (
        <div className="home-row home-circle" key={index}>
          <div className="home-circle-head">
            <span className="home-circle-swatch" data-ring={circle.ring} data-fill={circle.fill} aria-hidden="true">
              {circle.cover === "image" && circle.image
                // eslint-disable-next-line @next/next/no-img-element -- owner thumbnails come from built-in assets or the private media API
                ? <img src={circle.image} alt="" width={40} height={40} />
                // The icon is a CSS mask, so it takes the theme's ink colour (or a fixed one on dark and mint fills).
                : <span className="home-circle-icon" style={{ "--icon": `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${CIRCLE_ICONS[circle.icon].paths}</svg>`)}")` } as CSSProperties} />}
            </span>
            <strong>Circle {index + 1}</strong>
          </div>
          <TextField field={`circles.${index}.label`} label="Label" value={circle.label} max={HOMEPAGE_LIMITS.circleLabel} errors={errors} onChange={(label) => set(index, { label })} />
          <TextField field={`circles.${index}.href`} label="Link" hint="A site path, an https:// address, or mailto:." value={circle.href} max={HOMEPAGE_LIMITS.href} errors={errors} onChange={(href) => set(index, { href })} />
          <SelectField field={`circles.${index}.story`} label="Opens" value={circle.story} errors={errors}
            options={[{ value: "", label: "The link above" }, ...Object.entries(CIRCLE_STORIES).map(([value, label]) => ({ value, label: `Story: ${label}` }))]}
            onChange={(story) => set(index, { story: story as HomepageCircle["story"] })} />
          <SelectField field={`circles.${index}.cover`} label="Cover" value={circle.cover} errors={errors}
            options={[{ value: "image", label: "Image" }, { value: "icon", label: "Icon" }]}
            onChange={(cover) => set(index, { cover: cover as HomepageCircle["cover"], image: cover === "image" && !circle.image ? imageOptions[0].value : circle.image })} />
          {circle.cover === "image" ? (
            <SelectField field={`circles.${index}.image`} label="Cover image" value={circle.image} errors={errors}
              options={imageOptions.some((option) => option.value === circle.image) ? imageOptions : [{ value: circle.image, label: "Current image (not in the library list)" }, ...imageOptions]}
              onChange={(image) => set(index, { image })} />
          ) : (
            <SelectField field={`circles.${index}.icon`} label="Icon" value={circle.icon} errors={errors} options={optionsOf(CIRCLE_ICONS)} onChange={(icon) => set(index, { icon: icon as HomepageCircle["icon"] })} />
          )}
          <SelectField field={`circles.${index}.ring`} label="Ring colour" value={circle.ring} errors={errors} options={optionsOf(CIRCLE_RINGS)} onChange={(ring) => set(index, { ring: ring as HomepageCircle["ring"] })} />
          <SelectField field={`circles.${index}.fill`} label="Fill colour" value={circle.fill} errors={errors} options={optionsOf(CIRCLE_FILLS)} onChange={(fill) => set(index, { fill: fill as HomepageCircle["fill"] })} />
          <div className="home-circle-actions">
            <button type="button" className="home-remove" disabled={index === 0} onClick={() => move(index, -1)}>Move circle {index + 1} up</button>
            <button type="button" className="home-remove" disabled={index === circles.length - 1} onClick={() => move(index, 1)}>Move circle {index + 1} down</button>
            <button type="button" className="home-remove" disabled={circles.length === 1} onClick={() => {
              onChange(circles.filter((_, i) => i !== index));
              focusAfterRender(fieldId(`circles.${Math.min(index, circles.length - 2)}.label`));
            }}>Remove circle {index + 1}</button>
          </div>
        </div>
      ))}
      <button type="button" className="studio-button studio-button-secondary" disabled={circles.length >= HOMEPAGE_LIMITS.circles}
        onClick={() => onChange([...circles, { label: "", href: "", story: "", cover: "icon", image: "", icon: "star", ring: "accent", fill: "surface" }])}>
        Add a circle
      </button>
    </fieldset>
  );
}

/**
 * Owner editor for the homepage (#158, #93): edit the profile header fields
 * and choose which project posts appear in the grid,
 * save a private draft, preview it on the real page at desktop or phone width,
 * publish it, or restore an earlier published version.
 *
 * Text is plain text only. The profile photo comes from the media library or
 * a new upload into its Homepage folder. Nothing reaches visitors until Publish.
 *
 * Layout (#235): a section outline, an inspector form showing one section at a
 * time, and the live preview. Draft state, History, Save draft and Publish are
 * portalled into the studio top bar (`STUDIO_ACTIONS_SLOT_ID`) so they never
 * scroll away; Save submits the form through `form="home-form"`. A failed Save
 * or Publish opens the section with the first error, and error-summary links
 * open their field's section before focusing it. Published versions open in a
 * modal History dialog.
 */
export function HomepageEditor() {
  const editor = useHomepageEditor();
  const { content, setContent, errors, status, message, published, draft, versions, images, previewKey, dirty, publishable, photoHidden, photoUnknown } = editor;
  const [device, setDevice] = useState<"desktop" | "phone">("desktop");
  const [section, setSection] = useState<SectionId>("identity");
  const historyRef = useRef<HTMLDialogElement>(null);
  // Name, role, location and links come from the owner profile in Settings (#238) once one is saved.
  const { profile } = useOwnerProfile();
  const [profileApplied, setProfileApplied] = useState(false);
  if (profile && !profileApplied && status === "ready") {
    setProfileApplied(true);
    setContent((current) => applyOwnerProfile(current, profile));
  }
  const fromProfile = !!profile;

  // The studio top bar's actions slot; null until hydrated, so actions render in place until then.
  const actionsSlot = useStudioActionsSlot();
  const busy = status !== "ready";
  const summaryRef = useRef<HTMLDivElement>(null);
  // Explains a disabled Publish, or warns that publishing re-shares a photo hidden in Project assets
  // (or one whose visibility is unknown because the media library could not be loaded).
  const publishHint = !publishable
    ? "Nothing to publish: the draft matches the live homepage."
    : photoHidden
      ? "The profile photo is hidden from visitors. Publishing makes it public again."
      : photoUnknown
        ? "The media library could not be loaded, so this page cannot tell whether the profile photo is hidden. If it is, publishing makes it public again."
        : null;

  // A failed Save or Publish opens the section holding the first problem, so its
  // inline error is on screen next to the summary. Adjusted during render when a
  // new errors list arrives (React's pattern for state derived from a prop change).
  const [seenErrors, setSeenErrors] = useState(errors);
  if (errors !== seenErrors) {
    setSeenErrors(errors);
    if (errors.length) setSection(sectionOf(errors[0].field));
  }

  // Errors only change after Save, Publish, Restore, or Upload, so focusing the
  // summary then tells keyboard and screen-reader users what to fix.
  useEffect(() => {
    if (errors.length) summaryRef.current?.focus();
  }, [errors]);

  const update = <K extends keyof HomepageContent>(key: K, value: HomepageContent[K]) =>
    setContent((current) => ({ ...current, [key]: value }));

  /** Restores a version, asking first when that would replace a draft or unsaved edits. */
  const restore = (versionId: string, publishedAt: string) => {
    const lost = describeRestoreLoss({ dirty, draft, published });
    if (lost && !window.confirm(`Restoring the version from ${when(publishedAt)} publishes it now and replaces ${lost}. Continue?`)) return;
    void editor.restoreVersion(versionId);
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void editor.saveDraft();
  };

  if (status === "loading") return <Loading label="Loading homepage content…" />;
  // Without the saved state the form would show built-in content and wrongly
  // claim nothing is published, so a failed first load shows only this panel.
  if (status === "error") {
    return (
      <div className="home-load-error" role="alert">
        <h2>The homepage content could not be loaded</h2>
        <p>{message || "Could not load the homepage content."} Nothing was changed.</p>
        <button type="button" className="studio-button" onClick={() => void editor.retry()}>Try again</button>
      </div>
    );
  }

  // Error counts per section, shown in the outline so problems in other sections are visible.
  const errorCounts = errors.reduce<Partial<Record<SectionId, number>>>((counts, error) => {
    const id = sectionOf(error.field);
    counts[id] = (counts[id] ?? 0) + 1;
    return counts;
  }, {});
  const current = SECTIONS.find((item) => item.id === section) ?? SECTIONS[0];
  const draftState = dirty ? "Unsaved changes" : draft ? `Draft saved ${when(draft.savedAt)}` : "No draft saved";

  // Draft state, History, Save draft and Publish. Portalled into the studio top
  // bar so they never scroll away; Save submits the inspector form by its id.
  const actions = (
    <div className="ws-actions">
      <p className="ws-draft-state">{draftState}</p>
      <button type="button" className="ws-bar-button" onClick={() => historyRef.current?.showModal()}>History</button>
      {published ? <button type="button" className="ws-bar-button" disabled={busy} onClick={() => {
        if (window.confirm("Unpublish homepage changes? Visitors will see the built-in homepage. Draft and history are kept.")) void editor.unpublish();
      }}>Unpublish changes</button> : null}
      <button type="submit" form={FORM_ID} className="ws-bar-button" disabled={busy}>{status === "saving" ? "Saving…" : "Save draft"}</button>
      <button
        type="button"
        className="ws-bar-button ws-bar-primary"
        disabled={busy || !publishable}
        aria-describedby={publishHint ? "home-publish-hint" : undefined}
        onClick={() => void editor.publishDraft()}
      >
        {status === "publishing" ? "Publishing…" : dirty ? "Save and publish" : "Publish draft"}
      </button>
    </div>
  );

  return (
    <div className="home-editor ws-editor">
      {actionsSlot ? createPortal(actions, actionsSlot) : actions}

      <div className="ws-status-row">
        <dl className="home-state">
          <div><dt>Visitors see</dt><dd>{published ? `Version published ${when(published.publishedAt)}` : "The built-in homepage (nothing published yet)"}</dd></div>
        </dl>
        {/* The draft state is shown with the actions in the top bar. */}
        <p className="home-status" role="status" aria-live="polite">{message}</p>
        {publishHint ? <p className="home-hint" id="home-publish-hint">{publishHint}</p> : null}
      </div>

      {errors.length ? (
        <div className="home-error-summary" role="alert" aria-labelledby="home-error-heading" tabIndex={-1} ref={summaryRef}>
          <h2 id="home-error-heading">Fix {errors.length === 1 ? "this field" : `these ${errors.length} fields`}</h2>
          <ul>
            {errors.map((error) => (
              <li key={error.field + error.message}>
                <a href={`#${fieldId(error.field)}`} onClick={(event) => {
                  // The field may be in a section that is not showing: open it first.
                  event.preventDefault();
                  // Render the section synchronously so the field exists to focus.
                  flushSync(() => setSection(sectionOf(error.field)));
                  document.getElementById(fieldId(error.field))?.focus();
                }}>{error.message}</a>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="ws-grid">
        <WorkspaceOutline
          label="Homepage sections"
          sections={SECTIONS.map((item) => ({ ...item, badge: errorCounts[item.id] ? `${errorCounts[item.id]} to fix` : undefined }))}
          current={section}
          controls={INSPECTOR_ID}
          onSelect={setSection}
        />

        <form id={FORM_ID} className="home-form ws-inspector" onSubmit={onSubmit} aria-labelledby="home-form-heading" noValidate>
          <div id={INSPECTOR_ID} className="ws-inspector-body">
            <h2 id="home-form-heading">{current.label}</h2>
            <p className="home-hint">{current.hint}</p>

            {section === "identity" ? (
              <>
                {fromProfile ? <ProfileNote /> : null}
                <TextField field="handle" label={HOMEPAGE_FIELD_LABELS.handle} hint="The home link at the top of the homepage." value={content.handle} max={HOMEPAGE_LIMITS.handle} errors={errors} onChange={(value) => update("handle", value)} />
                <TextField field="name" label={HOMEPAGE_FIELD_LABELS.name} value={content.name} max={HOMEPAGE_LIMITS.name} errors={errors} onChange={(value) => update("name", value)} readOnly={fromProfile} />
                <TextField field="role" label={HOMEPAGE_FIELD_LABELS.role} value={content.role} max={HOMEPAGE_LIMITS.role} errors={errors} onChange={(value) => update("role", value)} readOnly={fromProfile} />
                <TextField field="focus" label={HOMEPAGE_FIELD_LABELS.focus} value={content.focus} max={HOMEPAGE_LIMITS.focus} errors={errors} onChange={(value) => update("focus", value)} />
                <TextField field="location" label={HOMEPAGE_FIELD_LABELS.location} value={content.location} max={HOMEPAGE_LIMITS.location} errors={errors} onChange={(value) => update("location", value)} readOnly={fromProfile} />
              </>
            ) : null}

            {section === "stats" ? (
              <fieldset className="home-group">
                <legend>{HOMEPAGE_FIELD_LABELS.stats}</legend>
                <GroupError field="stats" errors={errors} />
                {content.stats.map((stat, index) => {
                  const setStat = (patch: Partial<typeof stat>) => update("stats", content.stats.map((item, i) => (i === index ? { ...item, ...patch } : item)));
                  return (
                    <div className="home-row home-link-row" key={index}>
                      <TextField field={`stats.${index}.value`} label={`Stat ${index + 1} count`} value={stat.value} max={HOMEPAGE_LIMITS.statValue} errors={errors} onChange={(value) => setStat({ value })} />
                      <TextField field={`stats.${index}.label`} label={`Stat ${index + 1} label`} value={stat.label} max={HOMEPAGE_LIMITS.statLabel} errors={errors} onChange={(label) => setStat({ label })} />
                      <button type="button" className="home-remove" disabled={content.stats.length === 1} onClick={() => {
                        update("stats", content.stats.filter((_, i) => i !== index));
                        focusAfterRender(fieldId(`stats.${Math.min(index, content.stats.length - 2)}.value`));
                      }}>
                        Remove stat {index + 1}
                      </button>
                    </div>
                  );
                })}
                <button type="button" className="studio-button studio-button-secondary" disabled={content.stats.length >= HOMEPAGE_LIMITS.stats} onClick={() => update("stats", [...content.stats, { value: "", label: "" }])}>
                  Add a stat
                </button>
              </fieldset>
            ) : null}

            {section === "highlights" ? (
              <fieldset className="home-group" aria-describedby={errors.some((e) => e.field === "highlights") ? errorId("highlights") : undefined}>
                <legend>{HOMEPAGE_FIELD_LABELS.highlights}</legend>
                <GroupError field="highlights" errors={errors} />
                {content.highlights.map((line, index) => (
                  <div className="home-row" key={index}>
                    <TextField
                      field={`highlights.${index}`}
                      label={`Highlight ${index + 1}`}
                      value={line}
                      max={HOMEPAGE_LIMITS.highlight}
                      errors={errors}
                      onChange={(value) => update("highlights", content.highlights.map((item, i) => (i === index ? value : item)))}
                    />
                    <button type="button" className="home-remove" disabled={content.highlights.length === 1} onClick={() => {
                      update("highlights", content.highlights.filter((_, i) => i !== index));
                      // Focus the line that moved into this place, or the new last line.
                      focusAfterRender(fieldId(`highlights.${Math.min(index, content.highlights.length - 2)}`));
                    }}>
                      Remove highlight {index + 1}
                    </button>
                  </div>
                ))}
                <button type="button" className="studio-button studio-button-secondary" disabled={content.highlights.length >= HOMEPAGE_LIMITS.highlights} onClick={() => update("highlights", [...content.highlights, ""])}>
                  Add a highlight
                </button>
              </fieldset>
            ) : null}

            {section === "links" ? (
              <fieldset className="home-group">
                <legend>{HOMEPAGE_FIELD_LABELS.links}</legend>
                <GroupError field="links" errors={errors} />
                {fromProfile ? <ProfileNote /> : null}
                {content.links.map((link, index) => {
                  const setLink = (patch: Partial<typeof link>) => update("links", content.links.map((item, i) => (i === index ? { ...item, ...patch } : item)));
                  return (
                    <div className="home-row home-link-row" key={index}>
                      <TextField field={`links.${index}.label`} label={`Link ${index + 1} text`} value={link.label} max={HOMEPAGE_LIMITS.linkLabel} errors={errors} onChange={(label) => setLink({ label })} readOnly={fromProfile} />
                      <TextField field={`links.${index}.href`} label={`Link ${index + 1} address`} value={link.href} max={HOMEPAGE_LIMITS.href} errors={errors} onChange={(href) => setLink({ href })} readOnly={fromProfile} />
                      <button type="button" className="home-remove" hidden={fromProfile} disabled={content.links.length === 1} onClick={() => {
                        update("links", content.links.filter((_, i) => i !== index));
                        focusAfterRender(fieldId(`links.${Math.min(index, content.links.length - 2)}.label`));
                      }}>
                        Remove link {index + 1}
                      </button>
                    </div>
                  );
                })}
                <button type="button" className="studio-button studio-button-secondary" hidden={fromProfile} disabled={content.links.length >= HOMEPAGE_LIMITS.links} onClick={() => update("links", [...content.links, { label: "", href: "" }])}>
                  Add a link
                </button>
              </fieldset>
            ) : null}

            {section === "photo" ? (
              <AvatarPicker
                images={images}
                content={content}
                errors={errors}
                busy={busy}
                onSelect={(src) => update("avatar", { ...content.avatar, src })}
                onAlt={(alt) => update("avatar", { ...content.avatar, alt })}
                onUpload={(file) => void editor.uploadImage(file)}
              />
            ) : null}
            {section === "photo" ? (
              <TextField field="greeting" label={HOMEPAGE_FIELD_LABELS.greeting} hint="Typed beside the photo when a visitor hovers or taps it." value={content.greeting} max={HOMEPAGE_LIMITS.greeting} errors={errors} onChange={(value) => update("greeting", value)} />
            ) : null}

            {section === "circles" ? (
              <CirclesEditor circles={content.circles} images={images} errors={errors} onChange={(circles) => update("circles", circles)} />
            ) : null}

            {section === "posts" ? (
              <PostVisibility
                hidden={content.hiddenPosts ?? []}
                errors={errors}
                onChange={(hiddenPosts) => update("hiddenPosts", hiddenPosts)}
              />
            ) : null}
          </div>

          <div className="home-actions ws-inspector-footer">
            <button type="button" className="home-reset" disabled={busy} onClick={() => {
              const base = draft?.content ?? published?.content ?? DEFAULT_HOMEPAGE_CONTENT;
              setContent(profile ? applyOwnerProfile(base, profile) : base);
            }}>
              Discard unsaved changes
            </button>
          </div>
        </form>

        <section className="home-preview ws-preview" aria-labelledby="home-preview-heading">
          <div className="ws-preview-head">
            <h2 id="home-preview-heading">Preview</h2>
            <div className="home-device" role="group" aria-label="Preview width">
              <button type="button" aria-pressed={device === "desktop"} onClick={() => setDevice("desktop")}>Desktop</button>
              <button type="button" aria-pressed={device === "phone"} onClick={() => setDevice("phone")}>Phone (375px)</button>
            </div>
          </div>
          <p className="home-hint">Shows the last saved draft on the real homepage. Save to refresh it. <a href={`${SITE_CONTENT_API}/preview?source=draft`} target="_blank" rel="noopener">Open the draft preview in a new tab</a></p>
          <div className={`home-frame home-frame-${device}`}>
            <iframe
              key={previewKey}
              title={`Homepage draft preview, ${device} width`}
              src={`${SITE_CONTENT_API}/preview?source=${draft ? "draft" : "published"}&v=${previewKey}`}
            />
          </div>
        </section>
      </div>

      {/* Published versions open in a modal dialog from the top bar's History button. */}
      <dialog ref={historyRef} className="home-history ws-history" aria-labelledby="home-history-heading">
        <div className="ws-history-head">
          <h2 id="home-history-heading">Published versions</h2>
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
                    <button type="button" className="studio-button studio-button-secondary" disabled={busy} onClick={() => restore(version.versionId, version.publishedAt)}>
                      Restore the version from {when(version.publishedAt)}
                    </button>
                  )}
                </li>
              );
            })}
          </ol>
        ) : <p className="home-hint">Nothing has been published yet. Visitors see the built-in homepage.</p>}
        <p className="home-hint">Restoring publishes that version again as a new version and replaces your draft with it (you are asked first if that would lose work). It changes only homepage text and the photo choice, never media files or code.</p>
      </dialog>
    </div>
  );
}

/**
 * Profile photo chooser: the built-in portrait, published media library
 * images, and Homepage folder images, plus upload into that folder. Choices are radio buttons
 * so the group is keyboard operable; alt text is required.
 */
function AvatarPicker({ images, content, errors, busy, onSelect, onAlt, onUpload }: {
  images: LibraryImage[];
  content: HomepageContent;
  errors: HomepageFieldError[];
  busy: boolean;
  onSelect: (src: string) => void;
  onAlt: (alt: string) => void;
  onUpload: (file: File) => void;
}) {
  // Project drafts are left out: publishing the homepage would also put them in that project's gallery.
  const usable = images.filter((image) => image.published || image.project === "homepage");
  const options = [{ url: DEFAULT_HOMEPAGE_CONTENT.avatar.src, label: "Built-in portrait" }, ...usable.map((image) => ({ url: image.url, label: image.alt }))];
  return (
    <fieldset className="home-group" id={fieldId("avatar.src")} tabIndex={-1}>
      <legend>{HOMEPAGE_FIELD_LABELS.avatar}</legend>
      <GroupError field="avatar.src" errors={errors} />
      <div className="home-images">
        {options.map((option) => (
          <label key={option.url} className="home-image-option">
            <input type="radio" name="home-avatar" value={option.url} checked={content.avatar.src === option.url} onChange={() => onSelect(option.url)} />
            {/* eslint-disable-next-line @next/next/no-img-element -- owner thumbnails come from the private media API */}
            <img src={option.url} alt="" width={64} height={64} loading="lazy" />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
      <TextField
        field="avatar.alt"
        label="Profile photo alt text"
        hint="Describe the photo for people who cannot see it."
        value={content.avatar.alt}
        max={HOMEPAGE_LIMITS.alt}
        errors={errors}
        onChange={onAlt}
      />
      <div className="home-field">
        <label htmlFor="home-avatar-upload">Upload a new photo</label>
        <p className="home-hint" id="home-avatar-upload-hint">PNG, JPEG, or WebP. It is saved to the media library&rsquo;s Homepage folder and stays private until you publish.</p>
        <input
          id="home-avatar-upload"
          type="file"
          accept="image/png,image/jpeg,image/webp"
          aria-describedby="home-avatar-upload-hint"
          disabled={busy}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) onUpload(file);
            event.target.value = "";
          }}
        />
      </div>
    </fieldset>
  );
}

/**
 * Project post visibility (#93): one checkbox per homepage project post.
 * Unchecking hides the post's grid tile and viewer story after the next
 * publish; it never deletes the post or its case study. The server refuses
 * hiding every post, and the last checked box is disabled to match.
 *
 * @param hidden Slugs currently hidden, from `HomepageContent.hiddenPosts`.
 * @param errors Current validation errors; any keyed `hiddenPosts` show above the list.
 * @param onChange Receives the new hidden slug list in grid order (see `togglePostHidden`).
 */
function PostVisibility({ hidden, errors, onChange }: {
  hidden: string[];
  errors: HomepageFieldError[];
  onChange: (hidden: string[]) => void;
}) {
  return (
    <fieldset className="home-group" id={fieldId("hiddenPosts")} tabIndex={-1} aria-describedby="home-posts-hint">
      <legend>{HIDDEN_POSTS_LABEL}</legend>
      <p className="home-hint" id="home-posts-hint">Unchecked posts leave the homepage grid when you publish. Their case studies stay online, and you can show them again at any time.</p>
      <GroupError field="hiddenPosts" errors={errors} />
      <ul className="home-checks">
        {HOMEPAGE_POSTS.map((post) => {
          const shown = !hidden.includes(post.slug);
          return (
            <li key={post.slug}>
              <label>
                <input type="checkbox" checked={shown} disabled={isLastVisiblePost(hidden, post.slug)} onChange={(event) => onChange(togglePostHidden(hidden, post.slug, event.target.checked))} />
                {post.label}
              </label>
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}
