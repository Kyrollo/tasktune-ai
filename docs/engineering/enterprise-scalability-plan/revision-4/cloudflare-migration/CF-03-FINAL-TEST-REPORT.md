# CF-03 — Final Test Report

- **Date:** 2026-12-29 | **Workspace:** `E:\TaskTune\backups\cf03-workspace-20261229`
- **Status:** **`CF-03 PASS — CORE D1 FOUNDATION VERIFIED; PROMOTION PENDING REVIEW`**

## Suite results

| Test / Check | Exact Command | Exit | Result | Notes |
|---|---|---:|---|---|
| Workers suite (`36`) | `node --test "workers/*/tests/*.test.mjs"` | `0` | **36 pass / 0 fail / 0 skip** (`1050.0 ms`) | Incl. `cf03_core_domain.test.mjs` (`OrgChart` + `TaskDependencies`) |
| Migration pytest (`13`) | `python -B -m pytest -p no:cacheprovider scripts/tests/test_r4_migrations.py -q` | `0` | **13 pass / 0 fail** (`0.18s`) | Explicitly verifies frozen 13+3 hashes AND additive `0010` hash, interrupted recovery `[5..10]`, conflict rejection, repeat idempotency |
| Full Python regression | `python -B -m pytest -p no:cacheprovider scripts/tests tasktune-agents/tests -q --tb=short` | `1` *(snapshot)* | **126 pass / 1 skip / 4 fail** (`11.61s`) | All 4 failures are CF-01 excluded-doc `FileNotFoundError`s (`MIGRATION_REGISTRY.md`, `endpoint-authorization-audit.md`, `test_real_repo_passes_es0_governance`); zero code defects |
| Wave-2 SQLite validator | `python -B scripts/verify_r4_wave2.py` | `0` | **PASS** | `8` concurrent CAS writers, `FK violations=[]`, `integrity=[('ok',)]` |
| `git diff --check` | `git diff --check` | `0` | **PASS** | Clean |
| Frozen hash check | SHA-256 vs `baseline.json` + `additions.json` | `0` | **16/16 MATCH (`drift=0`)** | `0010` pinned separately: `d8c27f7dacb5a1fb050f168b712659a3f1aadb9b1c43261c8b2f63d369f8bc2d` |

## Real local Wrangler D1 validation (`--local --persist-to <temp>`, zero `--remote`)

| Check | Result |
|---|---|
| Fresh apply `0001`–`0010` | **`FRESH_0001_0010_OK=True`** |
| Repeat apply `0010` | **`REPEAT_0010_EXIT=0`** |
| Seed multi-tenant fixtures | **`SEED_EXIT=0`** |
| Cross-tenant FK rejection (`employee_reporting_lines`) | **`CROSS_TENANT_REPORTING_REJECTED=True`** |
| Self-dependency CHECK rejection (`task_dependencies`) | **`SELF_DEP_REJECTED=True`** |
| `PRAGMA foreign_key_check` | **`FK_VIOLATIONS=0`** |
| `EXPLAIN QUERY PLAN` (`employee_reporting_lines`) | `SEARCH employee_reporting_lines USING INDEX idx_reporting_lines_active (company_id=? AND is_primary=? AND relationship_type=? AND effective_from<?)` |
| `EXPLAIN QUERY PLAN` (`task_dependency_ids`) | `SEARCH task_dependency_ids USING INDEX idx_task_dep_ids_task (company_id=? AND task_id=?)` |
| `PRAGMA integrity_check` on local D1 | `not authorized: SQLITE_AUTH` *(D1 platform restriction; local SQLite returns `('ok',)`)* |
| CAS `UPDATE ... WHERE version=1` (`--command --json`) | Executed cleanly (`success: true`); CLI `--json` omits `meta.changes` (Worker binding `.run()` exposes it) |
| Temp persist dir cleanup | **`CLEANUP_REMOVED=True`** |
