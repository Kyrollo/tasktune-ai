PRAGMA foreign_keys = ON;

-- 1. Users additive columns (ZERO rebuild of users; preserves all 0001-0005 composite FKs)
ALTER TABLE users ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1));
ALTER TABLE users ADD COLUMN role_code INTEGER CHECK (role_code IS NULL OR role_code BETWEEN 0 AND 5);

-- 2. Departments (tenant-scoped hierarchy + per-company unique name)
CREATE TABLE IF NOT EXISTS departments (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  department_name TEXT NOT NULL CHECK (length(trim(department_name)) BETWEEN 1 AND 150),
  description TEXT,
  parent_department_id INTEGER,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, department_name),
  CHECK (parent_department_id IS NULL OR parent_department_id <> id),
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, parent_department_id) REFERENCES departments (company_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_departments_parent ON departments (company_id, parent_department_id);

-- 3. Positions (tenant-scoped hierarchy, level 1..20)
CREATE TABLE IF NOT EXISTS positions (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  department_id INTEGER,
  position_title TEXT NOT NULL CHECK (length(trim(position_title)) BETWEEN 1 AND 150),
  hierarchy_level INTEGER NOT NULL DEFAULT 1 CHECK (hierarchy_level BETWEEN 1 AND 20),
  responsibilities TEXT,
  reports_to_position_id INTEGER,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  CHECK (reports_to_position_id IS NULL OR reports_to_position_id <> id),
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, department_id) REFERENCES departments (company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, reports_to_position_id) REFERENCES positions (company_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_positions_dept ON positions (company_id, department_id);
CREATE INDEX IF NOT EXISTS idx_positions_reports ON positions (company_id, reports_to_position_id);

-- 4. User Org Assignments (Option U1: DB-enforced composite FKs without rebuilding users)
CREATE TABLE IF NOT EXISTS user_org_assignments (
  company_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  department_id INTEGER,
  position_id INTEGER,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, user_id),
  FOREIGN KEY (company_id, user_id) REFERENCES users (company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, department_id) REFERENCES departments (company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, position_id) REFERENCES positions (company_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_user_org_dept ON user_org_assignments (company_id, department_id);
CREATE INDEX IF NOT EXISTS idx_user_org_pos ON user_org_assignments (company_id, position_id);

-- 5. Bugs (explicit company_id + status/resolved_at parity per BugsController.cs:86)
CREATE TABLE IF NOT EXISTS bugs (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  task_id INTEGER NOT NULL,
  reported_by INTEGER NOT NULL,
  bug_description TEXT NOT NULL CHECK (length(trim(bug_description)) BETWEEN 1 AND 4000),
  risk_level INTEGER NOT NULL CHECK (risk_level BETWEEN 0 AND 5),
  status INTEGER NOT NULL DEFAULT 0 CHECK (status BETWEEN 0 AND 3),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  resolved_at TEXT,
  PRIMARY KEY (company_id, id),
  CHECK ((status = 2 AND resolved_at IS NOT NULL) OR (status <> 2 AND resolved_at IS NULL)),
  FOREIGN KEY (company_id, task_id) REFERENCES tasks (company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, reported_by) REFERENCES users (company_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_bugs_tenant_task ON bugs (company_id, task_id, created_at DESC);

-- 6. Task Dependencies (no self-edge; multi-hop cycle check enforced via app BFS -> 409)
CREATE TABLE IF NOT EXISTS task_dependencies (
  company_id INTEGER NOT NULL,
  task_id INTEGER NOT NULL,
  depends_on_task_id INTEGER NOT NULL,
  dependency_type TEXT NOT NULL DEFAULT 'finish_to_start',
  created_by INTEGER,
  created_at TEXT NOT NULL,
  PRIMARY KEY (company_id, task_id, depends_on_task_id),
  CHECK (task_id <> depends_on_task_id),
  FOREIGN KEY (company_id, task_id) REFERENCES tasks (company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, depends_on_task_id) REFERENCES tasks (company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, created_by) REFERENCES users (company_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_task_deps_reverse ON task_dependencies (company_id, depends_on_task_id);

-- 7. Notifications
CREATE TABLE IF NOT EXISTS notifications (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  notification_type TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  related_task_id INTEGER,
  related_project_id INTEGER,
  is_read INTEGER NOT NULL DEFAULT 0 CHECK (is_read IN (0, 1)),
  sent_at TEXT NOT NULL,
  read_at TEXT,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, user_id) REFERENCES users (company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, related_task_id) REFERENCES tasks (company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, related_project_id) REFERENCES projects (company_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_notifications_user_sent ON notifications (company_id, user_id, sent_at DESC);

-- 8. Tenant Settings
CREATE TABLE IF NOT EXISTS settings (
  company_id INTEGER PRIMARY KEY,
  settings_json TEXT NOT NULL DEFAULT '{}',
  version INTEGER NOT NULL DEFAULT 1,
  updated_by INTEGER,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, updated_by) REFERENCES users (company_id, id) ON DELETE RESTRICT
);

-- 9. Role Permissions
CREATE TABLE IF NOT EXISTS role_permissions (
  company_id INTEGER NOT NULL,
  role_id INTEGER NOT NULL CHECK (role_id BETWEEN 0 AND 5),
  resource TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('access', 'read', 'create', 'update', 'delete', 'export', 'approve')),
  can_perform INTEGER NOT NULL CHECK (can_perform IN (0, 1)),
  updated_by INTEGER,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, role_id, resource, action),
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, updated_by) REFERENCES users (company_id, id) ON DELETE RESTRICT
);

-- 10. User Permissions (dual partial unique indexes eliminate SQLite NULL uniqueness loopholes)
CREATE TABLE IF NOT EXISTS user_permissions (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  resource TEXT NOT NULL CHECK (resource IN (
    'employees', 'tasks', 'projects', 'reports', 'attendance', 'leave',
    'payroll', 'hr_cases', 'documents', 'org_chart', 'permissions', 'integrations'
  )),
  action TEXT NOT NULL CHECK (action IN ('read', 'create', 'update', 'delete', 'approve', 'export', 'manage')),
  scope TEXT NOT NULL CHECK (scope IN ('self', 'team', 'department', 'company', 'selected')),
  scope_resource_id INTEGER,
  can_perform INTEGER NOT NULL CHECK (can_perform IN (0, 1)),
  expires_at TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  CHECK (
    (scope = 'selected' AND scope_resource_id IS NOT NULL) OR
    (scope <> 'selected' AND scope_resource_id IS NULL)
  ),
  FOREIGN KEY (company_id, user_id) REFERENCES users (company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, created_by) REFERENCES users (company_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_user_perms_unscoped
  ON user_permissions (company_id, user_id, resource, action, scope)
  WHERE scope <> 'selected';
CREATE UNIQUE INDEX IF NOT EXISTS ux_user_perms_selected
  ON user_permissions (company_id, user_id, resource, action, scope_resource_id)
  WHERE scope = 'selected';
CREATE INDEX IF NOT EXISTS idx_user_perms_lookup ON user_permissions (company_id, user_id, resource, action);

-- 11. Security Chain Heads (atomic per-tenant & platform hash-chain state)
CREATE TABLE IF NOT EXISTS security_chain_heads (
  chain_key TEXT PRIMARY KEY,
  last_seq INTEGER NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
  last_hash_hex TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 12. Security Events (chain_key bound to scope+company_id; platform forces user_id IS NULL)
CREATE TABLE IF NOT EXISTS security_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chain_key TEXT NOT NULL,
  chain_seq INTEGER NOT NULL CHECK (chain_seq >= 1),
  scope TEXT NOT NULL CHECK (scope IN ('tenant', 'platform')),
  company_id INTEGER,
  user_id INTEGER,
  actor_ref TEXT,
  event_type TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('Info', 'Warning', 'High', 'Critical')),
  ip_address TEXT,
  user_agent TEXT,
  request_path TEXT,
  action_taken TEXT NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}',
  prev_hash_hex TEXT NOT NULL,
  event_hash_hex TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (chain_key, chain_seq),
  CHECK (
    (scope = 'tenant' AND company_id IS NOT NULL AND chain_key = 'tenant:' || CAST(company_id AS TEXT) AND actor_ref IS NULL) OR
    (scope = 'platform' AND company_id IS NULL AND chain_key = 'platform' AND user_id IS NULL)
  ),
  FOREIGN KEY (chain_key) REFERENCES security_chain_heads (chain_key) ON DELETE RESTRICT,
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, user_id) REFERENCES users (company_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_security_events_tenant ON security_events (scope, company_id, chain_seq DESC);
CREATE INDEX IF NOT EXISTS idx_security_events_severity ON security_events (scope, company_id, severity, id DESC);

-- 13. Security Blocks (scope-locked, soft-unblock history, explicit unblocked_by_scope + FK)
CREATE TABLE IF NOT EXISTS security_blocks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scope TEXT NOT NULL CHECK (scope IN ('tenant', 'platform')),
  company_id INTEGER,
  target_type TEXT NOT NULL CHECK (target_type IN ('IP', 'CIDR', 'User', 'ApiKey')),
  target_value TEXT NOT NULL CHECK (length(trim(target_value)) BETWEEN 1 AND 120),
  reason TEXT NOT NULL,
  source TEXT NOT NULL,
  hit_count INTEGER NOT NULL DEFAULT 0 CHECK (hit_count >= 0),
  cloudflare_rule_id TEXT,
  blocked_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  unblocked_at TEXT,
  unblocked_by_scope TEXT CHECK (unblocked_by_scope IS NULL OR unblocked_by_scope IN ('tenant', 'platform')),
  unblocked_by_company_id INTEGER,
  unblocked_by_user_id INTEGER,
  CHECK (
    (scope = 'tenant' AND company_id IS NOT NULL) OR
    (scope = 'platform' AND company_id IS NULL)
  ),
  CHECK (
    (unblocked_at IS NULL AND unblocked_by_scope IS NULL AND unblocked_by_company_id IS NULL AND unblocked_by_user_id IS NULL) OR
    (unblocked_at IS NOT NULL AND unblocked_by_scope IS NOT NULL AND unblocked_by_company_id IS NOT NULL AND unblocked_by_user_id IS NOT NULL)
  ),
  CHECK (
    unblocked_at IS NULL OR
    (scope = 'tenant' AND unblocked_by_scope = 'tenant' AND unblocked_by_company_id = company_id) OR
    (scope = 'platform' AND unblocked_by_scope = 'platform')
  ),
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE RESTRICT,
  FOREIGN KEY (unblocked_by_company_id, unblocked_by_user_id) REFERENCES users (company_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_security_blocks_active
  ON security_blocks (scope, company_id, target_type, target_value, expires_at)
  WHERE unblocked_at IS NULL;

-- 14. User Invitations
CREATE TABLE IF NOT EXISTS user_invitations (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  email TEXT NOT NULL,
  invited_role INTEGER NOT NULL CHECK (invited_role BETWEEN 0 AND 5),
  token_hash TEXT NOT NULL UNIQUE,
  department_id INTEGER,
  position_id INTEGER,
  invited_by_user_id INTEGER,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  CHECK (expires_at > created_at),
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, department_id) REFERENCES departments (company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, position_id) REFERENCES positions (company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, invited_by_user_id) REFERENCES users (company_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_invitations_pending
  ON user_invitations (company_id, email, expires_at)
  WHERE consumed_at IS NULL;

-- 15. Knowledge Access Grants (typed columns, zero polymorphic FK gap, zero triggers)
CREATE TABLE IF NOT EXISTS knowledge_access_grants (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  collection_id INTEGER NOT NULL,
  user_id INTEGER,
  role_id INTEGER CHECK (role_id IS NULL OR role_id BETWEEN 0 AND 5),
  department_id INTEGER,
  position_id INTEGER,
  permission TEXT NOT NULL CHECK (permission IN ('read', 'manage')),
  granted_by INTEGER,
  created_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  CHECK (
    (CASE WHEN user_id IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN role_id IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN department_id IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN position_id IS NOT NULL THEN 1 ELSE 0 END) = 1
  ),
  FOREIGN KEY (company_id, collection_id) REFERENCES knowledge_collections (company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, user_id) REFERENCES users (company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, department_id) REFERENCES departments (company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, position_id) REFERENCES positions (company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, granted_by) REFERENCES users (company_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_kgrants_user
  ON knowledge_access_grants (company_id, collection_id, user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_kgrants_role
  ON knowledge_access_grants (company_id, collection_id, role_id) WHERE role_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_kgrants_dept
  ON knowledge_access_grants (company_id, collection_id, department_id) WHERE department_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_kgrants_pos
  ON knowledge_access_grants (company_id, collection_id, position_id) WHERE position_id IS NOT NULL;

-- 16. Reports (metadata/pointers only; no binary PDF storage on Workers Free)
CREATE TABLE IF NOT EXISTS reports (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  report_type INTEGER NOT NULL DEFAULT 1 CHECK (report_type BETWEEN 1 AND 4),
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  file_path TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  generated_by INTEGER,
  created_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  CHECK (period_end >= period_start),
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, generated_by) REFERENCES users (company_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_reports_tenant_created ON reports (company_id, created_at DESC);

-- 17. Communications
CREATE TABLE IF NOT EXISTS communications (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  idempotency_key TEXT NOT NULL,
  sent_by INTEGER,
  recipient_type TEXT NOT NULL DEFAULT 'Individual' CHECK (recipient_type IN ('Individual', 'Department', 'Company')),
  recipient_label TEXT,
  recipient_department_id INTEGER,
  communication_type INTEGER NOT NULL DEFAULT 1 CHECK (communication_type IN (1, 2, 3)),
  cc_emails_json TEXT NOT NULL DEFAULT '[]',
  recommendation_used INTEGER NOT NULL DEFAULT 0 CHECK (recommendation_used IN (0, 1)),
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Recorded' CHECK (status IN ('Draft', 'PendingApproval', 'Approved', 'Rejected', 'Recorded', 'Queued', 'Failed')),
  sent_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, idempotency_key),
  CHECK (
    (recipient_type = 'Department' AND recipient_department_id IS NOT NULL) OR
    (recipient_type IN ('Individual', 'Company') AND recipient_department_id IS NULL)
  ),
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, sent_by) REFERENCES users (company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, recipient_department_id) REFERENCES departments (company_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_comms_tenant_sent ON communications (company_id, sent_at DESC);

-- 18. Communication Recipients (exact XOR: user_id OR non-empty email, never both, never neither)
CREATE TABLE IF NOT EXISTS communication_recipients (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  communication_id INTEGER NOT NULL,
  recipient_user_id INTEGER,
  recipient_email TEXT,
  delivery_status TEXT NOT NULL DEFAULT 'Recorded' CHECK (delivery_status IN ('Pending', 'Recorded', 'Queued', 'Failed')),
  PRIMARY KEY (company_id, id),
  CHECK (
    (recipient_user_id IS NOT NULL AND recipient_email IS NULL) OR
    (recipient_user_id IS NULL AND recipient_email IS NOT NULL AND length(trim(recipient_email)) > 0)
  ),
  FOREIGN KEY (company_id, communication_id) REFERENCES communications (company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, recipient_user_id) REFERENCES users (company_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_comm_rec_user
  ON communication_recipients (company_id, communication_id, recipient_user_id)
  WHERE recipient_user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_comm_rec_email
  ON communication_recipients (company_id, communication_id, lower(trim(recipient_email)))
  WHERE recipient_email IS NOT NULL;

-- 19. Communication Approvals
CREATE TABLE IF NOT EXISTS communication_approvals (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  communication_id INTEGER NOT NULL,
  requested_by INTEGER,
  decided_by INTEGER,
  decision TEXT NOT NULL DEFAULT 'Pending' CHECK (decision IN ('Pending', 'Approved', 'Rejected')),
  reason TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  requested_at TEXT NOT NULL,
  decided_at TEXT,
  PRIMARY KEY (company_id, id),
  CHECK (
    (decision = 'Pending' AND decided_at IS NULL AND decided_by IS NULL) OR
    (decision IN ('Approved', 'Rejected') AND decided_at IS NOT NULL AND decided_by IS NOT NULL)
  ),
  FOREIGN KEY (company_id, communication_id) REFERENCES communications (company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, requested_by) REFERENCES users (company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, decided_by) REFERENCES users (company_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_comm_approvals_pending ON communication_approvals (company_id, decision, requested_at DESC);
