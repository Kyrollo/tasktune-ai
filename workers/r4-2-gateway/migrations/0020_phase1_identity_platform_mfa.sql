-- Phase 1 Additive Migration 0020: Platform Admin Auth Credentials, MFA Secret, Recovery Codes & Sessions
-- Strictly additive. Zero edits to frozen migrations 0001-0019.
-- Zero manual BEGIN/COMMIT/ROLLBACK statements (D1 Worker binding safe).

ALTER TABLE platform_admins ADD COLUMN password_hash TEXT;
ALTER TABLE platform_admins ADD COLUMN password_algo TEXT NOT NULL DEFAULT 'pbkdf2';
ALTER TABLE platform_admins ADD COLUMN totp_secret_encrypted TEXT;
ALTER TABLE platform_admins ADD COLUMN recovery_codes_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE platform_admins ADD COLUMN mfa_last_used_step INTEGER;

CREATE TABLE IF NOT EXISTS platform_admin_sessions (
  id TEXT PRIMARY KEY,
  platform_admin_id INTEGER NOT NULL,
  ip_address TEXT,
  user_agent TEXT,
  mfa_verified_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  last_used_at TEXT NOT NULL,
  FOREIGN KEY (platform_admin_id) REFERENCES platform_admins (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_platform_admin_sessions_admin
  ON platform_admin_sessions (platform_admin_id, revoked_at, expires_at);
