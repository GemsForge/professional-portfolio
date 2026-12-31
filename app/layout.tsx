import type { ReactNode } from "react";
import "../static-source/assets/site.css";
// Visitor themes (#287): rules scoped under html[data-visitor-theme]; Forest (no attribute) is untouched.
import "../static-source/assets/site-themes.css";
import { SiteIcons } from "@/components/site-icons";
import { renderThemeBootScript } from "@/lib/site-theme";

export const metadata={title:"GemsForge Portfolio",description:"Diamond Brown’s development and systems portfolio"};

/**
 * Applies the stored light/dark choice and, outside the Studio, the visitor's
 * footer theme (#287) before first paint, so neither flashes the default look.
 */
const themeBoot = renderThemeBootScript();

export default function RootLayout({children}:{children:ReactNode}){return <html lang="en" suppressHydrationWarning><head><SiteIcons /><script dangerouslySetInnerHTML={{__html:themeBoot}} /></head><body>{children}</body></html>}
