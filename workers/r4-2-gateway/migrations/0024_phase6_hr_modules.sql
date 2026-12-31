-- Phase 6 Additive Migration: HR Modules (Attendance & Shifts, Leave, Employee Reviews, Workforce)
-- Pure D1/SQLite DDL: idempotent, strictly additive, every tenant table keyed by company_id first.
-- Zero mutations to historical migrations 0001-0023.

-- 1. Company work calendar settings (weekend days + IANA timezone)
CREATE TABLE IF NOT EXISTS company_work_calendars (
  company_id INTEGER PRIMARY KEY,
  weekend_days_json TEXT NOT NULL DEFAULT '[5,6]',
  time_zone_id TEXT NOT NULL DEFAULT 'Africa/Cairo',
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

-- 2. Company holidays (fixed & annual recurring)
CREATE TABLE IF NOT EXISTS company_holidays (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  name TEXT NOT NULL,
  holiday_date TEXT NOT NULL,
  is_recurring INTEGER NOT NULL DEFAULT 0 CHECK (is_recurring IN (0, 1)),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id)
);
CREATE INDEX IF NOT EXISTS idx_company_holidays_date ON company_holidays (company_id, holiday_date);

-- 3. Work shifts
CREATE TABLE IF NOT EXISTS work_shifts (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  name TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  break_minutes INTEGER NOT NULL DEFAULT 0 CHECK (break_minutes >= 0 AND break_minutes <= 720),
  grace_minutes INTEGER NOT NULL DEFAULT 0 CHECK (grace_minutes >= 0 AND grace_minutes <= 180),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, name)
);

-- 4. Employee shift assignments
CREATE TABLE IF NOT EXISTS employee_shift_assignments (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  work_shift_id INTEGER NOT NULL,
  days_of_week_mask INTEGER NOT NULL CHECK (days_of_week_mask >= 1 AND days_of_week_mask <= 127),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  created_by INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id)
);
CREATE INDEX IF NOT EXISTS idx_shift_assign_user ON employee_shift_assignments (company_id, user_id, effective_from);

-- 5. Attendance records
CREATE TABLE IF NOT EXISTS attendance_records (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  work_shift_id INTEGER NOT NULL,
  work_date TEXT NOT NULL,
  scheduled_start_utc TEXT NOT NULL,
  scheduled_end_utc TEXT NOT NULL,
  check_in_utc TEXT,
  check_out_utc TEXT,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'present', 'late', 'early_leave', 'late_and_early', 'missed', 'on_leave', 'holiday')),
  late_minutes INTEGER NOT NULL DEFAULT 0 CHECK (late_minutes >= 0),
  early_leave_minutes INTEGER NOT NULL DEFAULT 0 CHECK (early_leave_minutes >= 0),
  worked_minutes INTEGER NOT NULL DEFAULT 0 CHECK (worked_minutes >= 0),
  break_minutes INTEGER NOT NULL DEFAULT 0 CHECK (break_minutes >= 0),
  capture_source TEXT NOT NULL DEFAULT 'web' CHECK (capture_source IN ('web', 'system', 'manual', 'correction')),
  is_manual_adjustment INTEGER NOT NULL DEFAULT 0 CHECK (is_manual_adjustment IN (0, 1)),
  adjusted_by INTEGER,
  adjusted_at TEXT,
  notes TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, user_id, work_date)
);
CREATE INDEX IF NOT EXISTS idx_attendance_user_date ON attendance_records (company_id, user_id, work_date DESC);

-- 6. Attendance correction requests with approval workflow
CREATE TABLE IF NOT EXISTS attendance_corrections (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  attendance_record_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  work_date TEXT NOT NULL,
  requested_check_in_utc TEXT NOT NULL,
  requested_check_out_utc TEXT,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by INTEGER,
  reviewed_at TEXT,
  review_comment TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id)
);
CREATE INDEX IF NOT EXISTS idx_att_corrections_status ON attendance_corrections (company_id, status, created_at DESC);

-- 7. Leave types
CREATE TABLE IF NOT EXISTS leave_types (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  is_paid INTEGER NOT NULL DEFAULT 1 CHECK (is_paid IN (0, 1)),
  requires_attachment INTEGER NOT NULL DEFAULT 0 CHECK (requires_attachment IN (0, 1)),
  requires_approval INTEGER NOT NULL DEFAULT 1 CHECK (requires_approval IN (0, 1)),
  annual_allowance_days REAL NOT NULL DEFAULT 0 CHECK (annual_allowance_days >= 0),
  maximum_consecutive_days REAL NOT NULL DEFAULT 0 CHECK (maximum_consecutive_days >= 0),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, code)
);

-- 8. Leave balances per user, leave type & calendar year
CREATE TABLE IF NOT EXISTS leave_balances (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  leave_type_id INTEGER NOT NULL,
  year INTEGER NOT NULL CHECK (year >= 2000 AND year <= 2200),
  allocated_days REAL NOT NULL DEFAULT 0 CHECK (allocated_days >= 0),
  carried_over_days REAL NOT NULL DEFAULT 0 CHECK (carried_over_days >= 0),
  used_days REAL NOT NULL DEFAULT 0 CHECK (used_days >= 0),
  pending_days REAL NOT NULL DEFAULT 0 CHECK (pending_days >= 0),
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, user_id, leave_type_id, year)
);

-- 9. Leave requests
CREATE TABLE IF NOT EXISTS leave_requests (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  leave_type_id INTEGER NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  requested_days REAL NOT NULL CHECK (requested_days > 0),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  approver_user_id INTEGER,
  decision_by INTEGER,
  decision_at TEXT,
  decision_comment TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  submitted_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id)
);
CREATE INDEX IF NOT EXISTS idx_leave_req_user ON leave_requests (company_id, user_id, submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_leave_req_approver ON leave_requests (company_id, status, approver_user_id);

-- 10. Multi-year leave balance reservation ledger
CREATE TABLE IF NOT EXISTS leave_request_balance_allocations (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  leave_request_id INTEGER NOT NULL,
  leave_balance_id INTEGER NOT NULL,
  leave_year INTEGER NOT NULL,
  allocated_days REAL NOT NULL CHECK (allocated_days > 0),
  created_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id)
);
CREATE INDEX IF NOT EXISTS idx_leave_alloc_req ON leave_request_balance_allocations (company_id, leave_request_id);

-- 11. Periodic employee reviews (complementing Phase 4 task_evaluations)
CREATE TABLE IF NOT EXISTS employee_reviews (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  employee_user_id INTEGER NOT NULL,
  reviewer_user_id INTEGER NOT NULL,
  review_period TEXT NOT NULL,
  overall_score REAL NOT NULL CHECK (overall_score >= 0 AND overall_score <= 100),
  quality_score REAL NOT NULL CHECK (quality_score >= 0 AND quality_score <= 100),
  timeliness_score REAL NOT NULL CHECK (timeliness_score >= 0 AND timeliness_score <= 100),
  collaboration_score REAL NOT NULL CHECK (collaboration_score >= 0 AND collaboration_score <= 100),
  strengths TEXT,
  improvements TEXT,
  summary TEXT,
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('draft', 'submitted', 'acknowledged')),
  acknowledged_at TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id)
);
CREATE INDEX IF NOT EXISTS idx_employee_reviews_emp ON employee_reviews (company_id, employee_user_id, created_at DESC);

-- 12. Recruitment applicants
CREATE TABLE IF NOT EXISTS job_applicants (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  candidate_name TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  job_title TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'direct',
  stage TEXT NOT NULL DEFAULT 'applied' CHECK (stage IN ('applied', 'screening', 'interview', 'offer', 'hired', 'rejected')),
  notes TEXT NOT NULL DEFAULT '',
  created_by INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id)
);
CREATE INDEX IF NOT EXISTS idx_job_applicants_stage ON job_applicants (company_id, stage, updated_at DESC);

-- 13. Onboarding tasks
CREATE TABLE IF NOT EXISTS onboarding_tasks (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  employee_user_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'completed')),
  created_by INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  completed_at TEXT,
  PRIMARY KEY (company_id, id)
);
CREATE INDEX IF NOT EXISTS idx_onboarding_emp ON onboarding_tasks (company_id, employee_user_id, status);

-- 14. Performance goals
CREATE TABLE IF NOT EXISTS performance_goals (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  metric_name TEXT NOT NULL DEFAULT '',
  target_value REAL NOT NULL CHECK (target_value > 0),
  current_value REAL NOT NULL DEFAULT 0 CHECK (current_value >= 0),
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'completed')),
  created_by INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id)
);
CREATE INDEX IF NOT EXISTS idx_perf_goals_user ON performance_goals (company_id, user_id, end_date DESC);

-- 15. Expense claims
CREATE TABLE IF NOT EXISTS expense_claims (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  amount REAL NOT NULL CHECK (amount > 0),
  currency_code TEXT NOT NULL,
  expense_date TEXT NOT NULL,
  receipt_reference TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  review_comment TEXT,
  reviewed_by INTEGER,
  reviewed_at TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id)
);
CREATE INDEX IF NOT EXISTS idx_expense_claims_user ON expense_claims (company_id, user_id, created_at DESC);

-- 16. Company assets
CREATE TABLE IF NOT EXISTS company_assets (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  asset_tag TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '',
  serial_number TEXT,
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'assigned')),
  assigned_to_user_id INTEGER,
  assigned_at TEXT,
  returned_at TEXT,
  notes TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, asset_tag)
);

-- 17. Benefit plans
CREATE TABLE IF NOT EXISTS benefit_plans (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  name TEXT NOT NULL,
  provider_name TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  employee_contribution REAL NOT NULL DEFAULT 0 CHECK (employee_contribution >= 0),
  employer_contribution REAL NOT NULL DEFAULT 0 CHECK (employer_contribution >= 0),
  currency_code TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id)
);

-- 18. Benefit enrollments
CREATE TABLE IF NOT EXISTS benefit_enrollments (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  benefit_plan_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'declined')),
  notes TEXT,
  reviewed_by INTEGER,
  reviewed_at TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, benefit_plan_id, user_id)
);
