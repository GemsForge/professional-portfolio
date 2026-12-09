"use client";

import { useSyncExternalStore } from "react";
import { STUDIO_ACTIONS_SLOT_ID } from "@/lib/studio-routes";

/** The top bar never adds or removes its actions slot after load, so there is nothing to subscribe to. */
const subscribeNever = () => () => {};
/** Finds the studio top bar's actions slot (see `STUDIO_ACTIONS_SLOT_ID`). */
const findActionsSlot = () => document.getElementById(STUDIO_ACTIONS_SLOT_ID);

/**
 * Returns the studio top bar's page-actions slot (#235), or null on the server
 * and during hydration. Panel editors portal their draft state, History, Save
 * and Publish into it with `createPortal` so the actions stay on screen while
 * the owner scrolls, and render them in place while it is null.
 *
 * @returns The slot element, or null when it is not (yet) available.
 */
export function useStudioActionsSlot(): HTMLElement | null {
  return useSyncExternalStore(subscribeNever, findActionsSlot, () => null);
}
