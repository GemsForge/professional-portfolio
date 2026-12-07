import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PlannedStudioToolPage } from "@/components/studio-workspace";
import { plannedStudioTool } from "@/lib/studio-tools";
import "../studio.css";

export const metadata: Metadata = {
  title: "Site content (planned) · GemsForge studio",
  robots: { index: false, follow: false },
};

/** Owner-gated placeholder for the planned Site content tool; it renders no editor and calls no API. */
export default function SiteContentPlannedPage() {
  const tool = plannedStudioTool("site-content");
  if (!tool) notFound();
  return <PlannedStudioToolPage tool={tool} />;
}
