/**
 * Owner studio workspace tool registry.
 *
 * The studio home (`/admin/`), its navigation, and the planned-tool pages all
 * read this one list so a tool's label, destination, and availability are
 * declared once. `status: "available"` means the tool works today;
 * `status: "planned"` means it only has a placeholder page under `/admin/`
 * that explains the plan and links its story. Never mark a tool available
 * until its route and owner API exist and are verified.
 *
 * Every `href` must stay under `/admin/` (or the owner Dev Wiki at
 * `/admin/knowledge`) so the worker's owner gate in `build/sites-worker.ts`
 * protects it.
 */

import { ASSETS_MANAGER_PATH } from "./studio-routes.ts";
import type { StudioIconName } from "./studio-icons.ts";

/** Whether a studio tool works today or is only a planned destination. */
export type StudioToolStatus = "available" | "planned";

/** One owner workspace destination shown on the studio home and navigation. */
export interface StudioTool {
  /** Stable identifier; planned tools also use it as their route segment. */
  id: string;
  /** Short navigation label. */
  label: string;
  /** One sentence describing what the owner can do there. */
  description: string;
  /** Owner-gated destination. */
  href: string;
  /** Icon shown beside the label in the nav, on its card, and on its button. */
  icon: StudioIconName;
  /** Availability shown in navigation and cards. */
  status: StudioToolStatus;
  /** For available tools: verb-led card button text that names the first thing to do there. */
  actionLabel?: string;
  /** GitHub story that delivers or tracks the tool. */
  issue?: number;
  /**
   * For tools that are a step of Manage Project Assets: the `data-workspace-step`
   * value `public/assets/manage-project-assets.js` uses to switch panels in place
   * instead of reloading the page.
   */
  workspaceStep?: "project-assets" | "wiki-uploader";
  /** For planned tools: what the first slice will include, shown on its placeholder page. */
  plannedScope?: readonly string[];
}


/** Public repository used for story links on planned-tool pages. */
export const STUDIO_ISSUE_BASE = "https://github.com/GemsForge/professional-portfolio/issues/";

export const STUDIO_TOOLS: readonly StudioTool[] = [
  {
    id: "project-assets",
    icon: "assets",
    label: "Project assets",
    description: "Upload, publish, and place screenshots, videos, and PDFs on portfolio projects.",
    href: ASSETS_MANAGER_PATH,
    status: "available",
    actionLabel: "Upload a project asset",
    workspaceStep: "project-assets",
  },
  {
    id: "wiki-uploader",
    icon: "upload",
    label: "Wiki uploader",
    description: "Add reference files to the Developer Wiki and publish or remove saved references.",
    href: `${ASSETS_MANAGER_PATH}?step=wiki-uploader`,
    status: "available",
    actionLabel: "Add a wiki reference",
    workspaceStep: "wiki-uploader",
  },
  {
    id: "dev-wiki",
    icon: "wiki",
    label: "Dev Wiki library",
    description: "Browse the owner view of handbooks, governance, delivery references, and tool assets.",
    href: "/admin/knowledge",
    status: "available",
    actionLabel: "Browse the Dev Wiki",
  },
  {
    id: "site-content",
    icon: "content",
    label: "Site content",
    description: "Edit approved homepage text and images with a private draft, preview, publish, and restore.",
    href: "/admin/site-content",
    status: "available",
    actionLabel: "Edit the homepage",
    issue: 158,
  },
  {
    id: "content-promotion",
    icon: "publish",
    label: "Content promotion",
    description: "Export the published homepage, then review and import it on staging or production as a draft.",
    href: "/admin/content-promotion",
    status: "available",
    actionLabel: "Promote content",
    issue: 164,
  },
  {
    id: "booking",
    icon: "publish",
    label: "Booking link",
    description: "Show, change, or turn off the Book a call button on the Contact page, with a private preview before it goes live.",
    href: "/admin/booking",
    status: "available",
    actionLabel: "Set up the booking button",
    issue: 168,
  },
  {
    id: "brand-kit",
    icon: "brand",
    label: "Brand kit",
    description: "See the current GemsForge palette, logo, voice, and audience rules with their source version.",
    href: "/admin/brand-kit",
    status: "available",
    actionLabel: "Open the brand kit",
    issue: 159,
  },
  {
    id: "templates",
    icon: "templates",
    label: "Templates",
    description: "Turn saved message templates into branded client email drafts to copy or export.",
    href: "/admin/templates",
    status: "available",
    actionLabel: "Write a client email",
    issue: 160,
  },
  {
    id: "inbox",
    icon: "inbox",
    label: "Messenger",
    description: "Every message from the Contact form and email, one conversation per person, with statuses that update themselves. Reply from your Gmail.",
    href: "/admin/inbox",
    status: "available",
    actionLabel: "Open the Messenger",
    issue: 251,
  },
  {
    id: "dashboard",
    icon: "dashboard",
    label: "Dashboard",
    description: "See what needs you today: tasks, mail follow-ups, projects in motion, recent progress, and site health in one read-only view.",
    href: "/admin/dashboard",
    status: "available",
    actionLabel: "Open the dashboard",
    issue: 209,
  },
  {
    id: "settings",
    icon: "settings",
    label: "Settings",
    description: "Set your owner profile once, choose the Studio theme, and manage the booking link and other settings.",
    href: "/admin/settings",
    status: "available",
    actionLabel: "Open settings",
    issue: 238,
  },
];

/** Tools that work today, in navigation order. */
export const AVAILABLE_STUDIO_TOOLS = STUDIO_TOOLS.filter((tool) => tool.status === "available");

/** Tools with a placeholder destination only, in navigation order. */
export const PLANNED_STUDIO_TOOLS = STUDIO_TOOLS.filter((tool) => tool.status === "planned");

/**
 * Looks up a planned tool by id; returns undefined for unknown or available
 * tools. No page uses it now that every tool is available (the placeholder
 * page was removed in #160); tests keep it to assert that a tool has left the
 * planned list, and a future planned tool can use it again.
 */
export function plannedStudioTool(id: string): StudioTool | undefined {
  return PLANNED_STUDIO_TOOLS.find((tool) => tool.id === id);
}
