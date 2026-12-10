-- What edits by email call a friend in replies (falls back to first_name). Set at /admin or in their settings.
ALTER TABLE users ADD COLUMN preferred_name TEXT NOT NULL DEFAULT '';
