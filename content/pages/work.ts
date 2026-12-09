import type { ImageContent, ImpactCard, Inline, LinkContent, Lines, PageMeta, TitledText } from "./types.ts";

/** A static project card on the `/work/` index. */
export interface WorkCard {
  href: string;
  image: string;
  meta: string;
  title: string;
  text: string;
  tags: string;
  linkLabel: string;
}

/** Text for the `/work/` index; layout lives in components/pages/work.tsx. */
export interface WorkIndexContent {
  meta: PageMeta;
  eyebrow: string;
  heading: Lines;
  lead: string;
  cards: WorkCard[];
}

/** Illustrations drawn by components/pages/work-illustrations.tsx. */
export type WorkIllustration = "application" | "quality" | "integration" | "operations";

/** Text for one career page under `/work/<slug>/`. */
export interface WorkDetailContent {
  meta: PageMeta;
  /** Banner above the page pointing visitors to the independent projects. */
  note: { text: string; link: LinkContent };
  /** Last breadcrumb item after Home / Work. */
  breadcrumb: string;
  /** Employer logo; `tone` picks the light or dark logo backdrop. */
  employerLogo?: { image: ImageContent; tone: "light" | "dark" };
  eyebrow: string;
  heading: string;
  lead: string;
  tags: string;
  /** Headline wins shown before the role detail. */
  impact?: { label: string; cards: ImpactCard[] };
  /**
   * `image` shows a picture in place of the illustration. Code-defined pages
   * leave it out; a page created in Studio (#258) sets it from the media library.
   */
  visual: { illustration: WorkIllustration; label: string; background?: string; image?: { src: string; alt: string } };
  evidence: { title: string; text: string };
  sections: TitledText[];
  /** Closing note on what proof of work is still to come. */
  artifact: Inline;
  actions: LinkContent[];
}

const NOTE: WorkDetailContent["note"] = {
  text: "Career background overview. ",
  link: { label: "Explore the selected independent projects", href: "/portfolio/projects/" },
};
const EVIDENCE_TITLE = "Evidence status";
const RECORDS_EVIDENCE = "This page describes work documented in my career records. The graphic is an illustration. Original screenshots, code samples, and independently verified outcomes have not been published here.";
const DISCUSS: LinkContent = { label: "Discuss this work", href: "/contact/" };

export const workIndexContent: WorkIndexContent = {
  meta: {
    title: "Selected projects · Diamond Brown",
    description: "Diamond Brown’s software development, systems design, and automation portfolio.",
  },
  eyebrow: "Diamond Brown / Selected projects",
  heading: ["See the thinking.", "Explore the work."],
  lead: "Application development, systems architecture, and automation—with clear contributions, source links, and honest project status.",
  cards: [
    {
      href: "/portfolio/projects/auralogbook/",
      image: "/assets/aura-logbook.png",
      meta: "Full-stack application · In development",
      title: "A mood logbook, built across the stack.",
      text: "A React/TypeScript and .NET project for recording moods and exploring patterns over time.",
      tags: "React · TypeScript · .NET · MUI · Redux",
      linkLabel: "Explore Aura Logbook",
    },
    {
      href: "/portfolio/projects/apple-ecosystem/",
      image: "/assets/systems.png",
      meta: "Independent systems design · Evolving system",
      title: "A place for everything. A purpose for every tool.",
      text: "Redesigning a mixed productivity setup into a coordinated Apple-native system for knowledge, data, tasks, and automation.",
      tags: "Information architecture · Migration · Numbers · Shortcuts",
      linkLabel: "Explore Apple-native operating system",
    },
    {
      href: "/portfolio/projects/dynamic-folder-structures/",
      image: "/assets/workflow.png",
      meta: "Automation & technical guide · 2024",
      title: "Less folder setup. More actual work.",
      text: "An interactive Apple Shortcut that creates a parent folder and a user-defined set of subfolders.",
      tags: "Apple Shortcuts · Variables · Loops · File paths",
      linkLabel: "Explore Dynamic folder structures",
    },
    {
      href: "/portfolio/projects/notion-api-shortcuts/",
      image: "/assets/notion-utility-template-builder.png",
      meta: "API integration",
      title: "Custom setup, without the repetitive setup.",
      text: "A full-stack Notion utility: Apple Shortcuts on my phone and a React + Electron app on my laptop, both calling my own .NET API to generate branded, month-by-month Notion pages.",
      tags: "C# · .NET · Apple Shortcuts · Notion API · React · TypeScript · Electron",
      linkLabel: "Explore Notion API integration",
    },
  ],
};

/** Career pages keyed by route. */
/**
 * Starting text for a career page created in Studio (#258). It is never served
 * as written: the build turns it into the "Career page" layout
 * (`PAGE_LAYOUTS` in components/pages/index.ts), and every string here becomes
 * a placeholder the owner types over. Keep the wording as a prompt for what
 * belongs in each spot.
 */
export const workDetailBlueprint: WorkDetailContent = {
  meta: {
    title: "New career page · Diamond Brown",
    description: "Describe this role in one or two sentences for search results and link previews.",
  },
  note: NOTE,
  breadcrumb: "New page",
  eyebrow: "Employer · Role · Dates",
  heading: "A short headline for this role.",
  lead: "One or two sentences on what you built or ran, and for whom.",
  tags: "Skill · Skill · Skill",
  impact: {
    label: "Impact in this role",
    cards: [
      { figure: "Figure", title: "First win", text: "What changed, and how you know." },
      { figure: "Figure", title: "Second win", text: "What changed, and how you know." },
    ],
  },
  visual: { illustration: "application", label: "Illustration · Not a production screen" },
  evidence: { title: EVIDENCE_TITLE, text: RECORDS_EVIDENCE },
  sections: [
    { title: "What I shipped", text: "Describe the work in plain language." },
    { title: "How I worked", text: "Describe the team, process, or tools." },
    { title: "What I learned", text: "Describe what you would carry forward." },
  ],
  artifact: "Say what proof of this work is published, or still to come.",
  actions: [DISCUSS],
};

export const workDetailContent: Record<string, WorkDetailContent> = {
  "/work/enterprise-applications/": {
    meta: {
      title: "ADP · Software Engineer Analyst · Diamond Brown",
      description: "Diamond Brown — Software Engineer Analyst at ADP. React, TypeScript, Redux, C#/.NET, accessibility (WCAG), and enterprise benefits-enrollment applications.",
    },
    note: NOTE,
    breadcrumb: "ADP",
    employerLogo: { image: { src: "/assets/experience-logos/adp.png", alt: "ADP", width: 80, height: 54 }, tone: "light" },
    eyebrow: "ADP · Software Engineer Analyst · February 2023 – present",
    heading: "Benefits enrollment, across the stack.",
    lead: "I build and support enterprise benefits-enrollment applications, from React UI to C#/.NET APIs to SQL, within Agile Scrum delivery.",
    tags: "React · TypeScript · Redux · C#/.NET · REST APIs · PostgreSQL · SQL Server",
    impact: {
      label: "Impact at ADP",
      cards: [
        { figure: "2 weeks → 3 days", title: "Owned developer onboarding", text: "I designed and owned the full developer environment and onboarding program — writing the Confluence guides from scratch as a new engineer. Onboarding dropped from two weeks to three days." },
        { figure: "Led WCAG refactor", title: "Frontend accessibility refactor", text: "Led a WCAG refactor across a production benefits-enrollment application, deepening expertise in semantic HTML, ARIA patterns, and accessible React and TypeScript component design." },
      ],
    },
    visual: { illustration: "application", label: "Architecture illustration · Not a production screen" },
    evidence: {
      title: EVIDENCE_TITLE,
      text: "This page describes work documented in my career records and résumé. The graphic is an illustration. Employer source code, production screens, and independently verified outcomes are not published here; the onboarding figure is self-reported.",
    },
    sections: [
      { title: "What I shipped", text: "TypeScript React components and Redux state for multi-step enrollment workflows, backed by C#/.NET REST APIs and SQL Server data. I work full-stack across the enrollment platform — from UI forms and plan-comparison features to API integrations and unit tests — delivering through Agile Scrum with code review and CI/CD." },
      { title: "Accessibility impact", text: "I led the WCAG refactor of a production enrollment application, covering semantic HTML restructuring, ARIA roles and live regions, and accessible patterns in component design. The refactor was my first time owning a cross-cutting technical initiative at ADP — it sharpened my React and TypeScript skills and shaped how I approach every component I build." },
      { title: "Test suite I owned", text: "I took ownership of the enrollment regression suite in Mabl and JavaScript — standardizing naming conventions, extracting shared procedures, and writing Confluence documentation so any engineer can run, extend, or debug the tests without starting over. I also wrote NUnit unit tests for C#/.NET service logic. When I joined, coverage was fragmented; I organized it so the next developer can find and use what's there." },
      { title: "Production support", text: "In a system where enrollment errors affect real employee benefits, I trace issues across the full stack — React UI, REST APIs, PostgreSQL, and SQL Server — using Splunk log queries and local debugging to support production issue resolution and coordinate with the team." },
    ],
    artifact: "Proof-of-work next step: a sanitized architecture diagram and a feature walkthrough cleared for public sharing. Employer source code and production screens are not published here.",
    actions: [{ label: "See the onboarding and test work", href: "/work/quality-and-enablement/" }, DISCUSS],
  },
  "/work/quality-and-enablement/": {
    meta: {
      title: "Quality & Enablement · ADP · Diamond Brown",
      description: "Diamond Brown — test automation and developer enablement at ADP. Mabl, NUnit, C#/.NET, JavaScript regression suites, and Confluence onboarding documentation.",
    },
    note: NOTE,
    breadcrumb: "Project overview",
    employerLogo: { image: { src: "/assets/experience-logos/adp.png", alt: "ADP", width: 80, height: 54 }, tone: "light" },
    eyebrow: "ADP · Quality & Enablement",
    heading: "Quality that the next person can reuse.",
    lead: "Reusable regression automation and developer setup guides built in Mabl, JavaScript, and NUnit — designed for consistency, team adoption, and C#/.NET coverage.",
    tags: "Mabl · JavaScript · NUnit · C#/.NET · Confluence · CI/CD",
    impact: {
      label: "Quality impact at ADP",
      cards: [
        { figure: "2 weeks → 3 days", title: "Developer onboarding", text: "Owned and built the ADP onboarding program from scratch as a new engineer — writing every Confluence guide. Onboarding time dropped from two weeks to three days." },
        { figure: "Owned the suite", title: "Regression coverage", text: "Took ownership of the enrollment regression suite — three test layers organized into one documented library with naming standards and shared procedures any engineer can use." },
      ],
    },
    visual: { illustration: "quality", label: "Process illustration", background: "#dbe5d4" },
    evidence: { title: EVIDENCE_TITLE, text: RECORDS_EVIDENCE },
    sections: [
      { title: "Three-layer test coverage", text: "Built three distinct layers of automated coverage for the enrollment platform: Mabl UI regression tests for end-to-end enrollment flows, JavaScript test scripts for API-connected workflows, and NUnit unit tests for C#/.NET service logic. Each layer targets a different failure surface — UI behavior, integration, and isolated logic — so a failure points you to the right place immediately." },
      { title: "What \"reusable\" actually means", text: "Reusable means three things enforced across the suite: naming that communicates intent (not just what the test does, but what it guards), shared procedures extracted so you don't copy-paste the same setup steps, and Confluence documentation that explains the assumption behind each test, not just how to run it. Any engineer can find, run, extend, or debug a test without asking me first." },
      { title: "Developer onboarding program", text: "Owned the full onboarding program at ADP — writing every Confluence environment and setup guide from scratch as a new engineer. The guides covered local dev environment, codebase orientation, and CI/CD deployment steps. Onboarding time dropped from two weeks to three days. The docs remain in use by engineers joining after me." },
    ],
    artifact: "Proof-of-work next step: a recreated test-flow example, naming guide, and sanitized setup-guide excerpt. The onboarding figure is self-reported career evidence.",
    actions: [{ label: "See the full-stack role", href: "/work/enterprise-applications/" }, DISCUSS],
  },
  "/work/workflow-and-data-systems/": {
    meta: {
      title: "Career background · Diamond Brown",
      description: "Diamond Brown’s software development, systems design, and automation portfolio.",
    },
    note: NOTE,
    breadcrumb: "Project overview",
    eyebrow: "Project overview",
    heading: "Everyday workflows, deliberately engineered.",
    lead: "API automations, structured registries, and an Apple-native knowledge system built around real use.",
    tags: "Apple Shortcuts · REST / JSON · Numbers · Information architecture",
    visual: { illustration: "integration", label: "Integration concept illustration", background: "#dfe8df" },
    evidence: { title: EVIDENCE_TITLE, text: RECORDS_EVIDENCE },
    sections: [
      { title: "Automation", text: "Built and documented integrations between Apple Shortcuts and the Notion API, resolving headers, request bodies, property formatting, and data-type issues." },
      { title: "Data structure", text: "Designed registries with stable IDs, parent-child relationships, and controlled fields. Built expense tracking with XLOOKUP, COUNTIFS, pivot tables, and monthly dashboards." },
      { title: "Migration", text: "Audited and migrated structured information from Notion to Apple Notes and Numbers while preserving content, metadata, relationships, and portability." },
    ],
    artifact: "Proof-of-work next step: publish a redacted sample registry and a working automation walkthrough using demo data.",
    actions: [DISCUSS, { label: "All projects", href: "/work/" }],
  },
  "/work/gemsforge-business-systems/": {
    meta: {
      title: "GemsForge · Business Systems · Diamond Brown",
      description: "Diamond Brown — independent systems design and workflow automation through GemsForge. Notion operations hubs, OneDrive file organization, and staff documentation for small businesses.",
    },
    note: NOTE,
    breadcrumb: "Project overview",
    employerLogo: { image: { src: "/assets/experience-logos/gemsforge.png", alt: "GemsForge", width: 80, height: 54 }, tone: "dark" },
    eyebrow: "GemsForge · Independent systems work",
    heading: "A clearer home for business operations.",
    lead: "Independent systems design for small businesses — Notion operations hubs, organized file structures, and staff guides that the whole team can actually use.",
    tags: "Workflow analysis · Notion · OneDrive · Documentation · Systems design",
    impact: {
      label: "GemsForge systems impact",
      cards: [
        { figure: "Fragmented → one hub", title: "Operations system", text: "Consolidated account access, shared files, tasks, and business planning into a single Notion hub organized around how the business actually runs day to day." },
        { figure: "Built to hand off", title: "Staff enablement", text: "QR signage and plain-language guides so anyone on the team can find, use, and maintain the system — not just the person who built it." },
      ],
    },
    visual: { illustration: "operations", label: "Workflow illustration", background: "#e9e6d9" },
    evidence: { title: EVIDENCE_TITLE, text: RECORDS_EVIDENCE },
    sections: [
      { title: "What I designed", text: "Assessed how a small business was actually running day to day — scattered files, shared logins in emails, tasks living in someone's head — and designed a system to replace that. Built a Notion hub covering account access, shared OneDrive file storage, task and project tracking, documentation, and content planning. The structure follows the business's real workflows, not a generic template." },
      { title: "Built to hand off", text: "The whole point is that the system works without me. QR signage on-site links staff directly to the guides they need. Plain-language documentation explains the why behind each section, not just what to click. Anyone joining the team can get oriented without a walkthrough from the owner." },
      { title: "What this demonstrates", text: "Independent client work: requirements gathering, workflow analysis, system design, and delivery. The same skills that apply inside a development team — understanding what someone actually needs, designing for the person who comes next — applied to a small-business context." },
    ],
    artifact: "Proof-of-work next step: a permission-cleared client example with the starting workflow, deliverables, screenshots, and a verified outcome.",
    actions: [{ label: "See independent projects", href: "/portfolio/projects/" }, DISCUSS],
  },
};
