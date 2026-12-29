# CF-03 — D1 Schema Design

## Type & concurrency mapping decisions

| SQL Server | D1 / SQLite | Rule applied |
|---|---|---|
| `NVARCHAR(N)` | `TEXT` | DTO length validation + `CHECK(length(trim(...)) BETWEEN ...)` |
| `DATETIME2` | `TEXT` | Canonical UTC ISO-8601 (`YYYY-MM-DDTHH:MM:SS.fffZ`) |
| `UNIQUEIDENTIFIER` | `TEXT` | Lowercase UUID from `crypto.randomUUID()` |
| `IDENTITY(1,1)` | `INTEGER` + `repo.allocateId(table)` | Composite `(company_id, id)` tenant-local IDs |
| `rowversion` | `version INTEGER NOT NULL DEFAULT 1` | Explicit CAS `WHERE company_id=? AND id=? AND version=?` |
| `UPDLOCK`/`HOLDLOCK`/`ROWLOCK` | `env.DB.batch([...])` + `meta.changes` check | Zero manual `BEGIN`/`COMMIT`/`ROLLBACK` |
| `OUTPUT inserted` | `RETURNING ...` | Supported in D1/SQLite (used in `organization_repo.mjs`) |
| `TOP (N)` / `MERGE` | `LIMIT N` / `INSERT ... ON CONFLICT DO UPDATE` | Rewritten per query |

## Additive migration `0010_core_domain_parity.sql`

- **`employee_reporting_lines`**: Composite `(company_id, id)` PK, `relationship_type IN ('line','functional','dotted')`, `is_primary IN (0,1)`, self-check, date-range check, FKs to `users`.
- **`task_dependency_ids`**: Stable numeric `dependency_id` mapping onto frozen `0006` `task_dependencies` via composite FK `ON DELETE CASCADE`, plus `dependency_type_code BETWEEN 0 AND 3` (`0=finish_to_start`, `1=start_to_start`, `2=finish_to_finish`, `3=start_to_finish`).
- **Covering indexes verified by real local Wrangler D1 `EXPLAIN QUERY PLAN`:**
  - `idx_reporting_lines_active` → `SEARCH employee_reporting_lines USING INDEX idx_reporting_lines_active (company_id=? AND is_primary=? AND relationship_type=? AND effective_from<?)`
  - `idx_task_dep_ids_task` → `SEARCH task_dependency_ids USING INDEX idx_task_dep_ids_task (company_id=? AND task_id=?)`
