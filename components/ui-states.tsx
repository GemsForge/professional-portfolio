import type { ReactNode } from "react";

/**
 * Shared empty and loading states (#290; Figma EmptyState 5:292 and Loading
 * 5:295). Styles live in static-source/assets/site.css (`.empty-state`,
 * `.loading`), which every page loads, so Studio tools and Knowledge show
 * the same pattern.
 */

/** Props for {@link EmptyState}. */
export type EmptyStateProps = {
  /** What is empty, in plain words ("No conversations match."). */
  message: ReactNode;
  /** Optional next step, shown muted under the message. */
  hint?: ReactNode;
  /** Extra classes for placement only (margins, grid area). */
  className?: string;
  /** Use "status" when the state replaces live results (a search), so screen readers hear it. */
  role?: "status";
};

/** A muted message with an optional hint, used wherever a list or view has nothing to show. */
export function EmptyState({ message, hint, className, role }: EmptyStateProps) {
  return (
    <div className={className ? `empty-state ${className}` : "empty-state"} role={role}>
      <p className="empty-state-message">{message}</p>
      {hint ? <p className="empty-state-hint">{hint}</p> : null}
    </div>
  );
}

/** Props for {@link Loading}. */
export type LoadingProps = {
  /** What is loading, read to screen readers ("Loading the latest saved view…"). */
  label: string;
  /** Skeleton lines to draw; defaults to 3. */
  lines?: number;
  /** Extra classes for placement only. */
  className?: string;
};

/**
 * Skeleton lines with a polite `role="status"` announcement. The label is
 * visually hidden because the skeleton already shows that something is
 * coming; the lines pulse only when the visitor allows motion.
 */
export function Loading({ label, lines = 3, className }: LoadingProps) {
  return (
    <div className={className ? `loading ${className}` : "loading"} role="status" aria-live="polite">
      <span className="sr-only">{label}</span>
      {Array.from({ length: Math.max(1, lines) }, (_, index) => <span key={index} className="loading-line" aria-hidden="true" />)}
    </div>
  );
}
