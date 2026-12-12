# Owner inbox and Messenger (#167, #251)

**Messenger (#251)** is this inbox grown into one place for every message people send you. It lives at the same `/admin/inbox` route:

- **One conversation per person.** Messages from the same address are grouped into one card, latest activity first. Each card shows an initial avatar, the name, the message count, a status badge, the topic and a preview, and how long ago they wrote. The card's left edge and avatar take the status color; a new card also says how long it has waited and shows your next action.
- **Views and search.** Status pills along the top (All, New with its count, Needs reply, Replied, Closed, Spam), a search box that looks through every message, and a channel filter.
- **Statuses set themselves** (`lib/messenger-status.ts`), so you can scan the list:

  | Status | When |
  | --- | --- |
  | New | They wrote and you haven't opened it yet. |
  | Needs reply | You opened it, and they wrote last. |
  | Replied | You wrote last: sent with **Send**, or found in your Gmail Sent mail by the next sync (up to 10 minutes). |
  | Closed | You close it. A new message from them makes it New again. |
  | Spam | You mark it. Their later messages arrive as spam and stay hidden. |

  The status menu in an open card is for Closed, Spam, or correcting a status by hand. A Gmail draft never changes the status, because it may not be sent; the sent reply does. "Waiting on them" and "Triaged" were retired: migration `0003` moved Waiting on them to Replied, and Triaged is now Needs reply.
- **Two channels.** The Contact form (`site-contact`) and Gmail messages you label for the Messenger (`email`, see "Email channel: Gmail" below).
- **Cards open in place.** Click a card to open its chat thread; one card is open at a time. The bar at the top shows the address, the channels and the conversation status, which you can change. In the thread, their messages sit on the left (each with a delete button), your sent replies and draft handoffs on the right, private notes in the middle with a dashed outline, and status changes as small lines.
- **Composer tabs.** **Reply** lets you type a reply here and **Send** it from forgekeeper@ through your Gmail, so it is also in your Sent mail. Replies join their Gmail thread. A Contact-form conversation has no thread until your first reply starts one; the Messenger saves that thread, so later replies, and their answers by email, stay in it. **Open in Gmail** is still there when you want Gmail's editor.
- **Your Reply design.** Everything the Messenger sends uses your Gmail draft **Reply - Simple w/ Signature** (green Client correspondence / REPLY banner and signature card): your text goes into the gap between them, and the logo and icons go with it. Edit that draft in Gmail to change the design; no deploy. Put `[MESSAGE]` in the draft to choose exactly where the text goes. Another draft name can be set with the Worker variable `MESSENGER_REPLY_TEMPLATE`. If the draft is missing, replies go as plain text and the Messenger says so.
- **Quick replies.** Buttons above the reply form ("Message received", "Reply today", "Reviewing now") send a short acknowledgment after one confirmation. They don't change the status, so the conversation still shows you owe a real reply.
- **Contact-form confirmation.** Right after someone sends the Contact form, your Gmail emails them a confirmation for the topic they chose, in your Reply design with the subject "Thanks for reaching out, <first name> — GemsForge", like the Capital Tax Pros contact confirmation: "A role or interview" asks for the job description, "A client project" includes your booking link, and "Something else" says you usually reply within two working days. It doesn't repeat their message, so a form filled in with someone else's address can't carry text to them. At most one per address per day, and 50 a day in all. Their first name is used only when it looks like a name (otherwise "Hi there"), so a link typed into the name field never reaches anyone. Your replies, quick replies and acknowledgments to them use "Re: <that confirmation's subject>", which Gmail needs to keep them in its thread. It joins the contact's Gmail thread if you already have one (or starts the thread your replies join), is never sent to someone marked spam, shows in the thread as an automatic reply, and leaves the status New.
- **Automatic acknowledgment.** If a new email conversation sits unopened for 10 minutes, the next sync (every 10 minutes) sends "Hi <first name>, Thank you for your message. I’ve received it and will respond within one business day." in your Reply design. Only for people who emailed you (Contact-form senders already got their confirmation), once per person, never to spam or a conversation you opened or replied to, and never for mail Gmail received over 2 hours ago (email keeps Gmail's received time, so a backlog or a newly labelled old thread is never acknowledged). The status stays New. The **Automatic replies** checkbox under the Messenger toolbar turns both the confirmation and the acknowledgment on or off. It starts on (owner decision, 9 Dec 2026: everyone who sends the Contact form gets an email automatically); with it off, use the quick replies by hand. When it is on, the acknowledgment goes to the email's From address, which a sender can fake; the once-per-address rule and at most 5 per run limit what that can do. It only ever answers Messenger conversations (Contact form and mail with the `Messenger` label), never the rest of your Gmail. The Worker variable `MESSENGER_AUTO_ACK=off` forces it off. **Template** opens Templates with the contact's first name, project and address filled in, where **Save as Gmail draft** puts the formatted email in your Gmail drafts. **Private note** and **Next action** save to the latest message. Sent replies appear in the thread. Apart from the confirmation and acknowledgment above, mail is only sent when you press **Send**. No paid email service is used.
- **Light and dark.** Colors follow the studio's theme switch. Status colors always sit beside status text.

Model: the Capital Tax Pros Tax Client Platform inbox (`worker/inbox.js` and its Messages screen in `public/admin`), adapted to this repository's owner gate and D1 schema. Capital Tax Pros sends with Resend; this Messenger sends through your own Gmail instead, so there is no per-email cost.

## Local development (#251)

`npm run dev` binds a local-only message database when `INQUIRIES_DB_ID` is not set, so the Messenger works on your machine without touching real messages. It lives in `.wrangler/state` (git-ignored) under a placeholder ID that matches no Cloudflare database.

```bash
npm run dev:seed
```

This applies `migrations/` to that local database and loads six sample conversations (both channels, every status, notes and reply history) dated relative to now. Reload `/admin/inbox` to see them. Running it again resets the samples and keeps any messages you added yourself. Notes, statuses and next actions save locally; Gmail is never read or written from dev.

## Email channel: Gmail (#251)

gemsforge.com mail is delivered by Google Workspace, so the Messenger reads email from Gmail instead of changing mail delivery. Nothing extra is paid: no Cloudflare Email Routing, Resend, or MX change.

- **What it reads:** messages in Gmail that carry the `Messenger` label (or the label named in `MESSENGER_GMAIL_LABEL`), from the last 30 days, that you did not send. A Worker cron (`*/10 * * * *`, every target) reads new ones and stores each as an `email` message. Messages already stored (`source_ref` `gmail:<id>`) are not fetched again.
- **What it stores:** the sender's name and address, the subject, and plain text only (capped at 4,000 characters, with a note when trimmed). Attachments are never stored; the message says how many there were. Emails over 1 MB keep only the sender and subject, with a pointer to Gmail. Auto-replies, bounces, list mail and senders over 20 emails a day are skipped.
- **Your replies:** each run also searches Sent mail for replies to New or Needs reply conversations (up to 10 per run, mail to that address after their latest message), stores your text without the quoted part, and marks them Replied.
- **What the sync never does:** change labels, mark mail read, delete, or send. Gmail stays the full record. Sending happens only from the **Send** button.
- **Template drafts:** in Templates, **Save as Gmail draft** renders the "What I need from you" email on the server and saves it as a draft in your Gmail, in the sender's thread when their email came from Gmail. **Open the draft** opens it; you check it and send it from Gmail. Without the Gmail grant, Templates still offers Copy and a blank Gmail compose link.
- Email messages use `consent_version` `email` and follow the same retention as form messages.

### Its own Google grant

The Messenger uses a **separate** refresh token from the owner dashboard, on the same OAuth client (project owner-dashboard-517023). The dashboard grant stays read-only, and either can be revoked on its own at myaccount.google.com/permissions.

| Scope | Why |
| --- | --- |
| `gmail.readonly` | Read labelled messages |
| `gmail.compose` | Send replies (`messages.send`): your Send and quick-reply buttons, the Contact-form confirmation, and the automatic acknowledgment. Read the Reply design draft (`drafts.list`, `drafts.get`) and save template drafts (`drafts.create`). |

For a Workspace account on an **Internal** OAuth consent screen, these restricted scopes need no Google verification.

### Turning it on (needs owner approval)

1. In Gmail (signed in as the reply address), create the label **Messenger**.
2. Create a filter that applies it. For example:
   - add the alias `messages@gemsforge.com` in the Workspace admin console (no extra seat), then filter `to:messages@gemsforge.com`; or
   - filter replies to your template: `subject:"What I need from you"`; or both, with `OR`.
3. In the Google Cloud console for the dashboard's OAuth client, enable the **Gmail API** if it is not on.
4. Run the consent helper in Messenger mode and sign in as the reply address:

   ```bash
   node scripts/google-consent.mjs ~/Secrets/owner-dashboard-oauth.json --messenger
   ```

5. Store the token it copies (the client ID and secret are the dashboard's, already set):

   ```bash
   npx wrangler secret put MESSENGER_GOOGLE_REFRESH_TOKEN --name <worker name>
   ```

6. Optional: set the Worker variable `MESSENGER_GMAIL_LABEL` for a label other than `Messenger`.
7. Wait 10 minutes, then check that labelled mail appears in Messenger. Workers Logs show `Messenger: Gmail sync` results and any error, such as a missing label or a revoked grant.

To turn the email channel off, delete the `MESSENGER_GOOGLE_REFRESH_TOKEN` secret or revoke the grant. Stored messages stay.

## Contact form inbox (#167)

Messages sent from the Contact page land in a private inbox at `/admin/inbox`. The owner can triage them there, record the next action, and reply from `forgekeeper@gemsforge.com`. Apart from the Messenger's automatic replies (on unless you switch them off), nothing is sent automatically.

**Status:** built, but **off** until the setup below is done. Until then, the Contact page shows only the email link, and `POST /api/inquiries` answers 503.

## Owner decisions (issue #167, 2026-12-07)

| Topic | Decision |
| --- | --- |
| Storage | Cloudflare D1, per decision D1 in [studio-architecture.md](studio-architecture.md) |
| Retention | Spam is deleted 30 days after it is marked spam. Closed inquiries are deleted 24 calendar months after closing. The owner can delete any inquiry sooner. |
| Reply address | `forgekeeper@gemsforge.com`, through a Gmail compose link. The owner reviews and sends each reply. Updated by #251 (2026-12-09): the Messenger's **Send** button sends the reply the owner typed through their Gmail. |
| Contact page | The form sits beside the Email Diamond link, which stays as the fallback |
| Spam protection | Cloudflare Turnstile, a hidden honeypot field, and at most 5 messages per sender in 24 hours |

## Flow

```mermaid
flowchart LR
  V[Visitor on /contact/] -->|POST /api/inquiries| W{Worker checks}
  W -->|same origin, valid, honeypot empty,<br/>under rate limit, Turnstile ok| D[(INQUIRIES_DB)]
  W -->|any check fails| X[Error or quiet success; nothing stored]
  O[Owner at /admin/inbox] -->|Access + isOwner| A[/api/owner/inquiries/]
  A --> D
  O -->|Send| G[Sent from forgekeeper@ via Gmail]
  C["Daily retention: 03:17 UTC cron in production, 03:10 UTC Messenger tick on staging (#327)"] -->|retention| D
```

## Data and privacy

- The `inquiries` table holds:
  - the sender's name and email
  - the topic and message
  - the channel (`site-contact`)
  - the consent time and the consent wording version (`CONSENT_VERSION` in `lib/inquiry-content.ts`)
  - the status, next action, and timestamps
- `inquiry_events` is the owner audit trail: when a message is received, status and next-action changes, private notes, and when a reply draft is opened.
- `messenger_replies` (#251, migration `0003`) holds replies you sent, from **Send** or found in Gmail Sent mail, each attached to the sender's latest message at the time. `kind` is `reply`, `ack` (quick reply) or `auto-ack` (Contact-form confirmation or 10-minute acknowledgment); only `reply` marks the conversation Replied. Deleting that message moves its replies to the sender's remaining latest message; they go only with the conversation's last message or its retention.
- **No IP address is stored.** The rate limit keeps a SHA-256 hash of the salted sender address for 24 hours only.
- The public API never returns stored rows. It answers only with `{ ok, message }` or an error.
- A filled honeypot gets the same success reply as a real message, but nothing is stored.
- Every owner API response is `private, no-store`. Requests are refused with 401 when signed out and 403 for other accounts, and owner writes must be same-origin.
- If you change `CONSENT_TEXT`, also bump `CONSENT_VERSION`, and update the retention wording in the same change.

## Turning it on (needs owner approval)

Do this for staging first, then for production.

1. Create the database (one per environment, named `gemsforge-inquiries-<target>`, where the target is `staging` or `production`):

   ```bash
   npx wrangler d1 create gemsforge-inquiries-staging
   ```

2. Apply the schema. Wrangler finds the database by name, so this works before
   any binding exists. Set `CLOUDFLARE_ACCOUNT_ID` to the GemsForge account if
   wrangler asks which account to use. The migration only creates missing
   tables and indexes, so running it again is safe:

   ```bash
   npx wrangler d1 execute gemsforge-inquiries-staging --remote --file=migrations/0001_inquiries.sql
   ```

   This step is optional since #234: once `INQUIRIES_DB_ID` is set, every
   deploy runs `wrangler d1 migrations apply` on the environment's database
   before deploying. On a database set up by hand, the first automated run
   applies `0001_inquiries.sql` again, which is harmless because every
   statement is `IF NOT EXISTS`, and records it so it never runs again.

3. In the GitHub environment (`staging` or `production`), set two variables:
   - `INQUIRIES_DB_ID`: the database ID from step 1
   - `TURNSTILE_SITE_KEY`: the public site key from step 4

   The deploy workflows pass both to `inquiryConfigFor` in `scripts/deploy-target.mjs`, which binds the database as `INQUIRIES_DB`. A malformed ID fails the build.
4. Create a Turnstile widget for the environment's host. Its site key is public; its secret is not.
5. Add the secrets. Never commit them:

   ```bash
   npx wrangler secret put TURNSTILE_SECRET_KEY
   ```

   ```bash
   npx wrangler secret put INQUIRY_HASH_SALT
   ```

   For the salt, use a long random string.
6. Deploy. Then check that:
   - the Contact page shows the form
   - a test message appears in `/admin/inbox`
   - a second account is refused with 403

## Recovery

| Problem | What to do |
| --- | --- |
| Spam gets through | Mark it as Spam (it's deleted after 30 days). If spam keeps coming, make the Turnstile widget stricter. |
| Turnstile is down | Submissions fail closed with a clear message, and visitors use Email Diamond |
| Database unavailable | The public API returns 500 with the email fallback, and the inbox shows an error. Messages aren't queued. |
| Turn the form off quickly | Clear the `TURNSTILE_SITE_KEY` variable and redeploy. The form disappears, and stored messages stay in the inbox. |
| Restore after a bad change | Use D1 Time Travel: `wrangler d1 time-travel restore <db> --timestamp=<before>`, or load a **Back up inbox database** artifact with `npx wrangler d1 execute <db> --remote --file backup.sql` |
| Before a release that changes the schema | Run **Actions → Back up inbox database** with **Branch: `main`** and **Environment: production** (#234, #244); the `production` environment only allows `main`. Staging backups run from `staging`. The artifact holds personal data: keep it to repository admins and let it expire (90 days). |

## Tests

`tests/messenger.test.mjs` covers conversations, the timeline, automatic statuses, sending, reply handoffs, the Gmail sync (labelled mail and your sent replies) and drafts (with a fake Gmail), the Templates prefill and owner access. `npm run test:admin` covers:

- authorization (`tests/owner-inbox.test.mjs`)
- validation
- the honeypot, Turnstile, and rate limit
- what gets stored
- the public response shape
- retention
- the reply link
- form accessibility

The real migration runs on Node's built-in SQLite as a stand-in for D1.

New schema changes go in a new numbered file under `migrations/`, never as an
edit to an applied one. The deploys apply them in order (#234); keep each one
additive so the previous Worker still runs after a rollback.
