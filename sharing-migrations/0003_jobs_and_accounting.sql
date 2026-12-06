CREATE TABLE IF NOT EXISTS processing_jobs (
 id TEXT PRIMARY KEY, upload_id TEXT NOT NULL UNIQUE REFERENCES share_uploads(id),
 state TEXT NOT NULL CHECK(state IN ('queued','running','complete','failed','cancelled')),
 attempt_id TEXT UNIQUE, fencing_token INTEGER NOT NULL DEFAULT 0 CHECK(fencing_token>=0),
 lease_until INTEGER, attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts>=0), next_attempt_at INTEGER NOT NULL,
 expected_control_version INTEGER NOT NULL, error_code TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS claimable_jobs ON processing_jobs(state,next_attempt_at,lease_until);
CREATE TABLE IF NOT EXISTS job_outbox (
 id TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES processing_jobs(id), dedupe_key TEXT NOT NULL UNIQUE,
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','sent')), attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts>=0),
 next_attempt_at INTEGER NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS processor_nonces (
 nonce_digest TEXT PRIMARY KEY, expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS quota_accounts (
 id TEXT PRIMARY KEY, limit_bytes INTEGER NOT NULL CHECK(typeof(limit_bytes)='integer' AND limit_bytes BETWEEN 1 AND 9007199254740991),
 reserved_bytes INTEGER NOT NULL DEFAULT 0 CHECK(typeof(reserved_bytes)='integer' AND reserved_bytes>=0), used_bytes INTEGER NOT NULL DEFAULT 0 CHECK(typeof(used_bytes)='integer' AND used_bytes>=0),
 CHECK(reserved_bytes+used_bytes<=limit_bytes)
);
CREATE TABLE IF NOT EXISTS quota_ledger (
 id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES publishers(id), idempotency_key TEXT NOT NULL,
 reserved_bytes INTEGER NOT NULL CHECK(typeof(reserved_bytes)='integer' AND reserved_bytes BETWEEN 0 AND 9007199254740991), charged_bytes INTEGER NOT NULL DEFAULT 0 CHECK(typeof(charged_bytes)='integer' AND charged_bytes BETWEEN 0 AND 9007199254740991),
 state TEXT NOT NULL DEFAULT 'active' CHECK(state IN ('active','released')), created_at INTEGER NOT NULL,
 UNIQUE(owner_id,idempotency_key), CHECK(state!='released' OR (reserved_bytes=0 AND charged_bytes=0))
);
-- Each conditional update must affect one row. RAISE rolls back both updates and the insert.
CREATE TRIGGER IF NOT EXISTS quota_reserve BEFORE INSERT ON quota_ledger BEGIN
 UPDATE quota_accounts SET reserved_bytes=reserved_bytes+NEW.reserved_bytes,used_bytes=used_bytes+NEW.charged_bytes
 WHERE id='site' AND reserved_bytes+used_bytes+NEW.reserved_bytes+NEW.charged_bytes<=limit_bytes;
 SELECT CASE WHEN changes()!=1 THEN RAISE(ABORT,'quota_exceeded') END;
 UPDATE quota_accounts SET reserved_bytes=reserved_bytes+NEW.reserved_bytes,used_bytes=used_bytes+NEW.charged_bytes
 WHERE id='publisher:'||NEW.owner_id AND reserved_bytes+used_bytes+NEW.reserved_bytes+NEW.charged_bytes<=limit_bytes;
 SELECT CASE WHEN changes()!=1 THEN RAISE(ABORT,'quota_exceeded') END;
END;
CREATE TRIGGER IF NOT EXISTS quota_change BEFORE UPDATE ON quota_ledger BEGIN
 SELECT CASE WHEN NEW.id!=OLD.id OR NEW.owner_id!=OLD.owner_id OR NEW.idempotency_key!=OLD.idempotency_key THEN RAISE(ABORT,'immutable_reservation') END;
 UPDATE quota_accounts SET reserved_bytes=reserved_bytes-OLD.reserved_bytes+NEW.reserved_bytes,used_bytes=used_bytes-OLD.charged_bytes+NEW.charged_bytes
 WHERE id='site' AND reserved_bytes+used_bytes-OLD.reserved_bytes-OLD.charged_bytes+NEW.reserved_bytes+NEW.charged_bytes<=limit_bytes;
 SELECT CASE WHEN changes()!=1 THEN RAISE(ABORT,'quota_exceeded') END;
 UPDATE quota_accounts SET reserved_bytes=reserved_bytes-OLD.reserved_bytes+NEW.reserved_bytes,used_bytes=used_bytes-OLD.charged_bytes+NEW.charged_bytes
 WHERE id='publisher:'||NEW.owner_id AND reserved_bytes+used_bytes-OLD.reserved_bytes-OLD.charged_bytes+NEW.reserved_bytes+NEW.charged_bytes<=limit_bytes;
 SELECT CASE WHEN changes()!=1 THEN RAISE(ABORT,'quota_exceeded') END;
END;
CREATE TRIGGER IF NOT EXISTS quota_delete BEFORE DELETE ON quota_ledger WHEN OLD.reserved_bytes!=0 OR OLD.charged_bytes!=0 BEGIN
 SELECT RAISE(ABORT,'reservation_not_released');
END;
CREATE TABLE IF NOT EXISTS storage_objects (
 object_key TEXT PRIMARY KEY, reservation_id TEXT NOT NULL REFERENCES quota_ledger(id), share_id TEXT NOT NULL, revision INTEGER NOT NULL,
 attempt_id TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('part','package','media','thumbnail','projection')),
 state TEXT NOT NULL CHECK(state IN ('allocated','present','deleting','deleted')), bytes INTEGER NOT NULL CHECK(bytes>=0),
 sha256 TEXT CHECK(sha256 IS NULL OR length(sha256)=64), lease_until INTEGER, delete_after INTEGER, created_at INTEGER NOT NULL,
 FOREIGN KEY(share_id,revision) REFERENCES share_revisions(share_id,revision)
);
CREATE INDEX IF NOT EXISTS object_cleanup ON storage_objects(state,delete_after);
CREATE TABLE IF NOT EXISTS daily_budgets (
 day TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('download_bytes','requests','emails')),
 reserved INTEGER NOT NULL DEFAULT 0 CHECK(reserved>=0), used INTEGER NOT NULL DEFAULT 0 CHECK(used>=0),
 maximum INTEGER NOT NULL CHECK(maximum>0), PRIMARY KEY(day,kind), CHECK(reserved+used<=maximum)
);
