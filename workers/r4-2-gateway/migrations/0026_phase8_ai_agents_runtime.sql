-- Phase 8: Guarded AI Agents Runtime (strictly 5 agents)
-- Additive, idempotent DDL. Every tenant table starts PK/indexes with company_id.
-- Zero hard-coded provider keys or default credentials.

CREATE TABLE IF NOT EXISTS ai_agent_controls (
  company_id INTEGER NOT NULL,
  agent_key TEXT NOT NULL CHECK (agent_key IN (
    'agent1_chatbot',
    'agent2_task_guidance',
    'agent3_progress_tracking',
    'agent4_Report_Agent',
    'agent5_email'
  )),
  is_enabled INTEGER NOT NULL DEFAULT 1 CHECK (is_enabled IN (0, 1)),
  max_timeout_ms INTEGER NOT NULL DEFAULT 15000 CHECK (max_timeout_ms BETWEEN 1000 AND 30000),
  max_tokens_per_run INTEGER NOT NULL DEFAULT 1200 CHECK (max_tokens_per_run BETWEEN 64 AND 8192),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_by_user_id INTEGER,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, agent_key),
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS ai_agent_runs (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  agent_key TEXT NOT NULL CHECK (agent_key IN (
    'agent1_chatbot',
    'agent2_task_guidance',
    'agent3_progress_tracking',
    'agent4_Report_Agent',
    'agent5_email'
  )),
  actor_user_id INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'refused', 'failed', 'timed_out', 'killed')),
  locale TEXT NOT NULL DEFAULT 'en',
  input_summary TEXT NOT NULL,
  state_json TEXT NOT NULL DEFAULT '{}',
  output_json TEXT,
  tools_executed_json TEXT NOT NULL DEFAULT '[]',
  refusal_code TEXT,
  refusal_reason TEXT,
  provider TEXT,
  model TEXT,
  credential_source TEXT,
  input_tokens INTEGER NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens INTEGER NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  latency_ms INTEGER NOT NULL DEFAULT 0 CHECK (latency_ms >= 0),
  error_code TEXT,
  error_message TEXT,
  correlation_id TEXT,
  created_at TEXT NOT NULL,
  completed_at TEXT,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, actor_user_id) REFERENCES users (company_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_ai_agent_runs_scope
  ON ai_agent_runs (company_id, actor_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ai_agent_drafts (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  run_id INTEGER NOT NULL,
  agent_key TEXT NOT NULL CHECK (agent_key IN (
    'agent1_chatbot',
    'agent2_task_guidance',
    'agent3_progress_tracking',
    'agent4_Report_Agent',
    'agent5_email'
  )),
  draft_type TEXT NOT NULL CHECK (draft_type IN ('email_send', 'task_subtasks_apply', 'report_publish')),
  target_entity_id INTEGER,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  title TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by_user_id INTEGER NOT NULL,
  decided_by_user_id INTEGER,
  decision_reason TEXT,
  applied_entity_id INTEGER,
  idempotency_key TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  decided_at TEXT,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, run_id) REFERENCES ai_agent_runs (company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, created_by_user_id) REFERENCES users (company_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_ai_agent_drafts_scope
  ON ai_agent_drafts (company_id, status, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_agent_drafts_idem
  ON ai_agent_drafts (company_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
