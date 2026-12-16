"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@gemsforge/ui";
import { EmptyState } from "@/components/ui-states";

/** Props for {@link BrandRulesField}. */
export interface BrandRulesFieldProps {
  /** Id of the textarea; the error summary links and focuses it. */
  id: string;
  label: string;
  /** Subtext under the label saying what the rules are for. Shown in both views. */
  description: string;
  /** Shown under the textarea while editing, such as "One rule per line." */
  hint: string;
  rules: string[];
  onChange: (rules: string[]) => void;
  /** True when validation flagged the list; the field then stays open for editing so the error can be fixed. */
  invalid: boolean;
  /** `aria-invalid` and `aria-describedby` (error ids) for the textarea; merged with the description and hint ids. */
  inputProps: Record<string, unknown>;
  /** Error messages to show under the field. */
  errors: ReactNode;
}

/**
 * A one-per-line list (#240: logo rules, voice) shown read-only as a list with an **Edit**
 * button. Edit opens a textarea; **Done** returns to the list. Focus moves to
 * the textarea on Edit and back to Edit on Done. A field with errors always
 * shows the textarea, so the error summary can focus it.
 *
 * Edit and Done are GemsForge UI `Button`s and the label, hint and textarea take the library's
 * `gf-label`, `gf-hint` and `gf-input` styles (#444). The label row is laid out here, not by the library's
 * `Field`, because the label shares its line with Edit and Done and becomes a plain title when read-only.
 */
export function BrandRulesField({ id, label, description, hint, rules, onChange, invalid, inputProps, errors }: BrandRulesFieldProps) {
  const [editing, setEditing] = useState(false);
  // Errors open the field as if the owner chose Edit, so it stays open (and keeps focus) once they are fixed.
  if (invalid && !editing) setEditing(true);
  const open = editing || invalid;
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const editRef = useRef<HTMLButtonElement>(null);
  // Set when the owner switches views, so focus follows the switch but not the first render.
  const moved = useRef(false);
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    (open ? textareaRef.current : editRef.current)?.focus();
  }, [open]);

  const shown = rules.map((rule) => rule.trim()).filter(Boolean);
  const descriptionId = `${id}-description`;
  const switchTo = (next: boolean) => { moved.current = true; setEditing(next); };

  return (
    <div className="gf-field brand-rules">
      <div className="brand-rules-head">
        {open
          ? <label className="gf-label" htmlFor={id}>{label}</label>
          : <span className="brand-rules-title" id={`${id}-title`}>{label}</span>}
        {open
          ? (invalid ? null : <Button variant="outline" tone="neutral" onPress={() => switchTo(false)}>Done<span className="visually-hidden"> editing {label.toLowerCase()}</span></Button>)
          : <Button ref={editRef} variant="outline" tone="neutral" onPress={() => switchTo(true)}>Edit<span className="visually-hidden"> {label.toLowerCase()}</span></Button>}
      </div>
      <p className="home-hint brand-rules-description" id={descriptionId}>{description}</p>
      {open ? <>
        <textarea ref={textareaRef} id={id} className="gf-input" rows={Math.max(4, rules.length + 1)} value={rules.join("\n")} {...inputProps}
          aria-describedby={[descriptionId, `${id}-hint`, inputProps["aria-describedby"]].filter(Boolean).join(" ")}
          onChange={(event) => onChange(event.currentTarget.value.split("\n"))} />
        <p className="gf-hint" id={`${id}-hint`}>{hint}</p>
      </> : shown.length
        ? <ul className="brand-rules-list" aria-labelledby={`${id}-title`}>{shown.map((rule, index) => <li key={index}>{rule}</li>)}</ul>
        : <EmptyState className="brand-rules-empty" message="No rules yet." hint="Choose Edit to add them." />}
      {errors}
    </div>
  );
}
