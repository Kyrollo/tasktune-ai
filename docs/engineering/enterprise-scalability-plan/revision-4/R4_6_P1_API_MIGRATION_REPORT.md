# R4-6 — First P1 API Wave Migration Report

**Date:** `2026-12-21` · **Wave Scope:** `Companies` (`2/2`), `Projects` (`5/5`), `Tasks` CRUD (`5/13`), `Comments` (`3/3`), `Subtasks` (`5/5`), `AI Config/Models/Usage` (`4/6`), `Tenant Usage` (`1/1`) = **`25` exact `.NET` P1 actions** (+ `GET /api/audit-logs`, `GET /api/users`).

| Controller | Verb | Exact `.NET` Route | Status | Test Evidence |
|---|---|---|---|---|
| `CompaniesController.cs` | `GET` | `/api/companies/current` | `IMPLEMENTED` | **`LIVE D1 PASS`** (`200`, `id=9401`) |
| `CompaniesController.cs` | `PUT` | `/api/companies/current` | `IMPLEMENTED` | **`LIVE D1 PASS`** (`200` Admin, `403` Member) |
| `ProjectsController.cs` | `GET` | `/api/projects` | `IMPLEMENTED` | `LOCAL PASS` (D1 parameterized SQL) |
| `ProjectsController.cs` | `GET` | `/api/projects/{id}` | `IMPLEMENTED` | **`LIVE D1 PASS`** (`200` Alpha, `404` Beta) |
| `ProjectsController.cs` | `POST` | `/api/projects` | `IMPLEMENTED` | **`LIVE D1 PASS`** (`201` Admin, `403` Member) |
| `ProjectsController.cs` | `PUT` | `/api/projects/{id}` | `IMPLEMENTED` | **`LIVE D1 PASS`** (`200`, `409` stale, `404` Beta) |
| `ProjectsController.cs` | `DELETE` | `/api/projects/{id}` | `IMPLEMENTED` | **`LIVE D1 PASS`** (`200` Alpha, `404` Beta) |
| `TasksController.cs` | `GET` | `/api/tasks` | `IMPLEMENTED` | **`LIVE D1 PASS`** (`401` unauth/invalid tenant) |
| `TasksController.cs` | `GET` | `/api/tasks/{id}` | `IMPLEMENTED` | **`LIVE D1 PASS`** (`404` Beta) |
| `TasksController.cs` | `POST` | `/api/tasks` | `IMPLEMENTED` | **`LIVE D1 PASS`** (`201`, `403` forged, `404` cross-FK) |
| `TasksController.cs` | `PUT` | `/api/tasks/{id}` | `IMPLEMENTED` | **`LIVE D1 PASS`** (`[200, 409]` concurrent race, `404` Beta) |
| `TasksController.cs` | `DELETE` | `/api/tasks/{id}` | `IMPLEMENTED` | **`LIVE D1 PASS`** (`200` Alpha, `404` Beta) |
| `TasksController.cs` | *8 AI/progress actions* | `/api/tasks/{id}/progress*`, `guidance*`, `ai-*` | `NOT RUN` | Remaining Wave 2 (requires live BYOK for AI parity) |
| `CommentsController.cs` | `GET` | `/api/tasks/{taskId}/comments` | `IMPLEMENTED` | **`LIVE D1 PASS`** (`404` Beta) |
| `CommentsController.cs` | `POST` | `/api/tasks/{taskId}/comments` | `IMPLEMENTED` | **`LIVE D1 PASS`** (`201` Arabic UTF-8) |
| `CommentsController.cs` | `DELETE` | `/api/tasks/{taskId}/comments/{commentId}` | `IMPLEMENTED` | **`LIVE D1 PASS`** (`200` Alpha, `404` Beta) |
| `SubtasksController.cs` | `GET` | `/api/tasks/{taskId}/subtasks` | `IMPLEMENTED` | **`LIVE D1 PASS`** (`404` Beta) |
| `SubtasksController.cs` | `POST` | `/api/tasks/{taskId}/subtasks` | `IMPLEMENTED` | **`LIVE D1 PASS`** (`201`) |
| `SubtasksController.cs` | `PUT` | `/api/tasks/{taskId}/subtasks/{id}` | `IMPLEMENTED` | `LOCAL PASS` (D1 parameterized SQL) |
| `SubtasksController.cs` | `PATCH` | `/api/tasks/{taskId}/subtasks/{id}/toggle` | `IMPLEMENTED` | **`LIVE D1 PASS`** (`200`, `409` stale) |
| `SubtasksController.cs` | `DELETE` | `/api/tasks/{taskId}/subtasks/{id}` | `IMPLEMENTED` | **`LIVE D1 PASS`** (`200` Alpha, `404` Beta) |
| `AIConfigController.cs` | `GET` | `/api/ai/models` | `IMPLEMENTED` | **`LIVE D1 PASS`** (`11` providers) |
| `AIConfigController.cs` | `GET` | `/api/ai/config` | `IMPLEMENTED` | **`LIVE D1 PASS`** (Beta `0` items) |
| `AIConfigController.cs` | `PUT` | `/api/ai/config` | `IMPLEMENTED` | **`LIVE D1 PASS`** (masked `••••••••`, ciphertext never returned) |
| `AIConfigController.cs` | `GET` | `/api/ai/usage-by-key` | `IMPLEMENTED` | **`LIVE D1 PASS`** (`200`) |
| `AIConfigController.cs` | `POST`/`GET` | `/api/ai/models/discover`, `/api/ai/logs` | `NOT RUN` | Remaining Wave 2 |
| `TenantUsageController.cs` | `GET` | `/api/tenant/usage` | `IMPLEMENTED` | **`LIVE D1 PASS`** (`200`, accurate `task_count`) |
| `AuthController.cs` | `POST` | `/api/auth/login`, `/api/auth/register` | **`BLOCKED`** | **`LIVE D1 PASS`** (`503` fail-closed; password option pending) |

**Total progress:** `25` first-wave P1 actions (+ `AuditLogs` & `Users` safe read) integrated against real remote D1. **Remaining ~200 legacy actions remain explicitly `NOT_MIGRATED`** (never fake `200`, never `501` placeholders).
