import type { Metadata } from "next";
import { StudioHome } from "@/components/studio-workspace";
import "./studio.css";

export const metadata: Metadata = {
  title: "Studio workspace · GemsForge",
  robots: { index: false, follow: false },
};

/** Owner studio workspace home at `/admin`; `build/sites-worker.ts` applies the owner gate before this renders. */
export default function StudioHomePage() {
  return <StudioHome />;
}
