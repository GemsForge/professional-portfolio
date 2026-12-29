/**
 * Dashboard picks the owner keeps as lists on the configuration Sheet (#510): subscription
 * renewals, booking pages and Gemini notebooks, each on an optional tab ({@link LIST_TABS}).
 *
 * The tabs ride in the Sheet batch the Worker already makes, so these sections cost no request.
 * They are written whenever the Sheet is read: a tab that does not exist is saved as
 * `present: false`, so its card says "Not set up" and names the tab and columns to add; an empty
 * tab is `present: true` with no rows, never sample data. A failed Sheet read keeps the last saved
 * lists, marked stale. Per-project Drive folders (#510) use the optional `Project` column on
 * DriveFolders instead and are carried on the `documents` section's folders.
 *
 * #511 adds Script property names: an Apps Script project writes its own property names (never
 * values) to an optional `ScriptProperties` tab, read the same way. Cells that don't read like a
 * property name are dropped before the configuration is saved (`scriptPropertyName`).
 */
import { LIST_TABS } from "./owner-dashboard-google.ts";
import type { DashboardConfig } from "./owner-dashboard-sources.ts";

const SHEET_URL = (id: string) => (id ? `https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}/edit` : "");
const https = (value: string) => (/^https:\/\//.test(value) ? value : "");
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
/** A month's number (1 to 12) from its full name, three-letter short name or "Sept"; 0 for anything else. */
const monthNumber = (name: string) => {
  const key = name.toLowerCase();
  return MONTHS.findIndex((full) => key === full || key === full.slice(0, 3) || (full === "september" && key === "sept")) + 1;
};

/**
 * A RenewalDate as YYYY-MM-DD, or "" when it isn't a real date (#510). Only what the Sheet shows
 * for a date is read: `2026-12-20`, `12/20/2026` (month first, as the Sheet's US locale shows it),
 * `Dec 20, 2026` or `20 Dec 2026`, with a year from 2000 to 2099. A day or month that doesn't exist
 * ("2/30/2026", "20/12/2026") or loose text ("Annual 2") is "date unknown", never a rolled-over
 * date. Exported for tests.
 */
export function renewalDay(raw: string): string {
  const text = raw.trim();
  let parts: [number, number, number] | null = null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  const named = /^([a-z]{3,9})\.? (\d{1,2}),? (\d{4})$/i.exec(text);
  const dayFirst = /^(\d{1,2}) ([a-z]{3,9})\.?,? (\d{4})$/i.exec(text);
  if (iso) parts = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (us) parts = [Number(us[3]), Number(us[1]), Number(us[2])];
  else if (named) parts = [Number(named[3]), monthNumber(named[1]), Number(named[2])];
  else if (dayFirst) parts = [Number(dayFirst[3]), monthNumber(dayFirst[2]), Number(dayFirst[1])];
  if (!parts) return "";
  const [year, month, day] = parts;
  if (year < 2000 || year > 2099 || month < 1 || month > 12 || day < 1) return "";
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return "";
  return date.toISOString().slice(0, 10);
}

/** A renewal as saved: `date` is YYYY-MM-DD, or "" when the Sheet's text is not a readable date. */
export interface RenewalItem { service: string; plan: string; date: string; dateText: string }
/** A booking page as saved: its link (https only) and the start of its events' titles. */
export interface BookingItem { page: string; url: string; eventTitle: string }
/** A planned notebook: made when its row has an https link. */
export interface NotebookItem { name: string; url: string }

/** What every #510 list section saves: whether the tab exists, its name and columns, and the Sheet link. */
interface ListValue { present: boolean; tab: string; columns: readonly string[]; sourceUrl: string }
export interface RenewalsValue extends ListValue { rows: RenewalItem[] }
export interface BookingValue extends ListValue { pages: BookingItem[] }
export interface NotebooksValue extends ListValue { notebooks: NotebookItem[] }
/** One Apps Script project and its Script property names (#511), never their values. */
export interface ScriptPropertiesProject { project: string; names: string[] }
export interface ScriptPropertiesValue extends ListValue { projects: ScriptPropertiesProject[] }

/**
 * The three list sections from a configuration just read from the Sheet. Rows without a name are
 * dropped; at most 100 rows of each list are kept (the Sheet read caps each list tab at 200 rows).
 */
export function sheetLists(config: DashboardConfig, sheetId: string): { renewals: RenewalsValue; booking: BookingValue; notebooks: NotebooksValue; scriptProperties: ScriptPropertiesValue } {
  const base = (tab: keyof typeof LIST_TABS, rows: unknown[] | null): ListValue => ({ present: rows !== null, tab, columns: LIST_TABS[tab], sourceUrl: SHEET_URL(sheetId) });
  const { renewals, booking, notebooks, scriptProperties } = config.lists;
  return {
    renewals: { ...base("Renewals", renewals), rows: (renewals ?? []).filter((row) => row.Service).slice(0, 100)
      .map((row) => ({ service: row.Service.slice(0, 120), plan: row.Plan.slice(0, 120), date: renewalDay(row.RenewalDate), dateText: row.RenewalDate.slice(0, 40) })) },
    booking: { ...base("Booking", booking), pages: (booking ?? []).filter((row) => row.Page).slice(0, 100)
      .map((row) => ({ page: row.Page.slice(0, 120), url: https(row.Link), eventTitle: row.EventTitle.slice(0, 120) })) },
    notebooks: { ...base("Notebooks", notebooks), notebooks: (notebooks ?? []).filter((row) => row.Name).slice(0, 100)
      .map((row) => ({ name: row.Name.slice(0, 120), url: https(row.Link) })) },
    // Grouped by project in the tab's order; a blank Project groups under "Apps Script". Names are unique per project.
    scriptProperties: { ...base("ScriptProperties", scriptProperties), projects: (scriptProperties ?? []).reduce<ScriptPropertiesProject[]>((groups, row) => {
      const project = row.Project.trim() || "Apps Script";
      const group = groups.find((item) => item.project === project) ?? (groups.push({ project, names: [] }), groups[groups.length - 1]);
      if (!group.names.includes(row.Property)) group.names.push(row.Property);
      return groups;
    }, []).slice(0, 20) },
  };
}
