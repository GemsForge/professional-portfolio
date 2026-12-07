import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PlannedStudioToolPage } from "@/components/studio-workspace";
import { plannedStudioTool } from "@/lib/studio-tools";
import "../studio.css";

export const metadata: Metadata = {
  title: "Templates (planned) · GemsForge studio",
  robots: { index: false, follow: false },
};

/** Owner-gated placeholder for the planned Templates tool; it renders no editor and calls no API. */
export default function TemplatesPlannedPage() {
  const tool = plannedStudioTool("templates");
  if (!tool) notFound();
  return <PlannedStudioToolPage tool={tool} />;
}
