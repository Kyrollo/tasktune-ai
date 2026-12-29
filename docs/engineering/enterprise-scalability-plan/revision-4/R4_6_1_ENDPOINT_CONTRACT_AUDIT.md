# R4-6.1 — First-Wave Endpoint Contract Audit (`.NET` vs. TypeScript D1)

**Date:** `2026-12-21` · **Worker:** `tasktune-r4-2-gateway` (`v aba1a8d3-aeac-4e1f-9da9-906e21ddc4de`, **`98.83 KiB` / `20.86 KiB` gzip**, `1 ms` startup)
**Baseline Source:** Direct inspection of `CompaniesController.cs`, `ProjectsController.cs`, `CommentsController.cs`, `SubtasksController.cs`, `TenantUsageController.cs`.

## 1. Real Gaps Found & Hardened in R4-6.1

| Endpoint | `.NET` Behavior Discovered | R4-6 Gap | Hardened Fix Applied |
|---|---|---|---|
| `GET /api/projects` | Returns `{ items, totalCount }` | Returned `{ items }` only | Added `countProjects()` + `Promise.all` returning `{ items, totalCount }` |
| `DELETE /api/projects/{id}` | `Manager+` role; returns **`409 Conflict`** if project has tasks | Required `Admin`; relied on silent `ON DELETE CASCADE` | Pre-checks task count → **`409 PROJECT_HAS_TASKS`**; role aligned to `Manager+` |
| `POST /api/tasks/{taskId}/comments` | Max `2000` chars (`400`) | No max length check | Enforced `1..2000` chars (`400 VALIDATION_ERROR`) |
| `DELETE /api/tasks/{taskId}/comments/{commentId}` | **Author OR `Manager+` moderator** (`403` otherwise) | Any tenant Member could delete another Member's comment | Enforced author or `Manager+` check → **`403 FORBIDDEN`** |
| `POST`/`PUT`/`DELETE /api/tasks/{taskId}/subtasks*` | **`Manager+` role** + max `200` chars | Missing `Manager+` RBAC check & length cap | Enforced `requireRole(tenant, "Manager")` + `<= 200` chars (`400`/`403`) |
| `GET /api/tenant/usage` | Validates `year` (`2000..2100`) & `month` (`1..12`) (`400`) | Ignored invalid query params | Enforced strict integer range validation (`400 VALIDATION_ERROR`) |

## 2. Documented Schema-Level Differences (Deferred to Future Wave)
- `Companies`: D1 `companies` table lacks `settings_json` / `ai_suspended` (deferred; do not alter `0001`).
- `Projects`: D1 `projects` lacks `description`, `manager_id`, `start_date`, `end_date` (uses `budget_minor_units`, `status`).
- `Subtasks`: D1 `subtasks` uses boolean `is_completed` (0/1) vs `.NET` 3-state `byte Status` (`0/1/2`).
- `Comments`: D1 column is `body` (TS accepts both `body` and `content` on input).
