/**
 * Dashboard data sources (#468): one module per outside service, each with
 * `get…` functions and, only where Studio already writes, a `set…` function.
 *
 * | Source     | Module          | Getters                                                                 | Setter            |
 * | ---------- | --------------- | ----------------------------------------------------------------------- | ----------------- |
 * | GitHub     | `github.ts`     | project boards, milestones, commit hours, last commit day, owner waits, release gap, shared rules, project delivery, PRs opened, rules proof, shared skills, UI components, agent schedules (#511) | `setRelease`      |
 * | Notion     | `notion.ts`     | projects, tasks, goals, recent pages, doc health                        | `setGoalProgress` |
 * | Cloudflare | `cloudflare.ts` | sites, hosted projects, cron usage                                      | none              |
 * | Google     | `google.ts`     | token, configuration Sheet, calendar, documents, recent Drive, mail, recaps, Time Log, Apps Script, raw secrets, Drive cleanup, mail labels, inbox threads, mail volume (#511); the Sheet's renewals, booking, notebooks (#510) and Script property names (#511) lists | none |
 * | GemLife    | `gemlife.ts`    | projects, goals, services (PORT-337; replaces the Notion ones once its secrets are set) | `setGoal`, `changeGoal` |
 * | Access     | `access.ts`     | token expiry and rate limits                                            | none              |
 * | Devices    | `devices.ts`    | device sync report, with Claude Code and Codex session counts (#511)    | ingest route      |
 *
 * The Worker refresh (`lib/owner-dashboard-refresh.ts`) and the Studio routes
 * reach every service through these modules. The dashboard screen reads the
 * saved snapshot through `snapshot.ts`. The request code itself still lives in
 * the `lib/owner-dashboard-*.ts` loaders these modules wrap; a later story can
 * move it in without changing any caller.
 */
import type { SectionName } from "../owner-dashboard.ts";

export * as github from "./github.ts";
export * as notion from "./notion.ts";
export * as gemlife from "./gemlife.ts";
export * as cloudflare from "./cloudflare.ts";
export * as google from "./google.ts";
export * as access from "./access.ts";
export * as devices from "./devices.ts";
export * from "./context.ts";
export * from "./snapshot.ts";

/** One outside service the dashboard reads, the snapshot sections it fills and what Studio writes back to it. */
export interface DataSource {
  id: "github" | "notion" | "gemlife" | "cloudflare" | "google" | "access" | "devices";
  label: string;
  sections: SectionName[];
  writes: string[];
}

/** Every source, for a project page or a status line that needs to list them. */
export const DATA_SOURCES: readonly DataSource[] = [
  { id: "github", label: "GitHub", sections: ["projects", "goals", "devtime", "ownerWaits", "releaseGap", "sharedRules", "projectDelivery", "activity", "prsOpened", "rulesProof", "sharedSkills", "uiComponents", "agentSchedules"], writes: ["Start a release"] },
  { id: "notion", label: "Notion", sections: ["projects", "tasks", "goals", "notionPages", "docHealth"], writes: ["Goal progress and next step"] },
  { id: "gemlife", label: "GemLife", sections: ["projects", "goals", "services"], writes: ["New and edited goals"] },
  { id: "cloudflare", label: "Cloudflare", sections: ["cloudflare", "hosted"], writes: [] },
  { id: "google", label: "Google", sections: ["calendar", "documents", "drive", "mail", "recaps", "devtime", "timeLog", "appsScript", "rawSecrets", "driveCleanup", "mailLabels", "inboxThreads", "renewals", "booking", "notebooks", "mailVolume", "scriptProperties"], writes: [] },
  { id: "access", label: "Access", sections: ["limits"], writes: [] },
  { id: "devices", label: "Devices", sections: [], writes: [] },
];
