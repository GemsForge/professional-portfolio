import { studioIconSvg, type StudioIconName } from "@/lib/studio-icons";

/**
 * Decorative studio icon for React pages. Renders the same static SVG markup
 * as the HTML nav (`lib/studio-icons.ts`); always pair it with visible text.
 */
export function StudioIcon({ name, className = "studio-icon" }: { name: StudioIconName; className?: string }) {
  return <span className="studio-icon-wrap" dangerouslySetInnerHTML={{ __html: studioIconSvg(name, className) }} />;
}
