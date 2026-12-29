# CF-04 — Prioritized Controller-Family Backlog (202 Actions)

- **Scope:** All `202` remaining core API actions (`37 PARTIAL_PARITY` + `165 UNMATCHED`) from [CF-03-API-PARITY-INVENTORY.csv](CF-03-API-PARITY-INVENTORY.csv).
- **Explicitly excluded from CF-04:**
  - `16 VERIFIED_PARITY` — completed in CF-03 (`OrgChart`, `TaskDependencies`, `Departments`, `Positions`, `Settings`).
  - `11 AUTH_BLOCKED` — reserved for **CF-05 (`R4-AUTH`)** pending owner password-policy decision.
  - `6 DEFERRED` — reserved for **CF-06** (501 free-tier + external/async integrations).

## Priority waves

| Wave | Controller families | Focus & acceptance criteria |
|---|---|---|
| **P0 — Core task/project/comment/subtask closure** | `TasksController` (8 unmatched + 5 partial), `ProjectsController` (5 partial), `CommentsController` (3 partial), `SubtasksController` (5 partial) | Full DTO parity, progress/status mapping, project visibility, concurrent comment/subtask write-race tests, optimistic concurrency `version` CAS checks. |
| **P1 — Identity/RBAC admin (non-auth)** | `UsersController` (9 unmatched + 1 partial), `UserPermissionsController` (3 unmatched), `CompaniesController`, `AuditLogsController` | Active membership checks, profile visibility, role-override matrix, cross-tenant negative tests (login/register/MFA stay `AUTH_BLOCKED`). |
| **P2 — Collaboration & notifications** | `NotificationsController`, `BugsController`, `CommunicationsController`, `ReportsController` | Exact filter/pagination/ordering parity, idempotent mark-read/bulk updates, creator/recipient XOR checks. |
| **P3 — AI config & knowledge/RAG metadata** | `AIConfigController`, `KnowledgeBaseController`, remaining controllers | BYOK AES-GCM encryption, tenant-scoped metadata CRUD, quota ledger hooks (live AI/Vectorize stay mocked until CF-06). |

## Required before starting CF-04

1. Owner reviews and promotes `E:\TaskTune\backups\cf03-promotion-20261229` (`CF-03-PROMOTION-MANIFEST.csv`).
2. Keep `0001`–`0009` byte-identical; add only numbered additive migrations (`0011+`) if needed.
3. Obtain owner `R4-AUTH` password-policy decision in parallel so CF-05 is unblocked.
