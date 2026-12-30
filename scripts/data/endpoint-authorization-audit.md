# TaskTune Endpoint Authorization and Tenant-Filter Audit

**Reviewed baseline:** `16613e4e17142dca3f0cd365e523c4f8e8ddaed6` on `feat/production-remediation` (reconciled 2026-12-01).
**Status:** Partial runtime evidence only. The compiled inventory contains 234 routed actions; selected positive/negative route-linked cases and resource-family SQL adversarial tests exist, while 198 actions have no route-linked runtime test and no action is comprehensively verified. The 13 non-controller rows are audit maps, not 13 passing tests. Independent human security review remains open.
**Purpose:** Inventory public endpoints, controller-level and resource-level authorization, `IgnoreQueryFilters()` / raw SQL call sites, exports, outbox workers, private file storage, Qdrant RAG, and Python agent endpoints.

**Matrices:**
- Route metadata inventory (234 actions): [endpoint-authorization-matrix.csv](endpoint-authorization-matrix.csv)
- Data-path audit map (`DP-01`..`DP-13`; test evidence is selective): [data-path-authorization-matrix.csv](data-path-authorization-matrix.csv)
- Historical 90-file security diff review receipts: [security-diff-review-receipts.md](security-diff-review-receipts.md)

---

## 1. Public API Endpoints (`[AllowAnonymous]`)

Only the following actions are intentionally anonymous. `ControllerAuthorizationMetadataTests` enforces that no other routed action lacks `[Authorize]`.

| Controller action | Route | Controls |
|---|---|---|
| `AuthController.Login` | `POST /api/auth/login` | IP rate limit; password verification; MFA challenge if enabled; session creation |
| `AuthController.RefreshToken` | `POST /api/auth/refresh-token` | IP rate limit; refresh-token digest and rotation/replay checks |
| `AuthController.ForgotPassword` | `POST /api/auth/forgot-password` | IP rate limit; generic account-existence response |
| `AuthController.ResetPassword` | `POST /api/auth/reset-password` | IP rate limit; single-use, expiring token |
| `AuthController.Register` | `POST /api/auth/register` | IP rate limit; invitation token and email binding; no self-service company creation |
| `BillingWebhooksController.ReceiveWebhook` | `POST /api/billing/webhooks` | Constant-time HMAC-SHA256 `X-TaskTune-Webhook-Signature` check (`Billing:WebhookSecret`) and `BillingWebhookEvents` replay deduplication |
| `OnboardingController.CreateWorkspace` | `POST /api/onboarding/workspaces` | IP rate limit (`auth` policy); creates tenant workspace, starter trial subscription, default org units, and verified BCrypt owner session |
| `HealthCheckController.Live` | `GET /api/health/live` | Liveness only; no dependency call or tenant data |
| `HealthCheckController.Ready` | `GET /api/health/ready` | Dependency-aware readiness; no connection details or tenant payload |
| `HealthCheckController.Check` | `GET /api/health` | Backward-compatible readiness response; no tenant payload |

---

## 2. Controller-to-Resource Authorization Matrix (45 Controllers)

All controllers inherit `BaseApiController` and are protected by `TenantMembershipMiddleware` (which validates the active user, active session, and active tenant from SQL on every authenticated request).

### 2.1 Core Workspace & Identity
| Controller | Base Route | Class/Action Auth | Tenant & Row Boundary | Field / Redaction Notes |
|---|---|---|---|---|
| `AuthController` | `api/[controller]` | `[Authorize]` (except 5 `[AllowAnonymous]` above) | Logout & device sessions scoped to `CurrentUserId` | Never returns `PasswordHash` or raw refresh tokens |
| `CompaniesController` | `api/[controller]` | `[Authorize]` (`CEO,Admin` for mutations) | Scoped to `CurrentCompanyId` via EF filter | Strips AI secret keys via `AIConfigurationStore.SanitizeCompanySettingsJson` |
| `UsersController` | `api/[controller]` | `[Authorize]` (`Admin,CEO,HR` for mutations) | Scoped to `CurrentCompanyId`; seat cap locked in `TenantSeatCapacityService` | Excludes `PasswordHash`, `SecurityStamp`, tokens |
| `DepartmentsController` | `api/[controller]` | `[Authorize]` (`Admin,CEO,HR` for mutations) | Scoped to `CurrentCompanyId` via EF filter | Standard org fields |
| `PositionsController` | `api/[controller]` | `[Authorize]` (`Admin,CEO,HR` for mutations) | Scoped to `CurrentCompanyId` via EF filter | Standard org fields |
| `OrgChartController` | `api/org-chart` | `[Authorize]` | Scoped to `CurrentCompanyId` via EF filter | Excludes sensitive HR/payroll/auth fields |
| `SettingsController` | `api/settings` | `[Authorize]` | User settings scoped to `CurrentUserId` & `CurrentCompanyId` | No cross-user settings mutation |
| `RolePermissionsController` | `api/role-permissions` | `[Authorize]` (`Admin,CEO` for mutations) | Scoped to `CurrentCompanyId` | Explicit deny overrides privileged shortcuts |
| `UserPermissionsController` | `api/user-permissions` | `[Authorize(Roles = "Admin,CEO")]` | Scoped to `CurrentCompanyId`; `UserPermissionOverrides` | Prevents cross-tenant user override |

### 2.2 Projects, Tasks, Attachments & Search
| Controller | Base Route | Class/Action Auth | Tenant & Row Boundary | Field / Redaction Notes |
|---|---|---|---|---|
| `ProjectsController` | `api/[controller]` | `[Authorize]` | Scoped to `CurrentCompanyId`; role/membership checks | Standard project metadata |
| `TasksController` | `api/[controller]` | `[Authorize]` | `ITaskService.CanAccessTaskAsync(taskId, userId)` + EF filter | Rejects cross-tenant & unassigned employee access |
| `SubtasksController` | `api/tasks/{taskId:int}/subtasks` | `[Authorize]` | Parent `taskId` verified via `CanAccessTaskAsync` | Inherits task tenant boundary |
| `CommentsController` | `api/tasks/{taskId:int}/comments` | `[Authorize]` | Parent `taskId` verified via `CanAccessTaskAsync` | Inherits task tenant boundary |
| `TaskDependenciesController` | `api/tasks/{taskId:int}/dependencies` | `[Authorize]` (`Supervisor,Manager,CEO,Admin` for mutations) | Same-tenant task access + acyclic DAG check | Rejects cross-tenant dependency links |
| `AttachmentsController` | `api/tasks/{taskId:int}/attachments` | `[Authorize]` | `CanAccessTaskAsync` + `TaskAttachments` EF filter + `TenantStorageCapacityService` (`SERIALIZABLE` lock) | Path traversal blocked (`..`, rooted paths rejected); `X-Content-Type-Options: nosniff` |
| `BugsController` | `api/[controller]` | `[Authorize]` | Scoped to `CurrentCompanyId` via `Task`/`Project` EF filter | Standard bug tracking fields |
| `EvaluationsController` | `api/[controller]` | `[Authorize]` | Scoped to `CurrentCompanyId` via EF filter | Role-gated manager/HR evaluations |
| `ReportsController` | `api/[controller]` | `[Authorize]` | Scoped to `CurrentCompanyId`; role/page permission checks | Grounded on tenant telemetry only |
| `SearchController` | `api/[controller]` | `[Authorize]` | Every search query runs under `TaskTuneDbContext` tenant filter | Never leaks cross-tenant search hits |
| `DashboardsController` | `api/[controller]` | `[Authorize]` | Aggregations scoped to `CurrentCompanyId` | No cross-tenant counts |
| `NotificationsController` | `api/[controller]` | `[Authorize]` | Filtered to `Notification.UserId == CurrentUserId` | Foreign-user IDs return `404` |
| `AuditLogsController` | `api/audit-logs` | `[Authorize]` (`CEO,Admin`) | Scoped to `CurrentCompanyId` | Redacts secret values |

### 2.3 HR, Workforce, Attendance & Payroll
| Controller | Base Route | Class/Action Auth | Tenant & Row Boundary | Field / Redaction Notes |
|---|---|---|---|---|
| `ReportingLinesController` | `api/reporting-lines` | `[Authorize]` | Scoped to `CurrentCompanyId`; employee/manager must belong to same tenant | Org reporting hierarchy only |
| `LeaveController` | `api/leave` | `[Authorize]` | Scoped to `CurrentCompanyId`; self-service vs approver/HR checks | Balance/request ownership enforced |
| `AttendanceController` | `api/attendance` | `[Authorize]` | Scoped to `CurrentCompanyId`; employee vs manager/HR scope | UTC timestamps + company timezone |
| `WorkShiftsController` | `api/attendance` | `[Authorize]` (`HR,CEO,Admin` for mutations) | Scoped to `CurrentCompanyId` | Shift schedules |
| `HRWorkforceController` | `api/hr-workforce` | `[Authorize]` | Scoped to `CurrentCompanyId` + `hr.workforce` feature entitlement | Applicants, onboarding, goals, expenses, assets, benefits |
| `PayrollController` | `api/payroll` | `[Authorize]` | Scoped to `CurrentCompanyId` + `hr.payroll` feature entitlement; maker-checker approval | Sensitive salary/deduction fields restricted to HR/CEO/Admin & own payslips |

### 2.4 AI, Knowledge Base (RAG), Communications & Security
| Controller | Base Route | Class/Action Auth | Tenant & Row Boundary | Field / Redaction Notes |
|---|---|---|---|---|
| `AIConfigController` | `api/ai` | `[Authorize]` (`CEO,Admin` for mutations) | Scoped to `CurrentCompanyId`; BYOK keys encrypted via `AISecrets:EncryptionKey` | Never returns plaintext API keys; masked previews only |
| `ChatbotController` | `api/chatbot` | `[Authorize]` | Scoped to `CurrentCompanyId` & `CurrentUserId`; atomic quota reservation before agent call | `Companies.AiSuspended` blocks execution |
| `KnowledgeBaseController` | `api/knowledge` | `[Authorize]` | Scoped to `CurrentCompanyId` + `KnowledgeCollectionAccess` ACLs | Qdrant queries & SQL chunk lookups filter by `CompanyId` + authorized `CollectionId`s |
| `CommunicationsController` | `api/communications` | `[Authorize]` (`CEO,Admin` for outbox ops) | Scoped to `CurrentCompanyId`; requester cannot self-approve | Outbox metrics are content-free |
| `SecurityCenterController` | `api/security` | `[Authorize]` (`Admin,CEO` for tenant security ops; self for MFA/sessions) | Scoped to `CurrentCompanyId` / `CurrentUserId` | Never exposes TOTP secrets or recovery-code hashes |

### 2.5 SaaS Billing, Onboarding, Usage & Export
| Controller | Base Route | Class/Action Auth | Tenant & Row Boundary | Field / Redaction Notes |
|---|---|---|---|---|
| `BillingController` | `api/billing` | `[Authorize]` (`CEO,Admin` for mutations; privileged MFA step-up enforced) | Scoped to `CurrentCompanyId`; provider selection fails closed outside Development, and direct sandbox completion is restricted to Development or explicitly enabled Staging | Invoices, checkout sessions, customer IDs; Production cannot activate subscriptions through direct sandbox completion |
| `OnboardingController` | `api/onboarding` | `[Authorize]` (`CreateWorkspace` anonymous) | Scoped to `CurrentCompanyId` (`CEO,Admin` for PUT) | Checklist state |
| `TenantEntitlementsController` | `api/tenant/entitlements` | `[Authorize]` | `CompanyId` from validated JWT only | Plan & feature flags |
| `TenantUsageController` | `api/tenant/usage` | `[Authorize]` | `CompanyId` from validated JWT only | Monthly usage counts |
| `TenantExportController` | `api/tenant-export` | `[Authorize(Roles = "CEO,Admin")]` | Scoped to `CurrentCompanyId` | Explicitly excludes `PasswordHash`, `RefreshToken`, and decrypts/strips AI secrets |

### 2.6 Platform Administration (`PlatformAdmin` Policy)
| Controller | Base Route | Class/Action Auth | Tenant & Row Boundary | Field / Redaction Notes |
|---|---|---|---|---|
| `PlatformTenantsController` | `api/platform/tenants` | `[Authorize(Policy = "PlatformAdmin")]` | Cross-tenant inventory & lifecycle ops; logged to `PlatformAuditLogs` | Returns identifiers, names, status, counts â€” not tenant business payloads |
| `PlatformPlansController` | `api/platform/plans` | `[Authorize(Policy = "PlatformAdmin")]` | Global plan catalogue & feature switches | Audited |
| `PlatformSubscriptionsController` | `api/platform/subscriptions` | `[Authorize(Policy = "PlatformAdmin")]` | Target `companyId` subscription & events | Audited with mandatory reason |
| `PlatformAuditLogsController` | `api/platform/audit-logs` | `[Authorize(Policy = "PlatformAdmin")]` | Platform operator audit ledger | Cross-tenant operator actions |

---

## 3. `IgnoreQueryFilters()` and Raw SQL Audit

Every `IgnoreQueryFilters()` and `FromSqlInterpolated` call in `TaskTune.API` and `TaskTune.Infrastructure` has been inventoried:

| Component | Purpose | Justification & Tenant Guard |
|---|---|---|
| `AuthService` | Login, refresh-token rotation, session revocation | Pre-auth lookup by email/token digest; verifies `Company.Status` & `User.IsActive` |
| `AccountSecurityWorkflowService` | Registration uniqueness, invitation/password-reset token completion | Email uniqueness across installation; token-bound single-use; checks `Company` active |
| `TenantMembershipMiddleware` | Revalidate active user, session and tenant on every authenticated request | Checks user/session against JWT user, tenant and session IDs; queries `Companies.IgnoreQueryFilters()` by JWT `CompanyId`. No process-local authorization cache is used, so revocation on one API replica is visible to siblings on their next request. |
| `BillingWebhooksController` | Match incoming webhook checkout by opaque session token; update subscription by signed company ID | Checkout token is high-entropy and matched exactly; subscription predicates include `CompanyId`; webhook body is size limited and the raw payload is HMAC-verified before event handling |
| `OnboardingController` | Global email uniqueness check during workspace creation | Boolean `AnyAsync(u => u.Email == ...)` only; returns no foreign tenant data |
| `UsersController` | Global email uniqueness check during user creation | Boolean `AnyAsync(u => u.Email == ...)` only; returns no foreign tenant data |
| `SecurityCenterController` | User session listing & family revocation | Explicit `UserId == currentUserId && CompanyId == currentCompanyId` predicate |
| `CommunicationOutboxWorker` | Background lease-claim & delivery (`FromSqlInterpolated`) | System worker; claims rows by lease/status, updates by `OutboxId` |
| `TenantAiQuotaReservationService` | Atomic quota reservation (`FromSqlInterpolated` `WITH (UPDLOCK, HOLDLOCK)`) | Explicit `WHERE CompanyId = {companyId}` |
| `TenantSeatCapacityService` | Atomic seat-cap lock (`FromSqlInterpolated` `WITH (UPDLOCK, HOLDLOCK)`) | Explicit `WHERE CompanyId = {companyId}` |
| `TenantStorageCapacityService` | Atomic storage-cap lock (`FromSqlInterpolated` `WITH (UPDLOCK, HOLDLOCK)`) | Explicit `WHERE CompanyId = {companyId}` |
| `TenantLifecycleService` / `TenantSubscriptionAdministrationService` / `TenantUsageMeterService` | PlatformAdmin operations & metering | Protected by `PlatformAdmin` policy or explicit `companyId` parameter |
| `PlatformTenantsController` / `PlatformSubscriptionsController` | PlatformAdmin cross-tenant management | Protected by `[Authorize(Policy = "PlatformAdmin")]` |

---

## 4. Python Agent Services (`tasktune-agents`)

All 5 FastAPI services enforce `add_agent_security(app)` (`agent_security.py`):
- Public routes: `GET /health` and `GET /api/health` only.
- Protected routes (`POST /api/chat`, `POST /api/extract-pdf`, `POST /api/guidance`, `POST /api/ai/progress-tracking`, `POST /api/report/generate`, `POST /api/email/recommendation`): require `X-TaskTune-Service-Key` (constant-time comparison, minimum 32 bytes; fails closed with `503` if unconfigured or `401` if invalid).
- Grounding: agents receive pre-authorized tenant context from `TaskTune.API` only; no agent queries SQL Server directly.
- Request bodies, including chunked requests without `Content-Length`, are bounded and buffered before route dispatch. Authentication and the concurrency bound are applied before body buffering; health routes remain public but are still size-limited.
- Tenant-configured provider URLs use `tasktune_shared.provider_egress` for sync and async Python HTTP clients. Each new connection validates all DNS answers, dials the selected validated IP without a second hostname resolution, and keeps TLS verification against the original hostname. Private/reserved destinations require an operator exact host-to-IP allowlist; proxy environment variables, redirects, outbound cookies, and response cookie persistence are disabled. API model discovery and Knowledge Base embedding requests share the named `AIProviderEgress` .NET client, whose handler validates and pins DNS at socket connection and disables proxy, redirect, and cookie behavior. Unit evidence does not replace approved live-provider or staging-egress validation.
- Knowledge collection grants are filtered by the grant's `CompanyId` and the related collection's `CompanyId`, plus active collection state. The controller also supplies only accessible collection IDs to SQL and Qdrant retrieval; remaining field/resource and end-to-end tenant matrix work is still open.

---

### Route-linked runtime coverage counts

The refreshed compiled route inventory and measured runtime test map are published at [endpoint-authorization-matrix.csv](endpoint-authorization-matrix.csv) and [route-authorization-runtime-coverage.csv](route-authorization-runtime-coverage.csv). Current counts: 234 inventoried; 34 positive cases; 12 negative cases; 24 one-sided partial actions; 11 with both directions for selected scenarios; and 199 without route-linked runtime tests. Metadata enforcement and historical review receipts are not runtime authorization proof.

## 5. Automated Enforcement

- `ControllerAuthorizationMetadataTests`: enforces `[Authorize]` on all routed actions outside the explicit anonymous allowlist.
- `TenantQueryFilterMetadataTests`: enforces EF Core global query filters on all tenant-owned entity types.
- `SqlServerTenantIsolationTests`: executes EF tenant filters against real SQL Server (`MSSQL$SQLEXPRESS` in dev, SQL Server 2022 in CI).
- `CrossTenantAdversarialTests`: adversarial SQL Server + service-layer tests verifying cross-tenant denial, fail-closed missing tenant context, suspended tenant/user blocking, and AI secret redaction.

### Session revocation consistency

A two-replica regression test reproduced the prior process-local cache defect: after replica B revoked a session, replica A continued to accept the token (HTTP 200) from its cached positive state. `TenantMembershipMiddleware` now reads persisted membership/session/tenant status for each authenticated request. The regression now returns HTTP 401 on the next request after revocation. The full SQL-backed suite passed on disposable databases; multi-replica staging latency/load behavior remains to be measured. This fixes the session revocation path only and does not complete the broader row/field authorization audit.
