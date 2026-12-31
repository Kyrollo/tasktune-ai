-- Phase 7 Additive Migration: Payroll (Configurable Components, Periods, Payslips, Idempotency)
-- Pure D1/SQLite DDL: idempotent, strictly additive, every tenant table keyed by company_id first.
-- ZERO hard-coded Egyptian tax or social insurance rates; all components remain company-configurable
-- until verified by an accountant. Zero bank transfer integration. Zero edits to 0001-0024.

-- 1. Configurable earning & deduction components
CREATE TABLE IF NOT EXISTS payroll_components (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('earning', 'deduction')),
  calculation_type TEXT NOT NULL DEFAULT 'fixed' CHECK (calculation_type IN ('fixed', 'percentage_of_base')),
  default_value REAL NOT NULL DEFAULT 0 CHECK (default_value >= 0),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, code)
);

-- 2. Payroll periods (dual-control approval lock: approved_by != created_by)
CREATE TABLE IF NOT EXISTS payroll_periods (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  currency_code TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'paid')),
  created_by INTEGER NOT NULL,
  approved_by INTEGER,
  approved_at TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, period_start, period_end)
);
CREATE INDEX IF NOT EXISTS idx_payroll_periods_start ON payroll_periods (company_id, period_start DESC);

-- 3. Payslips (strictly scoped via assertPayrollSalaryAccess: HR, Admin, or own user only)
CREATE TABLE IF NOT EXISTS payslips (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  payroll_period_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  base_salary REAL NOT NULL DEFAULT 0 CHECK (base_salary >= 0),
  allowances REAL NOT NULL DEFAULT 0 CHECK (allowances >= 0),
  bonus REAL NOT NULL DEFAULT 0 CHECK (bonus >= 0),
  income_tax_deduction REAL NOT NULL DEFAULT 0 CHECK (income_tax_deduction >= 0),
  social_insurance_deduction REAL NOT NULL DEFAULT 0 CHECK (social_insurance_deduction >= 0),
  other_deductions REAL NOT NULL DEFAULT 0 CHECK (other_deductions >= 0),
  custom_lines_json TEXT NOT NULL DEFAULT '[]',
  gross_pay REAL NOT NULL DEFAULT 0 CHECK (gross_pay >= 0),
  total_deductions REAL NOT NULL DEFAULT 0 CHECK (total_deductions >= 0),
  net_pay REAL NOT NULL DEFAULT 0 CHECK (net_pay >= 0),
  currency_code TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'paid')),
  notes TEXT,
  paid_by INTEGER,
  paid_at TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, payroll_period_id, user_id),
  FOREIGN KEY (company_id, payroll_period_id) REFERENCES payroll_periods (company_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_payslips_user ON payslips (company_id, user_id, payroll_period_id DESC);

-- 4. Payroll write idempotency keys
CREATE TABLE IF NOT EXISTS payroll_idempotency_keys (
  company_id INTEGER NOT NULL,
  idempotency_key TEXT NOT NULL,
  operation TEXT NOT NULL,
  response_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (company_id, idempotency_key)
);
