/**
 * What the AI footers tile (PORT-312) says for each state of its live read.
 * Pure, so the words are tested without rendering. The data comes from
 * `GET /api/owner-dashboard/footers` (see `owner-dashboard-footers.ts`).
 */
import { dateText } from "./owner-dashboard.ts";
import type { FooterStatus } from "./owner-dashboard-footers.ts";

/** The nightly run is daily; a newest run older than this means the schedule stopped. */
export const FOOTER_STALE_MS = 2 * 24 * 60 * 60_000;

/** The tile's read: still loading, failed with a plain error, or the status. */
export type FooterRead = { phase: "loading" } | { phase: "error"; error: string } | { phase: "ready"; status: FooterStatus };

export interface FooterView {
  /** Summary chip: a count only when one was read, never a zero for a failed read. */
  summary: string;
  tone?: "warn" | "bad";
  /** The small note at the panel's base, or the stale note at its top. */
  note: { text: string; stale: boolean };
  /** Stale warning when the newest run is older than {@link FOOTER_STALE_MS}. */
  stale?: string;
  /** Button label and whether it can be pressed. */
  button: { label: string; disabled: boolean };
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** Words for the tile. `starting` is true between the click and the route's answer. */
export function footerView(read: FooterRead, now: Date, starting = false): FooterView {
  if (read.phase === "loading") return { summary: "Reading…", note: { text: "Reading the latest cleanup run…", stale: false }, button: { label: "Clean up now", disabled: true } };
  if (read.phase === "error") return { summary: "Unavailable", tone: "bad", note: { text: "Nothing was read, so no count is shown.", stale: true }, button: { label: "Clean up now", disabled: true } };
  const { status } = read;
  const last = status.last;
  const button = status.running ? { label: "Cleanup running…", disabled: true }
    : starting ? { label: "Starting…", disabled: true }
    : !status.configured ? { label: "Clean up now", disabled: true }
    : { label: "Clean up now", disabled: false };
  if (!last) return { summary: "No runs yet", note: { text: "No finished cleanup run with counts yet.", stale: false }, button };
  const age = now.getTime() - Date.parse(last.finishedAt);
  return {
    summary: last.waiting ? `${plural(last.waiting, "footer", "footers")} waiting` : "None waiting",
    tone: last.waiting ? "warn" : undefined,
    note: { text: `Last run ${dateText(last.finishedAt)}`, stale: false },
    stale: age > FOOTER_STALE_MS ? `Stale: the last cleanup ran ${dateText(last.finishedAt)}; the nightly run may have stopped.` : undefined,
    button,
  };
}

/** One line on what the newest run did, in plain words. */
export function footerRunLine(status: FooterStatus): string {
  const last = status.last;
  if (!last) return "";
  if (last.dryRun) return `Dry run: found ${plural(last.found, "footer", "footers")}; nothing was changed.`;
  return `Found ${last.found} · removed ${last.changed}${last.skipped ? ` · ${last.skipped} left because removing them would empty the text` : ""}.`;
}
