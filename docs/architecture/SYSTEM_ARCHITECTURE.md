# TaskTune AI — System Architecture

- **Authoritative Backend:** `workers/r4-2-gateway` (Cloudflare Workers, ES modules, modular monolith) + Cloudflare D1 (`tasktune-d1-eu-*`, EU jurisdiction)
- **Active Frontend:** `tasktune-frontend` (React 19, Vite 6, Tailwind CSS v4, React Router 7)
- **Active Branch:** `development`
- **Cloudflare Account (Allowed):** `776f0b633de4beac53f0148f457c14ec` (Workers Free staging `tasktune-saas-staging`)
- **Legacy Reference Only (Do NOT Dual-Write):** `tasktune-backend/` (`.NET 10` + SQL Server) and `tasktune-agents/` (Python LangGraph)

## 1. Component & Dependency Map

```mermaid
flowchart TB
  Browser["Browser SPA (React 19, EN/AR RTL)"] -->|"HTTPS + Bearer JWT / HttpOnly Refresh Cookie"| Edge["Cloudflare Edge + Access (Staging/Admin)"]
  Edge --> Assets["Static Assets (tasktune-frontend/dist + _headers CSP)"]
  Edge --> GW["workers/r4-2-gateway (Modular Monolith Worker)"]

  subgraph GatewayLayers["Gateway Domain Layers"]
    Router["src/router.mjs (Lifecycle, Auth, TenantContext, RBAC, Quotas, Headers)"]
    Modules["src/modules/*/routes.mjs (identity, work, collaboration, governance, hr, agents)"]
    Services["Domain Services & Adapters (identity, platform, billing, email, agents)"]
    Repos["Tenant-Scoped D1 Repositories (company_id on every query)"]
    Router --> Modules --> Services --> Repos
  end

  GW --> Router
  Repos --> D1[("Cloudflare D1 (EU SQLite, 0001-0027)")]
  GW --> DO["AbuseLimiterDO (SQLite Durable Object, EU)"]
  Cron["Cron Trigger (*/15 * * * *)"] --> GW
  Paddle["Paddle Billing (MoR)"] -->|"Signed Webhook (ts;h1)"| GW
  GW --> Resend["Resend Email API (when enabled)"]
  GW --> BYOK["Tenant BYOK AI Providers (via SSRF-guarded egress)"]
```

## 2. Single Authoritative Source of Truth

TaskTune enforces **one authoritative backend** (`workers/r4-2-gateway` + Cloudflare D1). No two backends write the same business entity.

| Domain / Entity | Authoritative Write Path | Authoritative Store | Legacy Archive (Read-Only Reference) |
|---|---|---|---|
| Identities, Users, Memberships, Sessions, MFA | `src/modules/identity/*`, `src/core/cf05_auth_service.mjs` | D1 (`identities`, `users`, `tenant_memberships`, `user_sessions`, `user_mfa_settings`) | `tasktune-backend` `AuthController` |
| Platform Admins & Control Plane | `src/modules/identity/platform_auth_service.mjs`, `src/core/control_plane_repo.mjs` | D1 (`platform_admins`, `platform_admin_sessions`, `platform_audit_logs`, `tenant_lifecycle`) | None |
| Organizations, Departments, Positions, Org Chart | `src/core/organization_repo.mjs` | D1 (`companies`, `departments`, `positions`, `reporting_lines`) | `tasktune-backend` `DepartmentsController` |
| Projects, Tasks, Subtasks, Comments, Reviews | `src/core/d1_sql_repo.mjs`, `src/core/task_workflow_repo.mjs`, `src/core/evaluations_repo.mjs` | D1 (`projects`, `tasks`, `subtasks`, `task_comments`, `task_evaluations`) | `tasktune-backend` `ProjectsController` / `TasksController` |
| Notifications, Reports, Communications | `src/core/p2_collab_repo.mjs` | D1 (`notifications`, `reports`, `communications`, `communication_approvals`) | `tasktune-backend` `ReportsController` |
| Knowledge Base & Lexical Search | `src/core/p3_ai_kb_core_repo.mjs`, `src/core/rag/rag_profiles.mjs` | D1 (`knowledge_collections`, `knowledge_chunks`, `knowledge_chunks_fts` FTS5) | `tasktune-backend` Qdrant RAG |
| HR (Attendance, Shifts, Leave, Workforce) | `src/core/hr_attendance_repo.mjs`, `hr_leave_repo.mjs`, `hr_workforce_repo.mjs` | D1 (`work_shifts`, `attendance_records`, `leave_*`, `job_applicants`, `company_assets`, `benefit_*`) | None (native SaaS) |
| Payroll (Periods, Components, Payslips) | `src/core/hr_payroll_repo.mjs` | D1 (`payroll_components`, `payroll_periods`, `payslips`, `payroll_idempotency_keys`) | None (configurable; no hard-coded tax/SI) |
| Billing, Subscriptions, Entitlements | `src/modules/billing/adapters.mjs`, `src/core/billing_service.mjs`, `entitlement_engine.mjs` | D1 (`subscription_plans`, `plan_features`, `tenant_subscriptions`, `billing_*`) | `tasktune-backend` `BillingController` |
| Transactional Email & Contact Inquiries | `src/modules/email/resend_adapter.mjs`, `src/core/email_service.mjs` | D1 (`platform_email_settings`, `tenant_email_settings`, `transactional_email_outbox`, `contact_inquiries`) | None |
| AI Provider Registry, BYOK Vault, 5 Agents | `src/modules/agents/guardrails.mjs`, `src/core/ai_agents_runtime.mjs`, `src/core/ai/*` | D1 (`ai_provider_connections`, `ai_agent_controls`, `ai_agent_runs`, `ai_agent_drafts`, `ai_usage_ledger`) | `tasktune-agents/` Python LangGraph |
| Exports & GDPR Self-Erasure | `src/modules/platform/export_service.mjs`, `src/core/region_and_free_controls.mjs` | D1 (`tenant_exports`, `audit_logs`) | None |

## 3. Clean Architectural Layers

- **API / Presentation (`src/router.mjs`, `src/modules/*/routes.mjs`):** Routing, bounded body parsing, Turnstile verification, bearer auth, lifecycle gating, unified permission matrix enforcement, correlation IDs, security headers, and error envelopes.
- **Application / Domain (`src/modules/{agents,billing,email,identity,platform}/`, `src/core/permission_matrix.mjs`, `tenant_lifecycle.mjs`, `entitlement_engine.mjs`):** Pure business rules, provider adapters, guardrails, RBAC matrix, HMAC verification, and workflow orchestration.
- **Infrastructure / Persistence (`src/core/*_repo.mjs`, `src/modules/platform/export_service.mjs`, `abuse_limiter_do.mjs`):** Parameterized D1 SQL queries strictly scoped by `company_id`, atomic `db.batch()` commits, optimistic concurrency (`version`), and SQLite Durable Object rate-limiting/replay storage.
- **Shared Contracts (`src/core/errors.mjs`, `observability.mjs`, `p0_dto_mappers.mjs`):** Standardized error format, W3C trace context, secret redaction, and DTO mapping.

## 4. Test-Only Isolation & Migration Chain

- Legacy in-memory unit-test routes live in `src/core/in_memory_test_routes.mjs` and are unreachable unless `deps.useInMemory === true` in unit tests.
- Authoritative D1 migration manifest: `workers/r4-2-gateway/migrations/manifest.json` (`workers/api/migrations/0001..0004` + `workers/r4-2-gateway/migrations/0005..latest`).
- Self-contained gateway SQLite test harness: `workers/r4-2-gateway/tests/helpers/local_d1_harness.mjs`.
- Note on legacy backend: `tasktune-backend/` and `tasktune-agents/` are retained strictly as archived reference and independent regression targets; **do not** route SaaS traffic or run dual writes against SQL Server.

## 5. Runtime Readiness & Health Contracts

- `GET /api/health` — Public D1 ping (`200 Healthy` / `503 Degraded|Unhealthy`).
- `GET /api/health/live` — Process liveness (`200 live`).
- `GET /api/health/ready` — Real readiness probe verifying D1 `SELECT 1`, latest `schema_migrations` version, `JWT_SECRET`, `HMAC_KEYRING_JSON`, and `ABUSE_LIMITER_DO` presence without exposing secret values (`200 ready` / `503 not_ready`).
- `GET /api/auth/policy-status` — Reports active hashing/MFA runtime policy accurately (`PBKDF2-SHA256-100000`, `TOTP-RFC6238-AES256GCM`, `productionLoginEnabled`).
