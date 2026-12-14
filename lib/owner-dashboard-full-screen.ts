/**
 * Full screen mode for the owner dashboard (#385).
 *
 * The mode puts a class on <html> that hides the Studio side menu and the
 * portfolio links row (components/studio-shell.css), so the dashboard uses the
 * whole width, and asks the browser for real full screen where the Fullscreen
 * API exists. Phones without it (iPhone Safari) still get the wider layout.
 * The choice is kept for the browser session, so a reload keeps the layout
 * (browsers only enter real full screen from a click, so that part isn't restored).
 */

/** Class on <html> while the dashboard is in full screen mode. */
export const FULL_SCREEN_CLASS = "dash-full-screen";
/** sessionStorage key that remembers the mode for this browser session. */
export const FULL_SCREEN_KEY = "gf-dash-full-screen";

/** The parts of `document` the mode uses; a fake in tests. */
export interface FullScreenDocument {
  documentElement: { classList: { toggle(name: string, force?: boolean): boolean }; requestFullscreen?: () => Promise<void> };
  fullscreenElement?: unknown;
  exitFullscreen?: () => Promise<void>;
}
/** The parts of `sessionStorage` the mode uses. */
export interface FullScreenStorage { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void }

/** Whether this browser session last left the dashboard in full screen mode. */
export function savedFullScreen(storage: FullScreenStorage | null | undefined): boolean {
  try { return storage?.getItem(FULL_SCREEN_KEY) === "1"; } catch { return false; }
}

/**
 * Turns the mode on or off: the layout class, the saved choice, and the
 * browser's own full screen when `browser` is true (only from a click).
 * A refused or missing Fullscreen API is ignored; the layout change still applies.
 */
export async function applyFullScreen(doc: FullScreenDocument, on: boolean, storage?: FullScreenStorage | null, browser = true): Promise<void> {
  doc.documentElement.classList.toggle(FULL_SCREEN_CLASS, on);
  try {
    if (on) storage?.setItem(FULL_SCREEN_KEY, "1");
    else storage?.removeItem(FULL_SCREEN_KEY);
  } catch { /* storage blocked: the mode still works for this page */ }
  if (!browser) return;
  try {
    if (on && !doc.fullscreenElement && doc.documentElement.requestFullscreen) await doc.documentElement.requestFullscreen();
    if (!on && doc.fullscreenElement && doc.exitFullscreen) await doc.exitFullscreen();
  } catch { /* the browser refused full screen: keep the wider layout */ }
}
