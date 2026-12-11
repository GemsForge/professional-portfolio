"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  MESSENGER_URL,
  OWNER_DASHBOARD_API,
  activityGrid,
  dateText,
  field,
  hoursText,
  hoursView,
  kpiCards,
  leadsSection,
  leadsSummary,
  list,
  nextUpRows,
  num,
  projectFilters,
  recentActivity,
  refreshStatus,
  requestsText,
  siteHealthSummary,
  safeUrl,
  section,
  sectionNote,
  str,
  toDate,
  todayItems,
  weekTrend,
  type DashboardSnapshot,
  type Section,
} from "@/lib/owner-dashboard";
import { requestJson } from "@/lib/homepage-content";
import { useStudioActionsSlot } from "@/hooks/use-studio-actions-slot";

/** Recent items shown before "Show all"; kept short so the panel never dominates the page. */
const RECENT_PAGE = 5;
/** How often an open, visible tab reloads the saved view (#269). The cron writes every 5 minutes. */
const RELOAD_MS = 60_000;
/** Source groups "Refresh now" runs, in the cron's order. */
const REFRESH_GROUPS = ["notion", "github", "cloudflare"] as const;
/** Weekday labels for the activity grid rows (Sunday first, as the saved weeks are). */
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Fit-to-viewport mode needs a desktop-width window and enough height for two rows of panels. */
const FIT_MIN_WIDTH = 1280;
const FIT_MIN_HEIGHT = 320;
/** Space kept below the panels: the page's own bottom padding plus a small margin. */
const FIT_BOTTOM_GAP = 32;

/** One panel: heading, a summary chip, an optional source link, its stale or updated note, then its list. */
function Panel({ id, title, summary, summaryTone, part, name, source, wide, children }: {
  id: string; title: string; summary: string; summaryTone?: "warn" | "bad"; part: Section; name: string;
  source?: { href: string | null; label: string }; wide?: boolean; children: ReactNode;
}) {
  const note = sectionNote(part, name);
  return (
    // tabIndex: on screens where the dashboard fits the viewport a long panel scrolls inside itself, so it must take keyboard focus.
    <section className={wide ? "dash-panel dash-wide" : "dash-panel"} aria-labelledby={`${id}-heading`} tabIndex={0}>
      <div className="dash-panel-head">
        <h2 id={`${id}-heading`}>{title}</h2>
        <span className={summaryTone ? `dash-chip dash-chip-${summaryTone}` : "dash-chip"}>{summary}</span>
      </div>
      {/* Source link and freshness share one line to keep panels short. */}
      <div className="dash-panel-sub">
        {source?.href ? <a className="dash-source" href={source.href} target="_blank" rel="noopener noreferrer">{source.label}<span className="visually-hidden"> (opens in a new tab)</span></a> : null}
        <p className={note.stale ? "dash-note dash-note-stale" : "dash-note"} title={note.title}>{note.text}</p>
      </div>
      {children}
    </section>
  );
}

/** Title that links out when the source gave an https link, plain text otherwise. */
function ItemTitle({ title, url }: { title: string; url: string | null }) {
  const text = title || "Untitled";
  return url ? <a className="dash-item-title" href={url} target="_blank" rel="noopener noreferrer">{text}</a> : <span className="dash-item-title">{text}</span>;
}

const summaryFor = (part: Section, healthy: string) => (part.error ? (part.updatedAt ? "Last good data" : "Unavailable") : healthy);
/** Count summary such as "3 active"; an unreadable count says so instead of showing 0. */
const countText = (value: number | null, words: string) => (value === null ? "Count unavailable" : `${value} ${words}`);

/** Reads the saved view and the live leads from the owner-only API; never cached. */
const fetchView = () => requestJson<{ snapshot: DashboardSnapshot | null; leads?: Section | null }>(OWNER_DASHBOARD_API, { headers: { Accept: "application/json" }, cache: "no-store" });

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
 * panel holds Leads, Hours (#298), Site health and Work folders. Below 1280px the side panel moves under the main column.
 */
export function OwnerDashboard() {
  const [snapshot, setSnapshot] = useState<DashboardSnapshot | null>(null);
  const [leadsData, setLeadsData] = useState<Section | null>(null);
  /** Set when a background reload fails; the last loaded data stays on screen. */
  const [reloadError, setReloadError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  /** Outcome of the last "Refresh now", announced above the Today line; `problems` lists sections that failed. */
  const [refreshNote, setRefreshNote] = useState<{ text: string; problems: string[] } | null>(null);
  const loaded = useRef(false);
  // Fit to the viewport (owner, 10 Dec 2026): on wide, tall-enough screens the panel area gets exactly the height left
  // below the summary cards, and long panels scroll inside themselves (see .dash-fit in studio.css).
  const layoutRef = useRef<HTMLDivElement>(null);
  const [fitHeight, setFitHeight] = useState<number | null>(null);
  useEffect(() => {
    const fit = () => {
      const layout = layoutRef.current;
      if (!layout) return;
      const height = Math.floor(window.innerHeight - (layout.getBoundingClientRect().top + window.scrollY) - FIT_BOTTOM_GAP);
      setFitHeight(window.innerWidth >= FIT_MIN_WIDTH && height >= FIT_MIN_HEIGHT ? height : null);
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  });
  const [state, setState] = useState<"loading" | "ready" | "empty" | "error">("loading");
  const [message, setMessage] = useState("");
  const [now, setNow] = useState<Date | null>(null);
  const [pick, setPick] = useState("");
  const [showAll, setShowAll] = useState(false);
  const actionsSlot = useStudioActionsSlot();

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

  /** Runs each source group now (owner-only API), then reloads; reports sections that failed. */
  const refreshNow = async () => {
    setRefreshing(true);
    setRefreshNote(null);
    const problems: string[] = [];
    for (const group of REFRESH_GROUPS) {
      const { data, error } = await requestJson<{ errors?: Record<string, string>; skipped?: string }>(`${OWNER_DASHBOARD_API}/refresh`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ group }) });
      if (!data) problems.push(`${group}: ${error ?? "no answer"}`);
      else if (data.skipped) problems.push(`${group}: ${data.skipped}`);
      else problems.push(...Object.entries(data.errors ?? {}).map(([name, reason]) => `${name}: ${reason}`));
    }
    show(await fetchView());
    setRefreshNote({ text: problems.length ? `Refresh finished with ${problems.length} ${problems.length === 1 ? "problem" : "problems"}.` : "Refresh finished. Every source answered.", problems });
    setRefreshing(false);
  };

  if (state === "loading" || !now) return <p className="home-status" role="status">Loading the latest saved view…</p>;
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
  const today = todayItems(snapshot, now, leads);
  const grid = activityGrid(snapshot);
  const trend = weekTrend(snapshot, now);
  const cards = kpiCards(snapshot, now);
  const projects = section(snapshot, "projects");
  const tasks = section(snapshot, "tasks");
  const calendar = section(snapshot, "calendar");
  const cloud = section(snapshot, "cloudflare");
  const documents = section(snapshot, "documents");
  const activity = section(snapshot, "activity");
  // Hours (#298): opt-in, so an absent section reads "Not set up" rather than as a failure.
  const hoursPart = section(snapshot, "hours");
  const hoursSetUp = Boolean(snapshot?.sections.hours);
  const hours = hoursView(hoursPart);

  const recent = recentActivity(snapshot, now);
  const filters = projectFilters(recent);
  const current = filters.some((filter) => filter.value === pick) ? pick : "";
  const filtered = current ? recent.filter((row) => row.project === current) : recent;
  const shown = showAll ? filtered : filtered.slice(0, RECENT_PAGE);
  const recentCount = num(field(activity.value, "recentCount")) ?? recent.length;
  // Sources the activity refresh could not read; their items are missing, so counts may be low.
  const partialSources = field(activity.value, "partialSources");
  const partial = Array.isArray(partialSources) && partialSources.length > 0;

  const sites = list(field(cloud.value, "sites"));
  const down = num(field(cloud.value, "downCount")) ?? 0;
  const workerErrors = num(field(cloud.value, "errorCount"));
  const folders = list(field(documents.value, "folders"));
  const active = list(field(projects.value, "projects"));
  const nextUp = nextUpRows(snapshot, now);

  // Refresh status, portalled into the studio top bar so it stays in view while scrolling.
  const statusText = !snapshot ? "No snapshot saved yet · the dashboard fills in after the first refresh" : reloadError ? `${status.text} · couldn’t reload just now, showing the view loaded earlier` : status.text;
  const statusLine = (
    <div className="ws-actions">
      <p className={status.failures || status.overdue || reloadError ? "ws-draft-state dash-status dash-status-warn" : "ws-draft-state dash-status"} role="status" title={refreshing ? undefined : statusText}>{refreshing ? "Refreshing every source…" : statusText}</p>
      <button type="button" className="ws-bar-button" disabled={refreshing} onClick={() => void refreshNow()}>{refreshing ? "Refreshing…" : "Refresh now"}</button>
    </div>
  );

  return (
    <div className="dash ws-editor">
      {actionsSlot ? createPortal(statusLine, actionsSlot) : statusLine}
      {/* Result of "Refresh now": kept in the page so a long list of problems never crowds the top bar. */}
      {refreshNote ? (
        <div className={refreshNote.problems.length ? "dash-note dash-note-stale" : "dash-note"} role="status">
          {refreshNote.text}
          {refreshNote.problems.length ? <ul className="dash-problems">{refreshNote.problems.map((problem) => <li key={problem}>{problem}</li>)}</ul> : null}
        </div>
      ) : null}
      <div className="dash-banner">
        <div className="dash-today" role="group" aria-label="Needs you today">
          <span className="dash-today-label">Today</span>
          <ul>
            {!snapshot ? <li className="dash-today-item dash-tone-quiet"><span className="dash-dot" aria-hidden="true" /><span>Waiting for the first refresh</span></li> : today.length ? today.map((item) => (
              <li key={item.text} className={`dash-today-item dash-tone-${item.tone}`}>
                <span className="dash-dot" aria-hidden="true" />
                {item.url ? <a href={item.url} target="_blank" rel="noopener noreferrer">{item.text}</a> : <span>{item.text}</span>}
              </li>
            )) : <li className="dash-today-item dash-tone-ok"><span className="dash-dot" aria-hidden="true" /><span>Nothing needs you right now</span></li>}
          </ul>
        </div>
      </div>

      <ul className="dash-kpis" aria-label="Key numbers">
        {cards.map((kpi) => (
          <li key={kpi.id} className={`dash-kpi dash-kpi-${kpi.tone}`}>
            {/* Compact card: label and status chip share the top row so five cards fit one short row. */}
            <span className="dash-kpi-head">
              <span className="dash-kpi-label">{kpi.label}</span>
              <span className={`dash-chip dash-chip-${kpi.chip.tone}`}>{kpi.chip.text}</span>
            </span>
            <strong className="dash-kpi-value">{kpi.value ?? "—"}</strong>
            <span className="dash-kpi-detail">{kpi.detail}</span>
            {/* The banner already says when everything refreshed; a stale card says why and how old its data is. */}
            {kpi.staleNote ? <span className="dash-kpi-stale-note" title={kpi.freshness}>{kpi.staleNote}</span> : null}
            {kpi.sourceUrl ? <a className="dash-source" href={kpi.sourceUrl} target="_blank" rel="noopener noreferrer">Open source<span className="visually-hidden"> for {kpi.label.toLowerCase()} (opens in a new tab)</span></a> : null}
          </li>
        ))}
      </ul>

      <div className={fitHeight ? "ws-grid ws-grid-aside dash-layout dash-fit" : "ws-grid ws-grid-aside dash-layout"} ref={layoutRef}
        style={fitHeight ? ({ "--dash-fit-h": `${fitHeight}px` } as CSSProperties) : undefined}>
        <div className="dash-grid ws-pane">
          {/* Hours (#298): weekly hours from the Time Log, first in the main column's top row, beside Next up and Projects (owner, 10 Dec 2026). Estimated and hand-logged hours are never added together. */}
          <Panel id="dash-hours" title="Hours" part={hoursPart} name="The Time Log"
            summary={!hoursSetUp ? "Not set up" : summaryFor(hoursPart, hours ? `${hoursText(hours.thisWeek.estimated)} this week` : "No hours yet")} summaryTone={hoursSetUp && hoursPart.error ? "warn" : undefined}
            source={{ href: hours?.sourceUrl ?? null, label: "Open the Time Log" }}>
            {!hoursSetUp ? <p className="dash-muted">Add <code>TimeLogSheetId</code> to the Settings tab of the configuration Sheet to show weekly hours here.</p> : hours ? (
              <>
                <p className="dash-muted">
                  {hours.lastWeek ? `Last week ${hoursText(hours.lastWeek.estimated)}` : "Estimated from activity"}
                  {hours.thisWeek.logged ? ` · ${hoursText(hours.thisWeek.logged)} logged by hand` : ""}
                  {hours.billable ? ` (${hoursText(hours.billable)} billable)` : ""}
                </p>
                {/* Compact so the whole dashboard fits one screen (owner, 10 Dec 2026): an 8-week column chart, then this week's projects as one line of chips. */}
                <h3 id="dash-hours-weeks-heading" className="visually-hidden">Hours by week, last 8 weeks</h3>
                <ul className="dash-hours-cols" aria-labelledby="dash-hours-weeks-heading">
                  {hours.weeks.map((row, index) => (
                    <li key={row.week} title={`Week of ${dateText(row.week)}: ${hoursText(row.estimated)}${row.logged ? `, ${hoursText(row.logged)} logged` : ""}`}>
                      <span className="dash-hours-col" aria-hidden="true"><span style={{ height: `${Math.max(row.share ? 4 : 0, Math.round(row.share * 100))}%` }} /></span>
                      <span className={index === 0 || index === hours.weeks.length - 1 ? "dash-hours-label" : "dash-hours-label visually-hidden"}>{dateText(row.week)}</span>
                      <span className="visually-hidden">: {hoursText(row.estimated)}{row.logged ? `, ${hoursText(row.logged)} logged` : ""}</span>
                    </li>
                  ))}
                </ul>
                <h3 id="dash-hours-projects-heading" className="visually-hidden">This week by project</h3>
                <ul className="dash-hours-projects" aria-labelledby="dash-hours-projects-heading">
                  {hours.projects.length ? hours.projects.map((row) => (
                    <li key={row.project} className="dash-chip dash-chip-quiet">
                      {row.project} {hoursText(row.estimated)}{row.logged ? ` · ${hoursText(row.logged)} logged` : ""}
                    </li>
                  )) : <li className="dash-empty">No hours this week yet.</li>}
                </ul>
              </>
            ) : <p className="dash-empty">No hours saved yet.</p>}
          </Panel>

          <Panel id="dash-next" title="Next up" summary={summaryFor(tasks.error ? tasks : calendar, `${nextUp.length} soon`)} summaryTone={tasks.error || calendar.error ? "warn" : undefined}
            part={tasks.error ? tasks : calendar} name={tasks.error ? "The Notion task list" : "Calendar"} source={{ href: safeUrl(field(calendar.value, "sourceUrl")), label: "Open calendar" }}>
            <ul className="dash-list">
              {nextUp.length ? nextUp.map((row, index) => (
                <li key={`${row.title}-${index}`}>
                  <span className="dash-when">{dateText(row.at)}</span>
                  <ItemTitle title={row.title} url={row.url} />
                  <span className="dash-meta"><span className="dash-chip dash-chip-quiet">{row.category}</span>{row.status ? <span>{row.status}</span> : null}</span>
                </li>
              )) : <li className="dash-empty">Nothing scheduled in the configured sources.</li>}
            </ul>
          </Panel>

          <Panel id="dash-projects" title="Projects in motion" summary={summaryFor(projects, countText(num(field(projects.value, "activeCount")), "active"))} summaryTone={projects.error ? "warn" : undefined}
            part={projects} name="The Notion project list" source={{ href: safeUrl(field(projects.value, "sourceUrl")), label: "Open Notion projects" }}>
            <ul className="dash-list">
              {active.length ? active.map((project, index) => {
                const repository = str(project.repository);
                const delivery = str(project.deliveryStatus);
                const stages = field(project, "stages");
                const openPulls = num(project.openPulls);
                const pullsUrl = safeUrl(`${str(project.githubUrl)}/pulls`);
                const stageList = stages && typeof stages === "object" ? Object.entries(stages as Record<string, unknown>).filter(([, count]) => num(count) !== null) : [];
                return (
                  <li key={str(project.id) || index}>
                    <ItemTitle title={str(project.name)} url={safeUrl(project.url)} />
                    <span className="dash-meta">
                      <span className="dash-chip">{str(project.status) || "In progress"}</span>
                      <span>{repository ? repository + (delivery ? ` · ${delivery}` : "") : "No repository mapped"}</span>
                      {/* Open pull requests (#269); nothing is shown when the repository was not read. */}
                      {openPulls !== null && pullsUrl ? <a href={pullsUrl} target="_blank" rel="noopener noreferrer">{openPulls >= 100 ? "100+" : openPulls} open pull request{openPulls === 1 ? "" : "s"}<span className="visually-hidden"> for {str(project.name)} (opens in a new tab)</span></a> : null}
                    </span>
                    {stageList.length ? <span className="dash-stages">{stageList.map(([name, count]) => <span key={name} className="dash-stage">{name} · {num(count)}</span>)}</span> : null}
                  </li>
                );
              }) : <li className="dash-empty">No active projects in the current snapshot.</li>}
            </ul>
          </Panel>

          {/* Recent progress is the longest list, so it goes last at full width under Next up and Projects. */}
          <Panel id="dash-recent" title="Recent progress" wide summary={summaryFor(activity, `${recentCount} recent ${recentCount === 1 ? "item" : "items"}`)} summaryTone={activity.error || partial ? "warn" : undefined}
            part={activity} name="Activity">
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
                    <span>{dateText(row.at)}</span>
                  </span>
                </li>
              )) : <li className="dash-empty">No highlights in the last 14 days.</li>}
            </ul>
            {filtered.length > RECENT_PAGE ? (
              <button type="button" className="dash-filter" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>{showAll ? "Show fewer" : `Show all ${filtered.length}`}</button>
            ) : null}
          </Panel>
        </div>
        {/* Status of the running sites and the work folders: reference panels beside the main lists. */}
        <div className="dash-aside">
          {/* Leads (#269): open Messenger conversations, read live with every load. */}
          <Panel id="dash-leads" title="Leads" summary={summaryFor(leads, leadsSummary(leads))} summaryTone={leads.error ? "warn" : num(field(leads.value, "newCount")) ? "warn" : undefined}
            part={leads} name="Messenger">
            <a className="dash-source" href={MESSENGER_URL}>Open the Messenger</a>
            {waitingSince ? <p className="dash-muted">Oldest unanswered message: {dateText(field(leads.value, "waitingSince"))}</p> : null}
            <ul className="dash-list">
              {leadRows.length ? leadRows.map((row, index) => (
                <li key={`${str(row.at)}-${index}`}>
                  <span className="dash-item-title">{str(row.name) || "Unknown sender"}</span>
                  <span className="dash-meta">
                    <span className={str(row.status) === "New" ? "dash-chip dash-chip-warn" : "dash-chip dash-chip-quiet"}>{str(row.status)}</span>
                    {str(row.topic) ? <span>{str(row.topic)}</span> : null}
                    <span>{dateText(row.at)}</span>
                  </span>
                </li>
              )) : <li className="dash-empty">{leads.error ? "No lead data." : "No conversations are waiting on you."}</li>}
            </ul>
          </Panel>

          <Panel id="dash-sites" title="Site health" summaryTone={down ? "bad" : cloud.error || workerErrors ? "warn" : undefined}
            summary={summaryFor(cloud, down ? `${down} down` : workerErrors ? `${workerErrors} Worker error${workerErrors === 1 ? "" : "s"}` : siteHealthSummary(cloud))}
            part={cloud} name="Cloudflare" source={{ href: safeUrl(field(cloud.value, "sourceUrl")), label: "Open Cloudflare" }}>
            <ul className="dash-list">
              {sites.length ? sites.map((site, index) => {
                const errors = num(site.errors);
                const http = num(site.httpStatus);
                const health = site.up === true ? { text: `Up${http ? ` · ${http}` : ""}`, tone: "" } : site.up === false ? { text: `Down${http ? ` · ${http}` : ""}`, tone: "dash-chip-bad" } : { text: "Not checked", tone: "dash-chip-quiet" };
                return (
                  <li key={str(site.hostname) || index}>
                    <ItemTitle title={str(site.hostname)} url={safeUrl(site.url)} />
                    <span className="dash-meta">
                      <span className={`dash-chip ${health.tone}`}>{health.text}</span>
                      <span>{errors === null ? str(site.monitoring) || "Worker errors unavailable" : `${errors} Worker error${errors === 1 ? "" : "s"} in 24 h`}</span>
                      {requestsText(site) ? <span>{requestsText(site)}</span> : null}
                      <span>{toDate(site.deployedAt) ? `Deployed ${dateText(site.deployedAt)}` : str(site.worker) ? "Deployment time unavailable" : "Hosted outside Cloudflare Workers"}</span>
                    </span>
                  </li>
                );
              }) : <li className="dash-empty">No production sites mapped.</li>}
            </ul>
          </Panel>

          <Panel id="dash-folders" title="Work folders" summary={summaryFor(documents, `${folders.length} ${folders.length === 1 ? "folder" : "folders"}`)} summaryTone={documents.error ? "warn" : undefined}
            part={documents} name="Drive" source={{ href: safeUrl(field(documents.value, "sourceUrl")), label: "Open Drive" }}>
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
      </div>
    </div>
  );
}
