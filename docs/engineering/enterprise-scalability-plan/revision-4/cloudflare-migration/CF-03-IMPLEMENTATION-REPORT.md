# CF-03 — Implementation Report

- **Workspace:** `E:\TaskTune\backups\cf03-workspace-20261229` (isolated, `remotes=0`)
- **Files added/changed (all inside isolated workspace only):**
  - `workers/r4-2-gateway/migrations/0010_core_domain_parity.sql` (new additive migration)
  - `workers/r4-2-gateway/src/core/core_domain_repo.mjs` (new: `getOrgChart`, `listTaskDependencies`, `addTaskDependency`, `deleteTaskDependency`)
  - `workers/r4-2-gateway/src/p1_routes.mjs` (wired `/api/org-chart` and `/api/tasks/{taskId}/dependencies[/{dependencyId}]`)
  - `workers/r4-2-gateway/src/router.mjs` (added `"/api/org-chart"` to `protectedPrefixes`)
  - `workers/r4-2-gateway/tests/cf03_core_domain.test.mjs` (new integration test suite)

## Domain slices implemented / verified

| Slice | Scope | Status | Evidence |
|---|---|---|---|
| **A — Organization hierarchy** | `GET /api/org-chart` (`OrgChartController`) + `Departments`/`Positions` parity | **VERIFIED** | `email` masked for non-HR/CEO/Admin/Manager; inactive users excluded; reporting lines scoped; `cf03_core_domain.test.mjs` + `notification.test.mjs` |
| **B — Projects & visibility** | Existing R4-6 `/api/projects` routes | **PARTIAL** | Basic CRUD/tenant isolation passes; full DTO/membership parity queued for CF-04 |
| **C — Tasks & dependency graph** | `GET/POST /api/tasks/{id}/dependencies`, `DELETE .../dependencies/{depId}` | **VERIFIED (deps)** / **PARTIAL (tasks)** | Role guard `403`, self-edge `400`, cross-tenant `404`, duplicate `409`, 3-node BFS cycle `409`, atomic `db.batch()`, cascade delete `204`. 8 `TasksController` actions remain `UNMATCHED` for CF-04. |
| **D — Comments & subtasks** | Existing R4-6 routes | **PARTIAL** | Ownership/tenant checks pass; concurrent race suite queued for CF-04 |
| **E — Profile & personal settings** | `GET/PUT /api/settings` (`0009_user_settings.sql`) | **VERIFIED** | Strictly isolated from company settings (`notification.test.mjs`) |

## Auth boundary preserved

- `R4-AUTH` remains `AUTH_BLOCKED` (11 endpoints return `503`). Zero password-hashing changes.
- Zero `node:*` imports and zero manual `BEGIN`/`COMMIT`/`ROLLBACK` in deployable Worker sources.
