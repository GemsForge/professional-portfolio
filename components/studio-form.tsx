"use client";

import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";
import { Field } from "@gemsforge/ui";

/** Props for {@link StudioTextField}. */
export interface StudioTextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "id" | "value" | "onChange" | "className"> {
  /** Id of the input. The error summary links to it, and the error text gets `<id>-error`. Left out, the library makes one. */
  id?: string;
  /** Visible label. */
  label: string;
  value: string;
  /** Called with the new text on every edit. */
  onChange: (value: string) => void;
  /** Error message under the field; also marks the input invalid. */
  error?: ReactNode;
  /** Help text between the label and the input. */
  hint?: ReactNode;
}

/**
 * A Studio text input drawn with the GemsForge UI library (#434): the library's `Field` gives the label,
 * hint and error and ties them to the input (`for`/`id`, `aria-describedby`, `aria-invalid`); the input
 * takes the library's `gf-input` style.
 *
 * It uses `Field` with a plain input, not the library's `TextField`, because `TextField` puts a caller's
 * `id` on its wrapper and gives the input a generated one, so an `ErrorSummary` link could not focus it.
 */
export function StudioTextField({ id, label, value, onChange, error, hint, type = "text", ...input }: StudioTextFieldProps) {
  return (
    <Field id={id} label={label} hint={hint} error={error || undefined}>
      {(control) => <input {...input} {...control} className="gf-input" type={type} value={value} onChange={(event) => onChange(event.currentTarget.value)} />}
    </Field>
  );
}

/** Props for {@link StudioSelect}. */
export interface StudioSelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, "id" | "value" | "onChange" | "className"> {
  /** Id of the select. Left out, the library makes one. */
  id?: string;
  /** Visible label. */
  label: string;
  value: string;
  /** Called with the chosen option's value. */
  onChange: (value: string) => void;
  error?: ReactNode;
  hint?: ReactNode;
  /** The `<option>` elements. */
  children: ReactNode;
}

/**
 * A Studio drop-down drawn with the GemsForge UI library (#436): the library's `Field` around a native
 * `<select>` in the `gf-input` style. The library has no select part yet.
 */
export function StudioSelect({ id, label, value, onChange, error, hint, children, ...select }: StudioSelectProps) {
  return (
    <Field id={id} label={label} hint={hint} error={error || undefined}>
      {(control) => <select {...select} {...control} className="gf-input" value={value} onChange={(event) => onChange(event.currentTarget.value)}>{children}</select>}
    </Field>
  );
}

/** Props for {@link StudioCheck}. */
export interface StudioCheckProps {
  checked: boolean;
  /** Called with the new state when the owner ticks or clears the box. */
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  /** The visible label; the whole row is the click target. */
  children: ReactNode;
}

/**
 * A labelled checkbox in the library's `gf-check` style (#434). The library has the style but no React
 * part for a single checkbox yet, so this wraps a native one.
 */
export function StudioCheck({ checked, onChange, disabled, children }: StudioCheckProps) {
  return (
    <label className="gf-check">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.currentTarget.checked)} />
      {children}
    </label>
  );
}
