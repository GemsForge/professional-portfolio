"use client";

import { useState, type ReactNode } from "react";
import { WorkspaceOutline } from "@/components/workspace-outline";
import {
  BRAND_AUDIENCE_RULES,
  BRAND_AUDIENCE_TEST,
  BRAND_CONTACTS,
  BRAND_CONTACT_NOTE,
  BRAND_LOGO_RULES,
  BRAND_PALETTE,
  BRAND_PLATFORMS,
  BRAND_SOURCE,
  BRAND_TEXT_AVOID,
  BRAND_TEXT_PAIRS,
  BRAND_TYPE_AND_VOICE,
} from "@/lib/brand-guide";

/** Brand kit sections in the outline (#235); the pane shows one at a time and Source stays in the aside. */
type BrandSectionId = "audience" | "palette" | "logo" | "type" | "contacts" | "previews" | "platforms";
const BRAND_SECTIONS: readonly { id: BrandSectionId; label: string }[] = [
  { id: "audience", label: "Whose brand goes on it" },
  { id: "palette", label: "Signature greens" },
  { id: "logo", label: "Logo" },
  { id: "type", label: "Type and voice" },
  { id: "contacts", label: "Contact identities" },
  { id: "previews", label: "Previews" },
  { id: "platforms", label: "Platform treatments" },
];
/** Id of the pane the outline switches. */
const PANE_ID = "brand-pane";

/** Name of a palette hex, for readable contrast-pair labels. */
const colorName = (hex: string) => BRAND_PALETTE.find((color) => color.hex === hex)?.name ?? hex;

/** Formats the mirrored Drive revision time in UTC so the label never shifts with the viewer's time zone. */
function sourceRevision() {
  return new Date(BRAND_SOURCE.modifiedTime).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }) + " UTC";
}

/**
 * Keyboard-reachable, labelled scroll container for a brand table (#159).
 *
 * The tables keep real table layout and header semantics at every width; on
 * narrow screens they scroll sideways inside this region instead of being
 * restyled into grids. `tabIndex={0}` lets keyboard users scroll it, and the
 * `region` role with `label` tells screen-reader users what they are in.
 */
function TableRegion({ label, children }: { label: string; children: ReactNode }) {
  return <div className="brand-table-scroll" role="region" aria-label={label} tabIndex={0}>{children}</div>;
}

/**
 * Owner Brand kit (#159): a read-only view of the company Drive BRAND.md.
 *
 * Shows which Drive revision it mirrors, the palette with its approved text
 * pairs, logo, type and voice rules, the audience rules (correspondence,
 * review copy, final client asset), the four contact roles, platform
 * treatments, and three representative previews. It has no form and calls no
 * API; changes are made in BRAND.md first and then reconciled here.
 *
 * Panel layout (#235): an outline picks one section for the main pane, and the
 * Source details sit in an aside beside it (below it under 1280px). Hidden
 * sections stay in the DOM with the `hidden` attribute, so their order and
 * markup do not change.
 */
export function BrandKit() {
  const [section, setSection] = useState<BrandSectionId>("audience");
  return (
    <div className="brand-kit ws-editor">
      <div className="ws-grid ws-pane-grid">
        <WorkspaceOutline label="Brand kit sections" sections={BRAND_SECTIONS} current={section} controls={PANE_ID} onSelect={setSection} />
        <div id={PANE_ID} className="ws-pane">
          <section aria-labelledby="brand-audience-heading" hidden={section !== "audience"}>
            <h2 id="brand-audience-heading">Whose brand goes on it</h2>
            <p className="home-hint">{BRAND_AUDIENCE_TEST}</p>
            <div className="brand-audience">
              {BRAND_AUDIENCE_RULES.map((rule) => (
                <article key={rule.id} className={`brand-audience-card brand-audience-${rule.id}`} aria-labelledby={`audience-${rule.id}`}>
                  <h3 id={`audience-${rule.id}`}>{rule.category}</h3>
                  <p><strong>{rule.rule}</strong></p>
                  <p className="home-hint">For example: {rule.examples}</p>
                </article>
              ))}
            </div>
          </section>

          <section aria-labelledby="brand-palette-heading" hidden={section !== "palette"}>
            <h2 id="brand-palette-heading">Signature greens palette</h2>
            <ul className="brand-swatches">
              {BRAND_PALETTE.map((color) => (
                <li key={color.hex}>
                  <span className="brand-swatch" style={{ background: color.hex }} aria-hidden="true" />
                  <span><strong>{color.name}</strong> <code>{color.hex}</code><br /><span className="home-hint">{color.role}</span></span>
                </li>
              ))}
            </ul>
            <TableRegion label="Approved text and background pairs">
            <table className="brand-table">
              <caption>Approved text and background pairs (WCAG 2.1 AA needs 4.5:1)</caption>
              <thead><tr><th scope="col">Sample</th><th scope="col">Text</th><th scope="col">Background</th><th scope="col">Contrast</th></tr></thead>
              <tbody>
                {BRAND_TEXT_PAIRS.map((pair) => (
                  <tr key={pair.text + pair.background}>
                    <td><span className="brand-pair" style={{ color: pair.text, background: pair.background }}>Aa sample</span></td>
                    <td>{colorName(pair.text)}</td>
                    <td>{colorName(pair.background)}</td>
                    <td>{pair.ratio.toFixed(2)}:1</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </TableRegion>
            <p className="home-hint">Never use: {BRAND_TEXT_AVOID.join("; ")}.</p>
          </section>

          <section aria-labelledby="brand-logo-heading" hidden={section !== "logo"}>
            <h2 id="brand-logo-heading">Logo</h2>
            <ul>{BRAND_LOGO_RULES.map((rule) => <li key={rule}>{rule}</li>)}</ul>
          </section>

          <section aria-labelledby="brand-type-heading" hidden={section !== "type"}>
              <h2 id="brand-type-heading">Type and voice</h2>
              <dl className="brand-facts">
                <div><dt>Body</dt><dd>{BRAND_TYPE_AND_VOICE.body}</dd></div>
                <div><dt>Headings</dt><dd>{BRAND_TYPE_AND_VOICE.headings}</dd></div>
              </dl>
              <ul>{BRAND_TYPE_AND_VOICE.voice.map((line) => <li key={line}>{line}</li>)}</ul>
            </section>

          <section aria-labelledby="brand-contacts-heading" hidden={section !== "contacts"}>
            <h2 id="brand-contacts-heading">Contact identities</h2>
            <TableRegion label="Contact identities">
            <table className="brand-table">
              <caption className="visually-hidden">The four GemsForge addresses and what each is for</caption>
              <thead><tr><th scope="col">Address</th><th scope="col">Use it for</th></tr></thead>
              <tbody>{BRAND_CONTACTS.map((contact) => <tr key={contact.address}><th scope="row"><code>{contact.address}</code></th><td>{contact.role}</td></tr>)}</tbody>
            </table>
            </TableRegion>
            <p className="home-hint">{BRAND_CONTACT_NOTE}</p>
          </section>

          <section aria-labelledby="brand-previews-heading" hidden={section !== "previews"}>
            <h2 id="brand-previews-heading">Previews</h2>
            <p className="home-hint">Representative examples built from the rules above. They are illustrations, not the saved Gmail template or a client&rsquo;s real work.</p>
            <div className="brand-previews">
              <figure className="brand-preview">
                <figcaption>Correspondence email (GemsForge only)</figcaption>
                <div className="bp-email">
                  <div className="bp-email-banner">Your site is ready for review</div>
                  <div className="bp-email-body">
                    <p>Hi Jordan,</p>
                    <p>The new booking page is live on the review link. I need two things from you by Friday: approval of the copy and the final logo file.</p>
                    <span className="bp-button">Open the review link</span>
                    <p>Thanks,<br />Diamond</p>
                  </div>
                </div>
              </figure>
              <figure className="brand-preview">
                <figcaption>Review copy (GemsForge frame around client work)</figcaption>
                <div className="bp-review">
                  <div className="bp-review-head">GemsForge · Review copy · Example Client homepage</div>
                  <div className="bp-review-client" role="img" aria-label="Placeholder for the client's work, shown exactly as it will ship">Client work, unchanged</div>
                  <div className="bp-review-foot">Notes: check the hero headline. Reply to diamond@gemsforge.com.</div>
                </div>
              </figure>
              <figure className="brand-preview">
                <figcaption>Document (proposal, invoice, handoff note)</figcaption>
                <div className="bp-doc">
                  <p className="bp-doc-title">Website handoff note</p>
                  <p className="bp-doc-h">What you own</p>
                  <p>Your domain, hosting account, and source files are in your name.</p>
                  <p className="bp-doc-muted">Prepared by GemsForge · December 2026</p>
                </div>
              </figure>
            </div>
            <p className="home-hint">A final client asset carries only the client&rsquo;s brand, so it has no GemsForge preview here.</p>
          </section>

          <section aria-labelledby="brand-platforms-heading" hidden={section !== "platforms"}>
            <h2 id="brand-platforms-heading">Platform treatments</h2>
            <p className="home-hint">Choose the audience rule first, then the platform treatment. These are treatments, not separate brands.</p>
            <TableRegion label="Platform treatments">
            <table className="brand-table">
              <thead><tr><th scope="col">Platform</th><th scope="col">Treatment</th><th scope="col">Check before sharing</th></tr></thead>
              <tbody>{BRAND_PLATFORMS.map((row) => <tr key={row.platform}><th scope="row">{row.platform}</th><td>{row.treatment}</td><td>{row.check}</td></tr>)}</tbody>
            </table>
            </TableRegion>
          </section>
        </div>
        <aside className="ws-aside brand-source" aria-labelledby="brand-source-heading">
          <h2 id="brand-source-heading">Source</h2>
          <dl>
            <div><dt>Mirrors</dt><dd><a href={BRAND_SOURCE.url} target="_blank" rel="noopener noreferrer">{BRAND_SOURCE.title}<span className="visually-hidden"> (opens Google Drive in a new tab)</span></a> · {BRAND_SOURCE.location}</dd></div>
            <div><dt>Drive revision</dt><dd><time dateTime={BRAND_SOURCE.modifiedTime}>{sourceRevision()}</time></dd></div>
            <div><dt>Last reconciled</dt><dd><time dateTime={BRAND_SOURCE.reconciledOn}>{BRAND_SOURCE.reconciledOn}</time></dd></div>
            <div><dt>Editing</dt><dd>Read-only. BRAND.md stays the authoritative guide; change it first, then update this mirror.</dd></div>
          </dl>
        </aside>
      </div>
    </div>
  );
}
