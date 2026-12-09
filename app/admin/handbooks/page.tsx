import type { Metadata } from "next";
import { KnowledgeDirectory } from "@/components/knowledge-directory";
import { StudioShell } from "@/components/studio-workspace";
import "@/app/knowledge/knowledge.css";
import "../studio.css";

export const metadata: Metadata = {
  title: "Handbooks · GemsForge Studio",
  robots: { index: false, follow: false },
};

/** Keeps the established owner handbook tools available at the requested admin route, in the GemsForge Studio frame (#235). */
export default function AdminHandbooksPage() {
  return (
    <StudioShell activeId="dev-wiki">
      <KnowledgeDirectory initialModule="handbooks" />
    </StudioShell>
  );
}
