"use client";
/* eslint-disable @next/next/no-html-link-for-pages -- Studio routes use full browser navigation, like the side menu */

import { useEffect, useState } from "react";
import { BannerHeader, DayTimeline, SectionHeading, StageBoard, StatTile } from "@gemsforge/ui";
import { requestJson } from "@/lib/homepage-content";
import { DASHBOARD_TIME_ZONE, OWNER_DASHBOARD_API, type DashboardSnapshot } from "@/lib/owner-dashboard";
import { studioToday, type StudioToday as TodayData } from "@/lib/studio-today";

type Load = { status: "loading" } | { status: "error"; text: string } | { status: "ready"; snapshot: DashboardSnapshot | null };

/** Re-reads the saved snapshot this often while the page is open (the Worker refreshes it every 25 minutes). */
const REREAD_MS = 5 * 60_000;

/**
 * Studio Today page (#459): what the owner picked on 16 Dec 2026 (layout picker, round 2): a header band
 * with four counts, the day strip with times ("Your day"), and the project stage board with light
 * colours for stages that wait on her or are stuck. Reads the same owner-only snapshot as the full
 * dashboard; every rule lives in `lib/studio-today.ts`. Shown inside the Studio frame, so the tools stay
 * in the side menu.
 */
export function StudioToday() {
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    let live = true;
    const read = async () => {
      const { data, error } = await requestJson<{ snapshot: DashboardSnapshot | null }>(OWNER_DASHBOARD_API, { headers: { Accept: "application/json" }, cache: "no-store" });
      if (!live) return;
      setNow(new Date());
      setLoad(data ? { status: "ready", snapshot: data.snapshot ?? null } : { status: "error", text: error ?? "The dashboard data did not load." });
    };
    void read();
    const timer = window.setInterval(read, REREAD_MS);
    return () => { live = false; window.clearInterval(timer); };
  }, []);

  const today: TodayData | null = load.status === "ready" && now ? studioToday(load.snapshot, now, DASHBOARD_TIME_ZONE) : null;
  const waitingNote = load.status === "loading" ? "Loading today…" : load.status === "error" ? `Couldn't load today: ${load.text}` : today!.summary;

  return (
    <>
      {/* A div: the site-wide rule makes every <header> sticky. */}
      <BannerHeader as="div" variant="featured" className="studio-today-band" titleLevel={1} title="Today" kicker="GemsForge Studio"
        lead={<span aria-live="polite">{waitingNote}</span>}>
        {today ? (
          <ul className="gf-stat-grid studio-today-tiles" aria-label="Today in numbers">
            <li><StatTile value={today.tiles.waiting} label="Waiting on you" icon="user" tone={today.tiles.waiting ? "watch" : "ok"} /></li>
            <li><StatTile value={today.tiles.stuck} label="Stuck" icon="alert" tone={today.tiles.stuck ? "broken" : "ok"} /></li>
            <li><StatTile value={today.tiles.openPulls ?? "–"} label="Open pull requests" icon="code" /></li>
            <li><StatTile value={today.tiles.eventsLeft ?? "–"} label="Events left today" icon="cal" /></li>
          </ul>
        ) : null}
      </BannerHeader>

      <section className="studio-today-part" aria-labelledby="today-day">
        <SectionHeading id="today-day" title="Your day" icon="cal" sub="Eastern time. Calendar events and timed tasks due today." />
        {!today ? null : today.calendarNote ? <p className="studio-today-note">{today.calendarNote}</p>
          : today.lanes.length ? <DayTimeline label="Today's calendar" lanes={today.lanes} timeZone={DASHBOARD_TIME_ZONE} />
          : <p className="studio-today-note">Nothing with a time today.</p>}
        {today?.allDay.length ? <p className="studio-today-note"><strong>All day:</strong> {today.allDay.join(" · ")}</p> : null}
      </section>

      <section className="studio-today-part" aria-labelledby="today-projects">
        <SectionHeading id="today-projects" title="Projects" icon="map" sub="Stories at each stage. Amber waits on you; red is stuck." />
        {!today ? null : today.projectsNote ? <p className="studio-today-note">{today.projectsNote}</p>
          : <StageBoard label="Active projects by stage" rows={today.rows} empty="No active projects in the saved data." />}
        <p className="studio-today-more"><a className="gf-btn gf-btn--outline" href="/admin/dashboard">Open the full dashboard</a></p>
      </section>
    </>
  );
}
