import type { ImageContent, LinkContent, PageMeta } from "./types.ts";

/** A headline figure inside a highlight story. */
export interface StoryMetric {
  figure: string;
  text: string;
}

/** One page of the experience highlight dialog. */
export interface HighlightStory {
  /** Matches a circle's `story`; also forms the heading ids. */
  id: string;
  /** Avatar modifier class suffix, e.g. `adp` for `sp-story-avatar-adp`. */
  avatar: string;
  logo: ImageContent;
  org: string;
  period: string;
  eyebrow: string;
  title: string;
  text: string;
  metrics: StoryMetric[];
  bullets: string[];
  cta: LinkContent;
  /** Label of the button that moves to the next story. */
  next: string;
}

/**
 * Text for the profile homepage (`/`, also served at `/portfolio/`); layout
 * lives in components/pages/home.tsx.
 *
 * The owner-editable header fields (handle, photo, greeting, name, stats, bio,
 * links, and highlight circles; #158, #235) are not here: their built-in
 * defaults are `DEFAULT_HOMEPAGE_CONTENT` in lib/homepage-content.ts, the
 * same schema the Site content editor publishes, so the two cannot drift.
 */
export interface HomeContent {
  meta: PageMeta;
  topLinks: LinkContent[];
  sections: LinkContent[];
  footer: { copyright: string; links: LinkContent[] };
  postDialog: { closeLabel: string };
  imageDialog: { title: string; closeLabel: string; help: string; viewportLabel: string };
  storyDialog: { label: string; closeLabel: string };
  stories: HighlightStory[];
  mobileNav: { posts: string; experience: string; resume: string; contact: string };
}

const RESUME = "/assets/diamond-brown-resume.pdf";

export const homeContent: HomeContent = {
  meta: {
    title: "Diamond Brown · Full-stack developer & creative technologist",
    description: "Diamond Brown is a Software Engineer Analyst at ADP and a full-stack developer in Atlanta. Explore experience, projects, and technical evidence.",
  },
  topLinks: [
    { label: "Posts", href: "#posts" },
    { label: "Experience", href: "#highlights" },
    { label: "Contact", href: "#contact" },
  ],
  sections: [
    { label: "Posts", href: "#posts" },
    { label: "Projects", href: "/portfolio/projects/" },
    { label: "Experience", href: "#highlights" },
  ],
  footer: {
    copyright: "© 2026 Diamond Brown · GemsForge",
    links: [
      { label: "All project stories", href: "/portfolio/projects/" },
      { label: "About", href: "/about/" },
      { label: "Résumé", href: RESUME },
    ],
  },
  postDialog: { closeLabel: "Close post" },
  imageDialog: {
    title: "Walkthrough image",
    closeLabel: "Close",
    help: "Enlarged walkthrough image. Scroll or pan to inspect the full screenshot.",
    viewportLabel: "Enlarged walkthrough image viewport",
  },
  storyDialog: { label: "Experience highlight", closeLabel: "Close highlight" },
  // Stories follow the portfolio narrative, with Army Guard last; facts match the résumé PDF.
  stories: [
    {
      id: "adp",
      avatar: "adp",
      logo: { src: "/assets/experience-logos/adp.png", alt: "", width: 512, height: 348 },
      org: "ADP",
      period: "February 2023 – present",
      eyebrow: "Current role",
      title: "Software Engineer Analyst",
      text: "I build and support enterprise benefits-enrollment apps, from React UI to .NET APIs to SQL.",
      // Two résumé-backed wins lead the story: onboarding (delivered as a new developer) and the accessibility refactor.
      metrics: [
        { figure: "2 weeks → 3 days", text: "Developer onboarding, cut as a new developer with my Confluence setup guides" },
        { figure: "Led WCAG refactor", text: "Led the frontend refactor toward WCAG standards" },
      ],
      bullets: [
        "Accessibility work deepened my semantic HTML, C#, and UI development process, building thoughtfully with React and enterprise UI libraries",
        "React, TypeScript, Redux, C#/.NET, PostgreSQL, SQL Server",
        "Reusable Mabl, JavaScript, and NUnit regression tests within CI/CD delivery",
        "Production debugging with Splunk and SQL",
      ],
      cta: { label: "Read the ADP story", href: "/work/enterprise-applications/" },
      next: "Next: GemsForge",
    },
    {
      id: "gemsforge",
      avatar: "gemsforge",
      logo: { src: "/assets/experience-logos/gemsforge.png", alt: "", width: 512, height: 510 },
      org: "GemsForge",
      period: "2024 – present",
      eyebrow: "Founder",
      title: "Founder and Digital Solutions Analyst",
      text: "I analyze and improve small-business workflows across account access, file storage, business listings, website tools, and operations.",
      metrics: [],
      bullets: [
        "Structured documentation and repeatable workflows",
        "REST/JSON integrations and technical tools that nontechnical users can adopt and maintain",
      ],
      cta: { label: "Read about the GemsForge work", href: "/work/gemsforge-business-systems/" },
      next: "Next: Apprenticeship",
    },
    {
      id: "apprentice",
      avatar: "ust",
      logo: { src: "/assets/experience-logos/ust-step-it-up.png", alt: "", width: 512, height: 512 },
      org: "UST / Xpansion Step It Up",
      period: "September 2022 – February 2023",
      eyebrow: "Apprenticeship",
      title: "Java Full-Stack Developer Apprentice",
      text: "Intensive Java full-stack training: object-oriented programming, Git, APIs, web development, and Agile workflows.",
      metrics: [],
      bullets: [
        "Built a Spring Boot REST API for online I-9 form completion",
        "Elected team captain",
        "U.S. Department of Labor apprenticeship certificate, 2023",
      ],
      cta: { label: "Open the résumé", href: RESUME },
      next: "Next: Army National Guard",
    },
    {
      id: "army",
      avatar: "army",
      logo: { src: "/assets/experience-logos/army-national-guard.png", alt: "", width: 512, height: 512 },
      org: "Army National Guard",
      // Describe the service period without implying the current rank dates to 2013.
      period: "Since May 2013",
      eyebrow: "Military service",
      title: "Army National Guard service since 2013",
      text: "More than a decade of service has strengthened my discipline, adaptability, and ability to coordinate with a team.",
      metrics: [{ figure: "U.S. Secret clearance", text: "Held through the Army National Guard" }],
      bullets: [
        "Today a Staff Sergeant and Squad Leader",
        "I lead training, personnel accountability, readiness, task coordination, and mission preparation",
      ],
      cta: { label: "Read more about me", href: "/about/" },
      next: "Back to the start",
    },
  ],
  mobileNav: { posts: "Posts", experience: "Experience", resume: "Résumé", contact: "Contact" },
};
