# CF-03 — Source-of-Truth Inventory Report

- **Date:** 2026-12-29
- **Workspace:** `E:\TaskTune\backups\cf03-workspace-20261229` (`tree=e0cd72b58daec4859f8333bddc35e24795bc6b32`, `remotes=0`)
- **Frozen hashes verified:** `16/16` (`13` baseline + `3` R4 additions `0007`–`0009`), **`drift=0`**
- **CF-01 clone:** `E:\TaskTune\backups\cf01-verify-clone-20261229` (`dirty=0`, unchanged)

## Summary counts

### API parity inventory (`CF-03-API-PARITY-INVENTORY.csv`, 235 actions)

| Status | Count | Notes |
|---|---:|---|
| `VERIFIED_PARITY` | **16** | `OrgChartController` (1), `TaskDependenciesController` (3), `DepartmentsController` (5), `PositionsController` (5), `SettingsController` (2) |
| `PARTIAL_PARITY` | **37** | Existing `ROUTE_PRESENT` routes requiring full DTO/permission/race oracle verification |
| `UNMATCHED` | **165** | Queued for CF-04 (incl. 8 `TasksController`, 9 `UsersController`, 3 `UserPermissionsController`) |
| `AUTH_BLOCKED` | **11** | Blocked pending owner password policy (`R4-AUTH`) |
| `DEFERRED` | **6** | Previously deferred `501` free-tier actions |

### SQL Server → D1 schema map (`CF-03-SQLSERVER-D1-SCHEMA-MAP.csv`, 54 rows across 22 migrations)

| Status | Count | Notes |
|---|---:|---|
| `MATCHED` | **7** | `SchemaMigrations`, `EmployeeReportingLines` (`0010`), `SecurityEvents`, `KnowledgeCollections`, `KnowledgeChunks`, `KnowledgeCollectionAccess`, `CommunicationApprovals` |
| `PARTIAL` | **2** | `SecurityBlockedTargets` (`security_blocks`), `UserPermissionOverrides` (`user_permissions`) |
| `MISSING` | **19** | Billing/subscription/usage/audit/email/AI ledger tables not yet ported to D1 |
| `DEFERRED` | **9** | Auth tables (`UserSessions`, `AccountSecurityTokens`, `UserMfaSettings`) + 6 ALTER/data migrations |
| `NOT_IN_SCOPE_WITH_REASON` | **17** | HR workforce modules (Leave, Attendance, Payroll, Benefits, Assets, Expenses, Recruitment) deferred behind core SaaS |

## Migration topology discovered

- `workers/api/migrations/`: `0001_initial_d1_schema.sql` – `0004_knowledge_rag_and_quotas.sql` (frozen)
- `workers/r4-2-gateway/migrations/`: `0005_p1_schema_parity.sql` – `0009_user_settings.sql` (frozen) + **`0010_core_domain_parity.sql`** (new additive CF-03 migration in isolated workspace)
- Note: `schema_migrations` columns (from `0002`) are `(version, name, checksum, applied_at)`.
