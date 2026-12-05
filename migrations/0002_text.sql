CREATE TABLE IF NOT EXISTS text_probes (
 user_id TEXT PRIMARY KEY,
 text TEXT NOT NULL CHECK(length(text) <= 10000),
 revision INTEGER NOT NULL CHECK(revision >= 1)
);
