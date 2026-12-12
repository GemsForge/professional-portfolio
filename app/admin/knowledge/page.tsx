import type { Metadata } from "next";
import { KnowledgeDirectory } from "@/components/knowledge-directory";
import { StudioShell } from "@/components/studio-workspace";
import "@/app/knowledge/knowledge.css";
import "../studio.css";

export const metadata: Metadata = {
  title: "Dev Wiki library · GemsForge Studio",
  robots: { index: false, follow: false },
};

/** Renders the owner-only Developer Wiki directory in the GemsForge Studio frame (#235) after the worker's identity gate. Folder-scoped uploads live in the Studio's Wiki uploader step (#285). */
export default function KnowledgePage() {
  return (
    <StudioShell activeId="dev-wiki">
      <KnowledgeDirectory />
    </StudioShell>
  );
}
