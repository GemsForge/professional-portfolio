"use client";

import { useStudioNextActions } from "@/hooks/use-studio-stats";
import { Button, SectionHeading } from "@gemsforge/ui";
import { StudioIcon } from "@/components/studio-icon";

/**
 * "Needs your attention" panel at the top of the studio home. Lists only work
 * that is waiting on the owner (unpublished assets and wiki references), each
 * with one verb-led button to where it can be done. While loading, and when the
 * owner APIs cannot be read, it says so plainly rather than showing "all clear".
 * The heading is the library's SectionHeading (#430); each item keeps its count, text and Button.
 */
export function StudioNextActions() {
  const next = useStudioNextActions();
  return (
    <section className="studio-attention card-edge-left" aria-labelledby="studio-attention-heading">
      {/* The library's SectionHeading (#430) names the panel; the section is labelled by its id. */}
      <SectionHeading id="studio-attention-heading" title="Needs your attention" icon="alert" />
      <div aria-live="polite">
        {next.status === "loading" ? (
          <p className="studio-attention-note">Checking for drafts waiting to publish…</p>
        ) : next.status === "unavailable" ? (
          <p className="studio-attention-note studio-attention-status">
            <StudioIcon name="alert" />
            <span>Couldn&apos;t check for waiting drafts right now. Open Project assets or the Wiki uploader to see them.</span>
          </p>
        ) : next.items.length === 0 ? (
          <p className="studio-attention-note studio-attention-status studio-attention-clear">
            <StudioIcon name="available" />
            <span>
              {/* With one API unreadable, only claim what was actually checked. */}
              {next.partial ? (
                <><strong>Nothing waiting in the tools checked.</strong> One tool couldn&apos;t be checked, so open it to confirm.</>
              ) : (
                <><strong>Nothing waiting.</strong> Every upload and wiki reference is published.</>
              )}
            </span>
          </p>
        ) : (
          <>
            <ul className="studio-attention-list">
              {next.items.map((item) => (
                <li key={item.id} className="studio-attention-item">
                  <span className="studio-attention-count" aria-hidden="true">{item.count}</span>
                  <div className="studio-attention-text">
                    <h3>{item.title}</h3>
                    <p>{item.detail}</p>
                  </div>
                  <Button href={item.href} startIcon={<StudioIcon name="publish" />}>{item.actionLabel}</Button>
                </li>
              ))}
            </ul>
            {next.partial ? (
              <p className="studio-attention-note">One tool couldn&apos;t be checked, so this list may be incomplete.</p>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}
