/**
 * Owner email templates (#160): the "What I need from you" client email,
 * ported from the GemsForge Templates generator into the studio.
 *
 * Pure functions shared by the Templates page and Node tests:
 * - `validateEmailFields` lists every blocker, so export never contains a
 *   placeholder, an unedited example row, an empty required field, or a
 *   non-https folder link.
 * - `renderEmailHtml` builds Gmail-safe table HTML with inline styles in the
 *   BRAND.md correspondence treatment (signature greens, Georgia headline,
 *   Verdana body). Every color is read from `BRAND_PALETTE` in
 *   `lib/brand-guide.ts` (see `EMAIL_COLORS`), and every text/background
 *   combination is one of `BRAND_TEXT_PAIRS`. Every user value is escaped.
 * - `renderEmailText` builds the matching plain text.
 * Both end at "Thanks," because the sending app adds its live signature once.
 * Nothing here stores or sends anything.
 */

import { BRAND_PALETTE } from "./brand-guide.ts";

/** Looks up a palette color by its BRAND.md name, failing loudly if the palette is renamed. */
function paletteHex(name: string): string {
  const color = BRAND_PALETTE.find((entry) => entry.name === name);
  if (!color) throw new Error(`Brand palette has no color named ${name}`);
  return color.hex;
}

/**
 * The email's colors, by role, all taken from `BRAND_PALETTE` so a palette
 * change in `lib/brand-guide.ts` reaches the email. Text pairs used:
 * `text` on `surface`, `accent` on `surface`, `onDark` on `header`,
 * `eyebrow` on `header`, and `onDark` on `accent` (the folder button).
 * The divider dots are decorative and hidden from assistive technology.
 */
export const EMAIL_COLORS = {
  canvas: paletteHex("Forest green"),
  header: paletteHex("Deep green-black"),
  eyebrow: paletteHex("Off-white"),
  onDark: paletteHex("White"),
  surface: paletteHex("White"),
  text: paletteHex("Deep green-black"),
  accent: paletteHex("Forest green"),
  divider: paletteHex("Forest green"),
} as const;

/** Resolves the email palette while preserving the built-in correspondence colors by default. */
export function emailColors(palette?: Partial<Record<keyof typeof EMAIL_COLORS, string>>) {
  return { ...EMAIL_COLORS, ...palette };
}

/** Where the first template came from, shown on the page so the owner can trace it. */
export const WHAT_I_NEED_SOURCE = {
  name: "What I need from you",
  capture: "Gmail draft “✔ What I need from you - Update”, captured December 6, 2026, 4:22 PM Eastern",
  captureFile: "GemsForge Templates/Emails/Captured_What_I_Need_From_You_06Dec2026.md",
  generatorFile: "GemsForge Templates/scripts/GemsForge_Email_Template_Generator.html",
} as const;

/** Every field the owner fills. Checklist fields hold one `Label | explanation` per line. */
export interface EmailFields {
  subject: string;
  firstName: string;
  project: string;
  milestone: string;
  needed: string;
  review: string;
  includeFolder: boolean;
  folderUrl: string;
  files: string;
  uploadFolder: string;
  nextTasks: string;
  dueDate: string;
  requiredItem: string;
  includeSecurity: boolean;
}

/**
 * Starting values: the saved draft's subject and its four plus two example
 * checklist rows. The rows are prompts for the owner to replace, not client
 * copy: `validateEmailFields` blocks export while any of them is left as is.
 */
export const DEFAULT_EMAIL_FIELDS: EmailFields = {
  subject: "What I need from you",
  firstName: "",
  project: "",
  milestone: "",
  needed: [
    "Agreement or approval | What to review or sign, and how to return it",
    "Information or decision | The exact answer or choice you need",
    "Access or link | Service invitation or link needed; never ask for a password",
    "Other action | What to do and by when",
  ].join("\n"),
  review: [
    "Guide, draft, or attachment | What to check and how to send feedback",
    "Test or confirmation | What to try and what result to report",
  ].join("\n"),
  includeFolder: true,
  folderUrl: "",
  files: "",
  uploadFolder: "",
  nextTasks: "",
  dueDate: "",
  requiredItem: "",
  includeSecurity: true,
};

/**
 * The example checklist rows from `DEFAULT_EMAIL_FIELDS`, compared after
 * trimming and collapsing spaces. A line that still matches one was never
 * edited, so it would send the template's instructions to the client.
 */
const EXAMPLE_ROWS = new Set(
  [DEFAULT_EMAIL_FIELDS.needed, DEFAULT_EMAIL_FIELDS.review].flatMap((value) => lines(value)).map(normalizeRow),
);

/** Lowercases a checklist line and collapses its spaces, so spacing edits alone do not count as a change. */
function normalizeRow(line: string): string {
  return line.toLowerCase().replace(/\s+/g, " ").replace(/\s*\|\s*/g, " | ").trim();
}

/** Human labels used in validation messages and the form. */
export const EMAIL_FIELD_LABELS: Record<keyof EmailFields, string> = {
  subject: "Subject and headline",
  firstName: "Client first name",
  project: "Project",
  milestone: "Next milestone",
  needed: "Needed before I can continue",
  review: "Please review",
  includeFolder: "Include the project folder",
  folderUrl: "Project folder URL",
  files: "Files already in the folder",
  uploadFolder: "Where to upload new materials",
  nextTasks: "What I'm handling next",
  dueDate: "Requested by",
  requiredItem: "Item that unlocks the next step",
  includeSecurity: "Include the security note",
};

/** One field problem; `field` matches an `EmailFields` key so the form can point at it. */
export interface EmailFieldError {
  field: keyof EmailFields;
  message: string;
}

/** Longest value accepted for single-line fields; keeps the headline and rows readable. */
export const EMAIL_TEXT_LIMIT = 160;

/**
 * Limits for the multi-line fields (`needed`, `review`, `nextTasks`): total
 * characters and non-empty lines. They keep one email to a scannable request
 * and stop a pasted document from becoming the message.
 */
export const EMAIL_LIST_CHAR_LIMIT = 1200;
/** Most non-empty lines (checklist rows or tasks) one multi-line field may hold. */
export const EMAIL_LIST_LINE_LIMIT = 12;

/** Splits a multi-line field into trimmed, non-empty lines. */
export function lines(value: string): string[] {
  return value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

/** Splits a checklist line at its first `|` into a bold label and an optional explanation. */
export function checklistRow(line: string): { label: string; detail: string } {
  const index = line.indexOf("|");
  return index < 0 ? { label: line.trim(), detail: "" } : { label: line.slice(0, index).trim(), detail: line.slice(index + 1).trim() };
}

/**
 * Returns the folder URL when it is a usable `https://` address, otherwise
 * null. Quotes, spaces, backslashes, and credentials are refused so the link
 * cannot break out of its attribute or hide a different destination.
 */
export function safeHttpsUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed || /[\s"'`<>\\]/.test(trimmed)) return null;
  try {
    const url = new URL(trimmed);
    return url.protocol === "https:" && url.hostname && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * Lists everything that must be fixed before copy or export: required fields,
 * over-long single-line text, multi-line fields over `EMAIL_LIST_CHAR_LIMIT`
 * characters or `EMAIL_LIST_LINE_LIMIT` lines, at least one checklist row, no
 * unedited example row, and a valid folder link with its details when the
 * folder section is on.
 */
export function validateEmailFields(fields: EmailFields): EmailFieldError[] {
  const errors: EmailFieldError[] = [];
  const required: (keyof EmailFields)[] = ["subject", "firstName", "project", "milestone", "dueDate", "requiredItem"];
  if (fields.includeFolder) required.push("files", "uploadFolder");
  for (const field of required) {
    if (!String(fields[field]).trim()) errors.push({ field, message: `${EMAIL_FIELD_LABELS[field]} is required.` });
  }
  for (const field of ["subject", "firstName", "project", "milestone", "files", "uploadFolder", "dueDate", "requiredItem"] as const) {
    if (fields[field].trim().length > EMAIL_TEXT_LIMIT) errors.push({ field, message: `${EMAIL_FIELD_LABELS[field]} must be ${EMAIL_TEXT_LIMIT} characters or fewer.` });
  }
  for (const field of ["needed", "review", "nextTasks"] as const) {
    if (fields[field].trim().length > EMAIL_LIST_CHAR_LIMIT) errors.push({ field, message: `${EMAIL_FIELD_LABELS[field]} must be ${EMAIL_LIST_CHAR_LIMIT} characters or fewer.` });
    if (lines(fields[field]).length > EMAIL_LIST_LINE_LIMIT) errors.push({ field, message: `${EMAIL_FIELD_LABELS[field]} can have at most ${EMAIL_LIST_LINE_LIMIT} lines.` });
  }
  if (!lines(fields.needed).length && !lines(fields.review).length) {
    errors.push({ field: "needed", message: "Add at least one checklist item under Needed or Please review." });
  }
  for (const field of ["needed", "review"] as const) {
    if (lines(fields[field]).some((line) => !checklistRow(line).label)) errors.push({ field, message: `${EMAIL_FIELD_LABELS[field]}: every line needs a label before the |.` });
    const examples = lines(fields[field]).filter((line) => EXAMPLE_ROWS.has(normalizeRow(line))).length;
    if (examples) {
      errors.push({ field, message: `${EMAIL_FIELD_LABELS[field]}: replace or delete the ${examples === 1 ? "example row" : `${examples} example rows`} before sending.` });
    }
  }
  if (fields.includeFolder && !safeHttpsUrl(fields.folderUrl)) {
    errors.push({ field: "folderUrl", message: "Project folder URL must be a full https:// link, or turn off the folder section." });
  }
  return errors;
}

/** Escapes text for HTML element content and double-quoted attributes. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] as string);
}

/** Shows a bracketed hint in the live preview while a field is empty; export is blocked until it is filled. */
const shown = (value: string, hint: string) => escapeHtml(value.trim() || `[${hint}]`);
const plainShown = (value: string, hint: string) => value.trim() || `[${hint}]`;

const SECURITY_NOTE = "For your security, please don’t email passwords, Social Security numbers, or sensitive client documents. If I need account access, I’ll ask you to invite me through that service.";
const sectionLabel = (colors: ReturnType<typeof emailColors>) => `margin:0 0 6px;font:700 10px Verdana,Geneva,sans-serif;letter-spacing:1.5px;text-transform:uppercase;color:${colors.accent}`;

/** Checklist rows as Gmail-safe table rows with an empty checkbox glyph. */
function checklistHtml(value: string, colors: ReturnType<typeof emailColors>) {
  return lines(value).map((line) => {
    const { label, detail } = checklistRow(line);
    return `<tr><td width="22" valign="top" style="padding:0 5px 7px 0;color:${colors.accent};font-size:16px;line-height:1.3">☐</td><td style="padding:0 0 7px"><strong>${escapeHtml(label)}</strong>${detail ? ` — ${escapeHtml(detail)}` : ""}</td></tr>`;
  }).join("");
}

/**
 * The email as a complete HTML document: green canvas, deep green-black
 * header with the subject as its only headline, white card, and body text.
 * The folder button appears only with a valid https link. No signature.
 */
export function renderEmailHtml(fields: EmailFields, palette?: Partial<Record<keyof typeof EMAIL_COLORS, string>>): string {
  const colors = emailColors(palette);
  const SECTION_LABEL = sectionLabel(colors);
  const folderUrl = fields.includeFolder ? safeHttpsUrl(fields.folderUrl) : null;
  const table = (rows: string) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="font:13px/1.5 Verdana,Geneva,sans-serif;color:${colors.text}">${rows}</table>`;
  const needed = checklistHtml(fields.needed, colors);
  const review = checklistHtml(fields.review, colors);
  const tasks = lines(fields.nextTasks).map((task) => `<li style="margin:0 0 4px">${escapeHtml(task)}</li>`).join("");
  const folderButton = folderUrl
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:16px 0 12px"><tr><td bgcolor="${colors.accent}" style="background:${colors.accent};border-radius:3px"><a href="${escapeHtml(folderUrl)}" style="display:inline-block;padding:11px 18px;border:1px solid ${colors.accent};border-radius:3px;font:700 11px Verdana,Geneva,sans-serif;letter-spacing:.5px;text-transform:uppercase;color:${colors.onDark};text-decoration:none">Review your project folder&nbsp; →</a></td></tr></table>`
    : "";
  const folder = fields.includeFolder
    ? `${folderButton}<p style="margin:0 0 12px">The folder includes ${shown(fields.files, "FILES")}. Please leave existing files in place and upload new materials to ${shown(fields.uploadFolder, "FOLDER")}.</p>`
    : "";
  const body = [
    `<p style="margin:0 0 12px">Hi ${shown(fields.firstName, "FIRST NAME")},</p>`,
    `<p style="margin:0 0 14px">Thanks for talking with me about ${shown(fields.project, "PROJECT")}. Please work through the items below so I can move ahead with ${shown(fields.milestone, "NEXT MILESTONE")}. If anything is unclear or you run into an access issue, just reply and let me know.</p>`,
    needed ? `<p style="${SECTION_LABEL}">Needed before I can continue</p>${table(needed)}` : "",
    review ? `<p style="${SECTION_LABEL.replace("margin:0 0 6px", "margin:14px 0 6px")}">Please review</p>${table(review)}` : "",
    folder,
    tasks ? `<p style="${SECTION_LABEL.replace("margin:0 0 6px", "margin:0 0 5px")}">What I’m handling next</p><ul style="margin:0 0 12px;padding-left:20px">${tasks}</ul>` : "",
    `<p style="margin:0 0 12px">Please send the items marked above by <strong>${shown(fields.dueDate, "DATE")}</strong>. Once I have ${shown(fields.requiredItem, "REQUIRED ITEM")}, I’ll move ahead with ${shown(fields.milestone, "NEXT MILESTONE")}.</p>`,
    fields.includeSecurity ? `<p style="margin:0 0 12px">${SECURITY_NOTE}</p>` : "",
    `<p style="margin:0">Thanks,</p>`,
  ].join("");
  const subject = shown(fields.subject, "SUBJECT");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${subject}</title></head><body style="margin:0;padding:0;background:${colors.canvas}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${colors.canvas}" style="width:100%;background:${colors.canvas}"><tr><td align="center" style="padding:18px 10px;font:13px/1.55 Verdana,Geneva,sans-serif;color:${colors.text}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:720px;background:${colors.surface}"><tr><td bgcolor="${colors.header}" style="background:${colors.header};padding:18px 22px 20px"><p style="margin:0 0 8px;font:700 10px Verdana,Geneva,sans-serif;letter-spacing:1.8px;text-transform:uppercase;color:${colors.eyebrow}">GemsForge · Client correspondence</p><h1 style="margin:0;font:400 26px/1.25 Georgia,serif;color:${colors.onDark}">${subject}</h1></td></tr><tr><td aria-hidden="true" bgcolor="${colors.surface}" style="background:${colors.surface};padding:4px 18px 5px;font:8px/10px Verdana,Geneva,sans-serif;letter-spacing:5px;color:${colors.divider};white-space:nowrap;overflow:hidden">● ● ● ● ● ● ● ● ● ● ● ● ● ● ● ● ● ● ● ● ● ● ● ● ● ● ● ● ● ● ● ●</td></tr><tr><td style="padding:18px 22px 22px;font:13px/1.55 Verdana,Geneva,sans-serif;color:${colors.text}">${body}</td></tr></table></td></tr></table></body></html>`;
}

/** The same message as plain text, with the subject on the first line and ☐ checklist rows. */
export function renderEmailText(fields: EmailFields): string {
  const list = (value: string) => lines(value).map((line) => {
    const { label, detail } = checklistRow(line);
    return `☐ ${label}${detail ? ` — ${detail}` : ""}`;
  }).join("\n");
  const parts = [
    plainShown(fields.subject, "SUBJECT"),
    `Hi ${plainShown(fields.firstName, "FIRST NAME")},`,
    `Thanks for talking with me about ${plainShown(fields.project, "PROJECT")}. Please work through the items below so I can move ahead with ${plainShown(fields.milestone, "NEXT MILESTONE")}. If anything is unclear or you run into an access issue, just reply and let me know.`,
  ];
  if (lines(fields.needed).length) parts.push(`Needed before I can continue\n${list(fields.needed)}`);
  if (lines(fields.review).length) parts.push(`Please review\n${list(fields.review)}`);
  if (fields.includeFolder) {
    parts.push(`Review your project folder: ${safeHttpsUrl(fields.folderUrl) ?? "[FOLDER URL]"}\nThe folder includes ${plainShown(fields.files, "FILES")}. Please leave existing files in place and upload new materials to ${plainShown(fields.uploadFolder, "FOLDER")}.`);
  }
  if (lines(fields.nextTasks).length) parts.push(`What I’m handling next\n${lines(fields.nextTasks).map((task) => `• ${task}`).join("\n")}`);
  parts.push(`Please send the items marked above by ${plainShown(fields.dueDate, "DATE")}. Once I have ${plainShown(fields.requiredItem, "REQUIRED ITEM")}, I’ll move ahead with ${plainShown(fields.milestone, "NEXT MILESTONE")}.`);
  if (fields.includeSecurity) parts.push(SECURITY_NOTE);
  parts.push("Thanks,");
  return parts.join("\n\n");
}

/** A file name for the downloaded HTML, built from the project so exports are easy to find. */
export function exportFileName(fields: EmailFields): string {
  const slug = fields.project.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  return `GemsForge_What_I_Need_From_You${slug ? `_${slug}` : ""}.html`;
}
