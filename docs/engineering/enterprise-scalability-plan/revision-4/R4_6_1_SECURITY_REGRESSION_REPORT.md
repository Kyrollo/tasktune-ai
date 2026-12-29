# R4-6.1 — Security & Tenant-Isolation Regression Report

**Date:** `2026-12-21` · **Sev-0 Failures:** **`0`** · **Cross-Tenant Leaks:** **`0`**

- **Authorization bugs closed in R4-6.1:**
  1. `DELETE /api/tasks/{taskId}/comments/{commentId}` now rejects non-author Members with **`403 FORBIDDEN`** (verified live).
  2. `POST`/`PUT`/`DELETE /api/tasks/{taskId}/subtasks*` now reject Members with **`403 FORBIDDEN`** (verified live).
  3. `DELETE /api/projects/{id}` now enforces **`409 PROJECT_HAS_TASKS`** instead of silently cascading child tasks (verified live).
- **Fail-closed D1 check:** `new D1TenantScopedRepository(null, ...)` explicitly throws `503 D1_NOT_CONFIGURED` (no silent in-memory fallback).
- **Safe user reads:** `GET /api/users` verified live to exclude `password_hash` and restrict cross-tenant access.
- **Secret redaction & masking:** `PUT /api/ai/config` never echoes `encrypted_api_key`; `D1AuditLogger` strips secrets.
- **Post-test state:** Ephemeral `JWT_SECRET` deleted; `leftover_companies = 0`; `PRAGMA foreign_key_check = []`; all **7 immutable/protected SHA-256 checksums** unchanged.
