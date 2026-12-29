import type { ImageContent, LinkContent, PageMeta, TitledText } from "./types.ts";
import type { SafetyPoint } from "./updates.ts";

/**
 * Text for `/privacy/`, the privacy policy of the GemsForge Updates installer;
 * layout lives in components/pages/privacy.tsx.
 *
 * Google checks this page against what the installer does (its code is in
 * GemsForge-LLC/apps-script, `tracker-installer/`). Change this page before
 * the installer starts reading, keeping or sharing anything more.
 */
export interface PrivacyContent {
  meta: PageMeta;
  hero: { logo: ImageContent; heading: string; lead: string };
  summary: { heading: string; text: string; points: SafetyPoint[] };
  uses: { heading: string; items: TitledText[] };
  /** Longer answers, one heading each. Links sit outside `text`, because Site content edits it as plain text. */
  sections: (TitledText & { link?: LinkContent })[];
  help: { text: string; action: LinkContent };
}

export const privacyContent: PrivacyContent = {
  meta: {
    title: "GemsForge Updates privacy · GemsForge",
    description: "What the GemsForge Updates installer reads, changes, keeps and shares, and how to remove its access to your Google Account.",
  },
  hero: {
    // Decorative: the company name is beside it.
    logo: { src: "/assets/gemsforge-logo.png", alt: "", width: 52, height: 52 },
    heading: "GemsForge Updates privacy",
    lead: "Last updated 29 December 2026",
  },
  summary: {
    heading: "The short version",
    text: "GemsForge Updates is the installer that puts a new version of a GemsForge product into the copy you already have. GemsForge LLC runs it. This page covers the installer only.",
    points: [
      { icon: "lock", title: "Your entries stay private", text: "It has no permission to open your spreadsheet." },
      { icon: "copy", title: "No copies", text: "We don’t save your code or your tracker’s address." },
      { icon: "shield", title: "Never sold", text: "Not used for ads or to train AI." },
    ],
  },
  uses: {
    heading: "What it uses, and why",
    items: [
      { title: "The address you paste", text: "Finds the Apps Script project behind your tracker. We don’t keep it." },
      { title: "Your tracker’s name and code", text: "Shows you which tracker it found, and checks which version you have. We don’t keep them." },
      { title: "Permission to change Apps Script projects", text: "Saves a restore point, then installs the new code. Google’s permission covers all your projects, but the installer opens only the one you paste." },
      { title: "Permission to connect to a service", text: "Reaches Google’s own Apps Script service, and nothing else." },
    ],
  },
  sections: [
    { title: "What is kept", text: "The restore point is saved in your own Google Account, in your tracker’s project. If something fails, Google records the error, the time and a temporary ID in our Google Cloud project, so we can fix it. We don’t add your name, email or entries. Google deletes these records after about 30 days." },
    { title: "Who else sees it", text: "Nobody. The installer runs on Google’s service, so Google handles the information too, under its own privacy policy. We’d share information only if the law required it.", link: { label: "Google’s privacy policy", href: "https://policies.google.com/privacy" } },
    { title: "Remove its access", text: "Open the linked apps in your Google Account. Choose GemsForge Updates, then See details, then Remove access. Your tracker keeps working.", link: { label: "Open my linked apps", href: "https://myaccount.google.com/linkedapps" } },
    { title: "If you write to us", text: "We keep your message so we can help you. Ask us to delete it at any time." },
    { title: "Google’s rules", text: "GemsForge Updates’ use and transfer of information received from Google APIs will adhere to the Google API Services User Data Policy, including the Limited Use requirements.", link: { label: "Google’s user data policy", href: "https://developers.google.com/terms/api-services-user-data-policy" } },
    { title: "Changes to this page", text: "If the installer starts to use your information differently, we’ll update this page and its date first." },
  ],
  help: { text: "Questions about your privacy?", action: { label: "Contact GemsForge", href: "/contact/" } },
};
