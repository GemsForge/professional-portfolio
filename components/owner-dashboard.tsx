"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { BarList, Button, DayTimeline, ProcessMap, SectionHeading, SectionNav, StageBoard, StatTile, StatusCard, StatusKey as KitStatusKey, StatusPill, TimeBadge, type DashStatus } from "@gemsforge/ui";
import { Loading } from "@/components/ui-states";
import { StudioSelect } from "@/components/studio-form";
import { createPortal } from "react-dom";
import {
  DASHBOARD_TIME_ZONE,
  OWNER_DASHBOARD_API,
  activityGrid,
  calendarWeek,
  cronLines,
  panelSummary,
  shortAnswer,
  friendlyError,
  sourceStatuses,
  ageText,
  CALENDAR_WEEKS_AROUND,
  dateText,
  dayKey,
  hostedAccountNote,
  kpiCards,
  leadsSection,
  list,
  notSetUp,
  notionMatchText,
  num,
  projectFilters,
  recentActivity,
  refreshStatus,
  safeUrl,
  sectionNote,
  str,
  toDate,
  todayItems,
  weekTrend,
  type DashboardSnapshot,
  type KpiCard,
  type Section,
  type TodayItem,
  type Tone,
  statusTone,
  sectionShown,
} from "@/lib/owner-dashboard";
import { isRulesInventory, rulesState, type RulesRepo } from "@/lib/shared-rules";
import { devicesStale, type DeviceReport } from "@/lib/owner-dashboard-devices";
import { splitDue, timeLogTone, type TimeLogValue } from "@/lib/owner-dashboard-status";
import { docHealthTodayItem, docHealthView, limitsTodayItem, limitsView, ownerWaitGroups, ownerWaitsTodayItem, releaseGapRows, sourceAges, staleText, staleTodayItem } from "@/lib/owner-dashboard-workspace";
import { requestJson } from "@/lib/homepage-content";
import { forProject, readActivity, readAppsScript, readDriveCleanup, readInboxThreads, readMail, readMailLabels, readCalendar, readDocuments, readGoals, readHosted, readHours, readBooking, readNotebooks, readProjectFolders, readProjects, readPrsOpened, readRawSecrets, readRecaps, readRenewals, RENEWAL_DAYS, readRecentDrive, readRecentPages, readRulesProof, readSection, readServices, readMailVolume, readScriptProperties, readAgentSchedules, readThreads, readSharedSkills, readSites, readTasks, readUiComponents } from "@/lib/dashboard-sources/snapshot";
import { ReleaseButton } from "@/components/owner-dashboard-release";
import { GoalButton } from "@/components/owner-dashboard-goal";
import { IntegrationRegisterPanel } from "@/components/integration-register";
import { useStudioActionsSlot } from "@/hooks/use-studio-actions-slot";
import { useDashboardFullScreen } from "@/hooks/use-dashboard-full-screen";
import { ownerReleaseActions, projectDashboard, projectDashboardHref, projectLogo, type ProjectDashboardConfig } from "@/lib/owner-dashboard-projects";
import {
  DASHBOARD_PICKER, STALE_STORY_DAYS, chainBreaks, daysOld, deliveryStories, googleSites, inProgressStories, mergedSince, mergesPerDay, openPulls, plannedStories,
  projectSections, projectShortAnswer, projectToday, releasesWaiting, rulesCoverage, savedDelivery, staleWork, storiesComplete, unreadRepos, urgentFirst,
  type ChainBreak, type PickerOption, type RepoStory,
} from "@/lib/owner-dashboard-pages";
import { boardRows, todayLanes } from "@/lib/studio-today";

/** Recent items shown before "Show all"; kept short so the panel never dominates the page. */
const RECENT_PAGE = 5;
/** How often an open, visible tab reloads the saved view (#269). The cron writes every 5 minutes. */
const RELOAD_MS = 60_000;
/** Plain names for the source group a "Refresh now" click ran (#439). */
const GROUP_LABELS: Record<string, string> = { notion: "Notion", github: "GitHub", cloudflare: "Cloudflare and Google", progress: "goals and hours", workspace: "workspace health" };
/** Weekday labels for the activity grid rows (Sunday first, as the saved weeks are). */
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Icon shape per status (#370, GemsForge dashboard kit): each status has its own shape as well as its own colour and line style. */
const TONE_ICON: Record<Tone, string> = { ok: "✓", warn: "!", bad: "✕", quiet: "○" };

/**
 * Status icon for a Today item or key row (#370). Decorative: the item's text
 * already says what it means, so the icon is hidden from screen readers.
 */
function ToneIcon({ tone }: { tone: Tone }) {
  return <span className="dash-tone-icon" aria-hidden="true">{TONE_ICON[tone]}</span>;
}

/**
 * Section icons (#373): the AI Workspace page's icon squares, one per panel, so each
 * section is recognisable before its title is read. Decorative (aria-hidden); the
 * title names the section. Stroke paths from the GemsForge dashboard kit.
 */
const PANEL_ICON: Record<string, string> = {
  goals: '<path d="M5 21V4h11l-2 4 2 4H5"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>',
  hosted: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  projects: '<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2z"/><path d="M9 4v14M15 6v14"/>',
  devtime: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  recent: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  leads: '<circle cx="9" cy="8" r="3.5"/><path d="M2 21a7 7 0 0 1 14 0"/><circle cx="17" cy="9" r="2.5"/><path d="M17 14a5 5 0 0 1 5 5"/>',
  recaps: '<path d="M22 2 11 13M22 2l-7 20-4-9-9-4z"/>',
  drive: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>',
  "notion-pages": '<path d="M4 4h6a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H4zM20 4h-6a3 3 0 0 0-3 3"/><path d="M20 4v14h-7"/>',
  sites: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/><path d="m9 12 2 2 4-4"/>',
  folders: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  devices: '<rect x="2" y="4" width="14" height="10" rx="2"/><path d="M6 18h6M9 14v4M20 8v10M17 15l3 3 3-3"/>',
  project: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  gauge: '<path d="M4 18a8 8 0 1 1 16 0"/><path d="m12 18 4-6"/>',
  limits: '<path d="M4 18a8 8 0 1 1 16 0"/><path d="m12 18 4-6"/>',
  clients: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/><path d="m9 15 2 2 4-4"/>',
  stale: '<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17h.01"/>',
  "release-gap": '<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="12" r="2.5"/><path d="M6 8.5v7M8.5 6h3a4 4 0 0 1 4 4"/>',
  docs: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="m9 14 2 2 4-4"/>',
  waits: '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 11-5.7"/><circle cx="18" cy="17" r="4"/><path d="M18 15v2l1.5 1"/>',
  footers: '<path d="M4 20h16"/><path d="m14 4 6 6-8 8H6v-6z"/><path d="m11 7 6 6"/>',
  pulls: '<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M6 8.5v7M18 15.5V9a3 3 0 0 0-3-3h-4"/>',
  merges: '<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="12" r="2.5"/><path d="M6 8.5v7M8.5 6h3a4 4 0 0 1 4 4"/>',
  today: '<path d="M5 21V4h11l-2 4 2 4H5"/>',
  breaks: '<path d="M9 17H7A5 5 0 0 1 7 7h2M15 7h2a5 5 0 0 1 0 10h-2"/><path d="M4 4l16 16"/>',
  day: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  progress: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  "stale-work": '<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17h.01"/>',
  "rule-map": '<circle cx="5" cy="12" r="2.5"/><circle cx="19" cy="6" r="2.5"/><circle cx="19" cy="18" r="2.5"/><path d="M7.5 12h4l5-5M11.5 12l5 5"/>',
  "shared-rules": '<path d="M4 4h6a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H4zM20 4h-6a3 3 0 0 0-3 3"/><path d="M20 4v14h-7"/>',
  "ui-library": '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  sources: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
};

/** Main-view icon for each project page panel (#470). */
const PROJECT_PANEL_ICON: Record<string, string> = { today: "today", lanes: "release-gap", hours: "devtime", planned: "goals", pulls: "pulls", folders: "folders", "google-sites": "hosted", "apps-script": "docs", "raw-secrets": "limits", booking: "calendar", notebooks: "docs" };
/** Icons for the #509 Google picks and the #510 renewals list, borrowed from the panel each one sits beside. */
const PICK_PANEL_ICON: Record<string, string> = { "mail-labels": "recaps", unanswered: "recaps", "drive-cleanup": "drive", renewals: "calendar" };

/** Icon square for a panel heading (#373). Unknown ids fall back to the project icon. */
function PanelIcon({ id }: { id: string }) {
  // A project page panel uses the matching main-view icon where there is one (#470), otherwise the project icon.
  const key = id.replace(/^dash-/, "").replace(/^project-(.*)/, (_, name: string) => PROJECT_PANEL_ICON[name] ?? "project");
  return <span className="dash-panel-icon" aria-hidden="true"><svg viewBox="0 0 24 24" dangerouslySetInnerHTML={{ __html: PANEL_ICON[PICK_PANEL_ICON[key] ?? key] ?? PANEL_ICON.project }} /></span>;
}

/**
 * Link for a Today item (#359): a `#` link jumps to a panel on this page in the same tab;
 * anything else is a source in another tool and opens in a new tab.
 */
function TodayLink({ url, children }: { url: string; children: ReactNode }) {
  // In-page and same-site links (a project page's chain break pointing at the Overview's Limits card) stay in this tab.
  return url.startsWith("#") || url.startsWith("/") ? <a href={url}>{children}</a> : <a href={url} target="_blank" rel="noopener noreferrer">{children}</a>;
}

/**
 * This page's four tones on the library's three statuses (#430): `quiet` ("Not connected") is no data
 * rather than a status, so it has no library twin and keeps the page's own faint chip.
 */
const KIT_STATUS: Record<Tone, DashStatus | null> = { ok: "ok", warn: "watch", bad: "broken", quiet: null };

/** A status chip (#430): the library's StatusPill (icon, word, line) for ok, warn and bad; the page's faint chip for quiet. */
function ToneChip({ tone, children }: { tone: Tone; children: string }) {
  const status = KIT_STATUS[tone];
  return status ? <StatusPill status={status} label={children} /> : <span className="dash-chip dash-chip-quiet">{children}</span>;
}

/** Library icon (dashboard kit set) per section icon name used on this page (#430); a kit name passes through as it is (#470). */
const KIT_ICON: Record<string, string> = { user: "user", projects: "map", chart: "chart", gauge: "gear", calendar: "cal", recent: "bolt", sites: "shield", leads: "users" };

/** A section's heading id (#470), shared by its heading and the Sections links: `dash-sec-` and the title in kebab case. */
const sectionId = (title: string) => `dash-sec-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;

/**
 * A page section in the Project status page's style (#375): the library's SectionHeading (#430: icon badge,
 * Georgia heading outside the cards and a one-line explanation), then the section's content.
 */
function KitSection({ icon, title, sub, startOpen = false, children }: { icon: string; title: string; sub: string; startOpen?: boolean; children: ReactNode }) {
  const id = sectionId(title);
  const phone = useSyncExternalStore(subscribePhoneWidth, readPhoneWidth, () => false);
  const [open, setOpen] = useState(startOpen);
  const bodyId = `${id}-body`;
  /** The element to scroll to once the section has opened: it can't scroll into view while the section is folded (QA on #470). */
  const pending = useRef<HTMLElement | null>(null);
  // A Today link to a panel inside a folded section, or a Sections link to its heading (#470), opens that section first (#502).
  useEffect(() => {
    if (!phone) return;
    const reveal = (hash: string) => {
      const body = document.getElementById(bodyId);
      const target = hash.length > 1 ? document.getElementById(decodeURIComponent(hash.slice(1))) : null;
      if (!body || !target || !(body.contains(target) || target.id === id)) return;
      pending.current = target;
      setOpen(true);
      // Already open: no re-render follows, so scroll now.
      if (!body.hidden) requestAnimationFrame(() => { pending.current = null; target.scrollIntoView(); });
    };
    const onClick = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest?.("a[href^='#']");
      if (link) reveal(link.getAttribute("href") ?? "");
    };
    const onHash = () => reveal(window.location.hash);
    onHash();
    document.addEventListener("click", onClick);
    window.addEventListener("hashchange", onHash);
    return () => { document.removeEventListener("click", onClick); window.removeEventListener("hashchange", onHash); };
  }, [phone, bodyId, id]);
  // Scroll once the opened section has drawn, so the target has a place on the page.
  useEffect(() => {
    if (!open || !pending.current) return;
    const target = pending.current;
    pending.current = null;
    requestAnimationFrame(() => target.scrollIntoView());
  }, [open]);
  return (
    <section className={phone ? "dash-sec dash-sec-fold" : "dash-sec"} aria-labelledby={id}>
      <div className="dash-sec-top">
        <SectionHeading id={id} title={title} sub={sub} icon={KIT_ICON[icon] ?? icon} />
        {phone ? (
          <Button className="dash-sec-toggle" variant="outline" tone="neutral" aria-expanded={open} aria-controls={bodyId} onPress={() => setOpen((was) => !was)}>
            {open ? "Hide" : "Show"}<span className="visually-hidden"> {title}</span>
          </Button>
        ) : null}
      </div>
      <div id={bodyId} className="dash-sec-body" hidden={!sectionShown(phone, open)}>{children}</div>
    </section>
  );
}

/** Phone width for folding sections (#502); matches the phone layer in studio.css. */
const PHONE_QUERY = "(max-width: 700px)";
const subscribePhoneWidth = (onChange: () => void) => {
  const query = window.matchMedia(PHONE_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};
const readPhoneWidth = () => window.matchMedia(PHONE_QUERY).matches;

/** KPI card tone on the library's StatTile tones (#430); healthy and stale numbers keep the neutral accent colour. */
const KPI_STATUS: Record<"healthy" | "attention" | "broken" | "stale", "neutral" | DashStatus> = { healthy: "neutral", attention: "watch", broken: "broken", stale: "neutral" };

/** The status key's word for each tone (#375), used on the numbered cards. */
const TONE_WORD: Record<Tone, string> = { ok: "Fine", warn: "Needs you", bad: "Broken", quiet: "Not connected" };

/** Library icon per source card (#375, #430: names from the dashboard kit set). */
const SOURCE_ICON: Record<string, string> = {
  tasks: "cal", projects: "map", calendar: "cal", mail: "send", cloudflare: "shield", hosted: "plug",
  activity: "bolt", goals: "flag", devtime: "clock", recaps: "send", drive: "file", notionPages: "book", documents: "folder",
};

/** A project's logo in front of its name (#377). Decorative: the name is always written next to it. */
function ProjectLogoMark({ name, size = 28 }: { name: string; size?: number }) {
  const logo = projectLogo(name);
  return logo.src
    ? <img className={`dash-plogo dash-plogo-${logo.key}`} src={logo.src} alt="" width={size} height={size} />
    : <span className={`dash-plogo dash-plogo-${logo.key} dash-plogo-mark`} style={{ width: size, height: size }} aria-hidden="true">{logo.mark}</span>;
}

/** Plain-words meaning of each status, shown before the numbers (#370, dashboard kit "status key"). */
const STATUS_KEY: { tone: Tone; name: string; meaning: string; words: string }[] = [
  { tone: "ok", name: "Fine", meaning: "Running as planned. Nothing to do.", words: "Current, Healthy, Tracked, All synced, Up to date" },
  { tone: "warn", name: "Needs you", meaning: "Ready, but only you can take the next step.", words: "Needs a look, Check source, Behind, Stale, to sync" },
  { tone: "bad", name: "Broken", meaning: "Stuck or overdue until it's fixed.", words: "Overdue, Blocked, Over a week behind" },
  { tone: "quiet", name: "Not connected", meaning: "No data yet. Connect or refresh the source.", words: "Not set up, Unavailable, Not read yet" },
];

/**
 * Status key (#370): the library's StatusKey (#430) for the three statuses, each pairing a colour with an
 * icon, a line style and a word, so no status relies on colour alone. "Shows as" lists the chip words on the
 * page that carry that status. "Not connected" is no data rather than a status, so the library key has no
 * box for it; it follows as one line with its own faint ring.
 */
function StatusKey() {
  const labels = Object.fromEntries(STATUS_KEY.flatMap((row) => {
    const status = KIT_STATUS[row.tone];
    return status ? [[status, { label: row.name, meaning: <>{row.meaning} <span className="dash-key-words">Shows as: {row.words}</span></> }]] : [];
  }));
  const quiet = STATUS_KEY.find((row) => row.tone === "quiet")!;
  return (
    <>
      <KitStatusKey labels={labels} label="What the colours mean" className="dash-key" />
      <p className="dash-key-quiet"><ToneIcon tone="quiet" /><span><b>{quiet.name}</b> {quiet.meaning} <span className="dash-key-words">Shows as: {quiet.words}</span></span></p>
    </>
  );
}

/**
 * Keeps a long list inside its card (#300): shows the first `max` items (two on the dashboard) and
 * scrolls the rest within the card. The cap is measured from the rendered
 * items (they vary in height), and re-measured when the list resizes. When
 * it scrolls, the region is focusable and labelled so keyboards can scroll it.
 */
function CappedList({ max, label, children }: { max: number; label: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [scrolls, setScrolls] = useState(false);
  useEffect(() => {
    const element = box.current;
    const list = element?.firstElementChild as HTMLElement | null;
    if (!element || !list) return;
    const measure = () => {
      const items = list.children;
      if (items.length <= max) { element.style.maxHeight = ""; setScrolls(false); return; }
      const last = (items[max - 1] as HTMLElement).getBoundingClientRect();
      element.style.maxHeight = `${Math.ceil(last.bottom - list.getBoundingClientRect().top)}px`;
      setScrolls(true);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => observer.disconnect();
  }, [max, children]);
  return (
    <div ref={box} className={scrolls ? "dash-scroll dash-scroll-on" : "dash-scroll"} tabIndex={scrolls ? 0 : undefined} role={scrolls ? "region" : undefined} aria-label={scrolls ? label : undefined}>
      {children}
    </div>
  );
}

/**
 * A value with an explanation (#300): the text shows as a tooltip on hover and
 * is also read by screen readers after the value, so it never depends on a mouse.
 */
function Hint({ text, className, children }: { text: string; className?: string; children: ReactNode }) {
  return (
    <span className={className} title={text}>
      {children}<span className="visually-hidden"> ({text})</span>
    </span>
  );
}

/**
 * One panel: heading, a summary chip, then its list. A stale warning stays at the top;
 * the routine "updated" note sits in small text at the card's base.
 * When the panel has a source, its title is the link (#339: the owner found separate "Open …" links
 * distracting); `source.label` becomes the link's hidden description, and `source.sameTab` keeps
 * in-site links such as the Messenger in the same tab. The panel's region is named by the title alone
 * (`${id}-title`), so landmark lists don't repeat the link's description.
 * `wide` spans both grid columns; `tall` keeps one column and spans two rows (#300).
 */
function Panel({ id, title, summary, summaryTone, summaryHint, part, name, source, wide, tall, stale, liveNote, children }: {
  id: string; title: string; summary: string; summaryTone?: "warn" | "bad"; summaryHint?: string; part: Section; name: string;
  source?: { href: string | null; label: string; sameTab?: boolean }; wide?: boolean; tall?: boolean;
  /** Stale data warning (#360), such as "Stale: last update Dec 9 (4 days ago)"; shown when the source is old but didn't fail. */
  stale?: string;
  /** For a panel read live instead of from the snapshot (PORT-312): its own note, since "last saved data" doesn't apply. */
  liveNote?: { text: string; stale: boolean; title?: string };
  children: ReactNode;
}) {
  const note = liveNote ?? sectionNote(part, name);
  // "Not set up" means no data yet, so it wears the key's Not connected tone (#370), not a warning.
  const tone = /^Not set up/.test(summary) ? "quiet" : summaryTone;
  return (
    <section className={`${wide ? "dash-panel dash-wide" : tall ? "dash-panel dash-tall" : "dash-panel"} dash-panel-${tone ?? "ok"}`} aria-labelledby={`${id}-title`}>
      <div className="dash-panel-head">
        <PanelIcon id={id} />
        <h2 id={`${id}-heading`}>
          {source?.href ? (
            <a className="dash-title-link" href={source.href} {...(source.sameTab ? {} : { target: "_blank", rel: "noopener noreferrer" })}>
              <span id={`${id}-title`}>{title}</span><span className="dash-title-arrow" aria-hidden="true">{source.sameTab ? "→" : "↗"}</span>
              <span className="visually-hidden">: {source.label}{source.sameTab ? "" : " (opens in a new tab)"}</span>
            </a>
          ) : <span id={`${id}-title`}>{title}</span>}
        </h2>
        {/* The hint explains a count; a chip saying "Not set up" or "Unavailable" needs none. */}
        {summaryHint && !part.error && part.value !== null ? <Hint text={summaryHint}>{tone ? <ToneChip tone={tone}>{summary}</ToneChip> : <span className="dash-chip">{summary}</span>}</Hint>
          : tone ? <ToneChip tone={tone}>{summary}</ToneChip> : <span className="dash-chip">{summary}</span>}
      </div>
      {note.stale ? <p className="dash-note dash-note-stale" title={note.title}>{note.text}</p> : null}
      {stale && !note.stale ? <p className="dash-note dash-note-stale dash-stale-warning"><span aria-hidden="true">⚠ </span>{stale}</p> : null}
      {children}
      {note.stale ? null : <p className="dash-note dash-updated dash-time" title={note.title}>{note.text}</p>}
    </section>
  );
}

/** Host logos (#300), small SVG files in `public/assets/hosts/`; a host without one shows its name only. */
const HOST_LOGOS: Record<string, { src: string; name: string }> = {
  cloudflare: { src: "/assets/hosts/cloudflare.svg", name: "Cloudflare Workers" },
  azure: { src: "/assets/hosts/azure.svg", name: "Azure Static Web Apps" },
  "google-sites": { src: "/assets/hosts/google-sites.svg", name: "Google Sites" },
};

/**
 * Host cell of a Hosted projects row (#300): the host's logo and name, then the kind.
 * Rows saved before #300 carry no host, so Workers and Pages projects are read as Cloudflare.
 */
function HostCell({ host, platform, kind }: { host: string; platform: string; kind: string }) {
  const id = host || (platform === "Worker" || platform === "Pages" ? "cloudflare" : "other");
  const logo = HOST_LOGOS[id];
  const name = id === "cloudflare" ? `Cloudflare ${platform === "Pages" ? "Pages" : "Workers"}` : logo?.name ?? platform;
  return (
    <span className="dash-host">
      {logo ? <img src={logo.src} alt={name} width={16} height={16} /> : null}
      <span aria-hidden={logo ? "true" : undefined}>{name}</span>
      <span className="dash-muted">· {kind}</span>
    </span>
  );
}

/**
 * Device ↔ cloud sync (#300): what the Mac's reporter last saw: git repositories
 * with uncommitted, unpushed or behind work, each sync client's pending and
 * failed files, and (cloud-side, from the Google tick) whether the GemsForge Time Log
 * is behind. Repositories are listed only when they need attention. A Mac report
 * over an hour old is stale. A Time Log section saved empty without an error means
 * no `TimeLogSheetId` is set (#304) and reads "Not set up".
 */
function DeviceSyncPanel({ part, timeLog, now }: { part: Section; timeLog: Section; now: Date }) {
  const report = part.value as DeviceReport | null;
  const stale = devicesStale(part, now);
  const repos = (report?.repos ?? []).filter((repo) => repo.error || repo.uncommitted || repo.unpushed || repo.behind);
  const providers = report?.providers ?? [];
  const log = timeLog.value as TimeLogValue | null;
  const logTone = log ? timeLogTone(log, now) : null;
  const issues = repos.length + providers.filter((p) => p.failed || p.pending).length + (logTone && logTone !== "ok" ? 1 : 0);
  const summary = !report ? (part.error === "Not set up" ? "Not set up" : "Unavailable") : stale ? "Stale" : issues ? `${issues} to sync` : "All synced";
  const age = part.updatedAt ? `Reported by ${report?.device ?? "the Mac"} · ${ageText(part.updatedAt, now)}` : "";
  return (
    <section className={`dash-panel dash-panel-${!report || stale ? "quiet" : issues ? "warn" : "ok"}`} aria-labelledby="dash-devices-heading">
      <div className="dash-panel-head">
        <PanelIcon id="dash-devices" />
        <h2 id="dash-devices-heading">Device ↔ cloud sync</h2>
        <ToneChip tone={!report || stale ? "quiet" : issues ? "warn" : "ok"}>{summary}</ToneChip>
      </div>
      {/* Time Log behind (#300): read from the Sheet by the Worker, so it shows without the Mac reporter. */}
      <div className="dash-timelog">
        <span className="dash-item-title">{log?.sheetUrl ? <a href={log.sheetUrl} target="_blank" rel="noopener noreferrer">GemsForge Time Log<span className="visually-hidden"> (opens in a new tab)</span></a> : "GemsForge Time Log"}</span>
        <span className="dash-meta">
          {log ? <Hint text={log.lastLogged ? `Last logged ${dateText(log.lastLogged)}${log.lastCommitDay ? `; last commit ${dateText(log.lastCommitDay)}` : ""}. Amber when older than the last commit or 2 days; red after 7 days.` : "Nothing logged yet in Blocks or Manual log."} className={`dash-tag dash-status-${logTone === "bad" ? "blocked" : logTone === "warn" ? "active" : "other"}`}>{logTone === "ok" ? "Up to date" : logTone === "bad" ? "Over a week behind" : "Behind"}</Hint> : <span className="dash-tag dash-status-other">{timeLog.error ? "Unavailable" : timeLog.updatedAt ? "Not set up" : "Not read yet"}</span>}
          {log ? <span className="dash-muted">Last logged {log.lastLogged ? dateText(log.lastLogged) : "never"}{log.lastCommitDay ? ` · last commit ${dateText(log.lastCommitDay)}` : ""}{log.weeklyNote ? ` · Weekly: ${log.weeklyNote}` : ""}</span> : null}
        </span>
      </div>
      {!report ? <p className="dash-empty">{part.error === "Not set up" ? "The Mac reporter has not sent a report yet. See Device sync setup in the refresh docs." : "The last device report could not be read."}</p> : (
        <>
          {stale ? <p className="dash-note dash-note-stale">No report for over an hour; the Mac may be asleep or the reporter stopped.</p> : null}
          <ul className="dash-list">
            {repos.map((repo) => (
              <li key={repo.name}>
                <span className="dash-item-title">{repo.name}</span>
                <span className="dash-meta">
                  {repo.error ? <Hint className="dash-tag dash-status-blocked" text="git could not read this repository">{repo.error}</Hint> : null}
                  {repo.uncommitted ? <Hint className="dash-tag dash-status-active" text="Changed or new files not committed (git status)">{repo.uncommitted} uncommitted</Hint> : null}
                  {repo.unpushed ? <Hint className="dash-tag dash-status-active" text="Commits on this branch that are not on its upstream yet">{repo.unpushed} unpushed</Hint> : null}
                  {repo.behind ? <Hint className="dash-tag dash-status-todo" text="Commits on the upstream branch not pulled here yet">{repo.behind} behind</Hint> : null}
                  {repo.branch ? <span className="dash-muted">{repo.branch}</span> : null}
                </span>
              </li>
            ))}
            {providers.map((provider) => (
              <li key={provider.name}>
                <span className="dash-item-title">{provider.name}</span>
                <span className="dash-meta">
                  {provider.failed ? <Hint className="dash-tag dash-status-blocked" text="Files changed in the last 7 days whose upload reported an error">{provider.failed} failed</Hint> : null}
                  {provider.pending ? <Hint className="dash-tag dash-status-active" text="Files changed in the last 7 days not uploaded yet">{provider.pending} pending</Hint> : null}
                  {provider.failed === 0 && provider.pending === 0 ? <Hint className="dash-tag dash-status-other" text="Every file changed in the last 7 days is uploaded">Synced</Hint> : null}
                  {provider.failed === null && provider.pending === null ? <Hint className="dash-tag dash-status-other" text="The sync state could not be read on the Mac">Unknown</Hint> : null}
                  {provider.note ? <span className="dash-muted">{provider.note}</span> : null}
                </span>
              </li>
            ))}
            {repos.length ? null : <li className="dash-empty">{report.repos.length} repositories committed, pushed and current.</li>}
          </ul>
          <p className="dash-note dash-updated dash-time">{age}</p>
        </>
      )}
    </section>
  );
}

/** Title that links out when the source gave an https link, plain text otherwise. */
function ItemTitle({ title, url }: { title: string; url: string | null }) {
  const text = title || "Untitled";
  return url ? <a className="dash-item-title" href={url} target="_blank" rel="noopener noreferrer">{text}</a> : <span className="dash-item-title">{text}</span>;
}

/** Panel chips use {@link panelSummary}: "Not set up" or "Unavailable" instead of a zero count. */
const summaryFor = panelSummary;
/** Count summary such as "3 active"; an unreadable count says so instead of showing 0. */
const countText = (value: number | null, words: string) => (value === null ? "Count unavailable" : `${value} ${words}`);

/** Reads the saved view and the live leads from the owner-only API; never cached. */
const fetchView = () => requestJson<{ snapshot: DashboardSnapshot | null; leads?: Section | null; devices?: Section | null }>(OWNER_DASHBOARD_API, { headers: { Accept: "application/json" }, cache: "no-store" });

/**
 * Fired after the project picker changes the address (#470). `history.pushState` fires no
 * `popstate`, so the page listens for this too and re-reads `?project=`.
 */
const PROJECT_EVENT = "dashboard-project";

/** Read the bookmark without a hydration mismatch or a render-triggering mount effect. */
function subscribeDashboardUrl(notify: () => void) {
  window.addEventListener("popstate", notify);
  window.addEventListener(PROJECT_EVENT, notify);
  return () => { window.removeEventListener("popstate", notify); window.removeEventListener(PROJECT_EVENT, notify); };
}
const readDashboardProject = () => new URLSearchParams(window.location.search).get("project");
const initialDashboardProject = () => null;

/**
 * Opens a picker choice (#470) as a real address change, so Back, bookmarks and reloads keep
 * working, then moves to the top so the new page starts at its title. The new view draws its
 * own picker, so focus is put back on it once it renders: a keyboard user stays where they were.
 */
function openDashboardView(slug: string) {
  const href = projectDashboardHref(slug || undefined);
  if (`${window.location.pathname}${window.location.search}` !== href) window.history.pushState(null, "", href);
  window.dispatchEvent(new Event(PROJECT_EVENT));
  window.scrollTo({ top: 0 });
  window.requestAnimationFrame(() => document.getElementById("dash-project")?.focus());
}

/** The band's date line, for example "Thursday, December 17, 2026", in the owner's time zone. */
const longDate = (now: Date) => new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: DASHBOARD_TIME_ZONE }).format(now);

/** A part with no saved section behind it (a composed card, or a pick with no source): never stale, never "current". */
const composedPart = (snapshot: DashboardSnapshot | null, hasValue = true): Section => ({ value: snapshot && hasValue ? {} : null, updatedAt: snapshot?.refreshedAt ?? null, error: null });

/**
 * The project picker (#470): the Studio's library-drawn drop-down (`StudioSelect`: the library `Field`
 * around a native select), so every page is one keyboard choice away (Tab, then the arrow keys) and
 * screen readers hear "Project, Overview (all projects)".
 */
function DashboardPicker({ value, onPick }: { value: string; onPick: (option: PickerOption) => void }) {
  return (
    <div className="dash-pick">
      <StudioSelect id="dash-project" label="Project" value={value} onChange={(next) => onPick(DASHBOARD_PICKER.find((option) => option.value === next) ?? DASHBOARD_PICKER[0])}>
        {DASHBOARD_PICKER.map((option) => <option key={option.value || "overview"} value={option.value}>{option.label}</option>)}
      </StudioSelect>
    </div>
  );
}

/** One extra number tile (#470) beside the KPI cards; a pick with no source shows a dash, "Not connected" and what it needs. */
interface ExtraTile { id: string; label: string; value: ReactNode | null; note?: string; tone?: "neutral" | DashStatus; chip?: { text: string; tone: Tone }; href?: string | null }

/** A KPI card in the band (#300, #339, #430): the library StatTile, its status chip, a stale note and, for tasks, the tasks it counted. */
function KpiTile({ kpi }: { kpi: KpiCard }) {
  return (
    <li className={`dash-kpi dash-kpi-${kpi.tone}`}>
      {/* The library's StatTile (#430) holds the number, the label and the detail; its tone colours the number. */}
      <StatTile variant="plain" tone={KPI_STATUS[kpi.tone]}
        value={kpi.hint && kpi.value !== null ? <Hint text={kpi.hint}>{kpi.value}</Hint> : kpi.value ?? "—"}
        // The whole card opens its source (#339): the label link stretches over the card; the task list stays clickable above it.
        label={kpi.sourceUrl ? <a className="dash-kpi-link" href={kpi.sourceUrl} target="_blank" rel="noopener noreferrer">{kpi.label}<span className="dash-title-arrow" aria-hidden="true">↗</span><span className="visually-hidden">: open in {kpi.sourceName} (opens in a new tab)</span></a> : kpi.label}
        note={kpi.detail} />
      <ToneChip tone={kpi.chip.tone}>{kpi.chip.text}</ToneChip>
      {/* The banner already says when everything refreshed; a stale card says why and how old its data is. */}
      {kpi.staleNote ? <span className="dash-kpi-stale-note" title={kpi.freshness}>{kpi.staleNote}</span> : null}
      {/* Tasks due (#300): the card opens the tasks it counted. */}
      {kpi.items?.length ? (
        <details className="dash-kpi-items">
          <summary>Show {kpi.items.length} task{kpi.items.length === 1 ? "" : "s"}</summary>
          {/* Grouped (#300): each goal with its GitHub stories, then each Notion list with its tasks. */}
          {[...new Set(kpi.items.map((item) => item.group))].map((group) => (
            <div key={group} className="dash-task-group">
              <h3 className="dash-task-group-name">{group}</h3>
              <ul className="dash-files">
                {kpi.items!.filter((item) => item.group === group).map((item, index) => (
                  <li key={`${item.title}-${index}`}>
                    {item.url ? <a href={item.url} target="_blank" rel="noopener noreferrer">{item.title}</a> : <span>{item.title}</span>}
                    <span className="dash-muted"> · {item.source}{item.status ? ` · ${item.status}` : ""}{item.due ? ` · ${item.overdue ? "overdue, " : ""}due ${dateText(item.due)}` : " · No due date"}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </details>
      ) : null}
    </li>
  );
}

/** An extra tile (#470): a number from a saved source, or "Not set up" before its first read. Every pick has a source since #511. */
function ExtraTileItem({ tile }: { tile: ExtraTile }) {
  const label = tile.href ? <a className="dash-kpi-link" href={tile.href} {...(tile.href.startsWith("#") ? {} : { target: "_blank", rel: "noopener noreferrer" })}>{tile.label}<span className="dash-title-arrow" aria-hidden="true">{tile.href.startsWith("#") ? "↓" : "↗"}</span>{tile.href.startsWith("#") ? null : <span className="visually-hidden"> (opens in a new tab)</span>}</a> : tile.label;
  return (
    <li className="dash-kpi dash-kpi-healthy">
      <StatTile variant="plain" tone={tile.tone ?? "neutral"} value={tile.value ?? "—"} label={label} note={tile.note} />
      {tile.chip ? <ToneChip tone={tile.chip.tone}>{tile.chip.text}</ToneChip> : tile.value === null ? <ToneChip tone="quiet">Not set up</ToneChip> : null}
    </li>
  );
}

/**
 * The page's header band (#375, #470): the title and short answer, then the owner's first-line
 * answer, "Dashboard title, date, latest refresh": the date, the latest refresh, Refresh now and
 * the project picker. Below them the number tiles and the colour key. One live region announces
 * the picker's choice and the outcome of Refresh now.
 */
function DashBand({ title, logo, answer, now, stamp, stampWarn, refreshing, onRefresh, refreshNote, pick, pickNote, onPick, cards, tiles, tilesLabel }: {
  title: string; /** A project page's own logo (#377); the GemsForge logo otherwise. */ logo?: ReactNode; answer: ReactNode; now: Date; stamp: string; stampWarn: boolean; refreshing: boolean; onRefresh: () => void;
  refreshNote: { text: string; problems: string[] } | null; pick: string; pickNote: string; onPick: (option: PickerOption) => void;
  cards: KpiCard[]; tiles: ExtraTile[]; tilesLabel: string;
}) {
  return (
    <header className="dash-band">
      <div className="dash-band-brand">
        {logo ?? <img src="/assets/gemsforge-logo.png" alt="GemsForge logo" width={64} height={64} />}
        <div>
          <h1>{title}</h1>
          <p className="dash-band-answer">{answer}</p>
        </div>
      </div>
      <div className="dash-band-row">
        <p className="dash-band-date">{longDate(now)}</p>
        <TimeBadge icon="clock" className={stampWarn ? "dash-band-stamp dash-band-stamp-warn" : "dash-band-stamp"}>{refreshing ? "Refreshing the oldest source…" : stamp}</TimeBadge>
        <Button className="dash-band-refresh" disabled={refreshing} onPress={onRefresh}>{refreshing ? "Refreshing…" : "Refresh now"}</Button>
        <DashboardPicker value={pick} onPick={onPick} />
      </div>
      {/* Result of the picker and of "Refresh now": one polite live region, so a choice is announced once. */}
      <div className={refreshNote?.problems.length ? "dash-band-note dash-band-note-warn" : "dash-band-note"} role="status">
        {refreshNote ? refreshNote.text : pickNote}
        {refreshNote?.problems.length ? <ul className="dash-problems">{refreshNote.problems.map((problem) => <li key={problem}>{problem}</li>)}</ul> : null}
      </div>
      <ul className="dash-kpis" aria-label={tilesLabel}>
        {cards.map((kpi) => <KpiTile key={kpi.id} kpi={kpi} />)}
        {tiles.map((tile) => <ExtraTileItem key={tile.id} tile={tile} />)}
      </ul>
      <h2 className="dash-band-keytitle">What the colours mean</h2>
      <StatusKey />
    </header>
  );
}

/** Today's list (#470, picked for both views): every item with its status word, most urgent first. */
function TodayList({ items, empty }: { items: TodayItem[]; empty: string }) {
  if (!items.length) return <p className="dash-muted">{empty}</p>;
  return (
    <ul className="dash-steps-other dash-today">
      {items.map((item) => {
        const label = item.time ? item.text.slice(item.time.length + 3) : item.text;
        return (
          <li key={item.text} className={`dash-other dash-other-${item.tone}`}>
            <ToneChip tone={item.tone}>{TONE_WORD[item.tone]}</ToneChip>
            <span>{item.url ? <TodayLink url={item.url}>{label}</TodayLink> : label}</span>
            {item.time ? <span className="dash-time">{item.time}</span> : null}
          </li>
        );
      })}
    </ul>
  );
}

/** Where the chain breaks, and who fixes it (#470): one library StatusCard per break, with its WhoTag. */
function ChainBreaks({ breaks, snapshot, scope }: { breaks: ChainBreak[]; snapshot: DashboardSnapshot | null; scope: string }) {
  const broken = breaks.filter((row) => row.tone === "bad").length;
  return (
    <Panel id="dash-breaks" title="Where the chain breaks, and who fixes it" summary={!snapshot ? "Not set up" : breaks.length ? `${breaks.length} ${breaks.length === 1 ? "break" : "breaks"}` : "No breaks"}
      summaryTone={broken ? "bad" : breaks.length ? "warn" : undefined} summaryHint={`Refused access, expired tokens, failed source reads and repositories ${scope} whose rules or reads are behind.`}
      part={composedPart(snapshot)} name="Chain breaks">
      {breaks.length ? (
        <ul className="dash-breaks">
          {breaks.map((row) => (
            <li key={row.id}>
              <StatusCard headingLevel={3} icon={row.tone === "bad" ? "unlink" : "eye"} tone={KIT_STATUS[row.tone] ?? "watch"} pill={row.who.tone === "agent" ? "Needs a look" : TONE_WORD[row.tone]} who={row.who}
                title={row.url ? <TodayLink url={row.url}>{row.what}</TodayLink> : row.what}>{row.why}</StatusCard>
            </li>
          ))}
        </ul>
      ) : <p className="dash-muted">{snapshot ? "Nothing is broken: every connected source and repository read." : "Appears after the first refresh."}</p>}
    </Panel>
  );
}

/**
 * Proof the rules are used (#508): merged story PRs of the last 7 days scanned for their Rules used
 * line, the skills they name, and the newest PRs without one. Unknown counts never show as 0.
 */
function RulesProofPanel({ snapshot }: { snapshot: DashboardSnapshot | null }) {
  const proof = readRulesProof(snapshot);
  const { part } = proof;
  const known = proof.scanned !== null && proof.withLine !== null;
  const failed = Boolean(part.error) && !notSetUp(part);
  return (
    <Panel id="dash-rules-proof" title="Proof the rules are used" summary={panelSummary(part, known ? `${proof.withLine} of ${proof.scanned} name their rules` : "Not read yet")}
      summaryTone={failed || (known && proof.withLine! < proof.scanned!) ? "warn" : undefined}
      summaryHint="Pull requests merged into staging in the last 7 days, newest 100 per owner, scanned for their Rules used line. Bodies are not saved."
      part={part} name="Rules proof (PR bodies)">
      {known ? <>
        <p>{proof.withLine} of {proof.scanned} pull requests merged into staging since {dateText(proof.since)} have a Rules used line.{proof.total !== null && proof.total > proof.scanned! ? ` Scanned the newest ${proof.scanned} of ${proof.total}.` : ""}</p>
        {proof.unread.length ? <p className="dash-muted">Not scanned: {proof.unread.join(", ")}.</p> : null}
        <h3 className="dash-subhead">Skills they name</h3>
        {proof.skills.length ? <BarList label="Skills named in Rules used lines" rows={proof.skills.map((row) => ({ label: row.name, value: row.count }))} /> : <p className="dash-muted">No skill named in the scanned lines.</p>}
        {proof.versions.length ? <p className="dash-muted">Rules versions: {proof.versions.map((row) => `${row.name} × ${row.count}`).join(" · ")}</p> : null}
        {proof.missing.length ? <>
          <h3 className="dash-subhead">Without the line</h3>
          <ProjectItems rows={proof.missing.map((row) => ({ title: row.title, url: row.url, note: row.repo }))} empty="" />
        </> : null}
      </> : <p className="dash-empty">{failed ? "No scan saved yet." : "Appears after the next Notion refresh, which scans merged pull requests."}</p>}
    </Panel>
  );
}

/** Components built in GemsForge/ui (#508): contracts released and on staging only, the publish tag, or why it is unknown. */
function UiComponentsLine({ snapshot }: { snapshot: DashboardSnapshot | null }) {
  const ui = readUiComponents(snapshot);
  const failed = Boolean(ui.part.error) && !notSetUp(ui.part);
  // The same note as other stale cards (sectionNote): the friendly line, with the raw error on hover.
  const note = failed ? sectionNote(ui.part, "UI components") : null;
  const stale = note ? ` ${note.text}` : "";
  if (ui.released === null) return <p className="dash-muted" title={note?.title}>Components built: {note ? note.text : "appear after the next Notion refresh."}</p>;
  return (
    <p className={failed ? "dash-muted dash-note-stale" : "dash-muted"} title={note?.title}>
      Components built: <strong>{ui.released.length}</strong> released on master{ui.version ? `, @gemsforge/ui ${ui.version} tagged` : ", no publish tag found"}
      {ui.stagingOnly.length ? ` · ${ui.stagingOnly.length} more on staging (${ui.stagingOnly.join(", ")})` : ""}.{stale}
      {safeUrl(ui.sourceUrl) ? <> <a href={safeUrl(ui.sourceUrl)!} target="_blank" rel="noopener noreferrer">Contracts<span className="visually-hidden"> in GemsForge/ui (opens in a new tab)</span></a></> : null}
    </p>
  );
}

/** A count as the cards show it (#522): "1,234", or "1,234+" when the read stopped early, so the count is a floor. */
const countFloor = (count: number, complete: boolean) => `${count.toLocaleString("en-US")}${complete ? "" : "+"}`;
/** A count from a sample (#522): "3 of 50", or "3 of 50 sampled" when the sample isn't the whole set. */
const sampledOf = (count: number, sampled: number, whole: boolean) => `${count} of ${sampled}${whole ? "" : " sampled"}`;

/** The friendly stale note for a #509 Google pick, with its last count's date when there is one. */
const pickNote = (part: Section, name: string, known: boolean) =>
  `${friendlyError(part.error ?? "", name)}${known && part.updatedAt ? ` Last count ${dateText(part.updatedAt)}.` : ""}`;

/**
 * A #509 Google pick as a band tile: its count ("N+" when Drive had more than one page), "—" and
 * "Not read yet" before the first read, and the last count marked Stale when a read failed.
 */
function googlePickTile({ id, label, part, count, complete, name, note, hint, href, watch }: {
  id: string; label: string; part: Section; count: number | null; complete: boolean; name: string; note: string; hint: string; href?: string | null; watch?: boolean;
}): ExtraTile {
  const failed = Boolean(part.error) && !notSetUp(part);
  return {
    id, label, value: count === null ? null : <Hint text={hint}>{countFloor(count, complete)}</Hint>, tone: failed || watch ? "watch" : "neutral",
    note: notSetUp(part) ? "Not read yet" : part.error ? pickNote(part, name, count !== null) : note,
    chip: failed ? { text: count === null ? "Unavailable" : "Stale", tone: "warn" } : watch ? { text: "Needs you", tone: "warn" } : undefined, href,
  };
}

/**
 * One row of a {@link LinkList} (#522): its title (a link when `url` is given, which
 * {@link ItemTitle} checks; plain or bold text when it isn't), muted notes after it, and a
 * warning chip.
 */
interface LinkRow { key: string; title: string; url?: string | null; strong?: boolean; notes?: (string | null | false | undefined)[]; chip?: string | null }

/** A list of linked items with short notes (#522): Drive files, stories and the Sheet lists. `empty` shows when there are no rows. */
function LinkList({ rows, empty, limit }: { rows: LinkRow[]; empty: ReactNode; limit?: number }) {
  return rows.length ? <ul className="dash-files">{rows.slice(0, limit).map((row) =>
    <li key={row.key}>
      {row.url !== undefined ? <ItemTitle title={row.title} url={safeUrl(row.url)} /> : row.strong ? <strong>{row.title}</strong> : row.title}
      {(row.notes ?? []).filter(Boolean).map((note, index) => <span key={index} className="dash-muted"> · {note}</span>)}
      {row.chip ? <> <span className="dash-chip dash-chip-warn">{row.chip}</span></> : null}
    </li>)}</ul>
    : <p className="dash-muted">{empty}</p>;
}

/** Drive files as a linked list (names and links only), newest first. */
const driveRows = (rows: { name: string; url: string; modifiedAt: string }[]): LinkRow[] =>
  rows.map((row, index) => ({ key: `${row.name}-${index}`, title: row.name, url: row.url, notes: [row.modifiedAt && `changed ${dateText(row.modifiedAt)}`] }));

/** Labels in use (#509): Gmail user labels with threads, busiest first, from the label counts. */
function MailLabelsPanel({ snapshot }: { snapshot: DashboardSnapshot | null }) {
  const mail = readMailLabels(snapshot);
  const { part } = mail;
  const known = mail.inUse !== null && mail.total !== null;
  const failed = Boolean(part.error) && !notSetUp(part);
  return (
    <Panel id="dash-mail-labels" title="Labels in use" summary={panelSummary(part, known ? `${countFloor(mail.inUse!, mail.counted === null || mail.counted >= mail.total!)} in use` : "Not read yet")} summaryTone={failed ? "warn" : undefined}
      summaryHint="Your Gmail labels that hold at least one thread, with their thread counts. Label names and counts only, never messages."
      part={part} name="Gmail labels" source={{ href: safeUrl(mail.sourceUrl), label: "Open Gmail labels" }}>
      {known ? <>
        <p>{mail.counted !== null && mail.counted < mail.total! ? `At least ${mail.inUse} of ${mail.total} labels hold threads. Counts read for ${mail.counted} of ${mail.total} labels.` : `${mail.inUse} of ${mail.total} labels hold threads.`}</p>
        {mail.labels.length ? <BarList label="Threads per Gmail label" rows={mail.labels.map((row) => ({ label: row.name, value: row.threads }))} /> : <p className="dash-muted">No label holds a thread.</p>}
      </> : <p className="dash-empty">{failed ? "No label counts saved yet." : "Appears after the next Notion refresh, which reads Gmail labels."}</p>}
    </Panel>
  );
}

/** What the inbox sample covers: the whole inbox, or the newest N of a known or unknown total. */
const sampleScope = (inbox: ReturnType<typeof readInboxThreads>) => inbox.exact ? "That is the whole inbox."
  : inbox.inboxTotal !== null ? `A sample: the newest ${inbox.sampled} of ${inbox.inboxTotal.toLocaleString("en-US")} inbox threads. Gmail’s read-only grant can’t search, so the rest aren’t counted.`
  : `A sample of the newest ${inbox.sampled} inbox threads; the inbox total wasn’t read.`;

/** Threads that look unanswered (#509): from the newest inbox threads, never message content. */
function UnansweredPanel({ snapshot }: { snapshot: DashboardSnapshot | null }) {
  const inbox = readInboxThreads(snapshot);
  const { part } = inbox;
  const known = inbox.sampled !== null && inbox.unanswered !== null;
  const failed = Boolean(part.error) && !notSetUp(part);
  return (
    <Panel id="dash-unanswered" title="Threads that look unanswered" summary={panelSummary(part, known ? sampledOf(inbox.unanswered!, inbox.sampled!, inbox.exact) : "Not read yet")}
      summaryTone={failed ? "warn" : undefined} part={part} name="Gmail inbox sample" source={{ href: safeUrl(inbox.sourceUrl), label: "Open the inbox" }}
      summaryHint="A thread looks unanswered when its last message is in your inbox and isn’t one you sent. Counted from the newest 50 inbox threads.">
      {known ? <>
        <p>{inbox.unanswered} of the newest {inbox.sampled} inbox threads look unanswered: the last message is in your inbox and isn’t one you sent.</p>
        <p className="dash-muted">{sampleScope(inbox)} Mail to answer counts threads labelled for follow-up.</p>
      </> : <p className="dash-empty">{failed ? "No inbox sample saved yet." : "Appears after the next Notion refresh, which reads the newest inbox threads."}</p>}
    </Panel>
  );
}

/** Drive cleanup (#509): files and folders in the My Drive root against the DriveRootTarget setting. */
function DriveCleanupPanel({ snapshot }: { snapshot: DashboardSnapshot | null }) {
  const root = readDriveCleanup(snapshot);
  const { part, count, target } = root;
  const failed = Boolean(part.error) && !notSetUp(part);
  const shown = count === null ? "" : countFloor(count, root.complete);
  const over = count !== null && target !== null && count > target;
  return (
    <Panel id="dash-drive-cleanup" title="Drive cleanup status" summary={panelSummary(part, count === null ? "Not read yet" : target === null ? `${shown} in root` : `${shown} of ${target}`)}
      summaryTone={failed || over ? "warn" : undefined} part={part} name="My Drive root" source={{ href: safeUrl(root.sourceUrl), label: "Open My Drive" }}
      summaryHint="Files and folders sitting directly in My Drive, against the DriveRootTarget value on the configuration Sheet's Settings tab.">
      {count !== null ? <>
        <p>{shown} files and folders sit directly in My Drive.{root.complete ? "" : " Drive had more than two pages, so this is a floor."}</p>
        <p className={over ? undefined : "dash-muted"}>{target === null ? <>No target set: <SetupHint add="row" name="DriveRootTarget" />.</>
          : over ? `${(count - target).toLocaleString("en-US")} over your target of ${target}.` : `Within your target of ${target}.`}</p>
      </> : <p className="dash-empty">{failed ? "No count saved yet." : "Appears after the next Notion refresh, which reads the My Drive root."}</p>}
    </Panel>
  );
}

/** Apps Script projects (#509, Google Workspace page): the count and the newest projects, from Drive. */
function AppsScriptPanel({ snapshot }: { snapshot: DashboardSnapshot | null }) {
  const scripts = readAppsScript(snapshot);
  const { part } = scripts;
  const failed = Boolean(part.error) && !notSetUp(part);
  return (
    <Panel id="project-apps-script" title="Apps Script projects" summary={panelSummary(part, scripts.count === null ? "Not read yet" : `${countFloor(scripts.count, scripts.complete)} projects`)}
      summaryTone={failed ? "warn" : undefined} part={part} name="Drive Apps Script projects" source={{ href: safeUrl(scripts.sourceUrl), label: "Open Apps Script" }}
      summaryHint="Standalone Apps Script files you can see in Drive, newest first. Scripts bound to a Sheet or Doc aren’t Drive files, so they aren’t counted. Names and links only.">
      {scripts.count !== null ? <>
        <LinkList rows={driveRows(scripts.projects)} empty="No Apps Script project in Drive." />
        {scripts.count > scripts.projects.length ? <p className="dash-muted">Showing the newest {scripts.projects.length} of {countFloor(scripts.count, scripts.complete)}.</p> : null}
      </> : <p className="dash-empty">{failed ? "No list saved yet." : "Appears after the next Notion refresh, which reads Drive."}</p>}
    </Panel>
  );
}

/**
 * What to add to the configuration Sheet for a card to fill (#522), in one wording: a tab with its
 * columns, a Settings row (Key, Value), or a column on another tab. The name is bold.
 */
function SetupHint({ add, name, columns = [], on = "" }: { add: "tab" | "row" | "column"; name: string; columns?: readonly string[]; on?: string }) {
  if (add === "tab") return <>add a <strong>{name}</strong> tab to the configuration Sheet with the columns {columns.join(", ")}</>;
  if (add === "row") return <>add a <strong>{name}</strong> row (Key, Value) to the Settings tab of the configuration Sheet</>;
  return <>add a <strong>{name}</strong> column to the {on} tab of the configuration Sheet</>;
}

/**
 * What a #510 Sheet list card shows instead of rows: what to add when its tab is missing, or when
 * it appears when it was never read. Never sample rows.
 */
function SheetListEmpty({ list, part, what }: { list: { present: boolean | null; tab: string; columns: string[] }; part: Section; what: string }) {
  if (list.present === false) return <p className="dash-empty">Not set up: <SetupHint add="tab" name={list.tab} columns={list.columns} />, one row per {what}.</p>;
  return <p className="dash-empty">{part.error && !notSetUp(part) ? "No list saved yet." : "Appears after the next Cloudflare refresh, which reads the configuration Sheet."}</p>;
}

/** Days until a renewal, as the card says it. */
const renewalWhen = (days: number) => days < 0 ? `passed ${-days} ${days === -1 ? "day" : "days"} ago` : days === 0 ? "today" : `in ${days} ${days === 1 ? "day" : "days"}`;

/**
 * Agents on their newest prompt, as the tile and card say it (#511): "2 of 3", "1 of 2 known" when
 * some versions couldn't be read, or null when none is known, so an unread version never reads as 0.
 */
const agentsOnNewestText = (agents: ReturnType<typeof readAgentSchedules>) =>
  !agents.present || agents.onNewest === null ? null : agents.unknown ? `${agents.onNewest} of ${agents.known} known` : `${agents.onNewest} of ${agents.agents.length}`;

/** Scheduled agents on the newest rules (#511) as a band tile: agents on their newest prompt, of those listed in the platform schedule file. */
function agentsTile(agents: ReturnType<typeof readAgentSchedules>): ExtraTile {
  const { part } = agents;
  const failed = Boolean(part.error) && !notSetUp(part);
  const behind = agents.agents.filter((agent) => agent.onNewest === false).length;
  return {
    id: "agents", label: "Scheduled agents on the newest rules", value: agentsOnNewestText(agents),
    tone: failed || behind || (agents.present && agents.unknown) ? "watch" : agents.present ? "ok" : "neutral",
    note: notSetUp(part) ? "Not read yet" : agents.present === false ? "Needs agents/automations/schedules.json in platform" : part.error ? pickNote(part, "GitHub agent schedules", agents.present === true)
      : behind ? `${behind} behind its prompt file` : agents.unknown ? `${agents.unknown} not known yet` : "Each runs its newest prompt",
    chip: failed ? { text: agents.present === null ? "Unavailable" : "Stale", tone: "warn" } : behind ? { text: "Needs you", tone: "warn" }
      : agents.present === false ? { text: "Not set up", tone: "quiet" } : agents.present && agents.unknown ? { text: "Not known yet", tone: "quiet" } : undefined,
    href: "#dash-agent-schedules-title",
  };
}

/** Gemini notebooks made (#510) as a band tile: made of planned, what to add when the tab is missing, and stale on a failed Sheet read. */
function notebooksTile(notebooks: ReturnType<typeof readNotebooks>): ExtraTile {
  const { part } = notebooks;
  const failed = Boolean(part.error) && !notSetUp(part);
  return {
    id: "notebooks", label: "Gemini notebooks made", value: notebooks.present && notebooks.made !== null ? `${notebooks.made} of ${notebooks.planned}` : null, tone: failed ? "watch" : "neutral",
    note: notSetUp(part) ? "Not read yet" : notebooks.present === false ? "Add a Notebooks tab (Name, Link)" : part.error ? pickNote(part, "Sheet notebooks list", notebooks.made !== null) : notebooks.planned ? "A row with a link counts as made" : "The Notebooks tab has no rows yet",
    chip: failed ? { text: notebooks.made === null ? "Unavailable" : "Stale", tone: "warn" } : notebooks.present === false ? { text: "Not set up", tone: "quiet" } : undefined,
    href: "#project-notebooks-title",
  };
}

/** Subscription renewals (#510): the Renewals tab of the configuration Sheet, soonest first; within 30 days is flagged. */
function RenewalsPanel({ snapshot, now }: { snapshot: DashboardSnapshot | null; now: Date }) {
  const renewals = readRenewals(snapshot, now);
  const { part } = renewals;
  const failed = Boolean(part.error) && !notSetUp(part);
  const summary = renewals.present === false ? "Not set up" : renewals.soonCount === null ? "Not read yet"
    : renewals.soonCount ? `${renewals.soonCount} due soon or past` : `${renewals.rows.length} listed`;
  return (
    <Panel id="dash-renewals" title="Subscription renewals" summary={panelSummary(part, summary)} summaryTone={failed || renewals.soonCount ? "warn" : undefined}
      summaryHint={`Rows on the Renewals tab of the configuration Sheet. Renewals within ${RENEWAL_DAYS} days, or already past, are flagged.`}
      part={part} name="Sheet renewals list" source={renewals.sourceUrl ? { href: renewals.sourceUrl, label: "Open the configuration Sheet" } : undefined}>
      {renewals.present ? <LinkList empty="The Renewals tab has no rows yet." rows={renewals.rows.map((row, index) => ({
        key: `${row.service}-${index}`, title: row.service, strong: true, chip: row.soon ? row.days !== null && row.days < 0 ? "Check renewal" : "Due soon" : null,
        notes: [row.plan, row.days === null ? `date unknown${row.dateText ? ` (“${row.dateText}”)` : ""}` : `${row.days < 0 ? "renewal date" : "renews"} ${dateText(row.date)}${row.date.slice(0, 4) === dayKey(now).slice(0, 4) ? "" : ` ${row.date.slice(0, 4)}`}, ${renewalWhen(row.days)}`],
      }))} />
        : <SheetListEmpty list={renewals} part={part} what="subscription" />}
    </Panel>
  );
}

/** Booking (#510, Google Workspace page): booking pages from the Sheet's Booking tab, with their next bookings from the saved calendar week. */
function BookingPanel({ snapshot, now }: { snapshot: DashboardSnapshot | null; now: Date }) {
  const booking = readBooking(snapshot, now);
  const { part } = booking;
  const failed = Boolean(part.error) && !notSetUp(part);
  // One event can match two pages whose EventTitles overlap ("Call", "Call with"); count it once.
  const upcoming = new Set(booking.pages.flatMap((page) => (page.next ?? []).map((event) => `${event.at}|${event.title}`))).size;
  const summary = booking.present === false ? "Not set up" : !part.value ? "Not read yet" : `${booking.pages.length} ${booking.pages.length === 1 ? "page" : "pages"}${booking.calendarRead ? ` · ${upcoming} booked` : ""}`;
  return (
    <Panel id="project-booking" title="Booking" summary={panelSummary(part, summary)} summaryTone={failed ? "warn" : undefined}
      summaryHint="Rows on the Booking tab of the configuration Sheet. Next bookings are events in the saved calendar week whose title starts with the row's EventTitle."
      part={part} name="Sheet booking pages" source={booking.sourceUrl ? { href: booking.sourceUrl, label: "Open the configuration Sheet" } : undefined}>
      {booking.present ? <LinkList empty="The Booking tab has no rows yet." rows={booking.pages.map((page, index) => ({
        key: `${page.page}-${index}`, title: page.page, url: page.url,
        notes: [!page.eventTitle ? "no EventTitle, so bookings aren’t matched" : page.next === null ? "calendar week not read yet"
          : page.next.length ? `next: ${page.next.slice(0, 3).map((event) => dateText(event.at)).join(", ")}${page.next.length > 3 ? ` and ${page.next.length - 3} more` : ""}` : "no booking in the saved calendar week"],
      }))} />
        : <SheetListEmpty list={booking} part={part} what="booking page" />}
      {booking.present && booking.calendarStale ? <p className="dash-muted dash-note-stale">The calendar couldn’t be refreshed, so bookings come from the week saved {booking.calendarAt ? dateText(booking.calendarAt) : "earlier"}.</p> : null}
    </Panel>
  );
}

/** Gemini notebooks (#510, Google Workspace page): the planned notebooks from the Sheet's Notebooks tab; one with a link counts as made. */
function NotebooksPanel({ snapshot }: { snapshot: DashboardSnapshot | null }) {
  const notebooks = readNotebooks(snapshot);
  const { part } = notebooks;
  const failed = Boolean(part.error) && !notSetUp(part);
  const summary = notebooks.present === false ? "Not set up" : notebooks.made === null ? "Not read yet" : `${notebooks.made} of ${notebooks.planned} made`;
  return (
    <Panel id="project-notebooks" title="Gemini notebooks" summary={panelSummary(part, summary)} summaryTone={failed ? "warn" : undefined}
      summaryHint="Rows on the Notebooks tab of the configuration Sheet. A notebook counts as made when its row has a link; no Google API confirms it."
      part={part} name="Sheet notebooks list" source={notebooks.sourceUrl ? { href: notebooks.sourceUrl, label: "Open the configuration Sheet" } : undefined}>
      {notebooks.present ? <LinkList empty="The Notebooks tab has no rows yet." rows={notebooks.notebooks.map((row, index) => ({
        key: `${row.name}-${index}`, title: row.name, url: row.url || undefined, notes: [!row.url && "planned, no link yet"],
      }))} />
        : <SheetListEmpty list={notebooks} part={part} what="notebook" />}
    </Panel>
  );
}

/* ---------- Picks that needed the owner's decision (#511) ---------- */

/** A day key (YYYY-MM-DD) as a short weekday and date, read at noon UTC so it never shifts a day. */
const shortDay = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

/**
 * Mail volume (#511): mail received per day for the last 7 days, from a sample of the newest 500
 * inbox messages (Gmail's read-only metadata grant can't search by date). Days the sample doesn't cover
 * in full are listed as not counted, never shown as 0.
 */
function MailVolumePanel({ snapshot }: { snapshot: DashboardSnapshot | null }) {
  const volume = readMailVolume(snapshot);
  const { part } = volume;
  const failed = Boolean(part.error) && !notSetUp(part);
  const counted = volume.days.filter((row) => row.received !== null);
  const missed = volume.days.filter((row) => row.received === null);
  const summary = !volume.days.length ? "Not read yet" : volume.total === null ? "Not counted" : `${volume.total.toLocaleString("en-US")} in ${volume.countedDays} ${volume.countedDays === 1 ? "day" : "days"}`;
  return (
    <Panel id="dash-mail-volume" title="Mail volume" summary={panelSummary(part, summary)} summaryTone={failed ? "warn" : undefined}
      summaryHint="Mail received per day, from the newest 500 messages in the Gmail inbox; mail you already archived isn't counted. Dates and labels only, never messages."
      part={part} name="Gmail mail volume" source={{ href: safeUrl(volume.sourceUrl), label: "Open the Gmail inbox" }}>
      {volume.days.length ? <>
        {counted.length ? <BarList label="Mail received per day" rows={counted.map((row) => ({ label: shortDay(row.day), value: row.received! }))} /> : null}
        {missed.length ? <p className="dash-muted">Not counted: {missed.map((row) => shortDay(row.day)).join(", ")}. The newest {volume.sampled ?? 0} messages don’t reach back that far, and the read-only grant can’t search by date.</p>
          : <p className="dash-muted">{volume.complete ? "Every message in the last 7 days was counted." : `Counted from the newest ${volume.sampled ?? 0} messages.`}</p>}
      </> : <p className="dash-empty">{failed ? "No counts saved yet." : "Appears after the next Notion refresh, which reads Gmail."}</p>}
    </Panel>
  );
}

/**
 * Script property names (#511, Google Workspace page): what each Apps Script project keeps in its
 * Script properties, by name. The project writes the names to the ScriptProperties tab itself;
 * values are never written, read or shown.
 */
function ScriptPropertiesPanel({ snapshot }: { snapshot: DashboardSnapshot | null }) {
  const props = readScriptProperties(snapshot);
  const { part } = props;
  const failed = Boolean(part.error) && !notSetUp(part);
  const summary = props.present === false ? "Not set up" : props.count === null ? "Not read yet" : `${props.count} ${props.count === 1 ? "name" : "names"}`;
  return (
    <Panel id="project-script-properties" title="Secrets: Script property names" summary={panelSummary(part, summary)} summaryTone={failed ? "warn" : undefined}
      summaryHint="Names an Apps Script project keeps in its Script properties, written to the ScriptProperties tab of the configuration Sheet by the project itself. Values are never written, read or shown."
      part={part} name="Sheet Script property names" source={props.sourceUrl ? { href: props.sourceUrl, label: "Open the configuration Sheet" } : undefined}>
      {props.present ? props.projects.length ? <ul className="dash-files">{props.projects.map((row) =>
        <li key={row.project}><strong>{row.project}</strong><span className="dash-muted"> · {row.names.join(", ") || "no properties"}</span></li>)}</ul>
        : <p className="dash-muted">The ScriptProperties tab has no names yet.</p>
        : props.present === false ? <p className="dash-empty">Not set up: the Apps Script project writes a <strong>ScriptProperties</strong> tab (Project, Property) to the configuration Sheet, names only.</p>
        : <SheetListEmpty list={props} part={part} what="property" />}
    </Panel>
  );
}

/** A run time (HH:MM) as the card says it: "8:39 AM". */
const clockText = (time: string) => { const [hour, minute] = time.split(":").map(Number); return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`; };
type AgentRow = ReturnType<typeof readAgentSchedules>["agents"][number];
/** An agent's schedule in words: "8:39 AM, 5:39 PM daily" or "every 2h, 8:00 AM to 10:00 PM, weekdays", with its time zone when it isn't the dashboard's. */
const scheduleText = (agent: AgentRow) => [
  agent.every ? `every ${agent.every}${agent.between.length === 2 ? `, ${clockText(agent.between[0])} to ${clockText(agent.between[1])}` : ""}` : agent.times.map(clockText).join(", ") || "no run times",
  agent.days || "days not given", agent.timeZone && agent.timeZone !== DASHBOARD_TIME_ZONE ? agent.timeZone : "",
].filter(Boolean).join(" · ");
/** True when an agent runs on `now`'s weekday in the dashboard's time zone. */
const runsToday = (agent: AgentRow, now: Date) => {
  const weekday = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: DASHBOARD_TIME_ZONE }).format(now).toLowerCase();
  return agent.days === "daily" || (agent.days === "weekdays" && !["sat", "sun"].includes(weekday)) || agent.days.split(", ").includes(weekday);
};

/** The scheduled agents lane line (#511) under Your day: which agents run today and when. */
function AgentsTodayLine({ snapshot, now }: { snapshot: DashboardSnapshot | null; now: Date }) {
  const agents = readAgentSchedules(snapshot);
  if (agents.present !== true) return <p className="dash-muted"><ToneChip tone="quiet">{agents.present === false ? "Not set up" : "Not read yet"}</ToneChip> Scheduled agents lane: {agents.present === false ? "appears once GemsForge/platform has agents/automations/schedules.json (PLAT-282)." : "appears after the next Notion refresh."}</p>;
  const today = agents.agents.filter((agent) => runsToday(agent, now));
  return <p className="dash-muted"><strong>Scheduled agents today:</strong> {today.length ? today.map((agent) => `${agent.name} ${agent.every ? `every ${agent.every}` : agent.times.map(clockText).join(", ")}${agent.timeZone !== DASHBOARD_TIME_ZONE ? ` (${agent.timeZone})` : ""}`).join(" · ") : "none."}</p>;
}

/**
 * Scheduled agents (#511, Dev engine): every agent in the GemsForge/platform schedule file, where
 * and when it runs, and whether it runs its newest prompt version (the prompt file's last commit).
 */
function AgentSchedulesPanel({ snapshot }: { snapshot: DashboardSnapshot | null }) {
  const agents = readAgentSchedules(snapshot);
  const { part } = agents;
  const failed = Boolean(part.error) && !notSetUp(part);
  const behind = agents.agents.filter((agent) => agent.onNewest === false).length;
  const newest = agentsOnNewestText(agents);
  const summary = agents.present === false ? "Not set up" : agents.present === null ? "Not read yet" : newest ? `${newest} on the newest prompt` : "Prompt versions not known";
  return (
    <Panel id="dash-agent-schedules" title="Scheduled agents" summary={panelSummary(part, summary)} summaryTone={failed || behind || agents.unknown ? "warn" : undefined}
      summaryHint="Agents in agents/automations/schedules.json on GemsForge/platform staging. An agent is on the newest prompt when it reads its prompt file on each run, or when its applied commit is the file's last commit."
      part={part} name="GitHub agent schedules" source={agents.sourceUrl ? { href: agents.sourceUrl, label: "Open the schedule file" } : undefined}>
      {agents.present ? <LinkList empty="The schedule file lists no agents." rows={agents.agents.map((agent, index) => ({
        key: `${index}-${agent.name}`, title: agent.name, strong: true,
        notes: [scheduleText(agent), agent.runsOn && `${agent.runsOn}${agent.where ? ` (${agent.where === "mac" ? "the Mac" : "cloud"})` : ""}`,
          agent.readsLive ? "reads its prompt on each run" : agent.version ? `prompt ${agent.version.slice(0, 7)}${agent.versionAt ? ` of ${dateText(agent.versionAt)}` : ""}` : "prompt version not read"],
        chip: agent.onNewest === false ? "Behind its prompt" : null,
      }))} />
        : <p className="dash-empty">{agents.present === false ? "Not set up: add agents/automations/schedules.json to GemsForge/platform (PLAT-282)."
          : failed ? "No schedule saved yet." : "Appears after the next Notion refresh, which reads GemsForge/platform."}</p>}
      {agents.present && !agents.versionsRead && agents.agents.some((agent) => !agent.readsLive) ? <p className="dash-muted dash-note-stale">Prompt versions couldn’t be read, so agents that don’t read their prompt live show as unknown.</p> : null}
    </Panel>
  );
}

/**
 * Claude threads (#511, project pages): Claude Code and Codex sessions started in this project's
 * repositories in the last 7 days, shown separately, from the Mac's device report. Counts only;
 * claude.ai chats have no API, so they aren't counted.
 */
function ThreadsPanel({ devices, repos, now }: { devices: Section | null; repos: readonly string[]; now: Date }) {
  const threads = readThreads(devices, repos);
  const part = devices ?? { value: null, updatedAt: null, error: "Not set up" };
  // The Mac reporter stopped sending: its counts are an old window, not the last 7 days.
  const stale = threads.read && repos.length && devicesStale(part, now) ? `The Mac's last report is from ${dateText(part.updatedAt ?? "")}, so these counts may be out of date.` : undefined;
  const summary = !repos.length ? "Not set up" : threads.claudeCode === null ? "Not set up" : `${threads.claudeCode} Claude Code · ${threads.codex} Codex`;
  return (
    <Panel id="project-threads" title="Claude threads" summary={summary}
      summaryHint={`Claude Code and Codex sessions started in this project's repositories in the last ${threads.days} days, counted on the Mac by the device sync reporter. Counts only, never titles or text. claude.ai chats aren't counted: they have no API.`}
      part={threads.read && repos.length ? part : { value: null, updatedAt: null, error: null }} name="Mac device report" stale={stale}>
      {!repos.length ? <p className="dash-empty">This project has no repository mapped.</p>
        : threads.read ? <>
          {threads.rows.length ? <ul className="dash-files">{threads.rows.map((row) => <li key={row.repo}><strong>{row.repo}</strong><span className="dash-muted"> · {row.claudeCode} Claude Code · {row.codex} Codex</span></li>)}</ul>
            : <p className="dash-muted">No Claude Code or Codex session started in these repositories in the last {threads.days} days.</p>}
          <p className="dash-muted">claude.ai chats aren’t counted: they have no API.</p>
        </> : <p className="dash-empty">Not set up: run the device sync reporter on the Mac (scripts/device-sync-reporter.mjs, #511 or later) to send session counts.</p>}
    </Panel>
  );
}

/** One project's Drive folders (#510): DriveFolders rows whose Project column names this page. */
function ProjectFoldersPanel({ snapshot, project }: { snapshot: DashboardSnapshot | null; project: ProjectDashboardConfig }) {
  const mine = readProjectFolders(snapshot, project.slug, project.aliases ?? []);
  const { part } = mine;
  return (
    <Panel id="project-folders" title="Drive folder hierarchy" summary={panelSummary(part, mine.tagged ? `${mine.folders.length} ${mine.folders.length === 1 ? "folder" : "folders"}` : "Not set up")} part={part} name="Drive work folders"
      summaryHint={`Enabled rows on the DriveFolders tab whose Project column is ${project.slug}.`} source={{ href: safeUrl(mine.sourceUrl), label: "Open Drive" }}>
      {mine.folders.length ? <WorkFolders folders={mine.folders} />
        : <p className="dash-empty">{!part.value ? "Appears after the next Cloudflare refresh, which reads the work folders."
          : mine.tagged ? `No folder has ${project.slug} in its Project column yet: put it on this project's DriveFolders rows (Enabled yes).`
          : <>No folder for this project yet: <SetupHint add="column" name="Project" on="DriveFolders" /> and put {project.slug} on this project&apos;s folder rows (Enabled yes).</>}</p>}
    </Panel>
  );
}

/** Raw secret files (#509, Google Workspace page): owned files whose names look like secrets; names and links only. */
function RawSecretsPanel({ snapshot }: { snapshot: DashboardSnapshot | null }) {
  const secrets = readRawSecrets(snapshot);
  const { part } = secrets;
  const failed = Boolean(part.error) && !notSetUp(part);
  return (
    <Panel id="project-raw-secrets" title="Raw secret files in Drive" summary={panelSummary(part, secrets.count === null ? "Not read yet" : secrets.count ? `${countFloor(secrets.count, secrets.complete)} found` : "None found")}
      summaryTone={failed || secrets.count ? "warn" : undefined} part={part} name="Drive secrets scan" source={{ href: safeUrl(secrets.sourceUrl), label: "Open My Drive" }}
      summaryHint="Files you own whose names look like secrets. Names and links only: the dashboard never opens or saves a file's contents.">
      {secrets.count !== null ? <>
        <LinkList rows={driveRows(secrets.files)} empty="No file you own is named like a secret." />
        {secrets.count ? <p>Move each secret into a password manager or Worker secret, then delete the file.</p> : null}
        {secrets.patterns.length ? <p className="dash-muted">Names checked for: {secrets.patterns.join(", ")}. Drive matches the start of words, so “mysecret” is not found.</p> : null}
      </> : <p className="dash-empty">{failed ? "No scan saved yet." : "Appears after the next Notion refresh, which scans Drive file names."}</p>}
    </Panel>
  );
}

/** A linked list of stories or pull requests, with a short note each; at most twelve. */
function ProjectItems({ rows, empty }: { rows: { title: string; url: string; note?: string }[]; empty: string }) {
  return <LinkList rows={rows.map((row) => ({ key: row.url, title: row.title, url: row.url, notes: [row.note] }))} empty={empty} limit={12} />;
}

/** Story rows with the repository (when several) and how long ago each was updated. */
const storyRows = (stories: RepoStory[], now: Date, withRepo: boolean) => stories.map((story) => {
  const age = daysOld(story.at, now);
  return { ...story, note: [withRepo ? story.repo.split("/")[1] : "", age === null ? "" : age === 0 ? "updated today" : `updated ${age} ${age === 1 ? "day" : "days"} ago`].filter(Boolean).join(" · ") };
});

/** Release lanes flow (#470 mockup): the four steps every change takes, with the owner's step dashed. */
function ReleaseFlow({ waiting }: { waiting: number | null }) {
  return (
    <ol className="dash-flow" aria-label="How a change reaches production">
      <li>Story</li>
      <li>staging</li>
      <li className={waiting ? "dash-flow-you" : undefined}>Release PR{waiting ? <> · <strong>{waiting} waiting on you</strong></> : null}</li>
      <li>production</li>
    </ol>
  );
}

/** Merged pull requests per day (#470, Main dashboard): the library BarList, today highlighted, or why it can't count. */
function MergeBars({ merges, now }: { merges: ReturnType<typeof mergesPerDay>; now: Date }) {
  if (!merges.known) return <p className="dash-muted">GitHub’s merge list is not read yet for these repositories, so the days are not counted.</p>;
  const today = dayKey(now);
  return (
    <>
      <BarList label="Merged pull requests per day, last 7 days" rows={merges.days.map((row) => ({ label: row.day === today ? "Today" : new Date(`${row.day}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }), value: row.count, status: row.day === today ? "ok" : undefined }))} />
      <p className="dash-muted">{merges.total} merged in 7 days.{merges.missing.length ? ` Not counted, because GitHub’s merge list for them is not read in full: ${merges.missing.join(", ")}.` : ""}</p>
    </>
  );
}

/**
 * The Mail to answer tile (#470, picked for both views): threads labelled for follow-up. When
 * Gmail fails, the last count stays, with the error and its age, so a refusal never blanks it.
 */
function mailTile(snapshot: DashboardSnapshot | null): ExtraTile {
  const mail = readMail(snapshot);
  const count = mail.followUpCount;
  return { id: "mail", label: "Mail to answer", value: count, tone: mail.part.error ? "watch" : count ? "watch" : "neutral",
    note: mail.part.error ? `${friendlyError(mail.part.error, "Gmail")}${count !== null && mail.part.updatedAt ? ` Last count ${dateText(mail.part.updatedAt)}.` : ""}` : count === null ? "Not read yet" : "Threads labelled for follow-up",
    href: safeUrl(mail.sourceUrl), chip: mail.part.error ? { text: "Needs you", tone: "warn" } : undefined };
}

/**
 * Rule map (#470, the AI Workspace's interactive map): the library ProcessMap from the shared
 * rules inventory. Platform staging feeds each repository's staging branch, which feeds its
 * production branch; each box's status is its rules state (current, behind, not installed).
 */
function RuleMap({ snapshot }: { snapshot: DashboardSnapshot | null }) {
  const value = readSection(snapshot, "sharedRules").value;
  if (!isRulesInventory(value) || !value.repos.length) return <p className="dash-empty">The rule map appears after the shared rules are read on the workspace refresh.</p>;
  const status = (branch: RulesRepo["staging"]): DashStatus => { const state = rulesState(branch, value.reference); return state === "current" || state === "ahead" ? "ok" : state === "behind" || state === "unknown" ? "watch" : "broken"; };
  const words = (branch: RulesRepo["staging"]) => `${branch.version ? `v${branch.version} · ` : ""}${rulesState(branch, value.reference)}`;
  const repos = value.repos.slice(0, 12);
  const id = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return (
    <ProcessMap label="How the shared rules reach each repository" headingLevel={3}
      columns={[{ id: "source", title: "Where rules live", icon: "book" }, { id: "staging", title: "Staging branches", icon: "code" }, { id: "live", title: "Production branches", icon: "shield" }]}
      nodes={[
        { id: "platform", column: "source", title: "GemsForge/platform", subtitle: value.reference ? `staging · v${value.reference}` : "version unavailable", status: value.reference ? "ok" : "watch", icon: "book", href: "https://github.com/GemsForge/platform" },
        ...repos.flatMap((row) => [
          { id: `${id(row.name)}-staging`, column: "staging", title: row.name.split("/")[1] ?? row.name, subtitle: words(row.staging), status: status(row.staging), icon: "code" as const, details: [{ label: "Repository", text: row.name }, { label: "Checked", text: row.checkedAt ? dateText(row.checkedAt) : "Not checked yet" }], href: row.installPr ?? `https://github.com/${row.name}` },
          { id: `${id(row.name)}-live`, column: "live", title: `${row.name.split("/")[1] ?? row.name} · ${row.production || "production"}`, subtitle: words(row.live), status: status(row.live), icon: "shield" as const },
        ]),
      ]}
      links={repos.flatMap((row) => [
        { from: "platform", to: `${id(row.name)}-staging`, status: status(row.staging) },
        { from: `${id(row.name)}-staging`, to: `${id(row.name)}-live`, status: status(row.live) },
      ])} />
  );
}

/**
 * Work folders (#470 mockup): one row per folder with its newest file; open a folder for its
 * other recent files. A native details element, so it opens with Enter or Space.
 */
function WorkFolders({ folders }: { folders: Record<string, unknown>[] }) {
  if (!folders.length) return <p className="dash-empty">No folders selected.</p>;
  return (
    <ul className="dash-folders-grid">
      {folders.map((folder, index) => {
        const files = list(folder.files).filter((file) => str(file.name));
        const [newest, ...rest] = files;
        const url = safeUrl(folder.url);
        return (
          <li key={str(folder.label) || index}>
            <details className="dash-fold">
              <summary>
                <span className="dash-fold-name">{str(folder.label) || "Untitled folder"}</span>
                <span className="dash-chip">{list(folder.files).length} recent</span>
                <small>{newest ? <>Newest: {str(newest.name)}{toDate(newest.modifiedAt) ? ` · ${dateText(newest.modifiedAt)}` : ""}</> : "No recent files"}</small>
              </summary>
              <ul className="dash-files">
                {[newest, ...rest].filter(Boolean).map((file, at) => (
                  <li key={`${str(file.name)}-${at}`}>
                    {safeUrl(file.url) ? <a href={safeUrl(file.url)!} target="_blank" rel="noopener noreferrer">{str(file.name)}</a> : <span>{str(file.name)}</span>}
                    {toDate(file.modifiedAt) ? <span className="dash-muted"> · {dateText(file.modifiedAt)}</span> : null}
                  </li>
                ))}
                {url ? <li><a href={url} target="_blank" rel="noopener noreferrer">Open the folder in Drive<span className="visually-hidden"> (opens in a new tab)</span></a></li> : null}
              </ul>
            </details>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Owner dashboard (#209, rebuilt from the owner's picks in #470). Reads the stored snapshot from
 * `/api/owner-dashboard` (owner-only) and shows either the main view (Overview) or one of nine
 * project pages, chosen with the project picker in the band and bookmarked as `?project=<slug>`
 * (an unknown slug falls back to Overview). Each view holds only the parts the owner picked for
 * it on 17 Dec 2026; a pick with no data source says "Not set up" and what it needs. Every rule
 * lives in `lib/owner-dashboard*.ts`; a failed source keeps its last value, marked stale, never 0.
 *
 * Sync (#269): the saved view reloads every minute while the tab is visible and when it regains
 * focus. "Refresh now" runs the source group refreshed longest ago, then reloads; a reload that
 * fails keeps the data on screen and says so.
 */
export function OwnerDashboard() {
  const activeProject = useSyncExternalStore(subscribeDashboardUrl, readDashboardProject, initialDashboardProject);
  const [snapshot, setSnapshot] = useState<DashboardSnapshot | null>(null);
  /** Calendar week shown (#300): 0 is this week; Previous and Next move one week within the saved range. */
  const [weekOffset, setWeekOffset] = useState(0);
  const [leadsData, setLeadsData] = useState<Section | null>(null);
  /** Device ↔ cloud sync (#300): the Mac's last report, read with every load. */
  const [devicesData, setDevicesData] = useState<Section | null>(null);
  /** Set when a background reload fails; the last loaded data stays on screen. */
  const [reloadError, setReloadError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  /** Outcome of the last "Refresh now", announced in the band; `problems` lists sections that failed. */
  const [refreshNote, setRefreshNote] = useState<{ text: string; problems: string[] } | null>(null);
  /** Whether the owner has changed views since the page opened (#470), by the picker or by Back and Forward, so the band can say which one shows. */
  const [picked, setPicked] = useState(false);
  const loaded = useRef(false);
  const [state, setState] = useState<"loading" | "ready" | "empty" | "error">("loading");
  const [message, setMessage] = useState("");
  const [now, setNow] = useState<Date | null>(null);
  const [pick, setPick] = useState("");
  const [showAll, setShowAll] = useState(false);
  const actionsSlot = useStudioActionsSlot();
  // Full screen mode (#385): hides the Studio menu so the dashboard fills the screen.
  const [fullScreen, toggleFullScreen] = useDashboardFullScreen();

  /** Shows a loaded view. The first failure shows the error page; later ones keep the data and add a note. */
  const show = useCallback(({ data, error }: Awaited<ReturnType<typeof fetchView>>) => {
    setNow(new Date());
    if (!data) {
      if (loaded.current) setReloadError(error ?? "Could not reload the dashboard.");
      else { setMessage(error ?? "Could not load the dashboard."); setState("error"); }
      return;
    }
    loaded.current = true;
    setReloadError("");
    setSnapshot(data.snapshot);
    setLeadsData(data.leads ?? null);
    setDevicesData(data.devices ?? null);
    setState(data.snapshot ? "ready" : "empty");
  }, []);

  // Back and Forward change the view too (QA on #470): the band then names the view now on screen.
  // A section link changes only the hash, which is not a view change, so it announces nothing.
  useEffect(() => {
    let lastSearch = window.location.search;
    const onHistory = () => { if (window.location.search !== lastSearch) setPicked(true); lastSearch = window.location.search; };
    const onPick = () => { lastSearch = window.location.search; };
    window.addEventListener("popstate", onHistory);
    window.addEventListener(PROJECT_EVENT, onPick);
    return () => { window.removeEventListener("popstate", onHistory); window.removeEventListener(PROJECT_EVENT, onPick); };
  }, []);

  // A link to a card (a project page's chain break pointing at Limits and access) arrives before the data does,
  // so the browser's own jump finds nothing: scroll to it once the view has drawn (QA on #470).
  const jumped = useRef(false);
  useEffect(() => {
    if (state !== "ready" || jumped.current) return;
    jumped.current = true;
    const id = window.location.hash.length > 1 ? decodeURIComponent(window.location.hash.slice(1)) : "";
    if (id) window.requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView());
  }, [state]);

  useEffect(() => {
    let active = true;
    const load = () => void fetchView().then((result) => { if (active) show(result); });
    load();
    // Reload on a timer only while the tab is visible, and at once when it becomes visible again.
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") load(); }, RELOAD_MS);
    const onVisible = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { active = false; window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [show]);

  /**
   * Runs one source group now (owner-only API), then reloads; reports sections that failed.
   * One group per click (#439): the server picks the one refreshed longest ago (`next`) and
   * refuses a second click within two minutes, because five heavy runs back to back pushed
   * the Worker past the Workers Free CPU limit (Error 1102). The cron refreshes the rest.
   */
  const refreshNow = async () => {
    setRefreshing(true);
    setRefreshNote(null);
    const { data, error } = await requestJson<{ group?: string; errors?: Record<string, string>; skipped?: string }>(`${OWNER_DASHBOARD_API}/refresh`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ group: "next" }) });
    const label = GROUP_LABELS[data?.group ?? ""] ?? "One source";
    const problems = !data ? [] : data.skipped ? [data.skipped] : Object.entries(data.errors ?? {}).map(([name, reason]) => `${name}: ${reason}`);
    if (data) show(await fetchView());
    setRefreshNote({
      text: !data ? (error ?? "The refresh did not answer.")
        : problems.length ? `Refreshed ${label} with ${problems.length} ${problems.length === 1 ? "problem" : "problems"}.`
        : `Refreshed ${label}. The other sources refresh on their own every 25 minutes.`,
      problems,
    });
    setRefreshing(false);
  };

  /** The picker's choice (#470): change the address; the band then says which view is showing. */
  const choose = (option: PickerOption) => {
    setRefreshNote(null);
    setPicked(true);
    openDashboardView(option.value);
  };

  if (state === "loading" || !now) return <Loading label="Loading the latest saved view…" lines={4} />;
  if (state === "error") {
    return (
      <div className="home-load-error" role="alert">
        <h2>The dashboard didn’t load</h2>
        <p>{message} Reload the page to try again.</p>
      </div>
    );
  }

  const status = refreshStatus(snapshot, now);
  const stamp = !snapshot ? "No snapshot saved yet · the dashboard fills in after the first refresh" : reloadError ? `${status.text} · couldn’t reload just now, showing the view loaded earlier` : status.text;
  const stampWarn = Boolean(status.failures || status.overdue || reloadError);
  // The Studio top bar keeps Full screen (#385); the refresh status and Refresh now moved into the band (#470).
  const barActions = (
    <div className="ws-actions">
      {/* Full screen (#385): the side menu and portfolio links step aside; Esc or the same button restores them. */}
      <Button className="ws-bar-button dash-full-toggle" onPress={toggleFullScreen}>
        {/* The label sits in its own span so phones can hide it visually (#498) and keep it as the accessible name. */}
        <span aria-hidden="true">{fullScreen ? "⤡ " : "⤢ "}</span><span className="dash-full-label">{fullScreen ? "Exit full screen" : "Full screen"}</span>
      </Button>
    </div>
  );
  const project = projectDashboard(activeProject);
  // Worked out from the view on screen (QA on #470), so Back and Forward never leave an old "Showing …" note.
  const pickNote = picked ? `Showing ${project?.name ?? "Overview (all projects)"}.` : "";
  const band = { now, stamp, stampWarn, refreshing, onRefresh: () => void refreshNow(), refreshNote, pickNote, onPick: choose };
  if (project) return (
    <div className="dash ws-editor">
      {actionsSlot ? createPortal(barActions, actionsSlot) : barActions}
      <ProjectPage project={project} snapshot={snapshot} devices={devicesData} now={now} band={band} />
    </div>
  );

  const leads = leadsSection(leadsData);
  // Workspace health (#359): limits, waits, doc health and stale data join the Today list after the day's items.
  const limits = limitsView(snapshot, now);
  const rules = readSection(snapshot, "sharedRules");
  const inventory = isRulesInventory(rules.value) ? rules.value : null;
  const ruleRows: RulesRepo[] = Array.isArray(inventory?.repos) ? inventory.repos : [];
  const drift = ruleRows.filter(row => [row.staging, row.live].some(v => ["behind", "not installed"].includes(rulesState(v, inventory?.reference ?? null))));
  const listingComplete = Boolean(inventory && Object.values(inventory.owners).every(owner => owner.complete && !owner.error));
  const checkedCount = ruleRows.filter(row => row.checkedAt).length;
  const waitGroups = ownerWaitGroups(snapshot);
  // Release gap (#357): what is on staging but not live, per repository; an open release PR from Waiting on you is linked beside it.
  const gapPart = readSection(snapshot, "releaseGap");
  const gap = releaseGapRows(snapshot);
  const releasePulls = waitGroups.find((group) => group.kind === "release")?.items ?? [];
  // Stale data (#360): each watched source's age; a stale one warns on its panel and in the Today line.
  const ages = sourceAges(snapshot, now);
  // Doc health (#362): the Doc Catalog's audit results and the next audit day.
  const docsPart = readSection(snapshot, "docHealth");
  const docs = docHealthView(snapshot, now);
  const staleFor = (name: string) => { const hit = ages.sources.find((source) => source.stale && source.section === name); return hit ? staleText(hit) : undefined; };
  // Client dates are not on the dashboard any more (owner's picks, #470), so they no longer join the Today list.
  const today = urgentFirst(todayItems(snapshot, now, leads, [ownerWaitsTodayItem(snapshot), docHealthTodayItem(docs), limitsTodayItem(limits), staleTodayItem(ages)].filter((item): item is NonNullable<typeof item> => Boolean(item))));
  const breaks = chainBreaks(snapshot, now);
  const grid = activityGrid(snapshot);
  const trend = weekTrend(snapshot, now);
  const cards = kpiCards(snapshot, now);
  const sources = sourceStatuses(snapshot, now, ages.sources);
  // Every section is read through its typed getter (#468).
  const tasksData = readTasks(snapshot), calendarData = readCalendar(snapshot), cloudData = readSites(snapshot);
  const documentsData = readDocuments(snapshot), activityData = readActivity(snapshot);
  const tasks = tasksData.part;
  const calendar = calendarData.part;
  const cloud = cloudData.part;
  const documents = documentsData.part;
  const activity = activityData.part;
  // Status panels (#300).
  const goalsData = readGoals(snapshot), devtimeData = readHours(snapshot), hostedData = readHosted(snapshot);
  // GemLife (PORT-337): once its secrets are set it feeds Projects, Goals and Services, and the panels say so.
  const lifeGoals = goalsData.source === "GemLife", lifeProjects = readProjects(snapshot).source === "GemLife";
  const servicesData = readServices(snapshot);
  const match = goalsData.notionMatch;
  const driveData = readRecentDrive(snapshot), notionPagesData = readRecentPages(snapshot), recapsData = readRecaps(snapshot);
  const goals = goalsData.part;
  const devtime = devtimeData.part;
  const hosted = hostedData.part;
  const drive = driveData.part;
  const notionPages = notionPagesData.part;
  const recaps = recapsData.part;
  const goalRows = goalsData.goals;
  const stalled = goalsData.stalledCount ?? 0;
  const devRows = devtimeData.rows;
  // Weekly totals for the 8-week chart (#298); absent in snapshots written before it.
  const devWeeks = devtimeData.weeks;
  const devPeak = Math.max(0, ...devWeeks.map((row) => row.hours));
  const hostedRows = hostedData.projects;
  const recapRows = recapsData.recaps;

  const recent = recentActivity(snapshot, now);
  const filters = projectFilters(recent);
  const current = filters.some((filter) => filter.value === pick) ? pick : "";
  const filtered = current ? recent.filter((row) => row.project === current) : recent;
  const shown = showAll ? filtered : filtered.slice(0, RECENT_PAGE);
  const recentCount = activityData.recentCount ?? recent.length;
  // Sources the activity refresh could not read; their items are missing, so counts may be low.
  const partial = activityData.partialSources.length > 0;

  const crons = cronLines(cloud);
  const folders = documentsData.folders;
  const shownWeek = calendarWeek(snapshot, now, weekOffset);
  const week = shownWeek.days;
  const weekCount = week.reduce((sum, day) => sum + day.events.length, 0);
  const day = todayLanes(snapshot, now, DASHBOARD_TIME_ZONE);

  // GitHub delivery across every project page's repositories (#470).
  const delivery = savedDelivery(snapshot);
  const deliveryPart = readSection(snapshot, "projectDelivery");
  const stories = deliveryStories(delivery);
  const started = inProgressStories(stories);
  const staleStories = staleWork(stories, now);
  const complete = storiesComplete(delivery);
  const merges = mergesPerDay(delivery, now);
  const since = mergedSince(delivery);
  const releaseCount = releasesWaiting(snapshot);
  const mail = readSection(snapshot, "mail");
  const boardRowsNow = boardRows(snapshot);
  const library = projectDashboard("ui-library");
  const libraryRows = (library?.githubRepos ?? []).flatMap((repo) => delivery?.repos[repo] ? [delivery.repos[repo]] : []);
  const libraryStories = deliveryStories(delivery, library?.githubRepos ?? []);

  // Dev engine picks read from GitHub (#508): PRs opened and the shared skills.
  const opened = readPrsOpened(snapshot);
  const skills = readSharedSkills(snapshot);
  const openedNote = opened.count === null ? (notSetUp(opened.part) ? "Opened: not read yet" : "Opened: unavailable")
    // A partial count reads as a floor ("at least"), and names its gap apart from the merges' "not counted" (#508).
    : `${opened.unread.length ? "at least " : ""}${opened.count} opened since ${dateText(opened.since)}${opened.unread.length ? ` (${opened.unread.length} ${opened.unread.length === 1 ? "repo" : "repos"} unread)` : ""}${opened.part.error && !opened.unread.length ? ", last good count" : ""}`;

  const scripts = readAppsScript(snapshot);
  const secrets = readRawSecrets(snapshot);
  const agents = readAgentSchedules(snapshot);

  // The Overview's extra tiles (#470): Gmail, Apps Script, secrets, skills, agents, PRs and releases.
  const tiles: ExtraTile[] = [
    { id: "gmail", label: "Gmail connected", value: !snapshot?.sections.mail || notSetUp(mail) ? "—" : mail.error ? "No" : "Yes", tone: mail.error ? "watch" : snapshot?.sections.mail && !notSetUp(mail) ? "ok" : "neutral",
      note: mail.error ? friendlyError(mail.error, "Gmail") : mail.updatedAt ? `Read ${dateText(mail.updatedAt)}` : "Not read yet", chip: mail.error ? { text: "Needs you", tone: "warn" } : snapshot?.sections.mail && !notSetUp(mail) ? { text: "Fine", tone: "ok" } : { text: "Not connected", tone: "quiet" } },
    // Google Workspace picks (#509): Drive counts with the existing read-only grant; names only, never contents.
    googlePickTile({ id: "apps-script", label: "Apps Script projects", part: scripts.part, count: scripts.count, complete: scripts.complete, name: "Drive Apps Script projects",
      note: "Standalone Apps Script files in Drive", hint: scripts.projects.map((row) => row.name).join(", ") || "No Apps Script project", href: safeUrl(scripts.sourceUrl) }),
    googlePickTile({ id: "secrets", label: "Raw secret files in Drive", part: secrets.part, count: secrets.count, complete: secrets.complete, name: "Drive secrets scan",
      note: secrets.count ? "Names that look like secrets; move them out" : "No file named like a secret", hint: secrets.files.map((row) => row.name).join(", ") || "None found by name",
      href: safeUrl(secrets.sourceUrl), watch: Boolean(secrets.count) }),
    // A failed read keeps the last count, marked; a count never read is "—", never 0 (#508).
    { id: "skills", label: "Shared skills in platform", value: skills.count === null ? null : <Hint text={skills.skills.join(", ") || "No skill folders"}>{skills.count}</Hint>, tone: skills.part.error && !notSetUp(skills.part) ? "watch" : "neutral",
      note: notSetUp(skills.part) ? "Not read yet" : skills.part.error ? `${friendlyError(skills.part.error, "Platform skills")}${skills.count !== null && skills.part.updatedAt ? ` Last count ${dateText(skills.part.updatedAt)}.` : ""}` : "Skill folders on platform staging",
      chip: skills.part.error && !notSetUp(skills.part) ? { text: skills.count === null ? "Unavailable" : "Stale", tone: "warn" } : undefined, href: safeUrl(skills.sourceUrl) },
    agentsTile(agents),
    { id: "prs", label: since?.since ? `PRs merged since ${dateText(since.since)}` : "PRs merged", value: since ? since.count : null,
      // PRs opened (#508) comes from a GitHub search count; repositories it could not read are named, never counted as 0.
      note: [since?.missing.length ? `${since.missing.length} ${since.missing.length === 1 ? "repo" : "repos"} not counted` : null, openedNote].filter(Boolean).join(" · "),
      chip: since?.missing.length || opened.unread.length ? { text: "Partial", tone: "warn" } : undefined, href: "#dash-merges-heading" },
    { id: "releases", label: "Release PRs waiting on your yes", value: releaseCount, tone: releaseCount ? "watch" : "neutral", note: releaseCount === null ? "Not read yet" : releaseCount ? "Review on the Release lanes card" : "Nothing to approve", chip: releaseCount ? { text: "Needs you", tone: "warn" } : undefined, href: "#dash-release-gap-heading" },
  ];
  const navItems = OVERVIEW_SECTIONS.map((title) => ({ id: sectionId(title), label: title }));

  return (
    <div className="dash ws-editor">
      {actionsSlot ? createPortal(barActions, actionsSlot) : barActions}
      {/* Layout (#470, owner's picks 17 Dec 2026): the band first (title, short answer, date, latest refresh, Refresh now,
          the project picker, the numbers and the colour key), the section links, then Today, This week, Projects,
          Dev engine, Mail and Drive, and Health. */}
      <DashBand {...band} title="Work at a glance" pick="" cards={cards} tiles={tiles} tilesLabel="Key numbers"
        answer={<><b>Short answer:</b> {snapshot ? shortAnswer(today) : "Waiting for the first refresh."}</>} />
      <SectionNav className="dash-secnav" label="Sections" items={navItems} />

      <KitSection icon="flag" startOpen title="Today" sub="What needs you first, then where something is broken and who fixes it.">
        <div className="dash-sec-grid dash-sec-grid-2">
          <Panel id="dash-today" title="Today, most urgent first" summary={!snapshot ? "Not set up" : `${today.length} ${today.length === 1 ? "item" : "items"}`}
            summaryTone={today.some((item) => item.tone === "bad") ? "bad" : today.some((item) => item.tone === "warn") ? "warn" : undefined}
            summaryHint="Broken items first, then what only you can do, then sources that aren't connected, then the next event."
            part={composedPart(snapshot)} name="Today">
            <TodayList items={today} empty={snapshot ? "Nothing needs you right now." : "Waiting for the first refresh."} />
          </Panel>
          <ChainBreaks breaks={breaks} snapshot={snapshot} scope="in any mapped project" />
        </div>
      </KitSection>

      <KitSection icon="cal" title="This week" sub="Your day with a now line, then the next days.">
        <div className="dash-sec-grid dash-sec-grid-2">
          <Panel id="dash-day" title="Your day" summary={summaryFor(calendar, `${day.lanes.length} timed ${day.lanes.length === 1 ? "item" : "items"}`)} summaryTone={calendar.error ? "warn" : undefined}
            summaryHint="Today's timed calendar events and tasks, Eastern time, with a line at the current time."
            part={calendar} name="Calendar" stale={staleFor("calendar")}>
            {day.lanes.length ? <DayTimeline label="Today's calendar, with a now line" lanes={day.lanes} timeZone={DASHBOARD_TIME_ZONE} />
              : <p className="dash-muted">{calendar.error ? "No calendar data." : "Nothing with a time today."}</p>}
            {day.allDay.length ? <p className="dash-muted"><strong>All day:</strong> {day.allDay.join(" · ")}</p> : null}
            <AgentsTodayLine snapshot={snapshot} now={now} />
          </Panel>
          <Panel id="dash-calendar" title="Next up" summaryHint="Calendar events and Notion tasks due in the week shown." summary={summaryFor(calendar, `${weekCount} this week`)} summaryTone={calendar.error || tasks.error ? "warn" : undefined}
            part={calendar} name="Calendar" stale={staleFor("calendar")} source={{ href: safeUrl(calendarData.sourceUrl), label: "Open calendar" }}>
            <div className="dash-week-nav">
              <button type="button" className="dash-week-button" disabled={weekOffset <= -CALENDAR_WEEKS_AROUND} onClick={() => setWeekOffset(weekOffset - 1)} aria-label="Prev week"><span aria-hidden="true">‹ </span>Prev</button>
              <p className="dash-week-label" aria-live="polite">{weekOffset === 0 ? "This week" : weekOffset < 0 ? "Last week" : "Next week"} · {shownWeek.label}</p>
              <button type="button" className="dash-week-button" disabled={weekOffset >= CALENDAR_WEEKS_AROUND} onClick={() => setWeekOffset(weekOffset + 1)} aria-label="Next week">Next<span aria-hidden="true"> ›</span></button>
            </div>
            {calendarData.hasWeek || weekCount ? <CappedList max={2} label="Next up, scrollable"><ol className="dash-cal">{week.map((day) => {
              /* Date tile parts come from the day key (YYYY-MM-DD) read at noon UTC, so they never shift a day. */
              const date = new Date(`${day.day}T12:00:00Z`);
              const part = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(date);
              return (
                <li key={day.day} className={day.label === "Today" ? "dash-cal-day dash-cal-today" : "dash-cal-day"} aria-labelledby={`dash-cal-${day.day}`}>
                  <div className="dash-cal-date" aria-hidden="true">
                    <span>{part({ weekday: "short" })}</span><strong>{part({ day: "numeric" })}</strong><span>{part({ month: "short" })}</span>
                  </div>
                  <div className="dash-cal-events">
                    <h3 id={`dash-cal-${day.day}`} className="visually-hidden">{day.label === "Today" ? `Today, ${part({ weekday: "long", month: "long", day: "numeric" })}` : day.label}</h3>
                    {day.events.length ? <ul>
                      {day.events.map((event, index) => (
                        <li key={`${event.title}-${index}`} className={event.kind === "task" ? "dash-cal-event dash-cal-task" : "dash-cal-event"}>
                          <span className="dash-cal-time">{event.time}</span>
                          <ItemTitle title={event.title} url={event.url} />
                          <span className="dash-meta">
                            <Hint className={event.kind === "task" ? "dash-tag dash-tag-task" : "dash-tag dash-tag-event"} text={event.kind === "task" ? `Notion task from ${event.calendar}` : `Event on the ${event.calendar || "work"} calendar`}>{event.category}</Hint>
                            {event.status ? <Hint className={`dash-tag dash-status-${statusTone(event.status)}`} text={`Notion status: ${event.status}`}>{event.status}</Hint> : null}
                          </span>
                        </li>
                      ))}
                    </ul> : <p className="dash-muted dash-cal-free">Nothing scheduled</p>}
                  </div>
                </li>
              );
            })}</ol></CappedList> : <p className="dash-empty">{calendar.error ? "No calendar data." : "Upcoming events appear after the next calendar refresh."}</p>}
          </Panel>
        </div>
      </KitSection>

      <KitSection icon="map" title="Projects" sub="Stories at each stage, what is waiting to release, and what moved.">
        <Panel id="dash-projects" title="Projects by stage" wide summary={summaryFor(readSection(snapshot, "projects"), `${boardRowsNow.length} active`)} summaryTone={readSection(snapshot, "projects").error ? "warn" : undefined}
          summaryHint={`Each active ${lifeProjects ? "GemLife" : "Notion"} project with its GitHub board stages. Amber waits on you; red is stuck.`}
          part={readSection(snapshot, "projects")} name={lifeProjects ? "GemLife projects" : "The Notion project list"}>
          <StageBoard label="Active projects by stage" rows={boardRowsNow} empty="No active projects in the saved data." />
        </Panel>
        <div className="dash-sec-grid dash-sec-grid-2">
          <Panel id="dash-release-gap" title="Release lanes" wide summary={summaryFor(gapPart, gap.waiting ? `${gap.waiting} ${gap.waiting === 1 ? "repo" : "repos"} waiting` : "All released")} summaryTone={gapPart.error || gap.waiting ? "warn" : undefined}
            summaryHint="Commits and story PRs on staging that the production branch (main or master) doesn't have yet, per mapped repository."
            part={gapPart} name="GitHub">
            {/* The release flow (#470 mockup), then the gap per repository (#357). */}
            <ReleaseFlow waiting={releasePulls.length} />
            {/* Release to production (#399): live preview, confirm, then the platform release workflow; the dashboard reloads when a run ends. */}
            {gap.rows.length ? <ReleaseButton onFinished={() => void fetchView().then(show)} /> : null}
            {gap.rows.length ? (
              <ul className="dash-list dash-gap">
                {gap.rows.map((row) => {
                  const release = releasePulls.find((pull) => pull.repo === row.repo);
                  return (
                    <li key={row.repo}>
                      <span className="dash-meta">
                        <span className="dash-item-title"><a href={row.compareUrl} target="_blank" rel="noopener noreferrer">{row.repo.split("/")[1]}<span className="visually-hidden">: compare staging with {row.production} on GitHub (opens in a new tab)</span></a></span>
                        <span className={row.ahead ? "dash-chip dash-chip-warn" : "dash-chip dash-chip-ok"}>{row.ahead ? `${row.ahead} commit${row.ahead === 1 ? "" : "s"} · ${countFloor(row.stories.length, row.stories.length < 10)} stor${row.stories.length === 1 ? "y" : "ies"} waiting` : "Nothing waiting"}</span>
                        {release ? <a className="dash-tag" href={release.url} target="_blank" rel="noopener noreferrer">Release PR #{release.number}<span className="visually-hidden"> (opens in a new tab)</span></a> : null}
                      </span>
                      {row.stories.length ? (
                        <ul className="dash-files">
                          {row.stories.map((story) => <li key={story.number}><a href={story.url} target="_blank" rel="noopener noreferrer">#{story.number} {story.title}</a></li>)}
                        </ul>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : <p className={gapPart.value === null ? "dash-empty" : "dash-muted"}>{gapPart.value === null ? "Appears after the next workspace refresh." : "No mapped repository has a staging branch."}</p>}
            {gap.skipped.length ? <p className="dash-muted">Skipped: {gap.skipped.map((row) => `${row.repo.split("/")[1]} (${row.reason.toLowerCase()})`).join(", ")}.</p> : null}
          </Panel>
          <Panel id="dash-merges" title="Merged PRs per day" summary={!delivery?.merges ? "Not set up" : !merges.known ? "Not read yet" : `${merges.total} in 7 days${merges.missing.length ? ` · ${merges.missing.length} not counted` : ""}`} summaryTone={delivery?.merges && (!merges.known || merges.missing.length) ? "warn" : undefined}
            summaryHint="Pull requests merged in the last 7 days, all mapped repositories, Eastern days." part={deliveryPart} name="GitHub">
            <MergeBars merges={merges} now={now} />
          </Panel>
          <Panel id="dash-progress" title="In progress" summary={!delivery ? "Not set up" : `${started.length} ${started.length === 1 ? "story" : "stories"}`}
            summaryHint="Open stories labelled in progress, in review, ready for PR, changes requested or QA, across the project pages' repositories."
            part={deliveryPart} name="GitHub">
            <ProjectItems rows={storyRows(started, now, true)} empty={delivery ? "No story has an in-progress label." : "Appears after the next progress refresh."} />
            {delivery && !complete ? <p className="dash-muted">Some repositories were not read this time or have more open stories than one read holds, so this list may be short.</p> : null}
          </Panel>
          <Panel id="dash-stale-work" title="Stale work" summary={!delivery ? "Not set up" : `${staleStories.count} untouched ${STALE_STORY_DAYS}+ days`} summaryTone={staleStories.count ? "warn" : undefined}
            summaryHint={`Open stories with no update for ${STALE_STORY_DAYS} days or more.`} part={deliveryPart} name="GitHub">
            <h3 className="dash-subhead">Looks finished</h3>
            <ProjectItems rows={storyRows(staleStories.finished, now, true)} empty="None in the loaded stories." />
            <h3 className="dash-subhead">Not started</h3>
            <ProjectItems rows={storyRows(staleStories.notStarted, now, true)} empty="None in the loaded stories." />
          </Panel>
          <Panel id="dash-goals" title="Goals" summaryHint={`Goals ${lifeGoals ? "in GemLife" : "on the Notion goals board"} whose Status is In progress; stalled means no edit for 14 days.`} summary={summaryFor(goals, countText(goalsData.activeCount, "in progress") + (stalled ? ` · ${stalled} stalled` : ""))} summaryTone={goals.error || stalled ? "warn" : undefined}
            part={goals} name={lifeGoals ? "GemLife goals" : "The Notion goals board"} stale={staleFor("goals")} source={{ href: safeUrl(goalsData.sourceUrl), label: "Open the goals board" }}>
            {goalsData.writeNote ? <p className="dash-note dash-note-stale">{goalsData.writeNote}</p> : null}
            {/* Add a goal (PORT-337): shown once GemLife feeds this panel; the goal saves to GemLife. */}
            {lifeGoals ? <GoalButton onSaved={() => void fetchView().then(show)} /> : null}
            <CappedList max={2} label="Goals, scrollable">
            <ul className="dash-list">
              {goalRows.length ? goalRows.map((goal, index) => {
                const progress = num(goal.progress);
                const idle = num(goal.idleDays);
                return (
                  <li key={str(goal.id) || index}>
                    <ItemTitle title={str(goal.name)} url={safeUrl(goal.url)} />
                    <span className="dash-meta">
                      {str(goal.scope) ? <span className="dash-chip">{str(goal.scope)}</span> : null}
                      {goal.stalled === true ? <span className="dash-chip dash-chip-warn">Stalled</span> : null}
                      <span>{idle === null ? "Last edit unknown" : idle === 0 ? "Edited today" : `${idle} day${idle === 1 ? "" : "s"} since last edit`}</span>
                    </span>
                    <span className="dash-goal-progress">
                      {progress === null ? null : <progress max={1} value={progress} aria-label={`${str(goal.name)} progress`}>{Math.round(progress * 100)}%</progress>}
                      <span className="dash-muted">{progress === null ? "" : `${Math.round(progress * 100)}% · `}{str(goal.progressSource)}</span>
                    </span>
                    {str(goal.nextStep) ? <span className="dash-meta"><span>Next: {safeUrl(goal.nextUrl) ? <a href={safeUrl(goal.nextUrl)!} target="_blank" rel="noopener noreferrer">{str(goal.nextStep)}</a> : str(goal.nextStep)}</span></span> : null}
                  </li>
                );
              }) : <li className="dash-empty">{goals.error ? "No goal data." : "No goals are in progress."}</li>}
            </ul>
            </CappedList>
            {goals.value ? (
              <p className="dash-muted">
                Up next: {goalsData.nextCount ?? 0} · Blocked: {goalsData.blockedCount ?? 0}
              </p>
            ) : null}
            {/* Matching Notion (PORT-337): the evidence for removing the Notion reads after a week of matching data. */}
            {lifeGoals ? <p className="dash-muted">{notionMatchText(match)}</p> : null}
          </Panel>
          {/* Services (PORT-337): read from GemLife; the panel appears once GemLife is connected. */}
          {notSetUp(servicesData.part) ? null : (
            <Panel id="dash-services" title="Services" summaryHint="The services you offer, as listed in GemLife." summary={summaryFor(servicesData.part, countText(servicesData.count, "listed"))} summaryTone={servicesData.part.error ? "warn" : undefined}
              part={servicesData.part} name="GemLife services">
              <CappedList max={4} label="Services, scrollable">
                <ul className="dash-list">
                  {servicesData.services.length ? servicesData.services.map((service, index) => (
                    <li key={str(service.id) || index}>
                      <ItemTitle title={str(service.name)} url={safeUrl(service.url)} />
                      <span className="dash-meta">
                        {str(service.status) ? <span className="dash-chip">{str(service.status)}</span> : null}
                        {str(service.category) ? <span>{str(service.category)}</span> : null}
                      </span>
                    </li>
                  )) : <li className="dash-empty">{servicesData.part.error ? "No service data." : "No services are listed in GemLife."}</li>}
                </ul>
              </CappedList>
            </Panel>
          )}
          <Panel id="dash-recent" title="Recent progress" summaryHint="Merged pull requests, completed tasks, milestones and highlights in the last 14 days." summary={summaryFor(activity, `${recentCount} recent ${recentCount === 1 ? "item" : "items"}`)} summaryTone={activity.error || partial ? "warn" : undefined}
            part={activity} name="Activity" stale={staleFor("activity")}>
            <p className="dash-muted">Last 14 days{partial ? " · some sources could not be read, so counts may be incomplete" : ""}</p>
            {trend ? <p className="dash-trend">{trend.text}</p> : null}
            {/* 13-week activity grid (#269): one column per week, Sunday first. The summary is its text equivalent. */}
            {grid ? (
              <figure className="dash-heat">
                <div className="dash-heat-grid" role="img" aria-label={`Activity by day: ${grid.summary}`}>
                  <div className="dash-heat-days" aria-hidden="true">{WEEKDAYS.map((day, index) => <span key={day}>{index % 2 ? day : ""}</span>)}</div>
                  {grid.weeks.map((week) => (
                    <div key={week[0].date} className="dash-heat-week" aria-hidden="true">
                      {week.map((day) => <span key={day.date} className={day.count === null ? "dash-heat-cell dash-heat-future" : `dash-heat-cell dash-heat-${day.level}`} title={day.count === null ? undefined : `${dateText(day.date)} · ${day.count} ${day.count === 1 ? "item" : "items"}`} />)}
                    </div>
                  ))}
                </div>
                <figcaption className="dash-muted">{grid.summary}</figcaption>
              </figure>
            ) : null}
            {filters.length > 2 ? (
              <div className="dash-filters" role="group" aria-label="Filter Recent progress by project">
                {filters.map((filter) => (
                  <button key={filter.value || "all"} type="button" className="dash-filter" aria-pressed={filter.value === current}
                    onClick={() => { setPick(filter.value); setShowAll(false); }}>
                    {filter.label} · {filter.count}
                  </button>
                ))}
              </div>
            ) : null}
            <ul className="dash-list">
              {shown.length ? shown.map((row, index) => (
                <li key={`${row.at}-${index}`}>
                  <ItemTitle title={row.title} url={row.url} />
                  <span className="dash-meta">
                    {row.project !== "Other" ? <span className="dash-chip">{row.project}</span> : null}
                    <span className="dash-chip dash-chip-quiet">{row.category}</span>
                    <span className="dash-time">{dateText(row.at)}</span>
                  </span>
                </li>
              )) : <li className="dash-empty">No highlights in the last 14 days.</li>}
            </ul>
            {filtered.length > RECENT_PAGE ? (
              <button type="button" className="dash-filter" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>{showAll ? "Show fewer" : `Show all ${filtered.length}`}</button>
            ) : null}
          </Panel>
          <Panel id="dash-devtime" title="Hours per project" summaryHint="Hours this week (from Monday) from the Time Log Blocks tab, or estimated from commits when no Time Log is set." summary={summaryFor(devtime, devtimeData.weekTotal === null ? "Hours unavailable" : `${devtimeData.weekTotal} h this week`)} summaryTone={devtime.error ? "warn" : undefined}
            part={devtime} name="Hours per project" stale={staleFor("devtime")} source={{ href: safeUrl(devtimeData.sourceUrl), label: "Open where these hours come from" }}>
            {devtimeData.source ? <p className="dash-muted">From {devtimeData.source} · 30 days: {devtimeData.monthTotal ?? "—"} h</p> : null}
            {/* Estimated hours (#343): say how to switch to the real Time Log, so an estimate never looks like the log. */}
            {/commit/i.test(devtimeData.source) ? <p className="dash-muted">These are estimates. To use your Time Log, add a TimeLogSheetId row to the Settings tab of the dashboard Sheet.</p> : null}
            {current ? <p className="dash-muted">Recent progress is filtered to {current}{devRows.some((row) => str(row.name).toLowerCase() === current.toLowerCase()) ? "; its row is highlighted." : "; it has no hours logged."}</p> : null}
            {/* 8-week chart (#298): weekly totals, oldest first. Bars are decoration; each week's hours are in its text (visually hidden but the first and last labels). */}
            {devWeeks.length ? (
              <>
                <h3 id="dash-devtime-weeks-heading" className="dash-hours-subhead">Total hours per week · last {devWeeks.length} weeks</h3>
                <ul className="dash-hours-cols" aria-labelledby="dash-devtime-weeks-heading">
                  {devWeeks.map((row, index) => (
                    // Hover or focus shows the week's hours in a tooltip (owner, 11 Dec 2026); screen readers get the same text below.
                    <li key={row.week} tabIndex={0}>
                      <span className="dash-hours-tip" aria-hidden="true">Week of {dateText(row.week)}: {row.hours} h</span>
                      <span className="dash-hours-col" aria-hidden="true"><span style={{ height: `${devPeak ? Math.max(row.hours ? 4 : 0, Math.round((row.hours / devPeak) * 100)) : 0}%` }} /></span>
                      <span className={index === 0 || index === devWeeks.length - 1 ? "dash-hours-label" : "dash-hours-label visually-hidden"}>{index === devWeeks.length - 1 ? `This week · ${row.hours} h` : dateText(row.week)}</span>
                      <span className="visually-hidden">: {row.hours} hours</span>
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
            <table className="dash-table">
              <caption className="visually-hidden">Hours per project</caption>
              <thead><tr><th scope="col">Project</th><th scope="col">This week</th><th scope="col">30 days</th></tr></thead>
              <tbody>
                {devRows.length ? devRows.map((row) => <tr key={str(row.name)} className={current && str(row.name).toLowerCase() === current.toLowerCase() ? "dash-row-current" : undefined} aria-current={current && str(row.name).toLowerCase() === current.toLowerCase() ? "true" : undefined}><th scope="row">{str(row.name)}</th><td>{num(row.week) ?? "—"} h</td><td>{num(row.month) ?? "—"} h</td></tr>)
                  : <tr><td colSpan={3} className="dash-empty">{devtime.error ? "No dev time data." : "No time logged in 30 days."}</td></tr>}
              </tbody>
            </table>
          </Panel>
        </div>
      </KitSection>

      <KitSection icon="bot" title="Dev engine" sub="Shared rules, skills, and whether the agents actually use them.">
        <Panel id="dash-rule-map" title="Rule map" wide summary={!inventory ? "Not set up" : `${ruleRows.length - drift.length} of ${ruleRows.length} current`} summaryTone={drift.length ? "warn" : undefined}
          summaryHint="Choose a box to light up its path from GemsForge/platform to the repository's production branch." part={rules} name="Shared agent rules">
          <RuleMap snapshot={snapshot} />
        </Panel>
        <div className="dash-sec-grid dash-sec-grid-2">
          {/* Shared rules (#323), one card per repository (#470). */}
          <Panel id="dash-shared-rules" title="Shared rules per repository" wide summary={!inventory ? "Not set up" : `${drift.length} need attention${!listingComplete || checkedCount < ruleRows.length ? " · scanning" : ""}`}
            summaryTone={drift.length || rules.error || inventory?.referenceError ? "warn" : undefined}
            summaryHint="Compares staging and production AGENTS.md versions with GemsForge/platform staging."
            part={rules} name="Shared agent rules">
            <p className="dash-muted">Platform staging · {inventory?.reference ? `v${inventory.reference}` : "unavailable"}{inventory?.referenceError ? ` · ${inventory.referenceError}` : ""}</p>
            {inventory && <>
              <p className="dash-muted">{checkedCount} of {ruleRows.length} listed repositories checked. {!listingComplete ? "Repository listing is incomplete." : ""}</p>
              {Object.entries(inventory.owners).filter(([, owner]) => owner.error).map(([owner, value]) => <p key={owner} className="dash-muted">{owner} · {value.error}</p>)}
              <ul className="dash-rule-cards">{ruleRows.map(row => {
                const behind = drift.includes(row);
                return <li key={row.name} className={behind ? "dash-rule-card dash-rule-card-warn" : "dash-rule-card"}>
                  <strong>{row.name}</strong>
                  {([["Staging", row.staging], [row.production || "Production", row.live]] as const).map(([label, branch]) => <span key={label}>
                    {label} · {branch.version ? `v${branch.version} · ` : ""}{rulesState(branch, inventory.reference)}
                  </span>)}
                  {row.installPr && <a href={row.installPr} target="_blank" rel="noopener noreferrer">Install PR<span className="visually-hidden"> for {row.name} (opens in a new tab)</span></a>}
                  <span className="dash-muted">{row.checkedAt ? `Checked ${dateText(row.checkedAt)}` : "Not checked yet"}</span>
                </li>;
              })}</ul>
            </>}
          </Panel>
          <RulesProofPanel snapshot={snapshot} />
          <AgentSchedulesPanel snapshot={snapshot} />
          <RenewalsPanel snapshot={snapshot} now={now} />
          <Panel id="dash-ui-library" title="UI library and components" summary={!libraryRows.length ? "Not set up" : `${libraryRows.reduce((sum, row) => sum + row.closedIssues, 0)} stories closed`}
            summaryHint="Closed and open stories in GemsForge/ui. Components built are component contracts, each with a catalog story, not closed stories." part={deliveryPart} name="GitHub"
            source={library ? { href: projectDashboardHref(library.slug), label: `open the ${library.name} page`, sameTab: true } : undefined}>
            {libraryRows.length ? <p>{libraryRows.reduce((sum, row) => sum + row.openIssues, 0)} open stories · {inProgressStories(libraryStories).length} in progress · {libraryRows.reduce((sum, row) => sum + row.openPulls, 0)} open pull requests.</p>
              : <p className="dash-empty">Appears after the next progress refresh.</p>}
            <UiComponentsLine snapshot={snapshot} />
          </Panel>
        </div>
      </KitSection>

      <KitSection icon="send" title="Mail and Drive" sub="Mail, labels and Drive at a glance; the Google Workspace page has the detail.">
        <div className="dash-sec-grid dash-sec-grid-2">
          <MailVolumePanel snapshot={snapshot} />
          <MailLabelsPanel snapshot={snapshot} />
          <UnansweredPanel snapshot={snapshot} />
          <DriveCleanupPanel snapshot={snapshot} />
        </div>
        <div className="dash-sec-grid">
          <Panel id="dash-folders" title="Work folders" wide summaryHint="Enabled rows on the DriveFolders tab. One row per folder with its newest file; open a folder for its other recent files."
            summary={summaryFor(documents, `${folders.length} ${folders.length === 1 ? "folder" : "folders"}`)} summaryTone={documents.error ? "warn" : undefined}
            part={documents} name="Drive" source={{ href: safeUrl(documentsData.sourceUrl), label: "Open Drive" }}>
            <WorkFolders folders={folders} />
          </Panel>
        </div>
        <div className="dash-sec-grid dash-sec-grid-3">
          <Panel id="dash-drive" title="Recent Drive files" summaryHint="Files you edited most recently in the watched Drive folders." summary={summaryFor(drive, `${driveData.files.length} recent`)} summaryTone={drive.error ? "warn" : undefined}
            part={drive} name="Drive" source={{ href: safeUrl(driveData.sourceUrl), label: "Open Drive" }}>
            <ul className="dash-files">
              {driveData.files.length ? driveData.files.map((item, index) => (
                <li key={`${str(item.name)}-${index}`}>
                  {safeUrl(item.url) ? <a href={safeUrl(item.url)!} target="_blank" rel="noopener noreferrer">{str(item.name) || "Untitled"}</a> : <span>{str(item.name) || "Untitled"}</span>}
                  {toDate(item.editedAt) ? <span className="dash-muted"> · {dateText(item.editedAt)}</span> : null}
                </li>
              )) : <li className="dash-empty">{drive.error ? "No data." : "No files edited recently."}</li>}
            </ul>
          </Panel>
          <Panel id="dash-notion-pages" title="Recent Notion pages" summaryHint="Notion pages you edited most recently." summary={summaryFor(notionPages, `${notionPagesData.pages.length} recent`)} summaryTone={notionPages.error ? "warn" : undefined}
            part={notionPages} name="Notion" source={{ href: safeUrl(notionPagesData.sourceUrl), label: "Open Notion" }}>
            <ul className="dash-files">
              {notionPagesData.pages.length ? notionPagesData.pages.map((item, index) => (
                <li key={`${str(item.title)}-${index}`}>
                  {safeUrl(item.url) ? <a href={safeUrl(item.url)!} target="_blank" rel="noopener noreferrer">{str(item.title) || "Untitled"}</a> : <span>{str(item.title) || "Untitled"}</span>}
                  {toDate(item.editedAt) ? <span className="dash-muted"> · {dateText(item.editedAt)}</span> : null}
                </li>
              )) : <li className="dash-empty">{notionPages.error ? "No data." : "No pages edited recently."}</li>}
            </ul>
          </Panel>
          <Panel id="dash-recaps" title="Recaps" summaryHint="Projects with a sent email whose subject contains Recap; the latest per project." summary={summaryFor(recaps, `${recapRows.length} ${recapRows.length === 1 ? "project" : "projects"}`)} summaryTone={recaps.error ? "warn" : undefined}
            part={recaps} name="Gmail" source={{ href: safeUrl(recapsData.sourceUrl), label: "Open sent mail" }}>
            <ul className="dash-list">
              {recapRows.length ? recapRows.map((row, index) => {
                const days = num(row.daysSince);
                return (
                  <li key={`${str(row.project)}-${index}`}>
                    <span className="dash-item-title">{str(row.project)}</span>
                    <span className="dash-meta">
                      <span className={days !== null && days >= 14 ? "dash-chip dash-chip-warn" : "dash-chip"}>{days === null ? "—" : days === 0 ? "Today" : `${days} day${days === 1 ? "" : "s"} ago`}</span>
                      <span className="dash-time">{dateText(row.sentAt)}</span>
                    </span>
                    <span className="dash-muted">{str(row.summary)}</span>
                  </li>
                );
              }) : <li className="dash-empty">{recaps.error ? "No recap data." : "No recaps in the last 100 sent emails."}</li>}
            </ul>
          </Panel>
        </div>
      </KitSection>

      <KitSection icon="shield" title="Health" sub="Is every source current, are tokens and limits fine, and are sites up.">
        <div className="dash-sec-grid dash-sec-grid-2">
          <Panel id="dash-sources" title="Where each source stands" wide summary={!snapshot ? "Not set up" : `${sources.filter((source) => source.tone === "ok").length} of ${sources.length} fine`}
            summaryTone={sources.some((source) => source.tone === "bad") ? "bad" : sources.some((source) => source.tone === "warn") ? "warn" : undefined}
            summaryHint="One card per connected tool. The border and the pill use the colour key above." part={composedPart(snapshot)} name="Sources">
            {/* One library StatusCard per source (#430). "Not connected" has no library status, so its card stays neutral and says the word in its text. */}
            <ul className="dash-sources">
              {sources.map((source) => {
                const tone = KIT_STATUS[source.tone];
                return (
                  <li key={source.id} className={`dash-source-${source.tone}`}>
                    <StatusCard title={source.label} icon={SOURCE_ICON[source.id] ?? "chart"} tone={tone ?? "neutral"} pill={tone ? source.word : false}
                      note={source.tool} time={source.updatedAt ? dateText(source.updatedAt) : undefined}>
                      {tone ? source.note : <><span className="dash-chip dash-chip-quiet">{source.word}</span> {source.note}</>}
                    </StatusCard>
                  </li>
                );
              })}
            </ul>
          </Panel>
          <Panel id="dash-stale" title="Stale data" summary={!ages.sources.length ? "Not set up" : ages.sources.some((row) => row.stale) ? `${ages.sources.filter((row) => row.stale).length} stale` : ages.sources.some((row) => !row.measured) ? "Partly measured" : "All fresh"}
            summaryTone={ages.sources.some((row) => row.stale) ? "warn" : undefined}
            summaryHint={`A source is stale when its newest data is ${ages.threshold} or more days old. Change it with a StaleDays row on the Settings tab of the configuration Sheet.`}
            part={{ value: ages.sources.length ? {} : null, updatedAt: snapshot?.refreshedAt ?? null, error: null }} name="Stale data">
            {ages.sources.length ? (
              <ul className="dash-list dash-stale">
                {ages.sources.map((row) => (
                  <li key={row.id}>
                    <span className="dash-meta"><strong>{row.label}</strong>
                      {!row.measured ? <span className="dash-chip">Not measured</span>
                        : <span className={row.stale ? "dash-chip dash-chip-warn" : "dash-chip dash-chip-ok"}>{row.stale ? `Stale · ${row.days} ${row.days === 1 ? "day" : "days"}` : row.days === 0 ? "Today" : `${row.days} ${row.days === 1 ? "day" : "days"} old`}</span>}</span>
                    <span className="dash-muted">{row.measured ? `${row.id === "github" ? "Last read" : row.id === "timeLog" ? "Newest logged day" : "Newest data"} ${dateText(row.at)}` : "No newest-data time yet; measured after the next refresh of this source."}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="dash-empty">Ages appear after the sources first load.</p>}
          </Panel>
          <Panel id="dash-limits" title="Limits and access" summary={snapshot?.sections.limits || limits.crons.length || limits.sites.length || limits.refused.length ? limits.summary : "Not set up"} summaryTone={limits.tone || undefined}
            summaryHint="Cron Triggers used per Cloudflare account, 24-hour Worker requests per connected site, GitHub’s hourly API limit, token expiry where reported, and sources refused by the last refresh. Cloudflare request quotas are not reported here."
            part={snapshot?.sections.limits ? readSection(snapshot, "limits") : { value: limits.crons.length ? {} : null, updatedAt: cloud.updatedAt, error: null }} name="Limits and access">
            <h3 className="dash-subhead">Refused access</h3>
            {limits.refused.length ? (
              <ul className="dash-list dash-limits-refused">
                {limits.refused.map((row) => (
                  <li key={row.source}>
                    <span className="dash-meta"><strong>{row.source}</strong><span className="dash-chip dash-chip-bad">Refused</span></span>
                    <span>{row.fix}</span>
                    {row.since ? <span className="dash-muted">Last good data {dateText(row.since)}</span> : null}
                  </li>
                ))}
              </ul>
            ) : <p className="dash-muted">No source refused the last refresh.</p>}
            <h3 className="dash-subhead">Limits</h3>
            <ul className="dash-list dash-limits">
              {limits.crons.map((line, index) => (
                <li key={`${line.label}-${index}`}>
                  <span className="dash-meta"><strong>Cron Triggers{limits.crons.length > 1 ? ` · ${line.label.replace(/^www\./, "")}` : ""}</strong>
                    <span className={line.tone ? `dash-chip dash-chip-${line.tone}` : "dash-chip"}>{line.text}{line.tone === "bad" ? " · at the limit" : ""}</span></span>
                  {line.detail ? <span className="dash-muted">{line.detail}</span> : null}
                </li>
              ))}
              {limits.rate ? <li><span className="dash-meta"><strong>GitHub API</strong><span className={limits.rate.tone ? "dash-chip dash-chip-warn" : "dash-chip"}>{limits.rate.text}</span></span></li> : null}
              {limits.sites.map((line) => (
                <li key={line.hostname}>
                  <span className="dash-meta"><strong>Site requests · {line.hostname}</strong><span className={line.measured ? "dash-chip" : "dash-chip dash-chip-quiet"}>{line.text}</span></span>
                </li>
              ))}
              {!limits.crons.length && !limits.rate && !limits.sites.length ? <li className="dash-empty">Limits appear after the next Cloudflare and workspace refresh.</li> : null}
            </ul>
            {limits.sites.length ? <p className="dash-muted">Cloudflare Worker requests from Site health{cloud.updatedAt ? ` · updated ${dateText(cloud.updatedAt)}` : ""}{cloud.error ? " · last good data; refresh failed" : ""}. Cloudflare request quotas are not reported here.</p> : null}
            <h3 className="dash-subhead">Token expiry</h3>
            {limits.tokens.length ? (
              <ul className="dash-list dash-limits">
                {limits.tokens.map((line) => (
                  <li key={line.setting}>
                    <span className="dash-meta"><strong>{line.service}</strong><span className="dash-muted">{line.setting}</span>
                      <span className={line.tone ? `dash-chip dash-chip-${line.tone}` : "dash-chip"}>{line.text}</span></span>
                  </li>
                ))}
              </ul>
            ) : <p className="dash-muted">Token checks appear after the next workspace refresh.</p>}
            {/* The manual register is independent of the scheduled snapshot. */}
            <IntegrationRegisterPanel />
          </Panel>
          <Panel id="dash-docs" title="Doc health" wide summary={summaryFor(docsPart, !docs ? "Not read yet" : docs.counts.fail ? `${docs.counts.fail} failing` : docs.counts.total ? "All pass" : "No docs")}
            summaryTone={docsPart.error ? "warn" : docs?.counts.fail || docs?.audit.overdue ? "bad" : docs && !docs.audit.scheduled ? "warn" : undefined}
            summaryHint="Catalogued docs (Archived and Superseded left out) by audit result in the Doc Catalog, against the 7-test documentation standard. Every doc is audited within 31 days."
            part={docsPart} name="Doc Catalog" source={{ href: safeUrl(docs?.catalogUrl), label: "Open the Doc Catalog in Notion" }}>
            {docs ? (
              <>
                <div className="dash-doc-head">
                <p className="dash-meta dash-doc-counts">
                  <span className="dash-chip dash-chip-ok">{docs.counts.pass} pass</span>
                  <span className={docs.counts.fail ? "dash-chip dash-chip-bad" : "dash-chip"}>{docs.counts.fail} fail</span>
                  <span className="dash-chip">{docs.counts.notAudited} not audited</span>
                  <span className="dash-muted">of {docs.counts.total} docs</span>
                </p>
                <p className="dash-meta">
                  <span className={docs.audit.overdue ? "dash-chip dash-chip-bad" : !docs.audit.scheduled || (docs.audit.daysLeft !== null && docs.audit.daysLeft <= 3) ? "dash-chip dash-chip-warn" : "dash-chip dash-chip-ok"}>{docs.audit.scheduled ? (docs.audit.overdue ? "Audit overdue" : "Audit scheduled") : "Not scheduled"}</span>
                  <span>{docs.audit.scheduled ? docs.audit.text.replace(/^Next audit /, "Next audit: ") : (docs.audit.day ? `${docs.audit.text.replace(/^Not scheduled · due/, "Due")} by the 31-day rule. ` : "") + "Add a NextDocAudit row to the Settings tab to schedule it."}</span>
                </p>
                </div>
                <div className="dash-doc-grid">
                <div>
                {docs.tests.length ? (<>
                  <h3 className="dash-subhead">Top failing tests</h3>
                  <ul className="dash-list dash-doc-tests">
                    {docs.tests.slice(0, 3).map((row) => <li key={row.test}><span className="dash-meta"><strong>{row.test}</strong><span className="dash-muted">{row.count} {row.count === 1 ? "doc" : "docs"}</span></span></li>)}
                  </ul>
                </>) : null}
                </div>
                <div>
                {docs.failing.length ? (<>
                  <h3 className="dash-subhead">Failing docs</h3>
                  <ul className="dash-files">
                    {docs.failing.slice(0, 5).map((doc) => (
                      <li key={doc.url}><a href={safeUrl(doc.url) ?? undefined} target="_blank" rel="noopener noreferrer">{doc.docId ? `${doc.docId} ` : ""}{doc.title}<span className="visually-hidden"> (catalog row, opens in a new tab)</span></a>
                        {doc.tests.length ? <span className="dash-muted"> · fails {doc.tests.join(", ")}</span> : null}</li>
                    ))}
                  </ul>
                  {docs.counts.fail > 5 ? <p className="dash-muted">{docs.counts.fail - 5} more failing docs are in the <a href={safeUrl(docs.catalogUrl) ?? undefined} target="_blank" rel="noopener noreferrer">Doc Catalog<span className="visually-hidden"> (opens in a new tab)</span></a>.</p> : null}
                </>) : null}
                </div>
                </div>
              </>
            ) : <p className="dash-empty">{docsPart.error ? "The Doc Catalog couldn’t be read. Limits and access names the fix." : "Appears after the next workspace refresh."}</p>}
          </Panel>
          <DeviceSyncPanel part={devicesData ?? { value: null, updatedAt: null, error: "Not set up" }} timeLog={readSection(snapshot, "timeLog")} now={now} />
          <Panel id="dash-hosted" title="Hosted projects" wide summaryHint="Cloudflare Workers and Pages projects, plus mapped sites hosted elsewhere." summary={summaryFor(hosted, `${hostedRows.length} hosted`)} summaryTone={hosted.error || hostedData.accountErrors.length || hostedRows.some((row) => row.up === false) ? "warn" : undefined}
            part={hosted} name="Cloudflare" source={{ href: safeUrl(hostedData.sourceUrl), label: "Open Cloudflare" }}>
            {/* Cron Triggers (#336), moved here from Site health (#470): a labelled group with one chip per account, red at the plan's limit.
                Which Workers hold the crons sits behind the disclosure so the card stays short. */}
            {crons.length ? (
              <details className="dash-crons">
                <summary>
                  <span className="dash-crons-label">Cron Triggers</span>
                  {crons.map((line, index) => (
                    <span key={`${line.label}-${index}`} className={line.tone ? `dash-chip dash-chip-${line.tone}` : "dash-chip"}>
                      {crons.length > 1 ? `${line.label.replace(/^www\./, "")} · ` : ""}{line.text}
                    </span>
                  ))}
                </summary>
                <ul className="dash-crons-detail">
                  {crons.map((line, index) => <li key={`${line.label}-${index}`}>{crons.length > 1 ? <strong>{line.label}: </strong> : null}{line.detail || line.text}</li>)}
                </ul>
              </details>
            ) : null}
            {/* One account the token cannot read (#343) is named here; the other accounts' projects still list below. */}
            {hostedData.accountErrors.map((row) => (
              <p key={str(row.label)} className="dash-note dash-note-stale">{hostedAccountNote(str(row.label), str(row.error))}</p>
            ))}
            <div className="dash-table-wrap">
              <table className="dash-table">
                <caption className="visually-hidden">Hosted projects</caption>
                <thead><tr><th scope="col">Project</th><th scope="col">Host</th><th scope="col">Last deploy</th><th scope="col">Errors 24 h</th><th scope="col">Status</th></tr></thead>
                <tbody>
                  {hostedRows.length ? hostedRows.map((row) => {
                    const url = safeUrl(row.url);
                    const errors = num(row.errors);
                    return (
                      <tr key={`${str(row.platform)}-${str(row.name)}`}>
                        <th scope="row">{url ? <a href={url} target="_blank" rel="noopener noreferrer">{str(row.name)}</a> : str(row.name)}</th>
                        <td><HostCell host={str(row.host)} platform={str(row.platform)} kind={str(row.kind)} /></td>
                        <td>{toDate(row.deployedAt) ? <span className="dash-time">{dateText(row.deployedAt)}</span> : "—"}</td>
                        <td>{errors === null ? "—" : errors}</td>
                        <td>{row.up === true ? "Up" : row.up === false ? <span className="dash-chip dash-chip-bad">Down</span> : "Not checked"}</td>
                      </tr>
                    );
                  }) : <tr><td colSpan={5} className="dash-empty">{hosted.error ? "No hosting data." : "No hosted projects found."}</td></tr>}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>
      </KitSection>
    </div>
  );
}

/** The Overview's sections in page order (#470); the section links use the same titles. */
const OVERVIEW_SECTIONS = ["Today", "This week", "Projects", "Dev engine", "Mail and Drive", "Health"] as const;

/** The band props both views share. */
type BandProps = Omit<Parameters<typeof DashBand>[0], "title" | "logo" | "answer" | "pick" | "cards" | "tiles" | "tilesLabel">;

/**
 * One project page (#470): only the parts the owner picked for project pages. The band (title,
 * short answer, date, latest refresh, Refresh now, picker, tiles and colour key), then Today,
 * Releases and hours, Planned next, Threads and PRs, Files and, on the Google Workspace page,
 * Google. Every number is this project's own, read with the filters the Overview uses (#468).
 */
function ProjectPage({ project, snapshot, devices, now, band }: { project: ProjectDashboardConfig; snapshot: DashboardSnapshot | null; devices: Section | null; now: Date; band: BandProps }) {
  const saved = savedDelivery(snapshot);
  const part = readSection(snapshot, "projectDelivery");
  const repos = project.githubRepos;
  const hasRepos = repos.length > 0;
  const stale = hasRepos && (!saved || repos.some((repo) => Boolean(saved.errors[repo])));
  const stories = deliveryStories(saved, repos);
  const planned = plannedStories(stories);
  const releases = ownerReleaseActions(project, saved);
  const pulls = openPulls(saved, repos);
  const merged = mergesPerDay(saved, now, repos);
  const gap = releaseGapRows(snapshot).rows;
  // The project's rows of each shared section, picked by the same filters the main dashboard counts (#468).
  const scoped = forProject(snapshot, { goalPage: project.notionGoalPage, timeLogLabel: project.timeLogLabel, cloudflare: project.cloudflareProjects, recapLabel: project.recapLabel, taskDatabase: project.notionTaskDatabase });
  const { hours } = scoped.parts;
  const due = splitDue(scoped.tasks.map((row) => ({ id: str(row.id), title: str(row.title), status: str(row.status), due: str(row.due), url: str(row.url), source: str(row.source) })), now);
  const today = projectToday(snapshot, project);
  const breaks = chainBreaks(snapshot, now, repos, projectSections(project));
  // Repositories with no saved record yet: their counts are unknown, never 0 (QA on #470).
  const unread = unreadRepos(saved, repos);
  const allUnread = hasRepos && unread.length === repos.length;
  const coverage = hasRepos ? rulesCoverage(snapshot, repos) : null;
  const active = readProjects(snapshot).projects.find((row) => repos.some((repo) => repo.toLowerCase() === str(row.repository).toLowerCase() || list(row.repositories).some((item) => str(item.repository).toLowerCase() === repo.toLowerCase())));
  const google = googleSites(snapshot);
  const time = scoped.time;
  const format = (value: number | null) => value === null ? "—" : value.toLocaleString("en-US");
  // A site whose error count was not read makes the total unknown, never a lower number (QA on #470).
  const errorCounts = scoped.sites.map((site) => num(site.errors));
  const siteErrors = project.cloudflareProjects?.length && errorCounts.length && errorCounts.every((count) => count !== null) ? errorCounts.reduce<number>((sum, count) => sum + (count ?? 0), 0) : null;
  const hourRows = time ? [{ label: "This week", value: num(time.week), status: "ok" as const }, { label: "Last 30 days", value: num(time.month) }].flatMap((row) => row.value === null ? [] : [{ ...row, value: row.value }]) : [];

  const inbox = readInboxThreads(snapshot);
  const root = readDriveCleanup(snapshot);
  const tiles: ExtraTile[] = project.googleWorkspace ? [
    // Google Workspace picks (#509): the inbox sample and the My Drive root.
    googlePickTile({ id: "unlabelled", label: "Inbox mail with no label", part: inbox.part, count: inbox.unlabelled, complete: true, name: "Gmail inbox sample",
      note: inbox.sampled === null ? "" : inbox.exact ? "Inbox threads with no label" : `In the newest ${inbox.sampled} inbox threads`, hint: inbox.sampled === null ? "" : sampleScope(inbox), href: safeUrl(inbox.sourceUrl) }),
    googlePickTile({ id: "loose", label: "Loose files in My Drive root", part: root.part, count: root.count, complete: root.complete, name: "My Drive root",
      note: root.target === null ? "No target set" : `Target ${root.target}`, hint: "Files and folders directly in My Drive", href: safeUrl(root.sourceUrl),
      watch: root.count !== null && root.target !== null && root.count > root.target }),
    // Gemini notebooks (#510): made of planned, from the Sheet's Notebooks tab.
    notebooksTile(readNotebooks(snapshot)),
    { id: "sites", label: "Google Sites", value: google, note: google === null ? "Not read yet" : "From Hosted projects; use not measured" },
    mailTile(snapshot),
  ] : [
    { id: "rules", label: coverage?.reference ? `On rules v${coverage.reference}` : "On the newest rules", value: coverage?.total ? `${coverage.current} of ${coverage.total}` : null, tone: coverage && coverage.current < coverage.total ? "watch" : "neutral",
      note: !hasRepos ? "No repository" : !coverage ? "Shared rules not read yet" : !coverage.total ? "Not in the shared rules inventory"
        : `${coverage.total === 1 ? "repository" : "repositories"} on both branches${coverage.unlisted.length ? ` · ${coverage.unlisted.length} not in the inventory` : ""}` },
    { id: "project", label: "Active project", value: active ? str(active.status) || "In progress" : "—", note: active ? str(active.name) : hasRepos ? "No active Notion project for this repository" : "No repository mapped" },
    { id: "tasks", label: "Tasks due", value: project.notionTaskDatabase ? due.overdue.length + due.week.length : null, tone: due.overdue.length ? "broken" : "neutral",
      note: project.notionTaskDatabase ? `${due.overdue.length} overdue` : "Needs this project's Notion task list in its config" },
    { id: "sites", label: "Sites hosted", value: project.cloudflareProjects?.length ? scoped.sites.length : null, note: project.cloudflareProjects?.length ? "From Cloudflare" : "Needs this project's Cloudflare names in its config" },
    { id: "errors", label: "Site errors in 24 h", value: siteErrors, note: !project.cloudflareProjects?.length ? "Needs this project's Cloudflare names in its config" : siteErrors === null ? "Not read for every site yet" : "Worker errors" },
    // Mail to answer was picked for both views (#470); Gmail is not split by project, so every page shows the same count.
    mailTile(snapshot),
  ];
  const sections = ["Today", "Releases and hours", "Planned next", "Threads and PRs from this project", "Files", ...(project.googleWorkspace ? ["Google"] : [])];
  const noRepo = <p className="dash-empty">This project has no GitHub repository in its dashboard configuration, so this part is not connected.</p>;

  return (
    <div className="dash-project-view">
      <DashBand {...band} title={project.name} logo={<span className="dash-band-logo"><ProjectLogoMark name={project.name} size={64} /></span>} pick={project.slug} cards={[]} tiles={tiles} tilesLabel={`${project.name} in numbers`}
        answer={<><b>Short answer:</b> {projectShortAnswer(snapshot, project)}</>} />
      <SectionNav className="dash-secnav" label="Sections" items={sections.map((title) => ({ id: sectionId(title), label: title.replace(" from this project", "") }))} />
      {/* A repository never read has no last details to show; the short answer already says it is not read yet. */}
      {stale && !allUnread ? <p className="dash-note dash-note-stale" role="status">Some GitHub details for this project could not refresh. The last known details are shown, marked by their date.</p> : null}

      <KitSection icon="flag" startOpen title="Today" sub="Only this project.">
        <div className="dash-sec-grid dash-sec-grid-2">
          <Panel id="project-today" title="Today, most urgent first" summary={!snapshot || !hasRepos ? "Not set up" : allUnread ? "Not read yet" : `${today.length} ${today.length === 1 ? "item" : "items"}`}
            summaryTone={today.some((item) => item.tone === "bad") ? "bad" : today.some((item) => item.tone === "warn") ? "warn" : undefined} part={hasRepos ? part : composedPart(snapshot, false)} name="GitHub">
            {hasRepos ? <TodayList items={today} empty="Nothing on this project needs you right now." /> : noRepo}
          </Panel>
          <ChainBreaks breaks={breaks} snapshot={snapshot} scope="of this project" />
        </div>
      </KitSection>

      <KitSection icon="code" title="Releases and hours" sub="What is on staging but not live, and time spent here.">
        <div className="dash-sec-grid dash-sec-grid-2">
          <Panel id="project-lanes" title="Release lanes" summary={!hasRepos ? "Not set up" : releases.length ? `${releases.length} waiting on you` : allUnread ? "Not read yet" : unread.length ? `${unread.length} not read` : "Nothing waiting"} summaryTone={releases.length ? "warn" : undefined}
            summaryHint="Staging, the open release pull request and production, per repository." part={hasRepos ? part : composedPart(snapshot, false)} name="GitHub">
            {hasRepos ? <>
              <ReleaseFlow waiting={releases.length} />
              <ul className="dash-files dash-lane-rows">
                {repos.map((repo) => {
                  const row = saved?.repos[repo];
                  const staging = row?.staging || project.releaseLanes?.staging || "staging";
                  const production = row?.production || project.releaseLanes?.production || "master";
                  const release = releases.find((pull) => row?.pulls.some((item) => item.url === pull.url));
                  const lag = gap.find((item) => item.repo.toLowerCase() === repo.toLowerCase());
                  const waiting = lag ? lag.stories.length || lag.ahead : 0;
                  return <li key={repo}><strong>{repo}</strong>{" · "}
                    <a href={`https://github.com/${repo}/tree/${staging}`} target="_blank" rel="noopener noreferrer">{staging}</a>{" · "}
                    {lag ? waiting ? <a href={safeUrl(lag.compareUrl) ?? `https://github.com/${repo}`} target="_blank" rel="noopener noreferrer">{waiting} {lag.stories.length ? (waiting === 1 ? "story" : "stories") : (waiting === 1 ? "commit" : "commits")} not live</a> : <span>Staging matches {production}</span> : <span>Gap not read yet</span>}{" · "}
                    {release ? <a href={release.url} target="_blank" rel="noopener noreferrer">Release PR waits on you</a> : <span>{!row ? "Release PR not read" : row.openPulls === row.pulls.length ? "No open release PR" : "Release PR not verified"}</span>}{" · "}
                    <a href={`https://github.com/${repo}/tree/${production}`} target="_blank" rel="noopener noreferrer">{production}</a></li>;
                })}
              </ul>
            </> : noRepo}
          </Panel>
          <Panel id="project-hours" title="Hours on this project" summary={!project.timeLogLabel ? "Not set up" : time ? `${format(num(time.week))} h this week` : "No row"}
            summaryHint="Hours from the Time Log Sheet for this project's row." part={hours} name="Time Log">
            {!project.timeLogLabel ? <p className="dash-empty">Needs this project’s Time Log name in its dashboard configuration.</p>
              : time && hourRows.length ? <BarList label={`Hours on ${project.name}`} rows={hourRows} />
              : time ? <p className="dash-muted">The Time Log row for {project.timeLogLabel} has no hours filled in.</p>
              : <p className="dash-muted">No Time Log row named {project.timeLogLabel}.</p>}
          </Panel>
        </div>
      </KitSection>

      <KitSection icon="cal" title="Planned next" sub="The next stories on this project's board.">
        <Panel id="project-planned" title="Next stories" summary={!hasRepos ? "Not set up" : allUnread ? "Not read yet" : `${planned.length} planned${unread.length ? ` · ${unread.length} not read` : ""}`} summaryHint="Open stories labelled future, backlog, planned or ready."
          part={hasRepos ? part : composedPart(snapshot, false)} name="GitHub">
          {hasRepos ? <ProjectItems rows={storyRows(planned, now, repos.length > 1)} empty={saved && !allUnread ? "No story has a planned label." : "Appears after the next progress refresh."} /> : noRepo}
          {hasRepos && unread.length && !allUnread ? <p className="dash-muted">Not read yet: {unread.join(", ")}. Their stories appear after a later refresh.</p> : null}
          {hasRepos && saved && !storiesComplete(saved, repos) ? <p className="dash-muted">This repository has more open stories than one read holds, so the list may be short.</p> : null}
        </Panel>
      </KitSection>

      <KitSection icon="link" title="Threads and PRs from this project" sub="Claude threads and pull requests that touched it this week.">
        <div className="dash-sec-grid dash-sec-grid-2">
          <Panel id="project-pulls" title="Pull requests" summary={!hasRepos ? "Not set up" : allUnread ? "Not read yet" : pulls ? `${pulls.length} open · ${merged.known && !merged.missing.length ? merged.total : "—"} merged` : "Partial"}
            summaryTone={hasRepos && !pulls ? "warn" : undefined} summaryHint="Open pull requests now, and pull requests merged in the last 7 days." part={hasRepos ? part : composedPart(snapshot, false)} name="GitHub">
            {hasRepos ? <>
              <h3 className="dash-subhead">Open</h3>
              <ProjectItems rows={(pulls ?? []).map((pull) => ({ ...pull, note: `${pull.head} → ${pull.base}${pull.draft ? " · draft" : ""}` }))} empty={pulls ? "No open pull requests." : "The open list is not fully read."} />
              <h3 className="dash-subhead">Merged this week</h3>
              <ProjectItems rows={merged.merges.map((row) => ({ ...row, note: dateText(row.at) }))} empty={merged.known ? "None merged in 7 days." : "Merges are not fully read."} />
              {merged.known && merged.missing.length ? <p className="dash-muted">Merges not fully read for {merged.missing.join(", ")}.</p> : null}
            </> : noRepo}
          </Panel>
          <ThreadsPanel devices={devices} repos={project.githubRepos} now={now} />
        </div>
      </KitSection>

      <KitSection icon="folder" title="Files" sub="This project's Drive folders.">
        {project.googleWorkspace ? (
          <Panel id="project-folders" title="Drive folder hierarchy" summary={summaryFor(readDocuments(snapshot).part, `${readDocuments(snapshot).folders.length} ${readDocuments(snapshot).folders.length === 1 ? "folder" : "folders"}`)} part={readDocuments(snapshot).part} name="Drive"
            source={{ href: safeUrl(readDocuments(snapshot).sourceUrl), label: "Open Drive" }}>
            <WorkFolders folders={readDocuments(snapshot).folders} />
          </Panel>
        ) : <ProjectFoldersPanel snapshot={snapshot} project={project} />}
      </KitSection>

      {project.googleWorkspace ? (
        <KitSection icon="gear" title="Google" sub="Apps Script, secrets, booking, notebooks and Sites.">
          <div className="dash-sec-grid dash-sec-grid-2">
            <AppsScriptPanel snapshot={snapshot} />
            <RawSecretsPanel snapshot={snapshot} />
            <ScriptPropertiesPanel snapshot={snapshot} />
            <BookingPanel snapshot={snapshot} now={now} />
            <NotebooksPanel snapshot={snapshot} />
            <Panel id="project-google-sites" title="Google Sites" summary={google === null ? "Not set up" : `${google} hosted`} summaryHint="Hosted projects whose host is Google Sites." part={readHosted(snapshot).part} name="Cloudflare and hosting">
              <LinkList rows={google ? readHosted(snapshot).projects.filter((row) => str(row.host) === "google-sites").map((row) => ({ key: str(row.name), title: str(row.name), url: str(row.url) })) : []}
                empty={google === null ? "Appears after the next hosting refresh." : "No Google Sites among the hosted projects."} />
              <p className="dash-muted">Whether each site is in use is not measured yet.</p>
            </Panel>
          </div>
        </KitSection>
      ) : null}
    </div>
  );
}
