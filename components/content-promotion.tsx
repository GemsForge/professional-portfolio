"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { PROMOTION_API, type ContentDiffEntry, type Environment, type ImportRecord, type PackageSource } from "@/lib/content-package";
import { SITE_CONTENT_API, requestJson, type HomepageDraft, type HomepageFieldError } from "@/lib/homepage-content";
import { useStudioActionsSlot } from "@/hooks/use-studio-actions-slot";

/** Result of comparing a chosen package with this environment's live homepage. */
interface Comparison {
  fileName: string;
  pkg: unknown;
  source?: PackageSource;
  diff: ContentDiffEntry[];
  publishedVersionId: string | null;
  errors: HomepageFieldError[];
}

const JSON_HEADERS = { Accept: "application/json", "Content-Type": "application/json" };

/**
 * How to undo an import into a site that had never published: go back to the
 * built page, as described in docs/release-flow.md ("Promoting reviewed content").
 */
const FIRST_PUBLISH_ROLLBACK = "Nothing was published here before, so there is no version to restore. To go back to the built page, delete site-content/homepage/published.json from this site's storage bucket (see the release runbook); visitors see the built page again within 30 seconds.";

/**
 * Owner-only content promotion (#164): export this environment's published
 * homepage as a package, or review a package from another environment and
 * import it as a draft.
 *
 * Importing never publishes. The draft is previewed and published in Site
 * content, and the import record names the version to restore to roll back.
 * When nothing was published before an import there is no version to restore,
 * so the text points to `FIRST_PUBLISH_ROLLBACK` (docs/release-flow.md).
 * All checks (schema, links, identity of the source, media) run on the server
 * in `lib/content-promotion-server.ts`; this component only shows the results.
 *
 * Layout (#235): the import review fills the main column, so the change table
 * has room; export details and the import history sit in a side panel. The
 * top bar holds Export and Import as draft, which stays disabled until a
 * checked package with changes is under review.
 */
export function ContentPromotion() {
  const [environment, setEnvironment] = useState<Environment | null>(null);
  const [imports, setImports] = useState<ImportRecord[]>([]);
  const [draft, setDraft] = useState<HomepageDraft | null>(null);
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const actionsSlot = useStudioActionsSlot();

  const load = useCallback(async () => {
    const [history, content] = await Promise.all([
      requestJson<{ imports: ImportRecord[]; environment: Environment }>(`${PROMOTION_API}/imports`, { headers: { Accept: "application/json" }, cache: "no-store" }),
      requestJson<{ draft: HomepageDraft | null }>(SITE_CONTENT_API, { headers: { Accept: "application/json" }, cache: "no-store" }),
    ]);
    if (history.data) {
      setImports(history.data.imports);
      setEnvironment(history.data.environment);
    }
    if (content.data) setDraft(content.data.draft);
    if (!history.data || !content.data) setMessage(history.error ?? content.error ?? "Could not load the promotion history.");
    return content.data?.draft ?? null;
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => (active ? load() : null));
    return () => { active = false; };
  }, [load]);

  /** Reads the chosen file and asks the server to check and compare it; writes nothing. */
  const compare = async (file: File) => {
    setBusy(true);
    setMessage("");
    let pkg: unknown;
    try {
      pkg = JSON.parse(await file.text());
    } catch {
      setComparison({ fileName: file.name, pkg: null, diff: [], publishedVersionId: null, errors: [{ field: "package", message: "That file is not a content package (it is not JSON)." }] });
      setBusy(false);
      return;
    }
    await load();
    const { data, error, errors } = await requestJson<{ source: PackageSource; diff: ContentDiffEntry[]; publishedVersionId: string | null }>(`${PROMOTION_API}/compare`, {
      method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ package: pkg }),
    });
    setComparison(data
      ? { fileName: file.name, pkg, source: data.source, diff: data.diff, publishedVersionId: data.publishedVersionId, errors: [] }
      : { fileName: file.name, pkg, diff: [], publishedVersionId: null, errors: errors?.length ? errors : [{ field: "package", message: error ?? "Could not check the package." }] });
    setBusy(false);
  };

  /** Imports the compared package as the homepage draft. */
  const importDraft = async () => {
    if (!comparison) return;
    setBusy(true);
    const { data, error, errors } = await requestJson<{ record: ImportRecord }>(`${PROMOTION_API}/import`, {
      method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ package: comparison.pkg, baseSavedAt: draft?.savedAt ?? null }),
    });
    if (data) {
      setComparison(null);
      setMessage(`Imported as a draft. Visitors still see the published homepage. Preview and publish it in Site content.${data.record.replacesVersionId ? ` To undo after publishing, restore version ${data.record.replacesVersionId}.` : ` ${FIRST_PUBLISH_ROLLBACK}`}`);
      await load();
    } else {
      setComparison({ ...comparison, errors: errors?.length ? errors : [] });
      setMessage(error ?? "Could not import the package.");
    }
    setBusy(false);
  };

  const canImport = comparison && !comparison.errors.length && comparison.diff.length > 0;
  const site = environment ?? "this site";

  // Export and Import as draft, portalled into the studio top bar so they never scroll away.
  const actions = (
    <div className="ws-actions">
      <p className="ws-draft-state">{comparison ? `Reviewing ${comparison.fileName}` : "No package under review"}</p>
      <a className="ws-bar-button" href={`${PROMOTION_API}/export`} download>Export homepage</a>
      <button type="button" className="ws-bar-button ws-bar-primary" disabled={!canImport || busy}
        aria-describedby={canImport ? undefined : "promo-import-hint"} onClick={() => void importDraft()}>{busy ? "Working…" : "Import as draft"}</button>
    </div>
  );

  return (
    <div className="promo ws-editor">
      {actionsSlot ? createPortal(actions, actionsSlot) : actions}
      <p className="home-status" role="status" aria-live="polite">{message}</p>

      <div className="ws-grid ws-grid-aside">
        <section className="promo-card ws-pane" aria-labelledby="promo-import-heading">
          <h2 id="promo-import-heading">Import into {site}</h2>
          <p className="home-hint" id="promo-import-hint">Choose a package exported from another environment. You will see every change before anything is saved. Importing creates a draft; nothing goes live until you publish it.</p>
          <label className="home-field" htmlFor="promo-file">
            <span>Content package (.json)</span>
            <input id="promo-file" type="file" accept="application/json,.json" disabled={busy}
              onChange={(event) => { const file = event.currentTarget.files?.[0]; if (file) void compare(file); event.currentTarget.value = ""; }} />
          </label>

          {comparison ? (
            <div className="promo-review" aria-live="polite">
              <h3>{comparison.fileName}</h3>
              {comparison.source ? (
                <p className="home-hint">
                  From {comparison.source.environment} ({comparison.source.host}), version {comparison.source.versionId}
                  {comparison.source.sha ? `, commit ${comparison.source.sha.slice(0, 7)}` : ""}.
                </p>
              ) : null}
              {comparison.errors.length ? (
                <div className="home-error-summary" role="alert">
                  <p>This package cannot be imported:</p>
                  <ul>{comparison.errors.map((error) => <li key={error.field + error.message}><code>{error.field}</code>: {error.message}</li>)}</ul>
                </div>
              ) : comparison.diff.length === 0 ? (
                <p>No changes: this site already publishes the same homepage.</p>
              ) : (
                <div className="promo-diff-scroll">
                  <table className="promo-diff">
                    <caption>Changes compared with the live homepage{comparison.publishedVersionId ? ` (version ${comparison.publishedVersionId})` : " (the built page; nothing is published yet)"}</caption>
                    <thead><tr><th scope="col">Field</th><th scope="col">Live now</th><th scope="col">After import and publish</th></tr></thead>
                    <tbody>
                      {comparison.diff.map((entry) => (
                        <tr key={entry.field}><th scope="row">{entry.label}</th><td>{entry.before || "—"}</td><td>{entry.after || "—"}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {canImport && !comparison.publishedVersionId ? <p className="home-hint">{FIRST_PUBLISH_ROLLBACK}</p> : null}
              {draft && canImport ? <p className="home-hint">Importing replaces the current homepage draft saved {new Date(draft.savedAt).toLocaleString()}.</p> : null}
              {canImport ? <p className="home-hint">When the changes look right, choose Import as draft in the top bar.</p> : null}
              <div className="home-actions">
                <button type="button" className="studio-button studio-button-secondary" disabled={busy} onClick={() => setComparison(null)}>Cancel</button>
              </div>
            </div>
          ) : null}
        </section>

        <aside className="ws-aside promo-aside" aria-label="Export and import history">
          <section aria-labelledby="promo-export-heading">
            <h2 id="promo-export-heading">Export from {site}</h2>
            <p className="home-hint">Export homepage, in the top bar, downloads the published homepage as a package. It holds text, links, and image references only, never secrets or files.</p>
          </section>
          <section aria-labelledby="promo-history-heading">
            <h2 id="promo-history-heading">Import history</h2>
            {imports.length ? (
              <ul className="promo-history">
                {imports.map((record) => (
                  <li key={record.importId}>
                    <strong>{new Date(record.importedAt).toLocaleString()}</strong> by {record.reviewer}: {record.source.environment} version {record.source.versionId}.{" "}
                    {record.publishedAs ? `Published here as ${record.publishedAs}.` : "Not published unchanged yet."}{" "}
                    {record.replacesVersionId ? `Roll back by restoring ${record.replacesVersionId}.` : FIRST_PUBLISH_ROLLBACK}
                  </li>
                ))}
              </ul>
            ) : <p className="home-hint">No packages imported here yet.</p>}
            <Link className="studio-card-link" href="/admin/site-content">Preview, publish, or restore in Site content</Link>
          </section>
        </aside>
      </div>
    </div>
  );
}
