-- Edits by email: a friend with a domain writes to <username>@kylemaclachlanphotography.org from the
-- address Archie records here, and Claude makes the change (or asks, or hands it to Archie).
ALTER TABLE users ADD COLUMN email TEXT NOT NULL DEFAULT '';

-- One row per email that reached a friend's address. Costs are what the Claude API charged
-- (cost_usd) and what the friend is billed (billed_usd, cost times the markup at the time).
CREATE TABLE edit_jobs (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  from_addr TEXT NOT NULL,
  subject TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  message_id TEXT NOT NULL DEFAULT '',     -- theirs, without <>
  refs TEXT NOT NULL DEFAULT '',           -- their In-Reply-To and References, space separated, without <>
  status TEXT NOT NULL DEFAULT 'queued',   -- ignored | queued | done | asked | escalated | failed
  reason TEXT NOT NULL DEFAULT '',         -- why it was ignored, asked or escalated
  reply TEXT NOT NULL DEFAULT '',          -- what was emailed back
  reply_message_id TEXT NOT NULL DEFAULT '',
  look_before TEXT,                        -- the blog's look before this job changed it (for undo)
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,
  billed_usd REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE INDEX edit_jobs_user ON edit_jobs (user_id, created_at);
CREATE INDEX edit_jobs_message ON edit_jobs (message_id);
CREATE INDEX edit_jobs_reply ON edit_jobs (reply_message_id);
