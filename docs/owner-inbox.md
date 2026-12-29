# Owner inbox and Messenger (#167, #251)

**Messenger (#251)** is one place for every message people send you, at `/admin/inbox`. Since #543 its screen and rules come from the shared `@gemsforge/messenger` package, which other GemsForge sites use too. This repository keeps what is its own: the database, Gmail, sign-in, wording and when automatic replies go out.

## Using it

- **One conversation per person.** Messages from the same address are one conversation, latest activity first. The list is on the left and the open conversation on the right; on a phone you see one at a time.
- **Find someone.** Search reads the newest 2,000 messages. Filters cover status, topic, source (Contact form or Email) and dates. Spam stays hidden unless you choose it.
- **Statuses set themselves**, so you can scan the list:

  | Status | When |
  | --- | --- |
  | New | They wrote and you haven't opened it yet. |
  | Needs reply | You opened it, and they wrote last. |
  | Replied | You wrote last: sent with **Send**, or found in your Gmail Sent mail by the next sync (up to 10 minutes). |
  | Closed | You close it. A new message from them makes it New again. |
  | Spam | You mark it. Their later messages arrive as spam and stay hidden. |

- **Reply.** Type and press **Send**. It goes from forgekeeper@ through your Gmail, so it is also in your Sent mail, and joins their Gmail thread. A Contact-form conversation has no thread until the first email starts one; later replies stay in it.
- **Save draft** puts the reply in your Gmail drafts instead, in the same thread, to finish in Gmail. A draft never changes the status; the sent reply does.
- **Quick replies** ("Message received", "Reply today", "Reviewing now") show the email first, then send it. They don't change the status, because you still owe a real reply.
- **Private notes and the next action** stay with the conversation and are never sent. The next action is the newest one you wrote for that person, also after they write again.
- **Your own templates (#543).** Write them under **Templates**. A new one is off until you turn it on, and **Send a test to me** sends only to your reply address. Details such as `{{first_name}}` fill themselves in.
- **Trash (#543).** Deleting moves a message or a whole conversation to the trash, where you can restore it for 30 days. If someone writes after you trashed their whole conversation, your next email to them starts a new thread. After that the daily clean-up deletes it for good. Gmail keeps its own copy, and the sync won't bring it back.
- **"What I need from you."** After you open a conversation, the link above the Messenger opens Templates with that person's first name, project and address filled in. **Save as Gmail draft** there puts the formatted email in your Gmail drafts.

**Example:** Ada sends the Contact form. Her conversation is New. You open it (Needs reply), press **Send** (Replied), and her answer by email makes it New again, in the same conversation.

## Your Reply design

Everything the Messenger sends uses your Gmail draft **Reply - Simple w/ Signature** (green Client correspondence / REPLY banner and signature card). Your text goes into the gap between them, and the logo and icons go with it.

- **Change it:** edit that draft in Gmail; no deploy. Put `[MESSAGE]` in the draft to choose exactly where the text goes. The Worker variable `MESSENGER_REPLY_TEMPLATE` names another draft.
- **If the draft is missing:** mail goes out without the design.
- **In previews:** the logo and icons show as empty boxes, because they travel inside the email. They arrive normally.
- **Where Gmail isn't connected, such as staging:** a template's Preview shows only your words, and says "Your Reply design isn’t connected here".

## Automatic replies

The **Automatic replies** checkbox above the Messenger turns both on or off. It starts on (owner decision, 9 Dec 2026: everyone who sends the Contact form gets an email automatically). The Worker variable `MESSENGER_AUTO_ACK=off` forces both off. Neither changes the status, and neither goes to someone marked spam.

| | Contact-form confirmation | 10-minute acknowledgment |
| --- | --- | --- |
| **Goes to** | Everyone who sends the Contact form | People who emailed you, when nobody opened the conversation for 10 minutes |
| **Says** | A line for the topic they chose; a client project includes your booking link | "Thank you for your message. I’ve received it and will respond within one business day." |
| **Limits** | One per address per day, 50 a day in all | Once per person, 5 per sync, never for mail over 2 hours old |
| **If the Reply design can't be read** | Sent without it | Waits for the next sync |

- **Safe with a wrong address:** the confirmation never repeats their message, and uses the first name only when it looks like a name (otherwise "Hi there").
- **Not sent again:** each one is recorded with the conversation. One that was sent but not recorded is found in Sent mail by the next sync.
- **Only Messenger conversations** are ever answered, never the rest of your Gmail.

## How it connects

| File | What it does |
| --- | --- |
| `components/owner-messenger.tsx` | The page: the shared screen, the switch and the Templates link |
| `lib/messenger-server.ts` | The API at `/api/owner/messenger`: owner check, `/settings`, `/draft`, and the package for everything else |
| `lib/messenger.ts` | Gives the package its storage, Gmail, Reply design and wording |
| `lib/messenger-store.ts` | Reads and writes `INQUIRIES_DB` |
| `lib/messenger-gmail.ts` | Sends, drafts and reads the Reply design |
| `lib/messenger-jobs.ts` | The 10-minute sync, automatic replies and the daily clean-up |

## New messenger versions (#543)

`@gemsforge/messenger` is installed from a file in `vendor/gemsforge/`. The **Update shared messenger** workflow (`.github/workflows/update-messenger.yml`) looks for a new release every day and opens a pull request into `staging`. Nothing changes on the site until that pull request is merged and deployed.

- **Check now:** Actions → **Update shared messenger** → Run workflow. **Show the pull request without opening it** only prints it.
- **From when:** GitHub runs the daily schedule only from the default branch, `staging` here, so it starts once this workflow is merged there.
- **If it says another package would change:** update `@gemsforge/ui` first, as in [ui-development-workflow.md](ui-development-workflow.md).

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
- **Your replies:** each run also searches Sent mail for replies to New or Needs reply conversations (up to 10 conversations per run, mail to that address after their latest message), stores your text without the quoted part, and marks them Replied.
- **What the sync never does:** change labels, mark mail read, or delete. Gmail stays the full record. The only mail it sends is the 10-minute acknowledgment.
- **Template drafts:** in Templates, **Save as Gmail draft** renders the "What I need from you" email on the server and saves it as a draft in your Gmail, in the sender's thread when their email came from Gmail. **Open the draft** opens it; you check it and send it from Gmail. Without the Gmail grant, Templates still offers Copy and a blank Gmail compose link.
- Email messages use `consent_version` `email` and follow the same retention as form messages.

### Its own Google grant

The Messenger uses a **separate** refresh token from the owner dashboard, on the same OAuth client (project owner-dashboard-517023). The dashboard grant stays read-only, and either can be revoked on its own at myaccount.google.com/permissions.

| Scope | Why |
| --- | --- |
| `gmail.readonly` | Read labelled messages |
| `gmail.compose` | Send replies (`messages.send`): your Send and quick-reply buttons, template tests, the Contact-form confirmation, and the automatic acknowledgment. Read the Reply design draft (`drafts.list`, `drafts.get`) and save drafts (`drafts.create`). |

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
| Retention | Spam is deleted 30 days after it is marked spam. Closed inquiries are deleted 24 calendar months after closing. The owner can delete any inquiry sooner; since #543 it waits in the trash for 30 days first, unless it is deleted forever there. |
| Reply address | `forgekeeper@gemsforge.com`, through a Gmail compose link. The owner reviews and sends each reply. Updated by #251 (2026-12-09): the Messenger's **Send** button sends the reply the owner typed through their Gmail. |
| Contact page | The form sits beside the Email Diamond link, which stays as the fallback |
| Spam protection | Cloudflare Turnstile, a hidden honeypot field, and at most 5 messages per sender in 24 hours |

## Flow

```mermaid
flowchart LR
  V[Visitor on /contact/] -->|POST /api/inquiries| W{Worker checks}
  W -->|same origin, valid, honeypot empty,<br/>under rate limit, Turnstile ok| D[(INQUIRIES_DB)]
  W -->|any check fails| X[Error or quiet success; nothing stored]
  O[Owner at /admin/inbox] -->|Access + isOwner| A[/api/owner/messenger/]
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
- `inquiry_events` is the owner audit trail: when a message is received, status and next-action changes, private notes, and saved Gmail drafts.
- `messenger_replies` (#251, migration `0003`) holds replies you sent, from **Send** or found in Gmail Sent mail, each attached to the sender's latest message at the time. `kind` is `reply`, `ack` (quick reply) or `auto-ack` (Contact-form confirmation or 10-minute acknowledgment); only `reply` marks the conversation Replied. Deleting that message moves its replies to the sender's remaining latest message; they go only with the conversation's last message or its retention.
- The trash (#543, migration `0004`) is the `deleted_at` column on `inquiries`. The retention times still apply to what is in it.
- `messenger_forgotten` (#543) keeps only the Gmail id of mail deleted for good, so the sync doesn't bring it back.
- `messenger_templates` (#543) holds your own templates.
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

`tests/messenger.test.mjs` covers owner access, conversations, automatic statuses, sending, drafts, templates, the trash, the Gmail sync and the automatic replies, with a fake Gmail. `tests/messenger-store.test.mjs` runs the package's own storage tests on this database, on Node's SQLite and on a real local D1. `npm run test:admin` runs both, and also covers:

- validation (`tests/owner-inbox.test.mjs`)
- the honeypot, Turnstile, and rate limit
- what gets stored
- the public response shape
- retention
- form accessibility

The real migration runs on Node's built-in SQLite as a stand-in for D1.

New schema changes go in a new numbered file under `migrations/`, never as an
edit to an applied one. The deploys apply them in order (#234); keep each one
additive so the previous Worker still runs after a rollback.
