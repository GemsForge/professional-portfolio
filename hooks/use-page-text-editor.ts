"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { requestJson } from "@/lib/homepage-content";
import {
  PAGE_CONTENT_API,
  PAGE_LIST_MAX,
  cardArrangement,
  fieldText,
  imageValue,
  itemText,
  listItems,
  sameArrangement,
  sameImage,
  sameListItems,
  samePageValues,
  validatePageValues,
  type EditablePage,
  type PageCardArrangement,
  type PageDraft,
  type PageFieldError,
  type PageImageValue,
  type PageList,
  type PageListItem,
  type PageValues,
  type PageVersion,
} from "@/lib/page-content";

/** One row of a page's publish history. */
export interface PageHistoryItem {
  versionId: string;
  publishedAt: string;
  restoredFrom?: string;
}

/** What the editor is doing; drives button states and the status message. */
export type PageEditorStatus = "loading" | "ready" | "saving" | "publishing" | "restoring" | "removing" | "error";

/** Set on a page created in Studio (#258); such a page is online only while a version is published. */
export interface CreatedPage {
  route: string;
  layout: string;
  name: string;
  createdAt: string;
  /** Route of the index page that shows its card while it is published; null for a layout with no index. */
  index?: string | null;
}

const JSON_HEADERS = { Accept: "application/json", "Content-Type": "application/json" };

/** API URL for one page, with an optional action such as `publish`. */
export function pageApi(route: string, action = "", query = "") {
  return `${PAGE_CONTENT_API}${action ? `/${action}` : ""}?route=${encodeURIComponent(route)}${query}`;
}

/** The editor's view of one page from `GET ?route=`. */
type PageState = Awaited<ReturnType<typeof fetchPageState>>;

/** Loads a page's fields, draft, published version, and history. Never throws. */
function fetchPageState(route: string) {
  return requestJson<{ page: EditablePage; draft: PageDraft | null; published: PageVersion | null; versions: PageHistoryItem[]; created?: CreatedPage | null }>(
    pageApi(route), { headers: { Accept: "application/json" }, cache: "no-store" });
}

/** True for a list of plain strings rather than cards. */
export const isPlainList = (list: PageList) => list.itemKeys.length === 1 && list.itemKeys[0] === "";

/** A new, blank item for `list`; the owner fills it in before saving. */
export function blankItem(list: PageList): PageListItem {
  return isPlainList(list) ? "" : Object.fromEntries(list.itemKeys.map((sub) => [sub, ""]));
}

/**
 * `items` in the list's own shape, so the editor can show and flag a stored
 * item that no longer fits (the server passes invalid drafts through for that).
 */
function shapedItems(list: PageList, items: readonly unknown[]): PageListItem[] {
  const text = (value: unknown) => (typeof value === "string" ? value : value == null ? "" : String(value));
  return items.map((item) => {
    if (isPlainList(list)) return text(item);
    const record = item && typeof item === "object" ? item as Record<string, unknown> : {};
    return Object.fromEntries(list.itemKeys.map((sub) => [sub, text(record[sub])]));
  });
}

/** Every field's text, list's items, and card set's arrangement: the stored edit where there is one, otherwise the built-in default. */
function textFor(page: EditablePage, values: PageValues): PageValues {
  return Object.fromEntries([
    ...page.fields.map((field) => [field.key, fieldText(field, values)]),
    ...page.lists.map((list) => [list.key, shapedItems(list, listItems(list, values))]),
    ...[...(page.cardSets ?? []), ...(page.sectionSets ?? [])].map((set) => [set.key, cardArrangement(set, values)]),
    // An image slot with nothing chosen and no image of its own (a drawing) has no entry.
    ...(page.images ?? []).flatMap((image) => { const value = imageValue(image, values); return value ? [[image.key, value]] : []; }),
  ]);
}

/** Only the text, lists, and card arrangements that differ from the built-in defaults, as the server stores them. */
function editsIn(page: EditablePage, text: PageValues): PageValues {
  return Object.fromEntries([
    ...page.fields.filter((field) => fieldText(field, text) !== field.default).map((field) => [field.key, fieldText(field, text)]),
    ...page.lists.filter((list) => !sameListItems(listItems(list, text), list.default)).map((list) => [list.key, listItems(list, text)]),
    // Card sets and section sets are both stored as an arrangement, and only when it differs from the built-in one.
    ...[...(page.cardSets ?? []), ...(page.sectionSets ?? [])].filter((set) => !sameArrangement(cardArrangement(set, text), cardArrangement(set, {}))).map((set) => [set.key, cardArrangement(set, text)]),
    ...(page.images ?? []).filter((image) => !sameImage(imageValue(image, text), image.default)).map((image) => [image.key, imageValue(image, text)]),
  ]);
}

/** A published image in the owner's media library, as the image picker lists it. */
export interface LibraryImage {
  id: string;
  /** `/api/media/<id>`: the only kind of address a chosen image may have. */
  url: string;
  alt: string;
  published: boolean;
}

/**
 * State and actions for one page's text editor (#257, #258).
 *
 * `text` is the single source of truth for the working text and list items
 * (a string per field key, an item array per list key, an arrangement per
 * card-set key); the
 * click-to-edit preview writes into it and mirrors it back, so the preview
 * never needs reloading after a save, publish, restore, or discard.
 *
 * Keeps the working text of every field, the last saved draft, the published
 * version, and its history for `route`. Requests go through `requestJson`,
 * which never throws, so a failed request always ends with a message and the
 * buttons enabled again. Saving validates with the same rules as the server
 * first (lib/page-content.ts), then calls the owner-only API in
 * lib/page-content-server.ts; server errors replace the field errors.
 *
 * @param route Editable page route, e.g. `/about/`. Remount the editor (via `key`) to switch pages.
 */
export function usePageTextEditor(route: string) {
  const [page, setPage] = useState<EditablePage | null>(null);
  const [text, setText] = useState<PageValues>({});
  const [draft, setDraft] = useState<PageDraft | null>(null);
  const [published, setPublished] = useState<PageVersion | null>(null);
  const [versions, setVersions] = useState<PageHistoryItem[]>([]);
  const [created, setCreated] = useState<CreatedPage | null>(null);
  /** Published media library images for the image picker; null if the library could not be read, undefined until asked for. */
  const [library, setLibrary] = useState<LibraryImage[] | null | undefined>(undefined);
  const [status, setStatus] = useState<PageEditorStatus>("loading");
  const [message, setMessage] = useState("Loading this page's text…");
  const [errors, setErrors] = useState<PageFieldError[]>([]);

  /** Puts a loaded page state into the editor, or shows why it could not load. */
  const apply = useCallback(({ data, error }: PageState) => {
    if (!data) {
      setStatus("error");
      setMessage(error ?? "Could not load this page's text.");
      return;
    }
    setPage(data.page);
    setDraft(data.draft);
    setPublished(data.published);
    setVersions(data.versions);
    setCreated(data.created ?? null);
    setText(textFor(data.page, data.draft?.values ?? data.published?.values ?? {}));
    setErrors([]);
    setStatus("ready");
    setMessage("");
  }, []);

  /** Reloads after publish or restore, which already show the editor as busy. */
  const load = useCallback(async () => apply(await fetchPageState(route)), [apply, route]);

  // Load once per page; the editor is keyed by route, so switching pages remounts it.
  useEffect(() => {
    let active = true;
    void fetchPageState(route).then((state) => { if (active) apply(state); });
    return () => { active = false; };
  }, [apply, route]);

  /** Text the saved draft (or, with none, the live page) holds. */
  const baseline = useMemo(() => draft?.values ?? published?.values ?? {}, [draft, published]);
  const dirty = !!page && !samePageValues(editsIn(page, text), baseline);
  /** Something would change for visitors: unsaved edits, or a saved draft that differs from the live page. */
  const publishable = dirty || (!!draft && !samePageValues(draft.values, published?.values ?? {}));
  const busy = status !== "ready";

  const update = useCallback((key: string, value: string) => setText((current) => ({ ...current, [key]: value })), []);

  /** Replaces a list's items (add, remove, reorder, reset), up to `PAGE_LIST_MAX`. */
  const updateList = useCallback((key: string, items: PageListItem[]) => {
    setText((current) => (items.length > PAGE_LIST_MAX ? current : { ...current, [key]: items }));
  }, []);

  /** Chooses an image for an image slot; null goes back to what the layout shows on its own. */
  const updateImage = useCallback((key: string, value: PageImageValue | null) => setText((current) => {
    if (value) return { ...current, [key]: value };
    const rest = { ...current };
    delete rest[key];
    return rest;
  }), []);

  // The media library is read only for a page that has images to choose. Drafts there are left out:
  // an image must be published in Project assets before a page can show it to visitors.
  const hasImages = !!page?.images?.length;
  useEffect(() => {
    if (!hasImages) return;
    let active = true;
    void requestJson<{ images: LibraryImage[] }>("/api/media?admin=1", { headers: { Accept: "application/json" }, cache: "no-store" }).then(({ data }) => {
      if (active) setLibrary(data ? data.images.filter((image) => image.published) : null);
    });
    return () => { active = false; };
  }, [hasImages]);

  /** Replaces a card set's or section set's arrangement (reorder, hide, show, reset). */
  const updateCards = useCallback((key: string, arrangement: PageCardArrangement) => setText((current) => ({ ...current, [key]: arrangement })), []);

  /** Sets one item's text; `sub` is the card field, or "" in a list of plain strings. */
  const updateItem = useCallback((key: string, index: number, sub: string, value: string) => {
    setText((current) => {
      const items = current[key];
      if (!Array.isArray(items) || index >= items.length || itemText(items[index], sub) === value) return current;
      const item = items[index];
      const changed = typeof item === "string" ? value : { ...item, [sub]: value };
      return { ...current, [key]: items.map((other, at) => (at === index ? changed : other)) };
    });
  }, []);

  /** Saves the working text as the private draft; returns the saved draft, or null after showing why not. */
  const save = useCallback(async (): Promise<PageDraft | null> => {
    if (!page) return null;
    // Only edited text is checked and sent: built-in text is valid by definition, and a
    // long or unusual default must never block saving a different field.
    const checked = validatePageValues(editsIn(page, text), page);
    if (!checked.ok) {
      setErrors(checked.errors);
      setMessage("Fix the highlighted fields and try again.");
      return null;
    }
    setStatus("saving");
    const result = await requestJson<{ draft: PageDraft }>(pageApi(route), {
      method: "PUT",
      headers: JSON_HEADERS,
      body: JSON.stringify({ values: checked.values, baseSavedAt: draft?.savedAt ?? null }),
    });
    setStatus("ready");
    if (!result.data) {
      setErrors(result.errors ?? []);
      setMessage(result.error ?? "Could not save the draft.");
      return null;
    }
    setDraft(result.data.draft);
    setErrors([]);
    setMessage("Draft saved. Visitors still see the published page until you publish.");
    return result.data.draft;
  }, [draft, page, route, text]);

  /** Saves unsaved edits first, then publishes the draft. */
  const publish = useCallback(async () => {
    const saved = dirty || !draft ? await save() : draft;
    if (!saved) return;
    setStatus("publishing");
    const result = await requestJson<{ published: PageVersion; unchanged?: boolean; warning?: string }>(pageApi(route, "publish"), {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ savedAt: saved.savedAt }),
    });
    if (!result.data) {
      setStatus("ready");
      setErrors(result.errors ?? []);
      setMessage(result.error ?? "Could not publish.");
      return;
    }
    await load();
    // A warning means the page is online but a follow-up step (listing a created page) did not finish.
    setMessage(result.data.warning ?? (result.data.unchanged ? "That text is already live. Nothing new was published." : "Published. Visitors now see this text."));
  }, [dirty, draft, load, route, save]);

  /** Publishes or resets one group while leaving other saved draft edits private. */
  const publishComponent = useCallback(async (group: string, mode: "publish" | "unpublish") => {
    const saved = mode === "publish" && (dirty || !draft) ? await save() : draft;
    if (mode === "publish" && !saved) return;
    setStatus("publishing");
    const result = await requestJson<{ published: PageVersion; warning?: string }>(pageApi(route, "component"), {
      method: "POST", headers: JSON_HEADERS,
      body: JSON.stringify({ group, mode, savedAt: saved?.savedAt, versionId: published?.versionId ?? null }),
    });
    if (!result.data) {
      setStatus("ready");
      setErrors(result.errors ?? []);
      setMessage(result.error ?? "Could not update this component.");
      return;
    }
    // Keep unsaved edits when resetting a live component.
    if (mode === "unpublish" && dirty) setPublished(result.data.published);
    else await load();
    setStatus("ready");
    setMessage(result.data.warning ?? (mode === "publish" ? "Component published." : "Component returned to built-in content."));
  }, [dirty, draft, load, published, route, save]);

  /** Publishes an earlier version again and makes it the draft. */
  const restore = useCallback(async (versionId: string) => {
    setStatus("restoring");
    const result = await requestJson<{ warning?: string }>(pageApi(route, "restore"), {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ versionId, baseSavedAt: draft?.savedAt ?? null }),
    });
    if (!result.data) {
      setStatus("ready");
      setMessage(result.error ?? "Could not restore that version.");
      return;
    }
    await load();
    setMessage(result.data.warning ?? "Restored and published. Visitors now see that version.");
  }, [draft, load, route]);

  /** Takes a page created in Studio offline; its draft and history stay. */
  const unpublish = useCallback(async () => {
    setStatus("removing");
    const result = await requestJson<{ unpublished: boolean }>(pageApi(route, "unpublish"), {
      method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ versionId: published?.versionId }),
    });
    if (!result.data) {
      setStatus("ready");
      setMessage(result.error ?? "Could not unpublish this page.");
      return;
    }
    await load();
    setMessage(created ? "Unpublished. Visitors can no longer open this page. Your draft and history are kept." : "Unpublished. Visitors see the built-in page. Your draft and history are kept.");
  }, [load, route, published, created]);

  /** Deletes a page created in Studio with its draft and history; resolves true once it is gone. */
  const remove = useCallback(async (): Promise<boolean> => {
    setStatus("removing");
    const result = await requestJson<{ deleted: boolean }>(pageApi(route, "delete"), { method: "POST", headers: JSON_HEADERS });
    if (result.data) return true;
    setStatus("ready");
    setMessage(result.error ?? "Could not delete this page.");
    return false;
  }, [route]);

  /** Puts the working text back to the saved draft (or live text). */
  const discard = useCallback(() => {
    if (page) setText(textFor(page, baseline));
    setErrors([]);
  }, [baseline, page]);

  return { page, text, draft, published, versions, created, library, updateImage, unpublish, remove, status, message, errors, dirty, publishable, busy, update, updateList, updateItem, updateCards, save, publish, publishComponent, restore, discard, reload: load };
}
