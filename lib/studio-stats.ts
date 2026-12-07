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

/** One item in the studio home's "Needs your attention" list. */
export interface StudioNextAction {
  /** Stable key for the item. */
  id: "publish-assets" | "publish-references";
  /** How many records are waiting. */
  count: number;
  /** What is waiting, such as "2 project asset drafts". */
  title: string;
  /** What happens if it stays waiting. */
  detail: string;
  /** Verb-led button text that names the destination. */
  actionLabel: string;
  /** Owner-gated destination where the owner can act. */
  href: string;
}

/**
 * What the studio home's attention list shows:
 * - `unavailable`: neither owner API could be read, so the home says so instead of "all clear".
 * - `ready`: `items` holds only work that is actually waiting, largest count first; an empty
 *   list means nothing is waiting. `partial` is true when one of the two APIs could not be read.
 */
export type StudioNextActions =
  | { status: "unavailable" }
  | { status: "ready"; items: StudioNextAction[]; partial: boolean };

/**
 * Turns the owner API lists into the attention list. Unpublished project
 * assets and unpublished wiki references are the two kinds of work that sit
 * invisible to visitors until the owner acts, so they are the only items.
 */
export function studioNextActions(
  attachments: readonly AttachmentSummaryInput[] | null,
  references: readonly ReferenceSummaryInput[] | null,
  paths: { assets: string; wikiUploader: string },
): StudioNextActions {
  if (!attachments && !references) return { status: "unavailable" };
  const items: StudioNextAction[] = [];
  const assetDrafts = attachments?.filter((item) => !item.published).length ?? 0;
  if (assetDrafts) {
    items.push({
      id: "publish-assets",
      count: assetDrafts,
      title: plural(assetDrafts, "project asset draft", "project asset drafts"),
      detail: "Uploaded but not live. Visitors can't see them until you publish.",
      actionLabel: "Review and publish assets",
      href: paths.assets,
    });
  }
  const referenceDrafts = references?.filter((item) => item.published === false).length ?? 0;
  if (referenceDrafts) {
    items.push({
      id: "publish-references",
      count: referenceDrafts,
      title: plural(referenceDrafts, "draft wiki reference", "draft wiki references"),
      detail: "Saved but hidden from the Developer Wiki until you publish.",
      actionLabel: "Review and publish references",
      href: paths.wikiUploader,
    });
  }
  items.sort((a, b) => b.count - a.count);
  return { status: "ready", items, partial: !attachments || !references };
}
