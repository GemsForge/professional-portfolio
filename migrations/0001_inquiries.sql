-- Owner inbox (#167). Applied with `wrangler d1 execute <database> --remote --file`
-- to the INQUIRIES_DB database of each environment; every statement is
-- IF NOT EXISTS, so re-running it is safe. See docs/owner-inbox.md.
-- Visitor IP addresses are never stored; inquiry_rate keeps only a salted
-- hash for 24 hours to limit repeat submissions.

CREATE TABLE IF NOT EXISTS inquiries (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'site-contact',
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  topic TEXT NOT NULL,
  message TEXT NOT NULL,
  consent_at TEXT NOT NULL,
  consent_version TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new'
    CHECK (status IN ('new', 'triaged', 'waiting', 'replied', 'closed', 'spam')),
  next_action TEXT NOT NULL DEFAULT '',
  status_changed_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS inquiries_status_created ON inquiries (status, created_at);

-- Append-only owner audit trail: status changes, notes, reply handoffs.
CREATE TABLE IF NOT EXISTS inquiry_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  inquiry_id TEXT NOT NULL REFERENCES inquiries (id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('received', 'status', 'next-action', 'note', 'reply-opened')),
  detail TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS inquiry_events_inquiry ON inquiry_events (inquiry_id, id);

CREATE TABLE IF NOT EXISTS inquiry_rate (
  key_hash TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS inquiry_rate_key ON inquiry_rate (key_hash, at);
