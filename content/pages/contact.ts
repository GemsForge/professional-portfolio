import type { LinkContent, Lines, PageMeta } from "./types.ts";

/** A social profile button: an external link with its icon and accessible name. */
export interface SocialLink extends LinkContent {
  /** Icon under /assets/social/. */
  icon: string;
  /** Accessible name, e.g. `View Diamond Brown on LinkedIn`. */
  ariaLabel: string;
}

/** Text for `/contact/` and the `/contacts/` redirect page; layout lives in components/pages/contact.tsx. */
export interface ContactContent {
  meta: PageMeta;
  hero: { eyebrow: string; heading: Lines; lead: string; email: string };
  invitation: {
    eyebrow: string;
    heading: string;
    text: string;
    emailLabel: string;
    socials: SocialLink[];
    resume: LinkContent;
  };
  /** The legacy `/contacts/` page, which points visitors to `/contact/`. */
  legacy: { meta: PageMeta; heading: string; before: string; link: LinkContent; after: string };
}

export const contactContent: ContactContent = {
  meta: {
    title: "Contact · Diamond Brown",
    description: "Contact Diamond Brown about software engineering roles, systems analysis, QA automation, or GemsForge projects. Email, LinkedIn, GitHub, Upwork, and resume.",
  },
  hero: {
    eyebrow: "Contact",
    heading: ["A useful conversation", "starts here."],
    lead: "For recruiting, project questions, or GemsForge inquiries, reach me directly.",
    email: "diamondbrown.tech@gmail.com",
  },
  invitation: {
    eyebrow: "04 / What’s next",
    heading: "Let’s build something useful.",
    text: "Have a role in application development, systems analysis, QA automation, or technical enablement? I’d love to hear what your team is working on.",
    emailLabel: "Email Diamond",
    socials: [
      { label: "Connect on LinkedIn", href: "https://www.linkedin.com/in/diamond-brown/", icon: "linkedin.svg", ariaLabel: "View Diamond Brown on LinkedIn" },
      { label: "View Upwork profile", href: "https://www.upwork.com/freelancers/~0197547516c060948d?mp_source=share", icon: "upwork.svg", ariaLabel: "View Diamond Brown on Upwork" },
      { label: "View GitHub", href: "https://github.com/GemsForge", icon: "github.svg", ariaLabel: "View GemsForge on GitHub" },
    ],
    resume: { label: "Download resume", href: "/assets/diamond-brown-resume.pdf" },
  },
  legacy: {
    meta: { title: "Contact · Diamond Brown", description: "Diamond Brown’s software development, systems design, and automation portfolio." },
    heading: "Let’s connect.",
    before: "You can reach me through the ",
    link: { label: "Contact page", href: "/contact/" },
    after: ".",
  },
};
