import type { ContentAudit } from "./content-audit.ts";
/**
 * Editable text for the site pages (#257): shared by the build, the owner API
 * (`lib/page-content-server.ts`), the Worker, and the Site content editor.
 *
 * At build time `renderSitePages` (scripts/render-case-studies.mjs) finds the
 * strings in each `content/pages/` object that render as plain text or
 * attribute values, and replaces each with a sentinel such as `\uE0003\uE001`
 * in a copy of the built page: the page's *template*. A template plus each
 * field's text gives back the page; with every field at its default it is
 * byte-identical to the built page, which the build checks.
 *
 * Lists of plain text (heading lines, pills, tags, bullets) and of simple
 * text cards (capabilities, impact figures) are also editable as lists (#258):
 * items can be added, removed, and reordered. The build records each list as
 * a repeatable pattern (`PageList`) and leaves one list placeholder in the
 * template where the items go.
 *
 * Sets of built cards (the project cards on the Projects page) can be
 * reordered and hidden (#258): the build cuts each card out of the template
 * into a `PageCardSet` and leaves one card-set placeholder where they go.
 *
 * Only text is editable. Links, images, ids, and other structure stay in code,
 * and strings that use inline formatting (bold, links) are left out by the build.
 *
 * This module has no imports so the build script, Worker, and browser can all
 * load it.
 */

/** Owner-only API base path; see lib/page-content-server.ts for the routes. */
export const PAGE_CONTENT_API = "/api/site-content/pages";

/**
 * Private-use characters that page text may never contain (validation refuses
 * them), so placeholders never collide with content:
 * - `\uE000N\uE001`: text field N.
 * - `\uE002N\uE003`: list N, where its items go.
 * - `\uE004KEY\uE005`: inside a list pattern, the current item's text (KEY is
 *   the item's sub-field, or empty for a list of plain strings).
 * - `\uE006N\uE007`: card set N, where its cards go.
 */
const TOKEN_PATTERN = /\uE000(\d+)\uE001|\uE002(\d+)\uE003|\uE004([^\uE005]*)\uE005|\uE006(\d+)\uE007|\uE008(\d+)\uE009|\uE00A(\d+)\uE00B|\uE00C(\d+)\uE00D|\uE00E(\d+):(\d+)\uE00F/g;
/** Any placeholder character; refused in page text. */
const PLACEHOLDER_CHARS = /[\uE000-\uE01F]/;

/** The placeholder for field `index` in a template. */
export function sentinel(index: number): string {
  return `\uE000${index}\uE001`;
}

/** The placeholder for list `index` in a template. */
export function listSentinel(index: number): string {
  return `\uE002${index}\uE003`;
}

/** Inside a list pattern, the placeholder for the item's `sub` field ("" for a plain string list). */
export function itemSentinel(sub: string): string {
  return `\uE004${sub}\uE005`;
}

/** The placeholder for card set `index` in a template. */
export function cardSetSentinel(index: number): string {
  return `\uE006${index}\uE007`;
}

/**
 * The placeholder for image `index` where choosing an image replaces other
 * markup (a drawing): the whole region is `PageImage.filled` or `.empty`.
 */
export function imageSentinel(index: number): string {
  return `\uE008${index}\uE009`;
}

/** The placeholder for image `index`'s address, always the whole value of an `<img src>`. */
export function imageSrcSentinel(index: number): string {
  return `\uE00A${index}\uE00B`;
}

/** The placeholder for image `index`'s alt text. */
export function imageAltSentinel(index: number): string {
  return `\uE00C${index}\uE00D`;
}

/** The placeholder for section set `index`'s region `region` (e.g. the navigation links, then the sections themselves). */
export function sectionSentinel(index: number, region: number): string {
  return `\uE00E${index}:${region}\uE00F`;
}

/**
 * Escapes text the way React does for both text and attribute values, so a
 * default filled into a template reproduces the rendered page exactly.
 */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#x27;" })[char] as string);
}

/** One editable string on a page. */
export interface PageField {
  /** Path into the page's content object, e.g. `hero.heading.1`. Stored edits are keyed by it. */
  key: string;
  /** Section heading the editor groups the field under, e.g. `Hero`. */
  group: string;
  /** Field label within its group, e.g. `Heading · line 2`. */
  label: string;
  /** The built-in text from the content file. */
  default: string;
}

/** One list item: plain text, or a card of named text fields such as `{ title, text }`. */
export type PageListItem = string | Record<string, string>;

/**
 * A list whose items can be added, removed, and reordered (#258). With n items
 * it renders as `empty` (n = 0) or `head` + `each` × (n − 1) + `tail`, where
 * `head` holds the first item and `each` one more; item text goes where
 * `itemSentinel(sub)` appears. The parts may also hold text-field placeholders
 * (for example a list's screen reader label). Built by `renderSitePages`.
 */
export interface PageList {
  /** Path of the array in the page's content object, e.g. `featured.chips`. */
  key: string;
  group: string;
  label: string;
  /** Item sub-fields in display order, or `[""]` for a list of plain strings. */
  itemKeys: string[];
  /** Built-in items from the content file. */
  default: PageListItem[];
  empty: string;
  head: string;
  each: string;
  tail: string;
}

/** One built card that can be moved or hidden, e.g. a project card. */
export interface PageCard {
  /** Stable id stored in arrangements, e.g. the project slug. */
  id: string;
  /** Name the editor shows, e.g. the project title. */
  name: string;
  /** The card's finished markup, exactly as built. Never edited; only placed or left out. */
  html: string;
}

/**
 * A run of built cards whose order and visibility the owner controls (#258).
 * A hidden card is left out of the page; whatever it links to stays online.
 * Built by scripts/prepare-pages.mjs.
 */
export interface PageCardSet {
  /** Key the arrangement is stored under, e.g. `cardOrder`. */
  key: string;
  group: string;
  label: string;
  /** Every card, in built-in order. */
  cards: PageCard[];
}

/**
 * How a card set is arranged: every card id in display order, and the ids
 * that are hidden. Hidden cards keep their place in `order`, so showing one
 * again puts it back where it was.
 */
export interface PageCardArrangement {
  order: string[];
  hidden: string[];
}

/** An editable page as the editor lists it. */
export interface EditablePage {
  /** Route of the page whose content is edited, e.g. `/about/`. */
  route: string;
  /** Short name for the page picker. */
  name: string;
  fields: PageField[];
  /** Editable lists, in list-placeholder order. */
  lists: PageList[];
  /** Arrangeable card sets, in card-set-placeholder order; left out on pages with none. */
  cardSets?: PageCardSet[];
  /** Replaceable images, in image-placeholder order; only pages created from a layout have any. */
  images?: PageImage[];
  /** Sets of whole sections that can be shown, hidden, and reordered, in placeholder order; only layouts have any. */
  sectionSets?: PageSectionSet[];
}

/** The parts of a page that filling and validation need. */
export type PageShape = Pick<EditablePage, "fields" | "lists" | "cardSets" | "images" | "sectionSets">;

/**
 * One whole section of a created page (#258), e.g. a case study section with
 * its navigation link, heading, and paragraphs. Its text stays ordinary fields
 * and lists (keys starting with `prefix`), so it is edited like any other text
 * and kept while the section is hidden.
 */
export interface PageSection {
  /** Stable id stored in arrangements; also the section's anchor on the page. */
  id: string;
  /** Built-in name, used when `nameField` has no text. */
  name: string;
  /** Key of the field whose current text names the section in the editor (its navigation label). */
  nameField?: string;
  /** Key prefix of the section's own fields and lists, e.g. `sections.4.`. */
  prefix: string;
  /** The section's template in each of the set's regions, holding ordinary placeholders. */
  parts: string[];
}

/**
 * The sections of a created page that the owner can show, hide, and reorder
 * (#258). A layout ships a fixed number of them, some hidden until wanted
 * (`hiddenByDefault`), so "adding a section" shows a spare one and "removing"
 * hides it with its text kept. Arranged and stored exactly like a card set
 * (`PageCardArrangement` under `key`). Built by scripts/render-case-studies.mjs.
 */
export interface PageSectionSet {
  key: string;
  group: string;
  label: string;
  /** Every section, in built-in order (named `cards` so the arrangement helpers serve both). */
  cards: PageSection[];
  /** Ids of the spare sections, hidden until the owner shows them. */
  hiddenByDefault: string[];
  /** Word for one of these in messages and the editor, e.g. "section" or "card". */
  noun: string;
}

/** What the arrangement helpers need: a card set, or a section set. */
export interface Arrangeable {
  key: string;
  group: string;
  label: string;
  cards: { id: string; name: string }[];
  hiddenByDefault?: string[];
  noun?: string;
}

/** An image as stored for a page: its address and the text read in its place. */
export interface PageImageValue {
  /** The layout's own image, or a media library image (`/api/media/<id>`). Never any other address. */
  src: string;
  alt: string;
}

/**
 * An image on a created page that the owner can replace with one from the
 * media library (#258). Built by scripts/render-case-studies.mjs from the
 * layout's `images` in `PAGE_LAYOUTS`.
 */
export interface PageImage {
  /** Key the chosen image is stored under, e.g. `project.image`. */
  key: string;
  group: string;
  label: string;
  /** What the layout shows until an image is chosen; null where it shows a drawing instead of an image. */
  default: PageImageValue | null;
  /**
   * Set where choosing an image replaces other markup: the region with an
   * image (holding this image's address and alt placeholders) and without.
   */
  filled?: string;
  empty?: string;
}

/** Matches a media library image address; the same shape as `MEDIA_IMAGE_PATTERN` in lib/homepage-content.ts. */
export const PAGE_MEDIA_IMAGE_PATTERN = /^\/api\/media\/[a-f0-9-]{36}$/;
/** Longest alt text for a page image; the media library's own limit. */
export const PAGE_IMAGE_ALT_MAX = 500;
/** Marks an `<img>` the editor can swap in place; added only in the owner's edit preview. */
export const IMAGE_ATTRIBUTE = "data-page-image";

/**
 * A layout new pages can be made from in Studio (#258): a page template built
 * from `PAGE_LAYOUTS` (components/pages/index.ts) whose every string is a
 * field or list item with prompt text as its default.
 */
export interface PageLayout {
  /** Name shown in the "New page" form. */
  name: string;
  /** Stand-in route in `template`; replaced by the new page's route with `layoutTemplate`. */
  route: string;
  template: string;
  fields: PageField[];
  lists: PageList[];
  /** Whole sections a page of this layout can show, hide, and reorder. */
  sectionSets?: PageSectionSet[];
  /** Images a page of this layout can replace from the media library. */
  images?: PageImage[];
  /** Set when published pages of this layout get a card on an index page. */
  card?: PageLayoutCard;
  /** A choice made once when a page is created, e.g. a case study's focus. */
  choice?: PageLayoutChoice;
}

/** Where and from which fields a layout's published pages get their index card. */
export interface PageLayoutCard {
  /** Route of the index page: `/work/` or `/portfolio/projects/`. */
  index: string;
  /** Field keys the card's text is read from. */
  fields: { meta: string; title: string; text: string; tags: string };
  /** Image shown on an image card (the Projects page) when the page has not chosen one. */
  image?: string;
  /** Key of the page image (`PageLayout.images`) the card shows once one is chosen. */
  imageSlot?: string;
}

/** A choice the "New page" form asks for; the picked option's value is stored with the page. */
export interface PageLayoutChoice {
  key: string;
  label: string;
  /** Option value to its visible label. */
  options: Record<string, string>;
}

/** Generated by scripts/prepare-pages.mjs into lib/page-templates.json. */
export interface PageTemplates {
  /** Editable pages in display order. */
  pages: EditablePage[];
  /**
   * Template per served route. `page` names the editable page whose text fills it;
   * the `/portfolio/` alias uses the homepage's text.
   */
  routes: Record<string, { page: string; template: string }>;
  /** Layouts for Studio-created pages, by layout id. */
  layouts: Record<string, PageLayout>;
  /** Every route the build serves or redirects; a created page may not use one. */
  builtRoutes: string[];
  /** First path segments a top-level created page may not use (app routes, API, static folders). */
  reservedSegments: string[];
}

/** Lowercase letters, digits, and single hyphens: the last part of a created page's address. */
export const PAGE_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const PAGE_SLUG_MAX = 60;
export const PAGE_NAME_MAX = 80;

/** Where a layout's pages live, e.g. `/work/` for a layout built at `/work/<stand-in>/`. */
export function layoutPrefix(layout: PageLayout): string {
  return layout.route.replace(/[^/]+\/$/, "");
}

/**
 * A layout's template for a page at `route`: the stand-in route replaced
 * everywhere (canonical link, social tags, navigation). `route` must be the
 * layout's prefix plus a `PAGE_SLUG_PATTERN` slug, which is safe to place in
 * HTML and URLs as it is.
 */
export function layoutTemplate(layout: PageLayout, route: string): string {
  return layout.template.replaceAll(layout.route, route);
}

/** Edited values keyed by field, list, or card-set key; anything left out shows its default. */
export type PageValues = Record<string, string | PageListItem[] | PageCardArrangement | PageImageValue>;

/** A saved private draft of one page's text. */
export interface PageDraft extends ContentAudit {
  values: PageValues;
  savedAt: string;
}

/** One published version of a page's text. */
export interface PageVersion extends ContentAudit {
  versionId: string;
  publishedAt: string;
  values: PageValues;
  /** Version this one republished, when it came from a restore. */
  restoredFrom?: string;
}

/** A validation problem tied to one field key. */
export interface PageFieldError {
  field: string;
  message: string;
}

/** Longest text one field may hold. Meta descriptions are the longest defaults today. */
export const PAGE_TEXT_MAX = 600;

/** Most items one list may hold. */
export const PAGE_LIST_MAX = 24;

/** Attribute that marks an editable text run in the edit-mode preview. */
export const EDITABLE_ATTRIBUTE = "data-page-field";
/** On a list item's text run in the edit-mode preview: the item's position and sub-field. */
export const ITEM_ATTRIBUTE = "data-page-item";
export const SUB_ATTRIBUTE = "data-page-sub";
/** Comments around each list in the edit-mode preview, so the editor can redraw it in place. */
export const listStartComment = (key: string) => `page-list:${key}`;
export const listEndComment = (key: string) => `/page-list:${key}`;

/** Elements whose content is raw text: markup placed inside them would show as text or break them. */
const RAW_TEXT_OPEN = /<(title|script|style|textarea)\b/gi;
const RAW_TEXT_CLOSE = /<\/(title|script|style|textarea)\s*>/gi;

/** Index just past the last match of `pattern` in `text`, or -1. */
function lastMatchEnd(text: string, pattern: RegExp): number {
  let end = -1;
  for (const match of text.matchAll(pattern)) end = match.index + match[0].length;
  return end;
}

/** Whether filling is inside a tag or a raw-text element; markup can go only where both are false. */
interface FillContext {
  insideTag: boolean;
  insideRawText: boolean;
}

/** Updates `context` for the markup in `chunk`, which precedes the next placeholder. */
function advance(context: FillContext, chunk: string) {
  // The last `<` or `>` in the chunk decides whether a tag is still open.
  const lt = chunk.lastIndexOf("<");
  const gt = chunk.lastIndexOf(">");
  if (lt !== gt) context.insideTag = lt > gt;
  // Likewise the last raw-text element opened or closed in the chunk.
  const opened = lastMatchEnd(chunk, RAW_TEXT_OPEN);
  const closed = lastMatchEnd(chunk, RAW_TEXT_CLOSE);
  if (opened !== closed) context.insideRawText = opened > closed;
}

/** The value shown for a text field. */
export const fieldText = (field: PageField, values: PageValues) => {
  const value = values[field.key];
  return typeof value === "string" ? value : field.default;
};

/** The items shown for a list. */
export const listItems = (list: PageList, values: PageValues): PageListItem[] => {
  const value = values[list.key];
  return Array.isArray(value) ? value : list.default;
};

/** True for a value shaped like a page image (where its address points is not checked). */
export function isImageValue(value: unknown): value is PageImageValue {
  const candidate = value as PageImageValue | null;
  return typeof candidate === "object" && candidate !== null && !Array.isArray(candidate) && typeof candidate.src === "string" && typeof candidate.alt === "string";
}

/** The image shown for an image slot: the chosen one, otherwise the layout's own (null where that is a drawing). */
export function imageValue(image: PageImage, values: PageValues): PageImageValue | null {
  const value = values[image.key];
  return isImageValue(value) && value.src ? value : image.default;
}

/** True when two image choices show the same image with the same alt text. */
export function sameImage(a: PageImageValue | null, b: PageImageValue | null): boolean {
  return a?.src === b?.src && a?.alt === b?.alt;
}

/** True for a value shaped like a card arrangement (its ids are not checked). */
function isArrangement(value: unknown): value is PageCardArrangement {
  const candidate = value as PageCardArrangement | null;
  const ids = (list: unknown) => Array.isArray(list) && list.every((id) => typeof id === "string");
  return typeof candidate === "object" && candidate !== null && !Array.isArray(candidate) && ids(candidate.order) && ids(candidate.hidden);
}

/**
 * The arrangement used for a card set or section set: the stored one fitted
 * to today's cards, or the built-in order with only the set's spares
 * (`hiddenByDefault`) hidden. Fitting is forgiving, because the cards come
 * from code and change between releases: ids that no longer exist are
 * dropped, and cards added since (missing from `order`) go at the end, shown
 * unless they are spares.
 */
export function cardArrangement(set: Arrangeable, values: PageValues): PageCardArrangement {
  const ids = set.cards.map((card) => card.id);
  const spare = set.hiddenByDefault ?? [];
  const value = values[set.key];
  if (!isArrangement(value)) return { order: ids, hidden: ids.filter((id) => spare.includes(id)) };
  const order = [...new Set(value.order)].filter((id) => ids.includes(id));
  const complete = [...order, ...ids.filter((id) => !order.includes(id))];
  return { order: complete, hidden: complete.filter((id) => value.hidden.includes(id) || (!order.includes(id) && spare.includes(id))) };
}

/** Ids of the cards a card set shows, in display order. */
export function shownCardIds(set: Arrangeable, values: PageValues): string[] {
  const { order, hidden } = cardArrangement(set, values);
  return order.filter((id) => !hidden.includes(id));
}

/**
 * The markup for the cards with `ids`, in that order. The editor uses it to
 * redraw a card set in place after a card is moved, hidden, or shown.
 */
export function cardsHtml(set: PageCardSet, ids: readonly string[]): string {
  const byId = new Map(set.cards.map((card) => [card.id, card.html]));
  return ids.map((id) => byId.get(id) ?? "").join("");
}

/** One item's sub-field text (`sub` is "" for a plain string list). */
export const itemText = (item: PageListItem, sub: string) => (typeof item === "string" ? item : item[sub] ?? "");

interface FillScope {
  page: PageShape;
  values: PageValues;
  editing: boolean;
  /** Set while filling a list pattern: the list, item position, and item. */
  item?: { list: PageList; index: number; value: PageListItem };
}

/**
 * Fills every placeholder in `template` in one pass. The output is never
 * scanned again, so text that happens to look like markup stays text.
 */
function fillPart(template: string, context: FillContext, scope: FillScope): string {
  let last = 0;
  let out = "";
  for (const match of template.matchAll(TOKEN_PATTERN)) {
    const chunk = template.slice(last, match.index);
    advance(context, chunk);
    out += chunk;
    last = match.index + match[0].length;
    const markupAllowed = scope.editing && !context.insideTag && !context.insideRawText;
    if (match[1] !== undefined) {
      const field = scope.page.fields[Number(match[1])];
      if (!field) continue;
      const text = escapeHtml(fieldText(field, scope.values));
      out += markupAllowed ? `<span ${EDITABLE_ATTRIBUTE}="${escapeHtml(field.key)}">${text}</span>` : text;
    } else if (match[2] !== undefined) {
      const list = scope.page.lists[Number(match[2])];
      if (!list) continue;
      const region = fillList(list, listItems(list, scope.values), context, scope);
      out += markupAllowed ? `<!--${listStartComment(list.key)}-->${region}<!--${listEndComment(list.key)}-->` : region;
    } else if (match[4] !== undefined) {
      const set = scope.page.cardSets?.[Number(match[4])];
      if (!set) continue;
      // Cards are finished markup from the build, placed as they are and not scanned for placeholders.
      const cards = cardsHtml(set, shownCardIds(set, scope.values));
      out += markupAllowed ? `<!--${listStartComment(set.key)}-->${cards}<!--${listEndComment(set.key)}-->` : cards;
    } else if (match[8] !== undefined) {
      const set = scope.page.sectionSets?.[Number(match[8])];
      if (!set) continue;
      const region = Number(match[9]);
      // Each shown section's part is a template of its own, filled like the rest of the page.
      const byId = new Map(set.cards.map((section) => [section.id, section.parts[region] ?? ""]));
      const sections = shownCardIds(set, scope.values).map((id) => fillPart(byId.get(id) ?? "", context, { ...scope, item: undefined })).join("");
      const key = sectionRegionKey(set.key, region);
      out += markupAllowed ? `<!--${listStartComment(key)}-->${sections}<!--${listEndComment(key)}-->` : sections;
    } else if (match[5] !== undefined) {
      const image = scope.page.images?.[Number(match[5])];
      if (!image) continue;
      // The region holds an image or the layout's drawing; either part is filled like the rest of the page.
      const region = fillPart((imageValue(image, scope.values) ? image.filled : image.empty) ?? "", context, { ...scope, item: undefined });
      out += markupAllowed ? `<!--${listStartComment(image.key)}-->${region}<!--${listEndComment(image.key)}-->` : region;
    } else if (match[6] !== undefined || match[7] !== undefined) {
      const image = scope.page.images?.[Number(match[6] ?? match[7])];
      if (!image) continue;
      const value = imageValue(image, scope.values);
      if (match[7] !== undefined) out += escapeHtml(value?.alt ?? "");
      // The address is the whole of a quoted `src`, so in the edit preview a marker attribute can follow it.
      else out += escapeHtml(value?.src ?? "") + (scope.editing && context.insideTag ? `" ${IMAGE_ATTRIBUTE}="${escapeHtml(image.key)}` : "");
    } else if (scope.item) {
      const { list, index, value } = scope.item;
      const sub = match[3];
      const text = escapeHtml(itemText(value, sub));
      out += markupAllowed
        ? `<span ${EDITABLE_ATTRIBUTE}="${escapeHtml(list.key)}" ${ITEM_ATTRIBUTE}="${index}" ${SUB_ATTRIBUTE}="${escapeHtml(sub)}">${text}</span>`
        : text;
    }
  }
  const rest = template.slice(last);
  advance(context, rest);
  return out + rest;
}

/** A list's markup for `items`, continuing from `context`. */
function fillList(list: PageList, items: readonly PageListItem[], context: FillContext, scope: FillScope): string {
  if (!items.length) return fillPart(list.empty, context, { ...scope, item: undefined });
  let out = fillPart(list.head, context, { ...scope, item: { list, index: 0, value: items[0] } });
  for (let index = 1; index < items.length; index += 1) {
    out += fillPart(list.each, context, { ...scope, item: { list, index, value: items[index] } });
  }
  return out + fillPart(list.tail, context, { ...scope, item: undefined });
}

/**
 * Fills a template's placeholders with escaped text and lists: the edited
 * value when there is one, otherwise the default, and places each card set's
 * shown cards in order. Keys that are not fields, lists, or card sets are ignored.
 *
 * @param template Page template from lib/page-templates.json.
 * @param page The page's fields and lists, in placeholder order.
 * @param values Published or draft values keyed by field or list key.
 */
export function fillTemplate(template: string, page: PageShape, values: PageValues = {}): string {
  return fillPart(template, { insideTag: false, insideRawText: false }, { page, values, editing: false });
}

/**
 * Like `fillTemplate`, but marks what the Site content editor can edit in
 * place (#257, #258): each text run becomes
 * `<span data-page-field="KEY">…</span>` (list items also carry
 * `data-page-item` and `data-page-sub`), and each list, card set, and section-set region is wrapped
 * in `<!--page-list:KEY-->` … `<!--/page-list:KEY-->` comments. Text inside a tag
 * (attributes such as `alt`, `content`, `aria-label`) or inside a raw-text
 * element (`<title>`, `<script>`, `<style>`, `<textarea>`) is filled as plain
 * text, because markup cannot go there; the editor lists those beside the
 * page. Only the owner's preview uses this; visitors always get `fillTemplate`.
 */
export function fillTemplateForEditing(template: string, page: PageShape, values: PageValues = {}): string {
  return fillPart(template, { insideTag: false, insideRawText: false }, { page, values, editing: true });
}

/**
 * The edit-mode markup for one list with `items`, as `fillTemplateForEditing`
 * puts between the list's comments. The editor uses it to redraw a list after
 * an item is added, removed, or moved. Lists are only offered for in-place
 * editing where they sit in normal page text, so filling starts outside any tag.
 */
export function fillListForEditing(list: PageList, items: readonly PageListItem[], page: PageShape, values: PageValues): string {
  return fillList(list, items, { insideTag: false, insideRawText: false }, { page, values, editing: true });
}

/**
 * The edit-mode markup for an image that replaces other markup, as
 * `fillTemplateForEditing` puts between its comments. The editor uses it to
 * redraw the region when an image is chosen or removed.
 */
export function fillImageForEditing(image: PageImage, page: PageShape, values: PageValues): string {
  return fillPart((imageValue(image, values) ? image.filled : image.empty) ?? "", { insideTag: false, insideRawText: false }, { page, values, editing: true });
}

/** The name of a section set's region in the edit preview's comments, e.g. `sections#1`. */
export const sectionRegionKey = (key: string, region: number) => `${key}#${region}`;

/**
 * The edit-mode markup for one region of a section set, as
 * `fillTemplateForEditing` puts between its comments. The editor uses it to
 * redraw the region when a section is shown, hidden, or moved.
 */
export function fillSectionsForEditing(set: PageSectionSet, region: number, page: PageShape, values: PageValues): string {
  const byId = new Map(set.cards.map((section) => [section.id, section.parts[region] ?? ""]));
  const context = { insideTag: false, insideRawText: false };
  return shownCardIds(set, values).map((id) => fillPart(byId.get(id) ?? "", context, { page, values, editing: true })).join("");
}

/**
 * Key prefixes of the fields and lists that belong to sections currently
 * hidden, so the editor can leave their text out of its panels.
 */
export function hiddenSectionPrefixes(page: PageShape, values: PageValues): string[] {
  return (page.sectionSets ?? []).flatMap((set) => {
    const { hidden } = cardArrangement(set, values);
    return set.cards.filter((section) => hidden.includes(section.id)).map((section) => section.prefix);
  });
}

/** Control characters, including line breaks: page text is single-line. */
const CONTROL = /[\u0000-\u001f\u007f]/;

/**
 * Why `value` cannot be saved as one piece of page text named `name`, or null
 * when it can. `emptyFix` tells the owner what to do about blank text.
 */
function textProblem(value: unknown, name: string, emptyFix = "Use Reset to restore the built-in text."): string | null {
  if (typeof value !== "string") return `${name} must be text.`;
  // Kept as typed: some text relies on its edge spaces (the Projects heading is
  // split around its emphasised word), so only blank text is refused.
  if (!value.trim()) return `${name} cannot be empty. ${emptyFix}`;
  if (CONTROL.test(value) || PLACEHOLDER_CHARS.test(value)) return `${name} must be one line without special characters.`;
  if (value.length > PAGE_TEXT_MAX) return `${name} must be ${PAGE_TEXT_MAX} characters or fewer.`;
  return null;
}

/** Readable name of a list item's sub-field, e.g. `title` → `Title`. */
export function itemFieldLabel(sub: string): string {
  return sub ? humanize(sub) : "Text";
}

/** Error key for one item (and sub-field) of a list, matching the editor's markers. */
export const itemErrorKey = (listKey: string, index: number, sub = "") => `${listKey}.${index}${sub ? `.${sub}` : ""}`;

/** What to do about a blank list item, which has no built-in text of its own to reset to. */
const EMPTY_ITEM_FIX = "Type its text or remove the item.";

/** Checks one list value; returns the cleaned items or the problems found. */
function checkList(list: PageList, raw: unknown): { items: PageListItem[] } | { errors: PageFieldError[] } {
  const name = `${list.group}: ${list.label}`;
  if (!Array.isArray(raw)) return { errors: [{ field: list.key, message: `${name} must be a list.` }] };
  if (raw.length > PAGE_LIST_MAX) return { errors: [{ field: list.key, message: `${name} can have at most ${PAGE_LIST_MAX} items.` }] };
  const plain = list.itemKeys.length === 1 && list.itemKeys[0] === "";
  const errors: PageFieldError[] = [];
  const items: PageListItem[] = raw.map((item, index) => {
    const itemName = `${name} · item ${index + 1}`;
    if (plain) {
      const problem = textProblem(item, itemName, EMPTY_ITEM_FIX);
      if (problem) errors.push({ field: itemErrorKey(list.key, index), message: problem });
      return item as string;
    }
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      errors.push({ field: itemErrorKey(list.key, index), message: `${itemName} must have ${list.itemKeys.map(itemFieldLabel).join(" and ")}.` });
      return {};
    }
    const record = item as Record<string, unknown>;
    const extra = Object.keys(record).filter((sub) => !list.itemKeys.includes(sub));
    if (extra.length) errors.push({ field: itemErrorKey(list.key, index), message: `${itemName} has fields this list does not use.` });
    return Object.fromEntries(list.itemKeys.map((sub) => {
      const problem = textProblem(record[sub], `${itemName} · ${itemFieldLabel(sub)}`, EMPTY_ITEM_FIX);
      if (problem) errors.push({ field: itemErrorKey(list.key, index, sub), message: problem });
      return [sub, record[sub] as string];
    }));
  });
  return errors.length ? { errors } : { items };
}

/**
 * Checks one chosen image. Its address must be the layout's own image or a
 * media library image, never any other URL; whether that library image exists
 * and is published is checked by the server, which can read the library.
 */
function checkImage(image: PageImage, raw: unknown): { value: PageImageValue } | { error: string } {
  const name = `${image.group}: ${image.label}`;
  if (!isImageValue(raw)) return { error: `${name} must be an image from the media library.` };
  if (raw.src !== image.default?.src && !PAGE_MEDIA_IMAGE_PATTERN.test(raw.src)) return { error: `${name}: choose an image from the media library.` };
  if (!raw.alt.trim()) return { error: `${name}: describe the image for people who cannot see it.` };
  if (CONTROL.test(raw.alt) || PLACEHOLDER_CHARS.test(raw.alt)) return { error: `${name}: the description must be one line without special characters.` };
  if (raw.alt.length > PAGE_IMAGE_ALT_MAX) return { error: `${name}: the description must be ${PAGE_IMAGE_ALT_MAX} characters or fewer.` };
  return { value: { src: raw.src, alt: raw.alt } };
}

/** True when two arrangements show the same cards in the same order with the same ones hidden. */
export function sameArrangement(a: PageCardArrangement, b: PageCardArrangement): boolean {
  return JSON.stringify([a.order, [...a.hidden].sort()]) === JSON.stringify([b.order, [...b.hidden].sort()]);
}

/**
 * Checks one card arrangement. A new save must list every card exactly once;
 * a stored one is fitted to today's cards instead (`cardArrangement`), so a
 * project added or removed in code never blocks publishing. At least one card
 * must stay shown either way.
 */
function checkArrangement(set: Arrangeable, raw: unknown, stored: boolean): { value: PageCardArrangement } | { error: string } {
  const name = `${set.group}: ${set.label}`;
  const noun = set.noun ?? "card";
  if (!isArrangement(raw)) return { error: `${name} must list the ${noun}s in order and the hidden ones.` };
  const ids = set.cards.map((card) => card.id);
  if (!stored) {
    const unknown = [...raw.order, ...raw.hidden].find((id) => !ids.includes(id));
    if (unknown !== undefined) return { error: `${name}: “${unknown}” is not one of these ${noun}s. Reload the editor.` };
    if (raw.order.length !== ids.length || new Set(raw.order).size !== ids.length) return { error: `${name} must list every ${noun} once. Reload the editor.` };
  }
  const value = cardArrangement(set, { [set.key]: raw });
  if (value.hidden.length >= value.order.length) return { error: `${name}: keep at least one ${noun} shown.` };
  return { value };
}

/** True when two lists hold the same items in the same order. */
export function sameListItems(a: readonly PageListItem[], b: readonly PageListItem[]): boolean {
  return JSON.stringify(a.map(normalItem)) === JSON.stringify(b.map(normalItem));
}
const normalItem = (item: PageListItem) => (typeof item === "string" ? item : Object.keys(item).sort().map((key) => [key, item[key]]));

/**
 * Checks edited values against a page's fields, lists, and card sets and
 * returns only the values that differ from their defaults, so a page with
 * nothing changed stores nothing.
 *
 * Text is kept exactly as typed, including edge spaces. Rejects unknown keys,
 * non-strings, blank text, line breaks and other control characters,
 * placeholder characters, text longer than `PAGE_TEXT_MAX`, and lists longer
 * than `PAGE_LIST_MAX` or with items of the wrong shape, and card arrangements
 * that hide every card or (unless `stored`) do not list every card once. With `stored`, values
 * for fields or lists the page no longer has are dropped instead of rejected,
 * so a content change in code cannot block loading or publishing a draft.
 */
export function validatePageValues(
  input: unknown,
  page: PageShape,
  { stored = false }: { stored?: boolean } = {},
): { ok: true; values: PageValues } | { ok: false; errors: PageFieldError[] } {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { ok: false, errors: [{ field: "values", message: "Send the page text as named fields." }] };
  }
  const fields = new Map(page.fields.map((field) => [field.key, field]));
  const lists = new Map(page.lists.map((list) => [list.key, list]));
  const cardSets = new Map<string, Arrangeable>([...(page.cardSets ?? []), ...(page.sectionSets ?? [])].map((set) => [set.key, set]));
  const images = new Map((page.images ?? []).map((image) => [image.key, image]));
  const values: PageValues = {};
  const errors: PageFieldError[] = [];
  for (const [key, raw] of Object.entries(input)) {
    const field = fields.get(key);
    const list = lists.get(key);
    const cardSet = cardSets.get(key);
    const image = images.get(key);
    if (image) {
      const result = checkImage(image, raw);
      if ("error" in result) errors.push({ field: key, message: result.error });
      else if (!sameImage(result.value, image.default)) values[key] = result.value;
    } else if (field) {
      const problem = textProblem(raw, `${field.group}: ${field.label}`);
      if (problem) errors.push({ field: key, message: problem });
      else if (raw !== field.default) values[key] = raw as string;
    } else if (list) {
      const result = checkList(list, raw);
      if ("errors" in result) errors.push(...result.errors);
      else if (!sameListItems(result.items, list.default)) values[key] = result.items;
    } else if (cardSet) {
      const result = checkArrangement(cardSet, raw, stored);
      if ("error" in result) errors.push({ field: key, message: result.error });
      else if (!sameArrangement(result.value, cardArrangement(cardSet, {}))) values[key] = result.value;
    } else if (!stored) {
      errors.push({ field: key, message: "This page has no field with that name. Reload the editor." });
    }
  }
  return errors.length ? { ok: false, errors } : { ok: true, values };
}

/**
 * Stored text that can still be shown, one field or list at a time: valid
 * edits are kept and only the values that now fail validation (for example
 * after a limit changes) are dropped, along with keys the page no longer has.
 * Used for what visitors and previews see, so one bad value never hides the
 * other edits. Publishing and restoring stay strict (`validatePageValues`) so
 * the owner is told about a bad value instead of it vanishing.
 *
 * @returns The usable values and, for logging, why each dropped value was refused.
 */
export function usablePageValues(input: unknown, page: PageShape): { values: PageValues; dropped: PageFieldError[] } {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { values: {}, dropped: [{ field: "values", message: "Stored page text is not a set of named fields." }] };
  }
  const values: PageValues = {};
  const dropped: PageFieldError[] = [];
  for (const [key, raw] of Object.entries(input)) {
    const result = validatePageValues({ [key]: raw }, page, { stored: true });
    if (result.ok) Object.assign(values, result.values);
    else dropped.push(...result.errors);
  }
  return { values, dropped };
}

/** True when two sets of values publish the same page. */
export function samePageValues(a: PageValues, b: PageValues): boolean {
  const normal = (values: PageValues) => JSON.stringify(Object.keys(values).sort().map((key) => {
    const value = values[key];
    if (Array.isArray(value)) return [key, value.map(normalItem)];
    if (isImageValue(value)) return [key, [value.src, value.alt]];
    return [key, typeof value === "string" ? value : [value.order, [...value.hidden].sort()]];
  }));
  return normal(a) === normal(b);
}

/** Readable names for content keys whose generic form reads poorly. */
const SEGMENT_NAMES: Record<string, string> = {
  meta: "Search and sharing",
  title: "Title",
  description: "Description",
  ariaLabel: "Screen reader label",
  alt: "Image description",
  cta: "Button",
};

/** `chipsLabel` → `Chips label`; `2` → `3` (1-based). */
function humanize(segment: string): string {
  if (/^\d+$/.test(segment)) return String(Number(segment) + 1);
  if (SEGMENT_NAMES[segment]) return SEGMENT_NAMES[segment];
  const words = segment.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Group and label for a content path, e.g. `hero.heading.1` → `Hero` /
 * `Heading · 2`, `meta.title` → `Search and sharing` / `Page title`, and a
 * top-level `gridLabel` → `Page` / `Grid label`.
 */
export function fieldLabel(path: string): { group: string; label: string } {
  const [first, ...rest] = path.split(".");
  if (first === "meta" && rest.length === 1 && rest[0] === "title") return { group: humanize(first), label: "Page title" };
  // Top-level strings share one general group rather than each forming its own.
  if (!rest.length) return { group: "Page", label: humanize(first) };
  return { group: humanize(first), label: rest.map(humanize).join(" · ") };
}

/** R2 folder name for a page route: `/` → `home`, `/work/adp/` → `work--adp`. */
export function pageStorageId(route: string): string {
  return route === "/" ? "home" : route.replace(/^\/|\/$/g, "").replaceAll("/", "--");
}

/** A publishable group of fields on a page. Section fields follow their section prefix. */
export interface PageComponentGroup { id: string; label: string; keys: string[] }

/** Returns stable groups for selective publication, including individual layout sections. */
export function pageComponentGroups(page: PageShape): PageComponentGroup[] {
  const groups = new Map<string, PageComponentGroup>();
  const add = (id: string, label: string, key: string) => {
    const group = groups.get(id) ?? { id, label, keys: [] };
    if (!group.keys.includes(key)) group.keys.push(key);
    groups.set(id, group);
  };
  const sections = (page.sectionSets ?? []).flatMap(set => set.cards.map(card => ({
    id: `section:${set.key}:${card.id}`, label: card.name, prefix: card.prefix,
  })));
  for (const item of [...page.fields, ...page.lists, ...(page.images ?? [])]) {
    const section = sections.find(s => item.key.startsWith(s.prefix));
    if (section) add(section.id, section.label, item.key);
    else add(`group:${item.group}`, item.group, item.key);
  }
  for (const set of page.cardSets ?? []) {
    add(`group:${set.group}`, set.group, set.key);
  }
  return [...groups.values()];
}

/** Replaces only the selected group's values, including resets to omitted defaults. */
export function replacePageComponent(live: PageValues, draft: PageValues, group: PageComponentGroup): PageValues {
  const result = { ...live };
  for (const key of group.keys) {
    delete result[key];
    if (Object.hasOwn(draft, key)) result[key] = draft[key];
  }
  return result;
}

/** Changes only one section's visibility, retaining the live order and all other sections. */
export function componentSectionVisibility(page: PageShape, group: PageComponentGroup, values: PageValues, source: PageValues | null): PageValues {
  const set = (page.sectionSets ?? []).find(item => item.cards.some(card => group.id === `section:${item.key}:${card.id}`));
  if (!set) return values;
  const card = set.cards.find(item => group.id === `section:${set.key}:${item.id}`)!;
  const live = cardArrangement(set, values);
  const hidden = source === null || cardArrangement(set, source).hidden.includes(card.id);
  return { ...values, [set.key]: { order: live.order, hidden: hidden
    ? [...new Set([...live.hidden, card.id])] : live.hidden.filter(id => id !== card.id) } };
}
