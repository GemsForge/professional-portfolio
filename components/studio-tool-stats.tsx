"use client";

import { useStudioStats } from "@/hooks/use-studio-stats";
import type { StudioStats } from "@/lib/studio-stats";

/**
 * Live status line for one available tool card on the studio home, such as
 * "2 drafts waiting to publish · 14 live". Empty until the owner APIs answer;
 * announced politely so it does not interrupt.
 */
export function StudioToolStats({ toolId }: { /** Tool id from lib/studio-tools.ts. */ toolId: keyof StudioStats }) {
  const line = useStudioStats()[toolId];
  return <p className="studio-stats" aria-live="polite">{line ?? ""}</p>;
}
