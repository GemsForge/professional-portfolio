"use client";

import { useEffect, useState } from "react";
import { summarizeStudioStats, type StudioStats } from "@/lib/studio-stats";

/** One request pair per page load, shared by every card that asks. */
let pending: Promise<StudioStats> | null = null;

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

function loadStudioStats() {
  pending ??= Promise.all([
    readList<{ published: boolean }>("/api/media?admin=1", "attachments"),
    readList<{ published?: boolean }>("/api/knowledge", "resources"),
  ]).then(([attachments, references]) => summarizeStudioStats(attachments, references));
  return pending;
}

/**
 * Loads the studio home's read-only tool status lines from the owner APIs.
 * Returns an empty object until loaded, or when an API is unavailable, so the
 * cards never show a wrong count.
 */
export function useStudioStats(): StudioStats {
  const [stats, setStats] = useState<StudioStats>({});
  useEffect(() => {
    let active = true;
    void loadStudioStats().then((next) => { if (active) setStats(next); });
    return () => { active = false; };
  }, []);
  return stats;
}
