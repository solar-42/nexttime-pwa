CREATE TABLE IF NOT EXISTS publisher_operator_events (
 id TEXT PRIMARY KEY, subject_id TEXT NOT NULL, action TEXT NOT NULL CHECK(action IN ('invite','revoke','role')),
 role TEXT CHECK(role IN ('publisher','reviewer','admin')), created_at INTEGER NOT NULL
);
CREATE TRIGGER IF NOT EXISTS operator_target_exists BEFORE INSERT ON publisher_operator_events BEGIN
 SELECT CASE WHEN (NEW.action='role' AND NOT EXISTS(SELECT 1 FROM publishers WHERE id=NEW.subject_id AND status!='deleted'))
 OR (NEW.action IN ('invite','revoke') AND NOT EXISTS(SELECT 1 FROM publisher_invites WHERE id=NEW.subject_id))
 THEN RAISE(ABORT,'operator_target_missing') END;
END;
