-- Shared messenger (#543): the trash and the owner's own templates. Additive
-- only, so the previous Worker still runs after a rollback (it would show
-- messages that are in the trash again). Applied by `wrangler d1 migrations
-- apply` on deploy (#234); see docs/owner-inbox.md.

-- When a message went to the trash; empty while it is in the Messenger.
ALTER TABLE inquiries ADD COLUMN deleted_at TEXT;
CREATE INDEX IF NOT EXISTS inquiries_deleted ON inquiries (deleted_at) WHERE deleted_at IS NOT NULL;

-- `gmail:<id>` of messages and replies deleted for good. Gmail still holds the
-- email, so without this the next sync would store it again. Holds no name,
-- address or text.
CREATE TABLE IF NOT EXISTS messenger_forgotten (
  kind TEXT NOT NULL CHECK (kind IN ('message', 'reply')),
  source_ref TEXT NOT NULL,
  PRIMARY KEY (kind, source_ref)
) WITHOUT ROWID;

-- The owner's saved emails, written on the Messenger page.
CREATE TABLE IF NOT EXISTS messenger_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  subject TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  format TEXT NOT NULL CHECK (format IN ('text', 'html', 'page')),
  status TEXT NOT NULL CHECK (status IN ('off', 'on', 'archived')),
  updated_at TEXT NOT NULL
);
