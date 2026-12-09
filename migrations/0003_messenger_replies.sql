-- Messenger replies and automatic statuses (#251). Additive except one data
-- change, so the previous Worker still runs after a rollback. Applied by
-- `wrangler d1 migrations apply` on deploy (#234); see docs/owner-inbox.md.

-- "Waiting on them" is retired: it meant the same as Replied (you wrote last).
UPDATE inquiries SET status = 'replied' WHERE status = 'waiting';

-- Replies you sent: from the Messenger's Send button, or found in Gmail's
-- Sent mail by the sync. Each belongs to the sender's latest message at the
-- time, so #167 deletion and retention remove it with that message.
CREATE TABLE IF NOT EXISTS messenger_replies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  inquiry_id TEXT NOT NULL REFERENCES inquiries (id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  subject TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  -- `gmail:<Gmail message id>` of the sent mail, so the sync never adds it twice.
  source_ref TEXT
);
CREATE INDEX IF NOT EXISTS messenger_replies_inquiry ON messenger_replies (inquiry_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS messenger_replies_source_ref ON messenger_replies (source_ref) WHERE source_ref IS NOT NULL;
