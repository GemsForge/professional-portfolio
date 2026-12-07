"use client";

import { useCallback, useEffect, useState } from "react";
import {
  DEFAULT_HOMEPAGE_CONTENT,
  SITE_CONTENT_API,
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
  name: string;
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
export type EditorStatus = "loading" | "ready" | "saving" | "publishing" | "restoring" | "uploading" | "error";

const JSON_HEADERS = { Accept: "application/json", "Content-Type": "application/json" };

/** Reads a JSON response, turning API errors into a message and field errors. */
async function readResponse<T>(response: Response): Promise<{ data?: T; error?: string; errors?: HomepageFieldError[] }> {
  const body = await response.json().catch(() => ({})) as T & { error?: string; errors?: HomepageFieldError[] };
  if (response.ok) return { data: body };
  return { error: body.error || "Something went wrong. Please try again.", errors: body.errors };
}

/** Saved homepage state plus media library images (`null` when the library could not be read). */
interface EditorState {
  data?: { draft: HomepageDraft | null; published: HomepageVersion | null; versions: HomepageHistoryItem[] };
  images?: LibraryImage[] | null;
  error?: string;
}

/** Media library images; returns null when the library cannot be read. */
async function fetchImages(): Promise<LibraryImage[] | null> {
  try {
    const response = await fetch("/api/media?admin=1", { headers: { Accept: "application/json" }, cache: "no-store" });
    return (await readResponse<{ images: LibraryImage[] }>(response)).data?.images ?? null;
  } catch {
    return null;
  }
}

/** Reads the draft, published version, history, and media library in parallel. */
async function fetchEditorState(): Promise<EditorState> {
  const [response, images] = await Promise.all([
    fetch(SITE_CONTENT_API, { headers: { Accept: "application/json" }, cache: "no-store" }),
    fetchImages(),
  ]);
  const { data, error } = await readResponse<NonNullable<EditorState["data"]>>(response);
  return { data, error, images };
}

/**
 * State and actions for the homepage editor (#158).
 *
 * Keeps the working copy of the fields, the last saved draft, the published
 * version, its history, and the media library images. Every action validates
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
  const [errors, setErrors] = useState<HomepageFieldError[]>([]);
  const [status, setStatus] = useState<EditorStatus>("loading");
  const [message, setMessage] = useState("");
  /** Bumped after each save, publish, or restore so the preview frame reloads. */
  const [previewKey, setPreviewKey] = useState(0);

  /** Applies a fetched editor state; the first call ends the initial "loading" status, later calls refresh in place. */
  const apply = useCallback((state: EditorState) => {
    if (!state.data) {
      setStatus("error");
      setMessage(state.error ?? "Could not load the homepage content.");
      return;
    }
    setDraft(state.data.draft);
    setPublished(state.data.published);
    setVersions(state.data.versions);
    setContent(state.data.draft?.content ?? state.data.published?.content ?? DEFAULT_HOMEPAGE_CONTENT);
    setImages(state.images ?? []);
    if (!state.images) setMessage("The media library could not be loaded. You can still edit text.");
    setStatus("ready");
  }, []);

  const load = useCallback(async () => apply(await fetchEditorState()), [apply]);
  const loadImages = useCallback(async () => setImages((await fetchImages()) ?? []), []);

  useEffect(() => {
    let active = true;
    fetchEditorState().then((state) => { if (active) apply(state); }, () => { if (active) apply({ error: "Could not load the homepage content." }); });
    return () => { active = false; };
  }, [apply]);

  /** True when the working copy differs from the saved draft (or the published version when no draft exists). */
  const baseline = draft?.content ?? published?.content ?? DEFAULT_HOMEPAGE_CONTENT;
  const dirty = JSON.stringify(content) !== JSON.stringify(baseline);

  const fail = (error?: string, fieldErrors?: HomepageFieldError[]) => {
    setErrors(fieldErrors ?? []);
    setMessage(error ?? "Something went wrong. Please try again.");
    setStatus("ready");
  };

  /** Validates locally, then saves the working copy as the private draft. Returns true on success. */
  const saveDraft = async () => {
    const local = validateHomepageContent(content);
    if (!local.ok) {
      fail("Fix the highlighted fields and try again.", local.errors);
      return false;
    }
    setStatus("saving");
    const response = await fetch(SITE_CONTENT_API, { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ content: local.content }) });
    const { data, error, errors: fieldErrors } = await readResponse<{ draft: HomepageDraft }>(response);
    if (!data) {
      fail(error, fieldErrors);
      return false;
    }
    setDraft(data.draft);
    setContent(data.draft.content);
    setErrors([]);
    setPreviewKey((key) => key + 1);
    setMessage("Draft saved. Visitors still see the published homepage.");
    setStatus("ready");
    return true;
  };

  /** Saves any unsaved changes, then publishes the draft to visitors. */
  const publishDraft = async () => {
    if ((dirty || !draft) && !(await saveDraft())) return;
    setStatus("publishing");
    const response = await fetch(`${SITE_CONTENT_API}/publish`, { method: "POST", headers: JSON_HEADERS });
    const { data, error, errors: fieldErrors } = await readResponse<{ published: HomepageVersion }>(response);
    if (!data) return fail(error, fieldErrors);
    setErrors([]);
    setMessage("Published. Visitors now see this homepage.");
    await load();
    setPreviewKey((key) => key + 1);
  };

  /** Publishes an earlier version again and loads it into the editor. */
  const restoreVersion = async (versionId: string) => {
    setStatus("restoring");
    const response = await fetch(`${SITE_CONTENT_API}/restore`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ versionId }) });
    const { data, error, errors: fieldErrors } = await readResponse<{ published: HomepageVersion }>(response);
    if (!data) return fail(error, fieldErrors);
    setErrors([]);
    setMessage("Restored and published. Visitors now see that version.");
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
    const response = await fetch("/api/media", { method: "POST", body: form });
    const { data, error } = await readResponse<{ attachment: LibraryImage & { kind: string } }>(response);
    if (!data) return fail(error);
    if (data.attachment.kind !== "image") return fail("Upload a PNG, JPEG, or WebP image for the profile photo.");
    setContent((current) => ({ ...current, avatar: { ...current.avatar, src: data.attachment.url } }));
    setErrors([]);
    setMessage("Image uploaded and selected. Save the draft to preview it.");
    setStatus("ready");
    await loadImages();
  };

  return {
    content, setContent, draft, published, versions, images, errors, status, message, previewKey, dirty,
    saveDraft, publishDraft, restoreVersion, uploadImage,
  };
}
