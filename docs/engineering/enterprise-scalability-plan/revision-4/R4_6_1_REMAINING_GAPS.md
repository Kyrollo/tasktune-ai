# R4-6.1 — Remaining Gaps & Legacy `es2_*` Table Audit

**Date:** `2026-12-21`

## 1. Legacy `es2_*` Tables (NOT Deleted)
Inspected read-only on `tasktune-es2-test`:
- `es2_tasks`: **`1` row**
- `es2_outbox`: **`1` row**
- `es2_seq`: created by `workers/es2-feasibility/src/probe_worker.mjs` (lines `206–238`).
- **References in codebase:** Strictly isolated to `workers/es2-feasibility/src/probe_worker.mjs`. Zero references in `workers/api/` or `workers/r4-2-gateway/`.
- **Recommendation:** Safe to retire **only** in a future, separately approved cleanup task after `ES-2` archival.

## 2. Schema-Level Differences (Deferred to Additive Migration `0005+`)
- `companies`: lacks `settings_json`, `ai_suspended`
- `projects`: lacks `description`, `manager_id`, `start_date`, `end_date`
- `subtasks`: 2-state `is_completed` vs `.NET` 3-state `byte Status` (`0/1/2`)

## 3. Blocked / Unverified Actions
- `POST /api/auth/login` & `/register`: **`BLOCKED`** (password hashing Option A/C/D pending owner choice).
- `8` Task AI/progress/guidance actions + `/api/ai/models/discover` + `/api/ai/logs`: **`NOT RUN`** (await authorized BYOK keys / Wave 2 tables).
- **`~200` remaining Wave 2–4 `.NET` actions:** **`NOT RUN`** (outside R4-6.1 scope).
