"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@gemsforge/ui";
import { Loading } from "@/components/ui-states";
import { createPortal } from "react-dom";
import { useStudioActionsSlot } from "@/hooks/use-studio-actions-slot";
import { blankItem, isPlainList, pageApi, usePageTextEditor } from "@/hooks/use-page-text-editor";
import {
  EDITABLE_ATTRIBUTE,
  ITEM_ATTRIBUTE,
  PAGE_CONTENT_API,
  PAGE_LIST_MAX,
  PAGE_NAME_MAX,
  PAGE_SLUG_MAX,
  PAGE_SLUG_PATTERN,
  PAGE_TEXT_MAX,
  SUB_ATTRIBUTE,
  cardArrangement,
  cardsHtml,
  fieldText,
  pageComponentGroups,
  IMAGE_ATTRIBUTE,
  PAGE_IMAGE_ALT_MAX,
  fillImageForEditing,
  fillListForEditing,
  fillSectionsForEditing,
  hiddenSectionPrefixes,
  imageValue,
  itemErrorKey,
  itemFieldLabel,
  itemText,
  listEndComment,
  listItems,
  listStartComment,
  sameArrangement,
  sameImage,
  sameListItems,
  sectionRegionKey,
  shownCardIds,
  type Arrangeable,
  type EditablePage,
  type PageCardArrangement,
  type PageField,
  type PageFieldError,
  type PageImage,
  type PageImageValue,
  type PageList,
  type PageListItem,
} from "@/lib/page-content";
import type { LibraryImage } from "@/hooks/use-page-text-editor";
import { ASSETS_MANAGER_PATH } from "@/lib/studio-routes";
import { requestJson } from "@/lib/homepage-content";

/** A page as the picker lists it. */
interface PageSummary {
  route: string;
  name: string;
  fieldCount: number;
  /** Layout id, on pages created in Studio. */
  layout?: string;
}

/** A layout new pages can be made from, as the API lists it. */
interface LayoutSummary {
  id: string;
  name: string;
  /** Where its pages live, e.g. `/work/`. */
  prefix: string;
  /** A choice made once when the page is created, e.g. a case study's focus. */
  choice?: { key: string; label: string; options: Record<string, string> };
}

/** How the editor names the index page a created page's card appears on. */
const INDEX_NAMES: Record<string, string> = { "/work/": "the Work page", "/portfolio/projects/": "the Projects page" };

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
[${EDITABLE_ATTRIBUTE}][aria-invalid=true]{outline:3px solid var(--danger)}
[${EDITABLE_ATTRIBUTE}]:empty{display:inline-block;min-width:6ch;min-height:1em;outline:2px dashed var(--danger)}
[${EDITABLE_ATTRIBUTE}]:empty::before{content:"Type here";opacity:.55;font-style:italic}
`;

/**
 * Site content editor for the text on every site page (#257, #258).
 *
 * Shows the real page in an edit-mode preview where each piece of text can be
 * clicked and typed over in place. Text that is not shown on the page (the
 * search title and description, image descriptions, screen reader labels, and
 * text in closed dialogs) is listed beside it. Lists (heading lines, chips,
 * bullets, simple cards) can also gain, lose, and reorder items: from the bar
 * above the page for the selected item, or from the Lists panel beside it;
 * the page redraws the list in place. Card sets (the project cards on the
 * Projects page) can be reordered and hidden from the Cards panel. **New
 * page** makes a page from an existing layout at a new address; it is edited
 * the same way, goes online when published, and can be unpublished or deleted. Same save draft → publish →
 * restore flow as the homepage header editor; links, images, and layout stay
 * in code. Actions portal into the studio top bar, so mount only one editor
 * that does so at a time.
 * Set initialCreate when opening from the component inventory to expand and focus the new-page form.
 */
export function PageTextEditor({ initialRoute, initialCreate = false }: { initialRoute?: string; initialCreate?: boolean }) {
  const [pages, setPages] = useState<PageSummary[] | null>(null);
  const [route, setRoute] = useState(initialRoute ?? "/about/");
  const [layouts, setLayouts] = useState<LayoutSummary[]>([]);
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState("");

  /** Loads the page list, then shows `select` (a page just created) or keeps the current page if it still exists. */
  const loadPages = useCallback(async (select?: string) => {
    const { data, error } = await requestJson<{ pages: PageSummary[]; layouts?: LayoutSummary[] }>(PAGE_CONTENT_API, { headers: { Accept: "application/json" }, cache: "no-store" });
    if (!data) return setLoadError(error ?? "Could not load the site pages.");
    setPages(data.pages);
    setLayouts(data.layouts ?? []);
    setRoute((current) => {
      const wanted = select ?? current;
      return data.pages.some((page) => page.route === wanted) ? wanted : data.pages.find((page) => page.route === "/about/")?.route ?? data.pages[0]?.route ?? wanted;
    });
  }, []);

  useEffect(() => {
    let active = true;
    void requestJson<{ pages: PageSummary[]; layouts?: LayoutSummary[] }>(PAGE_CONTENT_API, { headers: { Accept: "application/json" }, cache: "no-store" }).then(({ data, error }) => {
      if (!active) return;
      if (!data) return setLoadError(error ?? "Could not load the site pages.");
      setPages(data.pages);
      setLayouts(data.layouts ?? []);
      if (!data.pages.some((page) => page.route === (initialRoute ?? "/about/")) && data.pages[0]) setRoute(data.pages[0].route);
    });
    return () => { active = false; };
  }, [initialRoute]);

  if (!pages) return loadError ? <p className="home-status" role="status">{loadError}</p> : <Loading label="Loading site pages…" />;

  return (
    <div className="page-text-editor">
      <div className="home-field page-text-picker">
        <label htmlFor="page-text-page">Page</label>
        <select id="page-text-page" value={route} onChange={(event) => setRoute(event.target.value)}>
          {pages.map((page) => <option key={page.route} value={page.route}>{page.name} ({page.route}){page.layout ? " · created in Studio" : ""}</option>)}
        </select>
      </div>
      {layouts.length ? <NewPageForm layouts={layouts} initiallyOpen={initialCreate} onCreated={(created) => { setNotice(`Created ${created.name} at ${created.route}. It goes online when you publish it.`); void loadPages(created.route); }} /> : null}
      <p className="home-status" role="status" aria-live="polite">{notice}</p>
      {/* Keyed by route so switching pages starts from that page's saved state. */}
      <PageTextWorkspace key={route} route={route} onDeleted={(name) => { setNotice(`Deleted ${name}.`); void loadPages(); }} />
    </div>
  );
}

/**
 * What an editable text run in the preview edits: a field's key, or a list's
 * key with the item's position and sub-field. `marker` names it the way
 * validation errors do (`itemErrorKey` for list items).
 */
interface Target {
  key: string;
  index?: number;
  sub?: string;
}
const markerOf = ({ key, index, sub }: Target) => (index === undefined ? key : itemErrorKey(key, index, sub));

/** Reads the target of a text run from its edit-mode attributes. */
function targetOf(span: Element): Target {
  const key = span.getAttribute(EDITABLE_ATTRIBUTE) ?? "";
  const index = span.getAttribute(ITEM_ATTRIBUTE);
  return index === null ? { key } : { key, index: Number(index), sub: span.getAttribute(SUB_ATTRIBUTE) ?? "" };
}

/**
 * Picker for one replaceable image on a created page (#258): the layout's own
 * picture or drawing, or any published image from the media library, as a
 * radio group with thumbnails. Choosing a library image copies its description
 * as the alt text, which can then be edited for this page. No address can be
 * typed, so a page can never point at an image outside the library.
 *
 * @param library Published library images; null if the library could not be read, undefined while loading.
 * @param onChange Receives the chosen image, or null for the layout's own.
 */
function ImageSlotEditor({ image, value, library, error, onChange }: {
  image: PageImage;
  value: PageImageValue | null;
  library: LibraryImage[] | null | undefined;
  error?: string;
  onChange: (value: PageImageValue | null) => void;
}) {
  const id = inputId(image.key);
  const usesLayout = sameImage(value, image.default) || !value;
  // An image chosen earlier stays listed even if it has since left the published library, so the owner can see what is set.
  const options = [...(library ?? [])];
  if (value && !usesLayout && !options.some((option) => option.url === value.src)) options.unshift({ id: value.src, url: value.src, alt: value.alt, published: false });
  return (
    <fieldset className="home-group" id={id} tabIndex={-1} aria-describedby={error ? `${id}-error` : undefined}>
      <legend>{image.label}</legend>
      {error ? <p className="home-error" id={`${id}-error`}>{error}</p> : null}
      <div className="home-images page-text-images">
        <label className="home-image-option">
          <input type="radio" name={id} checked={usesLayout} onChange={() => onChange(null)} />
          {/* eslint-disable-next-line @next/next/no-img-element -- a built-in site image, shown as a small thumbnail */}
          {image.default ? <img src={image.default.src} alt="" width={64} height={64} loading="lazy" /> : null}
          <span>{image.default ? "The layout's picture" : "The layout's illustration"}</span>
        </label>
        {options.map((option) => (
          <label key={option.url} className="home-image-option">
            <input type="radio" name={id} checked={!usesLayout && value?.src === option.url} onChange={() => onChange({ src: option.url, alt: option.alt })} />
            {/* eslint-disable-next-line @next/next/no-img-element -- owner thumbnails come from the media API */}
            <img src={option.url} alt="" width={64} height={64} loading="lazy" />
            <span>{option.alt}{option.published ? "" : " (not published)"}</span>
          </label>
        ))}
      </div>
      {library === undefined ? <p className="home-hint">Loading your media library…</p> : null}
      {library === null ? <p className="home-error">The media library could not be loaded. Reload to choose a picture.</p> : null}
      {library && !library.length ? <p className="home-hint">No published pictures yet. Upload and publish one in Project assets, then reload.</p> : null}
      {value && !usesLayout ? (
        <div className="home-field">
          <label htmlFor={`${id}-alt`}>Description for people who cannot see it</label>
          <input id={`${id}-alt`} type="text" value={value.alt} maxLength={PAGE_IMAGE_ALT_MAX} onChange={(event) => onChange({ src: value.src, alt: event.target.value })} />
        </div>
      ) : null}
    </fieldset>
  );
}

/**
 * "New page" (#258): makes a page from an existing layout at a new address.
 * The name is for Studio's page picker; the address is the last part of the
 * page's URL, after the layout's prefix. The page starts as a draft with
 * prompt text and is not online until it is published. Errors come back from
 * the server tied to a field, and are announced.
 *
 * @param onCreated Called with the new page once it exists, so the editor can open it.
 */
function NewPageForm({ layouts, initiallyOpen, onCreated }: { layouts: LayoutSummary[]; initiallyOpen: boolean; onCreated: (page: { route: string; name: string }) => void }) {
  const [layout, setLayout] = useState(layouts[0].id);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [errors, setErrors] = useState<PageFieldError[]>([]);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(initiallyOpen);
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (initiallyOpen) nameRef.current?.focus();
  }, [initiallyOpen]);
  const [choice, setChoice] = useState("");
  const picked = layouts.find((item) => item.id === layout);
  const prefix = picked?.prefix ?? "/";
  // A layout's choice starts on its first option, so the form never submits an empty one.
  const choiceValue = picked?.choice ? (Object.hasOwn(picked.choice.options, choice) ? choice : Object.keys(picked.choice.options)[0]) : "";
  const errorFor = (field: string) => errors.find((error) => error.field === field)?.message;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    // The same address rule as the server, checked first so a typo is caught without a request.
    if (!PAGE_SLUG_PATTERN.test(slug)) return setErrors([{ field: "slug", message: "Address: use lowercase letters, numbers, and single hyphens, for example “acme-platform”." }]);
    if (!name.trim()) return setErrors([{ field: "name", message: "Name: enter a name for the page." }]);
    setBusy(true);
    const result = await requestJson<{ created: { route: string; name: string } }>(`${PAGE_CONTENT_API}/create`, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ layout, slug, name, ...(choiceValue ? { choice: choiceValue } : {}) }),
    });
    setBusy(false);
    if (!result.data) return setErrors(result.errors?.length ? result.errors : [{ field: "form", message: result.error ?? "Could not create the page." }]);
    setErrors([]);
    setName("");
    setSlug("");
    setOpen(false);
    onCreated(result.data.created);
  };

  return (
    <details className="page-text-list page-text-new" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>New page</summary>
      <form className="home-form" onSubmit={(event) => void submit(event)} noValidate>
        <p className="home-hint">Make a page from an existing layout. It starts as a draft with prompt text and goes online when you publish it.</p>
        <div className="home-field">
          <label htmlFor="page-new-layout">Layout</label>
          <select id="page-new-layout" value={layout} onChange={(event) => setLayout(event.target.value)}>
            {layouts.map((item) => <option key={item.id} value={item.id}>{item.name} ({item.prefix}…)</option>)}
          </select>
        </div>
        {picked?.choice ? (
          <div className="home-field">
            <label htmlFor="page-new-choice">{picked.choice.label}</label>
            <select id="page-new-choice" value={choiceValue} aria-describedby="page-new-choice-hint" onChange={(event) => setChoice(event.target.value)}>
              {Object.entries(picked.choice.options).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            <p className="home-hint" id="page-new-choice-hint">The Projects page filter that the card for this page appears under. It cannot be changed later.</p>
            {errorFor("choice") ? <p className="home-error">{errorFor("choice")}</p> : null}
          </div>
        ) : null}
        <div className="home-field">
          <label htmlFor="page-new-name">Name</label>
          <input ref={nameRef} id="page-new-name" type="text" value={name} maxLength={PAGE_NAME_MAX} aria-invalid={errorFor("name") ? true : undefined} aria-describedby={errorFor("name") ? "page-new-name-error" : "page-new-name-hint"} onChange={(event) => setName(event.target.value)} />
          <p className="home-hint" id="page-new-name-hint">Shown in the page list here, not on the page.</p>
          {errorFor("name") ? <p className="home-error" id="page-new-name-error">{errorFor("name")}</p> : null}
        </div>
        <div className="home-field">
          <label htmlFor="page-new-slug">Address</label>
          <input id="page-new-slug" type="text" value={slug} maxLength={PAGE_SLUG_MAX} autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-invalid={errorFor("slug") ? true : undefined} aria-describedby={`page-new-slug-hint${errorFor("slug") ? " page-new-slug-error" : ""}`} onChange={(event) => setSlug(event.target.value.toLowerCase().replace(/\s+/g, "-"))} />
          <p className="home-hint" id="page-new-slug-hint">The page will be at <strong>{prefix}{slug || "your-address"}/</strong>. It cannot be changed later.</p>
          {errorFor("slug") ? <p className="home-error" id="page-new-slug-error">{errorFor("slug")}</p> : null}
        </div>
        <div role="alert">{errorFor("layout") || errorFor("form") ? <p className="home-error">{errorFor("layout") ?? errorFor("form")}</p> : null}</div>
        <div className="page-text-item-actions">
          <button type="submit" className="studio-button" disabled={busy}>{busy ? "Creating…" : "Create page"}</button>
        </div>
      </form>
    </details>
  );
}

/** Editable text runs in the preview document, by marker. */
function spansIn(doc: Document | null | undefined) {
  const byMarker = new Map<string, HTMLElement[]>();
  doc?.querySelectorAll<HTMLElement>(`[${EDITABLE_ATTRIBUTE}]`).forEach((span) => {
    const marker = markerOf(targetOf(span));
    byMarker.set(marker, [...(byMarker.get(marker) ?? []), span]);
  });
  return byMarker;
}

/** A list's or card set's place in the preview: the comments the edit-mode page puts around it. */
interface ListRegion {
  start: Comment;
  end: Comment;
}

/**
 * Finds each list's region in the preview by its comments. Only regions whose
 * comments share a parent are returned, because only those can be replaced as
 * a whole; the build keeps list regions to whole items so that they do.
 */
function listRegionsIn(doc: Document): Map<string, ListRegion[]> {
  const comments: Comment[] = [];
  const walker = doc.createTreeWalker(doc, NodeFilter.SHOW_COMMENT);
  while (walker.nextNode()) comments.push(walker.currentNode as Comment);
  const regions = new Map<string, ListRegion[]>();
  comments.forEach((start, at) => {
    const key = /^page-list:(.*)$/.exec(start.data)?.[1];
    if (key === undefined || start.data !== listStartComment(key)) return;
    const end = comments.slice(at + 1).find((comment) => comment.data === listEndComment(key));
    if (end && end.parentNode === start.parentNode) regions.set(key, [...(regions.get(key) ?? []), { start, end }]);
  });
  return regions;
}

/**
 * Keys of the text and lists that can be seen on the previewed page (the rest
 * is edited in the side panel). A list with no items yet still counts when its
 * place on the page is visible.
 */
function visibleKeys(doc: Document, regions: Map<string, ListRegion[]>): Set<string> {
  const visible = new Set<string>();
  doc.querySelectorAll<HTMLElement>(`[${EDITABLE_ATTRIBUTE}]`).forEach((span) => {
    if (span.getClientRects().length) visible.add(targetOf(span).key);
  });
  for (const [key, list] of regions) if (list.some(({ start }) => start.parentElement?.getClientRects().length)) visible.add(key);
  return visible;
}

/** Number of items drawn in a region, from the item positions on its text runs. */
function drawnItemCount({ start, end }: ListRegion): number {
  let count = 0;
  for (let node = start.nextSibling; node && node !== end; node = node.nextSibling) {
    if (!(node.nodeType === 1)) continue;
    const element = node as Element;
    for (const span of [element, ...element.querySelectorAll(`[${ITEM_ATTRIBUTE}]`)]) {
      const index = span.getAttribute(ITEM_ATTRIBUTE);
      if (index !== null) count = Math.max(count, Number(index) + 1);
    }
  }
  return count;
}

/** Replaces a region's content with `html`, parsed in the context of the region's parent element. */
function drawList({ start, end }: ListRegion, html: string) {
  const range = start.ownerDocument.createRange();
  range.setStartAfter(start);
  range.setEndBefore(end);
  range.deleteContents();
  range.insertNode(range.createContextualFragment(html));
}

/** `items` with the item at `from` moved to `to`. */
function moved<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/** One page: the click-to-edit preview, the panel for text not on the page, actions, and history. */
function PageTextWorkspace({ route, onDeleted }: { route: string; onDeleted: (name: string) => void }) {
  const editor = usePageTextEditor(route);
  const { page, text, draft, published, versions, created, library, status, message, errors, dirty, publishable, busy, update, updateList, updateItem, updateCards, updateImage } = editor;
  const frameRef = useRef<HTMLIFrameElement>(null);
  const historyRef = useRef<HTMLDialogElement>(null);
  const actionsSlot = useStudioActionsSlot();
  /** Keys of fields and lists shown (visible) on the page; null until the preview has loaded. */
  const [onPage, setOnPage] = useState<Set<string> | null>(null);
  const [selected, setSelected] = useState<Target | null>(null);
  const [componentId, setComponentId] = useState("");
  /**
   * List and card-set regions in the loaded preview, and what each currently
   * shows: a list's item count, or a card set's shown ids. A region is drawn
   * again only when that changes.
   */
  const regionsRef = useRef(new Map<string, ListRegion[]>());
  const drawnRef = useRef(new WeakMap<Comment, string>());
  /** Marker of the text to focus in the page once a list change has been drawn. */
  const focusAfterDraw = useRef<string | null>(null);
  /**
   * The preview's address is fixed when the page first loads; after that the
   * editor writes text into it directly, so it never reloads and keeps its scroll.
   */
  const [frameSrc, setFrameSrc] = useState<string | null>(null);
  if (page && frameSrc === null) setFrameSrc(pageApi(route, "preview", `&source=${draft ? "draft" : "published"}&mode=edit`));

  /** Makes the marked text runs under `root` editable and names them for assistive technology. */
  const prepare = useCallback((root: Document | Element) => {
    if (!page) return;
    root.querySelectorAll<HTMLElement>(`[${EDITABLE_ATTRIBUTE}]`).forEach((span) => {
      const target = targetOf(span);
      const label = accessibleName(page, target);
      if (!label) return;
      try { span.contentEditable = "plaintext-only"; } catch { span.contentEditable = "true"; }
      span.spellcheck = true;
      span.setAttribute("role", "textbox");
      span.setAttribute("aria-label", label);
    });
  }, [page]);

  /** Wires the loaded preview to the editor state. Listeners sit on the document, so text drawn later (list changes) works too. */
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

    /** The editable text run an event happened in, if any. */
    const spanOf = (event: Event) => (event.target as Element | null)?.closest?.<HTMLElement>(`[${EDITABLE_ATTRIBUTE}][contenteditable]`) ?? null;

    doc.addEventListener("focusin", (event) => {
      const span = spanOf(event);
      if (span) setSelected(targetOf(span));
    });
    // Page text is one line: Enter and Escape finish editing instead of adding a break.
    doc.addEventListener("keydown", (event) => {
      const span = spanOf(event);
      if (!span) return;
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
    doc.addEventListener("paste", (event) => {
      const span = spanOf(event);
      if (!span) return;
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
    doc.addEventListener("input", (event) => {
      const span = spanOf(event);
      if (!span) return;
      const target = targetOf(span);
      const value = (span.textContent ?? "").replace(/\s*\n\s*/g, " ");
      // Browsers can leave a stray <br> or empty text node behind; clear them so :empty shows the "Type here" box.
      if (!value) span.textContent = "";
      // Text can appear more than once (e.g. a label repeated in a menu); keep every copy in step.
      for (const copy of spansIn(doc).get(markerOf(target)) ?? []) if (copy !== span) copy.textContent = value;
      if (target.index === undefined) update(target.key, value);
      else updateItem(target.key, target.index, target.sub ?? "", value);
    });

    prepare(doc);
    const regions = listRegionsIn(doc);
    regionsRef.current = regions;
    // Lists start from what the preview drew; card sets are left unset, so they are drawn once from the working state.
    for (const list of page.lists) for (const region of regions.get(list.key) ?? []) drawnRef.current.set(region.start, String(drawnItemCount(region)));
    setOnPage(visibleKeys(doc, regions));
  }, [page, prepare, update, updateItem]);

  // Mirror the working text into the preview: covers Reset, Discard, the side panel, restores, and list changes.
  useEffect(() => {
    if (!page || !onPage) return;
    const doc = frameRef.current?.contentDocument;
    if (!doc) return;
    // Whole sections first: a set is drawn again in each place it appears (its links, the sections themselves)
    // whenever the shown sections or their order change. That replaces the lists inside, so the regions are
    // read again, and what counts as on the page is worked out again for the sections that came or went.
    let sectionsDrawn = false;
    for (const set of page.sectionSets ?? []) {
      const signature = shownCardIds(set, text).join(",");
      (set.cards[0]?.parts ?? []).forEach((_part, at) => {
        for (const region of regionsRef.current.get(sectionRegionKey(set.key, at)) ?? []) {
          if (drawnRef.current.get(region.start) === signature) continue;
          drawList(region, fillSectionsForEditing(set, at, page, text));
          drawnRef.current.set(region.start, signature);
          if (region.start.parentElement) prepare(region.start.parentElement);
          sectionsDrawn = true;
        }
      });
    }
    if (sectionsDrawn) {
      regionsRef.current = listRegionsIn(doc);
      // The lists inside were just drawn from the working text, so they need no second drawing.
      for (const list of page.lists) for (const region of regionsRef.current.get(list.key) ?? []) if (!drawnRef.current.has(region.start)) drawnRef.current.set(region.start, String(listItems(list, text).length));
      const visible = visibleKeys(doc, regionsRef.current);
      if (visible.size !== onPage.size || [...visible].some((key) => !onPage.has(key))) setOnPage(visible);
    }
    // Lists: a list whose number of items changed is drawn again in place (reordering only swaps text).
    for (const list of page.lists) {
      const items = listItems(list, text);
      for (const region of regionsRef.current.get(list.key) ?? []) {
        if (drawnRef.current.get(region.start) === String(items.length)) continue;
        drawList(region, fillListForEditing(list, items, page, text));
        drawnRef.current.set(region.start, String(items.length));
        if (region.start.parentElement) prepare(region.start.parentElement);
      }
    }
    // Card sets: drawn again whenever the shown cards or their order change.
    for (const set of page.cardSets ?? []) {
      const ids = shownCardIds(set, text);
      for (const region of regionsRef.current.get(set.key) ?? []) {
        if (drawnRef.current.get(region.start) === ids.join(",")) continue;
        drawList(region, cardsHtml(set, ids));
        drawnRef.current.set(region.start, ids.join(","));
      }
    }
    // Images: one that replaces other markup is drawn again in place; one the layout always shows is swapped on its <img>.
    for (const image of page.images ?? []) {
      const value = imageValue(image, text);
      const signature = `${value?.src ?? ""}\n${value?.alt ?? ""}`;
      for (const region of regionsRef.current.get(image.key) ?? []) {
        if (drawnRef.current.get(region.start) === signature) continue;
        drawList(region, fillImageForEditing(image, page, text));
        drawnRef.current.set(region.start, signature);
      }
      if (image.filled === undefined && value) {
        doc.querySelectorAll<HTMLImageElement>(`img[${IMAGE_ATTRIBUTE}="${CSS.escape(image.key)}"]`).forEach((element) => {
          if (element.getAttribute("src") !== value.src) element.setAttribute("src", value.src);
          if (element.alt !== value.alt) element.alt = value.alt;
        });
      }
    }
    const byMarker = spansIn(doc);
    const mirror = (marker: string, value: string, changed: boolean) => {
      const invalid = errors.some((error) => error.field === marker);
      for (const span of byMarker.get(marker) ?? []) {
        if (span.textContent !== value) span.textContent = value;
        span.toggleAttribute("data-changed", changed);
        if (invalid) span.setAttribute("aria-invalid", "true"); else span.removeAttribute("aria-invalid");
      }
    };
    for (const field of page.fields) mirror(field.key, fieldText(field, text), fieldText(field, text) !== field.default);
    for (const list of page.lists) {
      listItems(list, text).forEach((item, index) => {
        const builtIn = list.default[index];
        for (const sub of list.itemKeys) {
          const value = itemText(item, sub);
          mirror(itemErrorKey(list.key, index, sub), value, builtIn === undefined || itemText(builtIn, sub) !== value);
        }
      });
    }
    if (focusAfterDraw.current) {
      const spans = byMarker.get(focusAfterDraw.current) ?? [];
      (spans.find((span) => span.getClientRects().length) ?? spans[0])?.focus();
      focusAfterDraw.current = null;
    }
  }, [errors, onPage, page, prepare, text]);

  if (!page) return <p className="home-status" role="status" aria-live="polite">{message}</p>;

  /** Focuses text wherever it is edited: in the page if shown there, otherwise in the side panel. `marker` is an error's field. */
  const focusField = (marker: string) => {
    // Prefer a copy that is on screen; any copy will do, since cleared text still renders as a "Type here" box.
    const spans = spansIn(frameRef.current?.contentDocument).get(marker) ?? [];
    const span = spans.find((item) => item.getClientRects().length);
    if (span) {
      span.scrollIntoView({ block: "center", behavior: "smooth" });
      span.focus();
      return;
    }
    // In the side panel: the input itself, or for a whole list or card, the first control inside it.
    const exact = document.getElementById(inputId(marker));
    const within = exact?.matches("input, textarea") ? exact : exact?.querySelector<HTMLElement>("input, textarea, button")
      ?? document.querySelector<HTMLElement>(`[id^="${CSS.escape(inputId(marker))}."]`);
    (within ?? exact)?.focus();
  };

  // Text that belongs to a hidden section is left out of the panels; it is kept and comes back with the section.
  const hiddenPrefixes = hiddenSectionPrefixes(page, text);
  const inHiddenSection = (key: string) => hiddenPrefixes.some((prefix) => key.startsWith(prefix));
  const besideFields = onPage ? page.fields.filter((field) => !onPage.has(field.key) && !inHiddenSection(field.key)) : [];
  const panelLists = page.lists.filter((list) => !inHiddenSection(list.key));
  // A section set of cards (the Work index's) is shown in the Cards panel; the rest are page sections.
  const sectionSets = (page.sectionSets ?? []).filter((set) => set.noun !== "card");
  const cardSectionSets = (page.sectionSets ?? []).filter((set) => set.noun === "card");
  const changedSections = sectionSets.some((set) => !sameArrangement(cardArrangement(set, text), cardArrangement(set, {})));
  const besideGroups = [...new Set(besideFields.map((field) => field.group))];
  const selectedField = selected && selected.index === undefined ? page.fields.find((field) => field.key === selected.key) : undefined;
  const selectedList = selected && selected.index !== undefined ? page.lists.find((list) => list.key === selected.key) : undefined;
  const selectedItems = selectedList ? listItems(selectedList, text) : [];
  /** The selected item's position, when it still exists (it may have been removed from the Lists panel). */
  const selectedIndex = selectedList && selected?.index !== undefined && selected.index < selectedItems.length ? selected.index : null;
  const changedFields = page.fields.filter((field) => fieldText(field, text) !== field.default).length;
  const changedLists = page.lists.filter((list) => !sameListItems(listItems(list, text), list.default)).length;
  const cardSets = page.cardSets ?? [];
  /** Images replaced with a media library picture (or given their own alt text). */
  const changedImages = (page.images ?? []).filter((image) => !sameImage(imageValue(image, text), image.default)).length;
  const changedCards = cardSets.some((set) => !sameArrangement(cardArrangement(set, text), cardArrangement(set, {})));

  /** Changes the selected item's list from the bar above the page, then puts the cursor on `focusIndex` there. */
  const changeSelectedList = (items: PageListItem[], focusIndex: number | null) => {
    if (!selectedList || !selected) return;
    updateList(selectedList.key, items);
    if (focusIndex === null) return setSelected(null);
    const next = { key: selectedList.key, index: focusIndex, sub: selected.sub ?? selectedList.itemKeys[0] };
    setSelected(next);
    focusAfterDraw.current = markerOf(next);
  };
  const draftState = dirty ? "Unsaved changes" : draft ? `Draft saved ${when(draft.savedAt)}` : "No draft saved";

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void editor.save();
  };

  const actions = (
    <div className="ws-actions">
      <p className="ws-draft-state">{draftState}</p>
      <button type="button" className="ws-bar-button" onClick={() => historyRef.current?.showModal()}>History</button>
      {published && !created ? <button type="button" className="ws-bar-button" disabled={busy} onClick={() => {
        if (window.confirm("Unpublish these changes? Visitors will see the built-in page. Draft and history are kept.")) void editor.unpublish();
      }}>Unpublish changes</button> : null}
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
          <div><dt>Visitors see</dt><dd>{published ? `Version published ${when(published.publishedAt)}` : created ? "Nothing yet: this page is not online until you publish it" : "The built-in text (nothing published yet)"}</dd></div>
          <div><dt>Changed from built-in</dt><dd>{changedFields === 1 ? "1 piece of text" : `${changedFields} pieces of text`}{changedLists ? `, ${changedLists === 1 ? "1 list" : `${changedLists} lists`}` : ""}{changedImages ? `, ${changedImages === 1 ? "1 image" : `${changedImages} images`}` : ""}{changedCards || cardSectionSets.some((set) => !sameArrangement(cardArrangement(set, text), cardArrangement(set, {}))) ? ", card order or visibility" : ""}{changedSections ? ", sections" : ""}</dd></div>
        </dl>
        <p className="home-status" role="status" aria-live="polite">{message}</p>
      </div>

      <fieldset className="home-group" disabled={busy}>
        <legend>Publish a component</legend>
        <p className="home-hint">Publish one group from the draft while keeping other edits private. Created pages must be published in full first.</p>
        <label className="home-field">
          <span>Component group</span>
          <select value={componentId} onChange={event => setComponentId(event.target.value)}>
            <option value="">Choose a component</option>
            {pageComponentGroups(page).map(group => <option key={group.id} value={group.id}>{group.label} · {group.id.startsWith("section:") ? "Section" : "Group"}</option>)}
          </select>
        </label>
        <Button variant="outline" tone="neutral" disabled={!componentId || !!created && !published}
          onPress={() => void editor.publishComponent(componentId, "publish")}>Publish selected component</Button>
        {published && (!created || componentId.startsWith("section:")) ? <Button variant="outline" tone="neutral" disabled={!componentId}
          onPress={() => { if (window.confirm("Unpublish this component?")) void editor.publishComponent(componentId, "unpublish"); }}>
          Unpublish selected component
        </Button> : null}
      </fieldset>

      {created ? (
        <div className="page-text-created">
          <p className="home-hint">Created in Studio at <strong>{created.route}</strong>. {published ? <>It is online and in the sitemap{created.index && INDEX_NAMES[created.index] ? `, with a card on ${INDEX_NAMES[created.index]}` : ""}. <a href={created.route} target="_blank" rel="noopener">Open the live page in a new tab</a></> : "Replace the prompt text, then publish to put it online."}</p>
          <div className="page-text-item-actions">
            {published ? (
              <button type="button" className="home-remove" disabled={busy} onClick={() => {
                if (window.confirm(`Take ${created.route} offline? Visitors will no longer see the page there. Your draft and history are kept, and you can publish it again.`)) void editor.unpublish();
              }}>Unpublish</button>
            ) : null}
            <button type="button" className="home-remove" disabled={busy} onClick={() => {
              // Deleting removes the draft and every published version, so it is confirmed and cannot be undone.
              if (!window.confirm(`Delete “${created.name}” (${created.route})? This removes the page, its draft, and its history. It cannot be undone.`)) return;
              void editor.remove().then((gone) => { if (gone) onDeleted(created.name); });
            }}>Delete page</button>
          </div>
        </div>
      ) : null}

      {errors.length ? <ErrorSummary errors={errors} onPick={focusField} /> : null}

      <div className="page-text-layout">
        <section className="page-text-canvas" aria-labelledby="page-text-canvas-heading">
          <div className="page-text-canvas-head">
            <h2 id="page-text-canvas-heading">{page.name}</h2>
            <p className="home-hint">Click any outlined text on the page and type. Enter or Esc finishes. Click a list item to move or remove it, or add one after it. Links and buttons don&apos;t navigate while you edit. <a href={pageApi(route, "preview", "&source=draft")} target="_blank" rel="noopener">Open the saved draft in a new tab</a></p>
          </div>
          {/* Always rendered, so choosing text never shifts the page under the pointer. */}
          <div className="page-text-selected" aria-live="polite">
            {selectedList && selectedIndex !== null ? (
              <>
                <p>
                  <strong>{selectedList.group} · {selectedList.label}</strong> · item {selectedIndex + 1} of {selectedItems.length}
                  {isPlainList(selectedList) ? "" : ` · ${itemFieldLabel(selected?.sub ?? "")}`}
                </p>
                <div className="page-text-item-actions">
                  <button type="button" className="home-remove" disabled={selectedIndex === 0} onClick={() => changeSelectedList(moved(selectedItems, selectedIndex, selectedIndex - 1), selectedIndex - 1)}>Move up</button>
                  <button type="button" className="home-remove" disabled={selectedIndex === selectedItems.length - 1} onClick={() => changeSelectedList(moved(selectedItems, selectedIndex, selectedIndex + 1), selectedIndex + 1)}>Move down</button>
                  <button type="button" className="home-remove" onClick={() => changeSelectedList(selectedItems.filter((_, at) => at !== selectedIndex), null)}><span aria-hidden="true">× </span>Remove</button>
                  <button type="button" className="home-remove" disabled={selectedItems.length >= PAGE_LIST_MAX} onClick={() => changeSelectedList(selectedItems.toSpliced(selectedIndex + 1, 0, blankItem(selectedList)), selectedIndex + 1)}>+ Add item after</button>
                </div>
              </>
            ) : selectedField ? (
              <>
                <p><strong>{selectedField.group} · {selectedField.label}</strong></p>
                {fieldText(selectedField, text) !== selectedField.default ? (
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
                <TextField key={field.key} field={field} value={fieldText(field, text)} error={errors.find((error) => error.field === field.key)?.message} onChange={(value) => update(field.key, value)} />
              ))}
            </fieldset>
          ))}
          {sectionSets.length ? (
            <>
              <h2 id="page-text-sections-heading">Sections</h2>
              <p className="home-hint">Reorder sections, hide one you do not need, or show a spare one to add a section. A hidden section keeps its text, and its link leaves the page with it.</p>
              {sectionSets.map((set) => (
                <CardSetEditor
                  key={set.key}
                  // Each card or section is named by its current text (its title or navigation label).
                  set={{ ...set, cards: set.cards.map((section) => ({ id: section.id, name: (section.nameField && typeof text[section.nameField] === "string" && (text[section.nameField] as string).trim()) || section.name })) }}
                  arrangement={cardArrangement(set, text)}
                  error={errors.find((error) => error.field === set.key)?.message}
                  onChange={(arrangement) => updateCards(set.key, arrangement)}
                />
              ))}
            </>
          ) : null}
          {page.images?.length ? (
            <>
              <h2 id="page-text-images-heading">Images</h2>
              <p className="home-hint">Choose a picture from your media library. Only pictures published in <a href={ASSETS_MANAGER_PATH} target="_blank" rel="noopener">Project assets (opens in a new tab)</a> are listed, because visitors can see only those.</p>
              {page.images.map((image) => (
                <ImageSlotEditor key={image.key} image={image} value={imageValue(image, text)} library={library} error={errors.find((error) => error.field === image.key)?.message} onChange={(value) => updateImage(image.key, value)} />
              ))}
            </>
          ) : null}
          {cardSets.length || cardSectionSets.length ? (
            <>
              <h2 id="page-text-cards-heading">Cards</h2>
              <p className="home-hint">Reorder cards or hide them. A hidden card leaves this page only; what it links to stays online.</p>
              {cardSectionSets.map((set) => (
                <CardSetEditor
                  key={set.key}
                  // Each card or section is named by its current text (its title or navigation label).
                  set={{ ...set, cards: set.cards.map((section) => ({ id: section.id, name: (section.nameField && typeof text[section.nameField] === "string" && (text[section.nameField] as string).trim()) || section.name })) }}
                  arrangement={cardArrangement(set, text)}
                  error={errors.find((error) => error.field === set.key)?.message}
                  onChange={(arrangement) => updateCards(set.key, arrangement)}
                />
              ))}
              {cardSets.map((set) => (
                <CardSetEditor key={set.key} set={set} arrangement={cardArrangement(set, text)} error={errors.find((error) => error.field === set.key)?.message} onChange={(arrangement) => updateCards(set.key, arrangement)} />
              ))}
            </>
          ) : null}
          {onPage && panelLists.length ? (
            <>
              <h2 id="page-text-lists-heading">Lists</h2>
              <p className="home-hint">Add, remove, or reorder items. Lists shown on the page update there as you go.</p>
              {panelLists.map((list) => (
                <ListEditor key={list.key} list={list} items={listItems(list, text)} errors={errors} shownOnPage={onPage.has(list.key)}
                  onChange={(items) => updateList(list.key, items)} onItemText={(index, sub, value) => updateItem(list.key, index, sub, value)} />
              ))}
            </>
          ) : null}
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

/** Accessible name of an editable text run in the preview, or "" when the page has no such field or list. */
function accessibleName(page: EditablePage, target: Target): string {
  if (target.index === undefined) {
    const field = page.fields.find((item) => item.key === target.key);
    return field ? `${field.group}: ${field.label}` : "";
  }
  const list = page.lists.find((item) => item.key === target.key);
  if (!list) return "";
  return `${list.group}: ${list.label}, item ${target.index + 1}${isPlainList(list) ? "" : `, ${itemFieldLabel(target.sub ?? "")}`}`;
}

/**
 * One card set in the side panel (#258): every card in order with Move up,
 * Move down, and a Show checkbox, plus a reset to the built-in arrangement.
 * Hidden cards stay in the list (marked) so they can be shown again and keep
 * their place. The last shown card cannot be hidden. Focus follows a moved
 * card and each change is announced.
 *
 * Also used for a created page's sections (#258), which are arranged the same
 * way: `set.noun` words the messages, and a set with spares resets to its
 * starting sections rather than to all shown.
 *
 * @param onChange Receives the full new arrangement.
 */
function CardSetEditor({ set, arrangement, error, onChange }: {
  set: Arrangeable;
  arrangement: PageCardArrangement;
  error?: string;
  onChange: (arrangement: PageCardArrangement) => void;
}) {
  const id = inputId(set.key);
  const [announcement, setAnnouncement] = useState("");
  /** Id of the control to focus once the change has rendered. */
  const focusNext = useRef<string | null>(null);
  useEffect(() => {
    if (!focusNext.current) return;
    document.getElementById(focusNext.current)?.focus();
    focusNext.current = null;
  });

  const { order, hidden } = arrangement;
  const names = new Map(set.cards.map((card) => [card.id, card.name]));
  const shown = order.length - hidden.length;
  const changed = !sameArrangement(arrangement, cardArrangement(set, {}));
  /** "card" for a card set, "section" for a section set. */
  const noun = set.noun ?? "card";
  const Nouns = `${noun[0].toUpperCase()}${noun.slice(1)}s`;

  const move = (from: number, to: number) => {
    // Keep focus on the same direction's button while it can still be used, so a card can be moved several places.
    const direction = to < from ? "up" : "down";
    const usable = direction === "up" ? to > 0 : to < order.length - 1;
    focusNext.current = `${id}-${usable ? direction : direction === "up" ? "down" : "up"}-${to}`;
    setAnnouncement(`${names.get(order[from])} moved to position ${to + 1} of ${order.length}.`);
    onChange({ order: moved(order, from, to), hidden });
  };
  const setShown = (cardId: string, show: boolean) => {
    setAnnouncement(`${names.get(cardId)} ${show ? "shown" : "hidden"}. ${shown + (show ? 1 : -1)} of ${order.length} ${noun}s shown.`);
    onChange({ order, hidden: show ? hidden.filter((other) => other !== cardId) : [...hidden, cardId] });
  };

  return (
    <details className="page-text-list" id={id} open>
      <summary>{set.label} <span className="home-hint">({shown} of {order.length} shown{changed ? ", changed" : ""})</span></summary>
      {error ? <p className="home-error">{error}</p> : null}
      <ol>
        {order.map((cardId, index) => {
          const isHidden = hidden.includes(cardId);
          const name = names.get(cardId) ?? cardId;
          return (
            <li key={cardId} className={isHidden ? "page-text-card-hidden" : undefined}>
              <p className="page-text-card-name">{index + 1}. {name}{isHidden ? <span className="home-hint"> (hidden)</span> : null}</p>
              <div className="page-text-item-actions">
                <button type="button" className="home-remove" id={`${id}-up-${index}`} disabled={index === 0} aria-label={`Move ${name} up`} title="Move up" onClick={() => move(index, index - 1)}>↑</button>
                <button type="button" className="home-remove" id={`${id}-down-${index}`} disabled={index === order.length - 1} aria-label={`Move ${name} down`} title="Move down" onClick={() => move(index, index + 1)}>↓</button>
                <label className="page-text-card-show">
                  {/* The last shown card or section stays shown, so its place on the page is never empty. */}
                  <input type="checkbox" checked={!isHidden} disabled={!isHidden && shown === 1} aria-label={`Show ${name} on the page`} onChange={(event) => setShown(cardId, event.target.checked)} />
                  Show
                </label>
              </div>
            </li>
          );
        })}
      </ol>
      {shown === 1 ? <p className="home-hint">At least one {noun} stays shown.</p> : null}
      {changed ? (
        <div className="page-text-item-actions">
          <button type="button" className="home-remove" onClick={() => { setAnnouncement(`${Nouns} reset to the built-in order${set.hiddenByDefault?.length ? " and starting set" : ", all shown"}.`); onChange(cardArrangement(set, {})); }}>Reset {noun}s</button>
        </div>
      ) : null}
      <p className="page-text-announce" role="status">{announcement}</p>
    </details>
  );
}

/**
 * One list in the side panel (#258): every item's text with Move up, Move
 * down, and Remove, plus Add item and a reset to the built-in items. Works for
 * lists that are not visible on the page and is the keyboard route for those
 * that are. After a change, focus follows the item (or moves to the next
 * sensible control) and the change is announced.
 *
 * @param shownOnPage Starts collapsed when the list can also be edited on the page.
 * @param onChange Receives the full new item array.
 */
function ListEditor({ list, items, errors, shownOnPage, onChange, onItemText }: {
  list: PageList;
  items: PageListItem[];
  errors: PageFieldError[];
  shownOnPage: boolean;
  onChange: (items: PageListItem[]) => void;
  onItemText: (index: number, sub: string, value: string) => void;
}) {
  const id = inputId(list.key);
  const plain = isPlainList(list);
  const [open, setOpen] = useState(!shownOnPage);
  const [announcement, setAnnouncement] = useState("");
  /** Id of the control to focus once the change has rendered. */
  const focusNext = useRef<string | null>(null);
  useEffect(() => {
    if (!focusNext.current) return;
    document.getElementById(focusNext.current)?.focus();
    focusNext.current = null;
  });

  const listErrors = errors.filter((error) => error.field === list.key || error.field.startsWith(`${list.key}.`));
  const errorFor = (marker: string) => errors.find((error) => error.field === marker)?.message;
  const changed = !sameListItems(items, list.default);
  const full = items.length >= PAGE_LIST_MAX;
  /** Long text (paragraphs, card text) gets a taller box; decided from the built-in items so it never switches while typing. */
  const multiline = (sub: string) => list.default.some((item) => itemText(item, sub).length > 60);

  const change = (next: PageListItem[], focusId: string, said: string) => {
    focusNext.current = focusId;
    setAnnouncement(said);
    onChange(next);
  };
  const move = (from: number, to: number) => {
    // Keep focus on the same direction's button while it can still be used, so an item can be moved several places.
    const direction = to < from ? "up" : "down";
    const usable = direction === "up" ? to > 0 : to < items.length - 1;
    change(moved(items, from, to), `${id}-${usable ? direction : direction === "up" ? "down" : "up"}-${to}`, `Item ${from + 1} moved to position ${to + 1} of ${items.length}.`);
  };
  const remove = (index: number) => {
    const left = items.length - 1;
    change(items.filter((_, at) => at !== index), left ? `${id}-remove-${Math.min(index, left - 1)}` : `${id}-add`, `Item ${index + 1} removed. ${left === 1 ? "1 item" : `${left} items`} left.`);
  };
  const add = () => change([...items, blankItem(list)], inputId(itemErrorKey(list.key, items.length, list.itemKeys[0])), `Item ${items.length + 1} added. Type its text.`);

  return (
    // Open whenever something in the list needs fixing, so error links can reach its inputs.
    <details className="page-text-list" id={id} open={open || listErrors.length > 0} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{list.group} · {list.label} <span className="home-hint">({items.length === 1 ? "1 item" : `${items.length} items`}{changed ? ", changed" : ""})</span></summary>
      {errorFor(list.key) ? <p className="home-error">{errorFor(list.key)}</p> : null}
      <ol>
        {items.map((item, index) => {
          const rowError = plain ? undefined : errorFor(itemErrorKey(list.key, index));
          return (
            // Items have no identity beyond their position, so position is the key.
            <li key={index} id={plain ? undefined : inputId(itemErrorKey(list.key, index))}>
              {list.itemKeys.map((sub) => {
                const marker = itemErrorKey(list.key, index, sub);
                return (
                  <TextField key={sub} field={{ key: marker, group: list.group, label: plain ? `Item ${index + 1}` : `Item ${index + 1} · ${itemFieldLabel(sub)}`, default: "" }}
                    value={itemText(item, sub)} error={errorFor(marker)} multiline={multiline(sub)} showBuiltIn={false} onChange={(value) => onItemText(index, sub, value)} />
                );
              })}
              {rowError ? <p className="home-error">{rowError}</p> : null}
              <div className="page-text-item-actions">
                <button type="button" className="home-remove" id={`${id}-up-${index}`} disabled={index === 0} aria-label={`Move item ${index + 1} up`} title="Move up" onClick={() => move(index, index - 1)}>↑</button>
                <button type="button" className="home-remove" id={`${id}-down-${index}`} disabled={index === items.length - 1} aria-label={`Move item ${index + 1} down`} title="Move down" onClick={() => move(index, index + 1)}>↓</button>
                <button type="button" className="home-remove" id={`${id}-remove-${index}`} aria-label={`Remove item ${index + 1}`} title="Remove" onClick={() => remove(index)}>×</button>
              </div>
            </li>
          );
        })}
      </ol>
      <div className="page-text-item-actions">
        <button type="button" className="home-remove" id={`${id}-add`} disabled={full} onClick={add}>+ Add item</button>
        {changed ? <button type="button" className="home-remove" onClick={() => change(list.default, `${id}-add`, "List reset to the built-in items.")}>Reset list</button> : null}
      </div>
      {full ? <p className="home-hint">A list can have at most {PAGE_LIST_MAX} items.</p> : null}
      <p className="page-text-announce" role="status">{announcement}</p>
    </details>
  );
}

/**
 * One labelled text input in the side panel, with any error. Fields also show
 * their built-in text and a reset once changed; list items (`showBuiltIn`
 * false) do not, since the list resets as a whole.
 *
 * @param multiline Use a taller box; defaults to whether the built-in text is long.
 */
function TextField({ field, value, error, onChange, multiline = field.default.length > 60, showBuiltIn = true }: {
  field: PageField;
  value: string;
  error?: string;
  onChange: (value: string) => void;
  multiline?: boolean;
  showBuiltIn?: boolean;
}) {
  const id = inputId(field.key);
  const changed = showBuiltIn && value !== field.default;
  const describedBy = [changed ? `${id}-default` : "", error ? `${id}-error` : ""].filter(Boolean).join(" ") || undefined;
  const common = { id, value, maxLength: PAGE_TEXT_MAX + 20, "aria-invalid": error ? true : undefined, "aria-describedby": describedBy };
  return (
    <div className="home-field">
      <label htmlFor={id}>{field.label}</label>
      {multiline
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
