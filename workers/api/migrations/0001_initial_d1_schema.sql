-- TaskTune AI — ES-5 D1 (SQLite) Initial Multi-Tenant Vertical-Slice Schema (Prep)
-- Non-destructive local preparation matching ES-1 SQL Server inventory semantics:
--   * IDENTITY         -> INTEGER PRIMARY KEY AUTOINCREMENT (or explicit composite key)
--   * DATETIME2        -> TEXT (ISO-8601 UTC, e.g. '2026-12-21T10:00:00.000Z')
--   * DECIMAL(18,2)    -> INTEGER (minor units, e.g. cents)
--   * ROWVERSION       -> version INTEGER NOT NULL DEFAULT 1 (optimistic concurrency)
--   * SEQUENCE         -> sequences table (atomic UPDATE ... RETURNING next_val in db.batch())
--   * Tenant Isolation -> explicit company_id NOT NULL + composite UNIQUE/FK (company_id, id)
--   * NO D1 RLS / SESSION_CONTEXT — enforced by TenantScopedD1Repository + CI lint

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS companies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Suspended', 'Archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  email TEXT NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('Owner', 'Admin', 'Manager', 'Member', 'Viewer')),
  password_hash TEXT NOT NULL,
  password_algo TEXT NOT NULL DEFAULT 'bcrypt' CHECK (password_algo IN ('bcrypt', 'pbkdf2', 'pbkdf2p1')),
  mfa_enabled INTEGER NOT NULL DEFAULT 0 CHECK (mfa_enabled IN (0, 1)),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, email),
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  company_id INTEGER NOT NULL,
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  family_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (company_id, user_id) REFERENCES users (company_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_family ON refresh_tokens (company_id, family_id);

CREATE TABLE IF NOT EXISTS projects (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Completed', 'Archived')),
  budget_minor_units INTEGER NOT NULL DEFAULT 0 CHECK (budget_minor_units >= 0),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS tasks (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  project_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'InProgress', 'Blocked', 'Done')),
  priority TEXT NOT NULL DEFAULT 'Medium' CHECK (priority IN ('Low', 'Medium', 'High', 'Critical')),
  assignee_user_id INTEGER,
  due_date TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, project_id) REFERENCES projects (company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, assignee_user_id) REFERENCES users (company_id, id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_tasks_tenant_status ON tasks (company_id, status, id);
CREATE INDEX IF NOT EXISTS idx_tasks_tenant_project ON tasks (company_id, project_id, id);

CREATE TABLE IF NOT EXISTS task_comments (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  task_id INTEGER NOT NULL,
  author_user_id INTEGER NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, task_id) REFERENCES tasks (company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, author_user_id) REFERENCES users (company_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS ai_configurations (
  company_id INTEGER NOT NULL,
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent_key TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN (
    'groq', 'openai', 'anthropic', 'gemini', 'mistral',
    'openrouter', 'together', 'deepseek', 'azure_openai', 'ollama', 'custom'
  )),
  model TEXT NOT NULL,
  base_url TEXT,
  encrypted_api_key TEXT NOT NULL,
  is_enabled INTEGER NOT NULL DEFAULT 1 CHECK (is_enabled IN (0, 1)),
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  UNIQUE (company_id, agent_key),
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS outbox_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL,
  event_type TEXT NOT NULL,
  aggregate_type TEXT NOT NULL,
  aggregate_id INTEGER NOT NULL,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Published', 'DeadLetter')),
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  published_at TEXT,
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_outbox_pending ON outbox_events (status, created_at, id);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL,
  actor_user_id INTEGER,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  correlation_id TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_audit_tenant_created ON audit_logs (company_id, created_at DESC);

CREATE TABLE IF NOT EXISTS sequences (
  company_id INTEGER NOT NULL,
  sequence_name TEXT NOT NULL,
  next_value INTEGER NOT NULL,
  PRIMARY KEY (company_id, sequence_name),
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE
);
