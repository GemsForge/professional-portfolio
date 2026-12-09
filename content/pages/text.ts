import type { LinkContent, PageMeta, TitledText } from "./types.ts";

/**
 * Text for a simple text page created in Studio (#258); layout lives in
 * components/pages/text.tsx. The sections follow the About page without its
 * portrait and logo: an opening, a main block of paragraphs with optional
 * short points, and a closing with one link.
 */
export interface TextPageContent {
  meta: PageMeta;
  hero: { eyebrow: string; heading: string; lead: string };
  body: {
    eyebrow: string;
    heading: string;
    paragraphs: string[];
    /** Short titled points under the paragraphs; with none, the grid is not rendered. */
    points: TitledText[];
  };
  closing: { heading: string; lead: string; action: LinkContent };
}

/**
 * Starting text for a text page created in Studio. It is never served as
 * written: the build turns it into the "Text page" layout (`PAGE_LAYOUTS` in
 * components/pages/index.ts), and every string becomes a placeholder the owner
 * types over. Keep the wording as a prompt for what belongs in each spot.
 */
export const textPageBlueprint: TextPageContent = {
  meta: {
    title: "New page · Diamond Brown",
    description: "Describe this page in one or two sentences for search results and link previews.",
  },
  hero: {
    eyebrow: "Diamond Brown / Page topic",
    heading: "A short headline for this page.",
    lead: "One or two sentences that say what a visitor will find here.",
  },
  body: {
    eyebrow: "Section label",
    heading: "What this section is about.",
    paragraphs: ["The first paragraph of the page.", "A second paragraph. Add or remove paragraphs as you need."],
    points: [
      { title: "First point", text: "A short detail that supports the text." },
      { title: "Second point", text: "Another short detail. Remove every point to hide this grid." },
    ],
  },
  closing: {
    heading: "A closing heading.",
    lead: "One sentence that tells the visitor what to do next.",
    action: { label: "Start a conversation", href: "/contact/" },
  },
};
