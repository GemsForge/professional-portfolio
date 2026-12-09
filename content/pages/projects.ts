import type { ProjectSlug } from "../../components/case-studies/case-study-shell.tsx";
import type { ImageContent, LinkContent, PageMeta } from "./types.ts";

/** A focus filter on the Projects grid; `value` must match a card's filter value in project-catalog.mts. */
export interface ProjectFilter {
  value: "all" | "fullstack" | "integration" | "automation" | "systems";
  /** Short mark inside the ring, e.g. `API`. */
  mark: string;
  label: string;
}

/** Text for `/portfolio/projects/`; layout lives in components/pages/projects.tsx. */
export interface ProjectsContent {
  meta: PageMeta;
  intro: {
    eyebrow: string;
    /** Rendered as `before <em>emphasis</em> after`; three plain strings so each is editable in Site content (#257). */
    heading: { before: string; emphasis: string; after: string };
    text: string; countsLabel: string; counts: { label: string; count: string }[] };
  featured: {
    eyebrow: string;
    heading: string;
    text: string;
    chipsLabel: string;
    chips: string[];
    primary: LinkContent;
    secondary: LinkContent;
    /** Phone screenshots, decorative; the case study link carries the meaning. */
    phones: ImageContent[];
  };
  filtersLabel: string;
  filters: ProjectFilter[];
  gridLabel: string;
  /** Card order on the grid; each card's text comes from the project catalog. */
  cardOrder: ProjectSlug[];
}

export const projectsContent: ProjectsContent = {
  meta: {
    title: "Projects · Diamond Brown",
    description: "Selected projects by Diamond Brown: a full-stack React and .NET app, Notion API integrations, Apple Shortcuts automation, and systems design work.",
  },
  intro: {
    eyebrow: "Selected work",
    heading: { before: "Things I've ", emphasis: "built", after: " and shipped." },
    text: "Full-stack apps, API integrations, and the automation I use every day. Each project has the story, the stack, and the screens.",
    countsLabel: "Portfolio at a glance",
    counts: [
      { label: "projects", count: "7" },
      { label: "focus areas", count: "4" },
      { label: "Apple Shortcuts", count: "31" },
    ],
  },
  featured: {
    eyebrow: "Featured case study · Full-stack",
    heading: "Aura Logbook",
    text: "A phone-first reflection journal built across a responsive React client, a React Native shell, and a .NET API.",
    chipsLabel: "Aura Logbook stack",
    chips: ["React 19", "TypeScript", "React Native", ".NET 9", "SQLite", "Spotify OAuth"],
    primary: { label: "Read the case study", href: "/portfolio/projects/auralogbook/" },
    secondary: { label: "View source", href: "https://github.com/GemsForge/aura-logbook-api" },
    phones: [
      { src: "/assets/auralogbook-tour/insights-mobile.png", alt: "", loading: "lazy" },
      { src: "/assets/auralogbook-tour/home-mobile.png", alt: "" },
      { src: "/assets/auralogbook-tour/reflections-mobile.png", alt: "", loading: "lazy" },
    ],
  },
  filtersLabel: "Filter projects by focus",
  filters: [
    { value: "all", mark: "All", label: "Everything" },
    { value: "fullstack", mark: "</>", label: "Full-stack" },
    { value: "integration", mark: "API", label: "Integrations" },
    { value: "automation", mark: "⌘", label: "Automation" },
    { value: "systems", mark: "{ }", label: "Systems" },
  ],
  gridLabel: "All projects",
  cardOrder: ["auralogbook", "notion-api-shortcuts", "dev-wiki", "75-hard-automation", "hair-log", "dynamic-folder-structures", "apple-ecosystem"],
};
