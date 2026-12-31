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
  /** The privacy policy of the installer that asks for Google access. Google requires this link on the pages that describe that installer; others leave it out. */
  privacy?: LinkContent;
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
   * The update button. With `href` null and no `downloads`, the update isn't open to clients,
   * so the page shows `closed` and a contact link instead of a button that
   * leads to a page they can't open.
   */
  installer: {
    label: string;
    href: string | null;
    /** Files to download instead of opening `href`, one per kind of computer. */
    downloads?: LinkContent[];
    note: string;
    closed: string;
    contact: LinkContent;
  };
  steps: {
    heading: string;
    /** Shown above the steps only while the update isn't open; the `installer.contact` link follows it. */
    closed: string;
    /** Read before anything else, such as what to do when several Google accounts are signed in. */
    tip: TitledText;
    /** A setting the client turns on once, before their first update. It sits above the steps, which repeat every time. */
    setup?: UpdateStep & { label: string; link: LinkContent };
    items: UpdateStep[];
    /** An add-on that updates another way, below the steps. */
    extra?: TitledText;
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
  /**
   * Newest first, across all products. Only versions clients can get.
   * The first five show; `more` opens the rest and `less` closes them again (#588).
   */
  latest: { heading: string; more: string; less: string; items: LatestUpdate[] };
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
  release: { label: "Newest version", version: "1.22.1", date: "29 December 2026" },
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
    tip: { title: "More than one Google account?", text: "Open this page in a private window. Sign in only to the account that has your tracker." },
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
    image: { src: "/assets/updates/tracker-services.jpg", alt: "The Services tab with sample data. Disney+ and Apple Music are marked as included in the Verizon Wireless bill.", width: 804, height: 388, loading: "lazy" },
    items: [
      { title: "Services on one bill", text: "Streaming on your phone plan? Choose the bill that includes it, so it counts once." },
      { title: "Update an account", text: "Correct its last four digits, links or notes from the tracker sidebar." },
      { title: "Your version, easy to find", text: "Settings shows your version and its date, with a link to this page." },
      { title: "Clearer empty cards", text: "More cards say Not recorded instead of $0 when a number is missing." },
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

/**
 * The client AI kit (GemsForge/platform, clients/kit). `version` is the kit's
 * VERSION file on `master`; `step-kit-check.png` and `changes.image` show it too.
 * Its installers are in public/downloads/ai-workspace/<version>/, taken from a
 * "Client kit installers" run in that repository.
 */
export const aiWorkspaceContent: ProductUpdateContent = {
  meta: {
    title: "AI Workspace updates · GemsForge",
    description: "The newest version of the GemsForge AI Workspace, what changed, and how to update the one you already have.",
  },
  hero: {
    logo,
    heading: "AI Workspace updates",
    lead: "New skills and protections, added to the workspace you already have. Your files stay.",
    all: { label: "All updates", href: "/updates/" },
  },
  image: { src: "/assets/updates/ai-workspace-start.jpg", alt: "The Start Here guide’s checklist, with the first four setup steps done.", width: 672, height: 344 },
  release: { label: "Newest version", version: "1.8.0", date: "30 December 2026" },
  installer: {
    label: "Update my workspace",
    href: null,
    downloads: [
      { label: "Download for Windows", href: "/downloads/ai-workspace/1.8.0/GemsForge-My-AI-Kit-Setup.exe" },
      { label: "Download for Mac", href: "/downloads/ai-workspace/1.8.0/GemsForge-My-AI-Kit.pkg" },
    ],
    note: "Use the computer your workspace is on.",
    closed: "Ask us for the newest installer, and say if you use Windows or a Mac.",
    contact: { label: "Contact GemsForge", href: "/contact/" },
  },
  steps: {
    heading: "How to update",
    closed: "You need the newest installer first. Don’t have it?",
    tip: {
      title: "Did your computer stop the installer?",
      text: "If you downloaded it from this page, you can open it. On Windows, choose More info, then Run anyway. On a Mac, choose Done, open Privacy & Security in System Settings, then choose Open Anyway.",
    },
    items: [
      { image: { src: "/assets/updates/step-kit-run.png", alt: "", width: 300, height: 88 }, title: "Run the installer", text: "Open the file you downloaded and follow the screens. It finds your workspace and updates it." },
      { image: { src: "/assets/updates/step-kit-guard.png", alt: "", width: 300, height: 88 }, title: "Trust your guard", text: "In Codex, open Settings, then Hooks. Trust the two My AI Kit guard hooks." },
      { image: { src: "/assets/updates/step-kit-check.png", alt: "", width: 300, height: 88 }, title: "Check your setup", text: "In a new chat, send “Check my setup”. Look for version 1.8.0 and “Your guard is on”." },
    ],
    extra: { title: "Added My AI Kit extras?", text: "They update in the ChatGPT app. Open Settings, then Plugins, then Marketplace, and choose Upgrade." },
  },
  changes: {
    heading: "What’s new",
    image: { src: "/assets/updates/ai-workspace-check.jpg", alt: "A sample answer to “Check my setup”: the guard and boundary are on, and the kit version is 1.8.0.", width: 716, height: 379, loading: "lazy" },
    items: [
      { title: "Help with your accounts", text: "Say “Check my accounts” to see what each one does, what’s due and what needs fixing. You do the signing in and paying." },
      { title: "A guard for your files", text: "It stops Codex before it deletes or sends something, or opens a client’s file you didn’t name." },
      { title: "A boundary", text: "Codex asks before it works outside your workspace." },
      { title: "Skills of your own", text: "Say “Make this a skill” to save a job you repeat." },
      { title: "A guide that keeps track", text: "Start Here shows what’s done, what’s next and what you can skip." },
    ],
    older: "On an older version? You also get everything added since yours.",
  },
  safety: {
    heading: "What an update leaves alone",
    points: [
      { icon: "lock", title: "Your files", text: "It never deletes or moves them." },
      { icon: "back", title: "A way back", text: "It keeps a copy of any file it replaces." },
      { icon: "book", title: "Your own skills", text: "The ones you made stay as they are." },
    ],
  },
  help: { text: help.text, action: help.action },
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
    {
      id: "ai-workspace",
      name: "AI Workspace",
      lead: "Codex in the ChatGPT app, set up with your rules, folders and job skills.",
      image: aiWorkspaceContent.image,
      release: aiWorkspaceContent.release,
      link: { label: "See what’s new and update", href: "/updates/ai-workspace/" },
    },
  ],
  latest: {
    heading: "Latest updates",
    more: "Show older updates",
    less: "Hide older updates",
    items: [
      { icon: "book", version: "AI Workspace 1.8.0", date: "30 December 2026", title: "Help with your accounts", text: "A skill for what each account does, renewals and problems." },
      { icon: "book", version: "AI Workspace 1.7.2", date: "29 December 2026", title: "A clearer website chapter", text: "Start Here now says which clients it’s for." },
      { icon: "receipt", version: "Budget Tracker 1.22.1", date: "29 December 2026", title: "Services on one bill", text: "Count a bundled service once, update an account, and see your version in Settings." },
      { icon: "receipt", version: "Budget Tracker 1.20.0", date: "28 December 2026", title: "Taxes in one tab", text: "Tax Profile, form icons, your own logo, and the Pink and Patriot palettes." },
      { icon: "book", version: "Budget Tracker 1.14.1", date: "24 December 2026", title: "Shorter help", text: "How to use this template is shorter and links to the setup guide." },
      { icon: "palette", version: "Budget Tracker 1.14.0", date: "23 December 2026", title: "Ten more color palettes", text: "Each one comes in light and dark." },
      { icon: "shield", version: "AI Workspace 1.7.0", date: "22 December 2026", title: "A guard for your files", text: "Stops Codex before it deletes or sends something." },
      { icon: "book", version: "Budget Tracker 1.13.0", date: "22 December 2026", title: "Setup guide link", text: "Open the setup guide from Settings." },
      { icon: "book", version: "AI Workspace 1.6.0", date: "21 December 2026", title: "A guide that keeps track", text: "Skills of your own, and a Start Here checklist." },
    ],
  },
  access: {
    heading: "Why the Budget Tracker installer asks for Google access",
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
