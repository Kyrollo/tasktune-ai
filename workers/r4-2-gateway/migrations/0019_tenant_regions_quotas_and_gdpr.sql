-- Revision 4 Phase R4 Additive Migration 0019:
-- Tenant Region Metadata (EU-27 First), Per-Tenant Free-Tier D1 Quotas & GDPR User DSAR/Erasure Tracking.
-- Strictly additive. Zero manual BEGIN/COMMIT/ROLLBACK statements.

CREATE TABLE IF NOT EXISTS tenant_region_config (
  company_id INTEGER PRIMARY KEY,
  data_region TEXT NOT NULL DEFAULT 'eu' CHECK (data_region IN ('eu', 'eg', 'global_test')),
  db_shard_key TEXT NOT NULL DEFAULT 'eu-primary',
  residency_mode TEXT NOT NULL DEFAULT 'eu_data_at_rest' CHECK (residency_mode IN ('eu_data_at_rest', 'eu_strict_pending_enterprise', 'regional_cell')),
  allowed_ai_regions_json TEXT NOT NULL DEFAULT '["eu"]',
  max_daily_requests INTEGER NOT NULL DEFAULT 2000 CHECK (max_daily_requests > 0),
  max_daily_d1_writes INTEGER NOT NULL DEFAULT 2000 CHECK (max_daily_d1_writes > 0),
  max_daily_d1_reads INTEGER NOT NULL DEFAULT 100000 CHECK (max_daily_d1_reads > 0),
  retention_days INTEGER NOT NULL DEFAULT 365 CHECK (retention_days >= 30 AND retention_days <= 3650),
  updated_at TEXT NOT NULL,
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE
);

-- Backfill EU-27 default region config for existing companies
INSERT OR IGNORE INTO tenant_region_config
  (company_id, data_region, db_shard_key, residency_mode, allowed_ai_regions_json, max_daily_requests, max_daily_d1_writes, max_daily_d1_reads, retention_days, updated_at)
SELECT
  id, 'eu', 'eu-primary', 'eu_data_at_rest', '["eu"]', 2000, 2000, 100000, 365, updated_at
FROM companies;

CREATE TABLE IF NOT EXISTS tenant_daily_d1_usage (
  company_id INTEGER NOT NULL,
  usage_day TEXT NOT NULL,
  d1_reads INTEGER NOT NULL DEFAULT 0 CHECK (d1_reads >= 0),
  d1_writes INTEGER NOT NULL DEFAULT 0 CHECK (d1_writes >= 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, usage_day),
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS gdpr_user_requests (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  request_type TEXT NOT NULL CHECK (request_type IN ('dsar_export', 'erasure')),
  status TEXT NOT NULL CHECK (status IN ('completed', 'failed')),
  payload_sha256 TEXT,
  correlation_id TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  completed_at TEXT,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, user_id) REFERENCES users (company_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_gdpr_user_requests_lookup
  ON gdpr_user_requests (company_id, user_id, created_at DESC);
