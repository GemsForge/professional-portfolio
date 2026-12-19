"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Button, SectionHeading, StatTile, StatusCard, StatusKey as KitStatusKey, StatusPill, TimeBadge, type DashStatus } from "@gemsforge/ui";
import { Loading } from "@/components/ui-states";
import { createPortal } from "react-dom";
import {
  MESSENGER_URL,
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
  field,
  hostedAccountNote,
  kpiCards,
  leadsSection,
  leadsSummary,
  list,
  num,
  projectFilters,
  recentActivity,
  refreshStatus,
  siteHealthSummary,
  safeUrl,
  sectionNote,
  str,
  toDate,
  todayItems,
  weekTrend,
  type DashboardSnapshot,
  type Section,
  type Tone,
  statusTone,
  sectionShown,
} from "@/lib/owner-dashboard";
import { isRulesInventory, rulesState, type RulesRepo } from "@/lib/shared-rules";
import { devicesStale, type DeviceReport } from "@/lib/owner-dashboard-devices";
import { splitDue, timeLogTone, type TimeLogValue } from "@/lib/owner-dashboard-status";
import { WAIT_KINDS, clientDateRows, clientDatesTodayItem, docHealthTodayItem, docHealthView, limitsTodayItem, limitsView, ownerWaitGroups, ownerWaitsTodayItem, releaseGapRows, sourceAges, staleText, staleTodayItem } from "@/lib/owner-dashboard-workspace";
import { requestJson } from "@/lib/homepage-content";
import { forProject, readActivity, readCalendar, readDocuments, readGoals, readHosted, readHours, readOwnerWaits, readProjectDelivery, readProjects, readRecaps, readRecentDrive, readRecentPages, readSection, readSites, readTasks } from "@/lib/dashboard-sources/snapshot";
import { ReleaseButton } from "@/components/owner-dashboard-release";
import { AiFootersBody, useAiFooters } from "@/components/owner-dashboard-footers";
import { footerView } from "@/lib/owner-dashboard-footers-view";
import { IntegrationRegisterPanel } from "@/components/integration-register";
import { useStudioActionsSlot } from "@/hooks/use-studio-actions-slot";
import { useReducedMotion } from "@/hooks/use-reduced-motion";
import { useDashboardFullScreen } from "@/hooks/use-dashboard-full-screen";
import { PROJECT_DASHBOARDS, completeProjectMetric, ownerReleaseActions, projectDashboard, projectDashboardHref, projectLogo, orderStages, type ProjectDashboardConfig, type ProjectDelivery } from "@/lib/owner-dashboard-projects";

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
};

/** Icon square for a panel heading (#373). Unknown ids fall back to the chart icon. */
function PanelIcon({ id }: { id: string }) {
  const key = id.replace(/^dash-/, "").replace(/^project-.*/, "project");
  return <span className="dash-panel-icon" aria-hidden="true"><svg viewBox="0 0 24 24" dangerouslySetInnerHTML={{ __html: PANEL_ICON[key] ?? PANEL_ICON.project }} /></span>;
}

/**
 * Link for a Today item (#359): a `#` link jumps to a panel on this page in the same tab;
 * anything else is a source in another tool and opens in a new tab.
 */
function TodayLink({ url, children }: { url: string; children: ReactNode }) {
  return url.startsWith("#") ? <a href={url}>{children}</a> : <a href={url} target="_blank" rel="noopener noreferrer">{children}</a>;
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

/** Library icon (dashboard kit set) per section icon name used on this page (#430). */
const KIT_ICON: Record<string, string> = { user: "user", projects: "map", chart: "chart", gauge: "gear", calendar: "cal", recent: "bolt", sites: "shield", leads: "users" };

/**
 * A page section in the Project status page's style (#375): the library's SectionHeading (#430: icon badge,
 * Georgia heading outside the cards and a one-line explanation), then the section's content.
 */
function KitSection({ icon, title, sub, startOpen = false, children }: { icon: string; title: string; sub: string; startOpen?: boolean; children: ReactNode }) {
  const id = `dash-sec-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
  const phone = useSyncExternalStore(subscribePhoneWidth, readPhoneWidth, () => false);
  const [open, setOpen] = useState(startOpen);
  const bodyId = `${id}-body`;
  // A Today or "waiting on you" link to a panel inside a folded section opens that section first (#502).
  useEffect(() => {
    if (!phone) return;
    const reveal = (hash: string) => {
      const body = document.getElementById(bodyId);
      const target = hash.length > 1 ? document.getElementById(decodeURIComponent(hash.slice(1))) : null;
      if (!body || !target || !body.contains(target)) return;
      setOpen(true);
      requestAnimationFrame(() => target.scrollIntoView());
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
  }, [phone, bodyId]);
  return (
    <section className={phone ? "dash-sec dash-sec-fold" : "dash-sec"} aria-labelledby={id}>
      <div className="dash-sec-top">
        <SectionHeading id={id} title={title} sub={sub} icon={KIT_ICON[icon] ?? "flag"} />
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

/**
 * Project lanes (#375): the Project status page's release lanes for the owner's active Notion
 * projects. Each lane shows the project's stages in order with their counts (the last stage is
 * the done end), then its open pull requests as the step waiting on review.
 */
function ProjectLanes({ projects, active }: { projects: Section; active: Record<string, unknown>[] }) {
  if (projects.error && !active.length) return <p className="dash-lane-empty">{friendlyError(projects.error, "The Notion project list")}</p>;
  if (!active.length) return <p className="dash-lane-empty">No active projects in the current snapshot.</p>;
  return (
    <ul className="dash-lanes">
      {active.map((project, index) => {
        const stages = field(project, "stages");
        const stageList = stages && typeof stages === "object" ? orderStages(Object.entries(stages as Record<string, unknown>).filter(([, count]) => num(count) !== null)) : [];
        const openPulls = num(project.openPulls);
        const pullsUrl = safeUrl(`${str(project.githubUrl)}/pulls`);
        const repository = str(project.repository);
        const repositories = list(project.repositories);
        const delivery = str(project.deliveryStatus);
        return (
          <li key={str(project.id) || index} className="dash-lane">
            <div className="dash-lane-name">
              <h3><ProjectLogoMark name={str(project.name)} />{safeUrl(project.url) ? <a href={safeUrl(project.url)!} target="_blank" rel="noopener noreferrer">{str(project.name)}</a> : str(project.name)}</h3>
              {repositories.length > 1 ? <>
                <ul aria-label="Mapped repositories">{repositories.map(repo => <li key={str(repo.repository)}>
                  {safeUrl(repo.githubUrl) ? <a href={safeUrl(repo.githubUrl)!} target="_blank" rel="noopener noreferrer">{str(repo.repository)}<span className="visually-hidden"> (opens in a new tab)</span></a> : str(repo.repository)}
                </li>)}</ul>
                {delivery ? <small>{delivery}</small> : null}
              </> : <small>{repository ? repository + (delivery ? ` · ${delivery}` : "") : "No repository mapped"}</small>}
            </div>
            <ol className="dash-lane-flow">
              {stageList.length ? stageList.map(([name, count], step) => {
                const last = step === stageList.length - 1;
                const tone = last ? "ok" : (num(count) ?? 0) > 0 && step === stageList.length - 2 ? "progress" : "plain";
                return <li key={name} className={`dash-lane-step dash-lane-${tone}`}><b>{name}</b><span>{num(count)} {num(count) === 1 ? "item" : "items"}</span></li>;
              }) : <li className="dash-lane-step dash-lane-progress"><b>Status</b><span>{str(project.status) || "In progress"}</span></li>}
              {openPulls !== null && repositories.length > 1 ? (
                <li className={`dash-lane-step ${openPulls ? "dash-lane-warn" : "dash-lane-plain"}`}><b>Pull requests</b>
                  <span>{openPulls}{project.cappedOpenPulls ? "+" : ""} open{project.partialOpenPulls ? " · partial" : ""}</span></li>
              ) : openPulls !== null && pullsUrl ? (
                <li className={`dash-lane-step ${openPulls ? "dash-lane-warn" : "dash-lane-plain"}`}><b>Pull requests</b>
                  <a href={pullsUrl} target="_blank" rel="noopener noreferrer">{openPulls >= 100 ? "100+" : openPulls} open<span className="visually-hidden"> pull requests for {str(project.name)} (opens in a new tab)</span></a></li>
              ) : null}
            </ol>
          </li>
        );
      })}
    </ul>
  );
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

/** How long each site stays on screen while the Site health carousel plays (#336). */
const SITE_SLIDE_MS = 6000;

/**
 * Site health carousel (#336): one site per slide, with previous, next,
 * pause and dot controls. Follows the case-study story carousel's rules
 * (`static-source/assets/projects-redesign.js`): it never autoplays under
 * `prefers-reduced-motion`, stops for good once keyboard focus moves inside it, and
 * waits while the pointer is over it. Arrow keys move between slides; each
 * slide is announced as "Site n of N", politely only while paused so autoplay
 * never talks over the reader. With one site it shows the slide alone.
 */
function SiteCarousel({ slides }: { slides: { key: string; label: string; content: ReactNode }[] }) {
  const [index, setIndex] = useState(0);
  // "auto" plays unless the reader asked for reduced motion; Play and Pause (or focus inside) override it.
  const [choice, setChoice] = useState<"auto" | "play" | "pause">("auto");
  const [hovered, setHovered] = useState(false);
  const reduced = useReducedMotion();
  const playing = choice === "play" || (choice === "auto" && !reduced);
  const count = slides.length;
  const current = count ? Math.min(index, count - 1) : 0;
  const go = useCallback((next: number) => setIndex((next + count) % count), [count]);
  useEffect(() => {
    if (!playing || hovered || count < 2) return;
    const timer = window.setTimeout(() => go(current + 1), SITE_SLIDE_MS);
    return () => window.clearTimeout(timer);
  }, [playing, hovered, current, count, go]);
  if (!count) return null;
  if (count === 1) return <ul className="dash-list">{slides[0].content}</ul>;
  const slide = slides[current];
  return (
    <section className="dash-carousel" aria-roledescription="carousel" aria-label="Production sites"
      onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
      // Keyboard focus inside stops autoplay for good; a mouse click on Pause or Play must not count as that.
      onFocus={(event) => { if (event.target.matches(":focus-visible")) setChoice("pause"); }}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft") { event.preventDefault(); go(current - 1); }
        if (event.key === "ArrowRight") { event.preventDefault(); go(current + 1); }
      }}>
      <div aria-live={playing ? "off" : "polite"} aria-atomic="true">
        {/* Not keyed by site: the slide updates in place, so focus on its link survives an arrow key. */}
        <div role="group" aria-roledescription="slide" aria-label={`Site ${current + 1} of ${count}`}>
          <ul className="dash-list">{slide.content}</ul>
        </div>
      </div>
      {/* One compact row: previous, a dot per site, next, then pause or play. */}
      <div className="dash-carousel-controls">
        <button type="button" className="dash-carousel-step" onClick={() => go(current - 1)} aria-label="Previous site">‹</button>
        {slides.map((item, at) => (
          <button key={item.key} type="button" className="dash-carousel-dot" aria-current={at === current ? "true" : undefined}
            aria-label={`Show site ${at + 1} of ${count}: ${item.label}`} onClick={() => go(at)} />
        ))}
        <button type="button" className="dash-carousel-step" onClick={() => go(current + 1)} aria-label="Next site">›</button>
        <button type="button" className="dash-carousel-toggle" onClick={() => setChoice(playing ? "pause" : "play")}>{playing ? "Pause" : "Play"}</button>
      </div>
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
 * Owner dashboard (#209): the scan-first review page ported from the Apps
 * Script dashboard. Reads the stored snapshot from `/api/owner-dashboard`
 * (owner-only) and renders, in the same order on every screen size: the Today
 * line, five KPI cards, Next up, Projects in motion, Recent progress (with a
 * project filter), Site health, and Work folders. Every rule lives in
 * `lib/owner-dashboard.ts`; a failed source shows its last value with a stale
 * note, never a zero. The page is read-only and links out to each source.
 *
 * Sync (#269): the saved view is reloaded every minute while the tab is
 * visible and when it regains focus, so an open tab never drifts from the
 * snapshot. "Refresh now" runs the three source groups on demand and reloads.
 * A reload that fails keeps the data on screen and says so in the status.
 * Leads come live from the Messenger database with every load.
 *
 * Layout (#235): the refresh status sits in the studio top bar. Today and the
 * KPI cards span the page; below them the main column holds Next up, Projects
 * in motion and Recent progress (with the 13-week activity grid), and a side
 * panel holds Leads, Site health and Work folders. Below 1280px the side panel moves under the main column.
 *
 * Status panels (#300): Goals leads the main column, followed by Hosted projects and
 * Hours per project (just above Recent progress, following its project filter); Recaps, Recent Drive files and Recent Notion pages join
 * the side panel. The Tasks due card opens the tasks it counted.
 */
/** Read the bookmark without a hydration mismatch or a render-triggering mount effect. */
function subscribeDashboardUrl(notify: () => void) {
  window.addEventListener("popstate", notify);
  return () => window.removeEventListener("popstate", notify);
}
const readDashboardProject = () => new URLSearchParams(window.location.search).get("project");
const initialDashboardProject = () => null;

/** Owner workspace view; Limits reuses saved per-site Worker analytics and marks missing counts unavailable (#396). */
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
  /** Outcome of the last "Refresh now", announced above the Today line; `problems` lists sections that failed. */
  const [refreshNote, setRefreshNote] = useState<{ text: string; problems: string[] } | null>(null);
  const loaded = useRef(false);
  const [state, setState] = useState<"loading" | "ready" | "empty" | "error">("loading");
  const [message, setMessage] = useState("");
  const [now, setNow] = useState<Date | null>(null);
  const [pick, setPick] = useState("");
  const [showAll, setShowAll] = useState(false);
  const actionsSlot = useStudioActionsSlot();
  // Full screen mode (#385): hides the Studio menu so the dashboard fills the screen.
  const [fullScreen, toggleFullScreen] = useDashboardFullScreen();
  // AI footers tile (PORT-312): read live from the cleanup workflow, not from the snapshot.
  const footers = useAiFooters();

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
  const leads = leadsSection(leadsData);
  const leadRows = list(field(leads.value, "conversations"));
  const waitingSince = toDate(field(leads.value, "waitingSince"));
  // Workspace health (#359): its Today items join the line after new leads.
  const limits = limitsView(snapshot, now);
  // Waiting on you (#358): merges, reviews and decisions GitHub says wait on the owner.
  const waitsData = readOwnerWaits(snapshot);
  const waits = waitsData.part;
  const rules = readSection(snapshot, "sharedRules");
  const inventory = isRulesInventory(rules.value) ? rules.value : null;
  const ruleRows: RulesRepo[] = Array.isArray(inventory?.repos) ? inventory.repos : [];
  const drift = ruleRows.filter(row => [row.staging, row.live].some(v => ["behind", "not installed"].includes(rulesState(v, inventory?.reference ?? null))));
  const listingComplete = Boolean(inventory && Object.values(inventory.owners).every(owner => owner.complete && !owner.error));
  const checkedCount = ruleRows.filter(row => row.checkedAt).length;
  const waitGroups = ownerWaitGroups(snapshot);
  const waitCount = waitGroups.reduce((sum, group) => sum + group.items.length, 0);
  // Release gap (#357): what is on staging but not live, per repository; an open release PR from Waiting on you is linked beside it.
  const gapPart = readSection(snapshot, "releaseGap");
  const gap = releaseGapRows(snapshot);
  const releasePulls = waitGroups.find((group) => group.kind === "release")?.items ?? [];
  // Stale data (#360): each watched source's age; a stale one warns on its panel and in the Today line.
  const ages = sourceAges(snapshot, now);
  // Client dates (#361): handoffs and deadlines naming a client, in date order.
  const clientPart = readSection(snapshot, "clientDates");
  const clients = clientDateRows(snapshot, now);
  // Doc health (#362): the Doc Catalog's audit results and the next audit day.
  const docsPart = readSection(snapshot, "docHealth");
  const docs = docHealthView(snapshot, now);
  const staleFor = (name: string) => { const hit = ages.sources.find((source) => source.stale && source.section === name); return hit ? staleText(hit) : undefined; };
  const today = todayItems(snapshot, now, leads, [ownerWaitsTodayItem(snapshot), clientDatesTodayItem(clients), docHealthTodayItem(docs), limitsTodayItem(limits), staleTodayItem(ages)].filter((item): item is NonNullable<typeof item> => Boolean(item)));
  const grid = activityGrid(snapshot);
  const trend = weekTrend(snapshot, now);
  const cards = kpiCards(snapshot, now);
  // #375: the numbered "waiting on you" title counts Broken and Needs you items; every source gets a card.
  const waiting = today.filter((item) => item.tone === "bad" || item.tone === "warn");
  const sources = sourceStatuses(snapshot, now, ages.sources);
  // Every section is read through its typed getter (#468).
  const projectsData = readProjects(snapshot), tasksData = readTasks(snapshot), calendarData = readCalendar(snapshot), cloudData = readSites(snapshot);
  const documentsData = readDocuments(snapshot), activityData = readActivity(snapshot);
  const projects = projectsData.part;
  const tasks = tasksData.part;
  const calendar = calendarData.part;
  const cloud = cloudData.part;
  const documents = documentsData.part;
  const activity = activityData.part;
  // Status panels (#300).
  const goalsData = readGoals(snapshot), devtimeData = readHours(snapshot), hostedData = readHosted(snapshot);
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

  const sites = cloudData.sites;
  const down = cloudData.downCount ?? 0;
  const workerErrors = cloudData.errorCount;
  const crons = cronLines(cloud);
  const folders = documentsData.folders;
  const active = projectsData.projects;
  const shownWeek = calendarWeek(snapshot, now, weekOffset);
  const week = shownWeek.days;
  const weekCount = week.reduce((sum, day) => sum + day.events.length, 0);

  // Refresh status, portalled into the studio top bar so it stays in view while scrolling.
  const statusText = !snapshot ? "No snapshot saved yet · the dashboard fills in after the first refresh" : reloadError ? `${status.text} · couldn’t reload just now, showing the view loaded earlier` : status.text;
  const statusLine = (
    <div className="ws-actions">
      <p className={status.failures || status.overdue || reloadError ? "ws-draft-state dash-status dash-status-warn" : "ws-draft-state dash-status"} role="status" title={refreshing ? undefined : statusText}>{refreshing ? "Refreshing the oldest source…" : statusText}</p>
      <Button className="ws-bar-button" disabled={refreshing} onPress={() => void refreshNow()}>{refreshing ? "Refreshing…" : "Refresh now"}</Button>
      {/* Full screen (#385): the side menu and portfolio links step aside; Esc or the same button restores them. */}
      <Button className="ws-bar-button dash-full-toggle" onPress={toggleFullScreen}>
        {/* The label sits in its own span so phones can hide it visually (#498) and keep it as the accessible name. */}
        <span aria-hidden="true">{fullScreen ? "⤡ " : "⤢ "}</span><span className="dash-full-label">{fullScreen ? "Exit full screen" : "Full screen"}</span>
      </Button>
    </div>
  );

  const project = projectDashboard(activeProject);
  if (project) return (
    <div className="dash ws-editor">
      {actionsSlot ? createPortal(statusLine, actionsSlot) : statusLine}
      <DashboardProjectNav active={project.slug} />
      {/* #375: the page title lives in the band on every tab. */}
      <header className="dash-band dash-band-slim">
        <div className="dash-band-brand">
          <img src="/assets/gemsforge-logo.png" alt="GemsForge logo" width={64} height={64} />
          <div><h1>Work at a glance</h1><p className="dash-band-answer"><b>{project.name}:</b> releases, pull requests and stories for this project.</p></div>
        </div>
      </header>
      {refreshNote ? <p className="dash-note" role="status">{refreshNote.text}</p> : null}
      <ProjectDashboard project={project} snapshot={snapshot} now={now} />
    </div>
  );

  return (
    <div className="dash ws-editor">
      <DashboardProjectNav />
      {actionsSlot ? createPortal(statusLine, actionsSlot) : statusLine}
      {/* Result of "Refresh now": kept in the page so a long list of problems never crowds the top bar. */}
      {refreshNote ? (
        <div className={refreshNote.problems.length ? "dash-note dash-note-stale" : "dash-note"} role="status">
          {refreshNote.text}
          {refreshNote.problems.length ? <ul className="dash-problems">{refreshNote.problems.map((problem) => <li key={problem}>{problem}</li>)}</ul> : null}
        </div>
      ) : null}
      {/* Layout (#375, owner 13 Dec 2026): the Project status page's order. A forest band with the short answer,
          numbers and labels key; numbered "waiting on you" cards; project lanes; a card per source; then the panels under
          section headings. The calendar and the activity board keep their inner look. */}
      <header className="dash-band">
        <div className="dash-band-brand">
          <img src="/assets/gemsforge-logo.png" alt="GemsForge logo" width={88} height={88} />
          <div>
            <h1>Work at a glance</h1>
            <p className="dash-band-answer"><b>Short answer:</b> {snapshot ? shortAnswer(today) : "Waiting for the first refresh."}</p>
            <TimeBadge icon="cal" className="dash-band-stamp">{snapshot ? status.text : "No snapshot saved yet"}</TimeBadge>
          </div>
        </div>
        <ul className="dash-kpis" aria-label="Key numbers">
          {cards.map((kpi) => (
            <li key={kpi.id} className={`dash-kpi dash-kpi-${kpi.tone}`}>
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
          ))}
        </ul>
        <h2 className="dash-band-keytitle">What the labels mean</h2>
        <StatusKey />
      </header>

      <KitSection icon="user" startOpen title={waiting.length ? `${waiting.length} ${waiting.length === 1 ? "thing" : "things"} waiting on you` : "Nothing waiting on you"}
        sub="Most urgent first. Broken items come before the ones that only need your step.">
        {/* Only Broken and Needs-you items are numbered, so the count in the heading
            matches the cards (#375 review). Other Today items sit unnumbered below. */}
        {/* Each item is a library StatusCard (#430): its border, pill and icon carry Broken or Needs you; the list keeps the numbers. */}
        <ol className="dash-steps">
          {!snapshot ? <li><StatusCard title="Waiting for the first refresh" icon="clock" /></li>
            : waiting.length ? waiting.map((item, index) => {
              const label = item.time ? item.text.slice(item.time.length + 3) : item.text;
              return (
                <li key={item.text}>
                  <StatusCard icon={item.tone === "bad" ? "alert" : "eye"} tone={KIT_STATUS[item.tone] ?? "neutral"} pill={TONE_WORD[item.tone]} time={item.time || undefined}
                    title={<><span className="dash-step-num" aria-hidden="true">{index + 1}</span>{item.url ? <TodayLink url={item.url}>{label}</TodayLink> : label}</>} />
                </li>
              );
            }) : <li><StatusCard title="Nothing needs you right now" icon="check" tone="ok" /></li>}
        </ol>
        {snapshot && today.length > waiting.length ? (
          <>
            <h3 className="dash-steps-also">Also on today&apos;s list</h3>
            <ul className="dash-steps-other">
              {today.filter((item) => !waiting.includes(item)).map((item) => {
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
          </>
        ) : null}
      </KitSection>

      <KitSection icon="projects" title="Project lanes" sub="Each active Notion project, from its first stage to done. Open pull requests wait on review.">
        <ProjectLanes projects={projects} active={active} />
        <DashboardProjectSummary snapshot={snapshot} />
      </KitSection>

      <KitSection icon="chart" title="Where each source stands" sub="One card per connected tool. The border and the pill use the labels above.">
        {/* One library StatusCard per source (#430). "Not connected" has no library status, so its card stays neutral and says the word in its text. */}
        <ul className="dash-sources">
          {sources.map((source) => {
            const status = KIT_STATUS[source.tone];
            return (
              <li key={source.id} className={`dash-source-${source.tone}`}>
                <StatusCard title={source.label} icon={SOURCE_ICON[source.id] ?? "chart"} tone={status ?? "neutral"} pill={status ? source.word : false}
                  note={source.tool} time={source.updatedAt ? dateText(source.updatedAt) : undefined}>
                  {status ? source.note : <><span className="dash-chip dash-chip-quiet">{source.word}</span> {source.note}</>}
                </StatusCard>
              </li>
            );
          })}
        </ul>
      </KitSection>

      <KitSection icon="gauge" title="Workspace health" sub="Limits, access and anything that stops the panels below from filling in.">
        <div className="dash-sec-grid dash-sec-grid-2">
          {/* Limits and access (#359, #396): account crons, per-site Worker requests, GitHub's limit, expiry and refused sources. */}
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
          {/* Shared rules (#323): keep the inventory collapsed so the dashboard stays compact. */}
          <Panel id="dash-shared-rules" title="Shared agent rules" summary={!inventory ? "Not set up" : `${drift.length} need attention${!listingComplete || checkedCount < ruleRows.length ? " · scanning" : ""}`}
            summaryTone={drift.length || rules.error || inventory?.referenceError ? "warn" : undefined}
            summaryHint="Compares staging and production AGENTS.md versions with GemsForge/platform staging."
            part={rules} name="Shared agent rules">
            <p className="dash-muted">Platform staging · {inventory?.reference ? `v${inventory.reference}` : "unavailable"}{inventory?.referenceError ? ` · ${inventory.referenceError}` : ""}</p>
            {inventory && <>
              <p className="dash-muted">{checkedCount} of {ruleRows.length} listed repositories checked. {!listingComplete ? "Repository listing is incomplete." : ""}</p>
              {Object.entries(inventory.owners).filter(([, owner]) => owner.error).map(([owner, value]) => <p key={owner} className="dash-muted">{owner} · {value.error}</p>)}
              <details><summary>Repository versions · {ruleRows.length}</summary>
                <ul className="dash-list">{ruleRows.map(row => <li key={row.name}>
                  <strong>{row.name}</strong>
                  {([["Staging", row.staging], [row.production || "Production", row.live]] as const).map(([label, branch]) => <span key={label}>
                    {label} · {branch.version ? `v${branch.version} · ` : ""}{rulesState(branch, inventory.reference)}
                  </span>)}
                  {row.installPr && <a href={row.installPr} target="_blank" rel="noopener noreferrer">Install PR<span className="visually-hidden"> for {row.name} (opens in a new tab)</span></a>}
                  <span className="dash-muted">{row.checkedAt ? `Checked ${dateText(row.checkedAt)}` : "Not checked yet"}</span>
                </li>)}</ul>
              </details>
            </>}
          </Panel>
          {/* Waiting on you (#358): release PRs to approve, reviews requested and stories whose Plan needs a decision. */}
          <Panel id="dash-waits" title="Waiting on you" summary={summaryFor(waits, waitCount ? `${waitCount} waiting` : "None waiting")} summaryTone={waits.error || waitCount ? "warn" : undefined}
            summaryHint="Open release PRs, pull requests that request your review, and open stories with a Decision needed line, across the GitHub owners of your mapped repositories."
            part={waits} name="GitHub" source={{ href: safeUrl(waitsData.sourceUrl), label: "Open your review requests on GitHub" }}>
            {waitGroups.length ? waitGroups.map((group) => (
              <div key={group.kind} className="dash-wait-group">
                <h3 className="dash-subhead">{group.label} · {group.items.length}</h3>
                <ul className="dash-list">
                  {group.items.map((item) => (
                    <li key={item.url}>
                      <span className="dash-item-title"><a href={item.url} target="_blank" rel="noopener noreferrer">{item.title}<span className="visually-hidden"> (opens in a new tab)</span></a></span>
                      <span className="dash-muted">{item.repo.split("/")[1]}#{item.number} · {item.kind === "decision" ? <><strong>{WAIT_KINDS.decision.label}:</strong> {item.need}</> : item.need}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )) : <p className={waits.value === null ? "dash-empty" : "dash-muted"}>{waits.value === null ? "Appears after the next workspace refresh." : "Nothing is waiting on you in GitHub."}</p>}
          </Panel>
          {/* Stale data (#360): every watched source with its newest data; stale ones in words and an icon, not colour alone. */}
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
          {/* Client dates (#361): only the client, what is due and the date are saved, never an event's title or guests. */}
          <Panel id="dash-clients" title="Client dates" summary={summaryFor(clientPart, !clients.configured ? "Not set up" : clients.rows.length ? `${clients.rows.length} in 30 days` : "None in 30 days")}
            summaryTone={clientPart.error || clients.rows.some((row) => row.soon) ? "warn" : undefined}
            summaryHint="Client commitments in the next 30 days: confirmed calendar events you marked with 🤝 in the title (naming a client from the ClientNames row) or with a “Client: name” line in the description, and Notion tasks whose title names a client. Prep, holds, tentative and unaccepted events are left out. Dates within 3 days are flagged Soon."
            part={clientPart} name="Client dates">
            {!clients.configured ? <p className="dash-empty">Add a <strong>ClientNames</strong> row to the Settings tab of the configuration Sheet (client names, separated by commas) to list their handoffs and deadlines here. Mark a calendar event with 🤝 in its title, or a “Client: name” line in its description, to count it as a client commitment.</p>
              : clients.rows.length ? (
                <ul className="dash-list dash-clients">
                  {clients.rows.map((row, index) => (
                    <li key={`${row.client}-${row.at}-${index}`}>
                      <span className="dash-meta"><strong>{row.client}</strong><span>{row.what}</span>
                        <span className={row.soon ? "dash-chip dash-chip-warn" : "dash-chip"}>{row.soon ? `Soon · ${row.when}` : row.when}</span></span>
                      <span className="dash-muted">{dateText(row.at)} · {row.source}</span>
                    </li>
                  ))}
                </ul>
              ) : <p className={clientPart.value === null ? "dash-empty" : "dash-muted"}>{clientPart.value === null ? "Appears after the next workspace refresh." : "No client dates in the next 30 days."}</p>}
          </Panel>
          {/* Doc health (#362): Doc Catalog counts against the 7-test documentation standard, the top failing tests, failing docs (linking to their catalog rows) and the next audit. */}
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
          {/* AI footers (PORT-312): footers the nightly cleanup left, the last run and "Clean up now". */}
          {(() => {
            const view = footerView(footers.read, now ?? new Date(), footers.starting);
            const ready = footers.read.phase === "ready";
            return (
              <Panel id="dash-footers" title="AI footers" summary={view.summary} summaryTone={view.tone}
                summaryHint="AI attribution footers still on GitHub issues, PRs and comments after the latest cleanup run in GemsForge/.github."
                part={{ value: ready ? {} : null, updatedAt: footers.read.phase === "ready" ? footers.read.status.last?.finishedAt ?? null : null, error: footers.read.phase === "error" ? footers.read.error : null }}
                name="AI footer cleanup" liveNote={view.note} stale={view.stale}
                source={{ href: "https://github.com/GemsForge/.github/actions/workflows/strip-ai-attribution.yml", label: "open the cleanup workflow on GitHub" }}>
                <AiFootersBody state={footers} />
              </Panel>
            );
          })()}
          {/* Release gap (#357): per repository, the commits and story PRs merged to staging that production doesn't have yet. */}
          <Panel id="dash-release-gap" title="Release gap" wide summary={summaryFor(gapPart, gap.waiting ? `${gap.waiting} ${gap.waiting === 1 ? "repo" : "repos"} waiting` : "All released")} summaryTone={gapPart.error || gap.waiting ? "warn" : undefined}
            summaryHint="Commits and story PRs on staging that the production branch (main or master) doesn't have yet, per mapped repository."
            part={gapPart} name="GitHub">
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
                        <span className={row.ahead ? "dash-chip dash-chip-warn" : "dash-chip dash-chip-ok"}>{row.ahead ? `${row.ahead} commit${row.ahead === 1 ? "" : "s"} · ${row.stories.length}${row.stories.length >= 10 ? "+" : ""} stor${row.stories.length === 1 ? "y" : "ies"} waiting` : "Nothing waiting"}</span>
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
        </div>
      </KitSection>

      <KitSection icon="calendar" title="This week" sub="Your calendar and goals. The calendar keeps its own layout.">
        <div className="dash-sec-grid dash-sec-grid-2">
          {/* Next up (#300): a Monday-to-Sunday calendar week with Previous and Next, a date tile per day, then its events (start and end times) and the tasks due. */}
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
          {/* Goals (#300): every In progress goal from "GemsForge Goals", with milestone or checklist progress. */}
          <Panel id="dash-goals" title="Goals" summaryHint="Goals on the Notion goals board whose Status is In progress; stalled means no edit for 14 days." summary={summaryFor(goals, countText(goalsData.activeCount, "in progress") + (stalled ? ` · ${stalled} stalled` : ""))} summaryTone={goals.error || stalled ? "warn" : undefined}
            part={goals} name="The Notion goals board" stale={staleFor("goals")} source={{ href: safeUrl(goalsData.sourceUrl), label: "Open the goals board" }}>
            {goalsData.writeNote ? <p className="dash-note dash-note-stale">{goalsData.writeNote}</p> : null}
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
          </Panel>
        </div>
      </KitSection>

      {/* #477: the section is named apart from its Recent progress panel, so screen readers get unique landmarks. */}
      <KitSection icon="recent" title="Progress and hours" sub="Merged work and finished tasks, with the 13-week activity board. Hours sit beside it.">
        <div className="dash-sec-grid dash-sec-grid-2">
          {/* Recent progress takes one column beside Projects in motion and Hours per project, spanning both their rows; full width only on phones. */}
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
          {/* Hours per project (#300): this week and 30 days, from the Time Log Sheet or estimated from commits. It sits right above
              Recent progress and follows its project filter, so hours and the activity grid read together. */}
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

      <KitSection icon="sites" title="Sites and hosting" sub="Whether your sites answer, and where each project is hosted.">
        <div className="dash-sec-grid">
          <Panel id="dash-sites" title="Site health" summaryTone={down ? "bad" : cloud.error || workerErrors ? "warn" : undefined}
            summary={summaryFor(cloud, down ? `${down} down` : workerErrors ? `${workerErrors} Worker error${workerErrors === 1 ? "" : "s"}` : siteHealthSummary(cloud))}
            part={cloud} name="Cloudflare" source={{ href: safeUrl(cloudData.sourceUrl), label: "Open Cloudflare" }}>
            {/* Cron Triggers (#336): a labelled group with one chip per account, red at the plan's limit.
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
            {sites.length ? <SiteCarousel slides={sites.map((site, index) => {
                const errors = num(site.errors);
                const http = num(site.httpStatus);
                const health = site.up === true ? { text: `Up${http ? ` · ${http}` : ""}`, tone: "dash-chip-ok" } : site.up === false ? { text: `Down${http ? ` · ${http}` : ""}`, tone: "dash-chip-bad" } : { text: "Not checked", tone: "dash-chip-quiet" };
                // The deploy date shows as its own time badge (#370); "Not on Workers" stays in the facts line.
                const deployedOn = toDate(site.deployedAt) ? `Deployed ${dateText(site.deployedAt)}` : "";
                const deployed = deployedOn ? "" : str(site.worker) ? "" : "Not on Workers";
                // Without an error count, a Worker site keeps its monitoring note (for example "Cloudflare account mapping needed") so a setup gap stays visible.
                const monitoring = str(site.monitoring);
                const noCount = monitoring && monitoring !== "Worker analytics" ? monitoring : "Errors unavailable";
                const facts = [errors === null ? (str(site.worker) ? noCount : "") : `${errors} error${errors === 1 ? "" : "s"} in 24 h`, deployed].filter(Boolean).join(" · ");
                return {
                  key: str(site.hostname) || String(index),
                  label: str(site.hostname) || "Untitled",
                  // Two short lines (#336): the site and its status, then errors and deploy date.
                  content: (
                    <li>
                      <span className="dash-meta">
                        <ItemTitle title={str(site.hostname)} url={safeUrl(site.url)} />
                        <span className={`dash-chip ${health.tone}`}>{health.text}</span>
                      </span>
                      {facts ? <span className="dash-muted">{facts}</span> : null}
                      {deployedOn ? <span className="dash-time">{deployedOn}</span> : null}
                    </li>
                  ),
                };
              })} /> : <ul className="dash-list"><li className="dash-empty">No production sites mapped.</li></ul>}
          </Panel>
          {/* Hosted projects (#300): every Worker and Pages project on the Cloudflare accounts. */}
          <Panel id="dash-hosted" title="Hosted projects" wide summaryHint="Cloudflare Workers and Pages projects, plus mapped sites hosted elsewhere." summary={summaryFor(hosted, `${hostedRows.length} hosted`)} summaryTone={hosted.error || hostedData.accountErrors.length || hostedRows.some((row) => row.up === false) ? "warn" : undefined}
            part={hosted} name="Cloudflare" source={{ href: safeUrl(hostedData.sourceUrl), label: "Open Cloudflare" }}>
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

      <KitSection icon="leads" title="Messages and files" sub="Leads, recaps and the files you touched most recently.">
        <div className="dash-sec-grid dash-sec-grid-3">
          <DeviceSyncPanel part={devicesData ?? { value: null, updatedAt: null, error: "Not set up" }} timeLog={readSection(snapshot, "timeLog")} now={now} />
          {/* Leads (#269): open Messenger conversations, read live with every load. */}
          <Panel id="dash-leads" title="Leads" summaryHint="Open Messenger conversations, read live from the inquiries database." summary={summaryFor(leads, leadsSummary(leads))} summaryTone={leads.error ? "warn" : num(field(leads.value, "newCount")) ? "warn" : undefined}
            part={leads} name="Messenger" source={{ href: MESSENGER_URL, label: "open the Messenger", sameTab: true }}>
            {waitingSince ? <p className="dash-muted">Oldest unanswered message: {dateText(field(leads.value, "waitingSince"))}</p> : null}
            <ul className="dash-list">
              {leadRows.length ? leadRows.map((row, index) => (
                <li key={`${str(row.at)}-${index}`}>
                  <span className="dash-item-title">{str(row.name) || "Unknown sender"}</span>
                  <span className="dash-meta">
                    <span className={str(row.status) === "New" ? "dash-chip dash-chip-warn" : "dash-chip dash-chip-quiet"}>{str(row.status)}</span>
                    {str(row.topic) ? <span>{str(row.topic)}</span> : null}
                    <span className="dash-time">{dateText(row.at)}</span>
                  </span>
                </li>
              )) : <li className="dash-empty">{leads.error ? "No lead data." : "No conversations are waiting on you."}</li>}
            </ul>
          </Panel>
          {/* Recaps (#300): the latest sent "Recap" email per project or client. */}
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
          <Panel id="dash-folders" title="Work folders" summaryHint="Enabled rows on the DriveFolders tab." summary={summaryFor(documents, `${folders.length} ${folders.length === 1 ? "folder" : "folders"}`)} summaryTone={documents.error ? "warn" : undefined}
            part={documents} name="Drive" source={{ href: safeUrl(documentsData.sourceUrl), label: "Open Drive" }}>
            <ul className="dash-list dash-folders">
              {folders.length ? folders.map((folder, index) => {
                // Newest files in the folder (#269), up to the three the refresh saves; unnamed entries are counted only.
                const files = list(folder.files);
                const named = files.filter((file) => str(file.name));
                return (
                  <li key={str(folder.label) || index}>
                    <ItemTitle title={str(folder.label)} url={safeUrl(folder.url)} />
                    <span className="dash-meta"><span>{files.length} recent file{files.length === 1 ? "" : "s"}</span></span>
                    {named.length ? (
                      <ul className="dash-files">
                        {named.map((file, at) => (
                          <li key={`${str(file.name)}-${at}`}>
                            {safeUrl(file.url) ? <a href={safeUrl(file.url)!} target="_blank" rel="noopener noreferrer">{str(file.name)}</a> : <span>{str(file.name)}</span>}
                            {toDate(file.modifiedAt) ? <span className="dash-muted"> · {dateText(file.modifiedAt)}</span> : null}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </li>
                );
              }) : <li className="dash-empty">No folders selected.</li>}
            </ul>
          </Panel>
        </div>
      </KitSection>
    </div>
  );
}

/** Bookmarkable project navigation uses real links and browser history; the current page is indicated in text and to screen readers. */
function DashboardProjectNav({ active }: { active?: string }) {
  return <nav className="dash-project-nav" aria-label="Dashboard views">
    <a href={projectDashboardHref()} aria-current={!active ? "page" : undefined}>Overview</a>
    {PROJECT_DASHBOARDS.map((project) => <a key={project.slug} href={projectDashboardHref(project.slug)} aria-current={active === project.slug ? "page" : undefined}><ProjectLogoMark name={project.name} size={18} />{project.name}</a>)}
  </nav>;
}

type SavedProjectDelivery = ProjectDelivery & { merges?: { repo: string; at: string; url: string; title: string }[]; partialMerges?: string[] };

/** Only accepts the Worker-owned section; older snapshots keep Overview working and show unavailable metrics on the new tabs. */
function projectDelivery(snapshot: DashboardSnapshot | null): SavedProjectDelivery | null {
  return readProjectDelivery<SavedProjectDelivery>(snapshot).value;
}

/** A single list renderer keeps project sections consistent and uses the existing linked item pattern. */
function ProjectItems({ rows, empty }: { rows: { title: string; url: string; note?: string }[]; empty: string }) {
  return rows.length ? <ul className="dash-files">{rows.slice(0, 12).map((row) =>
    <li key={row.url}><ItemTitle title={row.title} url={safeUrl(row.url)} />{row.note ? <span className="dash-muted"> · {row.note}</span> : null}</li>)}</ul>
    : <p className="dash-muted">{empty}</p>;
}

/** Every project uses this layout, with optional panels selected by the project configuration. */
function ProjectDashboard({ project, snapshot, now }: { project: ProjectDashboardConfig; snapshot: DashboardSnapshot | null; now: Date }) {
  const saved = projectDelivery(snapshot);
  const part = readSection(snapshot, "projectDelivery");
  const repoRows = project.githubRepos.flatMap((repo) => saved?.repos[repo] ? [saved.repos[repo]] : []);
  const stale = project.githubRepos.some((repo) => Boolean(saved?.errors[repo])) || !saved;
  const pulled = repoRows.length === project.githubRepos.length && repoRows.every((repo) => repo.openPulls === repo.pulls.length);
  const issueListsComplete = repoRows.length === project.githubRepos.length && repoRows.every((repo) => repo.openIssues === repo.issues.length);
  const releases = ownerReleaseActions(project, saved);
  const issues = repoRows.flatMap((repo) => repo.issues);
  const activeLabels = new Set(["in progress", "in review", "ready for pr", "changes requested", "qa"]);
  const started = issues.filter((issue) => issue.labels.some((label) => activeLabels.has(label)));
  const staleStories = issues.filter((issue) => now.getTime() - Date.parse(issue.at) >= 14 * 86_400_000);
  const future = issues.filter((issue) => issue.labels.includes("future") || issue.labels.includes("backlog"));
  const days = Array.from({ length: 7 }, (_, i) => dayKey(new Date(now.getTime() - (6 - i) * 86_400_000)));
  const merges = (saved?.merges ?? []).filter((row) => project.githubRepos.includes(row.repo) && days.includes(dayKey(new Date(row.at))));
  const mergeKnown = Boolean(saved?.merges) && project.githubRepos.every((repo) => Boolean(saved?.repos[repo]) && !saved?.partialMerges?.includes(repo));
  const recent = merges.filter((row) => now.getTime() - Date.parse(row.at) <= 2 * 86_400_000);
  const mergeRows = project.githubRepos.map((repo) => ({ repo, values: days.map((day) => merges.filter((row) => row.repo === repo && dayKey(new Date(row.at)) === day).length) }));
  const peak = Math.max(1, ...mergeRows.flatMap((row) => row.values));
  // The project's rows of each shared section, picked by the same filters the main dashboard counts (#468).
  const scoped = forProject(snapshot, { goalPage: project.notionGoalPage, timeLogLabel: project.timeLogLabel, cloudflare: project.cloudflareProjects, recapLabel: project.recapLabel, taskDatabase: project.notionTaskDatabase });
  const { goals, hours, sites: hosting, recaps, tasks } = scoped.parts;
  const { goal: go, time, sites, recap } = scoped;
  const showsHosting = Boolean(project.cloudflareProjects?.length);
  const scopedTasks = scoped.tasks;
  const due = splitDue(scopedTasks.map((row) => ({ id: str(row.id), title: str(row.title), status: str(row.status), due: str(row.due), url: str(row.url), source: str(row.source) })), now);
  const waiting = pulled && !stale ? releases.length : null;
  const format = (value: number | null) => value === null ? "Unavailable" : value.toLocaleString("en-US");
  const snapshotAt = snapshot?.refreshedAt ? new Date(snapshot.refreshedAt) : null;
  const formattedAt = snapshotAt && Number.isFinite(snapshotAt.getTime()) ? snapshotAt.toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short" }) + " ET" : "No snapshot yet";
  const wrap = (key: string, title: string, children: ReactNode, source = part) => <Panel id={`project-${key}`} title={title} summary={source.error ? "Check source" : "Current"} summaryTone={source.error ? "warn" : undefined} part={source} name={title}>{children}</Panel>;
  const rowItems = (rows: typeof issues) => rows.map((story) => ({ ...story, note: story.at ? dateText(story.at) : undefined }));
  return <div className="dash-project-view">
    <header className="dash-panel dash-project-heading">
      <span className="dash-project-logo"><ProjectLogoMark name={project.name} size={40} /></span>
      <div><h2>{project.name}</h2><p>{waiting ? `${waiting} release ${waiting === 1 ? "decision needs" : "decisions need"} you.` : waiting === 0 ? "No release decision is waiting on you." : "Owner actions are not fully verified."}</p>
      <p className="dash-muted">{project.githubRepos.join(", ")} · {formattedAt}</p></div>
    </header>
    {stale ? <p className="dash-note dash-note-stale" role="status">GitHub project data is unavailable or out of date. Last known details are not current totals.</p> : null}
    {wrap("results", "Results at a glance", <>
      {/* Key numbers as library StatTiles (#430); "Waiting on you" turns watch when a release decision waits. A missing
          count shows a dash with "Unavailable" as its note, so the word never breaks across the large number line. */}
      <ul className="dash-project-metrics" aria-label="Results at a glance">{([
        ["Waiting on you", waiting, waiting ? "watch" : "neutral"],
        ["Open PRs", completeProjectMetric(project, saved, "openPulls"), "neutral"],
        ["Merged in the last 7 days", mergeKnown ? merges.length : null, "neutral"],
        ["Open stories", completeProjectMetric(project, saved, "openIssues"), "neutral"],
      ] as const).map(([label, value, tone]) => <li key={label}>
        <StatTile variant="plain" value={value === null ? "—" : format(value)} label={label} tone={tone} note={value === null ? "Unavailable" : undefined} />
      </li>)}</ul>
      {mergeKnown ? <>
        <div className="dash-project-chart" aria-hidden="true">{mergeRows.map((row) => <div key={row.repo}><span>{row.repo}</span>{row.values.map((value, i) => <meter key={days[i]} min={0} max={peak} value={value} />)}</div>)}</div>
        <details><summary>Merged per day: table view</summary><div className="dash-project-table">
          <table><caption>PRs merged per day, Eastern Time</caption><thead><tr><th scope="col">Repository</th>{days.map((day) => <th scope="col" key={day}>{day.slice(5)}</th>)}</tr></thead>
          <tbody>{mergeRows.map((row) => <tr key={row.repo}><th scope="row">{row.repo}</th>{row.values.map((value, i) => <td key={days[i]}>{value}</td>)}</tr>)}</tbody></table>
        </div></details></> : <p className="dash-muted">GitHub merge coverage is incomplete.</p>}
      <div className="dash-project-table"><table><caption>Where each area stands</caption><thead><tr><th scope="col">Area</th><th scope="col">Status</th><th scope="col">Next step</th></tr></thead>
        <tbody>
          <tr><th scope="row">Stories</th><td>{started.length ? "In progress" : "Current"}</td><td>{started[0]?.title ?? "See the project board"}</td></tr>
          <tr><th scope="row">Release</th><td>Current</td><td>{releases[0]?.title ?? "See the release lanes"}</td></tr>
          <tr><th scope="row">Backlog</th><td>Future</td><td>{future[0]?.title ?? "See planned next"}</td></tr>
        </tbody></table></div>
    </>)}
    {project.uiLibraryCompleteness ? wrap("library", "UI library completeness", <><p>{repoRows.length && !stale ? `${repoRows.reduce((sum, row) => sum + row.closedIssues, 0)} closed stories` : "Closed story count unavailable"}.</p><p className="dash-muted">Components built, package publication, and consuming products require independent catalog and registry evidence.</p><ProjectItems rows={rowItems(issues)} empty="No remaining story details in the current snapshot." /></>) : null}
    {wrap("stale", "Stale work", <>
      <h3>Looks finished</h3><ProjectItems rows={rowItems(staleStories.filter((row) => row.labels.some((label) => label === "qa" || label === "done" || label === "ready for review")))} empty="No verified matches in the loaded stories." />
      <h3>Not started</h3><ProjectItems rows={rowItems(staleStories.filter((row) => row.labels.some((label) => label === "backlog" || label === "planned" || label === "ready" || label === "future")))} empty="No verified matches in the loaded stories." />
      {!issueListsComplete ? <p className="dash-muted">Story details are partial.</p> : null}
    </>)}
    {wrap("needs", "Needs you", <div className={releases.length ? "dash-project-owner-actions" : undefined}><ProjectItems rows={releases.map((row) => ({ ...row, note: "Review the release candidate. Production requires owner approval." }))} empty={waiting === null ? "Owner actions are not fully verified." : "No release decision waiting."} /></div>)}
    {project.releaseLanes && repoRows.some((row) => row.staging && row.production) ? wrap("lanes", "Release lanes", <ul className="dash-files">
      {repoRows.filter((row) => row.staging && row.production).map((row) => <li key={row.repo}><strong>{row.repo}</strong>{" · "}
        <a href={`https://github.com/${row.repo}/tree/${row.staging}`}>Staging</a>{" · "}
        {row.pulls.find((pull) => pull.base === row.production && /^chore\/\d+-release-/.test(pull.head)) ? <a href={row.pulls.find((pull) => pull.base === row.production && /^chore\/\d+-release-/.test(pull.head))!.url}>Release PR</a> : <span>{row.openPulls === row.pulls.length ? "No open release PR" : "Release PR not verified"}</span>}{" · "}
        <a href={`https://github.com/${row.repo}/tree/${row.production}`}>{row.production}</a></li>)}
    </ul>) : null}
    {wrap("progress", "In progress", <ProjectItems rows={rowItems(started)} empty="No explicitly in-progress labels in the loaded stories." />)}
    {wrap("recent", "Recently finished", <ProjectItems rows={recent.map((row) => ({ ...row, note: "Merged PR" }))} empty={mergeKnown ? "No merges in the last 2 days." : "Recent merges are not fully verified."} />)}
    {showsHosting ? wrap("hosting", "Where it runs", <ul className="dash-files">{sites.map((site) => <li key={str(site.hostname)}><ItemTitle title={str(site.hostname)} url={safeUrl(site.url)} /> · {site.up === true ? "Up" : site.up === false ? "Down" : "Health unknown"} · {format(num(site.errors))} errors in 24 hours · {str(site.deployedAt) ? dateText(site.deployedAt) : "Deploy unknown"}</li>)}</ul>, hosting) : null}
    {wrap("future", "Planned next", <ProjectItems rows={rowItems(future)} empty="No explicitly planned labels in the loaded stories." />)}
    {project.notionGoalPage ? wrap("goals", "Goals", go ? <p>{str(go.name)} · {num(go.progress) !== null && !str(go.progressSource).includes("issues closed") ? `${Math.round(num(go.progress)! * 100)}%` : "Progress unverified"}{go.stalled ? " · Stalled" : ""}{str(go.nextStep) ? ` · ${str(go.nextStep)}` : ""}</p> : <p>No matching goal returned.</p>, goals) : null}
    {project.timeLogLabel ? wrap("hours", "Hours", time ? <p>{format(num(time.week))} hours this week · {format(num(time.month))} in the last 30 days (Time Log estimates).</p> : <p>No verified Time Log row for this project.</p>, hours) : null}
    {project.notionTaskDatabase ? wrap("tasks", "Tasks due", <>
      <h3>Overdue</h3><ProjectItems rows={due.overdue.map((row) => ({ ...row, note: dateText(row.due) }))} empty="No overdue tasks in the saved view." />
      <h3>This week</h3><ProjectItems rows={due.week.map((row) => ({ ...row, note: dateText(row.due) }))} empty="No tasks due this week in the saved view." />
    </>, tasks) : null}
    {project.recapLabel ? wrap("recap", "Recap status", recap ? <p>{str(recap.summary)} · {dateText(recap.sentAt)} · {format(num(recap.daysSince))} days ago</p> : <p>No matching recap returned.</p>, recaps) : null}
    <footer className="dash-panel"><p><strong>Label key:</strong> Current · In progress · Future</p><p>Sources: configured GitHub repositories and connected project records. Use Refresh now above to update the saved view.</p></footer>
  </div>;
}

/** Overview shows every configured project without pooling unrelated project metrics. */
function DashboardProjectSummary({ snapshot }: { snapshot: DashboardSnapshot | null }) {
  const saved = projectDelivery(snapshot);
  return <section className="dash-panel" aria-labelledby="overview-projects-title">
    <div className="dash-panel-head"><PanelIcon id="dash-projects" /><h2 id="overview-projects-title">Projects at a glance</h2></div>
    <ul className="dash-files">{PROJECT_DASHBOARDS.map((project) => {
      const actions = ownerReleaseActions(project, saved);
      const open = completeProjectMetric(project, saved, "openIssues");
      const known = open !== null && project.githubRepos.every((repo) => saved?.repos[repo]?.openPulls === saved?.repos[repo]?.pulls.length);
      return <li key={project.slug}><a href={projectDashboardHref(project.slug)}><ProjectLogoMark name={project.name} size={20} />{project.name}</a> · {open === null ? "Status unavailable" : open > 0 ? "In progress" : "Current"} · {known ? `${actions.length} waiting on you` : "Owner actions not fully verified"}
        {actions.length ? <div className="dash-project-owner-actions"><ProjectItems rows={actions.map((row) => ({ ...row, note: "Owner release review" }))} empty="" /></div> : null}
      </li>;
    })}</ul>
  </section>;
}
