"use client";

import "./component-inventory.css";

import { useEffect, useState } from "react";
import { PAGE_CONTENT_API } from "@/lib/page-content";
import { requestJson } from "@/lib/homepage-content";

interface ComponentPage { route: string; name: string; layout?: string; fieldCount: number; listCount: number }

/** Lists supported component groups and opens their existing editors. */
export function ComponentInventory({ onProfile, onPage, onCreate }: {
  onProfile: () => void; onPage: (route: string) => void; onCreate: () => void;
}) {
  const [pages, setPages] = useState<ComponentPage[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void requestJson<{ pages: ComponentPage[] }>(PAGE_CONTENT_API, { cache: "no-store" }).then((result) => {
      if (!active) return;
      if (result.data) setPages(result.data.pages);
      else setError(result.error ?? "Could not load the component inventory.");
    });
    return () => { active = false; };
  }, []);
  const group = (page: ComponentPage) => page.route.startsWith("/work/") || page.route === "/portfolio/projects/" ? "Projects"
    : page.route === "/" || page.route === "/about/" ? "Profile" : "Supporting sections";
  return <section className="component-inventory" aria-labelledby="component-inventory-heading">
    <h2 id="component-inventory-heading">Editable components</h2>
    <p>Open a component group to edit its fields, lists and sections in the page preview. Save drafts before publishing.</p>
    <button type="button" className="studio-button" onClick={onCreate}>Create a project or page</button>
    {pages ? <>
      {(["Projects", "Profile", "Supporting sections"] as const).map((category) => <div key={category}>
        <h3>{category}</h3>
        {category === "Profile" ? <button type="button" className="home-remove" onClick={onProfile}>Edit homepage profile header</button> : null}
        <ul>{pages.filter((page) => group(page) === category).map((page) => <li key={page.route}>
          <button type="button" className="home-remove" onClick={() => onPage(page.route)}>Edit {page.name}</button>
          <span> {page.route} · {page.fieldCount} fields · {page.listCount} lists{page.layout ? " · created in Studio" : ""}</span>
        </li>)}</ul>
      </div>)}
    </> : <p role="status">{error || "Loading components…"}</p>}
  </section>;
}
