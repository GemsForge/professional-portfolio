"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { INQUIRY_STATUSES, LIMITS, OWNER_INQUIRY_API, REPLY_FROM, STATUS_LABELS, replyComposeUrl, type InquiryStatus } from "@/lib/inquiry-content";
import type { Inquiry, InquiryEvent } from "@/lib/inquiry-server";
import { requestJson } from "@/lib/homepage-content";

const JSON_HEADERS = { Accept: "application/json", "Content-Type": "application/json" };
type Filter = "open" | "all" | InquiryStatus;

const when = (iso: string) => new Date(iso).toLocaleString();

/**
 * Owner inbox for Contact form messages (#167).
 *
 * Panel layout (#235), in three columns that stack on phones:
 * - List: filtered by status (spam hidden unless chosen) and searched across
 *   name, email, message, and next action. On wide screens it scrolls on its
 *   own so the open message stays in view.
 * - Message: the sender's details and text, a Gmail reply handoff that writes
 *   from `REPLY_FROM`, and delete.
 * - Inspector: status, next action, private notes, and audit history. Every change goes to
 * `lib/inquiry-server.ts`, which checks the owner and records an audit event.
 */
export function OwnerInbox() {
  const [filter, setFilter] = useState<Filter>("open");
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<Inquiry[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [selected, setSelected] = useState<{ inquiry: Inquiry; events: InquiryEvent[] } | null>(null);
  const [nextAction, setNextAction] = useState("");
  const [note, setNote] = useState("");
  const [message, setMessage] = useState("");
  const [setup, setSetup] = useState(false);
  const [busy, setBusy] = useState(true);
  /** `before` cursor for the next, older page, or null when the list is complete. */
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  /** Detail heading; focus moves here when a message opens, so keyboard and screen reader users land on it (the list sits above it on phones). */
  const detailHeading = useRef<HTMLHeadingElement>(null);

  /** Loads the first page, or with `before` appends the next, older page (50 per page). */
  const load = useCallback(async (status: Filter, q: string, before?: string) => {
    const params = new URLSearchParams();
    if (status !== "open") params.set("status", status);
    if (q.trim()) params.set("q", q.trim());
    if (before) params.set("before", before);
    const response = await fetch(`${OWNER_INQUIRY_API}?${params}`, { headers: { Accept: "application/json" }, cache: "no-store" }).catch(() => null);
    const body = response ? await response.json().catch(() => ({})) as { inquiries?: Inquiry[]; nextCursor?: string | null; counts?: Record<string, number>; error?: string; setup?: boolean } : {};
    if (response?.ok && body.inquiries) {
      const page = body.inquiries;
      setItems((current) => (before ? [...current, ...page.filter((item) => !current.some((seen) => seen.id === item.id))] : page));
      setNextCursor(body.nextCursor ?? null);
      setCounts(body.counts ?? {});
    } else {
      setSetup(Boolean(body.setup));
      setMessage(body.error ?? "Could not load the inbox.");
    }
    setBusy(false);
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => (active ? load("open", "") : null));
    return () => { active = false; };
  }, [load]);

  /** Loads one message; `notice` is announced afterwards (for example a save confirmation). `focus` moves focus to the message. */
  const open = async (id: string, notice = "", focus = false) => {
    const { data, error } = await requestJson<{ inquiry: Inquiry; events: InquiryEvent[] }>(`${OWNER_INQUIRY_API}/${id}`, { headers: { Accept: "application/json" }, cache: "no-store" });
    if (!data) { setMessage(error ?? "Could not open that message."); return; }
    setSelected(data);
    setNextAction(data.inquiry.nextAction);
    setNote("");
    setMessage(notice);
    if (focus) requestAnimationFrame(() => detailHeading.current?.focus());
  };

  /** Sends one change, then refreshes the message and the list. */
  const change = async (body: Record<string, string>, done: string) => {
    if (!selected) return;
    setBusy(true);
    const { data, error } = await requestJson<{ inquiry: Inquiry }>(`${OWNER_INQUIRY_API}/${selected.inquiry.id}`, { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify(body) });
    // Refresh first, then announce, so the confirmation is not cleared by the reload.
    if (data) await open(selected.inquiry.id, done);
    else setMessage(error ?? "Could not save.");
    await load(filter, query);
  };

  const search = (event: FormEvent) => { event.preventDefault(); setBusy(true); void load(filter, query); };

  const remove = async () => {
    if (!selected || !window.confirm(`Delete the message from ${selected.inquiry.name}? This cannot be undone.`)) return;
    setBusy(true);
    const { data, error } = await requestJson(`${OWNER_INQUIRY_API}/${selected.inquiry.id}`, { method: "DELETE", headers: JSON_HEADERS, body: "{}" });
    setMessage(data ? "Message deleted." : error ?? "Could not delete.");
    if (data) setSelected(null);
    await load(filter, query);
  };

  /** Records the handoff; the link itself opens Gmail in a new tab. */
  const replyOpened = () => {
    if (!selected) return;
    void requestJson(`${OWNER_INQUIRY_API}/${selected.inquiry.id}/reply-opened`, { method: "POST", headers: JSON_HEADERS, body: "{}" }).then(() => open(selected.inquiry.id, "Reply draft opened in Gmail."));
  };

  if (setup) {
    return (
      <div className="home-load-error" role="alert">
        <h2>The inbox isn’t set up yet</h2>
        <p>{message} Until it is, the Contact page shows only the email link.</p>
      </div>
    );
  }

  const inquiry = selected?.inquiry;
  return (
    <div className="inbox ws-editor">
      <p className="home-status" role="status" aria-live="polite">{message}</p>
      <div className="ws-grid ws-grid-inbox">
        <section className="inbox-list-pane" aria-labelledby="inbox-list-heading">
          <form className="inbox-tools" role="search" aria-label="Find messages" onSubmit={search}>
            <div className="home-field">
              <label htmlFor="inbox-filter">Show</label>
              <select id="inbox-filter" value={filter} onChange={(event) => { const value = event.currentTarget.value as Filter; setFilter(value); setBusy(true); void load(value, query); }}>
                <option value="open">Everything except spam</option>
                <option value="all">Everything</option>
                {INQUIRY_STATUSES.map((status) => <option key={status} value={status}>{STATUS_LABELS[status]} ({counts[status] ?? 0})</option>)}
              </select>
            </div>
            <div className="inbox-search">
              <div className="home-field">
                <label htmlFor="inbox-search">Search</label>
                <input id="inbox-search" type="search" maxLength={LIMITS.search} value={query} onChange={(event) => setQuery(event.currentTarget.value)} />
              </div>
              <button type="submit" className="studio-button studio-button-secondary" disabled={busy}>Search</button>
            </div>
          </form>
          <h2 id="inbox-list-heading">Messages ({items.length}{nextCursor ? "+" : ""})</h2>
          {items.length ? (
            <ul className="inbox-list">
              {items.map((item) => (
                <li key={item.id}>
                  <button type="button" className="inbox-item" aria-current={item.id === inquiry?.id ? "true" : undefined} onClick={() => void open(item.id, "", true)}>
                    <span className="inbox-item-top"><strong>{item.name}</strong><span className={`inbox-badge inbox-badge-${item.status}`}>{STATUS_LABELS[item.status]}</span></span>
                    <span>{item.topic} · {when(item.createdAt)}</span>
                    {item.nextAction ? <span className="inbox-next">Next: {item.nextAction}</span> : null}
                  </button>
                </li>
              ))}
            </ul>
          ) : <p className="home-hint">{busy ? "Loading…" : "No messages match."}</p>}
          {nextCursor ? (
            <button type="button" className="studio-button studio-button-secondary" disabled={busy}
              onClick={() => { setBusy(true); void load(filter, query, nextCursor); }}>Load older messages</button>
          ) : null}
        </section>

        <section aria-labelledby="inbox-detail-heading" className="inbox-detail ws-pane">
          {inquiry ? (
            <>
              <h2 id="inbox-detail-heading" ref={detailHeading} tabIndex={-1}>{inquiry.name}</h2>
              <dl className="home-state">
                <div><dt>Email</dt><dd>{inquiry.email}</dd></div>
                <div><dt>About</dt><dd>{inquiry.topic}</dd></div>
                <div><dt>Received</dt><dd>{when(inquiry.createdAt)}</dd></div>
                <div><dt>Consent</dt><dd>{when(inquiry.consentAt)} (wording {inquiry.consentVersion})</dd></div>
              </dl>
              <p className="inbox-message">{inquiry.message}</p>
              <div className="home-actions">
                <a className="studio-button" href={replyComposeUrl(inquiry)} target="_blank" rel="noopener noreferrer" onClick={replyOpened}>
                  Reply from {REPLY_FROM}<span className="visually-hidden"> (opens Gmail in a new tab)</span>
                </a>
                <button type="button" className="studio-button studio-button-secondary" disabled={busy} onClick={() => void remove()}>Delete</button>
              </div>
            </>
          ) : (
            <>
              <h2 id="inbox-detail-heading">Message</h2>
              <p className="home-hint">Choose a message to read it.</p>
            </>
          )}
        </section>

        {/* Follow-up tools for the open message; shown only once one is chosen. */}
        {inquiry ? (
          <aside className="ws-inspector inbox-inspector" aria-labelledby="inbox-inspector-heading">
            <h2 id="inbox-inspector-heading">Follow-up</h2>
            <div className="home-field">
              <label htmlFor="inbox-status">Status</label>
              <select id="inbox-status" value={inquiry.status} disabled={busy} onChange={(event) => void change({ status: event.currentTarget.value }, "Status updated.")}>
                {INQUIRY_STATUSES.map((status) => <option key={status} value={status}>{STATUS_LABELS[status]}</option>)}
              </select>
            </div>
            <form className="home-field" onSubmit={(event) => { event.preventDefault(); void change({ nextAction }, "Next action saved."); }}>
              <label htmlFor="inbox-next">Next action</label>
              <input id="inbox-next" maxLength={LIMITS.nextAction} value={nextAction} onChange={(event) => setNextAction(event.currentTarget.value)} />
              <button type="submit" className="studio-button studio-button-secondary" disabled={busy}>Save next action</button>
            </form>
            <form className="home-field" onSubmit={(event) => { event.preventDefault(); if (note.trim()) void change({ note }, "Note added."); }}>
              <label htmlFor="inbox-note">Private note</label>
              <textarea id="inbox-note" rows={3} maxLength={LIMITS.note} value={note} onChange={(event) => setNote(event.currentTarget.value)} />
              <button type="submit" className="studio-button studio-button-secondary" disabled={busy || !note.trim()}>Add note</button>
            </form>
            <h3>History</h3>
            <ol className="inbox-events">
              {selected.events.map((event) => <li key={event.id}><time dateTime={event.at}>{when(event.at)}</time> · {event.kind}{event.detail ? `: ${event.detail}` : ""}</li>)}
            </ol>
          </aside>
        ) : null}
      </div>
    </div>
  );
}
