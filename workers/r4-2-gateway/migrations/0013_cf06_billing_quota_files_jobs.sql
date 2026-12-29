-- CF-06 Additive Migration 0013: Billing, Subscriptions, AI Quota Reservations, Attachments/Quarantine, Email Delivery & Async Jobs
-- Strictly additive. Zero edits to frozen migrations 0001-0012.
-- Zero manual BEGIN/COMMIT/ROLLBACK statements (D1 Worker binding safe).

CREATE TABLE IF NOT EXISTS subscription_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  monthly_price_cents INTEGER NOT NULL DEFAULT 0 CHECK (monthly_price_cents >= 0),
  max_users INTEGER NOT NULL DEFAULT 10 CHECK (max_users >= 1),
  max_daily_ai_tokens INTEGER NOT NULL DEFAULT 50000 CHECK (max_daily_ai_tokens >= 0),
  max_storage_mb INTEGER NOT NULL DEFAULT 512 CHECK (max_storage_mb >= 0),
  features_json TEXT NOT NULL DEFAULT '{}',
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tenant_subscriptions (
  company_id INTEGER PRIMARY KEY,
  plan_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Trial', 'Active', 'PastDue', 'Suspended', 'Canceled')),
  current_period_start TEXT NOT NULL,
  current_period_end TEXT NOT NULL,
  cancel_at_period_end INTEGER NOT NULL DEFAULT 0 CHECK (cancel_at_period_end IN (0, 1)),
  external_customer_id TEXT,
  external_subscription_id TEXT,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE,
  FOREIGN KEY (plan_id) REFERENCES subscription_plans (id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS daily_ai_token_usage (
  company_id INTEGER NOT NULL,
  usage_day TEXT NOT NULL,
  reserved_tokens INTEGER NOT NULL DEFAULT 0 CHECK (reserved_tokens >= 0),
  settled_tokens INTEGER NOT NULL DEFAULT 0 CHECK (settled_tokens >= 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, usage_day),
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS ai_quota_reservations (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  idempotency_key TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  agent_key TEXT NOT NULL,
  feature_key TEXT NOT NULL,
  usage_day TEXT NOT NULL,
  reserved_tokens INTEGER NOT NULL CHECK (reserved_tokens > 0),
  settled_tokens INTEGER NOT NULL DEFAULT 0 CHECK (settled_tokens >= 0),
  status TEXT NOT NULL DEFAULT 'Reserved' CHECK (status IN ('Reserved', 'Settled', 'Released', 'Expired')),
  provider TEXT,
  model TEXT,
  created_at TEXT NOT NULL,
  settled_at TEXT,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, idempotency_key),
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, user_id) REFERENCES users (company_id, id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS ai_usage_ledger (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  reservation_id INTEGER,
  user_id INTEGER NOT NULL,
  agent_key TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens INTEGER NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  total_tokens INTEGER NOT NULL DEFAULT 0 CHECK (total_tokens >= 0),
  estimated_cost_microusd INTEGER NOT NULL DEFAULT 0 CHECK (estimated_cost_microusd >= 0),
  status TEXT NOT NULL DEFAULT 'Succeeded' CHECK (status IN ('Succeeded', 'Failed', 'Canceled')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, user_id) REFERENCES users (company_id, id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS task_attachments (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  task_id INTEGER NOT NULL,
  uploaded_by INTEGER NOT NULL,
  file_name TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0 AND size_bytes <= 10485760),
  content_sha256 TEXT NOT NULL,
  r2_object_key TEXT NOT NULL,
  scan_status TEXT NOT NULL DEFAULT 'Pending' CHECK (scan_status IN ('Pending', 'Clean', 'Infected', 'Error')),
  scan_reference TEXT,
  created_at TEXT NOT NULL,
  scanned_at TEXT,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, task_id) REFERENCES tasks (company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, uploaded_by) REFERENCES users (company_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_task_attachments_task
  ON task_attachments (company_id, task_id, created_at DESC);

CREATE TABLE IF NOT EXISTS async_jobs (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  job_type TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Running', 'Completed', 'Failed', 'DeadLetter')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts INTEGER NOT NULL DEFAULT 3 CHECK (max_attempts >= 1),
  payload_json TEXT NOT NULL DEFAULT '{}',
  result_json TEXT,
  last_error TEXT,
  correlation_id TEXT,
  next_run_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, job_type, idempotency_key),
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS billing_invoices (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  external_invoice_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'USD',
  status TEXT NOT NULL DEFAULT 'Open' CHECK (status IN ('Draft', 'Open', 'Paid', 'Void', 'Uncollectible')),
  issued_at TEXT NOT NULL,
  paid_at TEXT,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, external_invoice_id),
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS email_delivery_log (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  outbox_event_id INTEGER,
  idempotency_key TEXT NOT NULL,
  recipient_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  provider TEXT NOT NULL,
  provider_message_id TEXT,
  status TEXT NOT NULL DEFAULT 'Queued' CHECK (status IN ('Queued', 'Sent', 'Failed', 'Bounced')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, idempotency_key),
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE
);
