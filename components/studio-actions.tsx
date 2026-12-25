"use client";

import { lazy, Suspense, type ReactNode } from "react";

const LibraryActions = lazy(() => import("@gemsforge/ui").then(({ AppShellActions }) => ({ default: AppShellActions })));

/**
 * The library's `AppShellActions`, loaded on demand: page actions for the Studio top bar (#539).
 *
 * Use it only in components the public site also renders (the Dev Wiki directory and reader), so
 * public visitors never download `@gemsforge/ui`. Studio-only components import `AppShellActions`
 * from the library directly. Nothing shows until it loads, as with `AppShellActions` before mount.
 */
export function StudioActions({ children }: { children: ReactNode }) {
  return <Suspense fallback={null}><LibraryActions>{children}</LibraryActions></Suspense>;
}
