CREATE TABLE IF NOT EXISTS publisher_email_cooldowns (
 email_lookup TEXT PRIMARY KEY, next_allowed_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS challenge_redemptions (
 challenge_id TEXT PRIMARY KEY REFERENCES login_challenges(id), session_digest TEXT NOT NULL UNIQUE,
 created_at INTEGER NOT NULL
);
-- Claiming a challenge and all identity/session inserts run in one D1 batch transaction.
CREATE TRIGGER IF NOT EXISTS consume_login_challenge BEFORE INSERT ON challenge_redemptions BEGIN
 UPDATE login_challenges SET consumed_at=NEW.created_at
 WHERE id=NEW.challenge_id AND consumed_at IS NULL AND delivery_state='sent' AND attempts<5 AND expires_at>NEW.created_at;
 SELECT CASE WHEN changes()!=1 THEN RAISE(ABORT,'auth_failed') END;
 SELECT CASE WHEN NOT EXISTS (
  SELECT 1 FROM login_challenges c WHERE c.id=NEW.challenge_id AND (
   EXISTS(SELECT 1 FROM publisher_identities i JOIN publishers p ON p.id=i.publisher_id WHERE i.email_lookup=c.email_lookup AND p.status!='deleted')
   OR (NOT EXISTS(SELECT 1 FROM publisher_identities i WHERE i.email_lookup=c.email_lookup) AND EXISTS(SELECT 1 FROM publisher_invites v WHERE v.email_lookup=c.email_lookup AND v.state='active' AND (v.expires_at IS NULL OR v.expires_at>NEW.created_at)))
  )
 ) THEN RAISE(ABORT,'auth_failed') END;
END;
