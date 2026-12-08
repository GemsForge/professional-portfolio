"use client";

/** One entry in a panel editor's section outline. */
export interface WorkspaceSection<Id extends string = string> {
  /** Stable id the editor switches on. */
  id: Id;
  /** Visible section name. */
  label: string;
  /** Optional short status after the name, such as "1 to fix"; shown as text, never colour alone. */
  badge?: string;
}

/**
 * Section outline for studio panel editors (#235): a labelled list of buttons
 * that picks which section the panel beside it shows. The current section
 * carries `aria-current="true"`, and every button names the panel it controls.
 * Layout comes from `.ws-outline` in `app/admin/studio.css`: a sticky column on
 * wide screens and a wrapping row of buttons below 1280px.
 *
 * @param label Accessible name of the outline, e.g. "Homepage sections".
 * @param sections Entries in display order.
 * @param current Id of the section showing now.
 * @param controls Id of the panel the buttons switch.
 * @param onSelect Called with the chosen section id.
 */
export function WorkspaceOutline<Id extends string>({ label, sections, current, controls, onSelect }: {
  label: string;
  sections: readonly WorkspaceSection<Id>[];
  current: Id;
  controls: string;
  onSelect: (id: Id) => void;
}) {
  return (
    <nav className="ws-outline" aria-label={label}>
      <ul>
        {sections.map((item) => (
          <li key={item.id}>
            <button type="button" aria-current={item.id === current ? "true" : undefined} aria-controls={controls} onClick={() => onSelect(item.id)}>
              <span>{item.label}</span>
              {item.badge ? <span className="ws-outline-issue">{item.badge}</span> : null}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}
