CREATE TABLE IF NOT EXISTS auth_flows(state_hash TEXT PRIMARY KEY,binding_hash TEXT NOT NULL,nonce TEXT NOT NULL,expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS auth_users(id TEXT PRIMARY KEY,apple_subject TEXT NOT NULL UNIQUE,created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS auth_sessions(token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES auth_users(id),expires_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS auth_flow_expiry ON auth_flows(expires_at);
CREATE INDEX IF NOT EXISTS auth_session_expiry ON auth_sessions(expires_at);
