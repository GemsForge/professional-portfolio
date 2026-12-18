"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@gemsforge/ui";
import { OWNER_DASHBOARD_API } from "@/lib/owner-dashboard";
import { requestJson } from "@/lib/homepage-content";
import { footerRunLine, footerView, type FooterRead } from "@/lib/owner-dashboard-footers-view";
import type { FooterStatus } from "@/lib/owner-dashboard-footers";

const FOOTERS_API = `${OWNER_DASHBOARD_API}/footers`;
/** How often a running cleanup is re-read. */
const POLL_MS = 15_000;
/** GitHub can take a moment to list a just-dispatched run; until then the tile keeps showing it as running. */
const START_GRACE_MS = 60_000;

/**
 * Live state of the AI footers tile (PORT-312): reads the latest cleanup run on
 * mount, starts one on `start()`, and re-reads every 15 seconds while a run is
 * in progress. A failed read is an error, never a zero.
 */
export function useAiFooters() {
  const [read, setRead] = useState<FooterRead>({ phase: "loading" });
  const [starting, setStarting] = useState(false);
  const [message, setMessage] = useState<{ text: string; url?: string; alert: boolean } | null>(null);
  /** The run this page started, kept as running for {@link START_GRACE_MS} even if GitHub doesn't list it yet. */
  const started = useRef<{ url: string; startedAt: string; at: number } | null>(null);

  const load = useCallback(() => requestJson<FooterStatus>(FOOTERS_API, { headers: { Accept: "application/json" }, cache: "no-store" })
    .then(({ data, error }) => {
      const mine = started.current;
      const pending = data && !data.running && mine && Date.now() - mine.at < START_GRACE_MS;
      setRead(data ? { phase: "ready", status: pending ? { ...data, running: { url: mine.url, startedAt: mine.startedAt } } : data } : { phase: "error", error: error ?? "The cleanup runs couldn’t be read." });
    }), []);

  useEffect(() => { void load(); }, [load]);

  const running = read.phase === "ready" && Boolean(read.status.running);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(timer);
  }, [running, load]);

  const start = async () => {
    setStarting(true);
    setMessage(null);
    const { data, error } = await requestJson<{ runUrl: string; startedAt: string }>(FOOTERS_API, { method: "POST", headers: { Accept: "application/json", "Content-Type": "application/json" }, body: "{}" });
    if (data) {
      started.current = { url: data.runUrl, startedAt: data.startedAt, at: Date.now() };
      setMessage({ text: "Cleanup started. It usually takes a minute or two.", url: data.runUrl, alert: false });
      // Show the run as in progress at once; the next read replaces this with GitHub's own state.
      setRead((current) => current.phase === "ready" ? { phase: "ready", status: { ...current.status, running: { url: data.runUrl, startedAt: data.startedAt } } } : current);
    } else setMessage({ text: error ?? "The cleanup didn’t start. Nothing was changed.", alert: true });
    setStarting(false);
  };

  return { read, starting, message, start };
}

/** Body of the AI footers tile: what the last run did, its link, and "Clean up now". */
export function AiFootersBody({ state }: { state: ReturnType<typeof useAiFooters> }) {
  const { read, starting, message, start } = state;
  const view = footerView(read, new Date(), starting);
  const status = read.phase === "ready" ? read.status : null;
  return (
    <>
      {read.phase === "loading" ? <p className="dash-muted" role="status">Reading the latest cleanup run…</p> : null}
      {read.phase === "error" ? <p className="dash-release-error" role="alert">{read.error}</p> : null}
      {status?.last ? (
        <p className="dash-muted">
          {footerRunLine(status)}{" "}
          <a href={status.last.url} target="_blank" rel="noopener noreferrer">Open the run<span className="visually-hidden"> of the AI footer cleanup on GitHub (opens in a new tab)</span></a>
        </p>
      ) : null}
      {status && !status.last ? <p className="dash-empty">No cleanup run has counts yet. <a href={status.workflowUrl} target="_blank" rel="noopener noreferrer">Open the workflow<span className="visually-hidden"> on GitHub (opens in a new tab)</span></a></p> : null}
      {status?.running && !message ? <p className="dash-muted" role="status">A cleanup is running. <a href={status.running.url} target="_blank" rel="noopener noreferrer">Watch it<span className="visually-hidden"> on GitHub (opens in a new tab)</span></a></p> : null}
      {status && !status.configured ? <p className="dash-muted"><b>Not set up:</b> {status.setup}</p> : null}
      <div className="dash-release-actions">
        <Button disabled={view.button.disabled} onPress={() => void start()}>{view.button.label}</Button>
      </div>
      {message ? (
        <p className={message.alert ? "dash-release-error" : "dash-muted"} role={message.alert ? "alert" : "status"}>
          {message.text}{message.url ? <> <a href={message.url} target="_blank" rel="noopener noreferrer">Open the run<span className="visually-hidden"> on GitHub (opens in a new tab)</span></a></> : null}
        </p>
      ) : null}
    </>
  );
}
