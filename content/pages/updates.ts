import type { ImageContent, LinkContent, PageMeta, TitledText } from "./types.ts";

/** One step card: a picture of what the client does, in the order they do it. */
export interface UpdateStep extends TitledText {
  image: ImageContent;
}

/** The icon beside a safety point; the drawings live in components/pages/updates.tsx. */
export type SafetyIcon = "code" | "back" | "shield" | "lock" | "copy";

/** One short promise with its icon; `/privacy/` uses them too. */
export interface SafetyPoint extends TitledText {
  icon: SafetyIcon;
}

/** One product with updates: its newest release, how to get it, and what changed. */
export interface ProductUpdate {
  /** The section's address, `/updates/#<id>`. Products link to it from their own menus, so never change it. */
  id: string;
  name: string;
  lead: string;
  /** A picture of the product, with sample data only. */
  image: ImageContent;
  /** The newest release. Change it with every release, together with `changes` and `step-install.png`, which shows the version too. */
  release: { label: string; version: string; date: string };
  /**
   * The update button. While `href` is null the update isn't open to clients,
   * so the page shows `closed` and a contact link instead of a button that
   * leads to a page they can't open.
   */
  installer: { label: string; href: string | null; note: string; closed: string; contact: LinkContent };
  steps: { heading: string; items: UpdateStep[] };
  changes: { heading: string; image: ImageContent; items: TitledText[]; older: string };
  safety: { heading: string; points: SafetyPoint[] };
}

/** Text for `/updates/`; layout lives in components/pages/updates.tsx. Add a product to `products` to give it a section. */
export interface UpdatesContent {
  meta: PageMeta;
  hero: { logo: ImageContent; heading: string; lead: string };
  products: ProductUpdate[];
  help: { text: string; action: LinkContent };
  /** The installer's privacy policy. Google requires this link on the page that describes the installer. */
  privacy: LinkContent;
}

export const updatesContent: UpdatesContent = {
  meta: {
    title: "Updates · GemsForge",
    description: "See the newest versions of GemsForge products, what changed, and how to update the copy you already have.",
  },
  hero: {
    // Decorative: the company name is beside it.
    logo: { src: "/assets/gemsforge-logo.png", alt: "", width: 52, height: 52 },
    heading: "GemsForge Updates",
    lead: "Get the newest version of what you already use.",
  },
  products: [
    {
      id: "budget-tracker",
      name: "Budget Tracker",
      lead: "New features, installed in the tracker you already have. Your entries stay.",
      image: { src: "/assets/updates/tracker-dashboard.jpg", alt: "The tracker’s dashboard with sample data: four totals and two charts.", width: 672, height: 344 },
      release: { label: "Newest version", version: "1.20.0", date: "28 December 2026" },
      installer: {
        label: "Update my tracker",
        href: null,
        note: "Use a computer. Opens in a new tab.",
        closed: "The installer isn’t open yet. Until it is, we’ll help you update.",
        contact: { label: "Contact GemsForge", href: "/contact/" },
      },
      steps: {
        heading: "How to update",
        items: [
          { image: { src: "/assets/updates/step-apps-script.png", alt: "", width: 284, height: 88 }, title: "Copy the address", text: "In your tracker, open Extensions, then Apps Script. Copy the new tab’s address." },
          { image: { src: "/assets/updates/step-install.png", alt: "", width: 346, height: 86 }, title: "Paste and install", text: "Paste it into the installer, check your version, then choose Install." },
          { image: { src: "/assets/updates/step-repair.png", alt: "", width: 254, height: 88 }, title: "Repair formatting", text: "Reload your tracker. Open GemsForge, then Maintenance, then Repair formatting. It takes about 3 minutes." },
        ],
      },
      changes: {
        heading: "What’s new",
        image: { src: "/assets/updates/tracker-tax-profile.jpg", alt: "The Tax profile tab with sample data: totals, filing details and two paycheck jobs.", width: 806, height: 378, loading: "lazy" },
        items: [
          { title: "Tax Profile", text: "Filing details, paychecks, side income and estimated payments in one tab." },
          { title: "Tax returns by year", text: "See which years are filed." },
          { title: "Taxes on your phone", text: "Update details and see your next payment." },
          { title: "Corrected totals", text: "Income and Expenses fill in again." },
        ],
        older: "On an older version? You also get everything added since yours.",
      },
      safety: {
        heading: "What the installer touches",
        points: [
          { icon: "code", title: "Only the code", text: "It doesn’t read or change your entries." },
          { icon: "back", title: "A way back", text: "It saves your current code first." },
          { icon: "shield", title: "Custom trackers", text: "If yours was changed by hand, it stops." },
        ],
      },
    },
  ],
  help: { text: "Stuck on an update?", action: { label: "Contact GemsForge", href: "/contact/" } },
  privacy: { label: "Privacy", href: "/privacy/" },
};
