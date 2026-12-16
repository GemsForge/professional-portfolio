"use client";

import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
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
  /** Extra class on the field wrapper, for a layout rule such as a grid column. */
  className?: string;
}

/**
 * A Studio text input drawn with the GemsForge UI library (#434): the library's `Field` gives the label,
 * hint and error and ties them to the input (`for`/`id`, `aria-describedby`, `aria-invalid`); the input
 * takes the library's `gf-input` style.
 *
 * It uses `Field` with a plain input, not the library's `TextField`, because `TextField` puts a caller's
 * `id` on its wrapper and gives the input a generated one, so an `ErrorSummary` link could not focus it.
 */
export function StudioTextField({ id, label, value, onChange, error, hint, className, type = "text", ...input }: StudioTextFieldProps) {
  return (
    <Field id={id} label={label} hint={hint} error={error || undefined} className={className}>
      {(control) => <input {...input} {...control} className="gf-input" type={type} value={value} onChange={(event) => onChange(event.currentTarget.value)} />}
    </Field>
  );
}

/** Props for {@link StudioTextArea}. */
export interface StudioTextAreaProps extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "id" | "value" | "onChange" | "className"> {
  /** Id of the textarea. The error summary links to it. Left out, the library makes one. */
  id?: string;
  /** Visible label. */
  label: string;
  value: string;
  /** Called with the new text on every edit. */
  onChange: (value: string) => void;
  error?: ReactNode;
  hint?: ReactNode;
}

/** A Studio multi-line text box drawn with the GemsForge UI library (#444): the library's `Field` around a `<textarea>` in the `gf-input` style. */
export function StudioTextArea({ id, label, value, onChange, error, hint, ...textarea }: StudioTextAreaProps) {
  return (
    <Field id={id} label={label} hint={hint} error={error || undefined}>
      {(control) => <textarea {...textarea} {...control} className="gf-input" value={value} onChange={(event) => onChange(event.currentTarget.value)} />}
    </Field>
  );
}

/** Props for {@link StudioFileField}. */
export interface StudioFileFieldProps {
  /** Id of the file input. The error summary links to it. Left out, the library makes one. */
  id?: string;
  /** Visible label. */
  label: string;
  /** File types the picker offers, as for the native `accept` attribute. */
  accept?: string;
  disabled?: boolean;
  /** Called with the chosen file, or `undefined` when the picker was cancelled. */
  onFile: (file: File | undefined) => void;
  error?: ReactNode;
  hint?: ReactNode;
}

/**
 * A Studio file picker drawn with the GemsForge UI library (#444): the library's `Field` around a native
 * file input in the `gf-input` style. It clears itself after each choice, so picking the same file again
 * (after a failed upload, say) still calls `onFile`.
 */
export function StudioFileField({ id, label, accept, disabled, onFile, error, hint }: StudioFileFieldProps) {
  return (
    <Field id={id} label={label} hint={hint} error={error || undefined}>
      {(control) => <input {...control} className="gf-input" type="file" accept={accept} disabled={disabled}
        onChange={(event) => { onFile(event.currentTarget.files?.[0]); event.currentTarget.value = ""; }} />}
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
  /** Id of the checkbox, when something else must point at it. */
  id?: string;
  /** Id of text elsewhere that describes this checkbox. */
  "aria-describedby"?: string;
  /** The visible label; the whole row is the click target. */
  children: ReactNode;
}

/**
 * A labelled checkbox in the library's `gf-check` style (#434). The library has the style but no React
 * part for a single checkbox yet, so this wraps a native one.
 */
export function StudioCheck({ checked, onChange, disabled, id, "aria-describedby": describedBy, children }: StudioCheckProps) {
  return (
    <label className="gf-check">
      <input type="checkbox" id={id} aria-describedby={describedBy} checked={checked} disabled={disabled} onChange={(event) => onChange(event.currentTarget.checked)} />
      {children}
    </label>
  );
}

/** Props for {@link StudioRadio}. */
export interface StudioRadioProps {
  /** Group name shared by the radios that exclude each other. */
  name: string;
  value: string;
  checked: boolean;
  /** Called when the owner picks this option. */
  onChange: () => void;
  /** The visible label; the whole row is the click target. */
  children: ReactNode;
}

/**
 * One labelled radio in the library's `gf-check` style (#446). Put a set of them inside a library
 * `FieldGroup`, whose legend names the choice. The library has no radio part yet.
 */
export function StudioRadio({ name, value, checked, onChange, children }: StudioRadioProps) {
  return (
    <label className="gf-check">
      <input type="radio" name={name} value={value} checked={checked} onChange={onChange} />
      {children}
    </label>
  );
}
