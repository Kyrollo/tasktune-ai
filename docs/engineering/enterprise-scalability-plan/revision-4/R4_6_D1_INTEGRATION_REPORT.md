# R4-6 — D1 Integration Report (`tasktune-es2-test`)

**Date:** `2026-12-21` · **Worker:** `https://tasktune-r4-2-gateway.es2-feasibility.workers.dev` (`v 8801537e-c5d4-46ef-a41a-e420a5efb467`, **`96.30 KiB` / `20.35 KiB` gzip**)
**D1 Database:** `tasktune-es2-test` (`56aa4dbe-48ec-4fc7-9868-b88de2a4419a`, `WEUR`/`LHR`, `0.22 MB`, **isolated test DB only**).

## 1. Key Engineering Changes (Zero Production Impact)
- **Binding added:** `workers/r4-2-gateway/wrangler.toml` → `env.DB` bound strictly to `tasktune-es2-test`.
- **Real D1 Repository:** `workers/r4-2-gateway/src/core/d1_sql_repo.mjs` (`D1TenantScopedRepository` + `D1AuditLogger`):
  - **Fail-closed:** Throws `503 D1_NOT_CONFIGURED` if `env.DB` is absent — **zero silent in-memory fallback**.
  - **Parameterized SQL ONLY:** `?` bindings on every `SELECT`/`INSERT`/`UPDATE`/`DELETE`.
  - **Atomic `db.batch()`:** Pairs domain writes (`projects`, `tasks`, `task_comments`, `ai_configurations`) with `audit_logs`.
  - **Per-tenant sequence allocation:** Uses `sequences (company_id, sequence_name)` table matching migrations `0001`–`0004`.
  - **Optimistic concurrency:** `AND version = ?` on updates/toggles; returns `409 VERSION_CONFLICT` on stale/concurrent writes.
  - **Secret redaction:** `D1AuditLogger` strips API keys/bearer tokens automatically; `listAiConfigsMasked()` never returns `encrypted_api_key`.
- **RBAC alignment:** Added D1 schema roles `Viewer` and `Owner` alongside existing ranks in `src/core/rbac.mjs`.
- **P1 Route Plugin:** `workers/r4-2-gateway/src/p1_routes.mjs` preserving exact `.NET` routes for `Companies`, `Projects`, `Tasks`, `Comments`, `Subtasks`, `AI Config/Models/Usage`, `Audit Logs`, `Users`, and `Tenant Usage`.
- **Router gating:** `router.mjs` routes all non-agent domain requests directly to `handleP1D1Route` unless `deps.useInMemory === true` (unit-test only).

## 2. Live Remote D1 Result
- **`43 / 43` assertions `LIVE D1 PASS`** (including concurrent `[200, 409]` optimistic write race).
- **Cleanup verified:** Synthetic tenants `9401` and `9402` deleted (cascade), ephemeral `JWT_SECRET` deleted afterward.
