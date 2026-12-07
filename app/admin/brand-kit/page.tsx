import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PlannedStudioToolPage } from "@/components/studio-workspace";
import { plannedStudioTool } from "@/lib/studio-tools";
import "../studio.css";

export const metadata: Metadata = {
  title: "Brand kit (planned) · GemsForge studio",
  robots: { index: false, follow: false },
};

/** Owner-gated placeholder for the planned Brand kit tool; it renders no editor and calls no API. */
export default function BrandKitPlannedPage() {
  const tool = plannedStudioTool("brand-kit");
  if (!tool) notFound();
  return <PlannedStudioToolPage tool={tool} />;
}
