"use client";

import { useState } from "react";
import { ComponentInventory } from "@/components/component-inventory";
import { HomepageEditor } from "@/components/homepage-editor";
import { PageTextEditor } from "@/components/page-text-editor";

type Tool = "components" | "header" | "pages";

/**
 * Switches Site content between the homepage header editor (#158) and the
 * page text editor (#257). Only the chosen editor is mounted, because each
 * portals its Save and Publish actions into the studio top bar.
 */
export function SiteContentWorkspace() {
  const [tool, setTool] = useState<Tool>("components");
  const [route, setRoute] = useState<string | undefined>();
  const [createPage, setCreatePage] = useState(false);
  const openPage = (next?: string, create = false) => { setRoute(next); setCreatePage(create); setTool("pages"); };
  return (
    <>
      <div className="home-device site-content-tools" role="group" aria-label="What to edit">
        <button type="button" aria-pressed={tool === "components"} onClick={() => setTool("components")}>Components</button>
        <button type="button" aria-pressed={tool === "header"} onClick={() => setTool("header")}>Homepage header</button>
        <button type="button" aria-pressed={tool === "pages"} onClick={() => openPage()}>Page text</button>
      </div>
      {tool === "components" ? <ComponentInventory onProfile={() => setTool("header")} onPage={openPage} onCreate={() => openPage(undefined, true)} />
        : tool === "header" ? <HomepageEditor /> : <PageTextEditor initialRoute={route} initialCreate={createPage} />}
    </>
  );
}
