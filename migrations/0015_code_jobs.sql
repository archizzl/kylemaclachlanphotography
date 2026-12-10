-- Edit jobs that change a hand-made site's code run as a Claude Managed Agents session (src/codeagent.js).
-- status 'coding' while it runs.
ALTER TABLE edit_jobs ADD COLUMN session_id TEXT NOT NULL DEFAULT '';
