-- Revision 4 Phase R1 Additive Migration 0017:
-- BYOK Usage Attribution Metadata (Explicit Credential Source & Billing Ownership) + Egress Audit Events.
-- Zero secret keys, zero prompts, zero raw document payloads stored here.
-- Strictly additive. Zero manual BEGIN/COMMIT/ROLLBACK statements.

CREATE TABLE IF NOT EXISTS ai_request_audit_metadata (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  connection_id INTEGER,
  credential_source TEXT NOT NULL CHECK (credential_source IN ('workspace', 'user')),
  credential_owner_user_id INTEGER,
  provider_id TEXT NOT NULL,
  model_id TEXT NOT NULL,
  capability TEXT NOT NULL CHECK (capability IN ('chat', 'tools', 'json_schema', 'embeddings', 'rerank', 'vision', 'stt', 'tts', 'image_generation')),
  region_tag TEXT NOT NULL DEFAULT 'eu',
  input_tokens INTEGER NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens INTEGER NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  total_tokens INTEGER NOT NULL DEFAULT 0 CHECK (total_tokens >= 0),
  estimated_cost_microusd INTEGER NOT NULL DEFAULT 0 CHECK (estimated_cost_microusd >= 0),
  status TEXT NOT NULL CHECK (status IN ('succeeded', 'failed', 'blocked')),
  error_code TEXT,
  correlation_id TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, user_id) REFERENCES users (company_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_ai_request_audit_tenant_source
  ON ai_request_audit_metadata (company_id, credential_source, provider_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ai_egress_audit_events (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  connection_id INTEGER,
  user_id INTEGER,
  host_hash TEXT NOT NULL,
  port INTEGER NOT NULL DEFAULT 443,
  decision TEXT NOT NULL CHECK (decision IN (
    'allowed',
    'blocked_ssrf',
    'blocked_dns_rebinding',
    'blocked_redirect',
    'blocked_policy',
    'blocked_size',
    'timeout',
    'upstream_error'
  )),
  http_status INTEGER,
  latency_ms INTEGER NOT NULL DEFAULT 0 CHECK (latency_ms >= 0),
  error_code TEXT,
  correlation_id TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_ai_egress_audit_company
  ON ai_egress_audit_events (company_id, created_at DESC);
