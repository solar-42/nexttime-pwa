CREATE TABLE IF NOT EXISTS shares (
 id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES publishers(id),
 state TEXT NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','published','withdrawn','removed','deleting','deleted')),
 current_revision INTEGER, control_version INTEGER NOT NULL DEFAULT 0 CHECK(control_version>=0),
 first_published_at INTEGER, updated_at INTEGER NOT NULL, withdrawn_at INTEGER, delete_after INTEGER,
 UNIQUE(id,owner_id), CHECK(state!='published' OR current_revision IS NOT NULL),
 FOREIGN KEY(id,current_revision) REFERENCES share_revisions(share_id,revision) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE IF NOT EXISTS share_revisions (
 share_id TEXT NOT NULL REFERENCES shares(id), revision INTEGER NOT NULL CHECK(revision>0), base_revision INTEGER,
 expected_control_version INTEGER NOT NULL CHECK(expected_control_version>=0),
 state TEXT NOT NULL CHECK(state IN ('uploading','checking','pending_review','approved','rejected','failed','cancelled','deleting','deleted')),
 package_sha256 TEXT NOT NULL CHECK(length(package_sha256)=64), content_sha256 TEXT NOT NULL CHECK(length(content_sha256)=64),
 consent_sha256 TEXT NOT NULL CHECK(length(consent_sha256)=64), policy_version TEXT NOT NULL,
 view_json TEXT NOT NULL CHECK(json_valid(view_json)), package_object_key TEXT, projection_object_key TEXT,
 technical_check_version TEXT, checked_at INTEGER, created_at INTEGER NOT NULL, delete_after INTEGER,
 PRIMARY KEY(share_id,revision), FOREIGN KEY(share_id,base_revision) REFERENCES share_revisions(share_id,revision),
 CHECK(state NOT IN ('pending_review','approved') OR (technical_check_version IS NOT NULL AND checked_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS revision_queue ON share_revisions(state,created_at);
CREATE TABLE IF NOT EXISTS share_uploads (
 id TEXT PRIMARY KEY, share_id TEXT NOT NULL, revision INTEGER NOT NULL, owner_id TEXT NOT NULL,
 idempotency_key TEXT NOT NULL, intent_sha256 TEXT NOT NULL CHECK(length(intent_sha256)=64),
 package_sha256 TEXT NOT NULL CHECK(length(package_sha256)=64), bytes INTEGER NOT NULL CHECK(bytes BETWEEN 1 AND 104857600),
 part_bytes INTEGER NOT NULL DEFAULT 4194304 CHECK(part_bytes=4194304),
 state TEXT NOT NULL CHECK(state IN ('uploading','checking','pending_review','failed','cancelled','expired')),
 reserved_bytes INTEGER NOT NULL CHECK(reserved_bytes>=bytes), created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL CHECK(expires_at>created_at), cancelled_at INTEGER,
 UNIQUE(owner_id,idempotency_key), UNIQUE(share_id,revision),
 FOREIGN KEY(share_id,revision) REFERENCES share_revisions(share_id,revision), FOREIGN KEY(share_id,owner_id) REFERENCES shares(id,owner_id)
);
CREATE TABLE IF NOT EXISTS upload_parts (
 upload_id TEXT NOT NULL REFERENCES share_uploads(id), part_number INTEGER NOT NULL CHECK(part_number BETWEEN 0 AND 24),
 state TEXT NOT NULL CHECK(state IN ('writing','confirmed','deleting')), attempt_id TEXT NOT NULL, lease_until INTEGER,
 object_key TEXT NOT NULL UNIQUE, sha256 TEXT NOT NULL CHECK(length(sha256)=64), bytes INTEGER NOT NULL CHECK(bytes BETWEEN 1 AND 4194304),
 updated_at INTEGER NOT NULL, PRIMARY KEY(upload_id,part_number)
);
CREATE TABLE IF NOT EXISTS share_media (
 share_id TEXT NOT NULL, revision INTEGER NOT NULL, asset_id TEXT NOT NULL,
 variant TEXT NOT NULL CHECK(variant IN ('original','card960','thumb320','avatar')), mime_type TEXT NOT NULL,
 role TEXT NOT NULL CHECK(role IN ('photo','video')), object_key TEXT NOT NULL UNIQUE, sha256 TEXT NOT NULL CHECK(length(sha256)=64),
 bytes INTEGER NOT NULL CHECK(bytes>0), width INTEGER CHECK(width>0), height INTEGER CHECK(height>0),
 PRIMARY KEY(share_id,revision,asset_id,variant,mime_type), FOREIGN KEY(share_id,revision) REFERENCES share_revisions(share_id,revision)
);
CREATE TABLE IF NOT EXISTS share_reviews (
 id TEXT PRIMARY KEY, share_id TEXT NOT NULL, revision INTEGER NOT NULL, reviewer_id TEXT NOT NULL REFERENCES publishers(id),
 expected_control_version INTEGER NOT NULL, base_revision INTEGER, decision TEXT NOT NULL CHECK(decision IN ('approve','reject','remove','restore')),
 reason TEXT NOT NULL, created_at INTEGER NOT NULL, FOREIGN KEY(share_id,revision) REFERENCES share_revisions(share_id,revision)
);
CREATE TABLE IF NOT EXISTS share_reports (
 id TEXT PRIMARY KEY, share_id TEXT NOT NULL REFERENCES shares(id), revision INTEGER NOT NULL,
 reason_type TEXT NOT NULL, description TEXT NOT NULL CHECK(length(description)<=2000), contact_ciphertext TEXT,
 state TEXT NOT NULL DEFAULT 'open' CHECK(state IN ('open','reviewing','closed')), created_at INTEGER NOT NULL, resolved_at INTEGER,
 FOREIGN KEY(share_id,revision) REFERENCES share_revisions(share_id,revision)
);
CREATE TABLE IF NOT EXISTS audit_events (
 id TEXT PRIMARY KEY, actor_id TEXT REFERENCES publishers(id), actor_role TEXT NOT NULL, action TEXT NOT NULL,
 share_id TEXT REFERENCES shares(id), revision INTEGER, reason_type TEXT, created_at INTEGER NOT NULL
);
