"use client";

import { useEffect, useRef, useState } from "react";

/** What {@link useSectionEdit} returns. */
export interface SectionEdit {
  /** True while the editable controls show: the owner chose Edit, or the section has errors. */
  open: boolean;
  /** True when errors force the section open; hide Done then, so the owner fixes them first. */
  locked: boolean;
  /** Attach to the Edit button; focus returns here on Done. */
  editRef: React.RefObject<HTMLButtonElement | null>;
  /** Switches views and moves focus with the switch. */
  setEditing: (editing: boolean) => void;
}

/**
 * Read-only-until-Edit state for a Brand kit section (#240): colors and
 * contact identities show a summary with an **Edit** button and open their
 * controls on demand.
 *
 * @param invalid - true when validation flagged a field in the section; it then
 *   stays open so the error summary can focus the field.
 * @param focusOnOpen - returns the control to focus after Edit (the first
 *   field, or an Add button when the list is empty).
 * Focus moves only when the owner switches views, never on first render.
 */
export function useSectionEdit(invalid: boolean, focusOnOpen: () => HTMLElement | null): SectionEdit {
  const [editing, setEditingState] = useState(false);
  // Errors open the section as if the owner chose Edit, so it stays open (and keeps focus) once they are fixed.
  if (invalid && !editing) setEditingState(true);
  const editRef = useRef<HTMLButtonElement>(null);
  const moved = useRef(false);
  const focusRef = useRef(focusOnOpen);
  useEffect(() => { focusRef.current = focusOnOpen; });
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    (editing ? focusRef.current() : editRef.current)?.focus();
  }, [editing]);
  return {
    open: editing || invalid,
    locked: invalid,
    editRef,
    setEditing: (next) => { moved.current = true; setEditingState(next); },
  };
}
