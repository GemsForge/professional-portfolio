"use client";

import { useState } from "react";
import { HomepageEditor } from "@/components/homepage-editor";
import { PageTextEditor } from "@/components/page-text-editor";

type Tool = "header" | "pages";

/**
 * Switches Site content between the homepage header editor (#158) and the
 * page text editor (#257). Only the chosen editor is mounted, because each
 * portals its Save and Publish actions into the studio top bar.
 */
export function SiteContentWorkspace() {
  const [tool, setTool] = useState<Tool>("header");
  return (
    <>
      <div className="home-device site-content-tools" role="group" aria-label="What to edit">
        <button type="button" aria-pressed={tool === "header"} onClick={() => setTool("header")}>Homepage header</button>
        <button type="button" aria-pressed={tool === "pages"} onClick={() => setTool("pages")}>Page text</button>
      </div>
      {tool === "header" ? <HomepageEditor /> : <PageTextEditor />}
    </>
  );
}
