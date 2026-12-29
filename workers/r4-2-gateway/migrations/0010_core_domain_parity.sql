-- CF-03 Additive Migration 0010: Core Domain Parity
-- Strictly additive. Zero edits to frozen migrations 0001-0009.
-- Zero manual BEGIN/COMMIT/ROLLBACK statements (D1 Worker binding safe).

-- 1. Employee reporting lines (matches OrgChartController.cs EmployeeReportingLines)
CREATE TABLE IF NOT EXISTS employee_reporting_lines (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  employee_user_id INTEGER NOT NULL,
  manager_user_id INTEGER NOT NULL,
  relationship_type TEXT NOT NULL DEFAULT 'line' CHECK (relationship_type IN ('line', 'functional', 'dotted')),
  is_primary INTEGER NOT NULL DEFAULT 1 CHECK (is_primary IN (0, 1)),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  CHECK (employee_user_id <> manager_user_id),
  CHECK (effective_to IS NULL OR effective_to >= effective_from),
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, employee_user_id) REFERENCES users (company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, manager_user_id) REFERENCES users (company_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_reporting_lines_active
  ON employee_reporting_lines (company_id, is_primary, relationship_type, effective_from, effective_to);
CREATE INDEX IF NOT EXISTS idx_reporting_lines_employee
  ON employee_reporting_lines (company_id, employee_user_id);

-- 2. Stable integer dependency_id mapping for task_dependencies (TaskDependenciesController.cs parity)
-- Keeps frozen 0006 task_dependencies untouched while providing stable numeric dependencyId & 0..3 type code.
CREATE TABLE IF NOT EXISTS task_dependency_ids (
  company_id INTEGER NOT NULL,
  dependency_id INTEGER NOT NULL,
  task_id INTEGER NOT NULL,
  depends_on_task_id INTEGER NOT NULL,
  dependency_type_code INTEGER NOT NULL DEFAULT 0 CHECK (dependency_type_code BETWEEN 0 AND 3),
  created_at TEXT NOT NULL,
  PRIMARY KEY (company_id, dependency_id),
  UNIQUE (company_id, task_id, depends_on_task_id),
  CHECK (task_id <> depends_on_task_id),
  FOREIGN KEY (company_id, task_id, depends_on_task_id)
    REFERENCES task_dependencies (company_id, task_id, depends_on_task_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_task_dep_ids_task
  ON task_dependency_ids (company_id, task_id, dependency_id);
CREATE INDEX IF NOT EXISTS idx_task_dep_ids_depends
  ON task_dependency_ids (company_id, depends_on_task_id, dependency_id);

-- Note: schema_migrations tracking (version, name, checksum, applied_at) is recorded
-- by the migration runner alongside this DDL, matching frozen migrations 0005-0009.
