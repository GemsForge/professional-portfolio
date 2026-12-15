# Brand kit: Drive update retired (#369)

**Retired 13 Dec 2026.** The live brand guide is now the Google Doc
[BRAND](https://docs.google.com/document/d/1IltdRiHmGQZbzRMXBiH0Hfmc56eP2eb7fiTCk2Jka5I/edit)
in Drive › GemsForge Templates. People and agents edit it directly, and its
Decision log records brand decisions. The old `BRAND.md` is a superseded
history copy.

- **Why retired:** agents' Drive connector can create files but not change
  them, so the guide moved to a Google Doc they can edit. Writing the kit over
  that Doc would erase their edits, so the studio no longer writes to Drive.
  The file this feature wrote (`1xMygZi05…`) had also been moved to the trash.
- **What the studio does now:** the Brand kit side panel links to the BRAND
  Doc. **Download BRAND.md** and the brand book still work.
  `GET /api/brand-kit/drive` returns the Doc's link; `POST` returns 410.
- **Optional cleanup (owner):** the `GOOGLE_DRIVE_SERVICE_ACCOUNT` Worker
  secret on `gemsforge-portfolio-staging` and `gemsforge-portfolio` is no
  longer read. Delete it with `npx wrangler secret delete
  GOOGLE_DRIVE_SERVICE_ACCOUNT --name <worker>`, and delete the
  `brand-kit` service account's key in Google Cloud. Changing secrets needs
  the owner.

The rest of this page is the original #240 setup, kept as history.

---

## History: update BRAND.md in Google Drive (#240)

The studio Brand kit is the source of truth for the brand. **Update BRAND.md
in Drive** in the Brand kit aside replaces the contents of the company Drive
`BRAND.md` with the saved kit, rendered the same way as **Download BRAND.md**.
The file keeps its id, name, folder and sharing; Drive keeps the earlier
revision under **File → Version history**.

The Worker signs in to Drive as a Google service account: a Google identity
for a program rather than a person. It can only reach files shared with it,
so it can edit BRAND.md and nothing else.

The kit is one brand (the current GemsForge brand) and a reference only: it
can drive selected surfaces through [Studio Settings](brand-kit-application.md). See **Scope** under
Brand kit in the README.

## What is set up today

Recorded so nobody has to rediscover it. None of these values are secrets.

| Item | Value |
| --- | --- |
| Google Cloud organization | `gemsforge.com` |
| Google Cloud project | `owner-dashboard` (id `owner-dashboard-517023`), shared with the owner dashboard |
| Service account | `brand-kit@owner-dashboard-517023.iam.gserviceaccount.com` (no project roles) |
| Drive file | `BRAND.md` in the shared drive folder **GemsForge Templates**, id `1xMygZi05o3lFTd0L5h7DCbK-k7YF7-Ht` |
| File access | The service account is an **Editor** on that one file only, not on the shared drive |
| Worker secret | `GOOGLE_DRIVE_SERVICE_ACCOUNT` on `gemsforge-portfolio-staging` and `gemsforge-portfolio` |
| Key creation policy | Blocked for the organization; lifted on `owner-dashboard` only while a key is created, then restored |

`BRAND.md` is not in the **Development Utility** folder; that folder holds
**Variables** and **Owner Dashboard**. Moving BRAND.md between folders is
safe: the id stays the same, so the studio still finds it.

## First-time setup (step by step)

Do this signed in as the Google Workspace admin (`forgekeeper@gemsforge.com`)
at [console.cloud.google.com](https://console.cloud.google.com). It takes
about 15 minutes.

### 1. Choose the project

Open the project picker (top left). Choose **owner-dashboard**, and check the
top bar shows it before every step below. A separate project would also work;
we reused this one to keep Google Cloud small.

### 2. Turn on the Drive API

**APIs & Services → Library → Google Drive API → Enable**. If the button says
**Manage**, it is already on.

### 3. Create the service account

1. **IAM & Admin → Service Accounts → + Create service account**.
2. Name `brand-kit`; description "Studio writes BRAND.md in Drive".
3. **Create and continue**. Skip **Grant this service account access to
   project** and **Grant users access**. Click **Done**. It needs no project
   roles; its only access is the Drive file you share with it.
4. Copy its email (`brand-kit@<project id>.iam.gserviceaccount.com`).

### 4. Allow key creation on this project (only if blocked)

Newer Google Workspace organizations block service account keys by default.
Creating a key then fails with *"An Organization Policy that blocks service
accounts key creation has been enforced on your organization."*

**a. Give yourself the role that can change policies.** Being Workspace super
admin or **Organization Administrator** is not enough.

1. In the project picker, select the **organization** `gemsforge.com`.
2. **IAM & Admin → IAM**, then edit your own row (or **Grant access**).
3. Add the role **Organization Policy Administrator** and **Save**.
   Check **Summary of changes → Roles added** lists only that role. Similar
   names such as *Access Approval Admin* or *Project Creator* do not help.

**b. Lift the block on this project only.**

1. Switch the picker back to **owner-dashboard**.
2. **IAM & Admin → Organization policies**, filter for
   `disableServiceAccountKeyCreation`.
3. Open **Disable service account key creation**
   (`iam.managed.disableServiceAccountKeyCreation`, the **Active** one).
   If the older `iam.disableServiceAccountKeyCreation` is also Active, repeat
   for it. Leave look-alikes alone, such as **Block service account API key
   bindings** (`…disableServiceAccountApiKeyCreation`) and **Disable service
   account creation**.
4. **Manage policy**. Check **Applies to** says *Project "owner-dashboard"*.
5. **Policy source → Override parent's policy**.
6. **+ Add a rule**, set **Enforcement** to **Off**, then **Set policy**.
   ("At least one rule is required" disappears once the rule is added.)
7. Google says the change *may take a few minutes to take effect*. Wait 2–5
   minutes before step 5.

### 5. Create the key

1. **IAM & Admin → Service Accounts →** `brand-kit` **→ Keys → Add key →
   Create new key → JSON → Create**.
2. A file like `owner-dashboard-517023-<id>.json` downloads to `~/Downloads`.
   It is a password: never open, paste, email or commit it. If it is still
   blocked, wait a few more minutes and try again.

### 6. Put the block back

**Organization policies → Disable service account key creation → Manage
policy → Inherit parent's policy → Set policy**. Within a few minutes it shows
**Active** again. The key you created keeps working; the policy only stops
new keys. Optionally remove **Organization Policy Administrator** from
yourself afterwards.

### 7. Share BRAND.md with the service account

1. In Drive, open **GemsForge Templates → BRAND.md → Share**.
2. Add the service account email as **Editor** (not Viewer or Commenter).
3. Untick **Notify people**, then **Share**.

Share the file, not the whole shared drive, so the key can reach nothing else.
If Drive refuses because the address is outside the organization, allow it in
the Google Admin console under **Apps → Google Workspace → Drive and Docs →
Sharing settings**.

### 8. Store the key on each Worker

From the repository folder. The `<` reads the file, so the key is never shown
or typed:

```bash
npx wrangler secret put GOOGLE_DRIVE_SERVICE_ACCOUNT --name gemsforge-portfolio-staging < ~/Downloads/<key file>.json
```

```bash
npx wrangler secret put GOOGLE_DRIVE_SERVICE_ACCOUNT --name gemsforge-portfolio < ~/Downloads/<key file>.json
```

The staging name is the `staging` environment variable
`CF_STAGING_WORKER_NAME`; production is `gemsforge-portfolio`. A secret has
no effect until code that reads it (#240) is deployed to that Worker.

### 9. Delete the downloaded key

```bash
rm ~/Downloads/<key file>.json
```

The only copies are now the Worker secrets. If you need it again, create a new
key (steps 4–6) rather than keeping files around.

### 10. Try it

1. **Studio → Brand kit**. The **Google Drive** panel no longer says
   "not set up".
2. Save the kit, then **Update BRAND.md in Drive**.
3. The first time it asks to replace the file, because BRAND.md was changed in
   Drive after the kit's starting values were taken. Confirm.
4. In Drive, **File → Version history** shows the new version and keeps the
   old one.

## Rotating or removing access

- **Rotate the key**: create a new key (steps 4–6), repeat steps 8–9, then
  delete the old key under **Service Accounts → brand-kit → Keys**.
- **Remove access**: delete the key in Google Cloud, or remove the service
  account from BRAND.md's sharing. The studio then shows a sign-in or sharing
  error and changes nothing.
- **Write a different file**: set the `BRAND_DRIVE_FILE_ID` Worker variable to
  its Drive id and share that file as in step 7. Without it the studio writes
  the BRAND.md the kit started from (`BRAND_SOURCE.driveFileId` in
  `lib/brand-guide.ts`).

## How an update behaves

- Only the **saved** kit is written. The button stays disabled while the
  editor has unsaved changes or before the first save.
- Before writing, the Worker reads the file's Drive `modifiedTime` and compares
  it with the time from the studio's last update (or, before the first one,
  the revision the kit started from). If BRAND.md was edited in Drive since,
  the studio asks before replacing it. Declining leaves Drive untouched.
- The last update (`brand-kit/drive.json` in R2) shows in the aside.

| Message | Fix |
| --- | --- |
| Drive updates are not set up | Step 8: the secret is missing on this Worker or is not a service account key. |
| BRAND.md was not found in Drive, or it is not shared with the service account | Step 7, or check `BRAND_DRIVE_FILE_ID`. |
| The service account can see BRAND.md but cannot edit it | Step 7: share it as **Editor**. |
| Google refused the service account sign-in | The key was deleted or the Drive API is off (steps 2 and 5). |
| *An Organization Policy that blocks service accounts key creation…* (in Google Cloud) | Step 4. |
