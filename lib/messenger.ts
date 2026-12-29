/**
 * The Studio Messenger (#251, #543): `@gemsforge/messenger` on this site's
 * database, Gmail and owner sign-in. The package decides how conversations,
 * statuses, replies, templates and the trash work; this file connects it.
 *
 * | The package asks for | Here                                                     |
 * | -------------------- | -------------------------------------------------------- |
 * | Storage              | `lib/messenger-store.ts` (`INQUIRIES_DB`)                |
 * | Sending and drafts   | `lib/messenger-gmail.ts` (the owner's Gmail)             |
 * | The company look     | the Reply design in Gmail drafts                         |
 * | Who may use it       | the Studio's owner check                                 |
 *
 * Its API is served by `lib/messenger-server.ts`; the Gmail sync, automatic
 * replies and clean-up run from `lib/messenger-jobs.ts`.
 */
import type { CompanyLook } from "@gemsforge/messenger";
import { createMessenger, type Messenger } from "@gemsforge/messenger/server";
import { REPLY_FROM } from "./inquiry-content.ts";
import { isOwner } from "./media-server.ts";
import { OWNER_MESSENGER_API, QUICK_REPLIES, greeting } from "./messenger-content.ts";
import { gmailOutgoing, messengerGmailConfigured, type GmailConnection, type MessengerGmailEnv } from "./messenger-gmail.ts";
import { DESIGN_MARKER, replyDesign } from "./messenger-reply-template.ts";
import { autoAckEnabled, createMessengerStore, createTemplateStore } from "./messenger-store.ts";

/** Days a deleted message or conversation can be restored. */
export const TRASH_DAYS = 30;

/** The owner's Reply design as the package's company look. Without a usable draft, just the words. */
async function replyLook(gmail: GmailConnection): Promise<CompanyLook> {
  const template = await gmail.design();
  return {
    name: "GemsForge",
    contact: { name: "Diamond Brown", email: REPLY_FROM, website: "www.gemsforge.com" },
    design: (template && replyDesign(template.html)) ?? DESIGN_MARKER,
  };
}

/** The messenger for one request or cron run. */
export function studioMessenger(env: MessengerGmailEnv, db: D1Database, gmail: GmailConnection, { designRequired = false, onError = (error: unknown) => console.error("Messenger:", error instanceof Error ? error.message : error) }: {
  /** True where waiting is better than sending without the design. Otherwise a design that can't be read is left out. */
  designRequired?: boolean;
  onError?: (error: unknown) => void;
} = {}): Messenger {
  const plain: CompanyLook = { name: "GemsForge", design: DESIGN_MARKER };
  return createMessenger({
    store: createMessengerStore(db),
    templates: createTemplateStore(db),
    signIn: (request) => (isOwner(request) ? "allowed" : request.headers.get("oai-authenticated-user-id") ? "forbidden" : "signed-out"),
    features: { replies: true, notes: true, nextActions: true, trash: true, spam: true, templates: true, quickReplies: true, autoReplies: true },
    outgoing: gmailOutgoing(gmail),
    emailConnected: () => messengerGmailConfigured(env),
    look: async () => {
      if (!messengerGmailConfigured(env)) return plain;
      try {
        return await replyLook(gmail);
      } catch (error) {
        if (designRequired) throw error;
        console.warn("Messenger: the Reply design could not be read; using plain mail.", error instanceof Error ? error.message : error);
        return plain;
      }
    },
    testTo: REPLY_FROM,
    quickReplies: QUICK_REPLIES.map(({ id, label, text }) => ({ id, label, text: greeting(text) })),
    autoRepliesOn: () => autoAckEnabled(db, env.MESSENGER_AUTO_ACK),
    settings: { basePath: OWNER_MESSENGER_API, trashDays: TRASH_DAYS },
    onError,
  });
}
