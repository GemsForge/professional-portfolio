"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FULL_SCREEN_CLASS, applyFullScreen, savedFullScreen } from "@/lib/owner-dashboard-full-screen";

/**
 * Full screen mode for the owner dashboard (#385): `[on, toggle]`.
 * Restores the wider layout saved for this browser session, leaves the mode
 * when the browser leaves real full screen (Esc), and on browsers without the
 * Fullscreen API lets Esc leave it too. Leaving the dashboard page removes the
 * layout class, so other Studio tools keep their menu.
 */
export function useDashboardFullScreen(): [boolean, () => void] {
  const [on, setOn] = useState(false);
  // True while this page holds the browser's real full screen, so only its end turns the mode off.
  const browserFull = useRef(false);

  useEffect(() => {
    // Restored after hydration (a timer, not during render) so the server and first client render match.
    const restore = savedFullScreen(window.sessionStorage) ? window.setTimeout(() => {
      setOn(true);
      void applyFullScreen(document, true, window.sessionStorage, false);
    }) : undefined;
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
      document.documentElement.classList.remove(FULL_SCREEN_CLASS);
    };
  }, []);

  useEffect(() => {
    if (!on) return;
    // Without real full screen (phones, or a refused request) Esc still leaves the mode.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || document.fullscreenElement) return;
      setOn(false);
      void applyFullScreen(document, false, window.sessionStorage, false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [on]);

  // The browser call runs in the click itself, never inside a state updater (React may run updaters twice).
  const toggle = useCallback(() => {
    const next = !on;
    setOn(next);
    void applyFullScreen(document, next, window.sessionStorage);
  }, [on]);

  return [on, toggle];
}
