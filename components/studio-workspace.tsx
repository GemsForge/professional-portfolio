import { Children, Suspense, type ReactNode } from "react";
import { StudioFrame } from "@/components/studio-frame";
import { StudioNextActions } from "@/components/studio-next-actions";
import { StudioToday } from "@/components/studio-today";
import "@/components/studio-frame.css";

/**
 * Full-window app frame for owner studio routes (#235, #539): the shared `AppShell` with the
 * Studio's menu, breadcrumb and links (`components/studio-frame.tsx`). There is no site header,
 * footer or max-width wrapper, so tools use the whole screen. Pages supply their own `<h1>`.
 *
 * Each child gets its own Suspense boundary: without one, a page's client component that is still
 * loading while the frame hydrates sometimes came up with different generated ids than the server's.
 */
export function StudioShell({ activeId, children }: {
  /** Tool id of the current page, or "home". */
  activeId: string;
  children: ReactNode;
}) {
  return <StudioFrame activeId={activeId}>{Children.map(children, (child) => <Suspense>{child}</Suspense>)}</StudioFrame>;
}

/**
 * Studio home at `/admin` (#459): the Today page the owner picked on 16 Dec 2026, with the header counts,
 * the day strip and the project stage board, then "Needs your attention" for waiting uploads. The tools
 * that used to fill this page as cards stay one click away in the side menu.
 */
export function StudioHome() {
  return (
    <StudioShell activeId="home">
      <div className="studio-today">
        <StudioToday />
        <div className="studio-today-part">
          <StudioNextActions />
        </div>
      </div>
    </StudioShell>
  );
}
