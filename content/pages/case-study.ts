import type { StandardSection } from "../case-studies/types.ts";

/** One section of a case study created in Studio: a heading and plain paragraphs. */
export interface CaseStudyLayoutSection extends StandardSection {
  /** Label in the "On this page" navigation. */
  nav: string;
  /** Paragraphs only, so the owner can add and remove them as a list. */
  blocks: string[];
}

/**
 * Text for a case study created in Studio (#258); layout lives in
 * components/pages/case-study.tsx. A code-defined case study takes its hero
 * from the project catalog; a created one carries the same hero fields here,
 * because it has no catalog entry.
 */
export interface CaseStudyLayoutContent {
  /** Search and social preview description. */
  description: string;
  project: {
    /** Page heading, breadcrumb, browser title, and the card title on the Projects page. */
    name: string;
    preTitle: string;
    /** Hero lead and the card text on the Projects page. */
    description: string;
    image: string;
    imageAlt: string;
    /** First fact chip: who owned the work. */
    ownership: string;
    /** Second fact chip; on the Projects card each part between " · " becomes a tag. */
    primaryTools: string;
  };
  /**
   * Every section a created case study can have, spares included: the layout
   * (`PAGE_LAYOUTS`) says how many show at first, and the owner shows, hides,
   * and reorders them in Studio. Their ids anchor the "On this page" links.
   */
  sections: CaseStudyLayoutSection[];
}

/**
 * Starting text for a case study created in Studio. It is never served as
 * written: the build turns it into the "Case study" layout (`PAGE_LAYOUTS` in
 * components/pages/index.ts), and every string becomes a placeholder the owner
 * types over. Keep the wording as a prompt for what belongs in each spot.
 */
export const caseStudyBlueprint: CaseStudyLayoutContent = {
  description: "Describe this project in one or two sentences for search results and link previews.",
  project: {
    name: "New project",
    preTitle: "Kind of project · Status",
    description: "One or two sentences on what this project is and who it is for.",
    image: "/assets/collaboration.png",
    imageAlt: "Illustration of people working together on a project.",
    ownership: "Independent work",
    primaryTools: "Main tool · Second tool · Third tool",
  },
  sections: [
    {
      id: "overview",
      nav: "Overview",
      title: "Overview",
      blocks: ["What the project does, in plain words.", "Why it exists and what state it is in today."],
    },
    {
      id: "problem",
      nav: "Problem",
      title: "The problem",
      blocks: ["What was slow, confusing, or missing before this project."],
    },
    {
      id: "approach",
      nav: "Approach",
      title: "How it works",
      blocks: ["The main parts and how they fit together.", "One decision you made and what you chose it over."],
    },
    {
      id: "outcome",
      nav: "Outcome",
      title: "What changed",
      blocks: ["What is better now, with a number or example if you have one.", "What you would do next."],
    },
    // Spare sections, hidden until the owner shows one in the editor's Sections panel.
    ...[5, 6, 7, 8].map((number) => ({
      id: `section-${number}`,
      nav: "New section",
      title: "New section heading",
      blocks: ["What this section covers."],
    })),
  ],
};
