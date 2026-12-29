import type { ImageContent, LinkContent, PageMeta, TitledText } from "./types.ts";

/** One step card: a picture of what the client does, in the order they do it. */
export interface UpdateStep extends TitledText {
  image: ImageContent;
}

/** An icon beside a short text; the drawings live in components/pages/updates.tsx. */
export type UpdateIcon = "code" | "back" | "shield" | "lock" | "copy" | "receipt" | "palette" | "phone" | "book";

/** One short promise with its icon; `/privacy/` uses them too. */
export interface SafetyPoint extends TitledText {
  icon: UpdateIcon;
}

/** The links that end every updates page. */
export interface UpdatesHelp {
  text: string;
  action: LinkContent;
  /** The installer's privacy policy. Google requires this link on the page that describes the installer. */
  privacy: LinkContent;
}

/** Text for one product's page, `/updates/<product>/`: its newest release, how to get it, and what changed. */
export interface ProductUpdateContent {
  meta: PageMeta;
  hero: { logo: ImageContent; heading: string; lead: string; all: LinkContent };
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
  steps: {
    heading: string;
    /** Shown above the steps only while `installer.href` is null; the `installer.contact` link follows it. */
    closed: string;
    /** Google doesn't support the installer with several accounts signed in, so this comes before anything else. */
    accounts: TitledText;
    /** A setting the client turns on once, before their first update. It sits above the steps, which repeat every time. */
    setup: UpdateStep & { label: string; link: LinkContent };
    items: UpdateStep[];
  };
  changes: { heading: string; image: ImageContent; items: TitledText[]; older: string };
  safety: { heading: string; points: SafetyPoint[] };
  help: UpdatesHelp;
}

/** One product's card on `/updates/`. */
export interface ProductCard {
  /** The card's address, `/updates/#<id>`. Products link to it from their own menus, so never change it. */
  id: string;
  name: string;
  lead: string;
  image: ImageContent;
  release: ProductUpdateContent["release"];
  link: LinkContent;
}

/** One released version in the list of latest updates. */
export interface LatestUpdate extends TitledText {
  icon: UpdateIcon;
  /** Product and version, such as "Budget Tracker 1.20.0". */
  version: string;
  date: string;
}

/** Text for `/updates/`, the landing page for every product's updates; layout lives in components/pages/updates.tsx. */
export interface UpdatesContent {
  meta: PageMeta;
  hero: { logo: ImageContent; heading: string; lead: string };
  products: ProductCard[];
  /** Newest first, across all products. Only versions clients can get. */
  latest: { heading: string; items: LatestUpdate[] };
  /**
   * What the installer does and why it asks for a Google Account. Google checks
   * this against `/privacy/` and the installer, so change all three together.
   */
  access: { heading: string; text: string; points: SafetyPoint[]; link: LinkContent };
  help: UpdatesHelp;
}

// Decorative: the company name is beside it.
const logo: ImageContent = { src: "/assets/gemsforge-logo.png", alt: "", width: 52, height: 52 };
const help: UpdatesHelp = {
  text: "Stuck on an update?",
  action: { label: "Contact GemsForge", href: "/contact/" },
  privacy: { label: "Privacy", href: "/privacy/" },
};

export const budgetTrackerContent: ProductUpdateContent = {
  meta: {
    title: "Budget Tracker updates · GemsForge",
    description: "The newest version of the GemsForge Budget Tracker, what changed, and how to update the tracker you already have.",
  },
  hero: {
    logo,
    heading: "Budget Tracker updates",
    lead: "New features, installed in the tracker you already have. Your entries stay.",
    all: { label: "All updates", href: "/updates/" },
  },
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
    closed: "These steps are for when the installer opens. Need the update now?",
    accounts: { title: "More than one Google account?", text: "Open this page in a private window. Sign in only to the account that has your tracker." },
    setup: {
      label: "First time only",
      image: { src: "/assets/updates/step-setting.png", alt: "", width: 260, height: 88 },
      title: "Turn on one Google setting",
      text: "Open your Apps Script settings with the Google account you use for your tracker. Choose Google Apps Script API, then turn it on.",
      link: { label: "Open Apps Script settings", href: "https://script.google.com/home/usersettings" },
    },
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
  help,
};

export const updatesContent: UpdatesContent = {
  meta: {
    title: "Updates · GemsForge",
    description: "Every GemsForge product update in one place: the newest versions, what changed, and how to get them.",
  },
  hero: { logo, heading: "GemsForge Updates", lead: "Everything new, in one place. Pick your product to see what’s new." },
  products: [
    {
      id: "budget-tracker",
      name: "Budget Tracker",
      lead: "Bills, spending, accounts and taxes in one Google Sheet.",
      image: budgetTrackerContent.image,
      release: budgetTrackerContent.release,
      link: { label: "See what’s new and update", href: "/updates/budget-tracker/" },
    },
  ],
  latest: {
    heading: "Latest updates",
    items: [
      { icon: "receipt", version: "Budget Tracker 1.20.0", date: "28 December 2026", title: "Taxes in one tab", text: "Tax Profile, form icons, your own logo, and the Pink and Patriot palettes." },
      { icon: "book", version: "Budget Tracker 1.14.1", date: "24 December 2026", title: "Shorter help", text: "How to use this template is shorter and links to the setup guide." },
      { icon: "palette", version: "Budget Tracker 1.14.0", date: "23 December 2026", title: "Ten more color palettes", text: "Each one comes in light and dark." },
      { icon: "book", version: "Budget Tracker 1.13.0", date: "22 December 2026", title: "Setup guide link", text: "Open the setup guide from Settings." },
    ],
  },
  access: {
    heading: "Why the installer asks for Google access",
    text: "The GemsForge Updates installer puts a new version into the product you already have. Google asks you to allow two things: changing Apps Script projects, and connecting to a service, which is only Google’s own Apps Script service.",
    points: [
      { icon: "code", title: "To install the update", text: "It checks your version, saves a restore point and replaces the code." },
      { icon: "lock", title: "Not your entries", text: "It has no permission to open your spreadsheet." },
      { icon: "shield", title: "Only the one you choose", text: "Google’s permission covers all your Apps Script projects, but the installer opens only the code of the tracker you choose." },
    ],
    link: { label: "Read the privacy policy", href: "/privacy/" },
  },
  help,
};
