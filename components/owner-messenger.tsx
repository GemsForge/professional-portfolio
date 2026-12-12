"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { EmptyState, Loading } from "@/components/ui-states";
import { INQUIRY_STATUSES, LIMITS, OWNER_INQUIRY_API, REPLY_FROM, STATUS_LABELS, gmailComposeUrl, type InquiryStatus } from "@/lib/inquiry-content";
import {
  CHANNEL_LABELS, CHANNELS, OWNER_MESSENGER_API, QUICK_REPLIES, STATUS_HINTS, ackText, buildTimeline, describeEvent, templateReplyUrl,
  type Conversation, type ReplyKind, type TimelineEvent, type TimelineMessage, type TimelineReply,
} from "@/lib/messenger-content";
import { requestJson } from "@/lib/homepage-content";

const JSON_HEADERS = { Accept: "application/json", "Content-Type": "application/json" };
/** "open" is every status except spam, the default view. */
type View = "open" | InquiryStatus;
type ChannelFilter = "" | (typeof CHANNELS)[number];
/** Composer tabs at the foot of an open conversation. */
type Mode = "reply" | "template" | "note" | "next";

/** A message in a thread, with the per-message fields the API returns. */
interface ThreadMessage extends TimelineMessage { nextAction: string; consentAt: string; consentVersion: string }
interface Thread {
  /** `replySubject`: the subject that keeps your reply in their Gmail thread, or null with no thread yet. */
  conversation: { email: string; name: string; status: InquiryStatus; topic: string; latestId: string; messageCount: number; replySubject: string | null };
  messages: ThreadMessage[];
  events: TimelineEvent[];
  replies: TimelineReply[];
}

/** Stroke icons on a 20px grid, shared with the Capital Tax Pros inbox. */
const ICONS = {
  mail: "M3 5h14v10H3zM3 5l7 6 7-6",
  doc: "M5 2h7l3 3v13H5zM12 2v3h3M8 9h4M8 12h4M8 15h2",
  lock: "M5 9h10v8H5zM7 9V6a3 3 0 0 1 6 0v3",
  flag: "M5 17V3M5 4h9l-2 3 2 3H5",
  chev: "M7 8l3 3 3-3",
  search: "M9 3a6 6 0 1 0 0 12A6 6 0 0 0 9 3zM13.5 13.5 17 17",
  send: "M3 10l14-7-5 14-2-6-7-1z",
  trash: "M4 6h12M8 6V4h4v2M6 6l1 11h6l1-11M9 9v5M11 9v5",
} as const;

/** Decorative icon; the control around it carries the accessible name. */
function Icon({ name, className = "msgr-ico" }: { name: keyof typeof ICONS; className?: string }) {
  return <svg className={className} viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d={ICONS[name]} /></svg>;
}

const when = (iso: string) => new Date(iso).toLocaleString();
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((word) => word[0] ?? "").join("").toUpperCase() || "?";
const firstName = (name: string) => name.trim().split(/\s+/)[0] || "them";
const replySubject = (topic: string) => (/^re:/i.test(topic) ? topic : `Re: ${topic || "your message"}`);

/** "2h", "3d", "Dec 4": a short age for the conversation list. */
function age(iso: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
  if (minutes < 60) return minutes < 1 ? "now" : `${minutes}m`;
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)}h`;
  if (minutes < 14 * 24 * 60) return `${Math.floor(minutes / 1440)}d`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** "3 days", "5 hours": how long a new message has waited. */
function waited(since: string, now = Date.now()): string {
  const hours = Math.max(0, Math.floor((now - Date.parse(since)) / 3_600_000));
  if (hours < 1) return "under an hour";
  if (hours < 48) return `${hours} hour${hours === 1 ? "" : "s"}`;
  return `${Math.floor(hours / 24)} days`;
}

/**
 * Owner Messenger (#251): everyone who writes to the owner, one conversation
 * per sender, laid out like the Capital Tax Pros Messages inbox.
 *
 * - Toolbar: status views (with the New count), a channel filter, and search
 *   across every message.
 * - Conversation cards: avatar, name, message count, status badge, topic and
 *   preview, age. A colored left edge shows the status. One card opens at a
 *   time, in place, and loads its thread.
 * - Open card: a contact bar (address, channels, conversation status), the
 *   thread as chat bubbles (their messages left, your sent replies and draft
 *   handoffs right, private notes centered and dashed, status changes as small
 *   lines), then a composer with tabs: Reply (quick-reply buttons that send a
 *   short acknowledgment without changing the status; Send sends the typed
 *   reply from your Gmail in your Reply design; Open in Gmail is the fallback), Template (prefilled "What I need from
 *   you" in Templates, which can save a Gmail draft), Private note, and Next
 *   action.
 * - Statuses are automatic (`lib/messenger-status.ts`): opening a New
 *   conversation makes it Needs reply, and sending a reply makes it Replied.
 *   The status menu is for Closed, Spam, or a manual correction.
 * - Colors come from the studio theme tokens, so light and dark mode both
 *   follow the site's theme switch.
 */
export function OwnerMessenger() {
  const [view, setView] = useState<View>("open");
  const [channel, setChannel] = useState<ChannelFilter>("");
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<Conversation[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [openEmail, setOpenEmail] = useState("");
  const [thread, setThread] = useState<Thread | null>(null);
  const [mode, setMode] = useState<Mode>("reply");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [note, setNote] = useState("");
  const [nextAction, setNextAction] = useState("");
  const [message, setMessage] = useState("");
  const [setup, setSetup] = useState(false);
  const [busy, setBusy] = useState(true);
  /** The automatic acknowledgment switch; null until the list has loaded. */
  const [autoAck, setAutoAckState] = useState<boolean | null>(null);
  /** Card heads by sender, so focus can return to a card after changes. */
  const heads = useRef(new Map<string, HTMLButtonElement>());
  /**
   * The open conversation and the list it was opened in (view, channel,
   * search). `load` keeps that card when refreshing the same list, so it
   * never vanishes while you read it, but never adds it to a different list.
   */
  const openRef = useRef({ email: "", list: "" });

  /** Loads the first page, or with `before` appends the next, older page. */
  const load = useCallback(async (status: View, via: ChannelFilter, q: string, before?: string) => {
    const params = new URLSearchParams();
    if (status !== "open") params.set("status", status);
    if (via) params.set("channel", via);
    if (q.trim()) params.set("q", q.trim());
    if (before) params.set("before", before);
    const response = await fetch(`${OWNER_MESSENGER_API}?${params}`, { headers: { Accept: "application/json" }, cache: "no-store" }).catch(() => null);
    const data = response ? await response.json().catch(() => ({})) as { conversations?: Conversation[]; nextCursor?: string | null; counts?: Record<string, number>; settings?: { autoAck?: boolean }; error?: string; setup?: boolean } : {};
    if (response?.ok && data.conversations) {
      const page = data.conversations;
      setItems((current) => {
        if (before) return [...current, ...page.filter((item) => !current.some((seen) => seen.email === item.email))];
        // Opening a New card makes it Needs reply; in the New view that would remove it while you read it.
        const open = openRef.current.list === `${status}|${via}|${q}` ? current.find((item) => item.email === openRef.current.email) : undefined;
        return open && !page.some((item) => item.email === open.email) ? [open, ...page] : page;
      });
      setNextCursor(data.nextCursor ?? null);
      setCounts(data.counts ?? {});
      if (typeof data.settings?.autoAck === "boolean") setAutoAckState(data.settings.autoAck);
    } else {
      setSetup(Boolean(data.setup));
      setMessage(data.error ?? "Could not load the Messenger.");
    }
    setBusy(false);
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => (active ? load("open", "", "") : null));
    return () => { active = false; };
  }, [load]);

  const reload = () => load(view, channel, query);

  /** Loads one thread; `fresh` resets the composer for a newly opened card. */
  const fetchThread = async (email: string, notice = "", fresh = false) => {
    const { data, error } = await requestJson<Thread>(`${OWNER_MESSENGER_API}/thread?${new URLSearchParams({ email })}`, { headers: { Accept: "application/json" }, cache: "no-store" });
    if (!data) { setMessage(error ?? "Could not open that conversation."); return; }
    setThread(data);
    setMessage(notice);
    // Keep a kept-open card's status pill in step with the thread (it may have left the current list).
    setItems((current) => current.map((entry) => (entry.email === email ? { ...entry, status: data.conversation.status } : entry)));
    if (fresh) {
      const latest = data.messages[data.messages.length - 1];
      setMode("reply");
      setSubject(data.conversation.replySubject ?? replySubject(latest?.topic ?? data.conversation.topic));
      setBody(`Hi ${firstName(data.conversation.name)},\n\n`);
      setNote("");
      setNextAction(latest?.nextAction ?? "");
    }
  };

  /**
   * Opens a card in place, closing any other; a second click closes it.
   * Opening a New conversation marks it Needs reply first.
   */
  const toggle = (item: Conversation) => {
    const email = item.email;
    if (openEmail === email) { openRef.current = { email: "", list: "" }; setOpenEmail(""); setThread(null); return; }
    openRef.current = { email, list: `${view}|${channel}|${query}` };
    setOpenEmail(email);
    setThread(null);
    if (item.status === "new") {
      void requestJson(`${OWNER_MESSENGER_API}/thread/opened?${new URLSearchParams({ email })}`, { method: "POST", headers: JSON_HEADERS, body: "{}" })
        .then(({ data }) => {
          // Only show Needs reply once the server has recorded it; otherwise the list keeps the true status.
          if (data) setItems((current) => current.map((entry) => (entry.email === email && entry.status === "new" ? { ...entry, status: "triaged", newCount: 0 } : entry)));
          return Promise.all([fetchThread(email, "", true), reload()]);
        });
    } else void fetchThread(email, "", true);
  };

  /**
   * Sends from your Gmail in your reply design. A typed reply makes the
   * conversation Replied; a quick reply (`ack`) only acknowledges, so it
   * keeps needing a real reply.
   */
  const deliver = async (text: string, ack: boolean) => {
    if (!thread || !text.trim()) return;
    setBusy(true);
    const email = thread.conversation.email;
    const { data, error } = await requestJson<{ branded?: boolean }>(`${OWNER_MESSENGER_API}/send`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ to: email, subject, text, ack }) });
    if (data) {
      const look = data.branded === false ? " (plain text: the Reply design draft wasn’t found in Gmail)" : "";
      await fetchThread(email, `${ack ? "Quick reply" : "Reply"} sent to ${thread.conversation.name}${look}.`, !ack);
    } else setMessage(error ?? "Could not send. Nothing was sent.");
    await reload();
  };
  const send = (event: FormEvent) => { event.preventDefault(); void deliver(body, false); };

  const latest = thread?.messages[thread.messages.length - 1] ?? null;
  const timeline = useMemo(() => (thread ? buildTimeline(thread.messages, thread.events, thread.replies ?? []) : []), [thread]);

  /** One change to the latest message through the #167 API, then a refresh. */
  const changeLatest = async (change: Record<string, string>, done: string) => {
    if (!thread || !latest) return false;
    setBusy(true);
    const { data, error } = await requestJson(`${OWNER_INQUIRY_API}/${latest.id}`, { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify(change) });
    if (data) await fetchThread(thread.conversation.email, done);
    else setMessage(error ?? "Could not save.");
    await reload();
    return Boolean(data);
  };

  /** Sets one status on every message in the conversation. */
  const changeStatus = async (status: string) => {
    if (!thread) return;
    setBusy(true);
    const email = thread.conversation.email;
    const { data, error } = await requestJson(`${OWNER_MESSENGER_API}/thread?${new URLSearchParams({ email })}`, { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify({ status }) });
    if (data) await fetchThread(email, `Marked ${STATUS_LABELS[status as InquiryStatus] ?? status}.`);
    else setMessage(error ?? "Could not save.");
    await reload();
  };

  /** Deletes one message (#167); the card closes when it was the last one. */
  const remove = async (item: ThreadMessage) => {
    if (!thread || !window.confirm(`Delete this message from ${thread.conversation.name}? This cannot be undone.`)) return;
    setBusy(true);
    const email = thread.conversation.email;
    const last = thread.messages.length === 1;
    const { data, error } = await requestJson(`${OWNER_INQUIRY_API}/${item.id}`, { method: "DELETE", headers: JSON_HEADERS, body: "{}" });
    if (data && !last) await fetchThread(email, "Message deleted.");
    else if (data) { openRef.current = { email: "", list: "" }; setOpenEmail(""); setThread(null); setMessage("Message deleted. That was the last one in the conversation."); }
    else setMessage(error ?? "Could not delete.");
    await reload();
    if (data && last) heads.current.get(email)?.focus();
  };

  /** Records the reply handoff; the link itself opens Gmail or Templates. */
  const replyOpened = (kind: ReplyKind) => {
    if (!thread) return;
    const email = thread.conversation.email;
    void requestJson(`${OWNER_MESSENGER_API}/thread/reply-opened?${new URLSearchParams({ email })}`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ kind }), keepalive: true })
      .then(() => (kind === "plain" ? fetchThread(email, "Reply opened in Gmail. Check it and send it there.") : undefined));
  };

  /** Turns the automatic acknowledgment on or off. */
  const toggleAutoAck = async (on: boolean) => {
    setAutoAckState(on);
    const { data, error } = await requestJson<{ settings: { autoAck: boolean } }>(`${OWNER_MESSENGER_API}/settings`, { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ autoAck: on }) });
    if (data) { setAutoAckState(data.settings.autoAck); setMessage(data.settings.autoAck ? "Automatic acknowledgments are on." : "Automatic acknowledgments are off. Use the quick replies instead."); }
    else { setAutoAckState(!on); setMessage(error ?? "Could not change that setting."); }
  };

  const pickView = (next: View) => { setView(next); setBusy(true); void load(next, channel, query); };
  const search = (event: FormEvent) => { event.preventDefault(); setBusy(true); void reload(); };

  if (setup) {
    return (
      <div className="home-load-error" role="alert">
        <h2>The Messenger isn’t set up yet</h2>
        <p>{message} Until it is, the Contact page shows only the email link and no Gmail messages are read.</p>
      </div>
    );
  }

  const views: { value: View; label: string }[] = [
    { value: "open", label: "All" },
    ...INQUIRY_STATUSES.map((status) => ({ value: status, label: STATUS_LABELS[status] })),
  ];

  /** The thread and composer inside the open card. */
  const renderBody = (item: Conversation): ReactNode => {
    if (!thread || thread.conversation.email !== item.email || !latest) return <p className="msgr-pad home-hint">Opening…</p>;
    const who = firstName(thread.conversation.name);
    return (
      <>
        <div className="msgr-cbar">
          <div className="msgr-contact">
            <span><Icon name="mail" /> {thread.conversation.email}</span>
            <span>{item.channels.map((via) => CHANNEL_LABELS[via] ?? via).join(" · ")}</span>
          </div>
          <label className="msgr-status">
            <span>Status</span>
            <select value={thread.conversation.status} disabled={busy} onChange={(event) => void changeStatus(event.currentTarget.value)}>
              {INQUIRY_STATUSES.map((value) => <option key={value} value={value}>{STATUS_LABELS[value]}</option>)}
            </select>
          </label>
        </div>

        <ol className="msgr-thread" aria-label={`Conversation with ${thread.conversation.name}, oldest first`}>
          {timeline.map((entry) => {
            if (entry.type === "message") {
              const text = entry.message;
              const full = thread.messages.find((candidate) => candidate.id === text.id);
              return (
                <li key={entry.key} className="msgr-bubble msgr-in">
                  <header>
                    <b>{who} wrote</b>
                    <span>via {CHANNEL_LABELS[text.channel] ?? text.channel}{text.topic ? ` · ${text.topic}` : ""}</span>
                    <time dateTime={text.createdAt}>{when(text.createdAt)}</time>
                    {full ? (
                      <button type="button" className="msgr-ibtn" disabled={busy} aria-label={`Delete the message from ${when(text.createdAt)}`} title="Delete this message" onClick={() => void remove(full)}>
                        <Icon name="trash" />
                      </button>
                    ) : null}
                  </header>
                  <div className="msgr-text">{text.message}</div>
                </li>
              );
            }
            if (entry.type === "reply") {
              const label = entry.reply.kind === "auto-ack" ? "Automatic acknowledgment" : entry.reply.kind === "ack" ? "Quick reply" : "You replied";
              return (
                <li key={entry.key} className={`msgr-bubble msgr-out msgr-sent${entry.reply.kind === "reply" ? "" : " msgr-ack"}`}>
                  <header><b><Icon name="send" /> {label}</b><span>{entry.reply.subject}</span><time dateTime={entry.reply.at}>{when(entry.reply.at)}</time></header>
                  {entry.reply.body ? <div className="msgr-text">{entry.reply.body}</div> : null}
                </li>
              );
            }
            const event = entry.event;
            if (event.kind === "note") {
              return (
                <li key={entry.key} className="msgr-bubble msgr-note">
                  <header><b><Icon name="lock" /> Private note</b><span>only you can see this</span><time dateTime={event.at}>{when(event.at)}</time></header>
                  <div className="msgr-text">{event.detail}</div>
                </li>
              );
            }
            if (event.kind === "reply-opened") {
              return (
                <li key={entry.key} className="msgr-bubble msgr-out">
                  <header><b><Icon name={/template/i.test(event.detail) ? "doc" : "mail"} /> {describeEvent(event)}</b><time dateTime={event.at}>{when(event.at)}</time></header>
                </li>
              );
            }
            return (
              <li key={entry.key} className="msgr-sys">
                {event.kind === "next-action" ? <Icon name="flag" /> : null}{describeEvent(event)} · <time dateTime={event.at}>{when(event.at)}</time>
              </li>
            );
          })}
        </ol>

        <div className="msgr-composer">
          <div className="tabs msgr-tabs" role="group" aria-label="What do you want to do?">
            {([["reply", "mail", "Reply"], ["template", "doc", "Template"], ["note", "lock", "Private note"], ["next", "flag", "Next action"]] as const).map(([value, icon, label]) => (
              <button key={value} type="button" aria-pressed={mode === value} onClick={() => setMode(value)}><Icon name={icon} /> {label}</button>
            ))}
          </div>

          {mode === "reply" ? (
            <form className="msgr-pane" onSubmit={(event) => void send(event)}>
              <p className="msgr-to"><span>To</span> <b>{thread.conversation.name}</b> &lt;{thread.conversation.email}&gt;</p>
              <div className="msgr-quick" role="group" aria-label="Quick replies: send now, status stays the same">
                {QUICK_REPLIES.map((quick) => (
                  <button key={quick.label} type="button" className="msgr-chip" disabled={busy} title={ackText(thread.conversation.name, quick.text)}
                    onClick={() => { if (window.confirm(`Send this to ${thread.conversation.name} now?\n\n${ackText(thread.conversation.name, quick.text)}`)) void deliver(ackText(thread.conversation.name, quick.text), true); }}>
                    <Icon name="send" /> {quick.label}
                  </button>
                ))}
              </div>
              <label className="msgr-subj"><span>Subject</span><input value={subject} maxLength={200} onChange={(event) => setSubject(event.currentTarget.value)}
                onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); /* Enter here must never send the email; only the Send button does. */ }} /></label>
              <textarea rows={5} aria-label={`Your reply to ${thread.conversation.name}`} value={body} placeholder={`Write your reply to ${who}…`} onChange={(event) => setBody(event.currentTarget.value)} />
              <div className="msgr-actions">
                <span className="home-hint">Sends from {REPLY_FROM} in your Gmail Reply design, so it’s in Sent mail too.</span>
                <a className="studio-button studio-button-secondary" href={gmailComposeUrl({ to: thread.conversation.email, subject: subject || replySubject(latest.topic), body })} target="_blank" rel="noopener noreferrer" onClick={() => replyOpened("plain")}>
                  <Icon name="mail" /> Open in Gmail<span className="visually-hidden"> (opens a new tab)</span>
                </a>
                <button type="submit" className="studio-button" disabled={busy || !body.trim() || body.trim() === `Hi ${who},`}>
                  <Icon name="send" /> Send
                </button>
              </div>
            </form>
          ) : null}

          {mode === "template" ? (
            <div className="msgr-pane">
              <p className="msgr-to"><span>To</span> <b>{thread.conversation.name}</b> &lt;{thread.conversation.email}&gt;</p>
              <p className="msgr-to"><span>Template</span> <b>What I need from you</b></p>
              <div className="msgr-actions">
                <span className="home-hint">Opens Templates with {who}’s name and project filled in. Save it as a Gmail draft there.</span>
                <a className="studio-button" href={templateReplyUrl({ email: thread.conversation.email, name: thread.conversation.name, topic: latest.topic })} onClick={() => replyOpened("template")}>
                  <Icon name="doc" /> Open in Templates
                </a>
              </div>
            </div>
          ) : null}

          {mode === "note" ? (
            <form className="msgr-pane msgr-pane-note" onSubmit={(event) => { event.preventDefault(); if (note.trim()) void changeLatest({ note }, "Note saved.").then((ok) => { if (ok) setNote(""); }); }}>
              <textarea rows={3} aria-label="Private note" maxLength={LIMITS.note} value={note} placeholder={`Only you can see this. e.g. Called ${who}, sending the contract Friday`} onChange={(event) => setNote(event.currentTarget.value)} />
              <div className="msgr-actions">
                <span className="home-hint"><Icon name="lock" /> Not sent to {who}.</span>
                <button type="submit" className="studio-button studio-button-secondary" disabled={busy || !note.trim()}>Save note</button>
              </div>
            </form>
          ) : null}

          {mode === "next" ? (
            <form className="msgr-pane" onSubmit={(event) => { event.preventDefault(); void changeLatest({ nextAction }, "Next action saved."); }}>
              <label className="msgr-subj"><span>Next</span><input maxLength={LIMITS.nextAction} value={nextAction} placeholder="e.g. Send the design review link" onChange={(event) => setNextAction(event.currentTarget.value)} /></label>
              <div className="msgr-actions">
                <span className="home-hint">Shown on the card so you know what’s next.</span>
                <button type="submit" className="studio-button studio-button-secondary" disabled={busy}>Save next action</button>
              </div>
            </form>
          ) : null}
        </div>
      </>
    );
  };

  return (
    <div className="messenger">
      <div className="msgr-bar">
        <div className="msgr-views" role="group" aria-label="Show">
          {views.map(({ value, label }) => (
            <button key={value} type="button" data-view={value} aria-pressed={view === value} aria-describedby={value === "open" ? undefined : `msgr-hint-${value}`} onClick={() => pickView(value)}>
              {label}{value === "new" && counts.new ? <span className="msgr-vcount"> {counts.new}</span> : null}
            </button>
          ))}
        </div>
        <form className="msgr-find" role="search" aria-label="Find conversations" onSubmit={search}>
          <label className="msgr-search">
            <Icon name="search" />
            <input type="search" placeholder="Find a person" aria-label="Find a person or message" maxLength={LIMITS.search} value={query} onChange={(event) => setQuery(event.currentTarget.value)} />
          </label>
          <select aria-label="Channel" value={channel} onChange={(event) => { const value = event.currentTarget.value as ChannelFilter; setChannel(value); setBusy(true); void load(view, value, query); }}>
            <option value="">Every channel</option>
            {CHANNELS.map((item) => <option key={item} value={item}>{CHANNEL_LABELS[item]}</option>)}
          </select>
        </form>
      </div>

      {/* What each status means, read with its view button (STATUS_HINTS). */}
      <div hidden>{INQUIRY_STATUSES.map((status) => <span key={status} id={`msgr-hint-${status}`}>{STATUS_HINTS[status]}</span>)}</div>
      {autoAck !== null ? (
        <label className="msgr-auto">
          <input type="checkbox" checked={autoAck} onChange={(event) => void toggleAutoAck(event.currentTarget.checked)} />
          <span>Automatic replies: confirm Contact-form messages right away, and send “Message received” to emails left unopened for 10 minutes</span>
        </label>
      ) : null}
      <p className="home-status" role="status" aria-live="polite">{message}</p>

      {items.length ? (
        <ul className="msgr-list" aria-label="Conversations">
          {items.map((item) => {
            const open = item.email === openEmail;
            const bodyId = `msgr-${item.latestId}`;
            return (
              <li key={item.email} className={`msgr-conv card-edge-left msgr-st-${item.status}${open ? " is-open" : ""}`}>
                <button type="button" className="msgr-head" aria-expanded={open} aria-controls={bodyId}
                  ref={(node) => { if (node) heads.current.set(item.email, node); else heads.current.delete(item.email); }}
                  onClick={() => toggle(item)}>
                  <span className="msgr-avatar avatar avatar-36 avatar-ring" aria-hidden="true">{initials(item.name)}</span>
                  <span className="msgr-main">
                    <span className="msgr-top">
                      <b>{item.name}</b>
                      {item.messageCount > 1 ? <span className="msgr-count" title={`${item.messageCount} messages`}>{item.messageCount}</span> : null}
                      <span className={`msgr-badge msgr-st-${item.status}`}>{STATUS_LABELS[item.status]}</span>
                    </span>
                    <span className="msgr-sub"><span className="msgr-topic">{item.topic}</span> · {item.preview}</span>
                    {item.waitingSince || item.nextAction ? (
                      <span className="msgr-meta">
                        {item.waitingSince ? <span>Waiting {waited(item.waitingSince)}</span> : null}
                        {item.nextAction ? <span><Icon name="flag" /> {item.nextAction}</span> : null}
                      </span>
                    ) : null}
                  </span>
                  <time dateTime={item.lastAt} title={when(item.lastAt)}>{age(item.lastAt)}</time>
                  <Icon name="chev" className="msgr-ico msgr-chev" />
                </button>
                <div className="msgr-body" id={bodyId} hidden={!open}>{open ? renderBody(item) : null}</div>
              </li>
            );
          })}
        </ul>
      ) : busy ? <Loading label="Loading conversations…" /> : <EmptyState message="No conversations match." hint="Try another view or clear the search." />}
      {nextCursor ? (
        <button type="button" className="studio-button studio-button-secondary msgr-more" disabled={busy}
          onClick={() => { setBusy(true); void load(view, channel, query, nextCursor); }}>Load older conversations</button>
      ) : null}
    </div>
  );
}
