import { redirect } from "next/navigation";
import { LEGACY_WIKI_UPLOADER_PATH, wikiUploaderLocation } from "@/lib/studio-routes";

/**
 * Old standalone Wiki uploader URL (#285). It rendered the uploader without the Studio shell, so it now
 * sends the owner to the Studio's Wiki uploader step, keeping any `folder`. The worker answers this path
 * with the same redirect before it reaches Next (`resolveStudioRoute`); this page covers the dev server.
 */
export default async function KnowledgeUploaderPage({
  searchParams,
}: {
  searchParams: Promise<{ folder?: string }>;
}) {
  const { folder } = await searchParams;
  const url = new URL(`${LEGACY_WIKI_UPLOADER_PATH}${folder ? `?folder=${encodeURIComponent(folder)}` : ""}`, "http://studio.local");
  const location = new URL(wikiUploaderLocation(url));
  redirect(location.pathname + location.search);
}
