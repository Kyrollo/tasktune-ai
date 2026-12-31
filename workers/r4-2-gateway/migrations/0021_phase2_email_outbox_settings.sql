-- Phase 2 Additive Migration 0021: Transactional Email Outbox, Platform/Tenant Sender & Domain Settings,
-- Quota Counters (Resend Free 3,000/mo, 100/day, 80% Operator Alert), and Public Contact Inquiries.
-- Strictly additive. Zero edits to frozen migrations 0001-0020.
-- Zero manual BEGIN/COMMIT/ROLLBACK statements (D1 Worker binding safe).
-- Provider API keys (RESEND_API_KEY) MUST remain Worker secrets — NEVER stored in D1.

CREATE TABLE IF NOT EXISTS platform_email_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  sender_email TEXT NOT NULL DEFAULT '',
  sender_name TEXT NOT NULL DEFAULT 'TaskTune AI',
  sender_domain TEXT NOT NULL DEFAULT '',
  support_email TEXT NOT NULL DEFAULT '',
  daily_limit INTEGER NOT NULL DEFAULT 100 CHECK (daily_limit > 0),
  monthly_limit INTEGER NOT NULL DEFAULT 3000 CHECK (monthly_limit > 0),
  alert_threshold_pct INTEGER NOT NULL DEFAULT 80 CHECK (alert_threshold_pct BETWEEN 50 AND 99),
  updated_by_admin_id INTEGER,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tenant_email_settings (
  company_id INTEGER PRIMARY KEY,
  email_domain TEXT,
  reply_to_email TEXT,
  verification_token TEXT,
  verification_status TEXT NOT NULL DEFAULT 'unconfigured'
    CHECK (verification_status IN ('unconfigured', 'pending', 'verified', 'failed')),
  verified_at TEXT,
  last_check_at TEXT,
  last_check_error TEXT,
  default_locale TEXT NOT NULL DEFAULT 'en' CHECK (default_locale IN ('en', 'ar')),
  updated_by_user_id INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS transactional_email_outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL DEFAULT 0,
  idempotency_key TEXT NOT NULL UNIQUE,
  template_key TEXT NOT NULL
    CHECK (template_key IN ('password_reset', 'email_verification', 'invitation', 'contact_inquiry', 'operator_quota_alert')),
  priority INTEGER NOT NULL DEFAULT 50 CHECK (priority BETWEEN 1 AND 100),
  locale TEXT NOT NULL DEFAULT 'en' CHECK (locale IN ('en', 'ar')),
  recipient_email TEXT NOT NULL,
  from_header TEXT NOT NULL,
  reply_to_email TEXT,
  subject TEXT NOT NULL,
  html_body TEXT NOT NULL,
  text_body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Queued'
    CHECK (status IN ('Queued', 'Sending', 'Sent', 'DeferredQuota', 'Failed', 'DeadLetter', 'Bounced', 'Suppressed')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts INTEGER NOT NULL DEFAULT 5 CHECK (max_attempts >= 1),
  next_attempt_at TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'disabled',
  provider_message_id TEXT,
  last_error TEXT,
  correlation_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  sent_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_tx_email_outbox_drain
  ON transactional_email_outbox (status, priority ASC, next_attempt_at ASC, id ASC);

CREATE INDEX IF NOT EXISTS idx_tx_email_outbox_company
  ON transactional_email_outbox (company_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_tx_email_outbox_provider_msg
  ON transactional_email_outbox (provider_message_id);

CREATE TABLE IF NOT EXISTS email_quota_counters (
  period_key TEXT PRIMARY KEY,
  sent_count INTEGER NOT NULL DEFAULT 0 CHECK (sent_count >= 0),
  alert_sent_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS contact_inquiries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL,
  company_name TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL,
  locale TEXT NOT NULL DEFAULT 'en' CHECK (locale IN ('en', 'ar')),
  ip_hash TEXT NOT NULL,
  outbox_id INTEGER,
  status TEXT NOT NULL DEFAULT 'Received'
    CHECK (status IN ('Received', 'Queued', 'Sent', 'DeliveryDisabled')),
  correlation_id TEXT,
  created_at TEXT NOT NULL
);
