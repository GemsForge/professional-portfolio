import type { Metadata } from "next";
import { KnowledgeDirectory } from "@/components/knowledge-directory";
import { StudioShell } from "@/components/studio-workspace";
import "@/app/knowledge/knowledge.css";
import "../studio.css";

export const metadata: Metadata = {
  title: "Dev Wiki library · GemsForge Studio",
  robots: { index: false, follow: false },
};

/** Renders the owner-only Developer Wiki directory in the GemsForge Studio frame (#235) after the worker's identity gate. */
export default async function KnowledgePage({ searchParams }: { searchParams: Promise<{ folder?: string }> }) {
  const { folder } = await searchParams;
  return (
    <StudioShell activeId="dev-wiki">
      <KnowledgeDirectory key={folder ?? "all-folders"} initialFolder={folder} />
    </StudioShell>
  );
}
