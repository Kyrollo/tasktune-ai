# TaskTune AI — SQL Server Migration Rehearsal Report

**Date:** 2026-11-30  
**Branch:** `dev`  
**Target instance (Development Rehearsal):** `localhost\SQLEXPRESS` — Microsoft SQL Server 2025 (RTM) 17.0.1000.7 (X64)  
**Scope:** Base schema (`setup_database.sql`) + all 19 checked-in migrations (`002`–`004`, `006`–`021`)  
**Verdict:** **PASS** (Clean install, upgrade from `010` with synthetic tenant data, and double-run idempotency all exited `0`)

> Historical rehearsal artifact: the `dev` branch label above records where this report was produced, not the current GitHub default or remediation branch. Current branch/SHA facts and the additional local migration rerun evidence are in [IMPLEMENTATION_STATE.md](IMPLEMENTATION_STATE.md) and [RELEASE_EVIDENCE.md](RELEASE_EVIDENCE.md). This report is not evidence of a fresh restore from backup during the current remediation.

---

## 1. Rehearsal Paths Executed

### Path 1 — Clean Install (`TaskTune_Rehearsal_Clean`)
- Initialized disposable database from `setup_database.sql` (scoped to `TaskTune_Rehearsal_Clean`; live `TaskTuneAIDatabase` untouched).
- Executed all 19 migration scripts (`002`–`021`) in order via `sqlcmd -b`.
- **Result:** All 19 scripts returned `exit=0`. Final user table count: **69**; `dbo.SchemaMigrations` row count: **11** (`011`–`021`).

### Path 1B — Double-Run Idempotency (`TaskTune_Rehearsal_Clean`)
- Re-executed all 19 migration scripts (`002`–`021`) a second time against the already-migrated database.
- **Result:** All 19 scripts returned `exit=0` (40–61 ms each). Table count remained **69** (`pass1=69, pass2=69`); `dbo.SchemaMigrations` remained **11** (`pass1=11, pass2=11`).

### Path 2 — Upgrade from `010` with Synthetic Tenant Data (`TaskTune_Rehearsal_Upgrade`)
- Initialized disposable database through `010`.
- Seeded synthetic tenant (`Rehearsal Synth Corp`) and user (`synth-ceo@rehearsal.local`, `Role = 1`).
- Applied migrations `011`–`021` in order.
- **Result:** All 11 upgrade scripts returned `exit=0`. Data invariants verified:
  - `SynthCompanies = 1` (preserved)
  - `SynthUsers = 1` (preserved)
  - `MigrationRows = 11`
  - `TableCount = 69`

---

## 2. Script Execution & Checksum Summary

| Seq | Script | Pass 1 (ms) | Pass 2 (ms) | Upgrade (ms) | Exit |
|---|---|---:|---:|---:|---:|
| 002 | `20261117_002_account_security.sql` | 51 | 40 | — | 0 |
| 003 | `20261117_003_communication_approval_outbox.sql` | 53 | 41 | — | 0 |
| 004 | `20261117_004_communication_outbox_leases.sql` | 53 | 40 | — | 0 |
| 006 | `20261118_006_tenant_lifecycle.sql` | 69 | 40 | — | 0 |
| 007 | `20261118_007_subscription_entitlements.sql` | 63 | 53 | — | 0 |
| 008 | `20261118_008_usage_metering.sql` | 48 | 40 | — | 0 |
| 009 | `20261128_009_schema_reconciliation_and_platform_audit.sql` | 111 | 43 | — | 0 |
| 010 | `20261128_010_ai_quotas_billing_onboarding.sql` | 99 | 46 | — | 0 |
| 011 | `20261128_011_byok_plans_and_platform_owner.sql` | 59 | 42 | 56 | 0 |
| 012 | `20261128_012_api_key_consumption_tracking.sql` | 54 | 46 | 54 | 0 |
| 013 | `20261128_013_knowledge_base_rag.sql` | 69 | 61 | 72 | 0 |
| 014 | `20261128_014_security_threatguard_and_mfa.sql` | 78 | 60 | 75 | 0 |
| 015 | `20261129_015_employee_access_and_reporting.sql` | 53 | 43 | 50 | 0 |
| 016 | `20261129_016_leave_management.sql` | 61 | 50 | 65 | 0 |
| 017 | `20261129_017_attendance_and_shifts.sql` | 55 | 41 | 52 | 0 |
| 018 | `20261129_018_attendance_system_capture_source.sql` | 54 | 41 | 56 | 0 |
| 019 | `20261129_019_hr_workforce_lifecycle.sql` | 62 | 42 | 78 | 0 |
| 020 | `20261129_020_payroll_foundation.sql` | 50 | 41 | 59 | 0 |
| 021 | `20261129_021_hr_module_feature_entitlements.sql` | 52 | 39 | 57 | 0 |

*(Full SHA-256 checksums for all scripts are recorded in [MIGRATION_REGISTRY.md](MIGRATION_REGISTRY.md).)*

The registry checksums cover each SQL file's bytes. `dbo.SchemaMigrations.Sha256Hex` instead stores SHA-256 of each migration name for tracked rows `011`–`022`; that column is not evidence that the applied script bytes match the current files. Compare release artifact checksums to the registry before execution. A content-hash-aware migration runner remains a design decision.

---

## 3. Remediation Rehearsal — Migration `022` and Restore (2026-11-30)

This automated rehearsal ran on the local SQL Server 2025 instance using uniquely named disposable databases. It did not run `setup_database.sql`'s destructive database drop/create header and did not access the existing `TaskTuneAIDatabase`.

- **Fresh-schema path:** applied the base schema DDL and migrations `002`–`022`, reran the ordered migration set, injected a failure during migration `022` history-row insertion, observed the column present with no `022` history row, removed the synthetic trigger, and reran successfully.
- **Upgrade path:** started from the base schema plus migrations through `010`, inserted a synthetic tenant, user, and refresh-token session, then applied `011`–`022`.
- **Invariants:** tenant and user rows remained present; the pre-existing session received `MfaAuthenticated = 0`; all 12 tracked rows (`011`–`014`, `015`–`021`, and `022`) were present.
- **Restore path:** took a `WITH CHECKSUM` backup, ran `RESTORE VERIFYONLY WITH CHECKSUM`, restored to a second unique database, and verified schema, migration history, tenant row, and user row. The test cleans up both databases and its backup file.
- **Observed duration:** 1,122 ms from before disposable database creation through migration, invariant, backup, verify, and restore checks. The timing excludes compilation and final database/backup cleanup; it is a local test measurement, not a production RTO commitment.

The focused test output is retained at [migration-upgrade-022.trx](artifacts/migration-upgrade-022.trx); the latest full backend suite report is [remediation-backend-final.trx](artifacts/remediation-backend-final.trx). The earlier full suite remains at [remediation-backend-full.trx](artifacts/remediation-backend-full.trx).

Production SQL Server 2022 compatibility, off-host and combined SQL/files/Qdrant/Redis restore, owner-approved RTO/RPO, and database-owner sign-off remain open.

---

## 4. Pre-Deployment Note

This rehearsal satisfies the **development SQL Server** gate on `MSSQL$SQLEXPRESS`. Before production deployment, repeat this exact rehearsal against the target Docker container image (`mcr.microsoft.com/mssql/server:2022-latest`) and against a restored copy of the target backup.
