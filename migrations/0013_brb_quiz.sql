-- brbti.me's quiz: one row per visitor who took it. The visitor's browser keeps `token` in the
-- brb_quiz cookie; their rank (from `score`) decides which quiz tiers of the brb blog they see.
CREATE TABLE brb_quiz (
  token TEXT PRIMARY KEY,
  score INTEGER NOT NULL,
  answers_json TEXT NOT NULL,
  ip TEXT NOT NULL DEFAULT '',   -- only for the daily limit per IP
  created_at TEXT NOT NULL
);
CREATE INDEX brb_quiz_ip ON brb_quiz (ip, created_at);
