-- Migration 0027: Enterprise Composite Tenant Indexes & Tenant-Integrity Triggers
-- Strictly additive & idempotent (safe for upgrade from 0001-0026 on live EU D1).
-- Preserves all historical migrations 0001-0026 untouched.
--
-- Rollback (documented in docs/database/MIGRATION_STRATEGY.md):
--   DROP INDEX IF EXISTS <idx_name>;
--   DROP TRIGGER IF EXISTS <trg_name>;

-- ── 1. Core Tenant Tables Composite Indexes (company_id leading) ──────────
CREATE INDEX IF NOT EXISTS idx_users_company_active_id
  ON users (company_id, is_active, id DESC);
CREATE INDEX IF NOT EXISTS idx_users_company_role_code
  ON users (company_id, role_code, is_active);

CREATE INDEX IF NOT EXISTS idx_projects_company_status_updated
  ON projects (company_id, status, updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_projects_company_manager
  ON projects (company_id, manager_id, status);

CREATE INDEX IF NOT EXISTS idx_tasks_company_project_status_id
  ON tasks (company_id, project_id, status, id DESC);
CREATE INDEX IF NOT EXISTS idx_tasks_company_assignee_status
  ON tasks (company_id, assignee_user_id, status, id DESC);
CREATE INDEX IF NOT EXISTS idx_tasks_company_status_updated
  ON tasks (company_id, status, updated_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_task_comments_company_task_created
  ON task_comments (company_id, task_id, created_at ASC, id ASC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_company_created_id
  ON audit_logs (company_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_notifications_company_user_read_id
  ON notifications (company_id, user_id, is_read, id DESC);

CREATE INDEX IF NOT EXISTS idx_reports_company_created_id
  ON reports (company_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_communications_company_sent_id
  ON communications (company_id, sent_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_knowledge_collections_company_updated
  ON knowledge_collections (company_id, updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_company_collection_id
  ON knowledge_chunks (company_id, collection_id, id DESC);

-- ── 2. AI, Billing, Jobs, Email & Export Composite Indexes ────────────────
CREATE INDEX IF NOT EXISTS idx_ai_configurations_company_agent
  ON ai_configurations (company_id, agent_key, is_enabled);
CREATE INDEX IF NOT EXISTS idx_ai_usage_ledger_company_created
  ON ai_usage_ledger (company_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_ai_quota_reservations_company_status_day
  ON ai_quota_reservations (company_id, status, usage_day DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_ai_agent_controls_company_agent
  ON ai_agent_controls (company_id, agent_key);
CREATE INDEX IF NOT EXISTS idx_ai_agent_runs_company_created_id
  ON ai_agent_runs (company_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_ai_agent_drafts_company_status_created
  ON ai_agent_drafts (company_id, status, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_tenant_subscriptions_company_status
  ON tenant_subscriptions (company_id, status);
CREATE INDEX IF NOT EXISTS idx_billing_invoices_company_status_issued
  ON billing_invoices (company_id, status, issued_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_billing_customers_company_provider
  ON billing_customers (company_id, provider);

CREATE INDEX IF NOT EXISTS idx_async_jobs_company_status_next_run
  ON async_jobs (company_id, status, next_run_at ASC, id ASC);
CREATE INDEX IF NOT EXISTS idx_email_delivery_log_company_created
  ON email_delivery_log (company_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_tenant_exports_company_created
  ON tenant_exports (company_id, created_at DESC, id DESC);

-- ── 3. HR & Payroll Composite Indexes (company_id leading) ────────────────
CREATE INDEX IF NOT EXISTS idx_work_shifts_company_active_start
  ON work_shifts (company_id, is_active, start_time ASC, id ASC);
CREATE INDEX IF NOT EXISTS idx_attendance_records_company_user_date
  ON attendance_records (company_id, user_id, work_date DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_leave_types_company_active
  ON leave_types (company_id, is_active, id ASC);
CREATE INDEX IF NOT EXISTS idx_leave_balances_company_user_type_year
  ON leave_balances (company_id, user_id, leave_type_id, year DESC);
CREATE INDEX IF NOT EXISTS idx_leave_requests_company_status_submitted
  ON leave_requests (company_id, status, submitted_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_company_assets_company_assignee_status
  ON company_assets (company_id, assigned_to_user_id, status, id ASC);
CREATE INDEX IF NOT EXISTS idx_benefit_plans_company_active
  ON benefit_plans (company_id, is_active, id ASC);
CREATE INDEX IF NOT EXISTS idx_benefit_enrollments_company_user_status
  ON benefit_enrollments (company_id, user_id, status, id DESC);
CREATE INDEX IF NOT EXISTS idx_job_applicants_company_stage_updated
  ON job_applicants (company_id, stage, updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_onboarding_tasks_company_status_due
  ON onboarding_tasks (company_id, status, due_date ASC, id ASC);
CREATE INDEX IF NOT EXISTS idx_performance_goals_company_user_end
  ON performance_goals (company_id, user_id, end_date DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_expense_claims_company_status_created
  ON expense_claims (company_id, status, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_employee_reviews_company_emp_created
  ON employee_reviews (company_id, employee_user_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_payroll_components_company_active
  ON payroll_components (company_id, is_active, id ASC);
CREATE INDEX IF NOT EXISTS idx_payroll_periods_company_status_start
  ON payroll_periods (company_id, status, period_start DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_payslips_company_period_user_id
  ON payslips (company_id, payroll_period_id, user_id, id DESC);

-- ── 4. Tenant-Integrity Triggers for 9 HR/Payroll Tables Missing company_id FK ──
CREATE TRIGGER IF NOT EXISTS trg_cwc_company_fk_ins
BEFORE INSERT ON company_work_calendars
FOR EACH ROW
WHEN NOT EXISTS (SELECT 1 FROM companies WHERE id = NEW.company_id)
BEGIN
  SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed: company_work_calendars.company_id');
END;

CREATE TRIGGER IF NOT EXISTS trg_cwc_company_fk_upd
BEFORE UPDATE OF company_id ON company_work_calendars
FOR EACH ROW
WHEN NOT EXISTS (SELECT 1 FROM companies WHERE id = NEW.company_id)
BEGIN
  SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed: company_work_calendars.company_id');
END;

CREATE TRIGGER IF NOT EXISTS trg_work_shifts_company_fk_ins
BEFORE INSERT ON work_shifts
FOR EACH ROW
WHEN NOT EXISTS (SELECT 1 FROM companies WHERE id = NEW.company_id)
BEGIN
  SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed: work_shifts.company_id');
END;

CREATE TRIGGER IF NOT EXISTS trg_work_shifts_company_fk_upd
BEFORE UPDATE OF company_id ON work_shifts
FOR EACH ROW
WHEN NOT EXISTS (SELECT 1 FROM companies WHERE id = NEW.company_id)
BEGIN
  SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed: work_shifts.company_id');
END;

CREATE TRIGGER IF NOT EXISTS trg_leave_types_company_fk_ins
BEFORE INSERT ON leave_types
FOR EACH ROW
WHEN NOT EXISTS (SELECT 1 FROM companies WHERE id = NEW.company_id)
BEGIN
  SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed: leave_types.company_id');
END;

CREATE TRIGGER IF NOT EXISTS trg_leave_types_company_fk_upd
BEFORE UPDATE OF company_id ON leave_types
FOR EACH ROW
WHEN NOT EXISTS (SELECT 1 FROM companies WHERE id = NEW.company_id)
BEGIN
  SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed: leave_types.company_id');
END;

CREATE TRIGGER IF NOT EXISTS trg_leave_balances_company_fk_ins
BEFORE INSERT ON leave_balances
FOR EACH ROW
WHEN NOT EXISTS (SELECT 1 FROM companies WHERE id = NEW.company_id)
BEGIN
  SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed: leave_balances.company_id');
END;

CREATE TRIGGER IF NOT EXISTS trg_leave_balances_company_fk_upd
BEFORE UPDATE OF company_id ON leave_balances
FOR EACH ROW
WHEN NOT EXISTS (SELECT 1 FROM companies WHERE id = NEW.company_id)
BEGIN
  SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed: leave_balances.company_id');
END;

CREATE TRIGGER IF NOT EXISTS trg_company_assets_company_fk_ins
BEFORE INSERT ON company_assets
FOR EACH ROW
WHEN NOT EXISTS (SELECT 1 FROM companies WHERE id = NEW.company_id)
BEGIN
  SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed: company_assets.company_id');
END;

CREATE TRIGGER IF NOT EXISTS trg_company_assets_company_fk_upd
BEFORE UPDATE OF company_id ON company_assets
FOR EACH ROW
WHEN NOT EXISTS (SELECT 1 FROM companies WHERE id = NEW.company_id)
BEGIN
  SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed: company_assets.company_id');
END;

CREATE TRIGGER IF NOT EXISTS trg_benefit_plans_company_fk_ins
BEFORE INSERT ON benefit_plans
FOR EACH ROW
WHEN NOT EXISTS (SELECT 1 FROM companies WHERE id = NEW.company_id)
BEGIN
  SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed: benefit_plans.company_id');
END;

CREATE TRIGGER IF NOT EXISTS trg_benefit_plans_company_fk_upd
BEFORE UPDATE OF company_id ON benefit_plans
FOR EACH ROW
WHEN NOT EXISTS (SELECT 1 FROM companies WHERE id = NEW.company_id)
BEGIN
  SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed: benefit_plans.company_id');
END;

CREATE TRIGGER IF NOT EXISTS trg_benefit_enrollments_company_fk_ins
BEFORE INSERT ON benefit_enrollments
FOR EACH ROW
WHEN NOT EXISTS (SELECT 1 FROM companies WHERE id = NEW.company_id)
BEGIN
  SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed: benefit_enrollments.company_id');
END;

CREATE TRIGGER IF NOT EXISTS trg_benefit_enrollments_company_fk_upd
BEFORE UPDATE OF company_id ON benefit_enrollments
FOR EACH ROW
WHEN NOT EXISTS (SELECT 1 FROM companies WHERE id = NEW.company_id)
BEGIN
  SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed: benefit_enrollments.company_id');
END;

CREATE TRIGGER IF NOT EXISTS trg_payroll_components_company_fk_ins
BEFORE INSERT ON payroll_components
FOR EACH ROW
WHEN NOT EXISTS (SELECT 1 FROM companies WHERE id = NEW.company_id)
BEGIN
  SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed: payroll_components.company_id');
END;

CREATE TRIGGER IF NOT EXISTS trg_payroll_components_company_fk_upd
BEFORE UPDATE OF company_id ON payroll_components
FOR EACH ROW
WHEN NOT EXISTS (SELECT 1 FROM companies WHERE id = NEW.company_id)
BEGIN
  SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed: payroll_components.company_id');
END;

CREATE TRIGGER IF NOT EXISTS trg_payroll_idempotency_company_fk_ins
BEFORE INSERT ON payroll_idempotency_keys
FOR EACH ROW
WHEN NOT EXISTS (SELECT 1 FROM companies WHERE id = NEW.company_id)
BEGIN
  SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed: payroll_idempotency_keys.company_id');
END;

CREATE TRIGGER IF NOT EXISTS trg_payroll_idempotency_company_fk_upd
BEFORE UPDATE OF company_id ON payroll_idempotency_keys
FOR EACH ROW
WHEN NOT EXISTS (SELECT 1 FROM companies WHERE id = NEW.company_id)
BEGIN
  SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed: payroll_idempotency_keys.company_id');
END;

INSERT OR IGNORE INTO schema_migrations (version, name, checksum, applied_at)
VALUES ('0027', '0027_enterprise_indexes_and_integrity.sql', 'enterprise-phase3-indexes-fk', '2026-12-31T00:00:00.000Z');
