# TaskTune AI — SaaS Master Product & Engineering Charter

> **REVISION 4 SUPERSESSION NOTICE (`2026-12-30`):** This Charter remains the foundational quality, testing, and multi-tenant engineering standard, **EXCEPT** where superseded by finalized Revision 4 decisions in **[REVISED-MASTER-EXECUTION-PLAN.md](engineering/REVISED-MASTER-EXECUTION-PLAN.md)** and **[REVISION-RECORD-2026-12-30.md](engineering/REVISION-RECORD-2026-12-30.md)**:
> 1. **Budget (`O2` = `$0`, `CONFIRMED`):** Cloudflare Free plans only — Workers Paid, R2 (`ENABLE_ATTACHMENTS=false`), Vectorize, Queues/DLQ, Workflows, and paid external APIs are **excluded** from the zero-budget staging design ([ADR-005](engineering/DECISIONS/ADR-005-zero-budget-free-tier-deployment.md), [FREE-TIER-FEASIBILITY-MATRIX.md](engineering/FREE-TIER-FEASIBILITY-MATRIX.md)).
> 2. **Provider-Agnostic AI & BYOK (`O4`/`O4a`, `CONFIRMED`):** No single-vendor lock-in; central Provider & 9-Capability Registry + hardened SSRF/DoH egress + **BYOK initial operating model** (Workspace shared + personal user keys where policy permits; platform-managed Hybrid keys disabled behind separate funding gate) + D1 FTS5 lexical default ([ADR-006](engineering/DECISIONS/ADR-006-provider-agnostic-ai-platform.md)).
> 3. **Database Clarification (`D8`, `CONFIRMED`):** Current repo DB is **development/test ONLY** — §11 production SQL Server migration does NOT apply to it; staging uses a brand-new `--jurisdiction=eu` D1 with synthetic data; future production DB creation is a separate clean gate ([ADR-007](engineering/DECISIONS/ADR-007-eu-first-data-residency-and-region-aware-architecture.md)).
> 4. **Market Order (`D9`, `CONFIRMED` / `SELECTED DEFAULT`):** **EU-27 first (GDPR), Egypt second (PDPL)** — EU data-at-rest (`--jurisdiction=eu`), honest global-edge disclosure, 7-point real-EU-data gate; UK/Switzerland/non-EU EEA and Egypt are separate later workstreams ([ADR-007](engineering/DECISIONS/ADR-007-eu-first-data-residency-and-region-aware-architecture.md)).
> 5. **Turnstile Required (`D10`, `CONFIRMED`):** Cloudflare Turnstile Managed mode + mandatory server Siteverify + replay guard + layered DO rate limits ([ADR-008](engineering/DECISIONS/ADR-008-turnstile-and-abuse-protection.md)).
> 6. **Billing, Email & Scanning (`D4`/`D6`, `SELECTED DEFAULT`):** Vendor-neutral abstractions; `BILLING_PROVIDER=disabled`, `EMAIL_PROVIDER=disabled`, `ENABLE_ATTACHMENTS=false` at `$0`; Stripe retained only as optional plugin; public free scanners prohibited ([ADR-009](engineering/DECISIONS/ADR-009-provider-abstractions-billing-email-scanning-analytics.md)).

**Document type:** Product vision, architecture target, engineering roadmap, testing standard, Cloudflare delivery plan, and release acceptance contract  
**Prepared:** 2026-12-29  
**Intended audience:** Antigravity / autonomous engineering agent, technical reviewers, product owner  
**Project workspace (reported):** `E:\TaskTune\tasktune-ai-remediation`  
**Reported branch / base HEAD:** `feat/production-remediation` / `12a7bd59d23bb4cd0776c7b1bc08ade47f60fd53`  
**Current state:** `LOCAL RELEASE CANDIDATE — CONDITIONAL (NOT DEPLOYED)`  
**Target state:** A complete, secure, genuinely multi-tenant TaskTune AI SaaS product, deployed on Cloudflare, proven through real authenticated user journeys, real Cloudflare staging resources, real provider sandbox integrations, security/performance/recovery testing, and an approved production release.

---

## 0. How this document must be used

This document is the **single forward-looking product and engineering charter** for completing TaskTune AI. It is not a short coding prompt and it does not replace the repository, source code, API inventory, migration history, test reports, or existing architecture decision records. It consolidates the product destination, known current state, outstanding scope, engineering standards, test obligations, and deployment gates so the agent can plan and execute the work end-to-end without waiting for the owner to restate the goal at every stage.

The agent is expected to:

1. Read this charter and all relevant current repository documents before changing code.
2. Re-verify the actual working tree, branch, HEAD, manifests, backups, current architecture, tests, and Cloudflare account state. Values in this document are a checkpoint, not permission to assume nothing has changed.
3. Convert the charter into a dependency-aware, continuously maintained backlog and work through it autonomously for all safe local engineering tasks.
4. Implement, test, inspect failures, fix them, and repeat. Do not stop after creating plans or reports.
5. Continue to the next safe task when one item is blocked by missing credentials, owner decisions, provider access, budget, or remote permissions.
6. Ask the owner only for decisions or approvals that genuinely require owner authority (commercial policy, paid spend, credentials, production data, account ownership, destructive operations, or go-live). Do not ask for approval after every local edit or ordinary test run.
7. Never describe a mock, local emulator, static scan, or preview deployment as proof of a real provider integration or Production readiness.

**The goal is an operating product, not a green test-count screenshot.** The final proof must show that real users from multiple independent tenants can sign up, create and administer workspaces, collaborate, use the product, pay for plans, use AI and files safely, and never access another tenant's information.

### 0.1 Evidence and claim rules

Every claim must be labelled with its evidence level:

- **Static:** source inspection, lint, type-check, static security checks.
- **Unit:** isolated function/class behaviour.
- **Local integration:** actual local Worker/D1/SQLite/Miniflare or local service integration. State exactly which components are real and which are simulated.
- **Browser E2E:** browser-driven, authenticated, seeded-user workflow against the integrated local or staging app.
- **Staging integration:** deployed staging Worker and real staging D1/R2/Vectorize/Queues/DO/Workflows plus provider sandbox/test APIs.
- **Production verification:** only after separate production approval, real configuration, monitoring, and post-deploy smoke tests.

A test is not “real” merely because it uses Playwright or has an HTTP assertion. Record the environment and identify mocked dependencies. Never claim capacity, security, recovery, or provider behaviour without the corresponding evidence.

---

## 1. Product vision and definition of done

TaskTune AI is a collaborative work-management and AI productivity SaaS for multiple independent companies/workspaces. It combines organization and access management, projects, tasks, subtasks and dependencies, progress, collaboration, communications, notifications, dashboards/reports, knowledge-base retrieval, AI assistance, usage metering, plans/subscriptions, files, and platform administration.

The product must operate as **one centrally maintained SaaS codebase and release train**. Customer differences are tenant data, plan entitlements, safe configuration, and feature flags — not customer-specific forks or manually deployed versions.

### 1.1 Definition of a real SaaS product

TaskTune is not complete until all of the following are true:

- A new customer can create or be provisioned with a tenant/workspace and an initial Owner.
- The Owner can complete onboarding, configure the workspace, invite users, assign roles, and manage the company.
- A user can belong to the workspace(s) allowed by the product identity model and can switch workspace safely if multi-workspace membership is supported.
- Tenant Owners/Admins can manage people, roles, projects, tasks, knowledge, settings, security, and usage only within their own tenant.
- Platform Admins can manage tenants, plans, entitlements, platform subscriptions, and platform audit without using a tenant user's ordinary permissions.
- Tenant lifecycle states (trial, active, past due, suspended, cancelled, deletion pending, deleted) have explicit, tested behaviour.
- Plans and entitlements are enforced by the server, not just hidden in the UI.
- Billing and payment flows work with a real provider sandbox and verified webhooks before live payments are enabled.
- AI, RAG, files, scanning, email, async work, quotas and exports work with real staging services or are explicitly excluded from the released product and not shown as operational features.
- Arabic/English, RTL/LTR, responsive design, accessibility, empty/loading/error/success states, and complete navigation are production-quality.
- Every release-scope API action has contract evidence; every advertised feature has a working user journey.
- Tenant isolation is proven across every storage and processing path, including D1, R2, Vectorize, caches, queues, workflows, agents, logs, reports, webhooks, and exports.
- Security, performance, cost, observability, backup, recovery, CI/CD, support, legal/commercial readiness, and rollback are accepted.
- The app is deployed to Cloudflare staging and then, after separate approval, to the confirmed production Cloudflare account/domain.

### 1.2 Non-goals unless separately approved

- No per-customer code forks or bespoke deployments.
- No Kubernetes, sharding, CQRS, or dedicated database per customer merely for fashion. Add complexity only when measured workload or a paying customer requirement justifies it.
- No immediate reimplementation of the 59 excluded post-MVP HR actions listed in §4.5. Keep them visible in the roadmap; do not silently erase them or represent them as available.
- No fake demo data or mock success paths presented as working paid features.

---

## 2. Current project reality — latest accepted checkpoint

The latest uploaded **Final Documentation & Traceability Consistency Report** and **Final Handoff** supersede earlier handoffs that claimed `140 VERIFIED_PARITY` and `0 PARTIAL_PARITY`. The strict audit downgraded overstated claims rather than fabricating test coverage.

### 2.1 Current local RC status

- Classification: **`LOCAL RELEASE CANDIDATE — CONDITIONAL (NOT DEPLOYED)`**.
- Reported branch/base HEAD: `feat/production-remediation` / `12a7bd59d23bb4cd0776c7b1bc08ade47f60fd53`.
- Immutable RC source manifest: **279 unique files**, with 6 standalone freeze/handoff metadata files held separately to avoid a self-referential hash cycle.
- Reported manifest SHA-256: `0c2f2714776d9185f5f27bcbc42c866e3dad3f3571754f3f5d8962898f8208e3`.
- Reported overlay backup: `E:\TaskTune\backups\rc-freeze-20261229\`, with 279/279 immutable files and 6/6 metadata files byte-size/SHA-256 matched at the time of the report.
- Migrations `0001`–`0013` and the frontend `package-lock.json` were reported unchanged and matched.
- The backup is a **selected-file overlay over base HEAD**, not a full repository clone. It must be combined with the exact base commit to reconstruct the candidate.
- No production deploy, Remote D1 write/migration, DNS cutover, billing change, production secret update, live paid provider call, or Git push was reported.

### 2.2 Latest 235-action API inventory — use these counts, not older counts

| Final status | Actions | Meaning |
|---|---:|---|
| `VERIFIED_PARITY` | 113 | Exact per-action executable HTTP test references were audited. This does not replace full staging/customer-journey acceptance. |
| `PARTIAL_PARITY` | 23 | Implemented or present in Worker code but missing direct positive HTTP evidence or exact .NET path parity. These are local engineering gaps. |
| `DEFERRED_EXTERNAL` | 16 | 9 payment/billing, 3 live AI, 4 attachment/R2/scanner actions. |
| `DEFERRED_POST_RC` | 24 | Platform tenant administration, onboarding, plans, subscriptions, entitlements, exports, platform audit, and evaluations. |
| `NOT_APPLICABLE_WITH_EVIDENCE` | 59 | Explicitly excluded post-MVP HR scope: Attendance 8, HRWorkforce 22, Leave 15, Payroll 7, WorkShifts 7. |
| `AUTH_BLOCKED` | 0 | None in the latest inventory. |
| `UNMATCHED` | 0 | None in the latest inventory. |
| **Total** | **235** | 235 unique inventory keys and 235 unique method/path pairs. |

Do not reuse the older `140 VERIFIED / 0 PARTIAL / 12 DEFERRED_EXTERNAL` numbers from previous handoffs. The newest report and `TASKTUNE-API-PARITY-MASTER-INVENTORY.csv` are authoritative for this checkpoint.

### 2.3 The 23 local `PARTIAL_PARITY` items to close

The latest audit names these gaps. Add direct positive HTTP contract tests and fix actual path discrepancies where appropriate; do not downgrade or relabel them merely to obtain a green count.

- **AIConfigController:** `GetModels`, `GetUsageByKey`.
- **AuthController:** `DisableMfa`, `RevokeAllOtherSessions`, `RevokeSession` — current evidence includes disabled-auth `503` paths, not the successful authenticated operation.
- **ChatbotController:** `GetThreads`.
- **CommunicationsController:** `RejectCommunication` — a `409` conflict is covered, but the positive rejection transition is missing.
- **DashboardsController:** `EmployeeDashboard`, `ExecutiveDashboard`, `HRDashboard`, `SupervisorDashboard` — each needs a role-specific positive test.
- **HealthCheckController:** `Check` — test `/api/health` directly, not only `/live` and `/ready`.
- **KnowledgeBaseController:** `GetAssignees`, `GetCollections`, `GetDocuments`, `UpdateCollection` — `GetDocuments` currently has cross-tenant `404` evidence but lacks the positive success path.
- **PositionsController:** `GetPosition` — positive `200 GET /api/positions/{id}` is skipped by the current test's `kind === "departments"` guard.
- **ReportingLinesController:** `GetEmployeeReportingLines`, `GetMyDirectReports` — reconcile Worker paths with the .NET reference paths; currently reported as `/users/{id}` vs `/employee/{id}`, and `/api/reporting-lines` vs `/me/direct-reports`.
- **RolePermissionsController:** `GetPermissions`.
- **SecurityCenterController:** `GetEvents`.
- **TasksController:** `GenerateTaskRecommendation` — failure/refund paths exist, but the positive mocked-success path is missing.
- **TenantUsageController:** `GetCurrentMonth`.

For each route, prove: successful response and DTO shape, validation failure, unauthenticated, wrong role, wrong tenant, not found, conflict/idempotency where applicable, and relevant quota/provider failures. Tie every inventory row to the exact executed test name and assertion selector/line reference.

### 2.4 Existing local test evidence — reported, not a fresh run by this document

Latest consistency report records:

- Workers: 56/56 PASS.
- Migrations: 17/17 PASS across `0001`–`0013`.
- Wave-2 schema/CAS validation: PASS.
- Python regression: 136/136 PASS.
- Tenant isolation verifier: PASS (11 files, 0 errors).
- ES governance verifier: PASS.
- ESLint: 0 errors.
- Vitest: 21/21 PASS.
- Playwright: 10/10 named E2E tests PASS.
- Vite production build: PASS.
- Local D1 backup/restore: 55 tables, 0 foreign-key violations, integrity `ok`, 5/5 hot queries indexed.
- Project-scoped license, Python vulnerability, npm audit and SBOM checks were reported PASS in the isolated audit environment (8 Python advisories waived with explicit expiry/review dates; verify current waiver status before release).

The agent must rerun the exact relevant tests on the actual candidate and record versions, commands, counts, exit codes and output. Do not treat this table as evidence that staging has been tested.

### 2.5 Current work that exists locally

Reported implementation includes:

- React/Vite frontend and Cloudflare Worker gateway.
- D1 migrations `0001`–`0013`, 55 tables.
- Core company/organization, users, roles/permissions, projects/tasks, dependencies, comments/subtasks, progress, notifications, bugs, communications, reports, dashboards, reporting lines, security-center sessions, AI config/BYOK, knowledge collections/documents, chatbot/thread foundations, auth/session/MFA, quota/billing schema, R2 quarantine/scanner adapter, email outbox, asynchronous jobs and hybrid RAG adapter.
- Composite tenant-aware D1 keys/foreign keys and tenant-scoped repositories.
- AES-256-GCM BYOK encryption with tenant-bound AAD and key-versioning/rotation logic.
- Persistent D1 auth/session work, refresh token rotation/reuse handling, TOTP/MFA and recovery flows, password reset and lockout logic.
- Local SQL Server→D1 migration tooling tested on representative fixtures only.
- Local mocked multilingual RAG harness. Its reported retrieval metrics do **not** prove real embedding/model quality.

### 2.6 Critical account and source-control uncertainty

The account discovery report has a material conflict that must be resolved before Cloudflare repository import or deployment:

- Existing TaskTune Workers and local Wrangler cache evidence point to Cloudflare account `776f0b633de4beac53f0148f457c14ec` (masked identity `k***7@g***.com`).
- The local/default Wrangler OAuth profile points to a different account `3aad91176119269f60c7bde41c66045d` (masked identity `k***9@g***.com`). Do not use or overwrite the existing `default` profile as a shortcut.
- The read-only CF-G1 discovery report found four existing TaskTune probe/benchmark/gateway Workers in `...14ec`, but found **zero Artifacts namespaces** in that account and did not find `tasktune/tasktune-ai` there.
- A previous CF-01 handoff/ledger claimed that `tasktune/tasktune-ai` had been imported into `...14ec` with a repository ID. This conflicts with the later read-only discovery. Reconcile the exact account, repository ID, namespace and timestamp using current read-only evidence before any write.
- The `tasktune.ai` zone was reported absent from `...14ec`; the account owning the zone was not confirmed. `app.tasktune.ai` and `api.tasktune.ai` were reported NXDOMAIN at that checkpoint.
- Artifacts write permission, current plan/allowances and account billing state were not verified in the selected account. A `403` from a billing endpoint is not proof that the account is ineligible.

Do not invent an account, assume the two accounts are the same, switch global authentication, overwrite Artifacts repositories, or modify DNS. A dedicated named Wrangler profile or ephemeral least-privilege token may be used after owner confirmation and explicit authorization.

---

## 3. Product architecture: control plane and data plane

A real multi-tenant SaaS needs both strong tenant data isolation **and** a platform-level control plane that creates, provisions and administers tenants.

### 3.1 Control plane (platform-wide)

Responsible for:

- Platform Admin identity, MFA, step-up authentication, privileged role management and platform audit.
- Tenant creation, provisioning, lookup, suspend/reactivate, lifecycle state, usage inspection and AI-access controls.
- Plans, plan features, defaults, limits, overrides and entitlements.
- Tenant subscription assignment, billing status, checkout/webhook state and customer support workflows.
- Tenant export, deletion requests, retention policies and audited support access.
- Platform health, aggregate usage/cost, abuse monitoring and operational controls.

Platform Admin must not be represented as an ordinary tenant Admin with a magic `company_id`. Use an explicit, isolated platform authorization boundary. Every cross-tenant platform operation requires a dedicated permission, strong authentication, reason/audit record and carefully scoped data access. Default platform dashboards should show aggregate information; tenant content access for support must be explicitly authorized and audited.

### 3.2 Data plane (tenant-scoped application)

Responsible for:

- Workspace/company settings and organization structure.
- Users, memberships, invitations, tenant roles and permission overrides.
- Projects, tasks, subtasks, task dependencies, comments, progress, bugs and collaboration.
- Communications, approvals, notifications and reports.
- AI provider configuration, tenant BYOK, task AI, chatbot, knowledge collections, documents and RAG.
- Files/attachments, usage and plan limits.
- Tenant audit, security events, exports and data lifecycle.

Every data-plane request must resolve a trusted server-side `TenantContext` from a validated identity/session and verified membership. A `company_id` supplied in a request body, URL, query string or arbitrary header is **not** authority to change tenant context.

### 3.3 Tenant isolation — non-negotiable Sev-0 invariant

No request, background job, queue message, workflow, agent, RAG retrieval, vector result, cache read, object operation, report, export, webhook, audit event or log view may reveal Tenant A information to Tenant B. Any confirmed cross-tenant leak blocks all release work and deployment until root-caused, fixed, retested and independently reviewed.

Apply defence in depth appropriate to Cloudflare D1:

1. Validate issuer, audience, expiry, session state and identity.
2. Resolve active tenant membership server-side; verify tenant lifecycle and membership status.
3. Use a typed TenantContext passed explicitly into repository/service methods.
4. Require tenant-scoped repository operations; make unscoped data access visibly exceptional and allow-listed for platform operations only.
5. Include `company_id` in tenant-owned primary/unique keys, foreign keys, writes and query predicates. Preserve composite integrity constraints across child records.
6. Add object-level authorization (BOLA/IDOR protection) for every resource ID.
7. Add tenant scoping to every secondary data store, not just D1.
8. Add static governance checks that reject new unscoped data access and missing tenant filters.
9. Prove negative isolation under concurrency and across all supported roles/services.

**Important Cloudflare adaptation:** older Enterprise Scalability planning documents describe SQL Server Row-Level Security (`SESSION_CONTEXT`, SQL principals, EF filters). Those instructions apply to the old SQL Server runtime and must **not** be copied literally into the Cloudflare D1 implementation. D1 is SQLite-based; use the D1-specific application/repository/composite-key/store controls above. Keep the SQL Server reference implementation and its legacy RLS notes as historical/reference material only unless a future architecture explicitly reintroduces SQL Server.

### 3.4 Tenant identity and membership model

Inspect the current .NET reference model, current D1 schema and all authentication flows. Produce an ADR that answers:

- Can one human identity join multiple companies/workspaces?
- Is `users` a global identity with a `tenant_memberships` join table, or is a user account permanently tied to one company?
- How is the active workspace selected and validated?
- What happens when membership is invited, accepted, suspended, removed, or transferred?

**Recommended product behaviour:** one identity can belong to multiple workspaces, with an explicit workspace switcher, while every request is authorized against one active membership. If the current reference model intentionally allows only one tenant per identity, document that decision and trade-off before changing the schema. Do not silently break legacy identity/data relationships.

### 3.5 Tenant lifecycle and state machine

Design and implement an explicit tenant lifecycle. At minimum cover:

`pending_verification → provisioning → trialing/active → past_due → suspended → cancellation_pending → deletion_pending → deleted`

The exact state names may be adapted to the reference API, but transitions and guards must be explicit. Define:

- Which actions are allowed in every state.
- Whether a suspended tenant can log in, read/export data, pay an invoice, contact support, or reactivate.
- How sessions, API tokens, jobs, scheduled work, webhooks, AI requests and file uploads behave after suspension.
- What happens after non-payment and after cancellation.
- Retention period and approval process before permanent deletion.
- How R2 objects, Vectorize entries, D1 records, cached entries, queue/workflow messages and backups are purged or retained.
- How reactivation restores access without duplicating subscriptions/jobs or losing audit history.

Creation must be idempotent and safe under retries. Provisioning should create the tenant, initial Owner membership, standard roles/permissions, default settings, plan/entitlements, usage counters, audit record and onboarding state as one recoverable workflow. No partially provisioned active tenant.

---

## 4. Complete product scope

Use the 235-action source inventory and the original .NET implementation as the product/API oracle. Refresh the inventory from source before work; counts are a checkpoint only.

### 4.1 Core customer product

Implement and test the complete approved behaviour for:

- Authentication and account security: registration/invitation acceptance where in scope, login, logout, refresh, sessions, MFA enrol/verify/disable/recovery, password reset, lockout and account verification.
- Company/workspace profile and settings.
- Organization chart, departments, positions, reporting lines and assignments.
- User directory, roles, permissions, overrides, invitations and membership lifecycle.
- Projects: create/read/update/archive/delete, visibility, role rules, pagination, filters and DTO parity.
- Tasks: full CRUD, assignment, status, priority, due dates, progress, dependency graph, validation, concurrency, pagination and ownership.
- Subtasks, comments, creators, attachments and progress updates.
- Bug tracking and issue lifecycle.
- Communications, approvals, recipients, notifications, outbox, idempotency and replay/retry controls.
- Reports and role-scoped dashboards.
- AI settings and BYOK provider/model configuration, keys encrypted and tenant-bound.
- Task guidance, recommendations, progress analysis, chatbot threads/messages and generated reports.
- Knowledge base: collections, documents, access rules, ingestion, chunking, embeddings, retrieval, citations/grounding, deletion and re-indexing.
- Tenant usage, quotas, plan/feature visibility, account security center, audit and data export.

Every feature displayed in navigation must have a complete and usable route. Remove dead buttons, fake links, placeholder cards and controls that do nothing. If a feature is deliberately not released, make its status and entitlement clear and do not imply it is operational.

### 4.2 Platform/tenant control-plane scope — 19 core actions currently deferred

These are not optional if TaskTune is to onboard and manage independent SaaS customers. Bring them into the launch backlog and implement their complete lifecycle and tests.

**Platform Tenants (7):**
- `CreateTenant` — `POST /api/platform/tenants`
- `GetTenant` — `GET /api/platform/tenants/{companyid}`
- `GetTenantUsage` — `GET /api/platform/tenants/{companyid}/usage`
- `GetTenants` — `GET /api/platform/tenants`
- `ReactivateTenant` — `POST /api/platform/tenants/{companyid}/reactivate`
- `SetAiAccess` — `POST /api/platform/tenants/{companyid}/ai-access`
- `SuspendTenant` — `POST /api/platform/tenants/{companyid}/suspend`

**Onboarding (4):**
- `CreateWorkspace` — `POST /api/onboarding/workspaces`
- `GetAvailablePlans` — `GET /api/onboarding/plans`
- `GetState` — `GET /api/onboarding/state`
- `UpdateState` — `PUT /api/onboarding/state`

**Plans and features (2):**
- `GetPlans` — `GET /api/platform/plans`
- `SetFeature` — `PUT /api/platform/plans/{planid}/features/{featurecode}`

**Platform subscriptions (2):**
- `AssignTenantSubscription` — `PUT /api/platform/subscriptions/tenants/{companyid}`
- `GetTenantSubscription` — `GET /api/platform/subscriptions/tenants/{companyid}`

**Tenant entitlements (1):**
- `GetMyEntitlements` — `GET /api/tenant/entitlements`

**Tenant export (2):**
- `DownloadExport` — `POST /api/tenant-export/download`
- `GetHistory` — `GET /api/tenant-export/history`

**Platform audit (1):**
- `GetLogs` — `GET /api/platform/audit-logs`

These actions must have a proper Platform Admin UI, server-side privilege enforcement, audit trail and contract/E2E evidence. Tenant-level APIs must not permit a normal tenant user to call platform operations by changing a route parameter.

### 4.3 Evaluations (5 currently deferred)

- `CreateEvaluation` — `POST /api/evaluations`
- `GetEvaluation` — `GET /api/evaluations/{id}`
- `GetMyEvaluations` — `GET /api/evaluations/my`
- `GetTaskEvaluations` — `GET /api/evaluations/task/{taskid}`
- `GetUserEvaluations` — `GET /api/evaluations/user/{userid}`

Keep all five visible in the product backlog. Determine from the original requirements and actual target customers whether Evaluations is launch-critical or a clearly documented post-launch release. Do not quietly count them as implemented or drop them.

### 4.4 External integration scope (16 currently deferred)

**Attachments / R2 / malware scanning (4):** Upload, download, list and delete attachments. The current HTTP routes intentionally fail closed with `501 FEATURE_DISABLED_ZERO_COST_PILOT`. Local adapter unit tests are not a real R2/scanner integration. Complete staging R2, temporary authorised upload/download, metadata, quarantine, scan callbacks, clean/infected/error transitions, retention and deletion. A file must not be downloadable while Pending, Infected or Scanner-Error. Test with the scanner's official harmless malware test fixture (e.g. EICAR, only in an isolated scanner test environment) and clean files.

**Billing/payment (9):** checkout session creation/completion, plans, customer upsert, billing summary, cancellation, reactivation, refund and signed billing webhooks. Use a provider adapter. Stripe appears in the current repository backlog; verify the existing code and owner decision. Use Stripe test mode and test webhook signing first. Never use live charges/refunds for acceptance tests.

**Live AI (3):** chatbot send message, communications recommendation and AI report generation. Validate with a real staging provider credential, strict per-tenant token/spend limits, timeout/retry/circuit-breaker logic, usage settlement/refund, audit and data handling. Mocked adapters remain useful for deterministic tests but do not satisfy this gate.

### 4.5 Explicit post-MVP HR exclusion (59 actions)

The current scope explicitly marks these actions `NOT_APPLICABLE_WITH_EVIDENCE`: Attendance (8), HRWorkforce (22), Leave (15), Payroll (7), and WorkShifts (7). Preserve this as a documented product-scope decision for the first SaaS release unless the owner changes scope. Ensure navigation, marketing and onboarding do not imply these modules are currently supported. Maintain a separate future backlog so they can be added later without confusing them with current release parity.

---

## 5. SaaS plans, entitlements, usage and billing

The system must use one entitlement engine and one set of business rules. Do not implement plan restrictions solely in React.

### 5.1 Plan/feature model

- Platform-managed plan catalog with versioned feature/limit definitions.
- Features stored as data/configuration; no tenant-specific code branches.
- A tenant has one effective subscription/plan plus explicit, audited overrides where permitted.
- Entitlements are resolved server-side on every protected action or through a safely invalidated cache.
- Each limit has a type, unit, default, minimum, maximum, reset period/timezone and enforcement behaviour.
- Contract-test the whole system under `minimal-plan`, `default-plan`, and `max-plan` tenant profiles.

Potential dimensions to model (do not assign prices/limits without owner-approved product policy):

- active members/seats;
- projects/tasks or workflow caps if commercially required;
- file storage and upload size;
- knowledge collections/documents/chunks and vector storage;
- AI requests, tokens, providers/models and monthly budgets;
- report/export volume;
- retention period and audit-history access;
- advanced roles, security features, SSO or enterprise controls if supported.

### 5.2 Billing behaviour

- Trial start/end, checkout, activation, invoice state, renewal, past-due/grace period, cancellation at period end, reactivation, refund, failed payment and subscription changes.
- Signed webhook validation, event idempotency, event ordering/replay protection and reconciliation against provider state.
- Server-side quota enforcement before paid work; atomic reserve/settle/refund for AI and asynchronous jobs.
- Never trust a browser success redirect as proof of payment.
- Payment provider sandbox tests cover successful, declined, expired, duplicate, delayed and out-of-order events.
- Live billing is disabled until the owner approves provider, prices, tax/invoice treatment, refund/cancellation rules and spending.

### 5.3 Commercial decisions that must be surfaced, not guessed

The agent should research and prepare options/recommendations for the owner to decide: plan names/prices/currency, trial length, grace period, refunds, seat counting, usage resets, overage versus hard limit, AI cost pass-through/markup, supported payment countries, invoices/tax, customer support and cancellation policy. Continue building generic plan/entitlement plumbing while these values are undecided; keep commercial numbers configurable, not hard-coded.

---

## 6. Target Cloudflare architecture

Cloudflare is the selected hosting target. Re-verify current product availability, pricing, quotas and API/CLI behaviour at execution time. Do not copy obsolete limits from older documents.

### 6.1 Logical services

| Concern | Target component | Required behaviour |
|---|---|---|
| Web frontend | React/Vite served as Cloudflare Worker Static Assets | SPA routing/fallback, cache policy, security headers, immutable asset build, EN/AR and RTL/LTR. |
| API | Cloudflare Workers gateway | Typed request validation, authentication, TenantContext, authorization, DTO contract, observability and safe error handling. |
| Relational data | Cloudflare D1 | Tenant-aware relational data, additive numbered migrations, query/index measurement, idempotent writes and restore evidence. |
| Files | Cloudflare R2 | Tenant-prefixed keys, D1 metadata, quarantine, scan status, short-lived signed access and lifecycle policy. |
| Vector retrieval | Cloudflare Vectorize | Tenant namespace/filter, indexed tenant metadata, live embedding model and retrieval evaluation. |
| Async work | Cloudflare Queues and/or Workflows | Idempotent jobs, retry limits, DLQ, visibility, replay, compensation and recovery. |
| Coordination | Durable Objects only where required | Per-tenant/per-resource strong coordination, rate-limit state or real-time connections; do not create one global hot object. |
| Cache/config | KV only for eventually consistent non-authoritative data | Never use KV as authoritative membership, billing ledger, lock or immediate revocation store. |
| External AI | Approved provider adapter(s) | HTTPS, BYOK, quotas, timeouts, retries, breakers, privacy and spend controls. |
| Email | Approved transactional email API | Verification, invites, reset, notifications, delivery events and signed webhooks. |
| Malware scanning | Approved HTTPS scanner or justified Cloudflare Container | Fail closed. Do not claim the local adapter is a live scanner. |
| Payment | Owner-approved provider adapter (Stripe is the current repository candidate) | Test mode, signed/idempotent webhooks, no live billing during acceptance. |
| Observability | Workers logs/traces/issues plus app-level structured telemetry | Correlation IDs, redaction, service health, audit and cost signals. |

### 6.2 D1 topology and scaling

- Start with a pooled/shared D1 topology for ordinary tenants if load tests and projected data volume justify it. Every tenant-owned query/write must be scoped by trusted `company_id` and protected by composite integrity constraints.
- Build a small, explicit tenant database/shard routing seam only if it is justified by measured D1 capacity or customer-specific isolation needs. Avoid a full per-tenant database fleet at launch without cost/operational proof.
- Current Cloudflare D1 documentation describes a 10 GB maximum per database and single-threaded query processing per database. This is a material architectural constraint: measure query duration, rows read/written, write contention, tenant growth and hot-tenant behaviour. Do not extrapolate local SQLite results to Cloudflare capacity.
- Define tenant placement/sharding triggers using measured size/throughput and a tested migration/restore procedure. Do not split a tenant across databases without a documented transactional consistency strategy.
- Use additive/expand-contract migrations. Preserve the 13 existing migrations; any schema evolution is a new migration and must pass fresh-install, upgrade, repeat, interruption, rollback/recovery, data-integrity and tenant-isolation tests.

### 6.3 Tenant scoping in every secondary store

- **R2:** object keys include environment and tenant identity (e.g. `env/tenants/{companyId}/...`). D1 metadata binds object ID, tenant ID, owner, hash, size, MIME, scan state and retention. Authorize before issuing a short-lived presigned URL. Never accept arbitrary object keys from the client as authority.
- **Vectorize:** use tenant namespace or tenant metadata filter; ensure required metadata index is created before ingesting vectors. Filter before top-K and re-check each returned chunk/document against D1 ACLs before constructing a prompt. Include tenant ID, document ID, collection ID, source version, visibility and access metadata. A zero-leak benchmark is mandatory.
- **Queues/Workflows:** messages carry tenant ID and resource/job IDs, not unnecessary raw user data. Sign/validate internal envelopes, re-check tenant lifecycle and permissions at execution time, use idempotency keys, and make retries safe. Queue delivery may be retried; consumers must be idempotent.
- **Durable Objects:** partition by a tenant/resource identity. Use only for serialized state or long-lived real-time coordination. Load-test each object/shard; avoid a global singleton bottleneck.
- **Caches:** tenant-aware key factory; include environment, tenant, principal/resource and permission/version information. Never reuse cached authorization across tenants. Revalidate or invalidate on role/membership/suspension change.
- **Logs and traces:** controlled tenant context for support/audit, secrets and content redacted. Do not create high-cardinality metric labels for every tenant.
- **AI agents/providers:** signed internal context includes tenant, user, job, expiry, nonce and allowed operation. Re-check tenant permissions and data scope on retrieval and tool calls. Never share a platform-wide agent credential as an unlimited tenant authority.

### 6.4 Authentication and password policy

The latest local report says production auth cutover is blocked pending a staging Workers CPU/security benchmark. The current local PBKDF2-SHA256 100k benchmark is not, by itself, proof of acceptable production password storage strength. The agent must:

- Re-check current OWASP password-storage guidance and Cloudflare Workers runtime constraints.
- Benchmark the exact production-compatible algorithm and parameters inside deployed staging Workers, not just local Node.js.
- Compare compatible secure options (for example Web Crypto support, a reviewed memory-hard implementation where feasible, a managed identity provider, or a separate authentication service) and write an ADR with security and operational trade-offs.
- Never silently weaken password hashing to meet a CPU target.
- Verify legacy BCrypt cost-11 migration/progressive rehash if legacy accounts are retained.
- Test concurrent refresh, reuse detection, revocation across separate Worker isolates, session expiry, MFA replay, recovery, account enumeration resistance and lockout.
- Keep platform administrators under mandatory MFA and step-up controls.

### 6.5 Backups and recovery

- D1 Time Travel is useful point-in-time recovery, but it is not the only backup strategy. Re-check current plan retention/restore limits.
- Maintain encrypted backups/exports outside the primary failure boundary according to the approved retention policy.
- Back up R2 metadata and objects with a verified restore path; include Vectorize rebuild/re-index procedures and queue/workflow recovery.
- Test complete restore to a clean isolated environment, not only dump generation.
- Record RPO/RTO targets and prove them with timed drills. Owner must approve business targets.

---

## 7. UX, visual design and product completeness

The frontend must become a coherent real product, not a developer demo. Audit every existing route/component and compare it to the complete product scope before redesigning. Preserve useful existing brand assets; do not invent or delete product functionality without a recorded reason.

### 7.1 Design system

Create or consolidate a real design system:

- semantic colour tokens, typography, spacing, sizing, radii, elevation, borders and focus states;
- reusable navigation, buttons, inputs, selects, dialogs, tables, tabs, badges, menus, forms, pagination, filters, data visualizations and empty states;
- consistent layout primitives for desktop, tablet and mobile;
- accessible contrast, visible keyboard focus, reduced-motion handling and responsive behaviour;
- light/dark themes only if the product's current design requires them; no inconsistent half-themed pages;
- consistent date/time/number/currency/locale formatting.

### 7.2 Required product surfaces

At minimum audit and complete the surfaces appropriate to the implemented scope:

**Public/auth surfaces:** landing/product information where present, sign up or invitation acceptance, login, email verification, forgot/reset password, MFA enrolment/challenge/recovery, session/device management.

**Tenant application:** workspace switcher (if multi-membership chosen), tenant dashboard, projects, tasks (list/board/detail), subtasks/dependencies/progress, comments, notifications, organization chart, departments/positions, users/memberships, roles/permissions, bugs, communications/approvals, reports and role-specific dashboards.

**AI surfaces:** provider/model configuration, BYOK setup/rotation/removal, usage/budget display, task AI workflows, chatbot/thread history, knowledge collections, documents, ingestion state, retrieval results/citations, error/limit states.

**Tenant administration:** workspace settings, members/invitations, role management, plan and entitlement details, usage, billing/subscription, audit/security center, export and deletion controls.

**Platform administration:** protected platform dashboard, tenants table/detail, create/suspend/reactivate, plan and feature management, subscription assignment, usage, AI access, platform audit and support access controls.

### 7.3 UX acceptance rules

- No dead navigation items or inert buttons.
- Every form has field-level validation, server error mapping, pending state, disabled/double-submit handling, success feedback and recovery guidance.
- Tables have real loading, empty, error, pagination, filtering and mobile behaviour.
- Destructive actions require clear confirmation, role authorization and audit.
- Explain plan limits and why an action is blocked; do not make the user discover it through a generic `403`.
- Arabic UI uses correct RTL layout, alignment, icons, directional affordances and text formatting; English remains LTR.
- Real data states and permission states are covered. A screen that only looks correct with seeded admin data is not accepted.
- Run automated accessibility checks and manual keyboard/screen-reader review for key flows. Target WCAG 2.2 AA; document justified exceptions.
- Add screenshot/visual regression baselines for important screens and responsive viewports. Review screenshots rather than blindly accepting every snapshot.

---

## 8. Software testing and quality engineering standard

Testing is a first-class workstream. It must validate the system from the perspective of real users, tenants, attackers, operations and external dependencies.

### 8.1 Test pyramid and evidence ladder

1. Static checks: formatting, lint, type checking, dependency/SAST/secret/license scans, migration lint and tenant-governance checks.
2. Unit tests: validation, mappers, policy, quota arithmetic, lifecycle transitions, encryption, token handling, RAG ranking and retry/idempotency logic.
3. Repository/integration tests: actual local D1/Worker runtime, constraints, batch behaviour, transaction/race behaviour, R2/Vectorize/Queue/DO adapters with explicit identification of local emulation/mocks.
4. API contract tests: every release-scope route against the .NET reference contract — request DTO, response DTO, status, errors, pagination, authorization and side effects.
5. Authenticated browser E2E: realistic users and multiple isolated tenants, not anonymous health checks.
6. Staging integration: deployed Cloudflare services and real provider sandboxes/test APIs.
7. Performance, resilience, security and recovery tests on isolated production-like staging/performance resources.
8. Production smoke/monitoring only after go-live approval.

### 8.2 Required multi-tenant fixture

Create deterministic synthetic data for at least three tenants with visibly different plans and data volume:

- **Tenant A — Starter/Minimal:** small tenant, tight member/storage/AI quotas.
- **Tenant B — Growth/Default:** medium tenant, normal workflows and collaboration.
- **Tenant C — Enterprise/Maximum:** larger tenant, advanced features and higher configured limits.

Each tenant must have multiple users representing actual supported roles (Platform Admin separately; Tenant Owner, Tenant Admin, Manager, Member/Employee, Viewer/Guest as applicable to existing role definitions). Include suspended user, suspended tenant, expired invitation, disabled AI, past-due subscription and quota-exhausted conditions.

Seed unique canary markers in D1 records, R2 objects, Vectorize documents, chat threads, reports, cache entries and queued jobs. Every cross-tenant test must assert that the other tenant's marker cannot be read, enumerated, downloaded, retrieved, exported, summarized or exposed in logs accessible to that tenant.

### 8.3 Real customer journeys — mandatory Playwright suites

Build end-to-end scenarios that exercise the complete browser, Worker, D1, service and provider path:

1. **New customer onboarding:** public entry → create account → verify email (test inbox) → create workspace → create initial Owner → plan/trial selection → onboarding state saved → enter dashboard.
2. **Invite and join:** Owner invites Admin/Manager/Member → email delivered to test inbox → invitation accepted → user logs in → correct membership/role visible.
3. **Workspace switching/membership:** if multi-workspace identity is approved, a user belongs to A and B, switches safely, and receives no data from the inactive tenant.
4. **Organization administration:** create department/position/reporting relationship, assign users, change roles, verify visibility and denied actions.
5. **Project/task collaboration:** create project → add members → create task → assign → add subtask/dependency/comment → update progress → notifications → verify dashboard/report changes.
6. **Authorization denial:** repeat operations as each role; confirm the user cannot perform unauthorized operations even by calling the API directly.
7. **Tenant isolation:** attempt cross-tenant get/list/update/delete, guessed IDs, changed tenant headers/body/query, object URLs, vector queries, report filters and export IDs.
8. **AI/BYOK:** configure a test provider key → encrypt/store → verify redaction → use a task AI action → consume quota → exceed quota → disable/rotate key → verify old key cannot be used.
9. **Knowledge/RAG:** create collection → upload clean document → quarantine → scan clean → ingest/chunk/embed → query in Arabic and English → inspect grounded citations → revoke access → prove retrieval no longer returns content → delete/re-index.
10. **Malicious/failed upload:** test oversize, invalid MIME, spoofed MIME, infected fixture, scanner timeout/error and retry; all unsafe cases remain unavailable.
11. **Communications/approvals:** generate/send, approve/reject, duplicate submit, concurrent update and replay; verify idempotency and audit.
12. **Billing lifecycle:** choose test plan → checkout test session → signed webhook → entitlement update → failed/duplicate/out-of-order webhook → past due → cancellation/reactivation/refund.
13. **Quota and noisy neighbour:** Tenant A exhausts AI/storage/request limits while B and C retain their own quotas and normal performance.
14. **Suspension/reactivation:** suspend A → revoke/deny sessions and operations/jobs → retain data under policy → reactivate → regain authorized access.
15. **Tenant export/delete:** request export → authorize → create async job → notify → download securely → audit → test deletion request and retention workflow.
16. **Account security:** login, refresh rotation, multi-session revocation, MFA setup/challenge/disable, recovery code, password reset, concurrent refresh and token reuse.
17. **Arabic/English:** run critical journeys with English LTR and Arabic RTL users, including validation/error/empty states.
18. **Session resilience:** expire token, revoke session, simulate new Worker isolate, reload browser and prove session state is consistent.
19. **External dependency failure:** AI timeout/429/500, email failure, scanner error, payment webhook failure, queue retry/DLQ and recovery.
20. **Platform operations:** Platform Admin creates/suspends/reactivates tenant, assigns plan, views aggregate usage and audit, and is blocked from unlogged or unauthorized sensitive content access.

Each journey must assert backend side effects and persisted state, not merely visible text.

### 8.4 Per-API contract matrix

For each API action in release scope, cover the applicable cases:

- success path and exact response DTO/casing/headers;
- missing/invalid fields and boundary lengths;
- no token/expired token/invalid token;
- wrong tenant membership;
- wrong role/permission override;
- guessed resource ID and BOLA/IDOR;
- not-found vs forbidden behaviour;
- conflict, duplicate, stale version and idempotent retry;
- pagination, filtering, sorting and deterministic ordering;
- quota exhausted/feature not entitled/tenant suspended;
- downstream provider timeout, 429, 5xx and malformed response;
- audit side effect and outbox/job side effect;
- cross-tenant reference/foreign-key rejection.

Every `VERIFIED_PARITY` inventory row must link to an actual executable test selector and assertion. Keep `PARTIAL_PARITY` until the positive and negative contract evidence exists. `DEFERRED_EXTERNAL` stays deferred until the real sandbox integration passes. `DEFERRED_POST_RC` is not release-complete until built or explicitly scoped out by the owner.

### 8.5 Tenant-isolation security test families

At minimum, automated negative tests must cover:

- IDOR/BOLA for every resource family;
- tenant ID spoofing through URL, body, query, headers and token mismatch;
- cross-tenant joins, references, foreign keys and bulk operations;
- role escalation and tenant-owner/platform-admin boundary confusion;
- membership suspension/removal and stale session/cache behaviour;
- cross-tenant cache key collision/poisoning;
- R2 object path/metadata and presigned URL abuse;
- Vectorize metadata/namespace filtering and RAG prompt contamination;
- queue/workflow message spoofing, replay and tenant-context loss;
- agent tool-call tenant escape and prompt-injection-mediated data exfiltration;
- report, dashboard, CSV, export and audit-log leakage;
- notification/email recipient leakage;
- webhook replay and tenant/customer reference manipulation;
- backup/restore/export cross-tenant contamination;
- concurrent A/B request interleaving and hot-tenant load;
- suspended/deleted tenant access and delayed background jobs;
- platform support impersonation/access audit.

A single cross-tenant leak is Sev-0 and blocks deployment.

### 8.6 Browser, usability and accessibility matrix

- Playwright across Chromium, Firefox and WebKit where supported by the runner.
- Desktop, tablet and mobile viewport sizes.
- EN/LTR and AR/RTL.
- Keyboard-only critical flows, focus order, dialogs, forms and menus.
- Automated axe/accessibility checks plus manual review.
- Screenshot comparison for login, onboarding, dashboards, projects/tasks, admin console, billing, knowledge base and AI panel.
- Test real loading/empty/error/permission/quota states.

### 8.7 Performance and scale testing

Use k6 (already present in repository) or a justified alternative. Use open-model arrival-rate scenarios for capacity and spike testing; use virtual-user sessions only when testing human think-time/session behaviour.

Test on isolated, production-like Cloudflare staging/performance resources with telemetry enabled and a synthetic multi-tenant dataset. At minimum:

- baseline smoke;
- steady-state ramp;
- step/ramp capacity;
- spike and recovery;
- sustained soak;
- read-heavy workload;
- write-heavy task/comment workloads;
- mixed dashboard/task/notification workload;
- AI request/quota workload using deterministic provider stubs, plus a separately approved small live-provider sample;
- upload/ingestion/export workload;
- concurrent tenant onboarding and login/refresh storms;
- noisy-neighbour tenant and per-tenant fairness;
- D1 write contention and query-budget behaviour;
- Queue backlog/retry/DLQ recovery;
- Durable Object hot-key/object saturation.

Use 50, 100, 250, 500 and 1,000 concurrent-session/load targets as **test stages, not capacity claims**. Add higher targets only when the environment and budget allow. Report offered rate, completed rate, p50/p90/p95/p99, errors, timeouts, Worker CPU, D1 rows read/written/latency, query count, queue lag, Vectorize usage, R2 operations, AI tokens/cost and per-tenant fairness.

Set SLOs after baseline measurement and owner review. Provisional targets may be proposed, but never call them met without a recorded run. For every run include saturation headroom and a recommended safe operating ceiling. Load generator must not be the bottleneck.

### 8.8 Failure injection and recovery testing

Test:

- D1 timeouts, transient errors and database saturation;
- Worker termination/restart and deploy rollback;
- Queue duplicate delivery, retry exhaustion, poison message and DLQ replay;
- Workflow step failure/retry/timeout;
- Durable Object unavailable/hot key;
- R2 outage or failed upload/download;
- scanner timeout, infected file and invalid callback signature;
- Vectorize unavailable, wrong dimension, empty index, stale/deleted chunk;
- AI provider 429, 5xx, timeout and malformed output;
- email provider outage and duplicate delivery;
- payment webhook replay/out-of-order/forged signature;
- partial migration, interrupted migration and restore;
- secret rotation and BYOK key rotation.

Verify fail-open vs fail-closed behaviour is deliberate and documented for each dependency. Security, billing, membership, quota and file-scan decisions must fail closed.

### 8.9 Supply-chain and application security

CI should include:

- secret scanning (including repository history where feasible);
- dependency/SCA and license checks for npm, Python and .NET reference components still shipped;
- SBOM per released artifact;
- SAST and code-quality checks;
- IaC/Wrangler config review;
- DAST against staging (OWASP ZAP baseline/full scan as appropriate);
- API fuzz/boundary tests and security headers/CORS/CSRF/XSS/SSRF checks;
- threat model and independent security review;
- external penetration test or documented equivalent risk acceptance before handling paying customers.

Do not suppress dependency findings to make CI green. Every waiver has owner, justification, scope, expiry/review date and a tracked remediation item.

---

## 9. Observability, support and operations

A production SaaS needs operators to know what is failing, which tenant is affected, how much it costs, and how to recover — without logging sensitive customer content.

Implement:

- W3C trace context and generated `X-Correlation-ID` at the edge; propagate through API, D1 calls, jobs, AI agents and external provider adapters.
- Structured JSON logs with timestamp, level, service, environment, version/build SHA, trace/correlation ID, route template, method, status/error code, duration, and controlled tenant/user identifiers.
- Worker logs/traces/issues and application metrics for errors, latency, CPU, D1 reads/writes, queue depth/age/retries/DLQ, Vectorize errors/latency, R2 failures, email/payment webhooks, AI token use/cost and quota denials.
- Alerts for elevated error rate, p95 latency, CPU exhaustion, queue lag, D1 saturation, payment webhook failures, scanner failures, authentication abuse, provider spend and budget threshold.
- Dashboards separated into platform aggregate view and audited tenant support view.
- Metric labels must remain low-cardinality; do not add raw per-tenant IDs as unlimited Prometheus-style labels.
- Redaction tests proving that canary passwords, tokens, BYOK keys, payment data, document contents and personal information do not appear in logs/traces.
- Status/incident process, severity levels, incident owner, escalation, customer communication and post-incident review.
- Support tooling with least privilege and full audit. No silent impersonation.

---

## 10. CI/CD and Cloudflare deployment model

### 10.1 Environments

Maintain separate resources and configuration for:

- **Local:** deterministic developer runtime; no live customer data or production credentials.
- **CI:** ephemeral/synthetic test environments; no production resources.
- **Staging:** dedicated Worker, D1, R2, Vectorize, Queue, DO/Workflow resources, test secrets and provider sandboxes.
- **Production:** separate Worker, D1, R2, Vectorize, queues/DO bindings, production secrets, custom domain and monitoring.

Staging and production must never share D1 databases, R2 buckets, vector indexes or secrets. Environments must be named and bound explicitly; default Wrangler configuration must never accidentally point a test command at production.

### 10.2 One release pipeline

Use either Cloudflare Workers Builds/Git integration or a controlled GitHub Actions + Wrangler pipeline as the primary deploy mechanism. Do not create competing pipelines that can deploy different code. Verify the chosen provider and permissions first.

Required pipeline stages:

1. Checkout exact commit and assert clean source tree.
2. Install from lockfiles reproducibly (`npm ci`, pinned Python/.NET environments).
3. Lint, type-check, unit and integration tests.
4. D1 migration fresh/upgrade/interruption/recovery tests.
5. API parity and tenant-isolation suite.
6. Playwright authenticated journeys and accessibility checks.
7. Secret/dependency/license/SAST/SBOM checks.
8. Build immutable artifacts and record build SHA.
9. Deploy only to dedicated staging after staging gate approval.
10. Apply staging migrations, smoke, authenticated E2E, provider sandbox, R2 scan, RAG, queue and performance tests.
11. Produce signed/evidence-backed staging acceptance report.
12. Require separate production approval, promote the exact same artifact/build, migrate with expand-contract procedure, and monitor post-deploy.

If Cloudflare's Git integration is used, ensure push-triggered deploy points only to a dedicated staging Worker until production go-live is separately authorized. Never connect an unreviewed branch to an existing production Worker.

### 10.3 Database and release safety

- Build once and promote the exact candidate artifact/build SHA; do not rebuild different code for production.
- Version release and expose app/API build SHA, schema migration version and minimum supported client.
- Additive/expand-contract migrations only. Ensure N-1 application compatibility and tested rollback/forward recovery.
- Use gradual deployment/canary if supported by the chosen Cloudflare Worker deployment path; define error/latency/isolation stop criteria.
- Have an immediate feature-flag rollback and a tested previous-version redeploy plan.
- Store SBOM, manifests, migration hashes, run IDs, test logs and release notes with the release artifact.

---

## 11. Real data migration from SQL Server to D1

The current tooling has passed only a representative multi-tenant fixture. The actual production dataset is explicitly **NOT VALIDATED**.

Before any real export/import:

1. Inventory production SQL Server tables, tenant IDs, users, memberships/roles, legacy identity formats, creator IDs, timestamps/timezones, attachments, audit, subscriptions, invoices, usage, knowledge documents, embeddings and deleted/soft-deleted rows.
2. Reconcile all records to tenant ownership and classify orphan, duplicate, invalid and cross-tenant references.
3. Build a privacy-safe migration rehearsal using an authorized export or approved de-identified copy.
4. Produce before/after row counts, per-tenant counts, table checksums, aggregate comparisons, enum/status mapping report, foreign-key checks and exception report.
5. Validate large values, decimals/minor units, Unicode/Arabic text, date/time, IDs and pagination behaviour.
6. Make the export/import idempotent and restartable; prove interruption and resume.
7. Test a complete restore and compare per-tenant user-visible behaviour.
8. Prepare a cutover freeze/dual-write or delta-sync plan if live writes continue during migration.
9. Obtain separate approval for exact remote D1 identity, backup, migration command and rollback/recovery plan.

Never read, write, migrate or delete a remote production database without separate explicit owner approval for the exact operation.

---

## 12. Security, privacy and commercial readiness

Before public launch, prepare and review:

- Privacy policy and data-flow map;
- Terms of service and acceptable-use policy;
- Data processing terms/subprocessor list where applicable;
- Data retention, export, deletion and backup retention policies;
- Account and tenant closure policy;
- Payment, refund, cancellation and invoice/tax policy;
- Support contact and security vulnerability disclosure process;
- Incident response and breach notification workflow;
- Data residency/region and cross-border transfer assessment for target markets;
- Applicable legal/privacy review for Egypt, EU or any intended customer markets.

Do not claim GDPR, Egyptian PDPL or any other compliance certification merely because a checklist exists. Record a legal review and the scope of any external assessment.

---

## 13. Phased autonomous execution roadmap

The order below is the recommended dependency order. The agent may run independent safe tracks in parallel, but must not skip gates or blur local/staging/production evidence.

### Phase 0 — Consolidate the workspace, documentation and backups (required first)

- Follow the mandatory cleanup procedure in **§19** before treating any path as obsolete. Inventory the entire `E:\TaskTune` root, both repository copies, planning folders, root-level Markdown files, caches and every backup.
- Establish exactly **one canonical working repository**. The current best candidate is `E:\TaskTune\tasktune-ai-remediation`, but verify branch/HEAD, working-tree changes, ignored files, project completeness and unique content from `E:\TaskTune\tasktune-ai` before selecting it. Do not infer authority from folder names or timestamps alone.
- Preserve any .NET reference implementation, DTOs, authorization policies, tests, fixtures or history needed as the API parity oracle. If those currently live only in the second repository, migrate the required material into a clearly marked read-only reference area inside the canonical repository (or another single-repository structure) before removing the second working copy.
- Merge still-valid product/architecture/security/testing decisions from the old planning documents into this charter or the minimal current operational documents. Preserve unique evidence and user changes; remove only superseded duplicates after hash/inventory checks.
- Create exactly one **complete, independently restorable latest backup** of the canonical working tree and its local Git state. The existing `rc-freeze-20261229` is a selected-file overlay over a base HEAD, not by itself a full repository clone; do not treat it as the only recovery copy unless a complete restore test proves that it is sufficient.
- Restore the new backup into a separate temporary location and verify source inventory, Git state, lockfiles, migrations, tests, assets and build inputs. Only after successful restore verification may older redundant backups and the second working copy be removed.
- Produce a cleanup manifest that records every retained, consolidated, regenerated, archived or deleted path, its reason, hash where applicable, and the recovery/verification evidence.

**Exit evidence:** one canonical repository, no unresolved unique changes in the former copy, one fully restorable latest backup, a concise current documentation set, and a deletion manifest with zero unexplained removals.

### Phase A — Re-establish, protect and reconcile the baseline

- Verify repository, branch, HEAD, working tree, untracked/ignored files and the single retained backup.
- Read latest Final Consistency Report, Freeze Report, Final Handoff, Ledger, API Inventory, source manifest, Scope Reconciliation, Security Review, External Dependencies, CF-G1 account discovery and Cloudflare Migration Execution Plan.
- Reconcile the Artifacts repository/account evidence conflict in read-only mode.
- Preserve current 279-file immutable RC snapshot and 6 standalone metadata files. Never overwrite or reset it.
- Create a separate implementation worktree/branch/candidate for subsequent code/test work.
- Rerun baseline suites and record exact outputs.

**Exit evidence:** reproducible source/backup baseline, fresh Git status, hashes, test outputs, account/domain fact sheet and unresolved-decision list.

### Phase B — Close the 23 API `PARTIAL_PARITY` gaps

- Add successful per-action HTTP tests and all relevant negative cases.
- Fix and test the two ReportingLines route-path discrepancies against .NET reference behaviour.
- Test all five role-specific/tenant-specific dashboards and missing direct GET routes.
- Test successful MFA/session revocation, communication rejection, task recommendation, collection/document operations, tenant usage and health routes.
- Update the 235-action inventory only from actual test execution and exact assertion references.
- Rerun full local regression.

**Exit evidence:** zero unexplained `PARTIAL_PARITY` for the agreed v1 API scope; no fabricated test references; all suite results on exact candidate.

### Phase C — Complete SaaS tenant control plane and lifecycle

- Finalize TenantContext, identity/membership model and Platform Admin security boundary.
- Implement the 7 PlatformTenants, 4 Onboarding, 2 PlatformPlans, 2 PlatformSubscriptions, 1 TenantEntitlements, 2 TenantExport and 1 PlatformAudit action.
- Implement tenant lifecycle, onboarding state machine, initial Owner provisioning, user invitations/membership lifecycle, role bootstrap, plan and entitlement lookup, audit and export.
- Add Platform Admin UI and Tenant Admin UI.
- Add lifecycle, platform privilege, audit and cross-tenant tests.

**Exit evidence:** a new synthetic Tenant A and Tenant B can be created, configured, administered, suspended/reactivated and exported with no cross-tenant exposure.

### Phase D — Plans, entitlements, usage and payment lifecycle

- Complete plan catalogue, feature/limit configuration and entitlement enforcement.
- Ensure every usage-limited feature checks server-side entitlements.
- Complete billing API and signed webhook integration using the approved provider's sandbox.
- Test checkout, activation, upgrades/downgrades, renewal, duplicate/out-of-order webhooks, failed payment, cancellation, reactivation, refunds and entitlement changes.
- Produce a cost model for platform and per-tenant workloads.

**Exit evidence:** sandbox billing and entitlement journey passes end-to-end; no live payment; all limits enforced server-side.

### Phase E — Complete attachments, AI, RAG, email and background services

- Connect staging R2, scanner API, queues/workflows and email test provider.
- Activate attachment HTTP routes only after real staging integration and scan-state protections.
- Run real staging AI provider request and quota tests under spend cap.
- Run live EN↔AR embedding/retrieval benchmark with curated ground-truth dataset; measure Recall@K, Precision@K, MRR, nDCG, latency, grounding/citations and cross-tenant leakage.
- Add retries, idempotency, DLQ, replay, audit, cancellation and provider outage recovery.

**Exit evidence:** real provider sandbox receipts/logs, clean/infected file tests, email inbox evidence, real embedding scorecard and zero cross-tenant retrieval leaks.

### Phase F — Complete product UI and real user journeys

- Audit and complete all pages, navigation, design system, mobile/tablet, Arabic/English and RTL/LTR.
- Build missing onboarding, workspace switching (if approved), platform admin, tenant settings, plans/billing/usage, security, audit and export screens.
- Remove placeholder/inert interactions.
- Implement Playwright suites for the 20 journeys in §8.3 and screenshot/accessibility checks.

**Exit evidence:** all journeys pass against integrated local runtime and staging where available; UX review screenshots and accessibility report.

### Phase G — Security, supply chain, observability and reliability hardening

- Re-evaluate auth password hashing and MFA against current guidance and deployed runtime.
- Finish API/web threat-model and tenant-boundary suite.
- DAST/SAST/SCA/license/SBOM/secret scan, waiver review and independent security review.
- Implement logs/traces/alerts and redaction tests.
- Run backup/restore, tenant export/delete, failure-injection, load, stress, spike, soak and noisy-neighbour suites.
- Set measured SLOs, safe capacity, budget and cost alerts with owner review.

**Exit evidence:** no unresolved Critical/Sev-0, High findings fixed or explicitly accepted, real run results, RPO/RTO drill, observability and cost envelope.

### Phase H — Cloudflare staging deployment and acceptance

Blocked until exact Cloudflare account, zone plan, resource list, expected cost and staging authorization are confirmed.

- Confirm the canonical account; resolve `...14ec` vs `...045d` mismatch and the Artifact repository conflict.
- Confirm ownership of `tasktune.ai` and staging/production hostnames. `workers.dev` staging may be used if authorized while custom domain is unresolved.
- Confirm Workers Paid plan/billing and minimum required resources.
- Provision isolated staging Worker, D1, R2, Vectorize, Queues, Workflows/DO and secrets.
- Apply migrations `0001`–`0013` to staging D1 using the approved procedure; verify schema, foreign keys, data isolation and health.
- Run all authenticated E2E and real provider sandbox tests against the deployed staging stack.
- Run actual Workers CPU/auth benchmark, multi-tenant load/failure/recovery tests and backup/restore drills.

**Exit evidence:** Staging Acceptance Report, exact resource IDs, build SHA, migration state, test runs, costs, unresolved risks and rollback procedure.

### Phase I — Production data migration, if required

Separate approval required. Complete exact source export, reconciliation, backup, dry run, import, checksums, restore and cutover plan. Do not assume a fresh D1 database or overwrite remote data.

### Phase J — Production launch

Separate, explicit go-live approval required. Verify legal/commercial readiness, security, cost, domain/DNS/TLS, production secrets, CI/CD, monitoring, data migration and rollback. Deploy the exact staging-accepted artifact, run post-deploy authenticated smoke tests, and observe error/latency/usage/cost before opening to customers.

### Phase K — Operate and improve

After launch: scheduled dependency/security scans, regular tenant-isolation regressions, daily operational dashboards, provider and billing reconciliation, backup/restore drills, support/incident process, capacity reviews, cost reviews and planned releases. Maintain a public/internal roadmap for the 59 post-MVP HR actions and any future product features.

---

## 14. Autonomy, safety and reporting contract for the engineering agent

### 14.1 Work the agent may do without asking after reading this charter

- Read and reconcile repository documents and source code.
- Perform the owner-requested local workspace consolidation and safe cleanup described in §19, after the mandatory inventory, backup and restore checks.
- Build plans, dependency graphs, ADRs, backlog and test matrices.
- Create local branches/worktrees and isolated backups after verifying no destructive side effects.
- Implement local application code, tests, fixtures, migrations and docs in the isolated candidate.
- Run local tests, emulators, static analysis, security/dependency scans and synthetic data tests.
- Fix failures and rerun regressions.
- Build frontend screens and design system locally.
- Prepare IaC/Wrangler environment files with placeholders and resource names, without deploying or embedding secrets.
- Prepare deployment manifests, cost estimates, migration plans and owner decision packets.
- Continue safe independent tasks when another workstream is blocked.

### 14.2 Actions that still require a separate explicit approval

- Any paid plan/resource activation or spend beyond an approved cap.
- Creating/updating/deleting remote Cloudflare resources, including staging deployments, D1 databases, R2 buckets, Vectorize indexes, Queues, Workflows, Durable Objects, Workers Builds or secrets.
- Account authentication/profile switching, token creation, changing scopes, billing or payment method changes.
- Uploading secrets or credentials, and live AI/email/scanner/payment provider calls that incur spend or send messages.
- Reading, exporting, importing, migrating, restoring or deleting remote/production customer data.
- Connecting auto-deploy to a repository/branch, Git push, DNS/custom-domain/TLS cutover, or routing customer traffic.
- Production deployment, rollback, destructive tenant deletion, or customer-visible billing operations.

An approval for staging does not approve production. An approval for D1 migration does not approve DNS or go-live. Show exact resources, account IDs, costs, impact, commands, backup and rollback before requesting the relevant approval.

### 14.3 Preserve the project

- Never run blanket `git reset --hard`, `git clean -fdx`, broad checkout/restore or destructive scripts.
- The owner has explicitly requested removal of redundant project copies, obsolete/duplicate documentation and superseded backups. This authorizes **local cleanup only within the verified scope of §19**; it does not authorize deleting source code, unique user changes, databases, secrets, user data, Cloudflare resources or anything whose purpose/ownership is uncertain.
- Never overwrite or discard existing user changes.
- Deletion is allowed only after the exact path is classified, required content is consolidated, a complete latest backup has passed an isolated restore test, and the deletion manifest is recorded. If any of those checks fail, keep the item and report it rather than guessing.
- Do not modify the frozen RC snapshot as the implementation workspace. Create a new reviewed candidate and link its parent/base snapshot.
- Keep migrations additive and hash-registered. Any approved migration change requires fresh install, upgrade, interrupted/repeat and recovery tests.
- Preserve the .NET reference implementation and source contracts as the parity oracle until each action is closed.
- Do not commit/push unless specifically authorized; local worktree changes must remain recoverable and clearly reported.
- Never put credentials, access tokens, API keys, passwords, raw customer data or secret values in reports, tests, logs or version control.

### 14.4 Required work tracking and handoff evidence

Maintain:

- one canonical execution ledger;
- one current phase plan and dependency-aware backlog;
- one API parity inventory;
- one tenant-isolation threat/test matrix;
- one test run index linking commands, exact test names/selectors, environment, versions, exit codes and evidence paths;
- one external dependencies/owner-decision register;
- one release risk register;
- one cost/resource inventory;
- one staging/production readiness checklist.

After each meaningful work package, record: objective, changed files, why changed, test commands/versions/results, failed/skipped tests, security/tenant impacts, migration/hash effects, resource/cost changes, remaining risks and next safe action. Keep the central ledger current. Do not create a new conflicting “final” report while leaving older source-of-truth documents unchanged; clearly label historical snapshots and identify the latest authority.

### 14.5 Decision handling without unnecessary interruptions

For an owner decision that is not yet available:

1. State the exact question and why it blocks the relevant work.
2. Research the current repo/reference behaviour and prepare 2–3 options with trade-offs.
3. Recommend a default based on security, product usability, Cloudflare fit and cost.
4. Continue all independent work that does not depend on that decision.
5. Ask only when the choice must be made to proceed safely or when a remote/costly action is about to occur.

Do not keep asking the same question after it has been answered. Persist confirmed decisions in an ADR and project memory/ledger.

---

## 15. Owner decision register — do not invent answers

Prepare concise decision packets and proceed with independent work. Required owner decisions include:

1. **Canonical Cloudflare account and domain:** confirm the account that owns TaskTune and the account holding `tasktune.ai`; reconcile the discovered `...14ec` and `...045d` accounts.
2. **Cloudflare staging budget:** approve a monthly/one-time spend cap for Workers Paid and necessary staging resources; provide a kill/cleanup plan.
3. **Identity membership model:** confirm/review whether a single identity may join multiple companies/workspaces. Recommended: yes, with explicit membership and workspace switching.
4. **Launch scope for Evaluations:** include the five evaluation actions in v1 or defer them explicitly to a post-launch milestone.
5. **Commercial plans:** plan names, price/currency, trial, limits, overage/hard-cap, grace, refund/cancellation and supported payment countries. Keep configurable until decided.
6. **External vendors:** confirm AI provider(s), email provider, malware scanner and payment provider. Use Stripe only as the current repo candidate until confirmed.
7. **AI data policy:** whether tenant prompts/documents may be sent to selected external AI/embedding vendors, retention expectations, provider training opt-out and data-processing terms.
8. **Data location/markets:** expected customer geography, residency requirements, privacy/legal review and data retention.
9. **Scale assumptions:** target tenants/users, active sessions, largest tenant, document/vector volume and monthly AI use for 12/24 months.
10. **Reliability targets:** availability SLO, RPO/RTO, maintenance windows and support/on-call expectations.
11. **Production data migration:** whether the original SQL Server production dataset must be migrated into Cloudflare D1 for launch, and who can authorize access/export.
12. **Production go-live:** separate approval after staging acceptance; never infer this from approval of the charter.

---

## 16. Current authoritative project artifacts to read alongside this charter

Resolve exact file locations from the active workspace; paths below reflect the reported layout. During §19 cleanup, these sources must be reconciled into one canonical documentation set. Keep one current copy of each required artifact; do not leave multiple competing `FINAL`, `(1)`, `(2)`, timestamped or root-level duplicates. Historical evidence may be retained inside the single verified backup or a clearly labelled evidence archive only when it is needed for audit, parity or recovery.

- `docs/engineering/enterprise-scalability-plan/revision-4/cloudflare-migration/TASKTUNE-RC-FINAL-CONSISTENCY-REPORT.md` — latest traceability/hash reconciliation.
- `docs/engineering/enterprise-scalability-plan/revision-4/cloudflare-migration/TASKTUNE-API-PARITY-MASTER-INVENTORY.csv` — latest 235-action source of truth.
- `docs/engineering/enterprise-scalability-plan/revision-4/cloudflare-migration/TASKTUNE-RC-SOURCE-MANIFEST.csv` — 279-file immutable source manifest.
- `docs/engineering/enterprise-scalability-plan/revision-4/cloudflare-migration/TASKTUNE-RC-FREEZE-REPORT.md` and `TASKTUNE-RC-SCOPE-RECONCILIATION.csv` — freeze and dirty-path accounting.
- `docs/engineering/enterprise-scalability-plan/revision-4/cloudflare-migration/TASKTUNE-FINAL-HANDOFF.md` and `../continuation/EXECUTION_LEDGER.md` — latest handoff/history; older entries are historical and may contain superseded counts.
- `docs/engineering/enterprise-scalability-plan/revision-4/cloudflare-migration/TASKTUNE-LOCAL-RELEASE-CANDIDATE.md` — latest local RC classification and open gates.
- `TASKTUNE-GLOBAL-TEST-REPORT.md`, `TASKTUNE-SECURITY-REVIEW.md`, `TASKTUNE-EXTERNAL-DEPENDENCIES.md` — test/security/external readiness.
- `CF-G1-ACCOUNT-DISCOVERY.md` and `CF-G1-FINAL-READINESS.md` — current account/domain uncertainty.
- `CLOUDFLARE-MIGRATION-EXECUTION-PLAN.md` and `ADR-001-cloudflare-native-hosting-artifacts-external-ai.md` — Cloudflare-specific execution plan and accepted hosting decision.
- `TASKTUNE_ENTERPRISE_SCALABILITY_MASTER_PLAN.md`, `MULTI_TENANT_ISOLATION_ARCHITECTURE.md`, `LOAD_AND_STRESS_TESTING_STRATEGY.md`, `IMPLEMENTATION_PHASES_AND_ACCEPTANCE_CRITERIA.md`, `OBSERVABILITY_AND_OPERATIONS_PLAN.md`, and `CENTRALIZED_DEPLOYMENT_AND_RELEASE_STRATEGY.md` — useful prior enterprise planning. These documents are marked planning-only and predate the final Cloudflare migration decisions. Reuse their testing/tenancy/observability principles, but adapt SQL Server/RLS/container-platform instructions to the current Cloudflare/D1 architecture.
- Original `.NET` controllers, DTOs, authorization policies and tests — parity oracle; do not infer API behaviour from the Worker implementation alone.

---

## 17. Current Cloudflare documentation to re-check before execution

These links are a starting reference, not a substitute for rechecking current documentation, account entitlements, exact region/plan limits and prices at execution time:

- Workers Static Assets: https://developers.cloudflare.com/workers/static-assets/
- Workers limits: https://developers.cloudflare.com/workers/platform/limits/
- Workers pricing: https://developers.cloudflare.com/workers/platform/pricing/
- Workers Builds and Git integration: https://developers.cloudflare.com/workers/ci-cd/builds/ and https://developers.cloudflare.com/workers/ci-cd/builds/git-integration/
- D1 limits: https://developers.cloudflare.com/d1/platform/limits/
- D1 pricing: https://developers.cloudflare.com/d1/platform/pricing/
- D1 Time Travel/backups: https://developers.cloudflare.com/d1/reference/time-travel/
- R2 pricing: https://developers.cloudflare.com/r2/pricing/
- R2 presigned URLs: https://developers.cloudflare.com/r2/api/s3/presigned-urls/
- Vectorize limits and filters: https://developers.cloudflare.com/vectorize/platform/limits/ and https://developers.cloudflare.com/vectorize/reference/metadata-filtering/
- Queues limits/retries: https://developers.cloudflare.com/queues/platform/limits/ and https://developers.cloudflare.com/queues/configuration/batching-retries/
- Durable Objects rules: https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/
- Workflows: https://developers.cloudflare.com/workflows/
- OWASP password storage: https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html
- OWASP ASVS: https://owasp.org/www-project-application-security-verification-standard/
- OWASP API Security: https://owasp.org/www-project-api-security/

Pricing is date-sensitive. As of the current documentation snapshot, Cloudflare publishes D1 per-database size/concurrency constraints, Vectorize metadata-index constraints, R2 operation/storage pricing and Workers/Workflows billing dimensions. Recalculate the complete monthly cost from actual tenant and workload assumptions; do not treat Workers' base plan price as the total SaaS cost.

---

## 18. Final acceptance checklist — what “finished” means

TaskTune can be declared **Production Ready** only when every mandatory item below is evidenced on the exact release candidate and accepted:

- [ ] Exactly one canonical working repository remains; the second working copy and duplicate planning/report trees have been reconciled and safely removed.
- [ ] Documentation is pruned to one current source of truth plus only build-, test-, security-, legal- and operations-critical documents.
- [ ] Exactly one complete latest backup remains and has passed an isolated restore test; no selected-file overlay is misrepresented as a full backup.
- [ ] Latest source tree, base commit, manifests, backup and all user changes reconciled.
- [ ] Current API inventory refreshed; all v1 routes implemented or explicitly owner-deferred; 23 current partial gaps closed or formally re-scoped.
- [ ] Platform tenant control plane and tenant lifecycle implemented and authenticated.
- [ ] Onboarding, membership/invitations and role management work end-to-end.
- [ ] Plans/entitlements/usage enforcement work server-side.
- [ ] Billing provider sandbox and webhook lifecycle pass; live billing not enabled without approval.
- [ ] All advertised core product modules work in the frontend and API.
- [ ] EN/AR, RTL/LTR, responsive design and accessibility gates pass.
- [ ] Three-tenant authenticated E2E suite passes with persisted backend assertions.
- [ ] No cross-tenant leakage across API, D1, R2, Vectorize, cache, agents, queues, exports, notifications and logs.
- [ ] Authentication and password hashing benchmark pass in the deployed Workers runtime.
- [ ] Real RAG embeddings evaluated with curated EN↔AR ground truth and zero cross-tenant retrieval leaks.
- [ ] R2/scanner, email, AI and payment sandbox integrations pass real staging tests.
- [ ] All migrations, SQL data mapping and authorized production dataset rehearsal pass.
- [ ] SAST/SCA/license/SBOM/secret/DAST and security review pass; no unresolved Critical/Sev-0 issues.
- [ ] Load, stress, spike, soak, noisy-neighbour and failure-recovery tests pass; safe capacity and SLOs are measured and approved.
- [ ] Backup, full restore, tenant export/delete and RPO/RTO drills pass.
- [ ] Structured logs/traces/metrics/alerts and redaction tests are live.
- [ ] CI runs on the exact candidate; one controlled deployment pipeline and rollback are proven.
- [ ] Cloudflare account, domain, Workers, D1, R2, Vectorize, queues, DO/workflows, secrets and costs are documented and approved.
- [ ] Privacy, Terms, data processing, retention, support, billing and legal/commercial review completed for target markets.
- [ ] Staging Acceptance Report signed.
- [ ] Separate production D1/data migration approval obtained where required.
- [ ] Separate production go-live approval obtained.
- [ ] Production deploy completed and post-deploy real user smoke tests and monitoring pass.

**Until the last production checks pass, the correct label is not Production Ready.** Use precise states such as `LOCAL IMPLEMENTATION`, `LOCAL RC CONDITIONAL`, `STAGING DEPLOYED`, `STAGING ACCEPTED`, `PRODUCTION CANDIDATE`, and `PRODUCTION LIVE`.

---

**North-star rule:** Build TaskTune as a real multi-tenant SaaS that can be operated safely for paying customers. Preserve what is already proven, expose what is still missing, implement the missing product/control-plane work, test as real users and adversaries would, deploy first to isolated Cloudflare staging, and go live only after measured evidence and explicit approvals.


---

## 19. Workspace consolidation, documentation pruning and single-backup policy

**Owner requirement:** TaskTune must be left as one clean, understandable project workspace—not several competing copies, piles of old plans, repeated final reports and many historical backup folders. The owner explicitly requests that unnecessary material be removed and that only the latest verified backup remain.

This is a required engineering work package, not optional cosmetic cleanup. It must be completed safely and evidenced before the workspace is considered clean. The screenshot of the current `E:\TaskTune` Explorer is an initial inventory clue, not a complete filesystem inventory. It visibly shows items including:

- `.planning`, `.pytest_cache`, `.serena`, `.wrangler`, `backups`
- `SAAS_ARCHITECTURE_PLAN`, `SAAS_ARCHITECTURE_PLAN_V2`, `TaskTune_Complete_Plans_and_MD_Files`
- `tasktune-ai` and `tasktune-ai-remediation`
- root-level documents beginning `01_TASKTUNE_PRODUCTION_REMEDIAT...`, `02_CODEX_LOCAL_MASTER_EXECUTION...`, `TASKTUNE_ANTIGRAVITY_FULL_IMPLEM...`, and `TaskTune_Complete_Plans_and_MD_Files...`

The agent must enumerate the actual full names, paths, sizes, timestamps, hashes and Git relationships. Do not rely on the truncated Explorer labels above.

### 19.1 Target end state: one project copy

The intended workspace should be reduced to this logical shape (exact folder names may be adjusted to repository conventions):

```text
E:\TaskTune\
├── tasktune-ai-remediation\       # the only canonical working repository
│   ├── .git\                      # one authoritative Git history/worktree
│   ├── tasktune-frontend\
│   ├── workers\
│   ├── scripts\
│   ├── tests / fixtures / assets\  # only where actually used by the project
│   ├── reference\                  # required read-only .NET/API parity sources, if needed
│   ├── docs\                       # concise, current, authoritative documentation
│   └── ... runtime/build/config files
└── backups\
    └── TaskTune-LATEST\            # exactly one complete, verified recovery snapshot
```

There must not be two editable project clones or two competing source-of-truth branches presented as the active project. The current candidate `E:\TaskTune\tasktune-ai-remediation` is the presumptive canonical repository because the latest RC reports identify it as the working repository. **Verify before selecting it.**

The second `tasktune-ai` directory may contain the original .NET implementation, a separate Git history, uncommitted user work or files still required for parity. It must not be deleted until all unique required code, tests, contracts, assets, commit/history requirements and user changes have been identified and safely consolidated. Keep the .NET reference implementation in a clearly named read-only directory inside the canonical repository if it remains necessary. Never replace the .NET reference with the Worker port or remove the parity oracle before the relevant API actions have been accepted.

If the two repositories contain unique code or histories that cannot be safely consolidated into one repository without loss, stop deletion of the second repository, retain the single verified backup, and report the exact unresolved items. Do not pretend the one-copy target has been achieved.

### 19.2 Documentation policy: remove clutter, preserve what operates the product

The owner wants unnecessary documentation removed. This does **not** mean blindly deleting every Markdown file or every `docs` directory. Some documents are part of a working, secure and legally operable software product.

Keep only one current authoritative copy of each document that is genuinely needed, for example:

- Root `README.md`: what the project is, prerequisites, quick start, build and test commands.
- One master product/engineering charter (this document or its consolidated in-repository version).
- One current execution ledger and one current phase/backlog view; do not create multiple competing ledgers or plans.
- Essential architecture decisions that are still active and not superseded.
- API/OpenAPI contracts, schema/migration instructions and relevant generated contract artifacts used by code/tests/tooling.
- Environment setup with placeholders only (`.env.example`), deployment and rollback runbooks, backup/restore instructions.
- Security/privacy policy and any required licence, notice, data-processing, retention, Terms or compliance material.
- Operational support, monitoring, incident-response and recovery instructions needed to run the deployed service.
- Test instructions and test data provenance where the information is not obvious from executable tests.

Consolidate or remove:

- Superseded `SAAS_ARCHITECTURE_PLAN` / `SAAS_ARCHITECTURE_PLAN_V2` drafts after extracting any still-valid decisions into the master charter or current ADRs.
- Repeated `TaskTune_Complete_Plans_and_MD_Files` collections and their duplicate root-level copies after diffing and extracting unique material.
- Old numbered Codex/Antigravity execution documents and old `FINAL`, `HANDOFF`, `REPORT`, `(1)`, `(2)` or timestamped copies once the latest facts and required audit evidence are in the canonical documents.
- Historical plans and reports that conflict with current Cloudflare architecture or current API inventory counts. Keep only those historical records needed to explain a migration, security decision, data lineage, source parity or release approval; label them historical and place them in one clearly named evidence archive if retaining them is necessary.
- Empty folders and generated documentation copies that are not consumed by build, tests, CI, deployment or required operations.

Do not delete machine-readable contracts, license/NOTICE files, migration files, generated clients/schemas consumed by code, test fixtures, security policies or operational runbooks simply because they are documentation-like. Do not remove documentation shipped by dependencies or package managers as a cleanup shortcut.

The resulting docs structure should have one index and make it obvious which document is authoritative. All superseded content must either be consolidated, retained as a clearly labelled historical evidence item with a reason, or removed after verification. Avoid a large archive that merely recreates the same clutter under another name.

### 19.3 Repository-root cleanup: classify before removal

Audit every root-level directory and file, including the screenshot items. Use these classifications:

- `KEEP_RUNTIME`: required to build, test, run, package, deploy or operate the project.
- `KEEP_REFERENCE`: required .NET source/contracts/tests or other authoritative compatibility material.
- `KEEP_CURRENT_DOC`: one current authoritative product/engineering/operations document.
- `CONSOLIDATE`: unique useful content must first be merged or moved into the canonical repository.
- `REGENERABLE_CACHE`: safe to recreate after checking that it contains no user data or authoritative state.
- `OBSOLETE_DUPLICATE`: verified duplicate/superseded content with no unique required information.
- `UNKNOWN_HOLD`: purpose, ownership or dependencies are unclear; do not delete.

Specific cautions for visible directories:

- `.pytest_cache`: normally regenerable, but remove only after tests are stopped and only if it contains no unique artifacts.
- `.wrangler`: inspect for local D1 persistence, generated bindings, certificates, state and configuration. It may contain local database contents or state; do not delete until all required data has been exported or proven disposable and the application/test process is stopped.
- `.serena`: inspect for user/project configuration, memories, indexes and generated caches. Preserve reusable configuration or user-authored context; remove only proven regenerable indexes/caches.
- `.planning` and `planning`: inspect for current task state, agent instructions and unique decisions. Consolidate active work into the canonical ledger/backlog before removing stale plans.
- `backups`: inventory every backup and archive, compare contents and provenance, identify unique recoverable material, then apply §19.4.
- Both repository directories: compare Git common directories, branches, commits, remotes, dirty paths, untracked/ignored files, LFS/submodules/worktrees and full content inventories. Never use directory timestamps as the authority decision.

### 19.4 One backup only — but it must actually restore the project

The owner wants all older/redundant backup folders removed, leaving only the latest version. Honour this only after producing and verifying one complete recovery point.

The currently reported `E:\TaskTune\backups\rc-freeze-20261229` is a **selected-file overlay over base HEAD**, not a full repository clone. It contains the RC manifest files plus metadata and depends on its documented base commit. It is not automatically sufficient as the sole full-project backup.

Before pruning backups:

1. Inventory every backup folder, ZIP, Git bundle, clone, export and snapshot. Record source path, date, base commit/tree, file count, size, hashes and whether it contains uncommitted/untracked user work.
2. Compare all backups against both repositories and the selected canonical candidate. Identify unique changes, original .NET reference material, database fixtures, local-only config (without exposing secrets), migration files, source assets and generated inputs.
3. Consolidate all required unique material into the canonical repository or the new complete snapshot. Preserve provenance and source commit references.
4. Create one full latest backup at `E:\TaskTune\backups\TaskTune-LATEST\` (or a single equivalent path). It must be independently restorable and include the full canonical project source, required local Git history/branches, tracked and untracked required files, lockfiles, migrations, tests, fixtures, assets, deployment configuration and current documentation. Exclude only reproducible caches and secret values; create a secret/config inventory containing names and locations, never values.
5. Generate a complete path/size/SHA-256 manifest and record the canonical HEAD, branch, worktree status, submodules/LFS state and tool versions.
6. Restore the backup into a brand-new temporary directory that is not nested inside the source or backup. Verify the restored Git state and manifest; install dependencies from lockfiles; run the relevant full local test/build suites and migration/tenant-isolation checks. Do not count a ZIP listing or hash check alone as a restore test.
7. Confirm that the restored candidate can be built and tested without reading from the original source directory. Check for absolute paths or hidden dependencies on `.wrangler`, caches, user profiles or other backups.
8. Only after restore succeeds, remove older backup folders and duplicate backup archives. Leave exactly one latest backup. Keep the backup manifest and restore report inside that backup.

If disk capacity, missing tools, locked files or data uncertainty prevents a complete restore test, keep the older backup(s) needed for safety and report why. The one-backup target is not permission to destroy the only recoverable copy.

### 19.5 Deletion protocol and safety checks

The owner has requested local cleanup, so the agent should carry out verified deletions without repeatedly asking about each obvious duplicate. However, use a two-pass process:

**Pass 1 — dry run (no deletion):**
- Produce `WORKSPACE-CONSOLIDATION-MANIFEST.csv` with every path, size, SHA-256 where relevant, Git status/owner, classification, action (`KEEP`, `MOVE`, `MERGE`, `REGENERATE`, `DELETE_AFTER_BACKUP`, `UNKNOWN_HOLD`), destination, reason and verification command/result.
- Produce a proposed final tree and a list of exact directories/files to be deleted.
- Verify every `MOVE`/`MERGE` destination and compare hashes or semantic content to confirm the intended material arrived.
- Verify the complete backup restore test.

**Pass 2 — execute approved-scope cleanup:**
- Delete only paths explicitly listed as `DELETE_AFTER_BACKUP` in the manifest and whose dependencies have been checked.
- Do not delete `UNKNOWN_HOLD`, any active source/runtime file, unique user change, original reference material not yet consolidated, database/data file, secret, certificate, key, or anything outside the local `E:\TaskTune` workspace.
- Do not use wildcard deletion at the workspace root. Do not use `git clean`, recursive broad globs or scripts that infer deletion from file extensions such as `*.md`.
- After cleanup, rerun Git status, project builds, local regression, migration tests, tenant-isolation tests, frontend tests and link/contract validation. Confirm the single backup still restores and matches the manifest.
- Provide a before/after tree, deleted-path manifest, retained-backup location, restore-test report and list of files intentionally kept because they are runtime-, test-, security-, legal- or reference-critical.

### 19.6 No repeated competing versions

After consolidation:

- Exactly one active project workspace and one canonical branch/worktree are identified.
- Exactly one current API parity inventory, one source manifest for the current candidate, one execution ledger, one current external-dependency register and one current release-status report are authoritative.
- Historical reports may remain only if they carry unique audit evidence and are clearly marked `HISTORICAL — NOT CURRENT`; they must not sit beside current files with ambiguous names or stale counts.
- The master charter is the north-star product scope; the execution ledger records current facts and completed work; the API inventory records route parity; the test index records executable evidence. Each file has one responsibility.
- Do not maintain duplicated files such as `REPORT.md`, `REPORT(1).md`, `REPORT(2).md` as if all are current.

### 19.7 Workspace cleanup exit criteria

This work package is complete only when all are evidenced:

- [ ] One canonical repository selected and named.
- [ ] No unreviewed changes from the former second repository are lost.
- [ ] Required .NET/API parity reference material is retained in the canonical structure.
- [ ] Root-level planning/report clutter is consolidated or verified obsolete.
- [ ] Runtime, build, test, CI, deployment, security, legal and operations documents are preserved where required.
- [ ] Regenerable caches are removed only after their contents and regeneration path are verified.
- [ ] One complete latest backup exists and passes isolated restore plus build/test verification.
- [ ] Older/redundant backups and duplicate project copies are removed only after the restore gate passes.
- [ ] No unexplained deletion, no missing lockfile/migration/test/asset, no loss of Git history required by the project.
- [ ] Before/after workspace tree, cleanup manifest, backup manifest, restore report and post-cleanup test report are recorded.

**Non-negotiable:** a clean workspace is not worth losing source code, user changes, test evidence, production data or the only recoverable backup. The goal is one project, one current documentation set and one verified latest backup—not blind deletion.
