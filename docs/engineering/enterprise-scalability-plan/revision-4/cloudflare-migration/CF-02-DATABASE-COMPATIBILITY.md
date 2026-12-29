# CF-02 — Database Compatibility Assessment (SQL Server → Cloudflare D1)

- **Scope:** 259 `.cs`/`.sql` files in `cf02-workspace-20261229`, 22 SQL Server migrations (`Script Database/Migrations/`), 9 D1 migrations (`0001`–`0009`).
- **Verdict:** **`REQUIRES_REFACTOR`** — SQL Server to D1 is a full dialect, concurrency, and schema-topology port, **not** a provider string change.

## 1. Static T-SQL / EF Core inventory

| Construct | Hits | Files | Impact & D1 Translation |
|---|---:|---:|---|
| `NVARCHAR` | 179 | 19 | SQLite uses `TEXT` (UTF-8). Re-verify max-length enforcement in application DTOs and `CHECK(length(col) <= N)` where strict. |
| `THROW` | 174 | 43 | Mix of C# `throw` and T-SQL `THROW`; audit SQL migration scripts individually. |
| `DATETIME2` | 104 | 18 | Store ISO-8601 UTC `TEXT` (`strftime('%Y-%m-%dT%H:%M:%fZ','now')`). Never mix local offsets. |
| `IDENTITY(` | 43 | 16 | Translate to `INTEGER PRIMARY KEY AUTOINCREMENT` (or explicit deterministic IDs for outbox/migrations). |
| `GETUTCDATE(` | 34 | 3 | Replace with `CURRENT_TIMESTAMP` or explicit UTC ISO-8601 bound parameter. |
| `rowversion` | 32 | 22 | **High risk:** SQLite has no auto-incrementing `rowversion`. Replace with explicit `version INTEGER NOT NULL DEFAULT 1` + CAS `WHERE id=? AND version=?` (already patterned in R4 gateway). |
| `UseSqlServer` | 17 | 16 | EF Core SQL Server provider hard-coded across runtime/test registrations. |
| `ExecuteSql` | 10 | 3 | Raw SQL must be individually audited and rewritten for SQLite/D1. |
| `UPDLOCK` / `HOLDLOCK` / `ROWLOCK` | 14 | 13 | **High risk:** SQLite/D1 has no row-level locks. Rely on single-threaded per-DB execution + atomic `db.batch()` + CAS `UPDATE ... WHERE version=?` (`changes === 1`). |
| `UNIQUEIDENTIFIER` | 6 | 4 | Store lowercase canonical UUID `TEXT` generated in Worker via `crypto.randomUUID()`. |
| `FromSql` | 5 | 5 | Raw EF Core queries require SQLite dialect rewrite + parameterized bindings. |
| `OUTPUT inserted` | 4 | 3 | Replace with SQLite `RETURNING` clause (verify in D1). |
| `DATEADD` | 3 | 3 | Replace with SQLite `datetime(col, '+N days')` or Worker UTC math. |
| `TOP (n)` | 3 | 3 | Replace with `LIMIT n`. |
| `MERGE` | 2 | 1 | Replace with `INSERT ... ON CONFLICT(...) DO UPDATE SET ...`. |
| `SCOPE_IDENTITY` | 1 | 1 | Replace with `last_insert_rowid()` / `RETURNING id`. |

## 2. Transaction control audit (`workers/`)

| File | Hits | Action |
|---|---:|---|
| `workers/es2-feasibility/src/d1_adapter_and_workloads.mjs` | 5 | Test/probe-only (`import { DatabaseSync } from "node:sqlite"`). **Exclude from deployed bundles.** |
| `workers/api/tests/es8_rag_dev_eval.test.mjs` | 4 | Test-only. |
| `workers/es2-feasibility/tests/es2_workers_harness.test.mjs` | 4 | Test-only. |
| `workers/api/src/**`, `workers/r4-2-gateway/src/**` | **0** | Clean — zero manual `BEGIN`/`COMMIT`/`ROLLBACK`/`SAVEPOINT`. |

## 3. Existing D1 migrations (0001–0009) status

- `workers/api/migrations/0001_initial_d1_schema.sql` through `0004_knowledge_rag_and_quotas.sql` (frozen hashes preserved).
- `workers/r4-2-gateway/migrations/0005_p1_schema_parity.sql` through `0009_user_settings.sql` (0005–0006 frozen).
- Verified locally: `CF02-TEST-PY11` (11/11 PASS), `CF02-TEST-W2` (0 FK violations, `integrity=[('ok',)]`, 8 concurrent CAS writers), `CF02-SPK-01` (batch rollback atomic on mid-batch FK error).

## 4. Key D1 constraints for CF-03 design

- **No manual tx control** over Worker binding/REST — always use `env.DB.batch([...])` for multi-statement atomicity.
- **Single-threaded per D1 database** and **10 GB max per Paid DB** (500 MB per Free DB). Do **not** assume one global DB forever or one DB per tenant without modelling tenant size and write contention.
- **Query budget:** Keep hot paths strictly bounded (avoid N+1 loops) and use composite `(company_id, id)` foreign keys on all tenant-owned tables.
- **Excluded legacy SQL:** `TaskTuneAI_Full*.sql`, `TaskTuneMerged.sql`, and `seed_*.sql` were excluded from CF-01. Review before building full local seed fixtures.
