# TaskTune AI — Database Architecture

- **Authoritative Staging Database:** Cloudflare EU D1 (`tasktune-d1-eu-staging`, ID `f689dc34-5b7f-4692-a01e-c17ae0508de9`, `jurisdiction = "eu"`)
- **Schema Baseline:** SQLite / D1 migrations `0001`–`0027` (`workers/api/migrations/` `0001`–`0004`, `workers/r4-2-gateway/migrations/` `0005`–`0027`)
- **Legacy Archive:** `tasktune-backend/Script Database/` (SQL Server `.NET 10` legacy track — NOT written by Cloudflare Worker runtime; zero dual-write)

## 1. Authoritative Source-of-Truth Separation

- Every active SaaS business entity (identities, tenants, memberships, users, departments, projects, tasks, HR attendance/leave/workforce, payroll, billing/entitlements, email outbox, AI provider registry/BYOK/drafts/runs, audit logs, knowledge base + FTS5) is owned exclusively by **Cloudflare EU D1**.
- Durable Object `AbuseLimiterDO` (SQLite-backed) owns transient distributed rate-limit counters only — never primary business records.
- No dual-write exists between D1 and the legacy SQL Server database.

## 2. Table Classification (`119` Non-FTS Tables)

- **Tenant-scoped tables (`103` tables):** Every row carries `company_id NOT NULL` with composite primary/unique keys and `company_id`-leading composite indexes.
- **Global / Control-plane tables (`16` tables):** `companies`, `identities`, `platform_admins`, `platform_admin_sessions`, `platform_audit_logs`, `subscription_plans`, `plan_features`, `contact_inquiries`, `platform_email_settings`, `schema_migrations`, etc.
- **Virtual Search Table:** `knowledge_chunks_fts` (SQLite FTS5 lexical search index; `semantic_vector_search` remains disabled on `$0` Workers Free).

## 3. Integrity Constraints & Migration `0027`

`workers/r4-2-gateway/migrations/0027_enterprise_indexes_and_integrity.sql` (`SHA-256: a986be42377598eb403b8a4ba42d95f09be8454acbe3b335a0a4a5155cf8af75`) adds:
- **`113` total `idx_*` composite tenant-scoped indexes** covering high-frequency list/filter/sort access patterns.
- **`18` `BEFORE INSERT` / `BEFORE UPDATE` tenant FK triggers** enforcing valid `companies(id)` references on all 9 HR/Payroll tables introduced in `0024`/`0025` lacking declarative foreign keys:
  1. `company_work_calendars`
  2. `work_shifts`
  3. `leave_types`
  4. `leave_balances`
  5. `company_assets`
  6. `benefit_plans`
  7. `benefit_enrollments`
  8. `payroll_components`
  9. `payroll_idempotency_keys`
- Explicit `INSERT OR IGNORE INTO schema_migrations` entry for version `'0027'`.

## 4. Query Safety & Pagination Standards

Verified continuously by `scripts/verify_d1_tenant_isolation.py`:
- **Zero `SELECT *`** across all `73` gateway SQL modules (schema-verified explicit column projections).
- **Zero dynamic `${table}` interpolation** (`organization_repo.mjs` uses static allowlisted SQL).
- **Zero unbounded `.all()` queries** — all collection reads enforce `LIMIT` and/or keyset cursor pagination via `src/core/pagination.mjs` (`users`, `audit_logs`, `projects`, `tasks`, exports in chunks of `500`).
- **Prepared statements only** with bound parameters.
- **`EXPLAIN QUERY PLAN` verified** on a 200-tenant / 5,000-task dataset (e.g., `SEARCH tasks USING INDEX idx_tasks_company_project_status_id (company_id=? AND project_id=? AND status=?)`).

## 5. Multi-Tenant Scaling Path (No Premature Migration)

- `workers/r4-2-gateway/src/core/db_router.mjs` encapsulates `resolveTenantDb`, `resolveControlPlaneDb`, and `withReadSession` (D1 Sessions API-ready) so the codebase can move from **Option A (single optimized D1)** to **Option B (horizontal tenant-sharded D1)** or **Option C (managed PostgreSQL via Cloudflare Hyperdrive)** without rewriting repositories.
- Full trade-off and pricing analysis lives in `docs/performance/CAPACITY_PLAN.md`.
