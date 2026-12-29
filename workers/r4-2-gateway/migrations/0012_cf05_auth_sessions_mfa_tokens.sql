-- CF-05 Additive Migration 0012: Persistent Auth Sessions, MFA Settings, Security Tokens & Lockout State
-- Strictly additive. Zero edits to frozen migrations 0001-0011.
-- Zero manual BEGIN/COMMIT/ROLLBACK statements (D1 Worker binding safe).

CREATE TABLE IF NOT EXISTS user_sessions (
  company_id INTEGER NOT NULL,
  id TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  refresh_family_id TEXT NOT NULL,
  refresh_token_hash TEXT NOT NULL UNIQUE,
  ip_address TEXT,
  user_agent TEXT,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  last_used_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, user_id) REFERENCES users (company_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_user_sessions_user
  ON user_sessions (company_id, user_id, revoked_at, expires_at);
CREATE INDEX IF NOT EXISTS idx_user_sessions_family
  ON user_sessions (company_id, refresh_family_id);

CREATE TABLE IF NOT EXISTS user_mfa_settings (
  company_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  secret_encrypted TEXT NOT NULL,
  is_enabled INTEGER NOT NULL DEFAULT 0 CHECK (is_enabled IN (0, 1)),
  recovery_codes_json TEXT NOT NULL DEFAULT '[]',
  last_used_step INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, user_id),
  FOREIGN KEY (company_id, user_id) REFERENCES users (company_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS account_security_tokens (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  user_id INTEGER,
  email TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('PasswordReset', 'EmailVerification', 'Invitation')),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, user_id) REFERENCES users (company_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_account_security_tokens_lookup
  ON account_security_tokens (company_id, purpose, email, consumed_at);

CREATE TABLE IF NOT EXISTS auth_lockout_state (
  scope_key TEXT PRIMARY KEY,
  failed_attempts INTEGER NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  locked_until TEXT,
  window_start TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
