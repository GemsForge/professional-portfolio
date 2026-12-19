/**
 * Google Workspace picks read with the dashboard's existing read-only grant (#509): Apps Script
 * projects, secret-looking files and the My Drive root from Drive, and labels in use, threads that
 * look unanswered and inbox mail with no label from Gmail.
 *
 * These were "Not connected" on #470. Every read uses scopes the consent helper already asks for
 * (`drive.metadata.readonly`, `gmail.metadata`), counted on the run's {@link Budget}; no new scope
 * or secret. The refresh runs them last on the Notion tick, after the #508 GitHub picks.
 *
 * Nothing here reads content: Drive reads return names, links and dates; Gmail reads return label
 * names, counts and label ids per message (never subjects, snippets, bodies or attachments).
 * Secret-looking files are listed by name and link only. A count that could not be read is never
 * 0: each loader throws, so the section keeps its last good value with the error.
 */
import { quotaRead } from "./quota-read.ts";
import { GRANT_EXPIRED, plainLabel } from "./owner-dashboard-google.ts";
import type { Budget, Fetcher } from "./owner-dashboard-sources.ts";

const DRIVE = "https://www.googleapis.com/drive/v3/files";
const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";
const GMAIL_BATCH = "https://www.googleapis.com/batch/gmail/v1";
/** The Apps Script file type in Drive. */
export const APPS_SCRIPT_MIME = "application/vnd.google-apps.script";
/** Files one Drive list page returns for the Apps Script and secrets reads (Drive's maximum is 1,000). */
export const DRIVE_PAGE = 100;
/** Ids one My Drive root page returns; the cleanup read takes at most two pages. */
export const ROOT_PAGE = 1000;
/** Rows kept for a card: the newest Apps Script projects or secret-looking files. */
export const KEEP_ROWS = 12;
/** Inbox threads the unanswered and unlabelled counts sample (one list page, one batch). */
export const INBOX_SAMPLE = 50;
/** Label counts read in one Gmail batch: the inbox and up to 49 user labels (Gmail rate-limits larger batches). */
export const LABEL_BATCH = 50;

/**
 * Words Drive is searched for in file names (#509). Drive's `name contains` matches the start of
 * words, so "secrets.json" and "Client password list" match but "mysecret" does not; the card
 * names these patterns so the owner knows what was checked.
 */
export const SECRET_PATTERNS = ["secret", "password", "passwd", "credential", "token", "apikey", "api key", "private key", "service account", ".env"] as const;
/** The same patterns as a check on the names Drive returns, so a word that only starts like one ("secretary") is dropped. */
const SECRET_NAME = /(?:^|[^a-z])(?:secrets?|passwords?|passwd|credentials?|tokens?|api[ _-]?keys?|private[ _-]?keys?|service[ _-]?accounts?)(?:[^a-z]|$)|\.env(?:\.|$|[^a-z])/i;

/** True when a file name looks like it holds a secret (#509). Exported for tests. */
export const looksSecret = (name: string) => SECRET_NAME.test(name);

/** Authenticated read-only Google GET with the Google readers' wording for an expired grant. */
async function googleGet(fetcher: Fetcher, budget: Budget, url: string, token: string): Promise<Record<string, unknown>> {
  const response = await quotaRead(fetcher, budget, url, { headers: { Authorization: `Bearer ${token}` } });
  if (response.status === 401) throw new Error(GRANT_EXPIRED);
  if (!response.ok) throw new Error(`Google API returned HTTP ${response.status}`);
  const body = await response.json().catch(() => null) as unknown;
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Google returned an unreadable answer.");
  return body as Record<string, unknown>;
}

/**
 * One part of a Gmail batch answer: its HTTP status, parsed JSON body (null when the body is not
 * JSON) and the number from its `Content-ID: <response-part-N>` header (null when it has none).
 */
export interface BatchPart { status: number; body: Record<string, unknown> | null; part: number | null }

/**
 * Splits a Gmail batch answer (`multipart/mixed`, one `application/http` part per request) into
 * its parts, in the order they came. Each part's Content-ID, status line and JSON body are read;
 * anything else is ignored.
 * Exported for tests.
 */
export function parseBatch(text: string): BatchPart[] {
  const boundary = /^--([^\r\n]+)/.exec(text.trimStart())?.[1]?.replace(/--$/, "");
  if (!boundary) return [];
  return text.split(`--${boundary}`).flatMap((chunk) => {
    const http = /HTTP\/[\d.]+ (\d{3})[^\r\n]*\r?\n/.exec(chunk);
    if (!http) return [];
    const rest = chunk.slice(http.index + http[0].length);
    const gap = /\r?\n\r?\n/.exec(rest);
    const raw = gap ? rest.slice(gap.index + gap[0].length).trim() : "";
    let body: Record<string, unknown> | null = null;
    try { const parsed = JSON.parse(raw) as unknown; body = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null; } catch { body = null; }
    const id = /Content-ID:\s*<?response-part-(\d+)>?/i.exec(chunk.slice(0, http.index));
    return [{ status: Number(http[1]), body, part: id ? Number(id[1]) : null }];
  });
}

/**
 * Reads several Gmail GET paths in one batch request (one budgeted subrequest, with the quota
 * retry every Google read has). Google may answer the parts in any order, so they are put back in
 * request order by their `response-part-N` Content-ID. Throws when the batch itself fails; a part
 * that fails comes back with its own status, so a caller can leave it out.
 */
export async function gmailBatch(fetcher: Fetcher, budget: Budget, token: string, paths: readonly string[]): Promise<BatchPart[]> {
  if (!paths.length) return [];
  const boundary = "dashboard_picks";
  const body = paths.map((path, index) => `--${boundary}\r\nContent-Type: application/http\r\nContent-ID: <part-${index}>\r\n\r\nGET ${path}\r\n\r\n`).join("") + `--${boundary}--`;
  const response = await quotaRead(fetcher, budget, GMAIL_BATCH, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": `multipart/mixed; boundary=${boundary}` }, body }, undefined, true);
  if (response.status === 401) throw new Error(GRANT_EXPIRED);
  if (!response.ok) throw new Error(`Google API returned HTTP ${response.status}`);
  const parts = parseBatch(await response.text());
  if (parts.length !== paths.length) throw new Error("Gmail returned an unreadable batch answer.");
  if (parts.every((part) => part.part === null)) return parts;
  const ordered: BatchPart[] = [];
  for (const part of parts) {
    if (part.part === null || part.part >= paths.length || ordered[part.part]) throw new Error("Gmail returned an unreadable batch answer.");
    ordered[part.part] = part;
  }
  return ordered;
}

/** A Drive file as a card lists it: name, link and last change. */
export interface DriveRow { name: string; url: string; modifiedAt: string }

const driveRows = (files: unknown): DriveRow[] => (Array.isArray(files) ? files : []).flatMap((file: { name?: unknown; webViewLink?: unknown; modifiedTime?: unknown }) => {
  const url = typeof file?.webViewLink === "string" && file.webViewLink.startsWith("https://") ? file.webViewLink : "";
  return typeof file?.name === "string" ? [{ name: file.name.slice(0, 120), url, modifiedAt: typeof file.modifiedTime === "string" ? file.modifiedTime : "" }] : [];
});

/** One Drive files.list page (one request). */
async function driveList(fetcher: Fetcher, budget: Budget, token: string, params: Record<string, string>) {
  const result = await googleGet(fetcher, budget, `${DRIVE}?${new URLSearchParams(params)}`, token);
  if (!Array.isArray(result.files)) throw new Error("Drive returned an unreadable file list.");
  return { files: result.files as unknown[], more: typeof result.nextPageToken === "string" && Boolean(result.nextPageToken) };
}

/**
 * Standalone Apps Script projects the owner can see in Drive (owned or shared): the count, whether
 * it is exact, and the newest few. Scripts bound to a Sheet or Doc are not Drive files, so they
 * are not counted.
 */
export interface AppsScriptValue { count: number; complete: boolean; projects: DriveRow[]; sourceUrl: string }

/**
 * Apps Script projects (#509): one Drive list of Apps Script files, newest first. When Drive has a
 * second page the count is a floor (`complete` false), never a guess.
 */
export async function loadAppsScript(fetcher: Fetcher, budget: Budget, token: string): Promise<AppsScriptValue> {
  const page = await driveList(fetcher, budget, token, {
    q: `mimeType = '${APPS_SCRIPT_MIME}' and trashed = false`, orderBy: "modifiedTime desc", pageSize: String(DRIVE_PAGE),
    fields: "nextPageToken,files(name,webViewLink,modifiedTime)",
  });
  const projects = driveRows(page.files);
  return { count: projects.length, complete: !page.more, projects: projects.slice(0, KEEP_ROWS), sourceUrl: "https://script.google.com/home" };
}

/** Files the owner owns whose names look like secrets: names and links only, never contents. */
export interface RawSecretsValue { count: number; complete: boolean; files: DriveRow[]; patterns: string[]; sourceUrl: string }

/**
 * Raw secret files (#509): one Drive search of files the owner owns whose names contain a
 * {@link SECRET_PATTERNS} word, checked again with {@link looksSecret}. Folders are left out.
 * Only names, links and dates are read.
 */
export async function loadRawSecrets(fetcher: Fetcher, budget: Budget, token: string): Promise<RawSecretsValue> {
  const names = SECRET_PATTERNS.map((word) => `name contains '${word}'`).join(" or ");
  const page = await driveList(fetcher, budget, token, {
    q: `'me' in owners and trashed = false and mimeType != 'application/vnd.google-apps.folder' and (${names})`, orderBy: "modifiedTime desc",
    pageSize: String(DRIVE_PAGE), fields: "nextPageToken,files(name,webViewLink,modifiedTime)",
  });
  const files = driveRows(page.files).filter((file) => looksSecret(file.name));
  return { count: files.length, complete: !page.more, files: files.slice(0, KEEP_ROWS), patterns: [...SECRET_PATTERNS], sourceUrl: "https://drive.google.com/drive/my-drive" };
}

/** Files and folders sitting in the My Drive root, against the owner's cleanup target. */
export interface DriveCleanupValue { count: number; complete: boolean; target: number | null; sourceUrl: string }

/**
 * Drive cleanup (#509): the files and folders directly in My Drive (ids only), at most two pages of
 * {@link ROOT_PAGE}. `target` is the `DriveRootTarget` Settings value, or null when none is set.
 */
export async function loadDriveCleanup(fetcher: Fetcher, budget: Budget, token: string, target: number | null): Promise<DriveCleanupValue> {
  const params = { q: "'root' in parents and trashed = false", pageSize: String(ROOT_PAGE), fields: "nextPageToken,files(id)" };
  const first = await googleGet(fetcher, budget, `${DRIVE}?${new URLSearchParams(params)}`, token);
  if (!Array.isArray(first.files)) throw new Error("Drive returned an unreadable file list.");
  let count = first.files.length;
  let next = typeof first.nextPageToken === "string" ? first.nextPageToken : "";
  if (next) {
    const second = await googleGet(fetcher, budget, `${DRIVE}?${new URLSearchParams({ ...params, pageToken: next })}`, token);
    if (!Array.isArray(second.files)) throw new Error("Drive returned an unreadable file list.");
    count += second.files.length;
    next = typeof second.nextPageToken === "string" ? second.nextPageToken : "";
  }
  return { count, complete: !next, target, sourceUrl: "https://drive.google.com/drive/my-drive" };
}

/** One user label and its thread counts. */
export interface LabelRow { name: string; threads: number; unread: number | null }

/** Labels in use: user labels with threads, and the inbox total the inbox sample needs. */
export interface MailLabelsValue {
  /** User labels with at least one thread, among those counted. */
  inUse: number;
  /** User labels Gmail listed. */
  total: number;
  /** User labels whose counts were read (at most {@link LABEL_BATCH} − 1). */
  counted: number;
  /** The busiest labels in use, most threads first (at most {@link KEEP_ROWS}). */
  labels: LabelRow[];
  /** Threads in the inbox, or null when Gmail did not give it. */
  inboxThreads: number | null;
  sourceUrl: string;
}

const count = (value: unknown) => (typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null);

/**
 * Labels in use (#509): the label list (one request), then the inbox and up to 49 user labels'
 * counts in one Gmail batch. A label whose count did not come back is left out of `counted`, so
 * `inUse` is never padded with guesses (it is a floor when `counted` is below `total`). When no
 * user label's count came back the read throws, so the section keeps its last value: "0 in use"
 * only ever means the counts said so.
 */
export async function loadMailLabels(fetcher: Fetcher, budget: Budget, token: string): Promise<MailLabelsValue> {
  const list = await googleGet(fetcher, budget, `${GMAIL}/labels`, token);
  if (!Array.isArray(list.labels)) throw new Error("Gmail returned an unreadable label list.");
  const user = (list.labels as { id?: unknown; name?: unknown; type?: unknown }[])
    .filter((label) => label.type === "user" && typeof label.id === "string" && typeof label.name === "string")
    .map((label) => ({ id: label.id as string, name: plainLabel(label.name as string) || (label.name as string) }));
  const asked = user.slice(0, LABEL_BATCH - 1);
  const parts = await gmailBatch(fetcher, budget, token, ["INBOX", ...asked.map((label) => label.id)].map((id) => `/gmail/v1/users/me/labels/${encodeURIComponent(id)}?fields=id,threadsTotal,threadsUnread`));
  const inbox = parts[0].status === 200 ? count(parts[0].body?.threadsTotal) : null;
  const rows: LabelRow[] = [];
  asked.forEach((label, index) => {
    const part = parts[index + 1];
    const threads = part.status === 200 ? count(part.body?.threadsTotal) : null;
    if (threads !== null) rows.push({ name: label.name.slice(0, 80), threads, unread: count(part.body?.threadsUnread) });
  });
  if (asked.length && !rows.length) throw new Error("Gmail returned no label counts.");
  const used = rows.filter((row) => row.threads > 0).sort((a, b) => b.threads - a.threads || a.name.localeCompare(b.name));
  return { inUse: used.length, total: user.length, counted: rows.length, labels: used.slice(0, KEEP_ROWS), inboxThreads: inbox, sourceUrl: "https://mail.google.com/mail/u/0/#settings/labels" };
}

/** What the newest inbox threads say: how many look unanswered and how many carry no user label. */
export interface InboxThreadsValue {
  /** Threads read: the newest {@link INBOX_SAMPLE} in the inbox, or fewer. */
  sampled: number;
  /** True when the sample is the whole inbox, so the counts are exact. */
  exact: boolean;
  /** Threads in the inbox from the labels read, or null when it was not read. */
  inboxTotal: number | null;
  /** Sampled threads whose last message is in the inbox and was not sent by the owner. */
  unanswered: number;
  /** Sampled threads with no user label on any message. */
  unlabelled: number;
  sourceUrl: string;
}

/**
 * Whether a thread looks unanswered (#509): its last message is in the inbox and was not sent by
 * the owner (Gmail's SENT label). An assumption the card states. Exported for tests.
 */
export const looksUnanswered = (labelIds: readonly string[][]) => {
  const last = labelIds.at(-1) ?? [];
  return last.includes("INBOX") && !last.includes("SENT");
};

/** True when no message in a thread carries a user label (ids that start with `Label_`). Exported for tests. */
export const hasNoUserLabel = (labelIds: readonly string[][]) => !labelIds.some((ids) => ids.some((id) => id.startsWith("Label_")));

/**
 * Inbox sample (#509): the newest {@link INBOX_SAMPLE} inbox threads (one request), then each
 * thread's label ids per message in one Gmail batch (`format=metadata` with only `labelIds` kept).
 * `gmail.metadata` cannot search, so the counts come from this sample; they are exact only when
 * the sample is the whole inbox. A thread whose read failed is left out of `sampled`.
 */
export async function loadInboxThreads(fetcher: Fetcher, budget: Budget, token: string, inboxTotal: number | null): Promise<InboxThreadsValue> {
  const list = await googleGet(fetcher, budget, `${GMAIL}/threads?labelIds=INBOX&maxResults=${INBOX_SAMPLE}&fields=threads(id),nextPageToken`, token);
  const ids = (Array.isArray(list.threads) ? list.threads as { id?: unknown }[] : []).map((thread) => thread.id).filter((id): id is string => typeof id === "string");
  const more = typeof list.nextPageToken === "string" && Boolean(list.nextPageToken);
  const parts = await gmailBatch(fetcher, budget, token, ids.map((id) => `/gmail/v1/users/me/threads/${encodeURIComponent(id)}?format=metadata&fields=id,messages(labelIds)`));
  let sampled = 0, unanswered = 0, unlabelled = 0;
  for (const part of parts) {
    if (part.status !== 200 || !Array.isArray(part.body?.messages)) continue;
    const labels = (part.body.messages as { labelIds?: unknown }[]).map((message) => (Array.isArray(message.labelIds) ? message.labelIds.filter((id): id is string => typeof id === "string") : []));
    sampled += 1;
    if (looksUnanswered(labels)) unanswered += 1;
    if (hasNoUserLabel(labels)) unlabelled += 1;
  }
  if (ids.length && !sampled) throw new Error("Gmail returned no inbox threads.");
  return { sampled, exact: !more && sampled === ids.length, inboxTotal, unanswered, unlabelled, sourceUrl: "https://mail.google.com/mail/u/0/#inbox" };
}
