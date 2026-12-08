# Brand kit: update BRAND.md in Google Drive (#240)

The studio Brand kit is the source of truth for the brand. **Update BRAND.md
in Drive** in the Brand kit aside replaces the contents of the company Drive
`BRAND.md` with the saved kit, rendered the same way as **Download BRAND.md**.
The file keeps its id, name, folder and sharing; Drive keeps the earlier
revision under **File → Version history**.

The Worker signs in to Drive as a Google service account. The account can only
reach files shared with it, so it can edit BRAND.md and nothing else.

## Setup (once per environment)

1. In Google Cloud, pick or create a project, enable the **Google Drive API**,
   and create a **service account** (no roles needed).
2. Create a JSON key for it and download it. Treat the file as a password:
   never paste it into chat, an issue, a commit or a Sheet.
3. In Drive, share `BRAND.md` with the service account's email
   (`…@….iam.gserviceaccount.com`) as **Editor**. Untick "Notify people".
   For a Shared drive, add the account to the drive or share the file.
4. Store the key on the Worker. When prompted, paste the whole JSON file:

   ```bash
   npx wrangler secret put GOOGLE_DRIVE_SERVICE_ACCOUNT --name <worker name> < ~/Downloads/<key file>.json
   ```

5. Delete the downloaded key file.
6. Optional: to write a different file, set the `BRAND_DRIVE_FILE_ID` Worker
   variable to its Drive id. Without it the studio writes the BRAND.md the kit
   started from (`BRAND_SOURCE.driveFileId` in `lib/brand-guide.ts`).

To rotate the key, create a new one, repeat step 4, then delete the old key in
Google Cloud.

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
| Drive updates are not set up yet | Step 4: the secret is missing or not a service account key. |
| BRAND.md was not found in Drive, or it is not shared with the service account | Step 3, or check `BRAND_DRIVE_FILE_ID`. |
| The service account can see BRAND.md but cannot edit it | Share it as **Editor**, not Viewer or Commenter. |
| Google refused the service account sign-in | The key was deleted or the Drive API is off (step 1). |
