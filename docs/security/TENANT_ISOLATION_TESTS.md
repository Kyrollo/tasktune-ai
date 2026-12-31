# TaskTune AI — Tenant Isolation Tests & Verification Evidence

- **Target Architecture:** Shared EU D1 (`tasktune-d1-eu-staging`, `0001`–`0027`) with strict `company_id` scoping on all `103` tenant-owned tables (`16` global/control-plane tables).
- **Primary Test Suites:**
  - `workers/r4-2-gateway/tests/isolation/adversarial_cross_tenant.test.mjs`
  - `workers/r4-2-gateway/tests/isolation/tenant_isolation_r7_family18.test.mjs`
  - `workers/r4-2-gateway/tests/query_plan_and_integrity.test.mjs`
  - `workers/r4-2-gateway/tests/cf_access_and_sharding.test.mjs`
  - `scripts/verify_d1_tenant_isolation.py` (+ `scripts/tests/test_d1_tenant_isolation.py`)

## 1. Automated Static Enforcement (`verify_d1_tenant_isolation.py`)

Every gateway source file (`84` files inspected) passes the following hard invariants with **`0` errors**:
- No un-scoped SQL query referencing a tenant-owned table without `company_id` predicate.
- Zero `SELECT *` queries across all `71` gateway SQL source modules (replaced with schema-verified column lists).
- Zero dynamic `${table}` SQL interpolations (static allowlisted statements in `organization_repo.mjs`).
- Zero unbounded `.all()` SELECT calls (explicit `LIMIT` / keyset cursor pagination via `src/core/pagination.mjs`).

## 2. Database-Layer Enforcement (`0027_enterprise_indexes_and_integrity.sql`)

- `113` total `idx_*` composite tenant-scoped indexes verified on a fresh `0001`–`0027` database.
- `18` `BEFORE INSERT` / `BEFORE UPDATE` triggers enforce `company_id` existence in `companies(id)` on all `9` HR/Payroll tables from `0024`/`0025` that lacked declarative foreign keys (`company_work_calendars`, `work_shifts`, `leave_types`, `leave_balances`, `company_assets`, `benefit_plans`, `benefit_enrollments`, `payroll_components`, `payroll_idempotency_keys`).
- `EXPLAIN QUERY PLAN` verified index-backed `SEARCH ... USING INDEX` on a 200-tenant, 5,000-task dataset (e.g., `SEARCH tasks USING INDEX idx_tasks_company_project_status_id (company_id=? AND project_id=? AND status=?)`).

## 3. Adversarial Cross-Tenant Matrix (Company A vs Company B)

Verified by `adversarial_cross_tenant.test.mjs` and `cf_access_and_sharding.test.mjs`:

| Domain / Attack Vector | Expected Result | Result |
|---|---|---|
| Users & Profiles | Company A cannot read, edit, or delete Company B users | `PASS` |
| Projects & Tasks | Company A cannot read, mutate, or delete Company B projects/tasks | `PASS` |
| HR & Payroll Records | Cross-tenant reads/writes rejected; invalid `company_id` blocked by triggers | `PASS` |
| Documents / Knowledge Base | Cross-tenant reads/exports rejected | `PASS` |
| Invitations | Cross-tenant list/revoke rejected | `PASS` |
| Subscriptions & Billing | Cross-tenant entitlement/subscription access rejected | `PASS` |
| Audit Events | Cross-tenant audit log listing rejected | `PASS` |
| AI Usage / Drafts / BYOK | Cross-tenant AI usage and credential access rejected | `PASS` |
| Reports & Exports | Cross-tenant export data completely excluded | `PASS` |
| Uploaded Files / Object Keys | `buildTenantObjectKey` rejects path traversal & wrong tenant prefix | `PASS` |
| Forged `company_id` (body/query/header) | Server ignores/rejects client-supplied tenant IDs | `PASS` |
| Webhook Tenant Misrouting | Forged/unsigned payment webhook denied (`401`/`403`/`409`) | `PASS` |
| Revoked Session / Membership | Stale token rejected immediately (`401`) | `PASS` |
| Suspended Tenant Writes | Writes blocked for suspended workspace | `PASS` |
| Concurrent Interleaved Requests | `60` concurrent interleaved A/B reads return zero cross-tenant bleed | `PASS` |
| Cache Key Isolation | `TenantScopedMemoryCache` namespaces by `t:<companyId>:`, denies sensitive namespaces | `PASS` |
| Queue / Background Context | `createQueuePublisher` enforces positive numeric `companyId` envelope | `PASS` |

## 4. Test Execution Summary

- `node --test workers/r4-2-gateway/tests/*.test.mjs workers/r4-2-gateway/tests/isolation/*.test.mjs`: **`133/133` passed** (`0` failed).
- `python scripts/verify_d1_tenant_isolation.py`: **`PASS`** (`84` files, `0` errors).
- `python -m pytest scripts/tests -q`: **`70/70` passed** (including `test_r4_migrations.py` `32/32`).
- Note: Local SQLite/node tests verify logic and schema constraints; live Staging post-deploy isolation between 2 real disposable QA tenants is executed separately in Phase 13.
