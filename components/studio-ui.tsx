"use client";

/**
 * Client entry for GemsForge UI parts used by server-rendered Studio files.
 *
 * `@gemsforge/ui` has no `"use client"` marker, and its entry point loads React
 * context at import time, so a server component that imports it directly fails
 * with "createContext is not a function". Server-rendered files (the Studio
 * home in `studio-workspace.tsx`) import `BannerHeader`, `Card` and `Tag` from here instead;
 * client components keep importing from `@gemsforge/ui`.
 */
export { BannerHeader, Card, Tag } from "@gemsforge/ui";
