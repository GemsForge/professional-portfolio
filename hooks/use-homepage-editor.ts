"use client";

import { useCallback, useEffect, useState } from "react";
import {
  DEFAULT_HOMEPAGE_CONTENT,
  MEDIA_IMAGE_PATTERN,
  SITE_CONTENT_API,
  hasUnpublishedChanges,
  requestJson,
  sameHomepageContent,
  validateHomepageContent,
  type HomepageContent,
  type HomepageDraft,
  type HomepageFieldError,
  type HomepageVersion,
} from "@/lib/homepage-content";

/** One row of the publish history the editor can restore. */
export interface HomepageHistoryItem {
  versionId: string;
  publishedAt: string;
  restoredFrom?: string;
}

/** An image from the owner media library that can be the profile photo. */
export interface LibraryImage {
  id: string;
  url: string;
  alt: string;
  project: string;
  published: boolean;
}

/** What the editor is doing; drives button states and the status message. */
export type EditorStatus = "loading" | "ready" | "saving" | "publishing" | "restoring" | "unpublishing" | "uploading" | "error";

const JSON_HEADERS = { Accept: "application/json", "Content-Type": "application/json" };
/** Media library folder whose draft images a homepage publish makes public (matches `lib/site-content-server.ts`). */
const HOMEPAGE_MEDIA_FOLDER = "homepage";

/** Saved homepage state plus media library images (`null` when the library could not be read). */
interface EditorState {
  data?: { draft: HomepageDraft | null; published: HomepageVersion | null; versions: HomepageHistoryItem[] };
  images?: LibraryImage[] | null;
  error?: string;
}

/** Media library images; returns null when the library cannot be read. */
async function fetchImages(): Promise<LibraryImage[] | null> {
  const { data } = await requestJson<{ images: LibraryImage[] }>("/api/media?admin=1", { headers: { Accept: "application/json" }, cache: "no-store" });
  return data?.images ?? null;
}

/** Reads the draft, published version, history, and media library in parallel; never throws. */
async function fetchEditorState(): Promise<EditorState> {
  const [{ data, error }, images] = await Promise.all([
    requestJson<NonNullable<EditorState["data"]>>(SITE_CONTENT_API, { headers: { Accept: "application/json" }, cache: "no-store" }),
    fetchImages(),
  ]);
  return { data, error, images };
}

/**
 * State and actions for the homepage editor (#158).
 *
 * Keeps the working copy of the fields, the last saved draft, the published
 * version, its history, and the media library images. Requests go through
 * `requestJson`, which never throws, so a failed request always ends with a
 * message and the buttons enabled again. Every action validates
 * with the same rules as the server first, then calls the owner-only API in
 * `lib/site-content-server.ts`; server errors replace the field errors so the
 * owner always sees the authoritative reason.
 */
export function useHomepageEditor() {
  const [content, setContent] = useState<HomepageContent>(DEFAULT_HOMEPAGE_CONTENT);
  const [draft, setDraft] = useState<HomepageDraft | null>(null);
  const [published, setPublished] = useState<HomepageVersion | null>(null);
  const [versions, setVersions] = useState<HomepageHistoryItem[]>([]);
  const [images, setImages] = useState<LibraryImage[]>([]);
  /** False while the media library could not be read, so photo visibility is unknown. */
  const [libraryLoaded, setLibraryLoaded] = useState(true);
  const [errors, setErrors] = useState<HomepageFieldError[]>([]);
  const [status, setStatus] = useState<EditorStatus>("loading");
  const [message, setMessage] = useState("");
  /** Bumped after each save, publish, or restore so the preview frame reloads. */
  const [previewKey, setPreviewKey] = useState(0);

  /** Applies a fetched editor state; the first call ends the initial "loading" status, later calls refresh in place. */
  const apply = useCallback((state: EditorState, initial = false) => {
    if (!state.data) {
      setMessage(state.error ?? "Could not load the homepage content.");
      // A failed first load blocks editing; a failed refresh keeps the current form usable.
      setStatus(initial ? "error" : "ready");
      return;
    }
    setDraft(state.data.draft);
    setPublished(state.data.published);
    setVersions(state.data.versions);
    setContent(state.data.draft?.content ?? state.data.published?.content ?? DEFAULT_HOMEPAGE_CONTENT);
    setImages(state.images ?? []);
    setLibraryLoaded(!!state.images);
    if (!state.images) setMessage("The media library could not be loaded. You can still edit text.");
    setStatus("ready");
  }, []);

  const load = useCallback(async () => apply(await fetchEditorState()), [apply]);
  /** Tries the first load again after it failed (for example, an expired sign-in or unavailable storage). */
  const retry = useCallback(async () => {
    setMessage("");
    setStatus("loading");
    apply(await fetchEditorState(), true);
  }, [apply]);
  const loadImages = useCallback(async () => {
    const fetched = await fetchImages();
    setImages(fetched ?? []);
    setLibraryLoaded(!!fetched);
  }, []);

  useEffect(() => {
    let active = true;
    fetchEditorState().then((state) => { if (active) apply(state, true); });
    return () => { active = false; };
  }, [apply]);

  /**
   * When the owner comes back to this tab, re-reads what visitors see and the
   * history, so Publish is not judged against a version another tab has since
   * replaced. Only `published` and `versions` change: the working copy and the
   * loaded draft stay as they are, so unsaved edits survive and the draft
   * conflict check still compares against the draft this tab started from.
   */
  useEffect(() => {
    if (status !== "ready") return;
    let active = true;
    const refreshLive = async () => {
      if (document.visibilityState !== "visible") return;
      const { data } = await requestJson<NonNullable<EditorState["data"]>>(SITE_CONTENT_API, { headers: { Accept: "application/json" }, cache: "no-store" });
      if (!active || !data) return;
      setPublished(data.published);
      setVersions(data.versions);
    };
    document.addEventListener("visibilitychange", refreshLive);
    window.addEventListener("focus", refreshLive);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", refreshLive);
      window.removeEventListener("focus", refreshLive);
    };
  }, [status]);

  /**
   * True when the working copy differs from the saved draft (or the published
   * version when no draft exists). Compared with `sameHomepageContent`, which
   * treats a missing `hiddenPosts` (saved before #93) as `[]`, matching
   * `describeRestoreLoss` and `hasUnpublishedChanges`.
   */
  const baseline = draft?.content ?? published?.content ?? DEFAULT_HOMEPAGE_CONTENT;
  const dirty = !sameHomepageContent(content, baseline);
  /**
   * The selected photo is a Homepage-folder image visitors cannot see (for
   * example, one unpublished in Project assets). Publishing makes it public
   * again, so the editor says so next to the Publish button.
   */
  const photoHidden = images.some((image) => !image.published && image.project === HOMEPAGE_MEDIA_FOLDER && image.url === content.avatar.src);
  /**
   * True when Publish has work to do; see hasUnpublishedChanges. An unpublished
   * photo counts only when it is in the Homepage folder: like the server's
   * `prepareAvatar`, publishing never makes a project-folder draft public, so
   * such a photo alone gives Publish nothing it could do.
   */
  /**
   * The media library could not be read and the photo is a library image, so
   * this tab cannot tell whether it is hidden. Publish stays available (the
   * server decides whether anything changed) and the editor warns that
   * publishing would make a hidden photo public again.
   */
  const photoUnknown = !libraryLoaded && MEDIA_IMAGE_PATTERN.test(content.avatar.src);
  const publishable = hasUnpublishedChanges({ dirty, draft, published, photoUnpublished: photoHidden || photoUnknown });

  const fail = (error?: string, fieldErrors?: HomepageFieldError[]) => {
    setErrors(fieldErrors ?? []);
    setMessage(error ?? "Something went wrong. Please try again.");
    setStatus("ready");
  };

  /**
   * Validates locally, then saves the working copy as the private draft.
   * Sends the savedAt of the draft this editor loaded, so the server refuses
   * (409) to overwrite a draft saved in another tab or window.
   *
   * @returns The saved draft, or null when the save failed.
   */
  const saveDraft = async (): Promise<HomepageDraft | null> => {
    const local = validateHomepageContent(content);
    if (!local.ok) {
      fail("Fix the highlighted fields and try again.", local.errors);
      return null;
    }
    setStatus("saving");
    const { data, error, errors: fieldErrors } = await requestJson<{ draft: HomepageDraft }>(SITE_CONTENT_API, {
      method: "PUT",
      headers: JSON_HEADERS,
      body: JSON.stringify({ content: local.content, baseSavedAt: draft?.savedAt ?? null }),
    });
    if (!data) {
      fail(error, fieldErrors);
      return null;
    }
    setDraft(data.draft);
    setContent(data.draft.content);
    setErrors([]);
    setPreviewKey((key) => key + 1);
    setMessage("Draft saved. Visitors still see the published homepage.");
    setStatus("ready");
    return data.draft;
  };

  /**
   * Saves any unsaved changes, then publishes that exact draft to visitors.
   * Does nothing when the draft already matches the live page.
   */
  const publishDraft = async () => {
    if (!publishable) {
      setMessage("Nothing new to publish. The draft already matches the live homepage.");
      return;
    }
    const current = dirty || !draft ? await saveDraft() : draft;
    if (!current) return;
    setStatus("publishing");
    const { data, error, errors: fieldErrors } = await requestJson<{ published: HomepageVersion; unchanged?: boolean }>(`${SITE_CONTENT_API}/publish`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ savedAt: current.savedAt }),
    });
    if (!data) return fail(error, fieldErrors);
    setErrors([]);
    setMessage(data.unchanged ? "Nothing new to publish. The draft already matches the live homepage." : "Published. Visitors now see this homepage.");
    await load();
    setPreviewKey((key) => key + 1);
  };

  /** Restores the built-in homepage while preserving the saved draft and history. */
  const unpublish = async () => {
    if (!published) return;
    setStatus("unpublishing");
    const { data, error } = await requestJson<{ unpublished: boolean }>(`${SITE_CONTENT_API}/unpublish`, {
      method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ versionId: published.versionId }),
    });
    if (!data) { setStatus("ready"); setMessage(error ?? "Could not unpublish the homepage changes."); return; }
    await load();
    setStatus("ready");
    setMessage("Unpublished. Visitors see the built-in homepage. Draft and history are kept.");
    setPreviewKey((key) => key + 1);
  };

  /**
   * Publishes an earlier version again and loads it into the editor. Sends the
   * savedAt of the loaded draft, so the server refuses (409) to replace a draft
   * saved in another tab or window that the owner never saw. If such a draft is
   * saved while the restore runs, the version is still published but the newer
   * draft is kept (`draftChanged`); the server's warning is shown and the editor
   * reloads to that draft.
   */
  const restoreVersion = async (versionId: string) => {
    setStatus("restoring");
    const { data, error, errors: fieldErrors } = await requestJson<{ published: HomepageVersion; draftChanged?: boolean; warning?: string }>(`${SITE_CONTENT_API}/restore`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ versionId, baseSavedAt: draft?.savedAt ?? null }),
    });
    if (!data) return fail(error, fieldErrors);
    setErrors([]);
    setMessage(data.draftChanged
      ? data.warning ?? "Restored and published, but the draft changed in another tab or window, so that newer draft was kept."
      : "Restored and published. Visitors now see that version.");
    await load();
    setPreviewKey((key) => key + 1);
  };

  /**
   * Uploads an image into the media library's Homepage folder as a private
   * draft and selects it as the profile photo. It becomes public only when a
   * homepage version that uses it is published.
   */
  const uploadImage = async (file: File) => {
    const alt = content.avatar.alt.trim();
    if (!alt) return fail("Add alt text for the profile photo before uploading.", [{ field: "avatar.alt", message: "Profile photo alt text is required." }]);
    setStatus("uploading");
    const form = new FormData();
    form.set("project", "homepage");
    form.set("alt", alt);
    form.set("caption", "Homepage profile photo");
    form.set("file", file);
    const { data, error } = await requestJson<{ attachment: LibraryImage & { kind: string } }>("/api/media", { method: "POST", body: form });
    if (!data) return fail(error);
    if (data.attachment.kind !== "image") return fail("Upload a PNG, JPEG, or WebP image for the profile photo.");
    setContent((current) => ({ ...current, avatar: { ...current.avatar, src: data.attachment.url } }));
    setErrors([]);
    setMessage("Image uploaded and selected. Save the draft to preview it.");
    setStatus("ready");
    await loadImages();
  };

  return {
    content, setContent, draft, published, versions, images, errors, status, message, previewKey, dirty, publishable, photoHidden, photoUnknown,
    saveDraft, publishDraft, unpublish, restoreVersion, uploadImage, retry,
  };
}
