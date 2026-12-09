import type { ImageContent, LinkContent, Lines, PageMeta, TitledText } from "./types.ts";

/** Text and images for `/about/`; layout lives in components/pages/about.tsx. */
export interface AboutContent {
  meta: PageMeta;
  hero: { eyebrow: string; heading: Lines; portrait: ImageContent };
  person: {
    eyebrow: string;
    heading: Lines;
    paragraphs: string[];
    capabilities: TitledText[];
    gemsforge: { name: string; tagline: Lines; logo: ImageContent };
  };
  background: { heading: string; lead: string; facts: string[]; resume: LinkContent };
}

export const aboutContent: AboutContent = {
  meta: {
    title: "About Diamond · Diamond Brown",
    description: "About Diamond Brown: software engineer at ADP, Army National Guard Staff Sergeant, and GemsForge founder building React, TypeScript, and C#/.NET applications.",
  },
  hero: {
    eyebrow: "About Diamond Brown",
    heading: ["Software, systems,", "and the people using them."],
    portrait: { src: "/assets/profile-photo.jpg", alt: "Diamond Brown smiling at the camera.", width: 1200, height: 1200 },
  },
  person: {
    eyebrow: "02 / The person behind the systems",
    heading: ["Work smart,", "not hard."],
    paragraphs: [
      "I work where software, systems, and people meet. My experience spans enterprise application development at ADP, small-business digital operations through GemsForge, and independent systems projects.",
      "I like solving practical problems and leaving clear notes that help the next person.",
    ],
    capabilities: [
      { title: "Development & integration", text: "React, TypeScript, C#/.NET, REST APIs, SQL; Java and Spring Boot apprenticeship training." },
      { title: "Quality & accessibility", text: "Regression automation, troubleshooting, and accessibility-minded UI and content maintenance." },
      { title: "Systems & documentation", text: "Workflow analysis, structured data, technical guides, and developer enablement." },
      { title: "Leadership & coordination", text: "Staff Sergeant and Squad Leader in the Army National Guard; apprenticeship team captain." },
    ],
    gemsforge: {
      name: "GemsForge",
      tagline: ["Forging simplicity from digital complexity.", "Practical digital organization, workflow support, and automation."],
      logo: { src: "/assets/gemsforge-logo.png", alt: "GemsForge diamond logo", width: 64, height: 64, loading: "lazy" },
    },
  },
  background: {
    heading: "Training & background",
    lead: "Java full-stack apprenticeship through Xpanxion / UST Step IT Up. Built a Spring Boot REST API for online I-9 form completion and served as elected team captain.",
    facts: [
      "Application Developer apprenticeship certificate · U.S. Department of Labor, 2023",
      "B.S. in Criminal Justice, minor in Psychology · Georgia State University, 2018",
    ],
    resume: { label: "View full resume", href: "/assets/diamond-brown-resume.pdf" },
  },
};
