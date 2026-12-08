import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { KnowledgeDirectory, type KnowledgeModule } from "@/components/knowledge-directory";
import { KnowledgeReader } from "@/components/knowledge-reader";
import { StudioShell } from "@/components/studio-workspace";
import "@/app/knowledge/knowledge.css";
import "../../studio.css";

export const metadata: Metadata = {
  title: "Dev Wiki library · GemsForge Studio",
  robots: { index: false, follow: false },
};

/**
 * Renders one owner-only library module in the GemsForge Studio frame (#235)
 * after the worker verifies the owner identity; `read` opens the handbook
 * reader in the same frame.
 */
export default async function KnowledgeModulePage({
  params,
  searchParams,
}: {
  params: Promise<{ module: string }>;
  searchParams: Promise<{ folder?: string; id?: string }>;
}) {
  const [{ module }, { folder, id }] = await Promise.all([params, searchParams]);
  if (module === "read") {
    if (!id) notFound();
    return (
      <StudioShell activeId="dev-wiki">
        <KnowledgeReader id={id} />
      </StudioShell>
    );
  }
  if (!(["handbooks", "governance", "delivery", "assets"] as string[]).includes(module)) notFound();

  return (
    <StudioShell activeId="dev-wiki">
      <KnowledgeDirectory
        key={`${module}:${folder ?? "all-folders"}`}
        initialModule={module as KnowledgeModule}
        initialFolder={folder}
      />
    </StudioShell>
  );
}
