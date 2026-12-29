-- Track X1 & Phase C Additive Migration 0014: Global Identity, Tenant Memberships, Lifecycle, Onboarding,
-- Plans/Features/Overrides, Exports, Platform Admins/Audit & Provisioning Idempotency.
-- Strictly additive. Zero edits to frozen migrations 0001-0013.
-- Zero manual BEGIN/COMMIT/ROLLBACK statements (D1 Worker binding safe).

CREATE TABLE IF NOT EXISTS identities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  password_algo TEXT NOT NULL DEFAULT 'pbkdf2',
  email_verified_at TEXT,
  status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Suspended', 'Deleted')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tenant_memberships (
  company_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  identity_id INTEGER NOT NULL,
  role TEXT NOT NULL,
  role_code INTEGER NOT NULL DEFAULT 0,
  is_owner INTEGER NOT NULL DEFAULT 0 CHECK (is_owner IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Suspended', 'Invited', 'Removed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, user_id),
  UNIQUE (company_id, identity_id),
  FOREIGN KEY (company_id, user_id) REFERENCES users (company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (identity_id) REFERENCES identities (id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_tenant_memberships_identity
  ON tenant_memberships (identity_id, status);

CREATE TABLE IF NOT EXISTS tenant_lifecycle (
  company_id INTEGER PRIMARY KEY,
  state TEXT NOT NULL DEFAULT 'active' CHECK (
    state IN (
      'pending_verification',
      'provisioning',
      'trialing',
      'active',
      'past_due',
      'suspended',
      'cancellation_pending',
      'deletion_pending',
      'deleted'
    )
  ),
  state_reason TEXT,
  ai_enabled INTEGER NOT NULL DEFAULT 1 CHECK (ai_enabled IN (0, 1)),
  suspended_at TEXT,
  deletion_requested_at TEXT,
  deletion_due_at TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS onboarding_states (
  company_id INTEGER PRIMARY KEY,
  current_step TEXT NOT NULL DEFAULT 'workspace_created',
  completed_steps_json TEXT NOT NULL DEFAULT '[]',
  is_completed INTEGER NOT NULL DEFAULT 0 CHECK (is_completed IN (0, 1)),
  selected_plan_code TEXT NOT NULL DEFAULT 'default',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL,
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS plan_features (
  plan_id INTEGER NOT NULL,
  feature_code TEXT NOT NULL,
  is_enabled INTEGER NOT NULL DEFAULT 1 CHECK (is_enabled IN (0, 1)),
  limit_value INTEGER,
  limit_unit TEXT,
  reset_period TEXT,
  enforcement_mode TEXT NOT NULL DEFAULT 'hard' CHECK (enforcement_mode IN ('hard', 'soft', 'overage')),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (plan_id, feature_code),
  FOREIGN KEY (plan_id) REFERENCES subscription_plans (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS tenant_entitlement_overrides (
  company_id INTEGER NOT NULL,
  feature_code TEXT NOT NULL,
  is_enabled INTEGER CHECK (is_enabled IN (0, 1)),
  limit_value INTEGER,
  reason TEXT NOT NULL,
  updated_by_platform_admin_id INTEGER,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, feature_code),
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS tenant_exports (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  requested_by INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'Completed' CHECK (status IN ('Pending', 'Running', 'Completed', 'Failed', 'Expired')),
  format TEXT NOT NULL DEFAULT 'json',
  record_count INTEGER NOT NULL DEFAULT 0 CHECK (record_count >= 0),
  payload_sha256 TEXT,
  payload_json TEXT,
  expires_at TEXT,
  created_at TEXT NOT NULL,
  completed_at TEXT,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, requested_by) REFERENCES users (company_id, id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS platform_admins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'PlatformAdmin' CHECK (role IN ('PlatformSuperAdmin', 'PlatformAdmin', 'PlatformSupportReadOnly')),
  mfa_enabled INTEGER NOT NULL DEFAULT 1 CHECK (mfa_enabled IN (0, 1)),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS platform_audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  platform_admin_id INTEGER,
  actor_email TEXT NOT NULL,
  action TEXT NOT NULL,
  target_company_id INTEGER,
  target_entity_type TEXT NOT NULL,
  target_entity_id TEXT,
  reason TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  correlation_id TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_platform_audit_target
  ON platform_audit_logs (target_company_id, created_at DESC);

CREATE TABLE IF NOT EXISTS subscription_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL,
  event_type TEXT NOT NULL,
  from_plan_id INTEGER,
  to_plan_id INTEGER,
  status_after TEXT NOT NULL,
  actor_type TEXT NOT NULL,
  actor_id TEXT,
  reason TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_subscription_events_company
  ON subscription_events (company_id, created_at DESC);

CREATE TABLE IF NOT EXISTS workspace_provisioning_idempotency (
  idempotency_key TEXT PRIMARY KEY,
  company_id INTEGER NOT NULL,
  response_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE
);

-- Seed D5 configurable placeholder plan profiles (monthly_price_cents = 0 placeholder; NOT final commercial pricing)
INSERT OR IGNORE INTO subscription_plans (id, code, name, monthly_price_cents, max_users, max_daily_ai_tokens, max_storage_mb, features_json, is_active, created_at)
VALUES
  (101, 'minimal', 'Minimal (Placeholder Profile)', 0, 5, 2000, 100, '{"byok":false,"advanced_rbac":false}', 1, '2026-12-30T00:00:00.000Z'),
  (102, 'default', 'Default (Placeholder Profile)', 0, 25, 70000, 5120, '{"byok":true,"advanced_rbac":true}', 1, '2026-12-30T00:00:00.000Z'),
  (103, 'max', 'Max (Placeholder Profile)', 0, 250, 1700000, 102400, '{"byok":true,"advanced_rbac":true}', 1, '2026-12-30T00:00:00.000Z');

-- Seed plan_features matching docs/engineering/COST-INVENTORY.md placeholders
INSERT OR IGNORE INTO plan_features (plan_id, feature_code, is_enabled, limit_value, limit_unit, reset_period, enforcement_mode, updated_at)
SELECT id, 'seats.active', 1, 5, 'users', 'none', 'hard', '2026-12-30T00:00:00.000Z' FROM subscription_plans WHERE code = 'minimal'
UNION ALL SELECT id, 'projects.max', 1, 5, 'projects', 'none', 'hard', '2026-12-30T00:00:00.000Z' FROM subscription_plans WHERE code = 'minimal'
UNION ALL SELECT id, 'storage.bytes', 1, 104857600, 'bytes', 'none', 'hard', '2026-12-30T00:00:00.000Z' FROM subscription_plans WHERE code = 'minimal'
UNION ALL SELECT id, 'upload.max_bytes', 1, 5242880, 'bytes', 'per_file', 'hard', '2026-12-30T00:00:00.000Z' FROM subscription_plans WHERE code = 'minimal'
UNION ALL SELECT id, 'kb.collections', 1, 3, 'collections', 'none', 'hard', '2026-12-30T00:00:00.000Z' FROM subscription_plans WHERE code = 'minimal'
UNION ALL SELECT id, 'kb.documents', 1, 50, 'documents', 'none', 'hard', '2026-12-30T00:00:00.000Z' FROM subscription_plans WHERE code = 'minimal'
UNION ALL SELECT id, 'ai.requests_monthly', 1, 100, 'requests', 'monthly_utc', 'hard', '2026-12-30T00:00:00.000Z' FROM subscription_plans WHERE code = 'minimal'
UNION ALL SELECT id, 'ai.tokens_monthly', 1, 50000, 'tokens', 'monthly_utc', 'hard', '2026-12-30T00:00:00.000Z' FROM subscription_plans WHERE code = 'minimal'
UNION ALL SELECT id, 'exports.monthly', 1, 2, 'exports', 'monthly_utc', 'hard', '2026-12-30T00:00:00.000Z' FROM subscription_plans WHERE code = 'minimal'
UNION ALL SELECT id, 'ai.byok', 0, NULL, NULL, 'none', 'hard', '2026-12-30T00:00:00.000Z' FROM subscription_plans WHERE code = 'minimal'
UNION ALL SELECT id, 'rbac.overrides', 0, NULL, NULL, 'none', 'hard', '2026-12-30T00:00:00.000Z' FROM subscription_plans WHERE code = 'minimal'
UNION ALL SELECT id, 'seats.active', 1, 25, 'users', 'none', 'hard', '2026-12-30T00:00:00.000Z' FROM subscription_plans WHERE code = 'default'
UNION ALL SELECT id, 'projects.max', 1, 50, 'projects', 'none', 'hard', '2026-12-30T00:00:00.000Z' FROM subscription_plans WHERE code = 'default'
UNION ALL SELECT id, 'storage.bytes', 1, 5368709120, 'bytes', 'none', 'hard', '2026-12-30T00:00:00.000Z' FROM subscription_plans WHERE code = 'default'
UNION ALL SELECT id, 'upload.max_bytes', 1, 26214400, 'bytes', 'per_file', 'hard', '2026-12-30T00:00:00.000Z' FROM subscription_plans WHERE code = 'default'
UNION ALL SELECT id, 'kb.collections', 1, 20, 'collections', 'none', 'hard', '2026-12-30T00:00:00.000Z' FROM subscription_plans WHERE code = 'default'
UNION ALL SELECT id, 'kb.documents', 1, 500, 'documents', 'none', 'hard', '2026-12-30T00:00:00.000Z' FROM subscription_plans WHERE code = 'default'
UNION ALL SELECT id, 'ai.requests_monthly', 1, 2500, 'requests', 'monthly_utc', 'hard', '2026-12-30T00:00:00.000Z' FROM subscription_plans WHERE code = 'default'
UNION ALL SELECT id, 'ai.tokens_monthly', 1, 2000000, 'tokens', 'monthly_utc', 'hard', '2026-12-30T00:00:00.000Z' FROM subscription_plans WHERE code = 'default'
UNION ALL SELECT id, 'exports.monthly', 1, 10, 'exports', 'monthly_utc', 'hard', '2026-12-30T00:00:00.000Z' FROM subscription_plans WHERE code = 'default'
UNION ALL SELECT id, 'ai.byok', 1, NULL, NULL, 'none', 'hard', '2026-12-30T00:00:00.000Z' FROM subscription_plans WHERE code = 'default'
UNION ALL SELECT id, 'rbac.overrides', 1, NULL, NULL, 'none', 'hard', '2026-12-30T00:00:00.000Z' FROM subscription_plans WHERE code = 'default'
UNION ALL SELECT id, 'seats.active', 1, 250, 'users', 'none', 'hard', '2026-12-30T00:00:00.000Z' FROM subscription_plans WHERE code = 'max'
UNION ALL SELECT id, 'projects.max', 1, 500, 'projects', 'none', 'hard', '2026-12-30T00:00:00.000Z' FROM subscription_plans WHERE code = 'max'
UNION ALL SELECT id, 'storage.bytes', 1, 107374182400, 'bytes', 'none', 'hard', '2026-12-30T00:00:00.000Z' FROM subscription_plans WHERE code = 'max'
UNION ALL SELECT id, 'upload.max_bytes', 1, 104857600, 'bytes', 'per_file', 'hard', '2026-12-30T00:00:00.000Z' FROM subscription_plans WHERE code = 'max'
UNION ALL SELECT id, 'kb.collections', 1, 200, 'collections', 'none', 'hard', '2026-12-30T00:00:00.000Z' FROM subscription_plans WHERE code = 'max'
UNION ALL SELECT id, 'kb.documents', 1, 5000, 'documents', 'none', 'hard', '2026-12-30T00:00:00.000Z' FROM subscription_plans WHERE code = 'max'
UNION ALL SELECT id, 'ai.requests_monthly', 1, 50000, 'requests', 'monthly_utc', 'hard', '2026-12-30T00:00:00.000Z' FROM subscription_plans WHERE code = 'max'
UNION ALL SELECT id, 'ai.tokens_monthly', 1, 50000000, 'tokens', 'monthly_utc', 'hard', '2026-12-30T00:00:00.000Z' FROM subscription_plans WHERE code = 'max'
UNION ALL SELECT id, 'exports.monthly', 1, 100, 'exports', 'monthly_utc', 'hard', '2026-12-30T00:00:00.000Z' FROM subscription_plans WHERE code = 'max'
UNION ALL SELECT id, 'ai.byok', 1, NULL, NULL, 'none', 'hard', '2026-12-30T00:00:00.000Z' FROM subscription_plans WHERE code = 'max'
UNION ALL SELECT id, 'rbac.overrides', 1, NULL, NULL, 'none', 'hard', '2026-12-30T00:00:00.000Z' FROM subscription_plans WHERE code = 'max';

-- Additive backfill for existing companies (safe if empty or populated)
INSERT OR IGNORE INTO tenant_lifecycle (company_id, state, ai_enabled, updated_at)
SELECT id, CASE WHEN lower(COALESCE(status, 'active')) = 'suspended' THEN 'suspended' ELSE 'active' END, 1, updated_at
FROM companies;
