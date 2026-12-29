# R4-6.1 — Complete First-Wave Live Remote D1 Verification

**Date:** `2026-12-21` · **Test DB:** `tasktune-es2-test` (`56aa4dbe-48ec-4fc7-9868-b88de2a4419a`) · **Synthetic Tenants:** `9401` & `9402` (deleted & verified `leftover_companies = 0`).
**Results:** **`43/43` (R4-6)** + **`30/30` (R4-6.1 hardening)** = **`73/73` cumulative remote D1 checks PASS**.

| # | Controller / Endpoint | Final Status | Verified Evidence |
|---|---|---|---|
| 1 | `GET /api/companies/current` | **`LIVE D1 PASS`** | `200` (`id=9401`) |
| 2 | `PUT /api/companies/current` | **`LIVE D1 PASS`** | `200` Admin, `403` Member |
| 3 | `GET /api/projects` | **`LIVE D1 PASS`** | **Gap closed!** `limit=1` → `items.length=1, totalCount=2`; Beta `totalCount=0` |
| 4 | `GET /api/projects/{id}` | **`LIVE D1 PASS`** | `200` Alpha, `404` Beta |
| 5 | `POST /api/projects` | **`LIVE D1 PASS`** | `201` Admin, `403` Member |
| 6 | `PUT /api/projects/{id}` | **`LIVE D1 PASS`** | `200`, `409` stale, `404` Beta |
| 7 | `DELETE /api/projects/{id}` | **`LIVE D1 PASS`** | **`409 PROJECT_HAS_TASKS`** w/ active task; `200` once empty; `404` Beta |
| 8 | `GET /api/tasks` | **`LIVE D1 PASS`** | **Gap closed!** `status=Bogus` → `400`; `status=InProgress&projectId=1` → `1` hit; Beta `0` |
| 9 | `GET /api/tasks/{id}` | **`LIVE D1 PASS`** | `404` Beta |
| 10 | `POST /api/tasks` | **`LIVE D1 PASS`** | `201`, `403` forged `company_id`, `404` cross-FK |
| 11 | `PUT /api/tasks/{id}` | **`LIVE D1 PASS`** | Concurrent optimistic race `[200, 409]`; `404` Beta |
| 12 | `DELETE /api/tasks/{id}` | **`LIVE D1 PASS`** | `200` Alpha, `404` Beta |
| 13 | `GET /api/tasks/{taskId}/comments` | **`LIVE D1 PASS`** | `404` Beta |
| 14 | `POST /api/tasks/{taskId}/comments` | **`LIVE D1 PASS`** | `201` Arabic UTF-8; `2001` chars → **`400`** |
| 15 | `DELETE /api/tasks/{taskId}/comments/{commentId}` | **`LIVE D1 PASS`** | Non-author Member → **`403`**; Author → `200`; Beta → `404` |
| 16 | `GET /api/tasks/{taskId}/subtasks` | **`LIVE D1 PASS`** | `404` Beta |
| 17 | `POST /api/tasks/{taskId}/subtasks` | **`LIVE D1 PASS`** | Member → **`403`**; Admin → `201` |
| 18 | `PUT /api/tasks/{taskId}/subtasks/{id}` | **`LIVE D1 PASS`** | **Gap closed!** Member `403`, Beta `404`, Admin `200` (`version=2`), stale `409` |
| 19 | `PATCH /api/tasks/{taskId}/subtasks/{id}/toggle` | **`LIVE D1 PASS`** | `200`, stale `409` |
| 20 | `DELETE /api/tasks/{taskId}/subtasks/{id}` | **`LIVE D1 PASS`** | Member → **`403`**; Admin → `200`; Beta → `404` |
| 21 | `GET /api/ai/models` | **`LIVE D1 PASS`** | `11` providers |
| 22 | `GET /api/ai/config` | **`LIVE D1 PASS`** | Beta `0` items |
| 23 | `PUT /api/ai/config` | **`LIVE D1 PASS`** | Masked `••••••••`; ciphertext never leaked |
| 24 | `GET /api/ai/usage-by-key` | **`LIVE D1 PASS`** | `200` |
| 25 | `GET /api/tenant/usage` | **`LIVE D1 PASS`** | `year=1999` → **`400`**, `month=13` → **`400`**, `2026/12` → `200` |
| 26 | `GET /api/audit-logs` | **`LIVE D1 PASS`** | Alpha `>=5`, Beta `0` |
| 27 | `GET /api/users` | **`LIVE D1 PASS`** | **Gap closed!** Member `403`, Admin `200` (`2` Alpha vs `1` Beta), **zero `password_hash`** |
| 28 | `POST /api/auth/login` & `/register` | **`BLOCKED`** | Fail-closed `503 AUTH_PASSWORD_POLICY_PENDING` |
| 29 | Task AI/guidance/progress (`8` actions) + `/api/ai/models/discover` + `/api/ai/logs` | **`NOT RUN`** | Requires authorized BYOK credentials & Wave 2 tables |
