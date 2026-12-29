# R4-6 — Live Remote D1 Tenant-Isolation Test Evidence

**Date:** `2026-12-21` · **Test Script:** `scratch/r4_6_live_d1_test.mjs` · **Synthetic Tenants:** `9401` (Alpha) & `9402` (Beta) — **cleaned up after run**.
**Result:** **`43 / 43 LIVE D1 PASS`** (`0` cross-tenant leaks, `0` exceptions).

| Test Scenario | Expected | Actual | Label |
|---|---|---|---|
| Missing Bearer token / invalid negative `companyId` | `401` / `401` | **`401` / `401`** | **`LIVE D1 PASS`** |
| `POST /api/auth/login` & `/register` | `503` (blocked) | **`503` / `503`** | **`LIVE D1 PASS`** |
| Member `PUT /api/companies/current` / `POST /api/projects` | `403` / `403` | **`403` / `403`** | **`LIVE D1 PASS`** |
| Beta cross-tenant `GET`/`PUT`/`DELETE` Alpha project | `404`/`404`/`404` | **`404`/`404`/`404`** | **`LIVE D1 PASS`** |
| Alpha stale `expectedVersion=1` on project `PUT` | `409` | **`409`** | **`LIVE D1 PASS`** |
| Alpha forged `company_id: 9402` on `POST /api/tasks` | `403` | **`403`** | **`LIVE D1 PASS`** |
| Beta FK mismatch (`projectId` owned by Alpha) | `404` | **`404`** | **`LIVE D1 PASS`** |
| **Concurrent writes** (`task_conc_1` + `task_conc_2`, both `expectedVersion=1`) | `[200, 409]` | **`[200, 409]`** | **`LIVE D1 PASS`** |
| Beta cross-tenant `GET`/`PUT`/`DELETE` Alpha task | `404`/`404`/`404` | **`404`/`404`/`404`** | **`LIVE D1 PASS`** |
| Arabic UTF-8 comment create + Beta cross-tenant `GET`/`DELETE` | `201`/`404`/`404` | **`201`/`404`/`404`** | **`LIVE D1 PASS`** |
| Subtask cross-tenant `GET`/`DELETE` + stale toggle | `404`/`404`/`409` | **`404`/`404`/`409`** | **`LIVE D1 PASS`** |
| AI config secret masked on `PUT` + Beta `GET` empty | `••••••••` / `0` items | **`••••••••` / `0` items** | **`LIVE D1 PASS`** |
| Audit log isolation (Alpha `>=5` rows vs Beta `0` rows) | `>=5` / `0` | **`>=5` / `0`** | **`LIVE D1 PASS`** |
| Cleanup delete (`DELETE` task, project, `companies 9401/9402`) | `200` + clean DB | **`PASS`** | **`LIVE D1 PASS`** |
