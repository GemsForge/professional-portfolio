"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  OWNER_DASHBOARD_API,
  dateText,
  field,
  kpiCards,
  list,
  nextUpRows,
  num,
  projectFilters,
  recentActivity,
  refreshStatus,
  siteHealthSummary,
  safeUrl,
  section,
  sectionNote,
  str,
  toDate,
  todayItems,
  type DashboardSnapshot,
  type Section,
} from "@/lib/owner-dashboard";
import { requestJson } from "@/lib/homepage-content";
import { useStudioActionsSlot } from "@/hooks/use-studio-actions-slot";

/** Recent items shown before "Show all"; kept short so the panel never dominates the page. */
const RECENT_PAGE = 5;

/** One panel: heading, a summary chip, an optional source link, its stale or updated note, then its list. */
function Panel({ id, title, summary, summaryTone, part, name, source, wide, children }: {
  id: string; title: string; summary: string; summaryTone?: "warn" | "bad"; part: Section; name: string;
  source?: { href: string | null; label: string }; wide?: boolean; children: ReactNode;
}) {
  const note = sectionNote(part, name);
  return (
    <section className={wide ? "dash-panel dash-wide" : "dash-panel"} aria-labelledby={`${id}-heading`}>
      <div className="dash-panel-head">
        <h2 id={`${id}-heading`}>{title}</h2>
        <span className={summaryTone ? `dash-chip dash-chip-${summaryTone}` : "dash-chip"}>{summary}</span>
      </div>
      {source?.href ? <a className="dash-source" href={source.href} target="_blank" rel="noopener noreferrer">{source.label}<span className="visually-hidden"> (opens in a new tab)</span></a> : null}
      <p className={note.stale ? "dash-note dash-note-stale" : "dash-note"} title={note.title}>{note.text}</p>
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

/**
 * Owner dashboard (#209): the scan-first review page ported from the Apps
 * Script dashboard. Reads the stored snapshot from `/api/owner-dashboard`
 * (owner-only) and renders, in the same order on every screen size: the Today
 * line, five KPI cards, Next up, Projects in motion, Recent progress (with a
 * project filter), Site health, and Work folders. Every rule lives in
 * `lib/owner-dashboard.ts`; a failed source shows its last value with a stale
 * note, never a zero. The page is read-only and links out to each source.
 *
 * Layout (#235): the refresh status sits in the studio top bar. Today and the
 * KPI cards span the page; below them the main column holds Next up, Projects
 * in motion and Recent progress, and a side panel holds Site health and Work
 * folders. Below 1280px the side panel moves under the main column.
 */
export function OwnerDashboard() {
  const [snapshot, setSnapshot] = useState<DashboardSnapshot | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "empty" | "error">("loading");
  const [message, setMessage] = useState("");
  const [now, setNow] = useState<Date | null>(null);
  const [pick, setPick] = useState("");
  const [showAll, setShowAll] = useState(false);
  const actionsSlot = useStudioActionsSlot();

  useEffect(() => {
    let active = true;
    void requestJson<{ snapshot: DashboardSnapshot | null }>(OWNER_DASHBOARD_API, { headers: { Accept: "application/json" }, cache: "no-store" }).then(({ data, error }) => {
      if (!active) return;
      setNow(new Date());
      if (!data) { setMessage(error ?? "Could not load the dashboard."); setState("error"); return; }
      setSnapshot(data.snapshot);
      setState(data.snapshot ? "ready" : "empty");
    });
    return () => { active = false; };
  }, []);

  if (state === "loading" || !now) return <p className="home-status" role="status">Loading the latest saved view…</p>;
  if (state === "error") {
    return (
      <div className="home-load-error" role="alert">
        <h2>The dashboard didn’t load</h2>
        <p>{message} Reload the page to try again.</p>
      </div>
    );
  }

  const status = refreshStatus(snapshot);
  const today = todayItems(snapshot, now);
  const cards = kpiCards(snapshot, now);
  const projects = section(snapshot, "projects");
  const tasks = section(snapshot, "tasks");
  const calendar = section(snapshot, "calendar");
  const cloud = section(snapshot, "cloudflare");
  const documents = section(snapshot, "documents");
  const activity = section(snapshot, "activity");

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
  const statusLine = (
    <div className="ws-actions">
      <p className={status.failures ? "ws-draft-state dash-status dash-status-warn" : "ws-draft-state dash-status"} role="status">{snapshot ? status.text : "No snapshot saved yet · the dashboard fills in after the first refresh"}</p>
    </div>
  );

  return (
    <div className="dash ws-editor">
      {actionsSlot ? createPortal(statusLine, actionsSlot) : statusLine}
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

      <div className="ws-grid ws-grid-aside dash-layout">
        <div className="dash-grid ws-pane">
          <Panel id="dash-next" title="Next up" summary={summaryFor(tasks.error ? tasks : calendar, `${nextUp.length} soon`)} summaryTone={tasks.error || calendar.error ? "warn" : undefined}
            part={tasks.error ? tasks : calendar} name={tasks.error ? "The Notion task list" : "Calendar"} source={{ href: safeUrl(field(calendar.value, "sourceUrl")), label: "Open calendar" }}>
            <ul className="dash-list">
              {nextUp.length ? nextUp.map((row, index) => (
                <li key={`${row.title}-${index}`}>
                  <span className="dash-when">{dateText(row.at)}</span>
                  <ItemTitle title={row.title} url={row.url} />
                  <span className="dash-meta"><span className="dash-chip dash-chip-quiet">{row.category}</span></span>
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
                const stageList = stages && typeof stages === "object" ? Object.entries(stages as Record<string, unknown>).filter(([, count]) => num(count) !== null) : [];
                return (
                  <li key={str(project.id) || index}>
                    <ItemTitle title={str(project.name)} url={safeUrl(project.url)} />
                    <span className="dash-meta">
                      <span className="dash-chip">{str(project.status) || "In progress"}</span>
                      <span>{repository ? repository + (delivery ? ` · ${delivery}` : "") : "No repository mapped"}</span>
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
                const files = list(folder.files).length;
                return (
                  <li key={str(folder.label) || index}>
                    <ItemTitle title={str(folder.label)} url={safeUrl(folder.url)} />
                    <span className="dash-meta"><span>{files} recent file{files === 1 ? "" : "s"}</span></span>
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
