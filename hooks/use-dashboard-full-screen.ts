"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { applyFullScreen, savedFullScreen } from "@/lib/owner-dashboard-full-screen";

/**
 * Full screen for the owner dashboard (#385): `[on, setOn]` for `AppShell`'s `fullScreen` and
 * `onFullScreenChange` (#539). `AppShell` hides the menu, draws the toggle and handles Esc; this
 * hook keeps the choice for the browser session, restores it after a reload, and pairs it with the
 * browser's real full screen, leaving the mode when the browser leaves (its own Esc never reaches
 * the page).
 *
 * @param enabled False on every other Studio page: the mode stays off and nothing is restored.
 */
export function useDashboardFullScreen(enabled: boolean): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(false);
  // True while this page holds the browser's real full screen, so only its end turns the mode off.
  const browserFull = useRef(false);

  useEffect(() => {
    if (!enabled) return;
    // Restored after hydration (a timer, not during render) so the server and first client render match.
    const restore = savedFullScreen(window.sessionStorage) ? window.setTimeout(() => setOn(true)) : undefined;
    const onChange = () => {
      if (document.fullscreenElement) { browserFull.current = true; return; }
      if (!browserFull.current) return;
      browserFull.current = false;
      setOn(false);
      void applyFullScreen(document, false, window.sessionStorage, false);
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => {
      window.clearTimeout(restore);
      document.removeEventListener("fullscreenchange", onChange);
    };
  }, [enabled]);

  // Runs in the click or key press itself: browsers only enter real full screen from one.
  const change = useCallback((next: boolean) => {
    setOn(next);
    void applyFullScreen(document, next, window.sessionStorage);
  }, []);

  return [enabled && on, change];
}
