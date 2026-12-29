# CF-03 — Domain Relationship Map

```mermaid
erDiagram
  companies ||--o{ users : "company_id"
  companies ||--o{ departments : "company_id"
  departments ||--o{ departments : "parent_department_id"
  departments ||--o{ positions : "department_id"
  positions ||--o{ positions : "reports_to_position_id"
  users ||--o| user_org_assignments : "(company_id, user_id)"
  departments ||--o{ user_org_assignments : "(company_id, department_id)"
  positions ||--o{ user_org_assignments : "(company_id, position_id)"
  users ||--o{ employee_reporting_lines : "employee_user_id"
  users ||--o{ employee_reporting_lines : "manager_user_id"
  companies ||--o{ projects : "company_id"
  projects ||--o{ tasks : "(company_id, project_id)"
  tasks ||--o| task_creators : "(company_id, task_id)"
  tasks ||--o{ task_dependencies : "task_id"
  tasks ||--o{ task_dependencies : "depends_on_task_id"
  task_dependencies ||--|| task_dependency_ids : "(company_id, task_id, depends_on_task_id)"
  tasks ||--o{ subtasks : "(company_id, task_id)"
  tasks ||--o{ task_comments : "(company_id, task_id)"
  users ||--o| user_settings : "(company_id, user_id)"
```

## Key tenant-isolation invariants

- Every domain table uses composite primary/foreign keys starting with `company_id` so cross-tenant references fail at the SQLite/D1 constraint layer.
- `employee_reporting_lines` enforces `employee_user_id <> manager_user_id` and `effective_to IS NULL OR effective_to >= effective_from`.
- `task_dependencies` + `task_dependency_ids` enforce `task_id <> depends_on_task_id`, `dependency_type_code BETWEEN 0 AND 3`, and cascade delete on `task_dependencies` → `task_dependency_ids`.
- `user_settings` (`0009`) is strictly isolated per `(company_id, user_id)` and never reads company `settings`.
