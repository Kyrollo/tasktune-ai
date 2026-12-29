# CF-03 — Remaining Backlog (Mapped to CF-04 / CF-05 / CF-06)

Total reflected API actions: **235** (`CF-03-API-PARITY-INVENTORY.csv`).

| Stage | Count | Items | Exit Criterion |
|---|---:|---|---|
| **CF-03 (done)** | **16** | `OrgChartController` (1), `TaskDependenciesController` (3), `DepartmentsController` (5), `PositionsController` (5), `SettingsController` (2) | Verified tests + tenant isolation + `0010` local Wrangler D1 |
| **CF-04 (next)** | **202** | `37` `PARTIAL_PARITY` (Projects, Tasks, Comments, Subtasks, Bugs, Notifications, Companies, AI Configs) + `165` `UNMATCHED` (remaining 8 `TasksController`, 9 `UsersController`, 3 `UserPermissionsController`, Reports, Communications, KnowledgeBase, etc.) | DTO + role + error-path + concurrent-race tests per controller family |
| **CF-05 (`R4-AUTH`)** | **11** | `AUTH_BLOCKED` login, register, refresh, logout, sessions, MFA, forgot/reset password + `UserSessions`, `AccountSecurityTokens`, `UserMfaSettings` + Redis → DO rate limiter & ThreatGuard | Owner password-hashing policy decision + persistent D1/DO sessions & MFA |
| **CF-06 (external/async)** | **6** | `DEFERRED` 501 free-tier actions + `19` missing billing/subscription/usage/email/AI ledger tables + R2 quarantine + malware scan API/Container + Vectorize multilingual embeddings + external AI live quota test | Separately approved staging resources & vendor choices |
| **Post-MVP HR** | *(17 tables)* | Leave, Attendance, Payroll, Benefits, Assets, Expenses, Recruitment | Explicit product-owner scheduling decision |

## Immediate next step when CF-04 begins

1. Promote `0010_core_domain_parity.sql` + `core_domain_repo.mjs` + `p1_routes.mjs`/`router.mjs` diffs into the tracked branch and update `scripts/tests/test_r4_migrations.py` manifest to cover `0001`–`0010`.
2. Close the remaining **8 `TasksController`**, **9 `UsersController`**, and **3 `UserPermissionsController`** unmatched actions, plus add concurrent write-race tests for Comments & Subtasks.
3. Obtain owner `R4-AUTH` password-policy decision before starting CF-05.
