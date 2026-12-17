/**
 * Studio Today page data (#459): turns the saved owner-dashboard snapshot into the three parts the owner
 * picked on 16 Dec 2026 (Studio layout picker, round 2): header tiles, the day strip and the project stage
 * board. Pure functions only, so the page and the tests read the same rules.
 *
 * - **Waiting on you:** a project with an open release pull request into its production branch, or with
 *   story PRs merged to `staging` that aren't released yet (the Release gap section).
 * - **Stuck:** a project whose Notion status reads blocked, or whose GitHub read failed (`deliveryStatus`).
 */
import { calendarWeek, dayKey, field, list, num, safeUrl, section, statusTone, str, toDate, type DashboardSnapshot } from "./owner-dashboard.ts";
import { orderStages } from "./owner-dashboard-projects.ts";

/** Status words shared with the dashboard kit: ok fine, watch needs you, broken stuck. */
export type TodayStatus = "ok" | "watch" | "broken";

/** One lane on the day strip, in the shape `DayTimeline` takes. */
export interface TodayLane { name: string; icon: string; status: TodayStatus; note: string; times: [number, number][] }

/** One stage cell on the board, in the shape `StageBoard` takes. */
export interface TodayStage { stage: string; count: number | null; tone?: "plain" | "watch" | "broken" }

/** One project row on the board, in the shape `StageBoard` takes. */
export interface TodayRow {
  name: string;
  sub?: string;
  href?: string;
  stages: TodayStage[];
  step?: { text: string; tone: "plain" | "watch" | "broken"; href?: string };
}

export interface TodayTiles { waiting: number; stuck: number; openPulls: number | null; eventsLeft: number | null }

export interface StudioToday {
  tiles: TodayTiles;
  /** Today's timed calendar events and timed tasks, one lane each, in start order. */
  lanes: TodayLane[];
  /** All-day events and date-only tasks, which have no place on the strip. */
  allDay: string[];
  rows: TodayRow[];
  /** Plain line under the title: what needs the owner. */
  summary: string;
  /** Why a part is empty: no snapshot yet, or the source's own error. Null when the part has data. */
  calendarNote: string | null;
  projectsNote: string | null;
}

/** Stages shown on the board; Backlog stays on the full dashboard to keep rows short. */
const HIDDEN_STAGES = new Set(["backlog"]);
const MAX_LANES = 8;

const RELEASE_HEAD = /^chore\/\d+-release-/;
const PRODUCTION = new Set(["master", "main"]);
const lower = (value: string) => value.toLowerCase();
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Hour and minute of a date in the owner's time zone (the dashboard formats in that zone too). */
function clockOf(date: Date, timeZone: string): [number, number] {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(date);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return [get("hour") % 24, get("minute")];
}

/** Today's lanes for the day strip, plus the all-day items that have no time. */
export function todayLanes(snapshot: DashboardSnapshot | null, now: Date, timeZone = "America/New_York"): { lanes: TodayLane[]; allDay: string[]; eventsLeft: number | null } {
  const today = calendarWeek(snapshot, now).days.find((day) => day.day === dayKey(now));
  const lanes: (TodayLane & { at: number })[] = [];
  const allDay: string[] = [];
  let left = 0;
  // Events: the calendar section's week list, read again here for exact start times.
  for (const event of list(field(section(snapshot, "calendar").value, "week"))) {
    const at = toDate(event.at);
    if (!at || dayKey(at.date) !== dayKey(now)) continue;
    const title = str(event.title) || "Untitled event";
    if (event.allDay === true) { allDay.push(title); continue; }
    const [h, m] = clockOf(at.date, timeZone);
    const ended = (toDate(event.end)?.date ?? at.date).getTime() <= now.getTime();
    if (!ended) left++;
    // The start time is already the lane's badge; the note names the calendar and whether it's over.
    lanes.push({ name: title, icon: "cal", status: "ok", note: [str(event.calendar), ended ? "Done" : ""].filter(Boolean).join(" · "), times: [[h, m]], at: at.date.getTime() });
  }
  // Tasks due today: a time puts them on the strip; a date alone lists them as all-day.
  for (const task of today?.events.filter((row) => row.kind === "task") ?? []) {
    const match = /^Due (\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(task.time);
    if (!match) { allDay.push(`${task.title} (due today)`); continue; }
    const h = (Number(match[1]) % 12) + (/pm/i.test(match[3]) ? 12 : 0);
    lanes.push({ name: task.title, icon: "flag", status: "watch", note: `${task.time} · ${task.calendar}`, times: [[h, Number(match[2])]], at: Number.MAX_SAFE_INTEGER });
  }
  lanes.sort((a, b) => a.times[0][0] * 60 + a.times[0][1] - (b.times[0][0] * 60 + b.times[0][1]) || a.at - b.at);
  const calendarRead = section(snapshot, "calendar").value !== null;
  return { lanes: lanes.slice(0, MAX_LANES).map((lane) => ({ name: lane.name, icon: lane.icon, status: lane.status, note: lane.note, times: lane.times })), allDay, eventsLeft: calendarRead ? left : null };
}

/** Open release pull requests into a production branch, per repository, from the projectDelivery section. */
function releasePulls(snapshot: DashboardSnapshot | null): Map<string, { title: string; url: string }[]> {
  const repos = field(section(snapshot, "projectDelivery").value, "repos");
  const out = new Map<string, { title: string; url: string }[]>();
  if (!repos || typeof repos !== "object") return out;
  for (const [repo, data] of Object.entries(repos as Record<string, unknown>)) {
    const pulls = list(field(data, "pulls")).filter((pull) => pull.draft !== true && PRODUCTION.has(str(pull.base)) && RELEASE_HEAD.test(str(pull.head)));
    const safe = pulls.map((pull) => ({ title: str(pull.title), url: safeUrl(pull.url) ?? "" })).filter((pull) => pull.url);
    if (safe.length) out.set(lower(repo), safe);
  }
  return out;
}

/** Story PRs on staging waiting for a release, per repository, from the Release gap section. */
function releaseGaps(snapshot: DashboardSnapshot | null): Map<string, { ahead: number; stories: number; url: string }> {
  const out = new Map<string, { ahead: number; stories: number; url: string }>();
  for (const row of list(field(section(snapshot, "releaseGap").value, "repos"))) {
    const ahead = num(row.ahead) ?? 0;
    const url = safeUrl(row.compareUrl);
    if (str(row.repo) && ahead > 0 && url) out.set(lower(str(row.repo)), { ahead, stories: list(row.stories).length, url });
  }
  return out;
}

/** The project stage board rows: one per active project in the snapshot. */
export function boardRows(snapshot: DashboardSnapshot | null): TodayRow[] {
  const pulls = releasePulls(snapshot);
  const gaps = releaseGaps(snapshot);
  return list(field(section(snapshot, "projects").value, "projects")).map((project) => {
    const name = str(project.name) || "Untitled project";
    const repos = [...new Set([str(project.repository), ...list(project.repositories).map((repo) => str(repo.repository))].filter(Boolean).map(lower))];
    const raw = field(project, "stages");
    const counts = raw && typeof raw === "object" ? orderStages(Object.entries(raw as Record<string, unknown>).filter(([, count]) => num(count) !== null)) : [];
    const stages: TodayStage[] = counts.filter(([stage]) => !HIDDEN_STAGES.has(lower(stage))).map(([stage, count]) => ({ stage, count: num(count) }));
    const release = repos.flatMap((repo) => pulls.get(repo) ?? []);
    const gap = repos.map((repo) => gaps.get(repo)).find(Boolean);
    if (gap) stages.push({ stage: "On staging", count: gap.stories || gap.ahead, tone: "watch" });
    const blocked = statusTone(str(project.status)) === "blocked";
    const readProblem = str(project.deliveryStatus);
    let step: TodayRow["step"];
    if (blocked) step = { text: str(project.status), tone: "broken", href: safeUrl(project.url) ?? undefined };
    else if (readProblem) step = { text: "GitHub not read", tone: "broken" };
    else if (release.length) step = { text: release.length === 1 ? "Review the release" : `Review ${release.length} releases`, tone: "watch", href: release[0].url };
    else if (gap) step = { text: "Release staging", tone: "watch", href: gap.url };
    return {
      name,
      sub: repos.length > 1 ? `${repos.length} repositories` : str(project.repository) || undefined,
      href: safeUrl(project.url) ?? undefined,
      stages,
      step,
    };
  });
}

/** The Today page's parts from one snapshot. */
export function studioToday(snapshot: DashboardSnapshot | null, now: Date, timeZone = "America/New_York"): StudioToday {
  const day = todayLanes(snapshot, now, timeZone);
  const rows = boardRows(snapshot);
  const waiting = rows.filter((row) => row.step?.tone === "watch").length;
  const stuck = rows.filter((row) => row.step?.tone === "broken").length;
  const projects = section(snapshot, "projects");
  const pullCounts = list(field(projects.value, "projects")).map((project) => num(project.openPulls));
  const openPulls = pullCounts.length && pullCounts.every((n) => n !== null) ? pullCounts.reduce<number>((sum, n) => sum + (n ?? 0), 0) : null;
  const calendar = section(snapshot, "calendar");
  const parts = [
    waiting ? `${plural(waiting, "project waits", "projects wait")} on you.` : "Nothing waits on you.",
    stuck ? `${stuck} ${stuck === 1 ? "is" : "are"} stuck.` : "",
    day.eventsLeft !== null ? `${plural(day.eventsLeft, "event", "events")} left today.` : "",
  ].filter(Boolean);
  return {
    tiles: { waiting, stuck, openPulls, eventsLeft: day.eventsLeft },
    lanes: day.lanes,
    allDay: day.allDay,
    rows,
    summary: snapshot ? parts.join(" ") : "No saved dashboard data yet. Open the dashboard and press Refresh now.",
    calendarNote: !snapshot ? "No saved calendar yet." : calendar.value === null ? (calendar.error ? "The calendar could not be read in the last refresh." : "The calendar is not connected yet.") : null,
    projectsNote: !snapshot ? "No saved projects yet." : projects.value === null ? (projects.error ? "The project list could not be read in the last refresh." : "The project list is not connected yet.") : null,
  };
}
