# TaskTune AI — Backup & Restore Drill Report

**Date:** 2026-11-30  
**Branch:** `dev`  
**SQL Server Instance (Local Drill):** `localhost\SQLEXPRESS` — Microsoft SQL Server 2025 (RTM) 17.0.1000.7 (X64)  
**Verdict:** **PASS** (Database backup, isolated restore, and data/schema invariant verification succeeded)

---

## 1. Drill Scope & Procedure
1. Provisioned an isolated source database (`TaskTune_Drill_Src`) from `setup_database.sql` + all 19 migrations (`002`–`021`).
2. Seeded synthetic tenant data (`Drill Tenant Corp`, `drill-ceo@tasktune.local`).
3. Executed full `BACKUP DATABASE` to disk (`tasktune_drill.bak`).
4. Restored the backup into a separate target database (`TaskTune_Drill_Restored`) using `WITH REPLACE, MOVE`.
5. Verified schema and data invariants on `TaskTune_Drill_Restored`, then dropped both temporary drill databases and the temporary `.bak` file.

---

## 2. Measured Results

| Metric | Measured Value |
|---|---|
| Backup elapsed time | `119 ms` |
| Backup file size | `6,452 KB` |
| Restore elapsed time (DB RTO baseline) | `277 ms` |
| Restored `Companies` invariant | `1` (expected `1`) |
| Restored `Users` invariant | `1` (expected `1`) |
| Restored `dbo.SchemaMigrations` rows | `11` (expected `11`) |
| Restored user tables | `69` (expected `69`) |

---

## 3. Remaining Pre-Production Drill Requirements
- Repeat this drill in staging with **encrypted off-host SQL Server backups**, **private attachment storage** (`App_Data/tasktune-private/uploads` or R2), **Qdrant snapshots**, and **Redis AOF/RDB persistence** together to measure full-stack production RTO/RPO.
