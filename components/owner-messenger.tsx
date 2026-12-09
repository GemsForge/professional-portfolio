"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { INQUIRY_STATUSES, LIMITS, OWNER_INQUIRY_API, REPLY_FROM, STATUS_LABELS, replyComposeUrl, type InquiryStatus } from "@/lib/inquiry-content";
import {
  CHANNEL_LABELS, CHANNELS, OWNER_MESSENGER_API, buildTimeline, describeEvent, templateReplyUrl,
  type Conversation, type ReplyKind, type TimelineEvent, type TimelineMessage,
} from "@/lib/messenger-content";
import { requestJson } from "@/lib/homepage-content";

const JSON_HEADERS = { Accept: "application/json", "Content-Type": "application/json" };
type Filter = "open" | "all" | InquiryStatus;
type ChannelFilter = "" | (typeof CHANNELS)[number];

/** A message in a thread, with the per-message fields the inspector edits. */
interface ThreadMessage extends TimelineMessage { nextAction: string; consentAt: string; consentVersion: string }
interface Thread {
  conversation: { email: string; name: string; status: InquiryStatus; topic: string; latestId: string; messageCount: number };
  messages: ThreadMessage[];
  events: TimelineEvent[];
}

const when = (iso: string) => new Date(iso).toLocaleString();

/** "3 days", "5 hours": how long a sender has waited, for the list. */
function waited(since: string, now = Date.now()): string {
  const hours = Math.max(0, Math.floor((now - Date.parse(since)) / 3_600_000));
  if (hours < 1) return "under an hour";
  if (hours < 48) return `${hours} hour${hours === 1 ? "" : "s"}`;
  return `${Math.floor(hours / 24)} days`;
}

/**
 * Owner Messenger (#251): every message people send the owner, as one
 * conversation per sender. Grows the #167 inbox, modeled on the Tax Client
 * Platform inbox.
 *
 * Layout (#235 panels), three columns that stack on phones:
 * - Conversations: filter by status and channel, search every message; each
 *   row shows the channels used, message count, and how long a new message
 *   has waited.
 * - Thread: messages, notes, status changes, and reply handoffs in time
 *   order, then the reply bar: a plain Gmail reply from `REPLY_FROM`, or the
 *   "What I need from you" template prefilled in Templates, which can save it
 *   as a Gmail draft. Nothing is sent from here (#167 owner decision).
 * - Follow-up: conversation status, then the chosen message's status, next
 *   action, private note, and delete. Single-message changes use the #167 API.
 */
export function OwnerMessenger() {
  const [filter, setFilter] = useState<Filter>("open");
  const [channel, setChannel] = useState<ChannelFilter>("");
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<Conversation[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [thread, setThread] = useState<Thread | null>(null);
  /** Message the follow-up tools act on; defaults to the latest. */
  const [focusId, setFocusId] = useState("");
  const [nextAction, setNextAction] = useState("");
  const [note, setNote] = useState("");
  const [message, setMessage] = useState("");
  const [setup, setSetup] = useState(false);
  const [busy, setBusy] = useState(true);
  /** Thread heading; focus moves here when a conversation opens (the list sits above it on phones). */
  const threadHeading = useRef<HTMLHeadingElement>(null);

  /** Loads the first page, or with `before` appends the next, older page. */
  const load = useCallback(async (status: Filter, via: ChannelFilter, q: string, before?: string) => {
    const params = new URLSearchParams();
    if (status !== "open") params.set("status", status);
    if (via) params.set("channel", via);
    if (q.trim()) params.set("q", q.trim());
    if (before) params.set("before", before);
    const response = await fetch(`${OWNER_MESSENGER_API}?${params}`, { headers: { Accept: "application/json" }, cache: "no-store" }).catch(() => null);
    const body = response ? await response.json().catch(() => ({})) as { conversations?: Conversation[]; nextCursor?: string | null; counts?: Record<string, number>; error?: string; setup?: boolean } : {};
    if (response?.ok && body.conversations) {
      const page = body.conversations;
      setItems((current) => (before ? [...current, ...page.filter((item) => !current.some((seen) => seen.email === item.email))] : page));
      setNextCursor(body.nextCursor ?? null);
      setCounts(body.counts ?? {});
    } else {
      setSetup(Boolean(body.setup));
      setMessage(body.error ?? "Could not load the Messenger.");
    }
    setBusy(false);
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => (active ? load("open", "", "") : null));
    return () => { active = false; };
  }, [load]);

  const reload = () => load(filter, channel, query);

  /** Opens one conversation; `keepFocusId` keeps the chosen message after a change. */
  const open = async (email: string, notice = "", moveFocus = false, keepFocusId = "") => {
    const { data, error } = await requestJson<Thread>(`${OWNER_MESSENGER_API}/thread?${new URLSearchParams({ email })}`, { headers: { Accept: "application/json" }, cache: "no-store" });
    if (!data) { setMessage(error ?? "Could not open that conversation."); return; }
    setThread(data);
    const chosen = data.messages.find((item) => item.id === keepFocusId) ?? data.messages[data.messages.length - 1];
    setFocusId(chosen?.id ?? "");
    setNextAction(chosen?.nextAction ?? "");
    setNote("");
    setMessage(notice);
    if (moveFocus) requestAnimationFrame(() => threadHeading.current?.focus());
  };

  const focused = thread?.messages.find((item) => item.id === focusId) ?? null;
  const timeline = useMemo(() => (thread ? buildTimeline(thread.messages, thread.events) : []), [thread]);

  /** Picks the message the follow-up tools act on. */
  const choose = (id: string) => {
    const chosen = thread?.messages.find((item) => item.id === id);
    if (!chosen) return;
    setFocusId(id);
    setNextAction(chosen.nextAction);
  };

  /** One change to the chosen message through the #167 API, then a refresh. */
  const changeMessage = async (body: Record<string, string>, done: string) => {
    if (!thread || !focused) return;
    setBusy(true);
    const { data, error } = await requestJson(`${OWNER_INQUIRY_API}/${focused.id}`, { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify(body) });
    if (data) await open(thread.conversation.email, done, false, focused.id);
    else setMessage(error ?? "Could not save.");
    await reload();
  };

  /** Sets one status on every message in the conversation. */
  const changeConversation = async (status: string) => {
    if (!thread) return;
    setBusy(true);
    const { data, error } = await requestJson(`${OWNER_MESSENGER_API}/thread?${new URLSearchParams({ email: thread.conversation.email })}`, { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify({ status }) });
    if (data) await open(thread.conversation.email, "Conversation status updated.", false, focusId);
    else setMessage(error ?? "Could not save.");
    await reload();
  };

  const remove = async () => {
    if (!thread || !focused || !window.confirm(`Delete this message from ${thread.conversation.name}? This cannot be undone.`)) return;
    setBusy(true);
    const { data, error } = await requestJson(`${OWNER_INQUIRY_API}/${focused.id}`, { method: "DELETE", headers: JSON_HEADERS, body: "{}" });
    if (data && thread.messages.length > 1) await open(thread.conversation.email, "Message deleted.");
    else if (data) { setThread(null); setMessage("Message deleted. That was the last one in the conversation."); }
    else setMessage(error ?? "Could not delete.");
    await reload();
  };

  /** Records the reply handoff; the link itself opens Gmail or Templates. */
  const replyOpened = (kind: ReplyKind) => {
    if (!thread) return;
    const email = thread.conversation.email;
    void requestJson(`${OWNER_MESSENGER_API}/thread/reply-opened?${new URLSearchParams({ email })}`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ kind }), keepalive: true })
      .then(() => (kind === "plain" ? open(email, "Reply draft opened in Gmail.", false, focusId) : undefined));
  };

  const search = (event: FormEvent) => { event.preventDefault(); setBusy(true); void reload(); };

  if (setup) {
    return (
      <div className="home-load-error" role="alert">
        <h2>The Messenger isn’t set up yet</h2>
        <p>{message} Until it is, the Contact page shows only the email link and no Gmail messages are read.</p>
      </div>
    );
  }

  const conversation = thread?.conversation;
  const latest = thread?.messages[thread.messages.length - 1];
  return (
    <div className="inbox messenger ws-editor">
      <p className="home-status" role="status" aria-live="polite">{message}</p>
      <div className="ws-grid ws-grid-inbox">
        <section className="inbox-list-pane" aria-labelledby="inbox-list-heading">
          <form className="inbox-tools" role="search" aria-label="Find conversations" onSubmit={search}>
            <div className="home-field">
              <label htmlFor="inbox-filter">Show</label>
              <select id="inbox-filter" value={filter} onChange={(event) => { const value = event.currentTarget.value as Filter; setFilter(value); setBusy(true); void load(value, channel, query); }}>
                <option value="open">Everything except spam</option>
                <option value="all">Everything</option>
                {INQUIRY_STATUSES.map((status) => <option key={status} value={status}>{STATUS_LABELS[status]} ({counts[status] ?? 0})</option>)}
              </select>
            </div>
            <div className="home-field">
              <label htmlFor="inbox-channel">From</label>
              <select id="inbox-channel" value={channel} onChange={(event) => { const value = event.currentTarget.value as ChannelFilter; setChannel(value); setBusy(true); void load(filter, value, query); }}>
                <option value="">Every channel</option>
                {CHANNELS.map((item) => <option key={item} value={item}>{CHANNEL_LABELS[item]}</option>)}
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
          <h2 id="inbox-list-heading">Conversations ({items.length}{nextCursor ? "+" : ""})</h2>
          {items.length ? (
            <ul className="inbox-list">
              {items.map((item) => (
                <li key={item.email}>
                  <button type="button" className="inbox-item" aria-current={item.email === conversation?.email ? "true" : undefined} onClick={() => void open(item.email, "", true)}>
                    <span className="inbox-item-top"><strong>{item.name}</strong><span className={`inbox-badge inbox-badge-${item.status}`}>{STATUS_LABELS[item.status]}</span></span>
                    <span className="messenger-topic">{item.topic}</span>
                    <span className="messenger-preview">{item.preview}</span>
                    <span className="messenger-meta">
                      {item.channels.map((via) => <span key={via} className="messenger-channel">{CHANNEL_LABELS[via]}</span>)}
                      <span>{item.messageCount} message{item.messageCount === 1 ? "" : "s"} · {when(item.lastAt)}</span>
                    </span>
                    {item.waitingSince ? <span className="inbox-next">Waiting {waited(item.waitingSince)}</span> : null}
                    {item.nextAction ? <span className="inbox-next">Next: {item.nextAction}</span> : null}
                  </button>
                </li>
              ))}
            </ul>
          ) : <p className="home-hint">{busy ? "Loading…" : "No conversations match."}</p>}
          {nextCursor ? (
            <button type="button" className="studio-button studio-button-secondary" disabled={busy}
              onClick={() => { setBusy(true); void load(filter, channel, query, nextCursor); }}>Load older conversations</button>
          ) : null}
        </section>

        <section aria-labelledby="inbox-detail-heading" className="inbox-detail ws-pane">
          {conversation && latest ? (
            <>
              <h2 id="inbox-detail-heading" ref={threadHeading} tabIndex={-1}>{conversation.name}</h2>
              <p className="home-hint">{conversation.email} · {conversation.messageCount} message{conversation.messageCount === 1 ? "" : "s"}</p>
              <ol className="messenger-thread" aria-label={`Conversation with ${conversation.name}, oldest first`}>
                {timeline.map((item) => item.type === "message" ? (
                  <li key={item.key} className={`messenger-bubble${item.message.id === focusId ? " messenger-bubble-chosen" : ""}`}>
                    <p className="messenger-bubble-head">
                      <span className="messenger-channel">{CHANNEL_LABELS[item.message.channel] ?? item.message.channel}</span>
                      <strong>{item.message.topic}</strong>
                      <time dateTime={item.message.createdAt}>{when(item.message.createdAt)}</time>
                    </p>
                    <p className="inbox-message">{item.message.message}</p>
                    <button type="button" className="messenger-choose" aria-pressed={item.message.id === focusId} onClick={() => choose(item.message.id)}>
                      {item.message.id === focusId ? "Follow-up tools show this message" : "Show follow-up for this message"}
                    </button>
                  </li>
                ) : (
                  <li key={item.key} className={`messenger-event messenger-event-${item.event.kind}`}>
                    <time dateTime={item.event.at}>{when(item.event.at)}</time> · {item.event.kind === "note" ? <strong>Note: </strong> : null}{describeEvent(item.event)}
                  </li>
                ))}
              </ol>
              <div className="home-actions messenger-reply" aria-label="Reply">
                <a className="studio-button" href={replyComposeUrl({ email: conversation.email, topic: latest.topic, name: conversation.name })} target="_blank" rel="noopener noreferrer" onClick={() => replyOpened("plain")}>
                  Reply from {REPLY_FROM}<span className="visually-hidden"> (opens Gmail in a new tab)</span>
                </a>
                <a className="studio-button studio-button-secondary" href={templateReplyUrl({ email: conversation.email, name: conversation.name, topic: latest.topic })} onClick={() => replyOpened("template")}>
                  Reply with template
                </a>
              </div>
              <p className="home-hint">Plain replies open Gmail; templates can be saved as a Gmail draft from Templates. You check and send them in Gmail. Nothing is sent from the Messenger.</p>
            </>
          ) : (
            <>
              <h2 id="inbox-detail-heading">Conversation</h2>
              <p className="home-hint">Choose a conversation to read it.</p>
            </>
          )}
        </section>

        {conversation && focused ? (
          <aside className="ws-inspector inbox-inspector" aria-labelledby="inbox-inspector-heading">
            <h2 id="inbox-inspector-heading">Follow-up</h2>
            <div className="home-field">
              <label htmlFor="messenger-conversation-status">Whole conversation</label>
              <select id="messenger-conversation-status" value={conversation.status} disabled={busy} onChange={(event) => void changeConversation(event.currentTarget.value)}>
                {INQUIRY_STATUSES.map((status) => <option key={status} value={status}>{STATUS_LABELS[status]}</option>)}
              </select>
            </div>
            <h3>Chosen message</h3>
            <p className="home-hint">{focused.topic} · {when(focused.createdAt)} · {CHANNEL_LABELS[focused.channel] ?? focused.channel}{focused.consentVersion !== "email" ? ` · consent ${focused.consentVersion}` : ""}</p>
            <div className="home-field">
              <label htmlFor="inbox-status">Status</label>
              <select id="inbox-status" value={focused.status} disabled={busy} onChange={(event) => void changeMessage({ status: event.currentTarget.value }, "Status updated.")}>
                {INQUIRY_STATUSES.map((status) => <option key={status} value={status}>{STATUS_LABELS[status]}</option>)}
              </select>
            </div>
            <form className="home-field" onSubmit={(event) => { event.preventDefault(); void changeMessage({ nextAction }, "Next action saved."); }}>
              <label htmlFor="inbox-next">Next action</label>
              <input id="inbox-next" maxLength={LIMITS.nextAction} value={nextAction} onChange={(event) => setNextAction(event.currentTarget.value)} />
              <button type="submit" className="studio-button studio-button-secondary" disabled={busy}>Save next action</button>
            </form>
            <form className="home-field" onSubmit={(event) => { event.preventDefault(); if (note.trim()) void changeMessage({ note }, "Note added."); }}>
              <label htmlFor="inbox-note">Private note</label>
              <textarea id="inbox-note" rows={3} maxLength={LIMITS.note} value={note} onChange={(event) => setNote(event.currentTarget.value)} />
              <button type="submit" className="studio-button studio-button-secondary" disabled={busy || !note.trim()}>Add note</button>
            </form>
            <button type="button" className="studio-button studio-button-secondary" disabled={busy} onClick={() => void remove()}>Delete this message</button>
          </aside>
        ) : null}
      </div>
    </div>
  );
}
