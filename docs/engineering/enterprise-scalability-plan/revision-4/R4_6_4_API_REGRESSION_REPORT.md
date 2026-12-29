# R4-6.4 — First-Wave API Regression Report

**Date:** `2026-12-21` · **Cumulative Remote D1 Checks:** **`121 / 121 PASS`** (`43` R4-6 + `30` R4-6.1 + `29` R4-6.3 + `19` R4-6.4)

- **R4-6.4 newly verified live (`19/19 LIVE D1 PASS`):**
  - Cross-tenant real `managerId=10` rejection (`400`), valid same-tenant (`201`), nonexistent (`400`), null (`201`), Beta own `10` (`201`).
  - `POST/PUT /api/projects` & `POST/PUT /api/tasks` regressions (`201`/`200`).
  - Concurrent no-body Subtask toggles (`200`/`200` → `version=3, status=2, is_completed=1`).
  - `ai_suspended=1` across all 5 agents (`5/5` `403 AI_SUSPENDED` on Alpha, `200` on Beta).
- **Previously verified live (`R4-6`–`R4-6.3`, unchanged code paths):** All remaining first-wave CRUD, RBAC, pagination, filtering, validation, optimistic concurrency, audit-log isolation, AI config masking, and safe `GET /api/users` checks hold **`LIVE D1 PASS`**.
- **Unmigrated / Blocked:** `Auth` login/register **`BLOCKED`**, `8` Task AI/guidance routes + background AI **`NOT RUN`**, remaining Wave 2–4 actions **`NOT RUN`**.
