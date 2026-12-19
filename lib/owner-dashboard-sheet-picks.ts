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
 */
import { LIST_TABS } from "./owner-dashboard-google.ts";
import { auditDay, type DashboardConfig } from "./owner-dashboard-sources.ts";

const SHEET_URL = (id: string) => (id ? `https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}/edit` : "");
const https = (value: string) => (/^https:\/\//.test(value) ? value : "");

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

/**
 * The three list sections from a configuration just read from the Sheet. Rows without a name are
 * dropped; at most 100 rows of each list are kept (the Sheet read already caps a tab at 200).
 */
export function sheetLists(config: DashboardConfig, sheetId: string): { renewals: RenewalsValue; booking: BookingValue; notebooks: NotebooksValue } {
  const base = (tab: keyof typeof LIST_TABS, rows: unknown[] | null): ListValue => ({ present: rows !== null, tab, columns: LIST_TABS[tab], sourceUrl: SHEET_URL(sheetId) });
  const { renewals, booking, notebooks } = config.lists;
  return {
    renewals: { ...base("Renewals", renewals), rows: (renewals ?? []).filter((row) => row.Service).slice(0, 100)
      .map((row) => ({ service: row.Service.slice(0, 120), plan: row.Plan.slice(0, 120), date: auditDay(row.RenewalDate), dateText: row.RenewalDate.slice(0, 40) })) },
    booking: { ...base("Booking", booking), pages: (booking ?? []).filter((row) => row.Page).slice(0, 100)
      .map((row) => ({ page: row.Page.slice(0, 120), url: https(row.Link), eventTitle: row.EventTitle.slice(0, 120) })) },
    notebooks: { ...base("Notebooks", notebooks), notebooks: (notebooks ?? []).filter((row) => row.Name).slice(0, 100)
      .map((row) => ({ name: row.Name.slice(0, 120), url: https(row.Link) })) },
  };
}
