-- Messenger (#251): conversations per sender and an inbound email channel.
-- Additive only, so the #167 Worker still runs after a rollback. Applied by
-- `wrangler d1 migrations apply` on deploy (#234); see docs/owner-inbox.md.

-- Where an inbound message came from, for de-duplication. Messages read from
-- Gmail use `gmail:<Gmail message id>`; Contact form messages leave it empty.
ALTER TABLE inquiries ADD COLUMN source_ref TEXT;
-- Gmail thread id of a message read from Gmail, so a reply draft joins that thread.
ALTER TABLE inquiries ADD COLUMN source_thread TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS inquiries_source_ref ON inquiries (source_ref) WHERE source_ref IS NOT NULL;

-- Messenger groups messages into one conversation per sender address.
CREATE INDEX IF NOT EXISTS inquiries_email_created ON inquiries (email, created_at);
