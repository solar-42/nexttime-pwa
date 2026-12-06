-- Dedicated SHARING_DB only. Never run against the legacy probe database.
CREATE TABLE IF NOT EXISTS publishers (
 id TEXT PRIMARY KEY, display_name TEXT NOT NULL CHECK(length(display_name) BETWEEN 1 AND 60),
 role TEXT NOT NULL DEFAULT 'publisher' CHECK(role IN ('publisher','reviewer','admin')),
 status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','blocked','deleted')),
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS publisher_identities (
 publisher_id TEXT PRIMARY KEY REFERENCES publishers(id), email_lookup TEXT NOT NULL UNIQUE,
 email_ciphertext TEXT NOT NULL, key_version INTEGER NOT NULL CHECK(key_version>0), verified_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS publisher_sessions (
 token_digest TEXT PRIMARY KEY, publisher_id TEXT NOT NULL REFERENCES publishers(id), csrf_digest TEXT NOT NULL,
 created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL CHECK(expires_at>created_at), revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS publisher_session_owner ON publisher_sessions(publisher_id,expires_at);
CREATE TABLE IF NOT EXISTS login_challenges (
 id TEXT PRIMARY KEY, email_lookup TEXT NOT NULL, email_ciphertext TEXT NOT NULL, code_hmac TEXT NOT NULL,
 key_version INTEGER NOT NULL CHECK(key_version>0), attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
 created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL CHECK(expires_at>created_at), consumed_at INTEGER,
 delivery_state TEXT NOT NULL CHECK(delivery_state IN ('pending','sent','failed')), request_key TEXT NOT NULL UNIQUE
);
CREATE INDEX IF NOT EXISTS challenge_email_time ON login_challenges(email_lookup,created_at);
CREATE TABLE IF NOT EXISTS publisher_invites (
 id TEXT PRIMARY KEY, email_lookup TEXT NOT NULL UNIQUE, issued_by TEXT REFERENCES publishers(id),
 state TEXT NOT NULL DEFAULT 'active' CHECK(state IN ('active','revoked')), max_shares INTEGER NOT NULL DEFAULT 20 CHECK(max_shares>0),
 limit_bytes INTEGER NOT NULL DEFAULT 524288000 CHECK(limit_bytes>0), created_at INTEGER NOT NULL, expires_at INTEGER, revoked_at INTEGER
);
CREATE TABLE IF NOT EXISTS sharing_rate_limits (
 scope TEXT NOT NULL, subject_digest TEXT NOT NULL, window_start INTEGER NOT NULL,
 count INTEGER NOT NULL CHECK(count>=0), PRIMARY KEY(scope,subject_digest,window_start)
);
