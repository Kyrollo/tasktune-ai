-- Phase D Additive Migration 0015: Billing Customers, Checkout Sessions, Idempotent Webhook Inbox,
-- Refunds, Invoice/Subscription Billing Metadata & Partitioned Usage Meters (Correction E).
-- Strictly additive. Zero edits to frozen migrations 0001-0014.
-- Zero manual BEGIN/COMMIT/ROLLBACK statements (D1 Worker binding safe).

CREATE TABLE IF NOT EXISTS billing_customers (
  company_id INTEGER PRIMARY KEY,
  provider TEXT NOT NULL,
  external_customer_id TEXT NOT NULL,
  billing_email TEXT NOT NULL,
  company_legal_name TEXT,
  tax_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS billing_checkout_sessions (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  session_token TEXT NOT NULL UNIQUE,
  external_session_id TEXT NOT NULL,
  requested_by_user_id INTEGER NOT NULL,
  plan_id INTEGER NOT NULL,
  billing_interval TEXT NOT NULL CHECK (billing_interval IN ('monthly', 'annual')),
  provider TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Completed', 'Expired', 'Canceled')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'USD',
  checkout_url TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  completed_at TEXT,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE,
  FOREIGN KEY (plan_id) REFERENCES subscription_plans (id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_billing_checkout_sessions_ext
  ON billing_checkout_sessions (external_session_id);

CREATE TABLE IF NOT EXISTS billing_webhook_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider TEXT NOT NULL,
  provider_event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  company_id INTEGER,
  event_timestamp INTEGER NOT NULL DEFAULT 0,
  payload_sha256 TEXT NOT NULL,
  sanitized_payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Processing' CHECK (status IN ('Processing', 'Processed', 'Failed', 'IgnoredOutOfOrder')),
  error_message TEXT,
  received_at TEXT NOT NULL,
  processed_at TEXT,
  UNIQUE (provider, provider_event_id)
);

CREATE INDEX IF NOT EXISTS idx_billing_webhook_events_company
  ON billing_webhook_events (company_id, received_at DESC);

CREATE TABLE IF NOT EXISTS billing_refunds (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  invoice_id INTEGER NOT NULL,
  provider TEXT NOT NULL,
  external_refund_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  currency TEXT NOT NULL DEFAULT 'USD',
  status TEXT NOT NULL DEFAULT 'Succeeded',
  reason TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  UNIQUE (provider, external_refund_id),
  FOREIGN KEY (company_id, invoice_id) REFERENCES billing_invoices (company_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS billing_invoice_extras (
  company_id INTEGER NOT NULL,
  invoice_id INTEGER NOT NULL,
  invoice_number TEXT NOT NULL,
  subscription_company_id INTEGER,
  external_payment_intent_id TEXT,
  refunded_cents INTEGER NOT NULL DEFAULT 0 CHECK (refunded_cents >= 0),
  billing_interval TEXT NOT NULL DEFAULT 'monthly',
  plan_code TEXT NOT NULL DEFAULT 'default',
  period_start TEXT,
  period_end TEXT,
  refunded_at TEXT,
  PRIMARY KEY (company_id, invoice_id),
  FOREIGN KEY (company_id, invoice_id) REFERENCES billing_invoices (company_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_billing_invoice_extras_pi
  ON billing_invoice_extras (company_id, external_payment_intent_id);

CREATE TABLE IF NOT EXISTS tenant_subscription_billing_meta (
  company_id INTEGER PRIMARY KEY,
  billing_interval TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_interval IN ('monthly', 'annual')),
  price_cents INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'USD',
  past_due_since TEXT,
  last_webhook_event_ts INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS tenant_usage_counters (
  company_id INTEGER NOT NULL,
  meter_code TEXT NOT NULL,
  period_key TEXT NOT NULL,
  used_value INTEGER NOT NULL DEFAULT 0 CHECK (used_value >= 0),
  reserved_value INTEGER NOT NULL DEFAULT 0 CHECK (reserved_value >= 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, meter_code, period_key),
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE
);
