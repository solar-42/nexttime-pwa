-- Transient assertions turn zero-row conditional writes into transaction failures.
-- Services insert assertions inside D1.batch, then clear them before committing.
CREATE TABLE IF NOT EXISTS sharing_upload_assertions (
 id INTEGER PRIMARY KEY, valid INTEGER NOT NULL CONSTRAINT sharing_upload_guard CHECK(valid=1)
);
-- A lease expiry alone does not prove an R2 writer has stopped. Only a successful
-- PUT acknowledgement settles an attempt. Unknown outcomes remain charged.
CREATE TABLE IF NOT EXISTS upload_object_writes (
 object_key TEXT PRIMARY KEY REFERENCES storage_objects(object_key),
 upload_id TEXT NOT NULL REFERENCES share_uploads(id),
 part_number INTEGER NOT NULL CHECK(part_number BETWEEN 0 AND 24),
 settled_at INTEGER
);
CREATE INDEX IF NOT EXISTS upload_write_attempts ON upload_object_writes(upload_id,part_number);
CREATE TRIGGER IF NOT EXISTS sharing_object_allocate BEFORE INSERT ON storage_objects BEGIN
 SELECT CASE WHEN NEW.state!='allocated' THEN RAISE(ABORT,'invalid_object_allocation') END;
 UPDATE quota_ledger SET reserved_bytes=reserved_bytes-NEW.bytes,charged_bytes=charged_bytes+NEW.bytes
 WHERE id=NEW.reservation_id AND owner_id=(SELECT owner_id FROM shares WHERE id=NEW.share_id)
 AND state='active' AND reserved_bytes>=NEW.bytes;
 SELECT CASE WHEN changes()!=1 THEN RAISE(ABORT,'quota_exceeded') END;
END;
CREATE TRIGGER IF NOT EXISTS sharing_object_immutable BEFORE UPDATE ON storage_objects BEGIN
 SELECT CASE WHEN NEW.object_key!=OLD.object_key OR NEW.reservation_id!=OLD.reservation_id
 OR NEW.share_id!=OLD.share_id OR NEW.revision!=OLD.revision OR NEW.attempt_id!=OLD.attempt_id
 OR NEW.bytes!=OLD.bytes OR NEW.role!=OLD.role OR (OLD.state='deleted' AND NEW.state!='deleted')
 THEN RAISE(ABORT,'immutable_object') END;
END;
CREATE TRIGGER IF NOT EXISTS sharing_object_release AFTER UPDATE OF state ON storage_objects
 WHEN NEW.state='deleted' AND OLD.state!='deleted' BEGIN
 UPDATE quota_ledger SET charged_bytes=charged_bytes-OLD.bytes,
 reserved_bytes=reserved_bytes+CASE WHEN EXISTS(SELECT 1 FROM share_uploads WHERE id=OLD.reservation_id AND state='uploading') THEN OLD.bytes ELSE 0 END
 WHERE id=OLD.reservation_id AND state='active' AND charged_bytes>=OLD.bytes;
 SELECT CASE WHEN changes()!=1 THEN RAISE(ABORT,'quota_accounting_conflict') END;
END;
CREATE TRIGGER IF NOT EXISTS sharing_object_no_forget BEFORE DELETE ON storage_objects WHEN OLD.state!='deleted' BEGIN
 SELECT RAISE(ABORT,'object_not_deleted');
END;
