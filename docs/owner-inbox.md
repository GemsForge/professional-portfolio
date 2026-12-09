# Owner inbox and Messenger (#167, #251)

**Messenger (#251)** is this inbox grown into one place for every message people send you. It lives at the same `/admin/inbox` route:

- **One conversation per person.** Messages from the same address are grouped, latest activity first. Each row shows the channels used, the message count, and how long a new message has waited.
- **Two channels.** The Contact form (`site-contact`) and email routed to the Worker (`email`, see "Email channel" below).
- **Timeline.** Each conversation shows messages, private notes, status changes and reply handoffs in time order. You can set one status for the whole conversation, or change one message.
- **Replies stay a handoff, at no cost.** **Reply from forgekeeper@** opens a Gmail draft. **Reply with template** opens Templates with the contact's first name, project and address filled in, plus a Gmail draft link. Both are recorded in the history. Nothing is sent from the studio, and no paid email service is used.

Model: the Tax Client Platform inbox (`worker/inbox.js`), adapted to this repository's owner gate, D1 schema and the #167 rule that nothing is sent automatically.

## Email channel (#251)

Cloudflare Email Routing (no charge) delivers mail for one address you choose, for example `messages@gemsforge.com`, to the Worker's `email()` handler (`receiveMessengerEmail` in `lib/messenger-server.ts`). The handler:

1. Forwards the original to `MESSENGER_FORWARD_TO` first, so routing an address here never hides mail from your mailbox. That address must be a verified Email Routing destination.
2. Skips auto-replies, bounces, list and bulk mail, and mail without a valid sender. Skipped mail was still forwarded.
3. Stores at most 20 emails per sender in 24 hours (a salted hash, as for the form). Extra mail is forwarded, not stored.
4. Stores the plain text only (capped at 4,000 characters, with a note when trimmed), the subject, sender name and address. Attachments are never stored; the message says how many there were. A repeated `Message-ID` is stored once.
5. Never rejects mail, so a storage problem cannot bounce a sender.

Email messages use `consent_version` `email` and follow the same retention as form messages.

**Turning it on (needs owner approval):**

1. Apply the migrations (the deploy does this once `INQUIRIES_DB_ID` is set; `0002_messenger.sql` adds `source_ref` and an index).
2. In Cloudflare, **Email → Email Routing → Destination addresses**: verify the mailbox that should keep receiving copies.
3. Set the Worker variable `MESSENGER_FORWARD_TO` to that address and deploy.
4. **Routing rules → Create address**: route the chosen address to the portfolio Worker (staging first).
5. Send a test email and check that it appears in Messenger and in your mailbox.

To turn the email channel off, delete the routing rule or point it back at your mailbox. Stored messages stay.

## Contact form inbox (#167)

Messages sent from the Contact page land in a private inbox at `/admin/inbox`. The owner can triage them there, record the next action, and reply from `forgekeeper@gemsforge.com`. Nothing is sent automatically.

**Status:** built, but **off** until the setup below is done. Until then, the Contact page shows only the email link, and `POST /api/inquiries` answers 503.

## Owner decisions (issue #167, 2026-12-07)

| Topic | Decision |
| --- | --- |
| Storage | Cloudflare D1, per decision D1 in [studio-architecture.md](studio-architecture.md) |
| Retention | Spam is deleted 30 days after it is marked spam. Closed inquiries are deleted 24 calendar months after closing. The owner can delete any inquiry sooner. |
| Reply address | `forgekeeper@gemsforge.com`, through a Gmail compose link. The owner reviews and sends each reply. |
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
  O -->|Reply button| G[Gmail draft from forgekeeper@]
  C[Daily cron 03:17 UTC] -->|retention| D
```

## Data and privacy

- The `inquiries` table holds:
  - the sender's name and email
  - the topic and message
  - the channel (`site-contact`)
  - the consent time and the consent wording version (`CONSENT_VERSION` in `lib/inquiry-content.ts`)
  - the status, next action, and timestamps
- `inquiry_events` is the owner audit trail: when a message is received, status and next-action changes, private notes, and when a reply draft is opened.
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

`tests/messenger.test.mjs` covers conversations, the timeline, conversation status, reply handoffs, the email channel, the Templates prefill and owner access. `npm run test:admin` covers:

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
