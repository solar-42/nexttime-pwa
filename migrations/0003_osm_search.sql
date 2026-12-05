CREATE TABLE IF NOT EXISTS osm_search_cache (
  cache_key TEXT PRIMARY KEY,
  response TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS osm_search_gate (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  token TEXT NOT NULL,
  next_at INTEGER NOT NULL
);
INSERT OR IGNORE INTO osm_search_gate(id, token, next_at) VALUES(1, '', 0);
