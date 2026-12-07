/**
 * Read-only status lines for the studio home's tool cards, derived from the
 * existing owner APIs (`GET /api/media?admin=1` and `GET /api/knowledge`).
 * Pure functions so the wording and counting rules are unit tested; the
 * browser fetch lives in `hooks/use-studio-stats.ts`.
 */

/** The fields of an attachment record the studio home needs. */
export interface AttachmentSummaryInput { published: boolean }

/** The fields of a wiki reference the studio home needs; records saved before publishing existed have no flag and are live. */
export interface ReferenceSummaryInput { published?: boolean }

/** Status line per tool id; a tool without a line shows none. */
export type StudioStats = Partial<Record<"project-assets" | "wiki-uploader" | "dev-wiki", string>>;

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/**
 * Builds the card status lines. `null` input means that API could not be read,
 * so its cards show nothing rather than a misleading zero.
 */
export function summarizeStudioStats(
  attachments: readonly AttachmentSummaryInput[] | null,
  references: readonly ReferenceSummaryInput[] | null,
): StudioStats {
  const stats: StudioStats = {};
  if (attachments) {
    const drafts = attachments.filter((item) => !item.published).length;
    const live = attachments.length - drafts;
    stats["project-assets"] = drafts
      ? `${plural(drafts, "draft", "drafts")} waiting to publish · ${live} live`
      : `${plural(live, "attachment", "attachments")} live, no drafts waiting`;
  }
  if (references) {
    const drafts = references.filter((item) => item.published === false).length;
    const live = references.length - drafts;
    stats["wiki-uploader"] = drafts
      ? `${plural(drafts, "draft reference", "draft references")} waiting to publish`
      : "No draft references waiting";
    stats["dev-wiki"] = `${plural(live, "published reference", "published references")}`;
  }
  return stats;
}
