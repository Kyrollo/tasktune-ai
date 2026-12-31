# TaskTune AI — SQL & Query Audit Report

- **Date:** `2026-12-31`
- **Scope:** All `73` gateway SQL modules (`workers/r4-2-gateway/src/`) and migrations `0001`–`0027` (`119` non-FTS tables; `103` tenant-scoped, `16` global/control-plane)
- **Automated Gate:** `scripts/verify_d1_tenant_isolation.py` (`PASS`, `84` files checked, `0` errors)

## 1. Before vs After Findings

| Audit Category | BEFORE (Baseline) | AFTER (Phase 3 + Phase 8) | Enforcement |
|---|---:|---:|---|
| `SELECT *` queries in gateway source | `71` (across `10` modules) | **`0`** | `verify_d1_tenant_isolation.py` |
| Dynamic `${table}` SQL interpolations | `organization_repo.mjs` | **`0`** (static allowlisted SQL) | `verify_d1_tenant_isolation.py` |
| Unbounded `.all()` SELECT queries | Multiple repos | **`0`** (explicit `LIMIT` / keyset cursor) | `verify_d1_tenant_isolation.py` |
| HR/Payroll tables missing `companies(id)` FK | `9` (`0024`/`0025`) | **`0`** (`18` `BEFORE INSERT/UPDATE` triggers in `0027`) | `query_plan_and_integrity.test.mjs` |
| Composite tenant-scoped `idx_*` indexes | Pre-`0027` baseline | **`113`** total (`0027` additive) | `test_r4_migrations.py` |
| Wrong table name in `/api/platform/monitoring` | `tenant_daily_io_usage` (silently swallowed `0`) | Fixed to **`tenant_daily_d1_usage`** (`d1_writes`, `d1_reads`) | `phase8_ops_dlq_backup.test.mjs` |
| Keyset/cursor pagination | Offset-only | `src/core/pagination.mjs` (`users`, `audit_logs`, `projects`, `tasks`) | `query_plan_and_integrity.test.mjs` |

## 2. `EXPLAIN QUERY PLAN` Verification (200 Tenants, 5,000 Tasks)

Evaluated via `workers/r4-2-gateway/scripts/d1_capacity_benchmark.mjs` (`artifacts/perf-tmp/d1-benchmark.json`, local SQLite — NOT Cloudflare edge):
- **Dataset:** `200` tenants, `1,000` users, `5,000` tasks, `3.19 MB` total database size (`seedMs: 51 ms`).
- **Measured Local SQLite Micro-Benchmark:**
  - Reads (`2,000` ops): **`54,261.1` QPS** (`p50: 0.017 ms`, `p95: 0.020 ms`, `p99: 0.065 ms`).
  - Writes (`1,000` ops): **`236,849.0` QPS** (`p50: 0.004 ms`, `p95: 0.007 ms`, `p99: 0.010 ms`).
- **Query Plan:**
  ```text
  SEARCH tasks USING INDEX idx_tasks_company_project_status_id (company_id=? AND project_id=? AND status=?)
  ```
- Additional hot routes (`projects`, `tasks`, `users`, `audit_logs`, `payroll_periods`, `payslips`) use `company_id`-leading composite indexes with zero full-table scans (`SCAN ...` eliminated on tenant-scoped queries).

## 3. Remaining Recommendations

- Keep monitoring `d1WritesToday` and `tenantBreakdown` via `GET /api/platform/monitoring` to identify noisy-neighbor tenants early.
- Note that raw SQLite micro-benchmark QPS reflects in-process C execution only; HTTP + Worker runtime + single-threaded request serialization yields `~120–134 req/s` in local real `workerd` (see `LOAD_TEST_REPORT.md`).
