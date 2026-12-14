"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { OWNER_DASHBOARD_API } from "@/lib/owner-dashboard";
import { requestJson } from "@/lib/homepage-content";
import type { CheckState, ReleaseCandidate, ReleasePreview, ReleaseRun, RepoResult } from "@/lib/owner-dashboard-release";

const RELEASE_API = `${OWNER_DASHBOARD_API}/release`;
/** How often a running release is re-read. */
const POLL_MS = 8000;

const CHECK_LABEL: Record<CheckState, { text: string; tone: "ok" | "warn" | "bad" | "quiet" }> = {
  passed: { text: "Checks passed", tone: "ok" },
  running: { text: "Checks running", tone: "warn" },
  failed: { text: "Checks failed", tone: "bad" },
  none: { text: "No checks", tone: "quiet" },
};
const RESULT_LABEL: Record<RepoResult, { text: string; tone: "ok" | "warn" | "bad" | "quiet" }> = {
  queued: { text: "Queued", tone: "quiet" },
  running: { text: "Releasing…", tone: "warn" },
  released: { text: "Released", tone: "ok" },
  nothing: { text: "Nothing to release", tone: "quiet" },
  blocked: { text: "Blocked", tone: "bad" },
};

const short = (repo: string) => repo.split("/")[1] ?? repo;
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** A repository is ticked by default only when it has something to ship and staging's checks passed. */
export const defaultPick = (candidate: ReleaseCandidate) => candidate.ahead > 0 && candidate.checks === "passed";
/** It can be ticked at all when it has something to ship and staging's checks aren't failing or running. */
export const canPick = (candidate: ReleaseCandidate) => candidate.ahead > 0 && candidate.checks !== "failed" && candidate.checks !== "running";

type Phase = "closed" | "loading" | "pick" | "confirm" | "starting" | "running" | "error";

/**
 * Release to production (#399): a button for the Release gap panel and its dialog.
 * Pick (live preview) → confirm (names what ships) → running (per-repository
 * results from the platform release workflow) → done. Nothing is dispatched
 * before the confirm button. `onFinished` reloads the dashboard after a run ends.
 */
export function ReleaseButton({ onFinished }: { onFinished?: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [phase, setPhase] = useState<Phase>("closed");
  const [preview, setPreview] = useState<ReleasePreview | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [run, setRun] = useState<ReleaseRun | null>(null);
  const [runRef, setRunRef] = useState<{ id: number | null; since: string; url: string } | null>(null);
  const [error, setError] = useState("");

  // Move focus to the heading on each step, so a screen reader hears where it is.
  useEffect(() => { if (phase !== "closed") headingRef.current?.focus(); }, [phase]);

  const open = async () => {
    dialogRef.current?.showModal();
    setPhase("loading");
    setError("");
    setRun(null);
    setRunRef(null);
    const { data, error: problem } = await requestJson<ReleasePreview>(RELEASE_API, { headers: { Accept: "application/json" }, cache: "no-store" });
    if (!data) { setError(problem ?? "The release preview couldn’t be read."); setPhase("error"); return; }
    setPreview(data);
    // Nothing is ticked while releases aren't set up, so the dialog never suggests a release it can't start.
    setPicked(data.configured ? data.candidates.filter(defaultPick).map((candidate) => candidate.repo) : []);
    if (data.lastRun?.status === "running") {
      setRun(data.lastRun);
      setRunRef({ id: data.lastRun.id, since: data.lastRun.startedAt, url: data.lastRun.url });
      setPhase("running");
    } else setPhase("pick");
  };

  const close = () => {
    const finished = run?.status === "done";
    dialogRef.current?.close();
    setPhase("closed");
    if (finished) onFinished?.();
  };

  const start = async () => {
    if (!preview) return;
    setPhase("starting");
    setError("");
    const releases = preview.candidates.filter((candidate) => picked.includes(candidate.repo)).map((candidate) => ({ repo: candidate.repo, sha: candidate.sha }));
    const { data, error: problem } = await requestJson<{ runId: number | null; runUrl: string; startedAt: string }>(RELEASE_API, {
      method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ releases }),
    });
    if (!data) { setError(problem ?? "The release didn’t start. Nothing was released."); setPhase("confirm"); return; }
    setRunRef({ id: data.runId, since: data.startedAt, url: data.runUrl });
    setPhase("running");
  };

  // Poll the run while it is running and the dialog is open.
  const poll = useCallback(async () => {
    if (!runRef) return;
    const query = runRef.id ? `id=${runRef.id}` : `since=${encodeURIComponent(runRef.since)}`;
    const { data } = await requestJson<{ run: ReleaseRun | null }>(`${RELEASE_API}/run?${query}`, { headers: { Accept: "application/json" }, cache: "no-store" });
    if (data?.run) {
      setRun(data.run);
      if (!runRef.id) setRunRef({ ...runRef, id: data.run.id, url: data.run.url || runRef.url });
    }
  }, [runRef]);
  useEffect(() => {
    if (phase !== "running" || run?.status === "done") return;
    // First read right away (on the next tick), then every POLL_MS.
    const first = window.setTimeout(() => void poll(), 0);
    const timer = window.setInterval(() => void poll(), POLL_MS);
    return () => { window.clearTimeout(first); window.clearInterval(timer); };
  }, [phase, poll, run?.status]);

  const chosen = preview?.candidates.filter((candidate) => picked.includes(candidate.repo)) ?? [];
  const waiting = preview?.candidates.filter((candidate) => candidate.ahead > 0) ?? [];
  const toggle = (repo: string) => setPicked((now) => (now.includes(repo) ? now.filter((name) => name !== repo) : [...now, repo]));
  const runRows = (() => {
    if (!run) return chosen.map((candidate) => ({ repo: candidate.repo, result: "queued" as RepoResult, url: runRef?.url ?? "" }));
    if (run.repos.length || !chosen.length) return run.repos;
    return chosen.map((candidate) => ({ repo: candidate.repo, result: "queued" as RepoResult, url: run.url }));
  })();
  const counts = (result: RepoResult) => runRows.filter((row) => row.result === result).length;
  const done = run?.status === "done";
  const heading = phase === "confirm" || phase === "starting" ? "Confirm the release"
    : phase === "running" ? (done ? "Release finished" : "Releasing to production") : "Release to production";

  return (
    <>
      <div className="dash-release-bar">
        <button type="button" className="studio-button dash-release-open" onClick={() => void open()}>
          Release to production…
        </button>
        <p className="dash-muted">Shows what ships and asks before anything merges.</p>
      </div>
      <dialog ref={dialogRef} className="home-history ws-history dash-release" aria-labelledby="dash-release-heading" onClose={() => { if (phase !== "closed") close(); }}>
        <div className="ws-history-head">
          <h2 id="dash-release-heading" ref={headingRef} tabIndex={-1}>{heading}</h2>
          <button type="button" className="home-remove" onClick={close}>{done ? "Done" : "Close"}</button>
        </div>

        {phase === "loading" ? <p className="dash-muted" role="status">Reading staging in every repository…</p> : null}
        {phase === "error" ? <p className="dash-release-error" role="alert">{error}</p> : null}

        {phase === "pick" && preview ? (
          <>
            {!preview.configured ? (
              <p className="dash-release-error" role="alert"><b>Not set up yet.</b> {preview.setup}</p>
            ) : null}
            <p className="dash-release-lead"><b>What ships:</b> {waiting.length ? `${plural(waiting.length, "repository has", "repositories have")} work on staging that production doesn’t have.` : "Every repository is already released."}</p>
            {waiting.length ? (
              <fieldset className="dash-release-pick">
                <legend>Repositories to release</legend>
                <ul className="dash-list">
                  {waiting.map((candidate) => {
                    const check = CHECK_LABEL[candidate.checks];
                    const id = `dash-release-${candidate.repo.replace(/[^A-Za-z0-9]/g, "-")}`;
                    return (
                      <li key={candidate.repo} className="dash-release-row">
                        <input type="checkbox" id={id} checked={picked.includes(candidate.repo)} disabled={!canPick(candidate) || !preview.configured} onChange={() => toggle(candidate.repo)} aria-describedby={`${id}-detail`} />
                        <label htmlFor={id}><b>{short(candidate.repo)}</b></label>
                        <span id={`${id}-detail`} className="dash-release-detail">
                          <span>{plural(candidate.ahead, "commit", "commits")} · {plural(candidate.stories.length, "story", "stories")} into {candidate.production}</span>
                          <span className={`dash-chip dash-chip-${check.tone}`}>{check.text}</span>
                          <a href={candidate.compareUrl} target="_blank" rel="noopener noreferrer">Compare<span className="visually-hidden"> {short(candidate.repo)} staging with {candidate.production} (opens in a new tab)</span></a>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </fieldset>
            ) : null}
            {preview.skipped.length ? <p className="dash-muted">Not releasable here: {preview.skipped.map((row) => `${short(row.repo)} (${row.reason.toLowerCase()})`).join(", ")}.</p> : null}
            {preview.lastRun ? <p className="dash-muted">Last release run: <a href={preview.lastRun.url} target="_blank" rel="noopener noreferrer">{new Date(preview.lastRun.startedAt).toLocaleString()}<span className="visually-hidden"> (opens in a new tab)</span></a>.</p> : null}
            <div className="dash-release-actions">
              <button type="button" className="studio-button" disabled={!chosen.length || !preview.configured} onClick={() => setPhase("confirm")}>Review {chosen.length ? plural(chosen.length, "repository", "repositories") : "release"}</button>
            </div>
          </>
        ) : null}

        {(phase === "confirm" || phase === "starting") && preview ? (
          <>
            <p className="dash-release-lead"><b>You’re about to release {plural(chosen.length, "repository", "repositories")} to production.</b> Each gets a release PR from the exact staging commit shown, merged once its checks pass. Repositories that deploy on merge, like this portfolio, go live.</p>
            <ul className="dash-list dash-release-confirm">
              {chosen.map((candidate) => (
                <li key={candidate.repo}>
                  <b>{short(candidate.repo)}</b> → {candidate.production} at <code>{candidate.sha.slice(0, 7)}</code>
                  {candidate.stories.length ? <ul className="dash-files">{candidate.stories.map((story) => <li key={story.number}>#{story.number} {story.title}</li>)}</ul> : null}
                </li>
              ))}
            </ul>
            {error ? <p className="dash-release-error" role="alert">{error}</p> : null}
            <div className="dash-release-actions">
              <button type="button" className="studio-button studio-button-secondary" disabled={phase === "starting"} onClick={() => { setError(""); setPhase("pick"); }}>Back</button>
              <button type="button" className="studio-button" disabled={phase === "starting"} onClick={() => void start()}>{phase === "starting" ? "Starting…" : `Release ${plural(chosen.length, "repository", "repositories")}`}</button>
            </div>
          </>
        ) : null}

        {phase === "running" ? (
          <>
            <p className="dash-release-lead" role="status" aria-live="polite">
              {done
                ? (run?.refused ? <><b>The release didn’t start:</b> the workflow refused the request. Open the run for the reason.</> : <><b>Finished:</b> {counts("released")} released · {counts("nothing")} with nothing to release · {counts("blocked")} blocked.</>)
                : <><b>Running:</b> checks can take a few minutes per repository. You can close this; opening it again shows the run.</>}
            </p>
            <ul className="dash-list dash-release-results">
              {runRows.map((row) => {
                const label = RESULT_LABEL[row.result];
                return (
                  <li key={row.repo} className="dash-release-row">
                    <b>{short(row.repo)}</b>
                    <span className={`dash-chip dash-chip-${label.tone}`}>{label.text}</span>
                    {row.url ? <a href={row.url} target="_blank" rel="noopener noreferrer">{row.result === "blocked" ? "See why" : "Details"}<span className="visually-hidden"> for {short(row.repo)} (opens in a new tab)</span></a> : null}
                  </li>
                );
              })}
            </ul>
            {runRef?.url || run?.url ? <p className="dash-muted"><a href={run?.url || runRef?.url} target="_blank" rel="noopener noreferrer">Open the release run on GitHub<span className="visually-hidden"> (opens in a new tab)</span></a></p> : null}
          </>
        ) : null}
      </dialog>
    </>
  );
}
