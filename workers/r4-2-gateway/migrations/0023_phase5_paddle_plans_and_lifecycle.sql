-- Phase 5 Additive Migration 0023: Editable Commercial Plans (Trial/Starter/Business/Scale),
-- Paddle Price Mappings, Lifecycle Warning Deduplication, Reconciliation Runs & Billing Idempotency Keys.
-- Strictly additive. Zero edits to frozen migrations 0001-0022.
-- Zero manual BEGIN/COMMIT/ROLLBACK statements (D1 Worker binding safe).
-- Commercial prices remain 0 placeholders until configured by the owner in Platform Console (TASKTUNE_AGENT_PLAN.md §6).

ALTER TABLE subscription_plans ADD COLUMN trial_days INTEGER NOT NULL DEFAULT 0 CHECK (trial_days >= 0);
ALTER TABLE subscription_plans ADD COLUMN annual_price_cents INTEGER CHECK (annual_price_cents IS NULL OR annual_price_cents >= 0);
ALTER TABLE subscription_plans ADD COLUMN currency TEXT NOT NULL DEFAULT 'USD';
ALTER TABLE subscription_plans ADD COLUMN paddle_monthly_price_id TEXT;
ALTER TABLE subscription_plans ADD COLUMN paddle_annual_price_id TEXT;
ALTER TABLE subscription_plans ADD COLUMN version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1);
ALTER TABLE subscription_plans ADD COLUMN updated_at TEXT;

-- Preserve legacy placeholder plans 101 (minimal), 102 (default), 103 (max) for existing tests & back-compat.
-- Seed canonical commercial plans 201-204 (prices left as 0 placeholders for owner configuration).
INSERT OR IGNORE INTO subscription_plans
  (id, code, name, monthly_price_cents, annual_price_cents, currency, max_users, max_daily_ai_tokens, max_storage_mb, trial_days, features_json, is_active, version, created_at, updated_at)
VALUES
  (201, 'trial', 'Trial (14 Days)', 0, 0, 'USD', 10, 100000, 2048, 14, '{"work_management":true,"knowledge":true,"hr_modules":true,"ai_agents":true,"byok":true}', 1, 1, '2026-12-30T00:00:00.000Z', '2026-12-30T00:00:00.000Z'),
  (202, 'starter', 'Starter', 0, 0, 'USD', 10, 0, 1024, 0, '{"work_management":true,"knowledge":true,"hr_modules":false,"ai_agents":false,"byok":false}', 1, 1, '2026-12-30T00:00:00.000Z', '2026-12-30T00:00:00.000Z'),
  (203, 'business', 'Business', 0, 0, 'USD', 50, 500000, 10240, 0, '{"work_management":true,"knowledge":true,"hr_modules":true,"ai_agents":true,"byok":true}', 1, 1, '2026-12-30T00:00:00.000Z', '2026-12-30T00:00:00.000Z'),
  (204, 'scale', 'Scale', 0, 0, 'USD', 200, 2500000, 51200, 0, '{"work_management":true,"knowledge":true,"hr_modules":true,"ai_agents":true,"byok":true}', 1, 1, '2026-12-30T00:00:00.000Z', '2026-12-30T00:00:00.000Z');

INSERT OR IGNORE INTO plan_features (plan_id, feature_code, is_enabled, limit_value, limit_unit, reset_period, enforcement_mode, updated_at) VALUES
  (201, 'seats.active', 1, 10, 'users', 'none', 'hard', '2026-12-30T00:00:00.000Z'),
  (201, 'projects.max', 1, 20, 'projects', 'none', 'hard', '2026-12-30T00:00:00.000Z'),
  (201, 'storage.bytes', 1, 2147483648, 'bytes', 'none', 'hard', '2026-12-30T00:00:00.000Z'),
  (201, 'upload.max_bytes', 1, 10485760, 'bytes', 'per_file', 'hard', '2026-12-30T00:00:00.000Z'),
  (201, 'kb.collections', 1, 10, 'collections', 'none', 'hard', '2026-12-30T00:00:00.000Z'),
  (201, 'kb.documents', 1, 200, 'documents', 'none', 'hard', '2026-12-30T00:00:00.000Z'),
  (201, 'ai.requests_monthly', 1, 500, 'requests', 'monthly_utc', 'hard', '2026-12-30T00:00:00.000Z'),
  (201, 'ai.tokens_monthly', 1, 500000, 'tokens', 'monthly_utc', 'hard', '2026-12-30T00:00:00.000Z'),
  (201, 'exports.monthly', 1, 5, 'exports', 'monthly_utc', 'hard', '2026-12-30T00:00:00.000Z'),
  (201, 'ai.byok', 1, NULL, NULL, 'none', 'hard', '2026-12-30T00:00:00.000Z'),
  (201, 'rbac.overrides', 1, NULL, NULL, 'none', 'hard', '2026-12-30T00:00:00.000Z'),
  (201, 'hr.modules', 1, NULL, NULL, 'none', 'hard', '2026-12-30T00:00:00.000Z'),
  (201, 'ai.agents', 1, NULL, NULL, 'none', 'hard', '2026-12-30T00:00:00.000Z'),
  (202, 'seats.active', 1, 10, 'users', 'none', 'hard', '2026-12-30T00:00:00.000Z'),
  (202, 'projects.max', 1, 15, 'projects', 'none', 'hard', '2026-12-30T00:00:00.000Z'),
  (202, 'storage.bytes', 1, 1073741824, 'bytes', 'none', 'hard', '2026-12-30T00:00:00.000Z'),
  (202, 'upload.max_bytes', 1, 10485760, 'bytes', 'per_file', 'hard', '2026-12-30T00:00:00.000Z'),
  (202, 'kb.collections', 1, 5, 'collections', 'none', 'hard', '2026-12-30T00:00:00.000Z'),
  (202, 'kb.documents', 1, 100, 'documents', 'none', 'hard', '2026-12-30T00:00:00.000Z'),
  (202, 'ai.requests_monthly', 0, 0, 'requests', 'monthly_utc', 'hard', '2026-12-30T00:00:00.000Z'),
  (202, 'ai.tokens_monthly', 0, 0, 'tokens', 'monthly_utc', 'hard', '2026-12-30T00:00:00.000Z'),
  (202, 'exports.monthly', 1, 5, 'exports', 'monthly_utc', 'hard', '2026-12-30T00:00:00.000Z'),
  (202, 'ai.byok', 0, NULL, NULL, 'none', 'hard', '2026-12-30T00:00:00.000Z'),
  (202, 'rbac.overrides', 0, NULL, NULL, 'none', 'hard', '2026-12-30T00:00:00.000Z'),
  (202, 'hr.modules', 0, NULL, NULL, 'none', 'hard', '2026-12-30T00:00:00.000Z'),
  (202, 'ai.agents', 0, NULL, NULL, 'none', 'hard', '2026-12-30T00:00:00.000Z'),
  (203, 'seats.active', 1, 50, 'users', 'none', 'hard', '2026-12-30T00:00:00.000Z'),
  (203, 'projects.max', 1, 100, 'projects', 'none', 'hard', '2026-12-30T00:00:00.000Z'),
  (203, 'storage.bytes', 1, 10737418240, 'bytes', 'none', 'hard', '2026-12-30T00:00:00.000Z'),
  (203, 'upload.max_bytes', 1, 26214400, 'bytes', 'per_file', 'hard', '2026-12-30T00:00:00.000Z'),
  (203, 'kb.collections', 1, 30, 'collections', 'none', 'hard', '2026-12-30T00:00:00.000Z'),
  (203, 'kb.documents', 1, 1000, 'documents', 'none', 'hard', '2026-12-30T00:00:00.000Z'),
  (203, 'ai.requests_monthly', 1, 5000, 'requests', 'monthly_utc', 'hard', '2026-12-30T00:00:00.000Z'),
  (203, 'ai.tokens_monthly', 1, 5000000, 'tokens', 'monthly_utc', 'hard', '2026-12-30T00:00:00.000Z'),
  (203, 'exports.monthly', 1, 25, 'exports', 'monthly_utc', 'hard', '2026-12-30T00:00:00.000Z'),
  (203, 'ai.byok', 1, NULL, NULL, 'none', 'hard', '2026-12-30T00:00:00.000Z'),
  (203, 'rbac.overrides', 1, NULL, NULL, 'none', 'hard', '2026-12-30T00:00:00.000Z'),
  (203, 'hr.modules', 1, NULL, NULL, 'none', 'hard', '2026-12-30T00:00:00.000Z'),
  (203, 'ai.agents', 1, NULL, NULL, 'none', 'hard', '2026-12-30T00:00:00.000Z'),
  (204, 'seats.active', 1, 200, 'users', 'none', 'hard', '2026-12-30T00:00:00.000Z'),
  (204, 'projects.max', 1, 500, 'projects', 'none', 'hard', '2026-12-30T00:00:00.000Z'),
  (204, 'storage.bytes', 1, 53687091200, 'bytes', 'none', 'hard', '2026-12-30T00:00:00.000Z'),
  (204, 'upload.max_bytes', 1, 52428800, 'bytes', 'per_file', 'hard', '2026-12-30T00:00:00.000Z'),
  (204, 'kb.collections', 1, 150, 'collections', 'none', 'hard', '2026-12-30T00:00:00.000Z'),
  (204, 'kb.documents', 1, 5000, 'documents', 'none', 'hard', '2026-12-30T00:00:00.000Z'),
  (204, 'ai.requests_monthly', 1, 25000, 'requests', 'monthly_utc', 'hard', '2026-12-30T00:00:00.000Z'),
  (204, 'ai.tokens_monthly', 1, 25000000, 'tokens', 'monthly_utc', 'hard', '2026-12-30T00:00:00.000Z'),
  (204, 'exports.monthly', 1, 100, 'exports', 'monthly_utc', 'hard', '2026-12-30T00:00:00.000Z'),
  (204, 'ai.byok', 1, NULL, NULL, 'none', 'hard', '2026-12-30T00:00:00.000Z'),
  (204, 'rbac.overrides', 1, NULL, NULL, 'none', 'hard', '2026-12-30T00:00:00.000Z'),
  (204, 'hr.modules', 1, NULL, NULL, 'none', 'hard', '2026-12-30T00:00:00.000Z'),
  (204, 'ai.agents', 1, NULL, NULL, 'none', 'hard', '2026-12-30T00:00:00.000Z');

CREATE TABLE IF NOT EXISTS billing_lifecycle_notifications (
  company_id INTEGER NOT NULL,
  milestone_key TEXT NOT NULL,
  notification_type TEXT NOT NULL CHECK (
    notification_type IN ('expiry_warning', 'trial_expired', 'grace_expired', 'payment_failed', 'deletion_warning', 'deleted')
  ),
  scheduled_for TEXT NOT NULL,
  sent_at TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'in_app_and_email',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (company_id, milestone_key),
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS billing_reconciliation_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider TEXT NOT NULL,
  run_at TEXT NOT NULL,
  tenants_checked INTEGER NOT NULL DEFAULT 0 CHECK (tenants_checked >= 0),
  warnings_sent INTEGER NOT NULL DEFAULT 0 CHECK (warnings_sent >= 0),
  transitions_applied INTEGER NOT NULL DEFAULT 0 CHECK (transitions_applied >= 0),
  discrepancies_found INTEGER NOT NULL DEFAULT 0 CHECK (discrepancies_found >= 0),
  deletions_triggered INTEGER NOT NULL DEFAULT 0 CHECK (deletions_triggered >= 0),
  summary_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS billing_idempotency_keys (
  company_id INTEGER NOT NULL,
  idempotency_key TEXT NOT NULL,
  operation TEXT NOT NULL,
  response_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (company_id, idempotency_key),
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE
);
