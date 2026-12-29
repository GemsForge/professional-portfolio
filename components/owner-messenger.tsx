"use client";

import { useCallback, useEffect, useState } from "react";
import { Messenger } from "@gemsforge/messenger/react";
import { StudioCheck } from "@/components/studio-form";
import { requestJson } from "@/lib/homepage-content";
import { REPLY_FROM } from "@/lib/inquiry-content";
import { CHANNEL_LABELS, OWNER_MESSENGER_API, templateReplyUrl } from "@/lib/messenger-content";

const JSON_HEADERS = { Accept: "application/json", "Content-Type": "application/json" };
const SETTINGS = `${OWNER_MESSENGER_API}/settings`;
const WORDS = {
  sendHint: `Sends from ${REPLY_FROM}`,
  previewBare: "Your Reply design isn’t connected here, so only the words show.",
};
/** One open conversation's address in the API, without what follows it (`/open`, `/replies`, …). */
const ONE_CONVERSATION = new RegExp(`^${OWNER_MESSENGER_API}/conversations/[^/?]+(\\?|$)`);

type Contact = { name: string; email: string; topic: string };
type Settings = { settings: { autoAck: boolean } };

/**
 * Owner Messenger (#251): the shared `@gemsforge/messenger` screen (#543) on
 * this site's API, with what only this site has above it:
 *
 * - the switch for automatic replies, and
 * - a link that opens Templates with the "What I need from you" email filled
 *   in for the person whose conversation was opened last.
 *
 * Until the database is set up, a notice takes the screen's place.
 */
export function OwnerMessenger() {
  /** Null until it is known. */
  const [autoAck, setAutoAck] = useState<boolean | null>(null);
  const [setup, setSetup] = useState(false);
  const [message, setMessage] = useState("");
  const [contact, setContact] = useState<Contact | null>(null);

  useEffect(() => {
    let active = true;
    void fetch(SETTINGS, { headers: { Accept: "application/json" }, cache: "no-store" })
      .then(async (response) => ({ ok: response.ok, data: await response.json() as Partial<Settings> & { error?: string; setup?: boolean } }))
      .catch(() => null)
      .then((answer) => {
        if (!active) return;
        setSetup(Boolean(answer?.data.setup));
        if (answer?.ok && answer.data.settings) setAutoAck(answer.data.settings.autoAck);
        else setMessage(answer?.data.error ?? "Could not load the automatic replies setting.");
      });
    return () => { active = false; };
  }, []);

  const toggle = async (on: boolean) => {
    setAutoAck(on);
    const { data, error } = await requestJson<Settings>(SETTINGS, { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ autoAck: on }) });
    setAutoAck(data ? data.settings.autoAck : !on);
    setMessage(!data ? error ?? "Could not change automatic replies."
      : data.settings.autoAck === on ? `Automatic replies are ${on ? "on" : "off"}.`
        : "Automatic replies stay off: the MESSENGER_AUTO_ACK setting turns them off.");
  };

  /** The browser's fetch, noting whose conversation was opened for the Templates link. */
  const request = useCallback<typeof fetch>(async (input, init) => {
    const response = await fetch(input, init);
    if (response.ok && (init?.method ?? "GET") === "GET" && ONE_CONVERSATION.test(String(input))) {
      const { conversation } = await response.clone().json().catch(() => ({})) as { conversation?: Contact };
      if (conversation?.email) setContact({ name: conversation.name, email: conversation.email, topic: conversation.topic });
    }
    return response;
  }, []);

  if (setup) return <p className="home-status" role="status">{message}</p>;
  return (
    <div className="messenger">
      <div className="messenger-tools">
        {autoAck !== null ? (
          <StudioCheck checked={autoAck} onChange={(on) => void toggle(on)}>
            <span>Automatic replies: confirm Contact-form messages right away, and send “Message received” to emails left unopened for 10 minutes</span>
          </StudioCheck>
        ) : null}
        {contact ? <a href={templateReplyUrl(contact)}>Write “What I need from you” to {contact.name}</a> : null}
      </div>
      <p className="home-status" role="status" aria-live="polite">{message}</p>
      <Messenger basePath={OWNER_MESSENGER_API} channelNames={CHANNEL_LABELS} words={WORDS} signInHref="/signin-with-chatgpt?return_to=/admin/inbox" fetch={request} />
    </div>
  );
}
