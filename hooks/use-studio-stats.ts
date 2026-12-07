"use client";

import { useEffect, useState } from "react";
import {
  studioNextActions,
  summarizeStudioStats,
  type AttachmentSummaryInput,
  type ReferenceSummaryInput,
  type StudioNextActions,
  type StudioStats,
} from "@/lib/studio-stats";
import { ASSETS_MANAGER_PATH } from "@/lib/studio-routes";

type StudioLists = [AttachmentSummaryInput[] | null, ReferenceSummaryInput[] | null];

/** One request pair per page load, shared by every card and the attention list. */
let pending: Promise<StudioLists> | null = null;

async function readList<T>(url: string, key: string): Promise<T[] | null> {
  try {
    const response = await fetch(url, { headers: { Accept: "application/json" }, cache: "no-store" });
    if (!response.ok) return null;
    const data = (await response.json()) as Record<string, unknown>;
    return Array.isArray(data[key]) ? (data[key] as T[]) : null;
  } catch {
    return null;
  }
}

function loadStudioLists() {
  pending ??= Promise.all([
    readList<AttachmentSummaryInput>("/api/media?admin=1", "attachments"),
    readList<ReferenceSummaryInput>("/api/knowledge", "resources"),
  ]);
  return pending;
}

/** Subscribes to the shared owner API lists; `null` until they load. */
function useStudioLists(): StudioLists | null {
  const [lists, setLists] = useState<StudioLists | null>(null);
  useEffect(() => {
    let active = true;
    void loadStudioLists().then((next) => { if (active) setLists(next); });
    return () => { active = false; };
  }, []);
  return lists;
}

/**
 * Loads the studio home's read-only tool status lines from the owner APIs.
 * Returns an empty object until loaded, or when an API is unavailable, so the
 * cards never show a wrong count.
 */
export function useStudioStats(): StudioStats {
  const lists = useStudioLists();
  return lists ? summarizeStudioStats(...lists) : {};
}

/** The studio home's attention list; `loading` until the owner APIs answer. */
export function useStudioNextActions(): StudioNextActions | { status: "loading" } {
  const lists = useStudioLists();
  if (!lists) return { status: "loading" };
  return studioNextActions(...lists, {
    assets: ASSETS_MANAGER_PATH,
    wikiUploader: `${ASSETS_MANAGER_PATH}?step=wiki-uploader`,
  });
}
