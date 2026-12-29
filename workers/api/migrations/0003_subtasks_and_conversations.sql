-- ES-5 Slice 3: Subtasks & AI Conversations (D1 / SQLite)
-- Composite (company_id, id) primary & foreign keys prevent all cross-tenant references.

CREATE TABLE IF NOT EXISTS subtasks (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  task_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  is_completed INTEGER NOT NULL DEFAULT 0 CHECK (is_completed IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, task_id) REFERENCES tasks (company_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_subtasks_tenant_task ON subtasks (company_id, task_id, sort_order);

CREATE TABLE IF NOT EXISTS ai_conversations (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  agent_key TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, user_id) REFERENCES users (company_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_ai_conv_tenant_user ON ai_conversations (company_id, user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS ai_messages (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  conversation_id INTEGER NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('system', 'user', 'assistant', 'tool')),
  content TEXT NOT NULL,
  provider TEXT,
  model TEXT,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  estimated_cost_microusd INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, conversation_id) REFERENCES ai_conversations (company_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_ai_msg_tenant_conv ON ai_messages (company_id, conversation_id, id);

INSERT OR IGNORE INTO schema_migrations (version, name, checksum, applied_at) VALUES
  ('0003', '0003_subtasks_and_conversations.sql', 'es5-slice3-subtasks-ai', '2026-12-21T11:05:00.000Z');
