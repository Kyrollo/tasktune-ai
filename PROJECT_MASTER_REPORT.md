# TaskTune — Project Master Report

> **Single Authoritative Engineering, Product, Security, Staging & Governance Report**  
> Consolidates all previous scattered documentation (`docs/`, `task_plan.md`, `findings.md`, `progress.md`, `SETUP_GUIDE.md`, and legacy trackers) into one verified source of truth.

---

## Quick Navigation

- **Executive & Product:** [1. Metadata](#1-cover-page-and-project-metadata) · [2. GitHub Link](#2-verified-github-repository-link) · [3. Executive Summary](#3-executive-summary) · [4–8. Product & Features](#4-product-vision-and-problem-statement)
- **Architecture & Security:** [10–12. Architecture & Stack](#10-system-architecture) · [14–17. FE/BE/Auth/Tenancy](#14-frontend-architecture) · [18–20. DB, Migrations & API](#18-database-and-er-diagram) · [21–26. AI, BYOK, Agents, RAG & Security](#21-ai-provider-architecture)
- **Cloud, Status & Risks:** [27–29. CF & Live Staging](#27-cloudflare-infrastructure) · [30. R1–R15 Status](#30-r1r15-implementation-status) · [31. Test Evidence](#31-test-and-qa-evidence) · [34. Risk Register](#34-risk-register) · [38–44. Roadmaps & Priorities](#38-eu-private-beta-roadmap-r11)
- **Git & Cleanup:** [43. Git Branch Strategy](#43-git-branch-strategy) · [47–50. Cleanup & Backup Evidence](#47-cleanup-summary) · [53. Final Status](#53-final-project-status)
- **Complete Codebase Inventory:** **[54. Complete Repository File Structure & File-by-File Documentation](#54-complete-repository-file-structure--file-by-file-documentation)** ([54.1 Stats](#541-accurate-repository-file-statistics) · [54.2 Tree](#542-complete-hierarchical-directory-tree) · [54.3 Root](#543-root-level-file-inventory) · [54.4 Frontend](#544-area-a--frontend-tasktune-frontend-115-files) · [54.5 Workers](#545-area-b--cloudflare-workers-workers-130-files) · [54.6 Agents](#546-area-c--python-ai-agents-tasktune-agents-84-files) · [54.7 Legacy Backend](#547-area-d--legacy--reference-backend-tasktune-backend-290-files) · [54.8 Scripts](#548-area-e--scripts-tooling--audit-data-scripts-41-files) · [54.9 CI/CD](#549-area-f--github-actions--cicd-github-8-files) · [54.11 Migrations Map](#5411-d1-migration-dependency-map-0001--0019) · [54.12 Module Dependency Map](#5412-module-dependency-map-derived-from-actual-imports) · [54.13 Ignored/Backups](#5413-generated-ignored-backup--sensitive-directories))

---
## 1. Cover Page and Project Metadata

| Field | Verified Value |
|---|---|
| **Project Name** | TaskTune AI (TaskTune SaaS) |
| **Canonical Local Repository** | `E:\TaskTune` |
| **Verified GitHub Repository URL** | `https://github.com/Kyrollo/tasktune-ai` (remote `origin`: `https://github.com/Kyrollo/tasktune-ai.git`) |
| **Default GitHub Branch** | `main` (`304075a` — Merge pull request `#2` from `Kyrollo/dev`) |
| **Active Local Development Branch** | `development` (`248b4fe` — renamed from `feat/saas-v1`; preserves all uncommitted working-tree changes) |
| **Local Permanent Branches** | Exactly 2: `main`, `development` |
| **Preserved Git Tags** | `rc-freeze-20261229-local` (`c3fe673`), `v1.0.0` (`3ad47d2`) |
| **Audit & Consolidation Date** | `2026-12-30` |
| **Current Project Classification** | **LOCAL IMPLEMENTATION (`R1–R8` complete) · LIVE EU STAGING DEPLOYED (`R9`) · STAGING ACCEPTANCE `PARTIAL PASS` (`R10`) · NOT PRIVATE-BETA READY · NOT PRODUCTION READY** |
| **Target Cloudflare Account** | `776f0b633de4beac53f0148f457c14ec` (`es2-feasibility.workers.dev`, Workers Free `$0.00/mo`) |
| **Forbidden Cloudflare Account** | `3aad91176119269f60c7bde41c66045d` (**UNTOUCHED**) |
| **Budget Spent to Date** | **`$0.00`** (strictly free-tier; zero paid upgrades, zero R2/Queues/Vectorize/Workflows) |

---

## 2. Verified GitHub Repository Link

- **HTTPS URL:** `https://github.com/Kyrollo/tasktune-ai`
- **Clone URL (`origin`):** `https://github.com/Kyrollo/tasktune-ai.git`
- **Visibility:** Public (`isPrivate: false`)
- **Description:** `Autonomous Task Orchestration & Workflow Automation`
- **Open Pull Requests:** PR `#3` (`feat: complete production remediation controls and evidence`, head branch `feat/production-remediation`, opened `2026-11-30T20:38:45Z`). Because PR `#3` is open, `origin/feat/production-remediation` was **intentionally NOT deleted**.

---

## 3. Executive Summary

TaskTune is a **multi-tenant SaaS productivity and work-management platform** combining projects, tasks, collaboration, organization hierarchy, knowledge management, and provider-agnostic AI-assisted workflows.

The repository evolved from an earlier **ASP.NET Core `.NET 10` + SQL Server + Python FastAPI/LangGraph** architecture (retained in `tasktune-backend/` and `tasktune-agents/` as reference and agent implementations) into a **Cloudflare Workers + EU D1 + SQLite Durable Objects + React 19/Vite** SaaS platform (`workers/r4-2-gateway/` + `tasktune-frontend/`) engineered to operate at **`$0.00/mo`** under strict multi-tenant security and **BYOK (Bring Your Own Key)** AI economics.

### Snapshot Status

- **Local Engineering (`R1–R8`):** **PASS / COMPLETE** locally with deterministic offline adapters.
- **EU Staging Deployment (`R9`):** **DEPLOYED & PERSISTENT** at `https://tasktune-saas-staging.es2-feasibility.workers.dev` (EU D1 `tasktune-d1-eu-staging`, `91` tables, `12` synthetic tenants, `62` users, `5` encrypted Worker secrets, Turnstile Managed widget).
- **Live Staging Acceptance (`R10`):** **PARTIAL PASS** — live health, security headers, runtime capabilities, tenant isolation, IDOR protection, lifecycle enforcement, workspace switching, disabled billing, platform JWT boundaries, Turnstile fail-closed behavior, D1 quota headroom, and Time Travel backup bookmark all pass. Three external/platform observations remain open: exact Cloudflare platform CPU ms telemetry (`RSK-13`), interactive human browser Turnstile solve, and automated D1 FTS5 logical base-table backup.
- **EU Private Beta (`R11`):** **NOT READY** — blocked on legal entity/GDPR/DPA/subprocessor approval, `tasktune.ai` domain ownership, interactive Platform Admin MFA (`RSK-26`), `O10` Arabic native UX/RAG review, and closing the `R10` items above.
- **Funded Expansion (`R12`), Production (`R13`), Egypt Expansion (`R14`), Scale (`R15`):** **DEFERRED / GATED**.

---

## 4. Product Vision and Problem Statement

### Problem
Small and mid-sized teams juggle disconnected task trackers, knowledge wikis, status reports, and AI chat tools — often exposing company data across poorly isolated tools or incurring unpredictable AI subscription costs.

### Vision
Deliver a **secure, tenant-isolated, EU-first SaaS work operating system** where organizations manage workspaces, projects, tasks, reporting lines, knowledge bases, and provider-agnostic AI workflows with:
- **Zero hidden AI vendor lock-in** (OpenAI-compatible + native provider adapters).
- **Explicit BYOK billing ownership** (Workspace shared keys vs. private personal user keys; zero silent payer switching).
- **Honest data-residency & compliance boundaries** (EU-27 first; global edge compute transparently disclosed).
- **Strict human-in-the-loop governance** for AI actions affecting people, approvals, or external communications.

---

## 5. Product Overview

| Area | Implemented Capability | Current Reality |
|---|---|---|
| **Identity & Multi-Tenancy** | Global identities, `tenant_memberships`, workspace switching, RBAC, sessions, TOTP MFA for tenant users | Implemented & verified live on staging |
| **Tenant Control Plane** | 9-state lifecycle machine, 19-action platform console, onboarding, plans/entitlements | Implemented & verified live (interactive `platform_admins` login/MFA pending `RSK-26`) |
| **Projects & Tasks** | Projects, tasks, subtasks, dependencies, progress updates, comments, bugs, org chart, reporting lines, notifications, dashboards | Implemented & verified |
| **AI Platform** | Provider registry, 9 independent capabilities, probes, OpenAI-compatible & native adapters, Workspace/Personal BYOK AES-256-GCM vault, SSRF/DoH guard | Implemented locally; **platform-managed keys disabled** |
| **AI Agents** | 5 Python LangGraph agents (`tasktune-agents/`) + TS gateway ports (`agents_2_to_5_ts.mjs`) | Implemented & unit/integration tested with mocks |
| **Knowledge Base & RAG** | Collections, chunking, embedding profile metadata, D1 FTS5 lexical search, ACL-before-prompt | Lexical FTS5 live; **semantic vector search disabled** |
| **Billing & Usage** | Internal entitlement profiles (`minimal`/`default`/`max`), partitioned usage meters, `BillingProvider` interface | **`BILLING_PROVIDER=disabled`** (`503 BILLING_DISABLED`) |
| **Attachments & Email** | `ObjectStorageAdapter`, `MalwareScannerAdapter`, `EmailProvider` abstractions | **Disabled at `$0.00`** (`ENABLE_ATTACHMENTS=false`, `EMAIL_PROVIDER=disabled`) |

---

## 6. Target Users and Use Cases

| Persona | Primary Workflows |
|---|---|
| **Platform Admin** | Tenant lifecycle control (suspend, past-due, archive, recover), platform audit logs, plan overrides (currently offline-signed step-up JWT until `RSK-26`) |
| **Tenant / Workspace Admin** | Workspace setup, invitations, RBAC role matrix, Workspace BYOK provider connections, security center, audit logs, usage & GDPR export |
| **Supervisor / Manager** | Project planning, task assignment, progress review, reporting lines, AI-assisted status reports, communication approvals |
| **Employee / Member** | Task execution, subtasks, comments, progress updates, personal BYOK keys (when allowed by tenant policy), knowledge base queries, AI guidance |
| **Executive** | Portfolio dashboards, KPI summaries, generated reports, organizational health overview |

---

## 7. Product Scope and Non-Goals

### In Scope (SaaS v1 Baseline)
- Multi-tenant SaaS core: identity, workspaces, lifecycle, projects, tasks, collaboration, knowledge base (FTS5 lexical), AI registry & BYOK, security center, GDPR export/erasure, Turnstile anti-bot protection.

### Explicitly Deferred / Non-Goals
- **Evaluations module (`D3`):** 5 actions deferred to v1.1 (`POST /api/evaluations`, `GET /api/evaluations/{id}`, `GET /api/evaluations/my`, `GET /api/evaluations/task/{taskid}`, `GET /api/evaluations/user/{userid}`).
- **Legacy HR modules (59 actions, `NOT_APPLICABLE_WITH_EVIDENCE`):** Attendance (8), HRWorkforce (22), Leave (15), Payroll (7), WorkShifts (7) — hidden in SaaS UI and excluded from SaaS v1.
- **Paid cloud services under `$0.00`:** R2 object storage, Queues, Vectorize, Workflows, Workers Paid, live payment processing, live transactional email, platform-managed AI keys.
- **Production claims:** No SLA, no live payment claim, no semantic RAG claim, no Egypt data-residency claim.

---

## 8. Complete Feature Inventory

| Feature | Purpose | Implementation Location | Status | Evidence | Remaining Work |
|---|---|---|---|---|---|
| **Global Identity & Workspace Switching** | One identity across multiple companies | `workers/r4-2-gateway/src/core/control_plane_repo.mjs`, `cf05_auth_service.mjs`, migration `0014` | **Implemented (Live Staging)** | R10.2 live `200`, `x1_identity_isolation.test.mjs` | Public signup Turnstile browser check |
| **Tenant Lifecycle State Machine** | 9 states (`active`, `trial`, `past_due`, `suspended`, `deleted`, etc.) | `workers/r4-2-gateway/src/core/tenant_lifecycle.mjs`, `control_plane_repo.mjs` | **Implemented (Live Staging)** | R10.2 live (`past_due` read `200`/write `403`, `suspended`/`deleted` `401`) | Interactive Platform Admin UI auth (`RSK-26`) |
| **RBAC & Security Center** | Role matrix, user permissions, hash-chained security events | `rbac.mjs`, `p1_identity_repo.mjs`, `p1_routes.mjs` | **Implemented** | `cf04_security_center_sessions.test.mjs`, `tenant_isolation_17_families.test.mjs` | Formal third-party pentest (R13) |
| **Projects & Tasks** | Full CRUD, subtasks, dependencies, comments, progress, bugs | `p1_routes.mjs`, `d1_sql_repo.mjs`, `core_domain_repo.mjs`, `task_workflow_repo.mjs` | **Implemented** | `cf03_core_domain.test.mjs`, `cf04_p0_tasks_collab.test.mjs`, Playwright `J1–J23` | None for v1 core |
| **Notifications & Collaboration** | In-app notifications, mark-all-read, org chart, reporting lines | `p2_collab_repo.mjs`, `organization_repo.mjs` | **Implemented** | `cf04_p2_collab_notifications.test.mjs`, `notification.test.mjs` | Live email channel (R12) |
| **AI Provider Registry & BYOK Vault** | 9 capabilities, probes, OpenAI-compat + native adapters, AES-256-GCM Workspace/Personal vault | `src/core/ai/*`, migrations `0016`–`0017`, `ProviderRegistryPanel.jsx` | **Implemented (Local; Platform Keys OFF)** | `rev4_r1_ai_registry_byok.test.mjs`, F18 isolation | Live vendor smoke with customer BYOK (R11) |
| **SSRF / DNS Rebinding Guard** | Custom base URL protection (`HTTPS`, private IP block, DoH, `redirect: manual`, `2 MiB` cap) | `src/core/ai/egress_guard.mjs`, `tasktune_shared/provider_egress.py` | **Implemented** | `rev4_r1_ai_registry_byok.test.mjs`, `test_provider_egress.py` | Ongoing runtime monitoring |
| **AI Agents (5 specialized agents)** | Chatbot, task guidance, progress tracking, reports, email drafting | `tasktune-agents/agent1..5/`, `workers/r4-2-gateway/src/agents/agents_2_to_5_ts.mjs` | **Implemented (Local/Mock)** | `149/149` Python tests (incl. pure runner & HMAC) | Live LLM evals in beta (R11) |
| **Knowledge Base & D1 FTS5 RAG** | Collections, chunking, embedding profiles, FTS5 lexical search, ACL-before-prompt | `src/core/rag/rag_profiles.mjs`, `cf06_hybrid_rag.mjs`, migration `0018`, `KnowledgeBase.jsx` | **Lexical Live / Semantic Disabled** | `cf06_multilingual_rag_eval.test.mjs`, `fts_canary_hits: 1` live | `O10` Arabic review; EU Vector store (R12) |
| **Turnstile & Abuse Limiter** | Managed widget, server Siteverify, replay cache, SQLite DO rate limiter | `src/core/turnstile.mjs`, `abuse_limiter_do.mjs`, `TurnstileWidget.jsx` | **Implemented (Fail-Closed Live)** | R10.4 missing/invalid → `403` | Live human browser solve (R10/R11) |
| **Tenant Region & GDPR Controls** | `data_region='eu'`, free-tier status, DSAR export, pseudonymized erasure | `src/core/region_and_free_controls.mjs`, migration `0019` | **Implemented (Live Staging)** | R10.2 `GET /api/tenant/region` → `200` | Legal counsel sign-off (`O5`/`O6`) |
| **Billing, Plans & Usage Meters** | `minimal`/`default`/`max` profiles, partitioned meters, `BillingProvider` | `src/core/billing_service.mjs`, `entitlement_engine.mjs`, `vendor_adapters.mjs` | **Disabled (`$0.00`)** | R10.2 `POST /api/billing/checkout-session` → `503 BILLING_DISABLED` | Pricing, KYC, webhook secrets (R12) |
| **Attachments & Malware Scanning** | `ObjectStorageAdapter`, `MalwareScannerAdapter` (EICAR local fake only) | `cf06_integrations.mjs`, `vendor_adapters.mjs` | **Disabled (`$0.00`)** | `ENABLE_ATTACHMENTS=false` → `501 FEATURE_DISABLED_ZERO_COST_PILOT` | R2 EU bucket + private scanner (R12) |
| **Transactional Email Outbox** | `EmailProvider` abstraction, suppression, CRLF guards | `vendor_adapters.mjs`, `cf06_integrations.mjs` | **Disabled (`$0.00`)** | `EMAIL_PROVIDER=disabled` | `tasktune.ai` SPF/DKIM/DMARC + DPA (R11/R12) |
| **Platform Admin Auth & MFA** | `platform_admins` step-up JWT verification | `src/core/platform_auth.mjs`, migration `0014` | **Partial (`RSK-26`)** | R10.2 tenant `403`, no-MFA `403`, valid JWT `200` | Interactive login + TOTP/WebAuthn enrollment |

---

## 9. Functional User Journeys

1. **Workspace Onboarding:** New global identity → Turnstile verification → workspace creation (`POST /api/onboarding/workspaces`) → initial tenant membership (`active`/`trial`) → redirect to dashboard.
2. **Multi-Workspace Switching:** Authenticate (`POST /api/auth/login`) → list memberships (`GET /api/auth/workspaces`) → switch active tenant (`POST /api/auth/switch-workspace`) → new tenant-scoped JWT issued.
3. **Project & Task Delivery:** Create project → create task & subtasks → assign team member → submit progress update → supervisor review → in-app notification → executive report.
4. **BYOK AI Workflow:** Admin configures Workspace provider connection (or user configures Personal key if permitted) → probe capabilities → invoke AI route with explicit credential source → usage attributed in `ai_request_audit_metadata` with zero key exposure.
5. **Knowledge Base Lexical Query:** Admin creates collection with embedding profile → ingests document chunks → FTS5 index updated → user queries `POST /api/knowledge/query` → ACL filtered before prompt construction → honest non-semantic lexical disclosure displayed.
6. **GDPR Self-Service:** User invokes `GET /api/gdpr/me/export` or `POST /api/gdpr/me/erase` (remains available even in `PLATFORM_READ_ONLY` mode).

---

## 10. System Architecture

TaskTune's active SaaS runtime is a **single-bundle edge gateway** (`workers/r4-2-gateway/`) running on Cloudflare Workers Free with static SPA assets (`tasktune-frontend/dist/`), EU-pinned D1 SQLite storage (`tasktune-d1-eu-staging`), and an SQLite-backed Durable Object (`AbuseLimiterDO`).

Legacy/reference components retained in the repository:
- `tasktune-backend/TaskTuneAPI/` — ASP.NET Core `.NET 10` API & SQL Server EF Core stack (prior baseline).
- `tasktune-agents/` — 5 Python FastAPI/LangGraph agents (standalone microservices & shared security/egress libraries).
- `workers/api/`, `workers/es2-feasibility/`, `workers/r4-1-bench/` — earlier Worker exploration and benchmark harnesses.

---

## 11. Architecture Diagram

```mermaid
flowchart TD
    Browser["Browser / React 19 SPA (Vite + Tailwind 4)"]
    CF["Cloudflare Workers Gateway (tasktune-saas-staging / r4-2-gateway)"]
    Auth["Auth, JWT, Session & TenantContext Gate"]
    DO["AbuseLimiterDO (SQLite Durable Object)"]
    Turnstile["Cloudflare Turnstile Siteverify (Managed)"]
    D1["EU D1 Database (tasktune-d1-eu-staging, 91 tables, FTS5)"]
    AI["AI Provider Registry & BYOK AES-256-GCM Vault"]
    Egress["SSRF / DoH Egress Guard (HTTPS, no-redirect, 2 MiB cap)"]
    ExtAI["External AI Providers (OpenAI-compatible / Native BYOK)"]
    Agents["Legacy/Sidecar Python Agents (tasktune-agents, HMAC V4)"]
    Disabled["Disabled at $0: R2, Queues, Vectorize, Workflows, Billing, Email"]

    Browser -->|"HTTPS + SPA CSP"| CF
    CF --> Auth
    Auth --> DO
    Auth --> Turnstile
    Auth --> D1
    CF --> AI
    AI --> Egress --> ExtAI
    CF -.->|"Optional / Reference"| Agents
    CF -.->|"Feature-flagged OFF"| Disabled
```

---

## 12. Technology Stack

| Layer | Technology & Version (Verified from Manifests) | Role |
|---|---|---|
| **Frontend Framework** | React `19.1.0`, React Router DOM `7.13.1`, Vite `6.3.5` | SPA client & routing |
| **Styling & UI** | Tailwind CSS `4.2.1`, `lucide-react` `0.576.0`, `recharts` `3.7.0` | Responsive LTR/RTL UI & charts |
| **HTTP & Export (Frontend)** | `axios` `1.13.6`, `html2canvas` `1.4.1`, `jspdf` `4.2.1` | API client & report export |
| **Edge Runtime** | Cloudflare Workers (Wrangler `4.177.0`, ES modules `.mjs`) | Active SaaS gateway (`r4-2-gateway`) |
| **Database (SaaS)** | Cloudflare D1 (SQLite, `--jurisdiction=eu`, FTS5 virtual table) | Multi-tenant persistence & lexical search |
| **Rate Limiting State** | Cloudflare Durable Objects (`AbuseLimiterDO`, SQLite-backed) | Anti-abuse & lockout state |
| **Anti-Bot** | Cloudflare Turnstile (Managed mode) | Fail-closed public form & auth protection |
| **Cryptography** | Web Crypto API (`PBKDF2-100k`, `AES-256-GCM`, `HMAC-SHA256`, `SHA-256`) | Password hashing, BYOK vault, JWT, HMAC V4 |
| **Legacy/Ref Backend** | ASP.NET Core `.NET 10` (`TaskTune.slnx`), EF Core, SQL Server | Reference backend & migration CLI |
| **AI Agents** | Python `3.12.10`, FastAPI, LangGraph (5 agent modules) | Agentic orchestration & evals |
| **Testing** | Node `v24.19.0` (`node:test`), Vitest `5.1.2`, Testing Library `16.3.3`, Playwright `1.65.1`, pytest | Unit, integration, isolation, E2E |
| **Linting & CI** | ESLint `9.25.0`, GitHub Actions (`.github/workflows/*.yml`), CycloneDX `1.5` SBOMs | Quality, license & vulnerability gates |

---

## 13. Repository Structure and Codebase Map

```text
E:\TaskTune\
├── README.md                          # Concise landing page
├── PROJECT_MASTER_REPORT.md           # This single authoritative report
├── AGENTS.md                          # Repository engineering rules & verification contract
├── LICENSE                            # MIT License
├── .github/                           # CI/CD workflows, Dependabot, PR/issue templates
├── backups/                           # Verified backups & Git bundles (NEVER delete)
│   ├── TaskTune-LATEST/               # Latest full overlay backup
│   ├── TaskTune-PRE-ROOT-MOVE-20261230/
│   └── TaskTune-PRE-CONSOLIDATION-20261230/  # Pre-cleanup Git bundle (22 refs)
├── deploy/                            # Caddy/Docker reference deployment configs
├── load/                              # Load-testing scripts (k6)
├── scripts/                           # Governance, SBOM, parity, isolation, seeding scripts
│   ├── data/                          # Relocated machine-readable CSV/JSON inputs & SBOMs
│   └── tests/                         # Python governance & migration regression tests
├── tasktune-agents/                   # 5 Python FastAPI/LangGraph agents + shared security libs
├── tasktune-backend/                  # Reference .NET 10 API + SQL Server scripts/migrations
├── tasktune-frontend/                 # React 19 + Vite SPA + Vitest + Playwright E2E
└── workers/
    ├── api/                           # Early D1 migrations 0001–0004 & prototype Worker
    ├── es2-feasibility/               # Feasibility probes & Python-worker experiment
    ├── r4-1-bench/                    # Auth & agent benchmarking Worker
    └── r4-2-gateway/                  # ACTIVE SaaS Gateway Worker + migrations 0005–0019
        ├── src/                       # Router, p1_routes, core/, ai/, rag/, agents/
        ├── migrations/                # SQL migrations 0005–0019
        ├── tests/                     # 30+ unit, integration, isolation & seeder test files
        ├── wrangler.toml              # Base config (untouched)
        ├── wrangler.saas.template.toml # Verified $0 Free-tier template
        └── wrangler.staging.toml      # Gitignored live EU staging config (preserved)
```

---

## 14. Frontend Architecture

`tasktune-frontend/src/pages/` contains **35 page modules** organized by role/area:
- **Public & Auth:** `Landing.jsx`, `auth/Login.jsx`, `auth/SignUp.jsx`, `auth/ForgotPassword.jsx`, `auth/AcceptInvitation.jsx`, `onboarding/WorkspaceOnboarding.jsx`.
- **Core Work Management:** `core/Projects.jsx`, `core/ProjectDetails.jsx`, `core/TasksManagement.jsx`, `employee/Dashboard.jsx`, `employee/TaskDetails.jsx`, `employee/SubmitProgress.jsx`, `supervisor/Dashboard.jsx`, `supervisor/TaskReview.jsx`, `executive/Dashboard.jsx`, `executive/Reports.jsx`.
- **Admin & SaaS Control Plane:** `admin/AIControlPanel.jsx`, `admin/AuditLogs.jsx`, `admin/PlatformConsole.jsx`, `admin/RoleMatrix.jsx`, `admin/SecurityCenter.jsx`, `admin/UsageAndBilling.jsx`, `admin/UsersManagement.jsx`.
- **Shared Collaboration & Knowledge:** `shared/KnowledgeBase.jsx`, `shared/Notifications.jsx`, `shared/OrgChart.jsx`, `shared/Settings.jsx`, `shared/EmployeeProfile.jsx`.
- **Deferred / Legacy Views (hidden/gated in SaaS v1):** `employee/MyEvaluations.jsx` (v1.1), `hr/Dashboard.jsx`, `hr/CommunicationCenter.jsx`, `shared/AttendanceCenter.jsx`, `shared/HRWorkforceCenter.jsx`, `shared/LeaveCenter.jsx`, `shared/PayrollCenter.jsx`, `shared/PayrollCenter.jsx`.

Key Rev 4 components: `components/TurnstileWidget.jsx`, `components/ai/ProviderRegistryPanel.jsx`, `services/aiRegistryService.js`, `public/_headers` (strict CSP including `challenges.cloudflare.com`).

---

## 15. Backend and Gateway Architecture

The active gateway entry is `workers/r4-2-gateway/src/index.mjs` → `router.mjs`:
- **Security headers & correlation:** Applies API CSP (`default-src 'none'; frame-ancestors 'none'`), HSTS, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `traceparent`.
- **Global guards:** `PLATFORM_READ_ONLY` (always leaves health, logout, GDPR export, GDPR erasure open), bounded JSON/body readers, tenant rate limiting, Turnstile verification on public/auth flows.
- **Modular route dispatch:**
  - `cf05_auth_service.mjs` — persistent auth, sessions, MFA, invitations, workspace switching.
  - `control_plane_repo.mjs` — `/api/platform/*` control plane & onboarding.
  - `p1_routes.mjs` — core domain routes (projects, tasks, users, RBAC, knowledge, AI, reports, audit, security, billing, GDPR).
  - `core/ai/provider_registry_service.mjs` — `/api/ai/registry/*`.
  - `core/rag/rag_profiles.mjs` — embedding profiles & `/api/knowledge/fts5/rebuild`.
  - `core/region_and_free_controls.mjs` — region config, free-tier status, GDPR self-service.
  - `core/billing_service.mjs` — `/api/billing/*` (disabled default `503`).

---

## 16. Authentication and Authorization

```mermaid
sequenceDiagram
    participant U as User Browser
    participant G as Gateway Worker
    participant T as Turnstile Siteverify
    participant DO as AbuseLimiterDO
    participant DB as EU D1 Database

    U->>G: POST /api/auth/login (email, password, turnstileToken)
    G->>DO: Check lockout / rate limit
    opt Risk-based or public form
        G->>T: Verify token (single-use, action, hostname)
        T-->>G: success / fail-closed 403
    end
    G->>DB: Fetch user / identity + tenant_lifecycle
    G->>G: PBKDF2-100k verify + check lifecycle != suspended/deleted
    G->>DB: Rotate session (revoke prior single session)
    G-->>U: 200 JWT (companyId, userId, role, sessionId)
```

- **Password hashing:** Web Crypto `PBKDF2-100k` (never weakened; paired with 12+ char policy, DO lockout, Turnstile, optional `PASSWORD_PEPPER`).
- **Session revocation:** Single-session rotation verified live on staging (`401 SESSION_REVOKED`).
- **Tenant MFA:** TOTP MFA (`totp_mfa.mjs`) supported for tenant users.
- **Platform Admin auth (`RSK-26`):** `resolvePlatformContextFromBearer()` strictly requires signed `scope=platform_admin` + `mfaVerified=true` + `<=15min` step-up JWT. Interactive `platform_admins` login/MFA enrollment routes do **not** exist yet.

---

## 17. Multi-Tenant and Workspace Architecture

- **Strict isolation:** Every tenant-scoped query enforces `company_id = tenant.companyId`. Spoofed `?companyId=9002`, `x-company-id: 9002`, and body `companyId` mismatches are ignored/rejected (`403`).
- **Global identity (`D2`):** One row in `identities` maps to multiple companies via `tenant_memberships`, enabling workspace switching (`GET /api/auth/workspaces`, `POST /api/auth/switch-workspace`).
- **Tenant lifecycle:** 9 states enforced centrally — `past_due` allows reads (`200`) and blocks writes (`403 TENANT_PAST_DUE`); `suspended` and `deleted` block login (`401`).
- **Region & portability:** `tenant_region_config` pins `data_region = 'eu'`; unprovisioned regions (such as `eg`) fail closed.

---

## 18. Database and ER Diagram

EU D1 (`tasktune-d1-eu-staging`) holds **91 tables** across migrations `0001`–`0019` (size ~`1.07 MB` with synthetic seed data).

```mermaid
erDiagram
    IDENTITIES ||--o{ TENANT_MEMBERSHIPS : joins
    COMPANIES ||--o{ TENANT_MEMBERSHIPS : has
    COMPANIES ||--|| TENANT_LIFECYCLE : governs
    COMPANIES ||--|| TENANT_REGION_CONFIG : pins
    COMPANIES ||--o{ USERS : scopes
    COMPANIES ||--o{ PROJECTS : owns
    PROJECTS ||--o{ TASKS : contains
    TASKS ||--o{ SUBTASKS : breaks_down
    TASKS ||--o{ TASK_COMMENTS : discusses
    COMPANIES ||--o{ AI_PROVIDER_CONNECTIONS : stores_byok
    USERS ||--o{ AI_PROVIDER_CONNECTIONS : personal_byok
    COMPANIES ||--o{ KNOWLEDGE_COLLECTIONS : organizes
    KNOWLEDGE_COLLECTIONS ||--|| KNOWLEDGE_COLLECTION_PROFILES : configures
    KNOWLEDGE_COLLECTIONS ||--o{ KNOWLEDGE_CHUNKS : chunks
    KNOWLEDGE_CHUNKS ||--|| KNOWLEDGE_CHUNKS_FTS : indexes_fts5
```

- **Dev/Test DB:** Legacy DB is **dev/test ONLY** — never copied to staging or production.
- **EU Staging DB:** Fresh `--jurisdiction=eu` D1 (`tasktune-d1-eu-staging`), seeded strictly with 12 synthetic `example.invalid` tenants.
- **Production DB (R13):** Must be a **clean-room empty EU D1 database** provisioned separately.

---

## 19. Migration Inventory

| # | Location | File | Core Tables Added |
|---|---|---|---|
| `0001` | `workers/api/migrations/` | `0001_initial_d1_schema.sql` | `companies`, `users`, `refresh_tokens`, `projects`, `tasks`, `task_comments`, `ai_configurations`, `outbox_events`, `audit_logs`, `sequences` |
| `0002` | `workers/api/migrations/` | `0002_schema_migrations_and_tracking.sql` | `schema_migrations` |
| `0003` | `workers/api/migrations/` | `0003_subtasks_and_conversations.sql` | `subtasks`, `ai_conversations`, `ai_messages` |
| `0004` | `workers/api/migrations/` | `0004_knowledge_rag_and_quotas.sql` | `knowledge_collections`, `knowledge_chunks`, `tenant_quotas` |
| `0005` | `workers/r4-2-gateway/migrations/` | `0005_p1_schema_parity.sql` | P1 parity column/index updates |
| `0006` | `workers/r4-2-gateway/migrations/` | `0006_wave2_schema_foundation.sql` | `departments`, `positions`, `user_org_assignments`, `bugs`, `task_dependencies`, `notifications`, `settings`, `role_permissions`, `user_permissions`, `security_*`, `user_invitations`, `knowledge_access_grants`, `reports`, `communications*` |
| `0007` | `workers/r4-2-gateway/migrations/` | `0007_daily_request_usage.sql` | `daily_request_usage` |
| `0008` | `workers/r4-2-gateway/migrations/` | `0008_task_creators.sql` | `task_creators` |
| `0009` | `workers/r4-2-gateway/migrations/` | `0009_user_settings.sql` | `user_settings` |
| `0010` | `workers/r4-2-gateway/migrations/` | `0010_core_domain_parity.sql` | `employee_reporting_lines`, `task_dependency_ids` |
| `0011` | `workers/r4-2-gateway/migrations/` | `0011_task_progress_and_guidance.sql` | `task_progress_updates`, `task_ai_artifacts` |
| `0012` | `workers/r4-2-gateway/migrations/` | `0012_cf05_auth_sessions_mfa_tokens.sql` | `user_sessions`, `user_mfa_settings`, `account_security_tokens`, `auth_lockout_state` |
| `0013` | `workers/r4-2-gateway/migrations/` | `0013_cf06_billing_quota_files_jobs.sql` | `subscription_plans`, `tenant_subscriptions`, `daily_ai_token_usage`, `ai_quota_reservations`, `ai_usage_ledger`, `task_attachments`, `async_jobs`, `billing_invoices`, `email_delivery_log` |
| `0014` | `workers/r4-2-gateway/migrations/` | `0014_saas_identity_control_plane.sql` | `identities`, `tenant_memberships`, `tenant_lifecycle`, `onboarding_states`, `plan_features` (fixed compound SELECT for CF D1), `tenant_entitlement_overrides`, `tenant_exports`, `platform_admins`, `platform_audit_logs`, `subscription_events`, `workspace_provisioning_idempotency` |
| `0015` | `workers/r4-2-gateway/migrations/` | `0015_billing_webhooks_and_entitlement_meters.sql` | `billing_customers`, `billing_checkout_sessions`, `billing_webhook_events`, `billing_refunds`, `billing_invoice_extras`, `tenant_subscription_billing_meta`, `tenant_usage_counters` |
| `0016` | `workers/r4-2-gateway/migrations/` | `0016_ai_provider_registry_and_byok_vault.sql` | `ai_provider_catalog`, `ai_model_catalog`, `ai_tenant_policy`, `ai_provider_connections`, `ai_user_preferences`, `ai_capability_bindings`, `ai_capability_probe_results` |
| `0017` | `workers/r4-2-gateway/migrations/` | `0017_ai_usage_attribution_and_egress_audit.sql` | `ai_request_audit_metadata`, `ai_egress_audit_events` |
| `0018` | `workers/r4-2-gateway/migrations/` | `0018_rag_embedding_profiles_and_fts5.sql` | `knowledge_collection_profiles`, `knowledge_chunks_fts` (FTS5 virtual table) |
| `0019` | `workers/r4-2-gateway/migrations/` | `0019_tenant_regions_quotas_and_gdpr.sql` | `tenant_region_config`, `tenant_daily_d1_usage`, `gdpr_user_requests` |

---

## 20. API and Route Inventory

### Reconciliation of Previously Probed `404` Paths

| Probed Path | Status | Actual Canonical Route / Explanation |
|---|---|---|
| `/api/ai/providers` | Implemented under another path | `/api/ai/registry/catalog` & `/api/ai/registry/connections` |
| `/api/ai-providers/catalog` | Implemented under another path | `/api/ai/registry/catalog` |
| `/api/kb/search` | Implemented under another path | `/api/knowledge/query` (plus global `/api/search`) |
| `/api/rag/search` | Implemented under another path | `/api/knowledge/query` |
| `/api/knowledge/search` | Implemented under another path | `/api/knowledge/query` |
| `/api/attachments` | Intentionally disabled / path mismatch | `POST /api/attachments` & `/api/tasks/:id/attachments` return `501 FEATURE_DISABLED_ZERO_COST_PILOT`; `GET /api/attachments` falls through `protectedPrefixes` to `404` |
| `/api/files` | Not a canonical route | Attachments use `/api/tasks/:id/attachments` when enabled in R12 |

### Canonical Route Groups (`workers/r4-2-gateway/src/`)

| Group | Method & Route | Auth / Scope | Handler File |
|---|---|---|---|
| **Health & Capabilities** | `GET /api/health`, `/api/health/live`, `/api/health/ready`, `/api/runtime/capabilities`, `/api/auth/policy-status` | Public | `router.mjs` |
| **Public Forms** | `POST /api/public/contact` | Turnstile + DO rate limit | `router.mjs` |
| **Auth & Sessions** | `POST /api/auth/login`, `/register`, `/logout`, `/refresh-token`, `/forgot-password`, `/reset-password`; `GET/DELETE /api/auth/sessions`; `GET/POST /api/auth/mfa/*` | Public / Bearer | `cf05_auth_service.mjs`, `router.mjs` |
| **Workspaces** | `GET /api/auth/workspaces`, `POST /api/auth/switch-workspace`, `GET /api/onboarding/plans`, `POST /api/onboarding/workspaces`, `GET/PUT /api/onboarding/state` | Bearer (identity / tenant) | `p1_routes.mjs`, `control_plane_repo.mjs` |
| **Platform Control Plane** | `/api/platform/tenants*`, `/api/platform/plans`, `/api/platform/audit-logs` | `PlatformContext` (`mfaVerified=true`, step-up) | `control_plane_repo.mjs` |
| **Companies & Org** | `GET/PUT /api/companies/current`, `/api/departments`, `/api/positions`, `/api/org-chart`, `/api/reporting-lines*` | Bearer (tenant) | `p1_routes.mjs` |
| **Projects & Tasks** | `/api/projects*`, `/api/tasks*`, `/api/tasks/:id/comments`, `/api/tasks/:id/subtasks`, `/api/tasks/ai-recommendation`, `/api/bugs*` | Bearer (tenant) | `p1_routes.mjs`, `router.mjs` |
| **AI Registry & BYOK** | `/api/ai/registry/catalog`, `/policy`, `/preferences/me`, `/connections`, `/connections/workspace`, `/connections/personal`, `/invoke`, `/usage-attribution`; `/api/ai/models*`, `/config`, `/logs`, `/usage-by-key` | Bearer (tenant / personal key owner) | `provider_registry_service.mjs`, `p1_routes.mjs` |
| **Knowledge & RAG** | `/api/knowledge/collections*`, `/api/knowledge/assignees`, `/api/knowledge/query`, `/api/knowledge/fts5/rebuild`, `/api/search` | Bearer (tenant + ACL) | `p1_routes.mjs`, `rag_profiles.mjs` |
| **Billing & Usage** | `/api/billing/plans`, `/summary`, `/customer`, `/checkout-session` (`503`), `/cancel`, `/reactivate`, `/webhooks`; `/api/tenant/usage`, `/entitlements` | Bearer / webhook HMAC | `billing_service.mjs`, `p1_routes.mjs` |
| **Region & GDPR** | `GET /api/tenant/region`, `/api/tenant/free-tier-status`, `GET /api/gdpr/me/export`, `POST /api/gdpr/me/erase`, `/api/tenant-export/*` | Bearer (stays open in `PLATFORM_READ_ONLY`) | `region_and_free_controls.mjs`, `p1_routes.mjs` |
| **Security & Audit** | `/api/security/overview`, `/events`, `/blocks`, `/verify-chain`, `/tenant-sessions`, `/roles`, `/hmac-verify`; `/api/audit-logs*` | Bearer (admin) / HMAC V4 | `p1_routes.mjs`, `router.mjs` |
| **Users & Invitations** | `/api/users*`, `/api/users/assignable`, `/api/users/invitations*`, `/api/role-permissions*`, `/api/user-permissions*` | Bearer (admin) / invite token | `p1_routes.mjs`, `router.mjs` |
| **Comms, Reports & Jobs** | `/api/communications*`, `/api/reports*`, `/api/notifications*`, `/api/chatbot/threads`, `/api/jobs/dead-letter*`, `/api/internal/*` | Bearer / internal callback HMAC | `p1_routes.mjs`, `router.mjs` |

---

## 21. AI Provider Architecture

- **Provider-agnostic registry** (`src/core/ai/capabilities.mjs`, `provider_adapters.mjs`, `provider_registry_service.mjs`).
- **9 independent capabilities** with active probe validation before binding.
- **Adapters:** OpenAI-compatible HTTP adapter + native provider adapters.
- **Resilience:** Bounded retries, explicit timeouts, circuit breakers, normalized errors, zero silent failover or cross-source payer switching.

---

## 22. BYOK and Secret Management

- **Model:** **BYOK-only** initial operating model (`platformAiKeysEnabled: false`).
- **Workspace BYOK vs. Personal BYOK:** Stored in `ai_provider_connections` encrypted via `AES-256-GCM` with AAD binding (`byok_vault.mjs`). **Workspace admins CANNOT read, export, or use personal user keys.**
- **Explicit precedence:** User preference / tenant policy determines the exact credential source and billing owner; zero silent fallback across payer boundaries.
- **Local secrets:** Staging Worker secrets live in Cloudflare encrypted secrets (`BYOK_MASTER_KEY`, `HMAC_KEYRING_JSON`, `JWT_SECRET`, `MFA_ENC_KEY`, `TURNSTILE_SECRET_KEY`). Local seeder credentials reside strictly in gitignored `.local-staging-secrets/` protected with explicit allowlist Windows ACLs.

---

## 23. AI Agents Architecture

Located in `tasktune-agents/` (protected by `X-TaskTune-Service-Key` via `agent_security.py` and shared `tasktune_shared/` prompt/egress guards):

| Agent | Path | Purpose | Key Integration |
|---|---|---|---|
| **Agent 1 — Chatbot** | `agent1_chatbot/` | Conversational assistant with grounded context | `nodes.py` (protected SHA-256), `graph.py`, `server.py` |
| **Agent 2 — Task Guidance** | `agent2_task_guidance/` | Step-by-step task execution recommendations | `prompts.py`, `nodes.py`, `graph.py`, TS port `agents_2_to_5_ts.mjs` |
| **Agent 3 — Progress Tracking** | `agent3_progress_tracking/` | Analyze progress updates, risks, blockers | `prompts.py`, `nodes.py`, `graph.py`, TS port |
| **Agent 4 — Report Agent** | `agent4_Report_Agent/` | Executive & project status report generation | `agents/progress_agent.py`, `models/schemas.py`, TS port |
| **Agent 5 — Email Agent** | `agent5_email/` | Draft structured workplace communications (approval-gated) | `nodes.py`, `graph.py`, TS port |

All 5 agents pass `tasktune-agents/tests/` including pure-state runner equivalence, HMAC rotation, SSRF egress, and prompt-injection tests.

---

## 24. Knowledge Base and RAG Pipeline

```mermaid
flowchart LR
    Doc["Source Document"] --> Chunk["Chunking & Metadata"]
    Chunk --> Profile["knowledge_collection_profiles (model, dims, region, chunking)"]
    Profile --> D1["knowledge_chunks (EU D1)"]
    D1 --> FTS["knowledge_chunks_fts (SQLite FTS5 Virtual Table)"]
    Q["User Query"] --> ACL["Live D1 ACL Check (company_id + grants)"]
    ACL --> Match["BM25 Lexical Search (FTS5)"]
    Match --> Ctx["<untrusted_data_*> Prompt Delimiters"]
    Ctx --> Gen["BYOK LLM Response + Non-Semantic Disclosure"]
```

- **Currently Active:** `d1_fts5_lexical` (exact EN/AR baseline `recall@5=1.0`, cross-lingual `0.875`).
- **Currently Disabled:** Semantic vector search (`semanticVectorSearchEnabled: false` — no Vectorize/pgvector under `$0.00`).
- **Limitation:** Pure lexical FTS5 cannot bridge semantic synonyms or cross-lingual Arabic↔English concepts without embeddings; API and UI disclose this explicitly.

---

## 25. Billing, Plans and Usage

- **Internal engineering entitlement profiles:** `minimal` (`101`), `default` (`102`), `max` (`103`) — all `monthly_price_cents = 0` (no invented commercial prices).
- **Partitioned meters:** `tenant_usage_counters`, `daily_request_usage`, `daily_ai_token_usage`, `tenant_daily_d1_usage`.
- **Payment provider status:** `BILLING_PROVIDER=disabled` (`503 BILLING_DISABLED`). Stripe test-mode adapter exists as local-only plugin (`billing_service.mjs`). Zero live keys, zero live webhooks, zero published prices.

---

## 26. Security and Privacy Architecture

- **Auth & Sessions:** `PBKDF2-100k`, single-session rotation, TOTP MFA (tenant users), step-up JWT requirement for platform admins (`RSK-26`).
- **Isolation:** Composite `company_id` enforcement, fail-closed `TenantContext`, 18-family local isolation suite + live R10.2 IDOR checks.
- **Cryptography:** `AES-256-GCM` AAD-bound BYOK vault, `HMAC-SHA256` V4 agent envelopes with nonce replay protection & keyring rotation.
- **Network / AI Safety:** HTTPS-only, `60+` private/metadata IP blocklist, DoH validation, `redirect: "manual"`, `2 MiB` response cap, `<untrusted_data_*>` prompt-injection delimiters.
- **Abuse & Headers:** Cloudflare Turnstile Managed (fail-closed), `AbuseLimiterDO`, strict API/SPA CSP, HSTS, `X-Frame-Options: DENY`, `nosniff`, log redaction in `observability.mjs`.
- **Residency:** D1 & DO pinned to `eu`; global edge compute (Workers/Turnstile/Logs) transparently disclosed pending legal sign-off (`O5`/`O6`).

---

## 27. Cloudflare Infrastructure

- **Canonical Account:** `776f0b633de4beac53f0148f457c14ec` (`es2-feasibility.workers.dev`)
- **Forbidden Account:** `3aad91176119269f60c7bde41c66045d` (untouched)
- **Active Free Staging Resources:** Worker `tasktune-saas-staging`, EU D1 `tasktune-d1-eu-staging`, SQLite DO `AbuseLimiterDO`, Turnstile `tasktune-staging-managed`.
- **Legacy Probe Resources (Untouched):** `tasktune-es2-api-probe`, `tasktune-es2-python-agent-probe`, `tasktune-r4-1-bench`, `tasktune-r4-2-gateway`, D1 `tasktune-es2-test` (`56aa4dbe-48ec-4fc7-9868-b88de2a4419a`).

---

## 28. Development and Deployment Environments

| Environment | Purpose | Database | External Providers | Status |
|---|---|---|---|---|
| **Local / CI** | Development, unit, integration, Playwright E2E | Disposable SQLite (`LocalD1ContractAdapter`) | Deterministic offline fakes | Active (`$0.00`) |
| **EU Staging** | Persistent synthetic acceptance testing | `tasktune-d1-eu-staging` (`eu`, 12 synthetic tenants) | Disabled (except live Turnstile Managed) | Deployed (`$0.00`) |
| **Production** | Future real customer workloads | Clean-room empty EU D1 (NOT created) | Approved vendors only | Not Started (R13) |

---

## 29. Live Staging Inventory

- **URL:** `https://tasktune-saas-staging.es2-feasibility.workers.dev`
- **Active Version:** `f51838ad-37ac-49f0-aada-cfe57140c34b` (rollback target: `9e477285-97a2-4dba-8d53-15be35b72758`)
- **EU D1:** `tasktune-d1-eu-staging` · UUID: `f689dc34-5b7f-4692-a01e-c17ae0508de9` · Region: `eu` (`EEUR`/`ARN`) · `91` tables · `1,073,152` bytes
- **Time Travel Bookmark:** `00000003-00000016-00005151-01350b3339251f1c8f20ccdc54396c2f`
- **Durable Object:** `AbuseLimiterDO` (SQLite-backed)
- **Turnstile Widget:** `tasktune-staging-managed` (Managed, Free; public sitekey `0x4AAAAAAHJJrudsTE2BMk3Q`)
- **Synthetic Data:** `TT-EU-TEST-01` .. `TT-EU-TEST-12` (`12` companies, `9` lifecycle states, `62` users, `fts_canary_hits: 1`)
- **Worker Secrets (names only):** `BYOK_MASTER_KEY`, `HMAC_KEYRING_JSON`, `JWT_SECRET`, `MFA_ENC_KEY`, `TURNSTILE_SECRET_KEY`
- **Staging Config:** `workers/r4-2-gateway/wrangler.staging.toml` (gitignored, preserved)

---

## 30. R1–R15 Implementation Status

| Phase | Scope | Status | Key Evidence / Notes |
|---|---|---|---|
| **R1** | AI Provider Registry, BYOK Vault, SSRF Guard (`0016`–`0017`) | **DONE** | Verified locally (`rev4_r1_ai_registry_byok.test.mjs`) |
| **R2** | RAG Embedding Profiles & D1 FTS5 Lexical (`0018`) | **DONE** | Lexical active; semantic OFF; `O10` Arabic review pending |
| **R3** | Turnstile Managed + `AbuseLimiterDO` + CSP | **DONE** | Fail-closed verified live on staging |
| **R4** | Tenant Region (`eu`), Quotas, Bounded Outbox, GDPR (`0019`) | **DONE** | Verified locally & live `/api/tenant/region` |
| **R5** | Vendor-Neutral Disabled Defaults (`$0.00`) | **DONE** | Billing, email, attachments, semantic search OFF |
| **R6** | Frontend Rev 4 Alignment & RTL Polish | **DONE** | Vitest `29/29`, Playwright `33/33`, ESLint `0` |
| **R7** | 18-Family Isolation, Recovery Drill, Supply Chain | **DONE** | `99/99` Worker tests, `55/55` D1 lint, `0` blocking vulns |
| **R8** | Free-Tier Template & Offline Bundle | **DONE** | `verify_rev4_free_template.py` `PASS`, `103.31 KiB` gzip |
| **R9** | EU Staging Provisioning (`$0.00`) | **PASS** | Worker, EU D1, DO, Turnstile, 12 synthetic tenants, 5 secrets |
| **R10** | Live Staging Acceptance | **PARTIAL** | Open: CF CPU ms telemetry (`RSK-13`), human Turnstile solve, automated FTS5 backup |
| **R11** | EU-27 Private Beta Readiness | **BLOCKED** | Legal/GDPR/DPA, `tasktune.ai`, `RSK-26` interactive MFA, `O10` Arabic review |
| **R12** | Funded Paid Capabilities (R2, Email, Billing, Vector) | **DEFERRED** | Requires budget lift (`O2`) & commercial approval (`O3`) |
| **R13** | Clean-Room Production Go-Live | **NOT STARTED** | Requires R11/R12, empty prod EU D1, pentest, Go-Live sign-off |
| **R14** | Egypt Market Expansion (PDPL, EGP, AR-EG) | **DEFERRED** | Do not assume D1 provides Egyptian data residency |
| **R15** | Long-Term Scale (Sharding / EU Postgres / SOC 2) | **DEFERRED** | Triggered by D1 write/size limits or enterprise customer demand |

---

## 31. Test and QA Evidence

### Historical Baseline Summary (`Runs 1–9`, `2026-12-29` to `2026-12-30`)
- Workers (`node --test`): `99/99 PASS`
- Migrations (`test_r4_migrations.py`): `26/26 PASS`
- Python full suite (`scripts/tests/` + `tasktune-agents/tests/`): `149/149 PASS`
- Wave 2 verifier (`verify_r4_wave2.py`): `79/79 PASS`
- D1 isolation static lint (`verify_d1_tenant_isolation.py`): `55/55 PASS`
- API parity (`verify_api_parity_inventory.py`): `235/235 PASS` (`155` verified / `0` partial / `16` ext / `5` post-RC / `59` N/A)
- Frontend Vitest: `29/29 PASS` · ESLint: `0` errors · Vite build: `PASS` (`2702` modules)
- Playwright E2E (local Chromium): `33/33 PASS` (`10` RC + `23` J1–J23)
- Supply chain: `0` npm High/Critical; `0` blocking Python vulns (`8` waived `orjson==3.13.0`, expires `2027-03-31`); `0` license violations; `SECRET_HITS=0`.

### Post-Cleanup Re-Verification (`2026-12-30`, Executed After Documentation Consolidation & Branch Restructuring)
See **Final Verification Output** in the session delivery summary for exact exit codes and counts re-run directly on `development` (`248b4fe`).

---

## 32. Release and Deployment History

| Date (UTC) | Event | Version / Commit | Notes |
|---|---|---|---|
| `2026-11-30` | PR `#2` merged to `main` | `304075a` | Last baseline merged on `main` |
| `2026-12-29` | Local RC Freeze | `c3fe673` (`rc-freeze-20261229-local`) | Frozen baseline before SaaS v1 phases |
| `2026-12-30` | Rev 4 owner decisions | `248b4fe` | HEAD of `development` (renamed from `feat/saas-v1`) |
| `2026-12-30T09:12Z` | Initial staging upload | `9e477285-97a2-4dba-8d53-15be35b72758` | Rollback target |
| `2026-12-30T09:12Z` | 5th secret applied (active) | `f51838ad-37ac-49f0-aada-cfe57140c34b` | Current persistent staging version |

---

## 33. Known Bugs and API Gaps

1. **Missing `GET /api/attachments` in `protectedPrefixes`:** Returns `404` instead of `501` when `ENABLE_ATTACHMENTS=false` (documenting here; safe to keep disabled until R12).
2. **`wrangler d1 export --remote` rejects FTS5 virtual tables:** Real Cloudflare D1 platform limitation.
3. **`platform_admins` interactive auth/MFA missing (`RSK-26`):** Requires dedicated login/TOTP enrollment routes before R11.
4. **D1 compound `SELECT` limit:** Fixed in `0014` using `INSERT OR IGNORE ... VALUES (...)`.
5. **Wrangler `4.177.0` rejects `redact_query_string`:** Removed from `wrangler.staging.toml`; app-level redaction remains active in `observability.mjs`.

---

## 34. Risk Register

| Risk ID | Description | Severity | Current State | Evidence | Mitigation | Owner | Closure Criteria |
|---|---|---|---|---|---|---|---|
| `RSK-01` | Cross-tenant data leak | **Sev-0** | Active Control (`LOCAL_PASS` + R10.2) | 18-family suite, `55/55` D1 lint, live IDOR checks | Composite `company_id`, fail-closed `TenantContext` | Engineering | Continuous CI + R13 pentest |
| `RSK-02` | `PBKDF2-100k` vs OWASP `600k`/`Argon2id` | High | Controlled | `ADR-004` | 12+ char policy, MFA, Turnstile, DO lockout | Security | Upgrade path if Workers Paid/Argon2 available |
| `RSK-03` | D1 contention & Free limits | High | Measured Local + R10 | `2,059` reads / `1,548` writes (24h) | Indexed queries, per-tenant caps, `TenantRepository` seam | Engineering | Sustained load monitor (R15) |
| `RSK-04` | CF account mismatch (`...14ec` vs `...045d`) | High | Controlled | `...045d` untouched | Locked canonical account ID | Owner | `tasktune.ai` zone resolution (`O1`) |
| `RSK-05` | Mocked tests mistaken for live proof | High | Active Rule | Separate Local vs Live tables | Strict evidence labeling | Engineering | Ongoing |
| `RSK-06` | Prompt injection / silent payer switch | Critical | Mitigated Local | F18, R1 tests | `<untrusted_data_*>`, BYOK-only, explicit source | Engineering | Beta red-team eval (R11) |
| `RSK-07` | Billing webhook spoofing / replay | High | Mitigated / Disabled | `BILLING_PROVIDER=disabled` | HMAC + replay cache + timestamp checks | Engineering | Live webhook test (R12) |
| `RSK-08` | Dev/test DB contaminating staging/prod | High | Controlled | Fresh EU D1 created | Clean-room prod DB rule (`D8`) | Owner/Ops | Verified empty prod D1 (R13) |
| `RSK-09` | EN/AR lexical FTS5 retrieval gap | Med-High | Disclosed | `recall@5=1.0` exact / `0.875` x-lingual | Honest UI/API disclosure | Product / `O10` | Native Arabic review + R12 vector store |
| `RSK-10` | Legal/GDPR/PDPL unreviewed by counsel | High | Open (`R11`) | Drafts archived in Git bundle | 7-point EU Beta gate | Owner + Counsel | Signed entity, Privacy Policy, DPA, SCCs |
| `RSK-11` | 8 waived `orjson==3.13.0` advisories | Medium | Audited (`exp 2027-03-31`) | `check-python-vulns.py` | Tracing disabled in prod; re-audit before expiry | Engineering | Upgrade `orjson` or renew waiver |
| `RSK-13` | Workers Free `10ms` CPU vs `PBKDF2-100k` | **Critical (Blocking)** | **Open (`R10`)** | `6/6` + `3`-conc `200`, `0` `1102` (wall-clock only) | Never weaken hashing | Owner (CF Dashboard) | Exact platform CPU ms inspected |
| `RSK-14` | Free quota exhaustion / non-queue outbox | High | Mitigated Local + R10 | `PLATFORM_READ_ONLY` + caps | Per-tenant `429` caps | Engineering | Workers Paid if needed (R12) |
| `RSK-15` | Accidental cloud billing (R2 card-on-file) | High | Mitigated | `verify_rev4_free_template.py` `PASS` | Excluded from template | Engineering | Budget lift approval (R12) |
| `RSK-16` | Multi-provider AI drift / outage | Med-High | Mitigated Local | 9 capabilities + circuit breaker | Normalized errors, zero silent failover | Engineering | Live beta provider monitoring |
| `RSK-17` | Custom base URL SSRF / DNS rebinding | High | Mitigated Local | `egress_guard.mjs` tests | HTTPS, IP blocklist, DoH, manual redirect | Security | R13 pentest |
| `RSK-18` | Global edge compute vs EU data-at-rest | High | Disclosed | `GET /api/tenant/region` | Pin D1/DO to `eu`, disclose global edge | Legal (`O5`/`O6`) | Legal counsel approval |
| `RSK-19` | BYOK vault compromise / admin peeking | Critical | Mitigated Local | F18 privacy tests | AES-256-GCM AAD, personal/workspace split | Security | R13 pentest |
| `RSK-20` | Jurisdiction lock-in (no Egypt D1) | Med-High | Mitigated | Fails closed for `eg` | Portable repository seam | Architecture | Egypt cell design (R14) |
| `RSK-21` | RAG embedding mismatch | Medium | Mitigated Local | `409 EMBEDDING_PROFILE_MISMATCH` | Per-collection metadata | Engineering | R12 re-index pipeline |
| `RSK-22` | Email deliverability / SPF/DKIM/DMARC | Medium | Disabled | `EMAIL_PROVIDER=disabled` | No live email claimed | Owner (`O1`) | Verified domain & DPA (R11/R12) |
| `RSK-23` | Public malware scanner GDPR leak | High | Mitigated by Deferral | `ENABLE_ATTACHMENTS=false` | Public scanners prohibited | Engineering | Private scanner (R12) |
| `RSK-24` | EU VAT / Egypt Stripe eligibility | High | Disabled | `BILLING_PROVIDER=disabled` | Provider-agnostic interface | Owner (`O3`) | Commercial entity setup (R12/R14) |
| `RSK-25` / `RSK-D1-FTS5-EXPORT` | CF D1 `export` rejects FTS5 virtual tables | Med-High | **Open (`R10`/`R12`)** | Real CF error captured | Time Travel + local rebuild verified | Ops/Engineering | Automated logical base-table export |
| `RSK-26` | `platform_admins` lacks interactive login/MFA | **High** | **Open (`R11`)** | R10.2 offline JWT verified | Strict `mfaVerified=true` step-up check | Engineering | Interactive IdP/TOTP/WebAuthn enrollment |

---

## 35. Technical Debt

- Two historical backend stacks coexist (`workers/r4-2-gateway/` active SaaS vs. `tasktune-backend/` reference `.NET 10` SQL Server).
- Early Worker prototypes (`workers/api/`, `workers/es2-feasibility/`, `workers/r4-1-bench/`) remain in tree (kept for migrations `0001`–`0004` and benchmarks).
- `platform_admins` lacks interactive auth/MFA HTTP routes (`RSK-26`).
- `wrangler d1 export --remote` cannot back up FTS5 tables (`RSK-D1-FTS5-EXPORT`).
- `p1_routes.mjs` (56 KB), `d1_sql_repo.mjs` (56 KB), and `billing_service.mjs` (54 KB) are large and candidates for future modular splitting.

---

## 36. Current Limitations

- Public self-serve login CPU ms not yet read from Cloudflare dashboard (`RSK-13`).
- Turnstile Managed widget not yet interactively solved by a human in a real browser.
- Semantic vector search, live billing, live email, attachments, and platform-managed AI keys are all **disabled**.
- No custom domain (`tasktune.ai` zone absent from canonical Cloudflare account).
- No legal entity, Privacy Policy, DPA, or subprocessor list finalized by counsel.

---

## 37. Security and Compliance Readiness

- **Technical Controls:** Strong local & staging foundation (`RSK-01`, `RSK-17`, `RSK-19`, Turnstile, headers, HMAC V4, AES-256-GCM).
- **Legal/Compliance Readiness:** **NOT READY** for real EU personal data (all 7 EU Beta legal prerequisites remain open under `O5`/`O6`).
- **Supply Chain:** Clean (`0` High/Critical npm, `0` blocking Python, `0` license violations, `0` secret hits). SBOMs live in `scripts/data/`.

---

## 38. EU Private Beta Roadmap (R11)

- **Owner / Legal Tasks:** Entity & tax registration (`O6`), Privacy Policy / DPA / Subprocessor list / retention policy (`O5`), `tasktune.ai` domain ownership (`O1`), CF dashboard CPU telemetry check (`RSK-13`), human Turnstile solve on `/forgot-password`, native Arabic UX/RAG review (`O10`).
- **Engineering Tasks:** Interactive `platform_admins` login + TOTP/WebAuthn MFA (`RSK-26`), automated logical base-table export + FTS5 rebuild script (`RSK-D1-FTS5-EXPORT`), custom-domain CORS/CSP/Turnstile cutover.

---

## 39. Funding-Dependent Capabilities (R12)

Keep **disabled** until owner lifts `$0.00` budget (`O2`) and approves commercial terms (`O3`):
- Attachments + EU R2 bucket + private malware scanner (`ENABLE_ATTACHMENTS=true`).
- Live transactional email with verified DKIM/SPF/DMARC.
- Live billing/subscriptions (Stripe or approved merchant) + VAT/tax compliance.
- Semantic vector search (EU-compatible vector store + re-indexing pipeline).
- Platform-managed AI keys (Hybrid mode with cost caps).
- Workers Paid, Queues, Workflows (if Free limits exceeded).

---

## 40. Production Go-Live Roadmap (R13)

1. Provision separate production Cloudflare account/environment.
2. Create **clean-room empty EU production D1** (never copy dev/test or staging synthetic data).
3. Generate production secrets with rotation schedule & key escrow.
4. Complete independent penetration test & remediation.
5. Obtain legal/GDPR sign-off & publish terms/DPA.
6. Enable automated backups, restore drills, SLO alerts, and rollback runbook.
7. Execute explicit owner Go-Live sign-off.

---

## 41. Egypt Expansion Roadmap (R14)

- Legal review of Egypt PDPL and cross-border transfer obligations.
- Regional hosting evaluation (**do NOT assume Cloudflare D1 provides Egyptian data residency**).
- Local payment provider integration (e.g., Paymob/Kashier) and EGP billing compliance.
- Dedicated Egyptian Arabic UX & RAG evaluation pass (`O10`).

---

## 42. Long-Term Scale and Operations (R15)

Measurable triggers for architectural scaling:
- **D1 DB size > 70% of tier cap** or sustained write contention → shard per tenant or migrate via `PortableTenantRepository` to regional EU PostgreSQL.
- **Daily Free requests/writes > 70%** → upgrade to Workers Paid / Queues.
- **Enterprise compliance demand** → SOC 2 Type II / ISO 27001 readiness, chaos/failover drills, formal error budgets.

```mermaid
flowchart LR
    R1_8["R1-R8 Local Foundation (DONE)"] --> R9["R9 EU Staging (PASS)"]
    R9 --> R10["R10 Acceptance (PARTIAL PASS)"]
    R10 --> R11["R11 EU Private Beta (BLOCKED)"]
    R11 --> R12["R12 Funded Features (DEFERRED)"]
    R11 --> R13["R13 Production (NOT STARTED)"]
    R12 --> R13
    R13 --> R14["R14 Egypt Market (DEFERRED)"]
    R13 --> R15["R15 Scale & SOC2 (DEFERRED)"]
```

---

## 43. Git Branch Strategy

Exactly **two permanent local branches** exist:

```mermaid
gitGraph
    commit id: "304075a (main)"
    branch development
    checkout development
    commit id: "c3fe673 (rc-freeze)"
    commit id: "248b4fe (development HEAD)"
```

| Branch | Purpose | Current SHA | Rules |
|---|---|---|---|
| `main` | Stable / release-qualified baseline (GitHub default) | `304075a` | No ordinary feature dev; merge only after tests, review & release approval; tag releases |
| `development` | Active day-to-day development & integration (currently checked out) | `248b4fe` | All ongoing coding work lands here; renamed cleanly from `feat/saas-v1` with uncommitted work intact |

- **Remote status (`origin`):** `origin/main` matches `main` (`304075a`). Obsolete remote branches (`origin/dev`, `origin/develop`, `origin/feat/p2-ops-load-zap`, `origin/feat/production-remediation`) were **NOT deleted** because `origin/feat/production-remediation` backs **OPEN PR `#3`** and pushing/deleting remote refs requires owner approval. No force-push, no unapproved commits occurred.

---

## 44. Prioritized Next Actions

### P0 — Critical Blockers
- Inspect exact Cloudflare platform CPU ms for `PBKDF2-100k` logins (`RSK-13`) in Workers Observability dashboard before enabling public login.
- Remediate `RSK-D1-FTS5-EXPORT` before any customer data enters D1 (automated base-table export + FTS5 rebuild drill).

### P1 — Required Before EU Private Beta (R11)
- Legal entity, Privacy Policy, DPA, subprocessor list, retention policy (`O5`/`O6`).
- `tasktune.ai` domain ownership (`O1`) & custom-domain cutover.
- Interactive human Managed Turnstile solve on `/forgot-password`.
- Build interactive `platform_admins` login + TOTP/WebAuthn MFA enrollment (`RSK-26`).
- Native Arabic UX & EN/AR FTS5 RAG evaluation review (`O10`).
- Update `protectedPrefixes` for `GET /api/attachments` consistency (optional small fix).

### P2 — Future Commercial & Scale Work (R12–R15)
- Funded capabilities: R2 + malware scanner, transactional email, live billing, semantic vector search, Hybrid platform AI keys, Workers Paid/Queues/Workflows.
- Production clean-room go-live (R13), Egypt expansion (R14), sharding/EU PostgreSQL/SOC 2 (R15).

---

## 45. Local Development Setup

```powershell
# 1. Frontend (React 19 + Vite)
cd E:\TaskTune\tasktune-frontend
npm.cmd ci
npm.cmd run dev

# 2. Python Agents (5 FastAPI/LangGraph services)
cd E:\TaskTune
.\.venv-remediation\Scripts\Activate.ps1
python -m pytest tasktune-agents/tests -q

# 3. SaaS Gateway Worker Tests (offline SQLite D1 adapter)
node --test workers/*/tests/*.test.mjs workers/r4-2-gateway/tests/isolation/*.test.mjs
```

> Legacy `.NET 10` / SQL Server setup lives in `tasktune-backend/` and requires `dotnet user-secrets` (`ConnectionStrings:DefaultConnection`, `JwtSettings:SecretKey`, `AISecrets:EncryptionKey`, `AgentServices:ServiceApiKey`). Never commit secrets or `.env` files.

---

## 46. Useful Commands and Runbooks

```powershell
# Verification suite (offline, safe)
node --test workers/*/tests/*.test.mjs workers/r4-2-gateway/tests/isolation/*.test.mjs
node scripts/seed_eu_staging_12_tenants.mjs --verify-local
.\.venv-remediation\Scripts\python.exe -m pytest scripts/tests/ tasktune-agents/tests/ -q
.\.venv-remediation\Scripts\python.exe scripts/verify_r4_wave2.py
.\.venv-remediation\Scripts\python.exe scripts/verify_d1_tenant_isolation.py
.\.venv-remediation\Scripts\python.exe scripts/verify_api_parity_inventory.py
.\.venv-remediation\Scripts\python.exe scripts/verify_rev4_free_template.py
.\.venv-remediation\Scripts\python.exe scripts/verify_es_governance.py

# Frontend
cd tasktune-frontend
npm.cmd run lint
npx.cmd vitest run
npm.cmd run build

# Staging Rollback (owner authenticated DPAPI wrapper only)
# & $PS -File "$env:LOCALAPPDATA\TaskTune-CF-Auth\Invoke-WranglerWithToken.ps1" rollback 9e477285-97a2-4dba-8d53-15be35b72758 --config workers/r4-2-gateway/wrangler.staging.toml
```

---

## 47. Cleanup Summary

- **Scattered `docs/` tree consolidated:** `418` files (`27.7 MB`) of overlapping plans, ledgers, old completion reports, archived transcripts, drafts, and screenshots were consolidated into this report and deleted from the active tree (100% preserved in Git history & the pre-consolidation bundle).
- **Machine-readable inputs relocated safely:** `8` CSV/JSON files required by tooling, tests, and CI workflows were relocated with verified byte-for-byte SHA-256 hashes into `scripts/data/`, and all script/workflow paths updated.
- **Obsolete root tracking files removed:** `task_plan.md`, `findings.md`, `progress.md`, and outdated `SETUP_GUIDE.md` removed after consolidating their content here and into `README.md`.

---

## 48. Files Removed and Reasons

| Removed Path | Reason | Preserved In |
|---|---|---|
| `docs/` (`418` files, `27.7 MB`, incl. `docs/engineering/`, `docs/commercial/`, `docs/security/`, `docs/operations/`, `docs/archive/`, `docs/assets/`) | Superseded scattered reports, duplicated plans, legacy transcripts, overlapping trackers | Git commit `248b4fe` + `backups/TaskTune-PRE-CONSOLIDATION-20261230/` (8 machine-readable files relocated to `scripts/data/`) |
| `task_plan.md` | Superseded root planning scratchpad | Consolidated here + Git history |
| `findings.md` | Superseded root findings scratchpad | Consolidated here + Git history |
| `progress.md` | Superseded root progress log | Consolidated here + Git history |
| `SETUP_GUIDE.md` | Outdated .NET-only setup guide | Replaced by §45–46 here + concise `README.md` + Git history |

---

## 49. Files Preserved and Reasons

- **Source code:** `workers/`, `tasktune-frontend/`, `tasktune-agents/`, `tasktune-backend/`
- **Migrations & SQL:** `workers/api/migrations/0001..0004`, `workers/r4-2-gateway/migrations/0005..0019`, `tasktune-backend/Script Database/`
- **Tooling & machine-readable data:** `scripts/`, `scripts/data/` (`endpoint-authorization-matrix.csv`, `route-authorization-runtime-coverage.csv`, `TASKTUNE-API-PARITY-MASTER-INVENTORY.csv`, `baseline.json`, `sbom-*.cdx.json`, `candidate-source-manifest.json`)
- **Configuration & secrets:** `.github/`, `.gitignore`, `.gitattributes`, `global.json`, `pytest.ini`, `docker-compose.*.yml`, `.env.production.example`, `AGENTS.md`, `LICENSE`, `workers/r4-2-gateway/wrangler.toml`, `wrangler.saas.template.toml`, gitignored `wrangler.staging.toml`, `.local-staging-secrets/`, `tasktune-agents/.env`
- **Verified backups:** `backups/TaskTune-LATEST/`, `backups/TaskTune-PRE-ROOT-MOVE-20261230/`, `backups/TaskTune-PRE-CONSOLIDATION-20261230/`

---

## 50. Branch Consolidation and Backup Evidence

- **Backup Bundle:** `E:\TaskTune\backups\TaskTune-PRE-CONSOLIDATION-20261230\tasktune-all-refs-20261230.bundle`
- **Bundle Size:** `22,265,792` bytes
- **Verified Refs Archived:** `22` (all 13 pre-consolidation local branches, 6 remote-tracking refs, 2 tags, `HEAD`)
- **Verification:** `git bundle verify` → `is okay` (`The bundle records a complete history.`)
- **Unique Commits Check:** Zero unique commits existed on any deleted local branch; all 11 deleted local branches (`dev`, `develop`, `feat/p2-ops-load-zap`, `feat/production-remediation`, `phase/01-ci-license`..`phase/07-final-validation`) were strictly ancestors of `development` (`248b4fe`).
- **Final Local Branches:**
  - `* development` (`248b4fe`)
  - `  main` (`304075a`)
- **Preserved Tags:** `rc-freeze-20261229-local`, `v1.0.0`
- **Uncommitted Work:** 100% preserved on `development` (zero `git reset`, `git restore`, `git checkout --`, `git clean -xfd`, or `git gc`).

---

## 51. Unverified Facts and Assumptions

- Exact Cloudflare Workers Free platform CPU ms for `PBKDF2-100k` logins is **unverified** (HTTP headers do not expose platform CPU ms; dashboard inspection required).
- Interactive human Managed Turnstile browser solve has **not** been executed.
- Remote GitHub branch cleanup / pushing `development` has **not** been executed (awaiting owner approval; PR `#3` remains open on `origin/feat/production-remediation`).
- Legal/GDPR/PDPL compliance and commercial pricing are **unapproved** pending owner & legal counsel input.

---

## 52. Audit Methodology and Evidence References

- **Direct repository inspection:** `git`, `Get-ChildItem`, `Select-String`, manifest inspection (`package.json`, `wrangler.*.toml`), route extraction from `router.mjs`, `p1_routes.mjs`, `provider_registry_service.mjs`, `rag_profiles.mjs`, `region_and_free_controls.mjs`, `billing_service.mjs`, `control_plane_repo.mjs`.
- **SQL inspection:** Parsed `CREATE (VIRTUAL) TABLE` across all 19 D1 migrations (`0001`–`0019`).
- **Prior verified reports consolidated:** `MASTER-COMPLETION-REPORT.md`, `FINAL-STAGING-ACCEPTANCE-REPORT.md`, `MASTER-REMAINING-BLOCKERS.md`, `RISK-REGISTER.md`, `DECISION-REGISTER.md`, `READINESS-CHECKLIST.md`, `BACKLOG.md`, `TEST-RUN-INDEX.md`.
- **Live staging policy:** Strictly read-only — zero deployments, zero mutations, zero secret exposures.

---

## 53. Final Project Status

| Dimension | Honest Classification |
|---|---|
| **Local Implementation (`R1–R8`)** | **COMPLETE (`PASS`)** |
| **Live EU Staging Deployment (`R9`)** | **DEPLOYED & PERSISTENT (`PASS`)** |
| **Live Staging Acceptance (`R10`)** | **PARTIAL PASS** (3 external/platform items open) |
| **EU Private Beta Readiness (`R11`)** | **NOT READY (`BLOCKED`)** |
| **Production Readiness (`R13`)** | **NOT READY (`NOT STARTED`)** |

---

## 54. Complete Repository File Structure & File-by-File Documentation

> Generated directly from the live `E:\TaskTune` filesystem via read-only Python AST/regex inventory on `2026-12-30`. Excludes generated/ignored internals (`node_modules/`, `.venv-remediation/`, `.git/`, `dist/`, `bin/`, `obj/`, caches) from source-code counts while documenting them separately below.

### 54.1 Accurate Repository File Statistics

| Metric | Count / Value | Notes |
|---|---:|---|
| **Project-owned files scanned** | **`689`** | All non-ignored, non-generated files in `E:\TaskTune` |
| **Total source lines of code (LOC)** | **`134,742`** | Excludes `node_modules`, `.venv-remediation`, `.git`, `dist`, `bin`, `obj`, `backups`, sensitive files |
| **Git-tracked index entries** | `1017` | Includes staged/unstaged deletions of consolidated `docs/` awaiting owner commit |
| **Untracked non-ignored files** | `38` | New Rev 4 implementation, `PROJECT_MASTER_REPORT.md`, `scripts/data/` |
| **Files whose purpose could not be established** | **`0`** | Every scanned file classified by path, extension, and content |

#### By Top-Level Area

| Area | Files | LOC | Classification |
|---|---:|---:|---|
| `tasktune-backend` | `290` | `54,849` | Reference / Legacy `.NET 10` + SQL Server |
| `workers` | `130` | `30,413` | Active SaaS Gateway (`r4-2-gateway`) + prototypes |
| `tasktune-frontend` | `115` | `28,741` | Active React 19 + Vite SPA |
| `tasktune-agents` | `84` | `6,803` | Active 5 Python LangGraph agents + shared guards |
| `scripts` | `41` | `11,612` | Tooling, verifiers, seeders, `scripts/data/` |
| `(root)` | `12` | `1,383` | Manifests, master report, README, configs |
| `.github` | `8` | `527` | CI/CD workflows & templates |
| `deploy` | `8` | `352` | Reference Caddy/Docker deployment configs |
| `load` | `1` | `62` | k6 load testing script |

#### By File Extension / Language

| Extension | Files | LOC |
|---|---:|---:|
| `.cs` | `228` | `39,900` |
| `.mjs` | `99` | `29,202` |
| `.py` | `94` | `10,061` |
| `.jsx` | `57` | `19,824` |
| `.sql` | `52` | `14,610` |
| `.js` | `48` | `2,840` |
| `.json` | `26` | `14,718` |
| `(no ext)` | `16` | `0` |
| `.md` | `13` | `1,572` |
| `.yml` | `10` | `961` |
| `.txt` | `8` | `0` |
| `.toml` | `8` | `249` |
| `.csproj` | `6` | `113` |
| `.example` | `4` | `0` |
| `.template` | `3` | `0` |
| `.csv` | `3` | `0` |
| `.ps1` | `2` | `245` |
| `.svg` | `2` | `0` |
| `.ini` | `1` | `0` |
| `.bat` | `1` | `44` |
| `.caddy` | `1` | `0` |
| `.cjs` | `1` | `96` |
| `.props` | `1` | `0` |
| `.slnx` | `1` | `7` |
| `.http` | `1` | `0` |
| `.pdf` | `1` | `0` |
| `.html` | `1` | `15` |
| `.css` | `1` | `285` |

### 54.2 Complete Hierarchical Directory Tree

```text
E:\TaskTune\
├── .github/
│   ├── ISSUE_TEMPLATE/
│   │   └── feature.yml
│   ├── workflows/
│   │   ├── ci-release-pipeline.yml
│   │   ├── dependency-scan.yml
│   │   ├── e2e.yml
│   │   ├── license-policy.yml
│   │   └── quality.yml
│   ├── dependabot.yml
│   └── pull_request_template.md
├── deploy/
│   ├── cloudflared/
│   │   ├── config.yml.template
│   │   └── SETUP_RUNBOOK.md
│   ├── dotnet-gateway/
│   │   ├── Program.cs
│   │   └── TaskTune.AgentGateway.csproj
│   ├── monitoring/
│   │   └── alerts.yml
│   ├── Caddyfile
│   ├── cloudflare-security-rules.json
│   └── Dockerfile.caddy
├── load/
│   └── k6-ramp-5000.js
├── scripts/
│   ├── data/
│   │   ├── additions.json
│   │   ├── baseline.json
│   │   ├── candidate-source-manifest.json
│   │   ├── endpoint-authorization-audit.md
│   │   ├── endpoint-authorization-matrix.csv
│   │   ├── MIGRATION_REGISTRY.md
│   │   ├── route-authorization-runtime-coverage.csv
│   │   ├── sbom-dotnet.cdx.json
│   │   ├── sbom-frontend.cdx.json
│   │   ├── sbom-python.cdx.json
│   │   └── TASKTUNE-API-PARITY-MASTER-INVENTORY.csv
│   ├── perf/
│   │   └── k6-saas-load.js
│   ├── tests/
│   │   ├── test_api_parity_inventory.py
│   │   ├── test_check_licenses.py
│   │   ├── test_check_python_vulns.py
│   │   ├── test_cloudflare_migration_inventory.py
│   │   ├── test_compose_topology.py
│   │   ├── test_d1_tenant_isolation.py
│   │   ├── test_es_governance.py
│   │   ├── test_infra_security.py
│   │   ├── test_r4_migrations.py
│   │   └── test_sqlserver_to_d1_migration.py
│   ├── backup-and-restore-drill.ps1
│   ├── build-route-authorization-coverage.py
│   ├── build_cloudflare_migration_inventory.py
│   ├── check-licenses.py
│   ├── check-python-vulns.py
│   ├── generate-sboms.py
│   ├── license-policy.json
│   ├── migrate_sqlserver_to_d1.py
│   ├── r4_route_inventory.py
│   ├── run-isolated-e2e.ps1
│   ├── seed_eu_staging_12_tenants.mjs
│   ├── validate-compose.py
│   ├── verify_api_parity_inventory.py
│   ├── verify_d1_tenant_isolation.py
│   ├── verify_es_governance.py
│   ├── verify_r4_local.cjs
│   ├── verify_r4_wave2.py
│   ├── verify_rev4_free_template.py
│   └── vulnerability-waivers.json
├── tasktune-agents/
│   ├── agent1_chatbot/
│   │   ├── __init__.py
│   │   ├── __main__.py
│   │   ├── graph.py
│   │   ├── models.py
│   │   ├── nodes.py
│   │   ├── server.py
│   │   └── state.py
│   ├── agent2_task_guidance/
│   │   ├── __init__.py
│   │   ├── __main__.py
│   │   ├── demo.py
│   │   ├── graph.py
│   │   ├── models.py
│   │   ├── nodes.py
│   │   ├── prompts.py
│   │   ├── server.py
│   │   └── state.py
│   ├── agent3_progress_tracking/
│   │   ├── .env.example
│   │   ├── .gitignore
│   │   ├── __init__.py
│   │   ├── __main__.py
│   │   ├── demo.py
│   │   ├── graph.py
│   │   ├── models.py
│   │   ├── nodes.py
│   │   ├── prompts.py
│   │   ├── README.md
│   │   ├── requirements.txt
│   │   ├── server.py
│   │   └── state.py
│   ├── agent4_Report_Agent/
│   │   ├── agents/
│   │   │   ├── nodes/
│   │   │   │   └── ... (5 files)
│   │   │   ├── __init__.py
│   │   │   └── progress_agent.py
│   │   ├── models/
│   │   │   ├── __init__.py
│   │   │   ├── schemas.py
│   │   │   └── state.py
│   │   ├── .gitignore
│   │   ├── __init__.py
│   │   ├── __main__.py
│   │   ├── config.py
│   │   └── server.py
│   ├── agent5_email/
│   │   ├── __init__.py
│   │   ├── __main__.py
│   │   ├── graph.py
│   │   ├── models.py
│   │   ├── nodes.py
│   │   ├── requirements.txt
│   │   ├── server.py
│   │   └── state.py
│   ├── eval/
│   │   └── eval_dataset_5agents.json
│   ├── internal_service/
│   │   └── app.py
│   ├── tasktune_shared/
│   │   ├── __init__.py
│   │   ├── llm_factory.py
│   │   ├── prompt_guard.py
│   │   ├── provider_egress.py
│   │   └── pure_state_runner.py
│   ├── tests/
│   │   ├── test_agent_security.py
│   │   ├── test_agents_endpoints_and_grounding.py
│   │   ├── test_es2_all_providers_and_agents.py
│   │   ├── test_es2_slim_direct_http_5agents.py
│   │   ├── test_es7_actual_agents_pure_runner.py
│   │   ├── test_es7_agents_1_4_5_equiv.py
│   │   ├── test_es7_hmac_security_and_rotation.py
│   │   ├── test_es7_internal_service_and_eval.py
│   │   ├── test_es7_pure_state_runner_equiv.py
│   │   ├── test_migration_registry.py
│   │   ├── test_multi_provider_and_rag.py
│   │   ├── test_provider_egress.py
│   │   └── test_usage_metadata.py
│   ├── .dockerignore
│   ├── .env
│   ├── .env.example
│   ├── .gitignore
│   ├── agent_security.py
│   ├── constraints.txt
│   ├── Dockerfile
│   ├── project_run_guide.md
│   ├── requirements.txt
│   ├── service_auth.py
│   ├── start_all_agents.py
│   └── usage_metadata.py
├── tasktune-backend/
│   ├── Script Database/
│   │   ├── Migrations/
│   │   │   ├── 20261117_002_account_security.sql
│   │   │   ├── 20261117_003_communication_approval_outbox.sql
│   │   │   ├── 20261117_004_communication_outbox_leases.sql
│   │   │   ├── 20261118_006_tenant_lifecycle.sql
│   │   │   ├── 20261118_007_subscription_entitlements.sql
│   │   │   ├── 20261118_008_usage_metering.sql
│   │   │   ├── 20261128_009_schema_reconciliation_and_platform_audit.sql
│   │   │   ├── 20261128_010_ai_quotas_billing_onboarding.sql
│   │   │   ├── 20261128_011_byok_plans_and_platform_owner.sql
│   │   │   ├── 20261128_012_api_key_consumption_tracking.sql
│   │   │   ├── 20261128_013_knowledge_base_rag.sql
│   │   │   ├── 20261128_014_security_threatguard_and_mfa.sql
│   │   │   ├── 20261129_015_employee_access_and_reporting.sql
│   │   │   ├── 20261129_016_leave_management.sql
│   │   │   ├── 20261129_017_attendance_and_shifts.sql
│   │   │   ├── 20261129_018_attendance_system_capture_source.sql
│   │   │   ├── 20261129_019_hr_workforce_lifecycle.sql
│   │   │   ├── 20261129_020_payroll_foundation.sql
│   │   │   ├── 20261129_021_hr_module_feature_entitlements.sql
│   │   │   ├── 20261130_022_privileged_session_mfa_assurance.sql
│   │   │   ├── 20261220_023_system_email_outbox.sql
│   │   │   └── 20261220_024_billing_invoices_refunds_sequences.sql
│   │   ├── fix_mock_org_and_dash.sql
│   │   ├── insert_tasktune_mock_data.sql
│   │   ├── insert_tasktune_users.sql
│   │   ├── seed_auditlogs.sql
│   │   ├── seed_historical_6mo_tasktune.sql
│   │   ├── seed_massive_tasktune_data.sql
│   │   ├── seed_real_multitenant_data.sql
│   │   ├── setup_database.sql
│   │   ├── TaskTuneAI_Full.sql
│   │   ├── TaskTuneAI_Full_v2.sql
│   │   └── TaskTuneMerged.sql
│   └── TaskTuneAPI/
│       ├── TaskTune.API/
│       │   ├── App_Data/
│       │   │   └── ... (2 files)
│       │   ├── Controllers/
│       │   │   └── ... (45 files)
│       │   ├── logs/
│       │   │   └── ... (4 files)
│       │   ├── Middleware/
│       │   │   └── ... (5 files)
│       │   ├── Properties/
│       │   │   └── ... (3 files)
│       │   ├── Support/
│       │   │   └── ... (41 files)
│       │   ├── Tenancy/
│       │   │   └── ... (1 files)
│       │   ├── appsettings.Development.json
│       │   ├── appsettings.json
│       │   ├── Dockerfile
│       │   ├── packages.lock.json
│       │   ├── Program.cs
│       │   ├── TaskTune.API.csproj
│       │   └── TaskTune.API.http
│       ├── TaskTune.Application/
│       │   ├── DTOs/
│       │   │   └── ... (11 files)
│       │   ├── Interfaces/
│       │   │   └── ... (2 files)
│       │   ├── packages.lock.json
│       │   └── TaskTune.Application.csproj
│       ├── TaskTune.AttachmentMigration/
│       │   ├── AttachmentMigrationSafety.cs
│       │   ├── packages.lock.json
│       │   ├── Program.cs
│       │   ├── README.md
│       │   └── TaskTune.AttachmentMigration.csproj
│       ├── TaskTune.Infrastructure/
│       │   ├── Models/
│       │   │   └── ... (54 files)
│       │   ├── Services/
│       │   │   └── ... (4 files)
│       │   ├── efpt.config.json
│       │   ├── packages.lock.json
│       │   └── TaskTune.Infrastructure.csproj
│       ├── TaskTune.Tests/
│       │   ├── AccountSecurityWorkflowTests.cs
│       │   ├── AdversarialAuthorizationSqlTests.cs
│       │   ├── AIConfigurationStoreTests.cs
│       │   ├── AiQuotaReservationAdversarialTests.cs
│       │   ├── AiSecretKeyRecoveryTests.cs
│       │   ├── AttachmentMigrationSafetyTests.cs
│       │   ├── AttendanceScheduleCalculatorTests.cs
│       │   ├── AuthControllerWorkflowTests.cs
│       │   ├── AuthServiceTests.cs
│       │   ├── BillingCheckoutAdapterTests.cs
│       │   ├── BillingGatewaySqlAndSandboxCardTests.cs
│       │   ├── BillingWebhookVerificationTests.cs
│       │   ├── ClamAvMalwareScannerTests.cs
│       │   ├── CommunicationApprovalWorkflowTests.cs
│       │   ├── CommunicationOutboxDeliveryWorkflowTests.cs
│       │   ├── CommunicationOutboxMetricsTests.cs
│       │   ├── CommunicationOutboxOperationsTests.cs
│       │   ├── ControllerAuthorizationMetadataTests.cs
│       │   ├── CrossTenantAdversarialTests.cs
│       │   ├── DistributedRateLimitMiddlewareTests.cs
│       │   ├── EmployeeScopePolicyTests.cs
│       │   ├── FileAndRagLifecycleTests.cs
│       │   ├── FrontendCookieAndCsrfSecurityTests.cs
│       │   ├── HealthCheckControllerTests.cs
│       │   ├── HighRiskRouteAuthzMatrixTests.cs
│       │   ├── HRWorkflowPolicyTests.cs
│       │   ├── InfrastructureSecurityStartupTests.cs
│       │   ├── LeaveCalendarCalculatorTests.cs
│       │   ├── LeaveTestDates.cs
│       │   ├── MfaLifecycleAndStepUpTests.cs
│       │   ├── MfaStepUpMiddlewareTests.cs
│       │   ├── MigrationPreflightTests.cs
│       │   ├── NotificationsControllerAuthorizationTests.cs
│       │   ├── OnboardingPersistenceSqlTests.cs
│       │   ├── P1SecurityAndPolicyTests.cs
│       │   ├── packages.lock.json
│       │   ├── PayrollCalculationPolicyTests.cs
│       │   ├── PayrollControllerWorkflowTests.cs
│       │   ├── PayrollSqlWorkflowTests.cs
│       │   ├── PlatformTenantsControllerTests.cs
│       │   ├── ProductWorkflowsAndAuthzMatrixTests.cs
│       │   ├── QdrantVectorLifecycleTests.cs
│       │   ├── RedisDistributedRateLimitIntegrationTests.cs
│       │   ├── Remaining27RouteAuthzTests.cs
│       │   ├── RemainingHighRiskRouteAuthzTests.cs
│       │   ├── SqlServerTenantIsolationTests.cs
│       │   ├── SystemEmailOutboxSqlAndSmtpTests.cs
│       │   ├── TaskTune.Tests.csproj
│       │   ├── TaskWorkflowCoverageTests.cs
│       │   ├── TenantEntitlementAuthorizationTests.cs
│       │   ├── TenantEntitlementsControllerTests.cs
│       │   ├── TenantIsolationTests.cs
│       │   ├── TenantLifecycleServiceTests.cs
│       │   ├── TenantMembershipMiddlewareTests.cs
│       │   ├── TenantQueryFilterMetadataTests.cs
│       │   ├── TenantStorageCapacityServiceTests.cs
│       │   ├── TenantSubscriptionAdministrationTests.cs
│       │   ├── TenantUsageControllerTests.cs
│       │   ├── TenantUsageMeterServiceTests.cs
│       │   ├── UsersControllerSeatCapacityTests.cs
│       │   ├── Wave2SaaSAndSecurityTests.cs
│       │   ├── Wave3RagAndSecurityTests.cs
│       │   └── WorkforceSqlMigrationIntegrationTests.cs
│       ├── .dockerignore
│       ├── .gitignore
│       ├── Directory.Build.props
│       ├── dotnet-tools.json
│       └── TaskTune.slnx
├── tasktune-frontend/
│   ├── e2e/
│   │   ├── cloudflare-rc-journeys.spec.js
│   │   ├── commercial-journeys.spec.js
│   │   ├── frontend-security.spec.js
│   │   ├── local-worker-server.mjs
│   │   ├── saas-20-journeys.spec.js
│   │   ├── saas-3tenant-server.mjs
│   │   └── smoke.spec.js
│   ├── public/
│   │   ├── _headers
│   │   ├── theme-init.js
│   │   └── vite.svg
│   ├── src/
│   │   ├── assets/
│   │   │   └── react.svg
│   │   ├── components/
│   │   │   ├── ai/
│   │   │   │   └── ... (2 files)
│   │   │   ├── charts/
│   │   │   │   └── ... (1 files)
│   │   │   ├── ui/
│   │   │   │   └── ... (2 files)
│   │   │   ├── ChatbotWidget.jsx
│   │   │   ├── ServiceNotice.jsx
│   │   │   ├── Sidebar.jsx
│   │   │   ├── TopHeader.jsx
│   │   │   └── TurnstileWidget.jsx
│   │   ├── constants/
│   │   │   └── enums.js
│   │   ├── contexts/
│   │   │   ├── AuthContext.jsx
│   │   │   └── ThemeContext.jsx
│   │   ├── i18n/
│   │   │   └── translations.js
│   │   ├── layouts/
│   │   │   └── AppLayout.jsx
│   │   ├── pages/
│   │   │   ├── admin/
│   │   │   │   └── ... (7 files)
│   │   │   ├── auth/
│   │   │   │   └── ... (4 files)
│   │   │   ├── core/
│   │   │   │   └── ... (3 files)
│   │   │   ├── employee/
│   │   │   │   └── ... (4 files)
│   │   │   ├── executive/
│   │   │   │   └── ... (2 files)
│   │   │   ├── hr/
│   │   │   │   └── ... (2 files)
│   │   │   ├── onboarding/
│   │   │   │   └── ... (1 files)
│   │   │   ├── shared/
│   │   │   │   └── ... (9 files)
│   │   │   ├── supervisor/
│   │   │   │   └── ... (2 files)
│   │   │   └── Landing.jsx
│   │   ├── services/
│   │   │   ├── aiRegistryService.js
│   │   │   ├── api.js
│   │   │   ├── attachmentService.js
│   │   │   ├── attendanceService.js
│   │   │   ├── auditService.js
│   │   │   ├── authService.js
│   │   │   ├── billingService.js
│   │   │   ├── chatService.js
│   │   │   ├── commentService.js
│   │   │   ├── communicationService.js
│   │   │   ├── dashboardService.js
│   │   │   ├── departmentService.js
│   │   │   ├── evaluationService.js
│   │   │   ├── hrWorkforceService.js
│   │   │   ├── knowledgeService.js
│   │   │   ├── leaveService.js
│   │   │   ├── notificationService.js
│   │   │   ├── onboardingService.js
│   │   │   ├── orgChartService.js
│   │   │   ├── payrollService.js
│   │   │   ├── platformService.js
│   │   │   ├── positionService.js
│   │   │   ├── projectService.js
│   │   │   ├── reportingLineService.js
│   │   │   ├── reportService.js
│   │   │   ├── searchService.js
│   │   │   ├── securityService.js
│   │   │   ├── settingsService.js
│   │   │   ├── taskService.js
│   │   │   └── userService.js
│   │   ├── test/
│   │   │   ├── AIControlPanel.test.jsx
│   │   │   ├── api.test.js
│   │   │   ├── enums.test.js
│   │   │   ├── mfaStepUp.test.js
│   │   │   ├── PhaseFSaasUi.test.jsx
│   │   │   ├── Plan1UiAndBlueprint.test.jsx
│   │   │   ├── Rev4AlignmentUi.test.jsx
│   │   │   ├── ServiceNotice.test.jsx
│   │   │   ├── setup.js
│   │   │   ├── UsageAndBilling.test.jsx
│   │   │   └── WorkspaceOnboarding.test.jsx
│   │   ├── utils/
│   │   │   └── authStorage.js
│   │   ├── App.jsx
│   │   ├── index.css
│   │   └── main.jsx
│   ├── .env.example
│   ├── .gitignore
│   ├── eslint.config.js
│   ├── index.html
│   ├── package-lock.json
│   ├── package.json
│   ├── playwright.config.js
│   ├── README.md
│   └── vite.config.js
├── workers/
│   ├── api/
│   │   ├── migrations/
│   │   │   ├── 0001_initial_d1_schema.sql
│   │   │   ├── 0002_schema_migrations_and_tracking.sql
│   │   │   ├── 0003_subtasks_and_conversations.sql
│   │   │   └── 0004_knowledge_rag_and_quotas.sql
│   │   ├── src/
│   │   │   ├── middleware/
│   │   │   │   └── ... (2 files)
│   │   │   ├── ports/
│   │   │   │   └── ... (1 files)
│   │   │   ├── repositories/
│   │   │   │   └── ... (1 files)
│   │   │   ├── services/
│   │   │   │   └── ... (4 files)
│   │   │   ├── validation/
│   │   │   │   └── ... (1 files)
│   │   │   ├── app.mjs
│   │   │   └── index.mjs
│   │   ├── tests/
│   │   │   ├── es3_es5_slice.test.mjs
│   │   │   ├── es8_rag_and_quota.test.mjs
│   │   │   ├── es8_rag_dev_eval.test.mjs
│   │   │   ├── es8_rag_holdout_eval.test.mjs
│   │   │   ├── es8_rag_holdout_v2_eval.test.mjs
│   │   │   └── es8_rag_quality_eval.test.mjs
│   │   └── wrangler.toml
│   ├── es2-feasibility/
│   │   ├── python-agent-probe/
│   │   │   ├── src/
│   │   │   │   └── ... (2 files)
│   │   │   ├── pyproject.toml
│   │   │   ├── wrangler.toml
│   │   │   └── wrangler.toml.template
│   │   ├── src/
│   │   │   ├── bcrypt_pure.mjs
│   │   │   ├── byok_keyring_crypto.mjs
│   │   │   ├── d1_adapter_and_workloads.mjs
│   │   │   ├── jwt_and_tenancy.mjs
│   │   │   ├── password_security.mjs
│   │   │   └── probe_worker.mjs
│   │   ├── tests/
│   │   │   └── es2_workers_harness.test.mjs
│   │   ├── README.md
│   │   ├── wrangler.toml
│   │   └── wrangler.toml.template
│   ├── r4-1-bench/
│   │   ├── src/
│   │   │   ├── agent1_ts.mjs
│   │   │   ├── index.mjs
│   │   │   └── password_bench.mjs
│   │   ├── tests/
│   │   │   └── r4_1_local_parity.test.mjs
│   │   └── wrangler.toml
│   ├── r4-2-gateway/
│   │   ├── migrations/
│   │   │   ├── 0005_p1_schema_parity.sql
│   │   │   ├── 0006_wave2_schema_foundation.sql
│   │   │   ├── 0007_daily_request_usage.sql
│   │   │   ├── 0008_task_creators.sql
│   │   │   ├── 0009_user_settings.sql
│   │   │   ├── 0010_core_domain_parity.sql
│   │   │   ├── 0011_task_progress_and_guidance.sql
│   │   │   ├── 0012_cf05_auth_sessions_mfa_tokens.sql
│   │   │   ├── 0013_cf06_billing_quota_files_jobs.sql
│   │   │   ├── 0014_saas_identity_control_plane.sql
│   │   │   ├── 0015_billing_webhooks_and_entitlement_meters.sql
│   │   │   ├── 0016_ai_provider_registry_and_byok_vault.sql
│   │   │   ├── 0017_ai_usage_attribution_and_egress_audit.sql
│   │   │   ├── 0018_rag_embedding_profiles_and_fts5.sql
│   │   │   └── 0019_tenant_regions_quotas_and_gdpr.sql
│   │   ├── scripts/
│   │   │   └── auth_cpu_benchmark.mjs
│   │   ├── src/
│   │   │   ├── agents/
│   │   │   │   └── ... (1 files)
│   │   │   ├── core/
│   │   │   │   └── ... (40 files)
│   │   │   ├── index.mjs
│   │   │   ├── p1_routes.mjs
│   │   │   └── router.mjs
│   │   ├── tests/
│   │   │   ├── fixtures/
│   │   │   │   └── ... (1 files)
│   │   │   ├── isolation/
│   │   │   │   └── ... (2 files)
│   │   │   ├── cf03_core_domain.test.mjs
│   │   │   ├── cf04_p0_tasks_collab.test.mjs
│   │   │   ├── cf04_p1_identity_rbac.test.mjs
│   │   │   ├── cf04_p2_collab_notifications.test.mjs
│   │   │   ├── cf04_p3_ai_kb_core.test.mjs
│   │   │   ├── cf04_security_center_sessions.test.mjs
│   │   │   ├── cf05_auth_security.test.mjs
│   │   │   ├── cf05_password_policy.test.mjs
│   │   │   ├── cf06_integrations_and_quota.test.mjs
│   │   │   ├── cf06_multilingual_rag_eval.test.mjs
│   │   │   ├── notification.test.mjs
│   │   │   ├── phase_b_partial_parity.test.mjs
│   │   │   ├── phase_c_control_plane.test.mjs
│   │   │   ├── phase_d_billing_entitlements.test.mjs
│   │   │   ├── phase_e_integrations_rag.test.mjs
│   │   │   ├── phase_g_recovery_faults.test.mjs
│   │   │   ├── r4_2_gateway.test.mjs
│   │   │   ├── rev4_r1_ai_registry_byok.test.mjs
│   │   │   ├── rev4_r2_r3_r4_r5_integration.test.mjs
│   │   │   ├── seed_eu_staging_12_tenants.test.mjs
│   │   │   └── x1_identity_isolation.test.mjs
│   │   ├── wrangler.saas.template.toml
│   │   ├── wrangler.staging.toml
│   │   └── wrangler.toml
│   └── .gitignore
├── .env.production.example
├── .gitattributes
├── .gitignore
├── AGENTS.md
├── docker-compose.prod.yml
├── docker-compose.test.yml
├── global.json
├── LICENSE
├── PROJECT_MASTER_REPORT.md
├── pytest.ini
├── README.md
└── run.bat
```

### 54.3 Root-Level File Inventory

| File | Type | LOC | Purpose | Key Symbols / Tables | Dependencies | Role | Status |
|---|---|---:|---|---|---|---|---|
| [`.env.production.example`](.env.production.example) | `.example` | 0 | Template for production environment variables (no real secrets) | — | — | Root Config / Doc | Active Config / Doc |
| [`.gitattributes`](.gitattributes) | `(no ext)` | 0 | Git line-ending and diff attribute rules | — | — | Root Config / Doc | Active Config / Doc |
| [`.gitignore`](.gitignore) | `(no ext)` | 0 | Git ignore rules (secrets, node_modules, venv, build outputs, staging configs) | — | — | Root Config / Doc | Active Config / Doc |
| [`AGENTS.md`](AGENTS.md) | `.md` | 36 | Repository engineering rules, branch workflow, and verification gates | — | — | Root Config / Doc | Active Config / Doc |
| [`docker-compose.prod.yml`](docker-compose.prod.yml) | `.yml` | 383 | Reference 3-tier Docker Compose production topology (legacy .NET stack) | — | — | Root Config / Doc | Active Config / Doc |
| [`docker-compose.test.yml`](docker-compose.test.yml) | `.yml` | 19 | Local Docker Compose test dependency stack | — | — | Root Config / Doc | Active Config / Doc |
| [`global.json`](global.json) | `.json` | 7 | .NET SDK version selection for reference backend | — | — | Root Config / Doc | Active Config / Doc |
| [`LICENSE`](LICENSE) | `(no ext)` | 0 | MIT License text | — | — | Root Config / Doc | Active Config / Doc |
| [`PROJECT_MASTER_REPORT.md`](PROJECT_MASTER_REPORT.md) | `.md` | 840 | Single authoritative project audit, architecture, and file report | — | — | Root Config / Doc | Active Config / Doc |
| [`pytest.ini`](pytest.ini) | `.ini` | 0 | pytest discovery and configuration | — | — | Root Config / Doc | Active Config / Doc |
| [`README.md`](README.md) | `.md` | 54 | Concise project landing page linking to master report | — | — | Root Config / Doc | Active Config / Doc |
| [`run.bat`](run.bat) | `.bat` | 44 | Legacy Windows local launcher script | — | — | Root Config / Doc | Active Config / Doc |

### 54.4 Area A — Frontend (`tasktune-frontend/`, 115 files)


#### Config, Manifests & Static Assets (12 files)

| File | Type | LOC | Purpose | Key Symbols / Tables | Dependencies | Role | Status |
|---|---|---:|---|---|---|---|---|
| [`tasktune-frontend/.env.example`](tasktune-frontend/.env.example) | `.example` | 0 | Project file: .env | — | — | Frontend | Active Frontend |
| [`tasktune-frontend/.gitignore`](tasktune-frontend/.gitignore) | `(no ext)` | 0 | Project file: .gitignore | — | — | Frontend | Active Frontend |
| [`tasktune-frontend/eslint.config.js`](tasktune-frontend/eslint.config.js) | `.js` | 42 | Project file: eslint.config | — | `@eslint/js`, `globals`, `eslint-plugin-react-hooks`, `eslint-plugin-react-refresh` | Frontend | Active Frontend |
| [`tasktune-frontend/index.html`](tasktune-frontend/index.html) | `.html` | 15 | Project file: index | — | — | Frontend | Active Frontend |
| [`tasktune-frontend/package-lock.json`](tasktune-frontend/package-lock.json) | `.json` | 5418 | Deterministic npm dependency lockfile | — | — | Frontend | Active Frontend |
| [`tasktune-frontend/package.json`](tasktune-frontend/package.json) | `.json` | 42 | Node package manifest & scripts | — | — | Frontend | Active Frontend |
| [`tasktune-frontend/playwright.config.js`](tasktune-frontend/playwright.config.js) | `.js` | 22 | Project file: playwright.config | — | `node:process`, `@playwright/test` | Frontend | Active Frontend |
| [`tasktune-frontend/public/_headers`](tasktune-frontend/public/_headers) | `(no ext)` | 0 | Cloudflare Pages/Assets HTTP security headers & Turnstile CSP | — | — | Frontend | Active Frontend |
| [`tasktune-frontend/public/theme-init.js`](tasktune-frontend/public/theme-init.js) | `.js` | 27 | Project file: theme-init | — | — | Frontend | Active Frontend |
| [`tasktune-frontend/public/vite.svg`](tasktune-frontend/public/vite.svg) | `.svg` | 0 | Project file: vite | — | — | Frontend | Active Frontend |
| [`tasktune-frontend/README.md`](tasktune-frontend/README.md) | `.md` | 12 | Project file: README | — | — | Frontend | Active Frontend |
| [`tasktune-frontend/vite.config.js`](tasktune-frontend/vite.config.js) | `.js` | 47 | Project file: vite.config | — | `node:process`, `vite`, `@vitejs/plugin-react`, `@tailwindcss/vite` | Frontend | Active Frontend |

#### Entry Points, Contexts, Layouts, Hooks & Utils (8 files)

| File | Type | LOC | Purpose | Key Symbols / Tables | Dependencies | Role | Status |
|---|---|---:|---|---|---|---|---|
| [`tasktune-frontend/src/App.jsx`](tasktune-frontend/src/App.jsx) | `.jsx` | 133 | Project file: App | exports: `App` | `react`, `react-router-dom`, `./contexts/AuthContext`, `./pages/Landing` | Frontend | Active Frontend |
| [`tasktune-frontend/src/constants/enums.js`](tasktune-frontend/src/constants/enums.js) | `.js` | 70 | Project file: enums | exports: `ROLE_NAME_MAP`, `ROLE_BYTE_MAP`, `TASK_STATUS_LABELS`, `TASK_PRIORITY_LABELS`, `PROJECT_STATUS_LABELS`, `normalizeRoleName` | — | Frontend | Active Frontend |
| [`tasktune-frontend/src/contexts/AuthContext.jsx`](tasktune-frontend/src/contexts/AuthContext.jsx) | `.jsx` | 592 | React context provider: AuthContext | exports: `normalizeAuthUser`, `AuthProvider`, `useAuth` | `react`, `../services/authService`, `../utils/authStorage`, `../services/api` | Frontend | Active Frontend |
| [`tasktune-frontend/src/contexts/ThemeContext.jsx`](tasktune-frontend/src/contexts/ThemeContext.jsx) | `.jsx` | 251 | React context provider: ThemeContext | exports: `THEME_COLLECTIONS`, `DENSITY_OPTIONS`, `FONT_SCALE_OPTIONS`, `normalizeThemeId`, `ThemeProvider`, `useTheme` | `react`, `../i18n/translations` | Frontend | Active Frontend |
| [`tasktune-frontend/src/index.css`](tasktune-frontend/src/index.css) | `.css` | 285 | Project file: index | — | — | Frontend | Active Frontend |
| [`tasktune-frontend/src/layouts/AppLayout.jsx`](tasktune-frontend/src/layouts/AppLayout.jsx) | `.jsx` | 86 | Project file: AppLayout | exports: `AppLayout` | `react`, `react-router-dom`, `../components/Sidebar`, `../components/ChatbotWidget` | Frontend | Active Frontend |
| [`tasktune-frontend/src/main.jsx`](tasktune-frontend/src/main.jsx) | `.jsx` | 21 | Project file: main | — | `react`, `react-dom/client`, `react-router-dom`, `./contexts/AuthContext` | Frontend | Active Frontend |
| [`tasktune-frontend/src/utils/authStorage.js`](tasktune-frontend/src/utils/authStorage.js) | `.js` | 118 | Project file: authStorage | exports: `purgeLegacyTokens`, `getAuthStorage`, `getAccessToken`, `setAccessToken`, `hasSessionHint`, `readStoredUserProfile` | — | Frontend | Active Frontend |

#### API Services (`src/services/`) (30 files)

| File | Type | LOC | Purpose | Key Symbols / Tables | Dependencies | Role | Status |
|---|---|---:|---|---|---|---|---|
| [`tasktune-frontend/src/services/aiRegistryService.js`](tasktune-frontend/src/services/aiRegistryService.js) | `.js` | 24 | Frontend API service client for aiRegistry | exports: `aiRegistryService` | `./api` | Frontend | Active Frontend |
| [`tasktune-frontend/src/services/api.js`](tasktune-frontend/src/services/api.js) | `.js` | 125 | Frontend API service client for api | exports: `API_BASE_URL`, `CSRF_HEADER_NAME`, `shouldBypassAuthRefresh`, `refreshAccessToken` | `axios`, `../utils/authStorage` | Frontend | Active Frontend |
| [`tasktune-frontend/src/services/attachmentService.js`](tasktune-frontend/src/services/attachmentService.js) | `.js` | 16 | Frontend API service client for attachment | exports: `attachmentService` | `./api` | Frontend | Active Frontend |
| [`tasktune-frontend/src/services/attendanceService.js`](tasktune-frontend/src/services/attendanceService.js) | `.js` | 21 | Frontend API service client for attendance | exports: `attendanceService` | `./api` | Frontend | Active Frontend |
| [`tasktune-frontend/src/services/auditService.js`](tasktune-frontend/src/services/auditService.js) | `.js` | 16 | Frontend API service client for audit | exports: `auditService` | `./api` | Frontend | Active Frontend |
| [`tasktune-frontend/src/services/authService.js`](tasktune-frontend/src/services/authService.js) | `.js` | 30 | Frontend API service client for auth | exports: `authService` | `./api` | Frontend | Active Frontend |
| [`tasktune-frontend/src/services/billingService.js`](tasktune-frontend/src/services/billingService.js) | `.js` | 18 | Frontend API service client for billing | exports: `billingService` | `./api` | Frontend | Active Frontend |
| [`tasktune-frontend/src/services/chatService.js`](tasktune-frontend/src/services/chatService.js) | `.js` | 12 | Frontend API service client for chat | exports: `chatService` | `./api` | Frontend | Active Frontend |
| [`tasktune-frontend/src/services/commentService.js`](tasktune-frontend/src/services/commentService.js) | `.js` | 6 | Frontend API service client for comment | exports: `commentService` | `./api` | Frontend | Active Frontend |
| [`tasktune-frontend/src/services/communicationService.js`](tasktune-frontend/src/services/communicationService.js) | `.js` | 14 | Frontend API service client for communication | exports: `communicationService` | `./api` | Frontend | Active Frontend |
| [`tasktune-frontend/src/services/dashboardService.js`](tasktune-frontend/src/services/dashboardService.js) | `.js` | 9 | Frontend API service client for dashboard | exports: `dashboardService` | `./api` | Frontend | Active Frontend |
| [`tasktune-frontend/src/services/departmentService.js`](tasktune-frontend/src/services/departmentService.js) | `.js` | 9 | Frontend API service client for department | exports: `departmentService` | `./api` | Frontend | Active Frontend |
| [`tasktune-frontend/src/services/evaluationService.js`](tasktune-frontend/src/services/evaluationService.js) | `.js` | 10 | Frontend API service client for evaluation | exports: `evaluationService` | `./api` | Frontend | Active Frontend |
| [`tasktune-frontend/src/services/hrWorkforceService.js`](tasktune-frontend/src/services/hrWorkforceService.js) | `.js` | 26 | Frontend API service client for hrWorkforce | exports: `hrWorkforceService` | `./api` | Frontend | Active Frontend |
| [`tasktune-frontend/src/services/knowledgeService.js`](tasktune-frontend/src/services/knowledgeService.js) | `.js` | 19 | Frontend API service client for knowledge | exports: `knowledgeService` | `./api` | Frontend | Active Frontend |
| [`tasktune-frontend/src/services/leaveService.js`](tasktune-frontend/src/services/leaveService.js) | `.js` | 22 | Frontend API service client for leave | exports: `leaveService` | `./api` | Frontend | Active Frontend |
| [`tasktune-frontend/src/services/notificationService.js`](tasktune-frontend/src/services/notificationService.js) | `.js` | 8 | Frontend API service client for notification | exports: `notificationService` | `./api` | Frontend | Active Frontend |
| [`tasktune-frontend/src/services/onboardingService.js`](tasktune-frontend/src/services/onboardingService.js) | `.js` | 8 | Frontend API service client for onboarding | exports: `onboardingService` | `./api` | Frontend | Active Frontend |
| [`tasktune-frontend/src/services/orgChartService.js`](tasktune-frontend/src/services/orgChartService.js) | `.js` | 5 | Frontend API service client for orgChart | exports: `orgChartService` | `./api` | Frontend | Active Frontend |
| [`tasktune-frontend/src/services/payrollService.js`](tasktune-frontend/src/services/payrollService.js) | `.js` | 11 | Frontend API service client for payroll | exports: `payrollService` | `./api` | Frontend | Active Frontend |
| [`tasktune-frontend/src/services/platformService.js`](tasktune-frontend/src/services/platformService.js) | `.js` | 17 | Frontend API service client for platform | exports: `platformService` | `./api` | Frontend | Active Frontend |
| [`tasktune-frontend/src/services/positionService.js`](tasktune-frontend/src/services/positionService.js) | `.js` | 9 | Frontend API service client for position | exports: `positionService` | `./api` | Frontend | Active Frontend |
| [`tasktune-frontend/src/services/projectService.js`](tasktune-frontend/src/services/projectService.js) | `.js` | 9 | Frontend API service client for project | exports: `projectService` | `./api` | Frontend | Active Frontend |
| [`tasktune-frontend/src/services/reportingLineService.js`](tasktune-frontend/src/services/reportingLineService.js) | `.js` | 9 | Frontend API service client for reportingLine | exports: `reportingLineService` | `./api` | Frontend | Active Frontend |
| [`tasktune-frontend/src/services/reportService.js`](tasktune-frontend/src/services/reportService.js) | `.js` | 17 | Frontend API service client for report | exports: `reportService` | `./api` | Frontend | Active Frontend |
| [`tasktune-frontend/src/services/searchService.js`](tasktune-frontend/src/services/searchService.js) | `.js` | 5 | Frontend API service client for search | exports: `searchService` | `./api` | Frontend | Active Frontend |
| [`tasktune-frontend/src/services/securityService.js`](tasktune-frontend/src/services/securityService.js) | `.js` | 11 | Frontend API service client for security | exports: `securityService` | `./api` | Frontend | Active Frontend |
| [`tasktune-frontend/src/services/settingsService.js`](tasktune-frontend/src/services/settingsService.js) | `.js` | 6 | Frontend API service client for settings | exports: `settingsService` | `./api` | Frontend | Active Frontend |
| [`tasktune-frontend/src/services/taskService.js`](tasktune-frontend/src/services/taskService.js) | `.js` | 38 | Frontend API service client for task | exports: `taskService` | `./api` | Frontend | Active Frontend |
| [`tasktune-frontend/src/services/userService.js`](tasktune-frontend/src/services/userService.js) | `.js` | 20 | Frontend API service client for user | exports: `userService` | `./api` | Frontend | Active Frontend |

#### Shared & AI Components (`src/components/`) (10 files)

| File | Type | LOC | Purpose | Key Symbols / Tables | Dependencies | Role | Status |
|---|---|---:|---|---|---|---|---|
| [`tasktune-frontend/src/components/ai/ProviderRegistryPanel.jsx`](tasktune-frontend/src/components/ai/ProviderRegistryPanel.jsx) | `.jsx` | 646 | Reusable React UI component: ProviderRegistryPanel | exports: `ProviderRegistryPanel` | `react`, `../ui`, `../../services/aiRegistryService`, `lucide-react` | Frontend | Active Frontend |
| [`tasktune-frontend/src/components/ai/TaskAiBlueprintEditor.jsx`](tasktune-frontend/src/components/ai/TaskAiBlueprintEditor.jsx) | `.jsx` | 586 | Reusable React UI component: TaskAiBlueprintEditor | exports: `normalizeBlueprintData`, `TaskAiBlueprintEditor` | `react`, `lucide-react`, `../ui` | Frontend | Active Frontend |
| [`tasktune-frontend/src/components/charts/ThemedCharts.jsx`](tasktune-frontend/src/components/charts/ThemedCharts.jsx) | `.jsx` | 217 | Reusable React UI component: ThemedCharts | exports: `useChartTheme`, `ThemedTooltip`, `ThemedLegend`, `formatShortLabel`, `toRadarData`, `buildReportChartSets` | `react`, `../../contexts/ThemeContext` | Frontend | Active Frontend |
| [`tasktune-frontend/src/components/ChatbotWidget.jsx`](tasktune-frontend/src/components/ChatbotWidget.jsx) | `.jsx` | 286 | Reusable React UI component: ChatbotWidget | exports: `ChatbotWidget` | `react`, `react-router-dom`, `lucide-react`, `../services/chatService` | Frontend | Active Frontend |
| [`tasktune-frontend/src/components/ServiceNotice.jsx`](tasktune-frontend/src/components/ServiceNotice.jsx) | `.jsx` | 27 | Reusable React UI component: ServiceNotice | exports: `ServiceNotice` | `react` | Frontend | Active Frontend |
| [`tasktune-frontend/src/components/Sidebar.jsx`](tasktune-frontend/src/components/Sidebar.jsx) | `.jsx` | 124 | Reusable React UI component: Sidebar | exports: `Sidebar` | `react-router-dom`, `../contexts/AuthContext`, `../contexts/ThemeContext`, `lucide-react` | Frontend | Active Frontend |
| [`tasktune-frontend/src/components/TopHeader.jsx`](tasktune-frontend/src/components/TopHeader.jsx) | `.jsx` | 195 | Reusable React UI component: TopHeader | exports: `TopHeader` | `react`, `lucide-react`, `../contexts/AuthContext`, `../contexts/ThemeContext` | Frontend | Active Frontend |
| [`tasktune-frontend/src/components/TurnstileWidget.jsx`](tasktune-frontend/src/components/TurnstileWidget.jsx) | `.jsx` | 137 | Reusable React UI component: TurnstileWidget | exports: `TurnstileWidget` | `react`, `lucide-react` | Frontend | Active Frontend |
| [`tasktune-frontend/src/components/ui/index.jsx`](tasktune-frontend/src/components/ui/index.jsx) | `.jsx` | 219 | Reusable React UI component: index | exports: `Card`, `StatCard`, `Badge`, `Button`, `Input`, `Select` | `react`, `./ScoreInput` | Frontend | Active Frontend |
| [`tasktune-frontend/src/components/ui/ScoreInput.jsx`](tasktune-frontend/src/components/ui/ScoreInput.jsx) | `.jsx` | 152 | Reusable React UI component: ScoreInput | exports: `ScoreInput` | `lucide-react` | Frontend | Active Frontend |

#### Page Modules (`src/pages/`) (35 files)

| File | Type | LOC | Purpose | Key Symbols / Tables | Dependencies | Role | Status |
|---|---|---:|---|---|---|---|---|
| [`tasktune-frontend/src/pages/admin/AIControlPanel.jsx`](tasktune-frontend/src/pages/admin/AIControlPanel.jsx) | `.jsx` | 1282 | SPA page module (admin role/area): AIControlPanel | exports: `AIControlPanel` | `react`, `../../layouts/AppLayout`, `../../components/ui`, `../../components/ai/ProviderRegistryPanel` | Frontend | Active Frontend |
| [`tasktune-frontend/src/pages/admin/AuditLogs.jsx`](tasktune-frontend/src/pages/admin/AuditLogs.jsx) | `.jsx` | 186 | SPA page module (admin role/area): AuditLogs | exports: `AuditLogs` | `react`, `../../layouts/AppLayout`, `../../components/ui`, `../../services/auditService` | Frontend | Active Frontend |
| [`tasktune-frontend/src/pages/admin/PlatformConsole.jsx`](tasktune-frontend/src/pages/admin/PlatformConsole.jsx) | `.jsx` | 623 | SPA page module (admin role/area): PlatformConsole | exports: `PlatformConsole` | `react`, `../../layouts/AppLayout`, `../../components/ui`, `../../services/platformService` | Frontend | Active Frontend |
| [`tasktune-frontend/src/pages/admin/RoleMatrix.jsx`](tasktune-frontend/src/pages/admin/RoleMatrix.jsx) | `.jsx` | 214 | SPA page module (admin role/area): RoleMatrix | exports: `RoleMatrix` | `react`, `../../layouts/AppLayout`, `../../components/ui`, `../../services/api` | Frontend | Active Frontend |
| [`tasktune-frontend/src/pages/admin/SecurityCenter.jsx`](tasktune-frontend/src/pages/admin/SecurityCenter.jsx) | `.jsx` | 322 | SPA page module (admin role/area): SecurityCenter | exports: `SecurityCenter` | `react`, `../../layouts/AppLayout`, `../../components/ui`, `../../services/securityService` | Frontend | Active Frontend |
| [`tasktune-frontend/src/pages/admin/UsageAndBilling.jsx`](tasktune-frontend/src/pages/admin/UsageAndBilling.jsx) | `.jsx` | 420 | SPA page module (admin role/area): UsageAndBilling | exports: `UsageAndBilling` | `react`, `../../layouts/AppLayout`, `../../components/ui`, `../../services/api` | Frontend | Active Frontend |
| [`tasktune-frontend/src/pages/admin/UsersManagement.jsx`](tasktune-frontend/src/pages/admin/UsersManagement.jsx) | `.jsx` | 672 | SPA page module (admin role/area): UsersManagement | exports: `UsersManagement` | `react`, `react-router-dom`, `../../layouts/AppLayout`, `../../components/ui` | Frontend | Active Frontend |
| [`tasktune-frontend/src/pages/auth/AcceptInvitation.jsx`](tasktune-frontend/src/pages/auth/AcceptInvitation.jsx) | `.jsx` | 145 | SPA page module (auth role/area): AcceptInvitation | exports: `AcceptInvitation` | `react`, `react-router-dom`, `lucide-react`, `../../services/authService` | Frontend | Active Frontend |
| [`tasktune-frontend/src/pages/auth/ForgotPassword.jsx`](tasktune-frontend/src/pages/auth/ForgotPassword.jsx) | `.jsx` | 138 | SPA page module (auth role/area): ForgotPassword | exports: `ForgotPassword` | `react`, `react-router-dom`, `lucide-react`, `../../services/authService` | Frontend | Active Frontend |
| [`tasktune-frontend/src/pages/auth/Login.jsx`](tasktune-frontend/src/pages/auth/Login.jsx) | `.jsx` | 202 | SPA page module (auth role/area): Login | exports: `Login` | `react`, `react-router-dom`, `../../contexts/AuthContext`, `../../components/TurnstileWidget` | Frontend | Active Frontend |
| [`tasktune-frontend/src/pages/auth/SignUp.jsx`](tasktune-frontend/src/pages/auth/SignUp.jsx) | `.jsx` | 457 | SPA page module (auth role/area): SignUp | exports: `SignUp` | `react`, `react-router-dom`, `../../services/authService`, `lucide-react` | Frontend | Active Frontend |
| [`tasktune-frontend/src/pages/core/ProjectDetails.jsx`](tasktune-frontend/src/pages/core/ProjectDetails.jsx) | `.jsx` | 128 | SPA page module (core role/area): ProjectDetails | exports: `ProjectDetails` | `react`, `react-router-dom`, `../../layouts/AppLayout`, `../../components/ui` | Frontend | Active Frontend |
| [`tasktune-frontend/src/pages/core/Projects.jsx`](tasktune-frontend/src/pages/core/Projects.jsx) | `.jsx` | 200 | SPA page module (core role/area): Projects | exports: `Projects` | `react`, `react-router-dom`, `../../layouts/AppLayout`, `../../components/ui` | Frontend | Active Frontend |
| [`tasktune-frontend/src/pages/core/TasksManagement.jsx`](tasktune-frontend/src/pages/core/TasksManagement.jsx) | `.jsx` | 894 | SPA page module (core role/area): TasksManagement | exports: `TasksManagement` | `react`, `react-router-dom`, `../../layouts/AppLayout`, `../../components/ui` | Frontend | Active Frontend |
| [`tasktune-frontend/src/pages/employee/Dashboard.jsx`](tasktune-frontend/src/pages/employee/Dashboard.jsx) | `.jsx` | 219 | SPA page module (employee role/area): Dashboard | exports: `EmployeeDashboard` | `react`, `react-router-dom`, `../../layouts/AppLayout`, `../../components/ui` | Frontend | Active Frontend |
| [`tasktune-frontend/src/pages/employee/MyEvaluations.jsx`](tasktune-frontend/src/pages/employee/MyEvaluations.jsx) | `.jsx` | 246 | SPA page module (employee role/area): MyEvaluations | exports: `MyEvaluations` | `react`, `react-router-dom`, `../../layouts/AppLayout`, `../../components/ui` | Frontend | Active Frontend |
| [`tasktune-frontend/src/pages/employee/SubmitProgress.jsx`](tasktune-frontend/src/pages/employee/SubmitProgress.jsx) | `.jsx` | 491 | SPA page module (employee role/area): SubmitProgress | exports: `SubmitProgress` | `react`, `react-router-dom`, `../../layouts/AppLayout`, `../../components/ui` | Frontend | Active Frontend |
| [`tasktune-frontend/src/pages/employee/TaskDetails.jsx`](tasktune-frontend/src/pages/employee/TaskDetails.jsx) | `.jsx` | 789 | SPA page module (employee role/area): TaskDetails | exports: `TaskDetails` | `react`, `react-router-dom`, `../../layouts/AppLayout`, `../../components/ui` | Frontend | Active Frontend |
| [`tasktune-frontend/src/pages/executive/Dashboard.jsx`](tasktune-frontend/src/pages/executive/Dashboard.jsx) | `.jsx` | 303 | SPA page module (executive role/area): Dashboard | exports: `ExecutiveDashboard` | `react`, `../../layouts/AppLayout`, `../../components/ui`, `../../services/dashboardService` | Frontend | Active Frontend |
| [`tasktune-frontend/src/pages/executive/Reports.jsx`](tasktune-frontend/src/pages/executive/Reports.jsx) | `.jsx` | 928 | SPA page module (executive role/area): Reports | exports: `Reports` | `react`, `../../layouts/AppLayout`, `../../components/ui`, `../../services/reportService` | Frontend | Active Frontend |
| [`tasktune-frontend/src/pages/hr/CommunicationCenter.jsx`](tasktune-frontend/src/pages/hr/CommunicationCenter.jsx) | `.jsx` | 629 | SPA page module (hr role/area): CommunicationCenter | exports: `CommunicationCenter` | `react`, `../../layouts/AppLayout`, `../../components/ui`, `../../services/communicationService` | Frontend | Active Frontend |
| [`tasktune-frontend/src/pages/hr/Dashboard.jsx`](tasktune-frontend/src/pages/hr/Dashboard.jsx) | `.jsx` | 197 | SPA page module (hr role/area): Dashboard | exports: `HRDashboard` | `react`, `../../layouts/AppLayout`, `../../components/ui`, `../../services/dashboardService` | Frontend | Active Frontend |
| [`tasktune-frontend/src/pages/Landing.jsx`](tasktune-frontend/src/pages/Landing.jsx) | `.jsx` | 198 | SPA page module (pages role/area): Landing | exports: `Landing` | `react-router-dom`, `lucide-react`, `../contexts/ThemeContext` | Frontend | Active Frontend |
| [`tasktune-frontend/src/pages/onboarding/WorkspaceOnboarding.jsx`](tasktune-frontend/src/pages/onboarding/WorkspaceOnboarding.jsx) | `.jsx` | 501 | SPA page module (onboarding role/area): WorkspaceOnboarding | exports: `WorkspaceOnboarding` | `react`, `react-router-dom`, `lucide-react`, `../../services/onboardingService` | Frontend | Active Frontend |
| [`tasktune-frontend/src/pages/shared/AttendanceCenter.jsx`](tasktune-frontend/src/pages/shared/AttendanceCenter.jsx) | `.jsx` | 593 | SPA page module (shared role/area): AttendanceCenter | exports: `AttendanceCenter` | `react`, `../../layouts/AppLayout`, `../../components/ui`, `../../contexts/AuthContext` | Frontend | Active Frontend |
| [`tasktune-frontend/src/pages/shared/EmployeeProfile.jsx`](tasktune-frontend/src/pages/shared/EmployeeProfile.jsx) | `.jsx` | 389 | SPA page module (shared role/area): EmployeeProfile | exports: `EmployeeProfile` | `react`, `react-router-dom`, `../../layouts/AppLayout`, `../../components/ui` | Frontend | Active Frontend |
| [`tasktune-frontend/src/pages/shared/HRWorkforceCenter.jsx`](tasktune-frontend/src/pages/shared/HRWorkforceCenter.jsx) | `.jsx` | 226 | SPA page module (shared role/area): HRWorkforceCenter | exports: `HRWorkforceCenter` | `react`, `../../layouts/AppLayout`, `../../components/ui`, `../../services/hrWorkforceService` | Frontend | Active Frontend |
| [`tasktune-frontend/src/pages/shared/KnowledgeBase.jsx`](tasktune-frontend/src/pages/shared/KnowledgeBase.jsx) | `.jsx` | 757 | SPA page module (shared role/area): KnowledgeBase | exports: `KnowledgeBase` | `react`, `../../layouts/AppLayout`, `../../components/ui`, `../../services/knowledgeService` | Frontend | Active Frontend |
| [`tasktune-frontend/src/pages/shared/LeaveCenter.jsx`](tasktune-frontend/src/pages/shared/LeaveCenter.jsx) | `.jsx` | 591 | SPA page module (shared role/area): LeaveCenter | exports: `LeaveCenter` | `react`, `../../layouts/AppLayout`, `../../components/ui`, `../../contexts/AuthContext` | Frontend | Active Frontend |
| [`tasktune-frontend/src/pages/shared/Notifications.jsx`](tasktune-frontend/src/pages/shared/Notifications.jsx) | `.jsx` | 137 | SPA page module (shared role/area): Notifications | exports: `Notifications` | `react`, `../../layouts/AppLayout`, `../../components/ui`, `../../services/notificationService` | Frontend | Active Frontend |
| [`tasktune-frontend/src/pages/shared/OrgChart.jsx`](tasktune-frontend/src/pages/shared/OrgChart.jsx) | `.jsx` | 566 | SPA page module (shared role/area): OrgChart | exports: `OrgChart` | `react`, `react-router-dom`, `../../layouts/AppLayout`, `../../components/ui` | Frontend | Active Frontend |
| [`tasktune-frontend/src/pages/shared/PayrollCenter.jsx`](tasktune-frontend/src/pages/shared/PayrollCenter.jsx) | `.jsx` | 125 | SPA page module (shared role/area): PayrollCenter | exports: `PayrollCenter` | `react`, `../../layouts/AppLayout`, `../../components/ui`, `../../services/payrollService` | Frontend | Active Frontend |
| [`tasktune-frontend/src/pages/shared/Settings.jsx`](tasktune-frontend/src/pages/shared/Settings.jsx) | `.jsx` | 588 | SPA page module (shared role/area): Settings | exports: `Settings` | `react`, `../../contexts/AuthContext`, `../../contexts/ThemeContext`, `../../i18n/translations` | Frontend | Active Frontend |
| [`tasktune-frontend/src/pages/supervisor/Dashboard.jsx`](tasktune-frontend/src/pages/supervisor/Dashboard.jsx) | `.jsx` | 310 | SPA page module (supervisor role/area): Dashboard | exports: `SupervisorDashboard` | `react`, `react-router-dom`, `../../layouts/AppLayout`, `../../components/ui` | Frontend | Active Frontend |
| [`tasktune-frontend/src/pages/supervisor/TaskReview.jsx`](tasktune-frontend/src/pages/supervisor/TaskReview.jsx) | `.jsx` | 449 | SPA page module (supervisor role/area): TaskReview | exports: `TaskReview` | `react`, `react-router-dom`, `../../layouts/AppLayout`, `../../components/ui` | Frontend | Active Frontend |

#### Unit & Playwright E2E Tests (`src/test/`, `e2e/`) (18 files)

| File | Type | LOC | Purpose | Key Symbols / Tables | Dependencies | Role | Status |
|---|---|---:|---|---|---|---|---|
| [`tasktune-frontend/e2e/cloudflare-rc-journeys.spec.js`](tasktune-frontend/e2e/cloudflare-rc-journeys.spec.js) | `.js` | 233 | Playwright browser E2E suite/harness: cloudflare-rc-journeys.spec | — | `@playwright/test`, `./local-worker-server.mjs`, `../../workers/r4-2-gateway/src/core/totp_mfa.mjs`; API: `/api/auth/mfa/setup`, `/api/auth/mfa/enable`, `/api/auth/mfa/status` | Frontend Test | Test / Fixture |
| [`tasktune-frontend/e2e/commercial-journeys.spec.js`](tasktune-frontend/e2e/commercial-journeys.spec.js) | `.js` | 421 | Playwright browser E2E suite/harness: commercial-journeys.spec | — | `node:process`, `node:crypto`, `node:buffer`, `@playwright/test` | Frontend Test | Test / Fixture |
| [`tasktune-frontend/e2e/frontend-security.spec.js`](tasktune-frontend/e2e/frontend-security.spec.js) | `.js` | 190 | Playwright browser E2E suite/harness: frontend-security.spec | — | `node:process`, `node:crypto`, `node:buffer`, `@playwright/test` | Frontend Test | Test / Fixture |
| [`tasktune-frontend/e2e/local-worker-server.mjs`](tasktune-frontend/e2e/local-worker-server.mjs) | `.mjs` | 195 | Playwright browser E2E suite/harness: local-worker-server | exports: `startLocalRcServer` | `node:http`, `node:fs`, `node:path`, `node:url`; API: `/api/e2e/quarantine-upload`, `/api/e2e/quarantine-scan`, `/api/e2e/quarantine-download/` | Frontend Test | Active Frontend |
| [`tasktune-frontend/e2e/saas-20-journeys.spec.js`](tasktune-frontend/e2e/saas-20-journeys.spec.js) | `.js` | 519 | Playwright browser E2E suite/harness: saas-20-journeys.spec | exports: `caps` | `@playwright/test`, `node:buffer`, `node:fs`, `node:path`; API: `/api/__e2e/db-query${q}`, `/api/auth/login`, `/api/__e2e/mint-platform-token` | Frontend Test | Test / Fixture |
| [`tasktune-frontend/e2e/saas-3tenant-server.mjs`](tasktune-frontend/e2e/saas-3tenant-server.mjs) | `.mjs` | 321 | Playwright browser E2E suite/harness: saas-3tenant-server | exports: `startSaas3TenantServer` | `node:http`, `node:fs`, `node:path`, `node:url`; API: `/api/__e2e/`, `/api/__e2e/db-query`, `/api/__e2e/mint-platform-token` | Frontend Test | Active Frontend |
| [`tasktune-frontend/e2e/smoke.spec.js`](tasktune-frontend/e2e/smoke.spec.js) | `.js` | 22 | Playwright browser E2E suite/harness: smoke.spec | — | `node:process`, `@playwright/test` | Frontend Test | Test / Fixture |
| [`tasktune-frontend/src/test/AIControlPanel.test.jsx`](tasktune-frontend/src/test/AIControlPanel.test.jsx) | `.jsx` | 332 | Project file: AIControlPanel.test | — | `vitest`, `react-router-dom`, `@testing-library/react`, `@testing-library/user-event` | Frontend Test | Test / Fixture |
| [`tasktune-frontend/src/test/api.test.js`](tasktune-frontend/src/test/api.test.js) | `.js` | 97 | Project file: api.test | — | `vitest`, `axios`, `../services/api`, `../utils/authStorage` | Frontend Test | Test / Fixture |
| [`tasktune-frontend/src/test/enums.test.js`](tasktune-frontend/src/test/enums.test.js) | `.js` | 29 | Project file: enums.test | — | `vitest`, `../constants/enums` | Frontend Test | Test / Fixture |
| [`tasktune-frontend/src/test/mfaStepUp.test.js`](tasktune-frontend/src/test/mfaStepUp.test.js) | `.js` | 33 | Project file: mfaStepUp.test | — | `vitest`, `../contexts/AuthContext` | Frontend Test | Test / Fixture |
| [`tasktune-frontend/src/test/PhaseFSaasUi.test.jsx`](tasktune-frontend/src/test/PhaseFSaasUi.test.jsx) | `.jsx` | 122 | Project file: PhaseFSaasUi.test | — | `vitest`, `react-router-dom`, `@testing-library/react`, `@testing-library/user-event` | Frontend Test | Test / Fixture |
| [`tasktune-frontend/src/test/Plan1UiAndBlueprint.test.jsx`](tasktune-frontend/src/test/Plan1UiAndBlueprint.test.jsx) | `.jsx` | 125 | Project file: Plan1UiAndBlueprint.test | — | `react`, `vitest`, `@testing-library/react`, `@testing-library/user-event` | Frontend Test | Test / Fixture |
| [`tasktune-frontend/src/test/Rev4AlignmentUi.test.jsx`](tasktune-frontend/src/test/Rev4AlignmentUi.test.jsx) | `.jsx` | 179 | Project file: Rev4AlignmentUi.test | — | `vitest`, `react-router-dom`, `@testing-library/react`, `@testing-library/user-event` | Frontend Test | Test / Fixture |
| [`tasktune-frontend/src/test/ServiceNotice.test.jsx`](tasktune-frontend/src/test/ServiceNotice.test.jsx) | `.jsx` | 18 | Project file: ServiceNotice.test | — | `@testing-library/react`, `vitest`, `../components/ServiceNotice`, `../services/api` | Frontend Test | Test / Fixture |
| [`tasktune-frontend/src/test/setup.js`](tasktune-frontend/src/test/setup.js) | `.js` | 1 | Project file: setup | — | `@testing-library/jest-dom/vitest` | Frontend Test | Active Frontend |
| [`tasktune-frontend/src/test/UsageAndBilling.test.jsx`](tasktune-frontend/src/test/UsageAndBilling.test.jsx) | `.jsx` | 139 | Project file: UsageAndBilling.test | — | `vitest`, `react-router-dom`, `@testing-library/react`, `@testing-library/user-event` | Frontend Test | Test / Fixture |
| [`tasktune-frontend/src/test/WorkspaceOnboarding.test.jsx`](tasktune-frontend/src/test/WorkspaceOnboarding.test.jsx) | `.jsx` | 122 | Project file: WorkspaceOnboarding.test | — | `vitest`, `react-router-dom`, `@testing-library/react`, `@testing-library/user-event` | Frontend Test | Test / Fixture |

#### Other Frontend Files (2 files)

| File | Type | LOC | Purpose | Key Symbols / Tables | Dependencies | Role | Status |
|---|---|---:|---|---|---|---|---|
| [`tasktune-frontend/src/assets/react.svg`](tasktune-frontend/src/assets/react.svg) | `.svg` | 0 | Project file: react | — | — | Frontend | Active Frontend |
| [`tasktune-frontend/src/i18n/translations.js`](tasktune-frontend/src/i18n/translations.js) | `.js` | 208 | Project file: translations | exports: `SUPPORTED_LANGUAGES`, `TRANSLATIONS`, `getLanguageDirection`, `translate` | — | Frontend | Active Frontend |

### 54.5 Area B — Cloudflare Workers (`workers/`, 130 files)


#### Active Gateway Entry, Router & Config (`workers/r4-2-gateway/`) (6 files)

| File | Type | LOC | Purpose | Key Symbols / Tables | Dependencies | Role | Status |
|---|---|---:|---|---|---|---|---|
| [`workers/r4-2-gateway/src/index.mjs`](workers/r4-2-gateway/src/index.mjs) | `.mjs` | 24 | Project file: index | exports: `AbuseLimiterDO` | `./router.mjs`, `./core/abuse_limiter_do.mjs`, `./core/region_and_free_controls.mjs` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/p1_routes.mjs`](workers/r4-2-gateway/src/p1_routes.mjs) | `.mjs` | 1186 | Project file: p1_routes | exports: `handleP1D1Route` | `./core/d1_sql_repo.mjs`, `./core/organization_repo.mjs`, `./core/core_domain_repo.mjs`, `./core/task_workflow_repo.mjs`; API: `/api/settings`, `/api/bugs`, `/api/org-chart` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/router.mjs`](workers/r4-2-gateway/src/router.mjs) | `.mjs` | 580 | Project file: router | exports: `createR42Gateway` | `./core/auth_boundary.mjs`, `./core/audit.mjs`, `./core/d1_repo.mjs`, `./core/env.mjs`; API: `/api/health`, `/api/health/live`, `/api/health/ready` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/wrangler.saas.template.toml`](workers/r4-2-gateway/wrangler.saas.template.toml) | `.toml` | 146 | Verified $0 Free-tier Wrangler configuration template | — | — | Workers Gateway | Active Gateway |
| `workers/r4-2-gateway/wrangler.staging.toml` *(protected)* | `.toml` | 0 | Local/staging sensitive config (contents intentionally not read) | — | — | Sensitive Config | Local-only / Sensitive |
| [`workers/r4-2-gateway/wrangler.toml`](workers/r4-2-gateway/wrangler.toml) | `.toml` | 16 | Base Wrangler Worker configuration | — | — | Workers Gateway | Active Gateway |

#### Gateway Core — AI Registry, BYOK & SSRF (`src/core/ai/`) (5 files)

| File | Type | LOC | Purpose | Key Symbols / Tables | Dependencies | Role | Status |
|---|---|---:|---|---|---|---|---|
| [`workers/r4-2-gateway/src/core/ai/byok_vault.mjs`](workers/r4-2-gateway/src/core/ai/byok_vault.mjs) | `.mjs` | 194 | AI provider registry / BYOK / SSRF module: byok_vault | exports: `buildVaultAadV2`, `computeKeyFingerprint`, `encryptVaultSecretV2`, `decryptVaultSecretV2`, `assertConnectionAccessibleToActor`, `toSafeConnectionDto` | `../errors.mjs`, `../byok_crypto.mjs`, `../password_policy.mjs` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/ai/capabilities.mjs`](workers/r4-2-gateway/src/core/ai/capabilities.mjs) | `.mjs` | 87 | AI provider registry / BYOK / SSRF module: capabilities | exports: `AI_CAPABILITIES`, `AI_CAPABILITY_SET`, `CREDENTIAL_SELECTION_POLICIES`, `CREDENTIAL_SELECTION_POLICY_SET`, `CREDENTIAL_SOURCES`, `CREDENTIAL_SOURCE_SET` | `../errors.mjs` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/ai/egress_guard.mjs`](workers/r4-2-gateway/src/core/ai/egress_guard.mjs) | `.mjs` | 507 | AI provider registry / BYOK / SSRF module: egress_guard | exports: `isNonPublicIpv4`, `isNonPublicIpv6`, `isNonPublicIp`, `validateProviderBaseUrl`, `DnsRebindingGuard`, `executeHardenedAiEgress` | `../errors.mjs`, `../password_policy.mjs`, `../provider_egress.mjs`, `./capabilities.mjs` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/ai/provider_adapters.mjs`](workers/r4-2-gateway/src/core/ai/provider_adapters.mjs) | `.mjs` | 374 | AI provider registry / BYOK / SSRF module: provider_adapters | exports: `OpenAiCompatibleAdapter`, `AnthropicNativeAdapter`, `GeminiNativeAdapter`, `CohereNativeAdapter`, `LocalFakeAiAdapter`, `getProtocolAdapter` | `../errors.mjs`, `./egress_guard.mjs`, `./capabilities.mjs` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/ai/provider_registry_service.mjs`](workers/r4-2-gateway/src/core/ai/provider_registry_service.mjs) | `.mjs` | 1153 | AI provider registry / BYOK / SSRF module: provider_registry_service | exports: `listProviderCatalog`, `getTenantAiPolicy`, `upsertTenantAiPolicy`, `listConnectionsForActor`, `createByokConnection`, `rotateByokConnection` | `../errors.mjs`, `../rbac.mjs`, `./capabilities.mjs`, `./egress_guard.mjs`; API: `/api/ai/registry/catalog`, `/api/ai/registry/policy`, `/api/ai/registry/preferences/me` | Workers Gateway | Active Gateway |

#### Gateway Core — RAG & FTS5 (`src/core/rag/`) (1 files)

| File | Type | LOC | Purpose | Key Symbols / Tables | Dependencies | Role | Status |
|---|---|---:|---|---|---|---|---|
| [`workers/r4-2-gateway/src/core/rag/rag_profiles.mjs`](workers/r4-2-gateway/src/core/rag/rag_profiles.mjs) | `.mjs` | 550 | RAG embedding profile & FTS5 lexical module: rag_profiles | exports: `LEXICAL_SEARCH_DISCLOSURE`, `LocalDeterministicEmbeddingProvider`, `DisabledSemanticVectorStore`, `D1Fts5LexicalStore`, `sanitizeFts5Query`, `rebuildKnowledgeFts5` | `../errors.mjs`; API: `/api/knowledge/fts5/rebuild` | Workers Gateway | Active Gateway |

#### Gateway Core — Auth, Tenancy, Billing, Region, GDPR & Repos (`src/core/` & `src/agents/`) (35 files)

| File | Type | LOC | Purpose | Key Symbols / Tables | Dependencies | Role | Status |
|---|---|---:|---|---|---|---|---|
| [`workers/r4-2-gateway/src/agents/agents_2_to_5_ts.mjs`](workers/r4-2-gateway/src/agents/agents_2_to_5_ts.mjs) | `.mjs` | 325 | TypeScript gateway ports of Python agents 2–5 | exports: `extractJsonObject`, `mergeTokenUsage`, `runAgent2TaskGuidanceTs`, `runAgent3ProgressTrackingTs`, `buildEmployeeSummaries`, `runAgent4ReportTs` | `../core/provider_egress.mjs` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/abuse_limiter_do.mjs`](workers/r4-2-gateway/src/core/abuse_limiter_do.mjs) | `.mjs` | 153 | Gateway core service/repository: abuse_limiter_do | exports: `RISK_LOGIN_CHALLENGE_THRESHOLD`, `LocalAbuseLimiterStore`, `AbuseLimiterDO`, `getEuAbuseLimiterStub`, `assertAbuseRateLimit` | `./errors.mjs` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/audit.mjs`](workers/r4-2-gateway/src/core/audit.mjs) | `.mjs` | 31 | Gateway core service/repository: audit | exports: `InMemoryAuditLogger` | `./provider_egress.mjs` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/auth_boundary.mjs`](workers/r4-2-gateway/src/core/auth_boundary.mjs) | `.mjs` | 203 | Gateway core service/repository: auth_boundary | exports: `BlockedPasswordHasher`, `WebCryptoJwtService`, `InMemorySessionManager`, `InMemoryRefreshTokenRotator`, `InMemoryLoginLockout`, `UnconfiguredMfaVerifier` | `./errors.mjs` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/billing_service.mjs`](workers/r4-2-gateway/src/core/billing_service.mjs) | `.mjs` | 1039 | Gateway core service/repository: billing_service | exports: `signStripeWebhookPayload`, `verifyStripeSignature`, `scrubBillingPayload`, `resolveBillingProvider`, `getBillingAdapter`, `getBillingPlans` | `./errors.mjs`, `./password_policy.mjs`, `./entitlement_engine.mjs`, `./rbac.mjs`; API: `/api/billing/plans`, `/api/billing/summary`, `/api/billing/customer` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/byok_crypto.mjs`](workers/r4-2-gateway/src/core/byok_crypto.mjs) | `.mjs` | 111 | Gateway core service/repository: byok_crypto | exports: `resolveByokKeyring`, `encryptByokSecret`, `decryptByokSecret`, `rotateByokCiphertext` | `./errors.mjs` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/cf05_auth_service.mjs`](workers/r4-2-gateway/src/core/cf05_auth_service.mjs) | `.mjs` | 820 | Gateway core service/repository: cf05_auth_service | exports: `handlePersistentAuthRoute` | `./errors.mjs`, `./auth_boundary.mjs`, `./rbac.mjs`, `./d1_sql_repo.mjs`; API: `/api/auth/register`, `/api/auth/login`, `/api/auth/refresh-token` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/cf06_hybrid_rag.mjs`](workers/r4-2-gateway/src/core/cf06_hybrid_rag.mjs) | `.mjs` | 306 | Gateway core service/repository: cf06_hybrid_rag | exports: `cosineSimilarity`, `LocalVectorizeMockIndex`, `reciprocalRankFusion`, `hybridRagSearch`, `computeRetrievalMetrics`, `hybridRagSearchWithD1Acl` | `./errors.mjs` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/cf06_integrations.mjs`](workers/r4-2-gateway/src/core/cf06_integrations.mjs) | `.mjs` | 510 | Gateway core service/repository: cf06_integrations | exports: `signWebhookHmac`, `verifyWebhookHmac`, `sniffMimeType`, `createDeterministicMalwareScanner`, `uploadAttachmentToQuarantine`, `processMalwareScan` | `./errors.mjs`, `./password_policy.mjs`, `./tenant_lifecycle.mjs` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/cf06_quota_and_ai.mjs`](workers/r4-2-gateway/src/core/cf06_quota_and_ai.mjs) | `.mjs` | 596 | Gateway core service/repository: cf06_quota_and_ai | exports: `getTenantDailyAiLimit`, `reserveAiQuota`, `settleAiQuota`, `releaseAiQuota`, `callAiProviderAdapter`, `runDeferredTaskAiAction` | `./errors.mjs`, `./provider_egress.mjs`, `./entitlement_engine.mjs` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/control_plane_repo.mjs`](workers/r4-2-gateway/src/core/control_plane_repo.mjs) | `.mjs` | 1081 | Gateway core service/repository: control_plane_repo | exports: `getAvailableOnboardingPlans`, `createOnboardingWorkspace`, `getOnboardingState`, `updateOnboardingState`, `getMyTenantEntitlements`, `listTenantExportHistory` | `./errors.mjs`, `./password_policy.mjs`, `./platform_auth.mjs`, `./tenant_lifecycle.mjs`; API: `/api/platform/tenants`, `/api/platform/tenants/${created.companyId}`, `/api/platform/plans` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/core_domain_repo.mjs`](workers/r4-2-gateway/src/core/core_domain_repo.mjs) | `.mjs` | 274 | Gateway core service/repository: core_domain_repo | exports: `getOrgChart`, `listTaskDependencies`, `addTaskDependency`, `deleteTaskDependency` | `./errors.mjs` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/d1_repo.mjs`](workers/r4-2-gateway/src/core/d1_repo.mjs) | `.mjs` | 227 | Gateway core service/repository: d1_repo | exports: `InMemoryTenantStore`, `TenantScopedRepository` | `./errors.mjs` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/d1_sql_repo.mjs`](workers/r4-2-gateway/src/core/d1_sql_repo.mjs) | `.mjs` | 1230 | Gateway core service/repository: d1_sql_repo | exports: `requireD1`, `D1AuditLogger`, `D1TenantScopedRepository` | `./errors.mjs`, `./provider_egress.mjs`, `./p0_dto_mappers.mjs` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/entitlement_engine.mjs`](workers/r4-2-gateway/src/core/entitlement_engine.mjs) | `.mjs` | 343 | Gateway core service/repository: entitlement_engine | exports: `currentUtcMonthKey`, `resolveTenantEntitlementsMap`, `assertFeatureEnabled`, `assertWithinHardCap`, `reservePartitionedMeter`, `settlePartitionedMeter` | `./errors.mjs` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/env.mjs`](workers/r4-2-gateway/src/core/env.mjs) | `.mjs` | 27 | Gateway core service/repository: env | exports: `validateEnvBindings` | — | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/errors.mjs`](workers/r4-2-gateway/src/core/errors.mjs) | `.mjs` | 68 | Gateway core service/repository: errors | exports: `MAX_BODY_BYTES`, `GatewayError`, `getCorrelationId`, `jsonResponse`, `errorResponse`, `readBoundedBody` | `./observability.mjs` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/hmac.mjs`](workers/r4-2-gateway/src/core/hmac.mjs) | `.mjs` | 99 | Gateway core service/repository: hmac | exports: `REPLAY_WINDOW_SEC`, `fixedTimeEqualHex`, `signHmacEnvelopeV4`, `InMemoryReplayGuard`, `verifyHmacEnvelopeV4` | `./errors.mjs` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/observability.mjs`](workers/r4-2-gateway/src/core/observability.mjs) | `.mjs` | 125 | Gateway core service/repository: observability | exports: `DEFAULT_SECURITY_HEADERS`, `buildSecurityHeaders`, `parseOrCreateTraceparent`, `redactSensitiveData`, `emitStructuredLog` | — | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/organization_repo.mjs`](workers/r4-2-gateway/src/core/organization_repo.mjs) | `.mjs` | 95 | Gateway core service/repository: organization_repo | exports: `organizationQuery` | `./errors.mjs` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/p0_dto_mappers.mjs`](workers/r4-2-gateway/src/core/p0_dto_mappers.mjs) | `.mjs` | 275 | Gateway core service/repository: p0_dto_mappers | exports: `projectStatusToCode`, `parseProjectStatusInput`, `taskStatusToCode`, `parseTaskStatusInput`, `taskPriorityToCode`, `parseTaskPriorityInput` | `./errors.mjs` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/p1_identity_repo.mjs`](workers/r4-2-gateway/src/core/p1_identity_repo.mjs) | `.mjs` | 862 | Gateway core service/repository: p1_identity_repo | exports: `listUsers`, `listAssignableUsers`, `getUserProfile`, `createUser`, `updateUser`, `deactivateUser` | `./errors.mjs`, `./provider_egress.mjs` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/p2_collab_repo.mjs`](workers/r4-2-gateway/src/core/p2_collab_repo.mjs) | `.mjs` | 708 | Gateway core service/repository: p2_collab_repo | exports: `listCommunications`, `getCommunicationsOverview`, `createCommunication`, `listCommunicationApprovals`, `decideCommunicationApproval`, `getOutboxMetrics` | `./errors.mjs` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/p3_ai_kb_core_repo.mjs`](workers/r4-2-gateway/src/core/p3_ai_kb_core_repo.mjs) | `.mjs` | 849 | Gateway core service/repository: p3_ai_kb_core_repo | exports: `discoverProviderModels`, `upsertAiConfigWithByok`, `listAiLogs`, `getKbAssignees`, `listKbCollections`, `createKbCollection` | `./errors.mjs`, `./provider_egress.mjs`, `./byok_crypto.mjs` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/password_policy.mjs`](workers/r4-2-gateway/src/core/password_policy.mjs) | `.mjs` | 88 | Gateway core service/repository: password_policy | exports: `CURRENT_PBKDF2_ITERATIONS`, `MAX_PASSWORD_LENGTH`, `constantTimeEqualBytes`, `hashPassword`, `verifyPassword`, `sha256Hex` | `../../../es2-feasibility/src/bcrypt_pure.mjs` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/platform_auth.mjs`](workers/r4-2-gateway/src/core/platform_auth.mjs) | `.mjs` | 70 | Gateway core service/repository: platform_auth | exports: `resolvePlatformContextFromBearer`, `requirePlatformWriteRole`, `requireAuditReason` | `./errors.mjs` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/provider_egress.mjs`](workers/r4-2-gateway/src/core/provider_egress.mjs) | `.mjs` | 59 | Gateway core service/repository: provider_egress | exports: `callProviderWithRetry`, `DEFAULT_BASE_URLS`, `SUPPORTED_PROVIDERS`, `UNTRUSTED_DATA_POLICY`, `buildProviderRequest`, `redactSecrets` | `../../../r4-1-bench/src/agent1_ts.mjs` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/rate_limit.mjs`](workers/r4-2-gateway/src/core/rate_limit.mjs) | `.mjs` | 25 | Gateway core service/repository: rate_limit | exports: `InMemoryRateLimiter` | `./errors.mjs` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/rbac.mjs`](workers/r4-2-gateway/src/core/rbac.mjs) | `.mjs` | 77 | Gateway core service/repository: rbac | exports: `createTenantContext`, `resolveTenantContextFromBearer`, `requireRole`, `assertBodyTenantMatches` | `./errors.mjs` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/region_and_free_controls.mjs`](workers/r4-2-gateway/src/core/region_and_free_controls.mjs) | `.mjs` | 486 | Gateway core service/repository: region_and_free_controls | exports: `resolveTenantDb`, `PortableTenantRepository`, `createProfiledDbProxy`, `getTenantRegionConfig`, `updateTenantRegionConfig`, `consumeTenantD1WriteQuota` | `./errors.mjs`, `./password_policy.mjs`, `./cf06_integrations.mjs`, `./d1_sql_repo.mjs`; API: `/api/tenant-export/`, `/api/gdpr/`, `/api/auth/logout` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/task_workflow_repo.mjs`](workers/r4-2-gateway/src/core/task_workflow_repo.mjs) | `.mjs` | 124 | Gateway core service/repository: task_workflow_repo | exports: `getTaskProgress`, `submitTaskProgress`, `getTaskGuidance`, `updateTaskGuidance`, `getLatestProgressAnalysis` | `./errors.mjs` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/tenant_lifecycle.mjs`](workers/r4-2-gateway/src/core/tenant_lifecycle.mjs) | `.mjs` | 108 | Gateway core service/repository: tenant_lifecycle | exports: `LIFECYCLE_STATES`, `ACTION_CLASSES`, `ALLOWED_TRANSITIONS`, `canTransition`, `assertLifecycleTransition`, `isActionAllowedInLifecycle` | `./errors.mjs`, `${fromState}`; API: `/api/tenant-export`, `/api/billing`, `/api/auth/workspaces` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/totp_mfa.mjs`](workers/r4-2-gateway/src/core/totp_mfa.mjs) | `.mjs` | 87 | Gateway core service/repository: totp_mfa | exports: `generateTotpSecret`, `decodeBase32`, `generateTotpCode`, `verifyTotpCode`, `generateRecoveryCodes` | `./password_policy.mjs` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/turnstile.mjs`](workers/r4-2-gateway/src/core/turnstile.mjs) | `.mjs` | 263 | Gateway core service/repository: turnstile | exports: `TURNSTILE_SITEVERIFY_URL`, `TURNSTILE_MAX_TOKEN_AGE_MS`, `TURNSTILE_REPLAY_TTL_MS`, `TURNSTILE_TIMEOUT_MS`, `TURNSTILE_DUMMY_KEYS`, `resolveTurnstileMode` | `./errors.mjs`, `./password_policy.mjs` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/src/core/vendor_adapters.mjs`](workers/r4-2-gateway/src/core/vendor_adapters.mjs) | `.mjs` | 162 | Gateway core service/repository: vendor_adapters | exports: `resolveEmailProviderMode`, `LocalFakeEmailProvider`, `DisabledEmailProvider`, `createEmailProvider`, `resolveScannerMode`, `createMalwareScannerAdapter` | `./errors.mjs`, `./cf06_integrations.mjs`, `./turnstile.mjs`, `./ai/capabilities.mjs` | Workers Gateway | Active Gateway |

#### Gateway SQL Migrations (`workers/r4-2-gateway/migrations/`, `0005`–`0019`) (15 files)

| File | Type | LOC | Purpose | Key Symbols / Tables | Dependencies | Role | Status |
|---|---|---:|---|---|---|---|---|
| [`workers/r4-2-gateway/migrations/0005_p1_schema_parity.sql`](workers/r4-2-gateway/migrations/0005_p1_schema_parity.sql) | `.sql` | 17 | Project file: 0005_p1_schema_parity | — | — | Migration / SQL | Active Migration |
| [`workers/r4-2-gateway/migrations/0006_wave2_schema_foundation.sql`](workers/r4-2-gateway/migrations/0006_wave2_schema_foundation.sql) | `.sql` | 398 | Schema/SQL defining departments, positions, user_org_assignments, bugs... | tables: `departments`, `positions`, `user_org_assignments`, `bugs`, `task_dependencies`, `notifications`, `settings`, `role_permissions` | — | Migration / SQL | Active Migration |
| [`workers/r4-2-gateway/migrations/0007_daily_request_usage.sql`](workers/r4-2-gateway/migrations/0007_daily_request_usage.sql) | `.sql` | 6 | Schema/SQL defining daily_request_usage | tables: `daily_request_usage` | — | Migration / SQL | Active Migration |
| [`workers/r4-2-gateway/migrations/0008_task_creators.sql`](workers/r4-2-gateway/migrations/0008_task_creators.sql) | `.sql` | 10 | Schema/SQL defining task_creators | tables: `task_creators` | — | Migration / SQL | Active Migration |
| [`workers/r4-2-gateway/migrations/0009_user_settings.sql`](workers/r4-2-gateway/migrations/0009_user_settings.sql) | `.sql` | 9 | Schema/SQL defining user_settings | tables: `user_settings` | — | Migration / SQL | Active Migration |
| [`workers/r4-2-gateway/migrations/0010_core_domain_parity.sql`](workers/r4-2-gateway/migrations/0010_core_domain_parity.sql) | `.sql` | 51 | Schema/SQL defining employee_reporting_lines, task_dependency_ids | tables: `employee_reporting_lines`, `task_dependency_ids` | — | Migration / SQL | Active Migration |
| [`workers/r4-2-gateway/migrations/0011_task_progress_and_guidance.sql`](workers/r4-2-gateway/migrations/0011_task_progress_and_guidance.sql) | `.sql` | 39 | Schema/SQL defining task_progress_updates, task_ai_artifacts | tables: `task_progress_updates`, `task_ai_artifacts` | — | Migration / SQL | Active Migration |
| [`workers/r4-2-gateway/migrations/0012_cf05_auth_sessions_mfa_tokens.sql`](workers/r4-2-gateway/migrations/0012_cf05_auth_sessions_mfa_tokens.sql) | `.sql` | 64 | Schema/SQL defining user_sessions, user_mfa_settings, account_security_tokens, auth_lockout_state | tables: `user_sessions`, `user_mfa_settings`, `account_security_tokens`, `auth_lockout_state` | — | Migration / SQL | Active Migration |
| [`workers/r4-2-gateway/migrations/0013_cf06_billing_quota_files_jobs.sql`](workers/r4-2-gateway/migrations/0013_cf06_billing_quota_files_jobs.sql) | `.sql` | 155 | Schema/SQL defining subscription_plans, tenant_subscriptions, daily_ai_token_usage, ai_quota_reservations... | tables: `subscription_plans`, `tenant_subscriptions`, `daily_ai_token_usage`, `ai_quota_reservations`, `ai_usage_ledger`, `task_attachments`, `async_jobs`, `billing_invoices` | — | Migration / SQL | Active Migration |
| [`workers/r4-2-gateway/migrations/0014_saas_identity_control_plane.sql`](workers/r4-2-gateway/migrations/0014_saas_identity_control_plane.sql) | `.sql` | 215 | Schema/SQL defining identities, tenant_memberships, tenant_lifecycle, onboarding_states... | tables: `identities`, `tenant_memberships`, `tenant_lifecycle`, `onboarding_states`, `plan_features`, `tenant_entitlement_overrides`, `tenant_exports`, `platform_admins` | — | Migration / SQL | Active Migration |
| [`workers/r4-2-gateway/migrations/0015_billing_webhooks_and_entitlement_meters.sql`](workers/r4-2-gateway/migrations/0015_billing_webhooks_and_entitlement_meters.sql) | `.sql` | 116 | Schema/SQL defining billing_customers, billing_checkout_sessions, billing_webhook_events, billing_refunds... | tables: `billing_customers`, `billing_checkout_sessions`, `billing_webhook_events`, `billing_refunds`, `billing_invoice_extras`, `tenant_subscription_billing_meta`, `tenant_usage_counters` | — | Migration / SQL | Active Migration |
| [`workers/r4-2-gateway/migrations/0016_ai_provider_registry_and_byok_vault.sql`](workers/r4-2-gateway/migrations/0016_ai_provider_registry_and_byok_vault.sql) | `.sql` | 172 | Schema/SQL defining ai_provider_catalog, ai_model_catalog, ai_tenant_policy, ai_provider_connections... | tables: `ai_provider_catalog`, `ai_model_catalog`, `ai_tenant_policy`, `ai_provider_connections`, `ai_user_preferences`, `ai_capability_bindings`, `ai_capability_probe_results` | — | Migration / SQL | Active Migration |
| [`workers/r4-2-gateway/migrations/0017_ai_usage_attribution_and_egress_audit.sql`](workers/r4-2-gateway/migrations/0017_ai_usage_attribution_and_egress_audit.sql) | `.sql` | 60 | Schema/SQL defining ai_request_audit_metadata, ai_egress_audit_events | tables: `ai_request_audit_metadata`, `ai_egress_audit_events` | — | Migration / SQL | Active Migration |
| [`workers/r4-2-gateway/migrations/0018_rag_embedding_profiles_and_fts5.sql`](workers/r4-2-gateway/migrations/0018_rag_embedding_profiles_and_fts5.sql) | `.sql` | 78 | Schema/SQL defining knowledge_collection_profiles, knowledge_chunks_fts | tables: `knowledge_collection_profiles`, `knowledge_chunks_fts` | — | Migration / SQL | Active Migration |
| [`workers/r4-2-gateway/migrations/0019_tenant_regions_quotas_and_gdpr.sql`](workers/r4-2-gateway/migrations/0019_tenant_regions_quotas_and_gdpr.sql) | `.sql` | 52 | Schema/SQL defining tenant_region_config, tenant_daily_d1_usage, gdpr_user_requests | tables: `tenant_region_config`, `tenant_daily_d1_usage`, `gdpr_user_requests` | — | Migration / SQL | Active Migration |

#### Gateway Scripts & Tests (`scripts/`, `tests/`) (25 files)

| File | Type | LOC | Purpose | Key Symbols / Tables | Dependencies | Role | Status |
|---|---|---:|---|---|---|---|---|
| [`workers/r4-2-gateway/scripts/auth_cpu_benchmark.mjs`](workers/r4-2-gateway/scripts/auth_cpu_benchmark.mjs) | `.mjs` | 147 | Project file: auth_cpu_benchmark | exports: `runLocalAuthBenchmark` | `node:path`, `node:url`, `../src/core/password_policy.mjs` | Workers Gateway | Active Gateway |
| [`workers/r4-2-gateway/tests/cf03_core_domain.test.mjs`](workers/r4-2-gateway/tests/cf03_core_domain.test.mjs) | `.mjs` | 130 | Gateway unit/integration/isolation test: cf03_core_domain.test | — | `node:test`, `node:assert/strict`, `node:fs`, `../../es2-feasibility/src/d1_adapter_and_workloads.mjs`; API: `/api/org-chart`, `/api/tasks/101/dependencies`, `/api/tasks/102/dependencies` | Test | Test / Fixture |
| [`workers/r4-2-gateway/tests/cf04_p0_tasks_collab.test.mjs`](workers/r4-2-gateway/tests/cf04_p0_tasks_collab.test.mjs) | `.mjs` | 342 | Gateway unit/integration/isolation test: cf04_p0_tasks_collab.test | — | `node:test`, `node:assert/strict`, `node:fs`, `../../es2-feasibility/src/d1_adapter_and_workloads.mjs`; API: `/api/projects`, `/api/projects/2`, `/api/projects/1` | Test | Test / Fixture |
| [`workers/r4-2-gateway/tests/cf04_p1_identity_rbac.test.mjs`](workers/r4-2-gateway/tests/cf04_p1_identity_rbac.test.mjs) | `.mjs` | 230 | Gateway unit/integration/isolation test: cf04_p1_identity_rbac.test | — | `node:test`, `node:assert/strict`, `node:fs`, `../../es2-feasibility/src/d1_adapter_and_workloads.mjs`; API: `/api/users`, `/api/users/assignable`, `/api/users/14` | Test | Test / Fixture |
| [`workers/r4-2-gateway/tests/cf04_p2_collab_notifications.test.mjs`](workers/r4-2-gateway/tests/cf04_p2_collab_notifications.test.mjs) | `.mjs` | 179 | Gateway unit/integration/isolation test: cf04_p2_collab_notifications.test | — | `node:test`, `node:assert/strict`, `node:fs`, `../../es2-feasibility/src/d1_adapter_and_workloads.mjs`; API: `/api/communications`, `/api/communications/overview`, `/api/communications/recommendation` | Test | Test / Fixture |
| [`workers/r4-2-gateway/tests/cf04_p3_ai_kb_core.test.mjs`](workers/r4-2-gateway/tests/cf04_p3_ai_kb_core.test.mjs) | `.mjs` | 183 | Gateway unit/integration/isolation test: cf04_p3_ai_kb_core.test | — | `node:test`, `node:assert/strict`, `node:fs`, `../../es2-feasibility/src/d1_adapter_and_workloads.mjs`; API: `/api/ai/models/discover`, `/api/ai/config`, `/api/ai/logs` | Test | Test / Fixture |
| [`workers/r4-2-gateway/tests/cf04_security_center_sessions.test.mjs`](workers/r4-2-gateway/tests/cf04_security_center_sessions.test.mjs) | `.mjs` | 119 | Gateway unit/integration/isolation test: cf04_security_center_sessions.test | — | `node:test`, `node:assert/strict`, `node:fs`, `../../es2-feasibility/src/d1_adapter_and_workloads.mjs`; API: `/api/auth/login`, `/api/security/tenant-sessions`, `/api/security/tenant-sessions/${emp.sessionId}` | Test | Test / Fixture |
| [`workers/r4-2-gateway/tests/cf05_auth_security.test.mjs`](workers/r4-2-gateway/tests/cf05_auth_security.test.mjs) | `.mjs` | 181 | Gateway unit/integration/isolation test: cf05_auth_security.test | — | `node:test`, `node:assert/strict`, `node:fs`, `../../es2-feasibility/src/d1_adapter_and_workloads.mjs`; API: `/api/auth/register`, `/api/auth/login`, `/api/auth/refresh-token` | Test | Test / Fixture |
| [`workers/r4-2-gateway/tests/cf05_password_policy.test.mjs`](workers/r4-2-gateway/tests/cf05_password_policy.test.mjs) | `.mjs` | 58 | Gateway unit/integration/isolation test: cf05_password_policy.test | — | `node:test`, `node:assert/strict`, `../src/core/password_policy.mjs`, `../../es2-feasibility/src/bcrypt_pure.mjs` | Test | Test / Fixture |
| [`workers/r4-2-gateway/tests/cf06_integrations_and_quota.test.mjs`](workers/r4-2-gateway/tests/cf06_integrations_and_quota.test.mjs) | `.mjs` | 233 | Gateway unit/integration/isolation test: cf06_integrations_and_quota.test | — | `node:test`, `node:assert/strict`, `node:fs`, `../../es2-feasibility/src/d1_adapter_and_workloads.mjs` | Test | Test / Fixture |
| [`workers/r4-2-gateway/tests/cf06_multilingual_rag_eval.test.mjs`](workers/r4-2-gateway/tests/cf06_multilingual_rag_eval.test.mjs) | `.mjs` | 146 | Gateway unit/integration/isolation test: cf06_multilingual_rag_eval.test | — | `node:test`, `node:assert/strict`, `../src/core/cf06_hybrid_rag.mjs` | Test | Test / Fixture |
| [`workers/r4-2-gateway/tests/fixtures/rag_en_ar_ground_truth.json`](workers/r4-2-gateway/tests/fixtures/rag_en_ar_ground_truth.json) | `.json` | 55 | Gateway unit/integration/isolation test: rag_en_ar_ground_truth | — | — | Test | Test / Fixture |
| [`workers/r4-2-gateway/tests/isolation/tenant_isolation_17_families.test.mjs`](workers/r4-2-gateway/tests/isolation/tenant_isolation_17_families.test.mjs) | `.mjs` | 379 | Gateway unit/integration/isolation test: tenant_isolation_17_families.test | — | `node:test`, `node:assert/strict`, `node:fs`, `../../../es2-feasibility/src/d1_adapter_and_workloads.mjs`; API: `/api/projects`, `/api/projects/1`, `/api/users` | Test | Test / Fixture |
| [`workers/r4-2-gateway/tests/isolation/tenant_isolation_r7_family18.test.mjs`](workers/r4-2-gateway/tests/isolation/tenant_isolation_r7_family18.test.mjs) | `.mjs` | 197 | Gateway unit/integration/isolation test: tenant_isolation_r7_family18.test | — | `node:test`, `node:assert/strict`, `node:crypto`, `node:fs`; API: `/api/ai/registry/policy`, `/api/ai/registry/connections/workspace`, `/api/ai/registry/connections/personal` | Test | Test / Fixture |
| [`workers/r4-2-gateway/tests/notification.test.mjs`](workers/r4-2-gateway/tests/notification.test.mjs) | `.mjs` | 224 | Gateway unit/integration/isolation test: notification.test | — | `node:test`, `node:assert/strict`, `../../es2-feasibility/src/d1_adapter_and_workloads.mjs`, `node:fs` | Test | Test / Fixture |
| [`workers/r4-2-gateway/tests/phase_b_partial_parity.test.mjs`](workers/r4-2-gateway/tests/phase_b_partial_parity.test.mjs) | `.mjs` | 365 | Gateway unit/integration/isolation test: phase_b_partial_parity.test | — | `node:test`, `node:assert/strict`, `node:fs`, `../../es2-feasibility/src/d1_adapter_and_workloads.mjs`; API: `/api/health`, `/api/ai/models`, `/api/ai/usage-by-key` | Test | Test / Fixture |
| [`workers/r4-2-gateway/tests/phase_c_control_plane.test.mjs`](workers/r4-2-gateway/tests/phase_c_control_plane.test.mjs) | `.mjs` | 219 | Gateway unit/integration/isolation test: phase_c_control_plane.test | exports: `suspRes` | `node:test`, `node:assert/strict`, `node:fs`, `../../es2-feasibility/src/d1_adapter_and_workloads.mjs`; API: `/api/onboarding/plans`, `/api/onboarding/workspaces`, `/api/onboarding/state` | Test | Test / Fixture |
| [`workers/r4-2-gateway/tests/phase_d_billing_entitlements.test.mjs`](workers/r4-2-gateway/tests/phase_d_billing_entitlements.test.mjs) | `.mjs` | 394 | Gateway unit/integration/isolation test: phase_d_billing_entitlements.test | — | `node:test`, `node:assert/strict`, `node:fs`, `../../es2-feasibility/src/d1_adapter_and_workloads.mjs`; API: `/api/billing/webhooks`, `/api/users`, `/api/projects` | Test | Test / Fixture |
| [`workers/r4-2-gateway/tests/phase_e_integrations_rag.test.mjs`](workers/r4-2-gateway/tests/phase_e_integrations_rag.test.mjs) | `.mjs` | 383 | Gateway unit/integration/isolation test: phase_e_integrations_rag.test | — | `node:test`, `node:assert/strict`, `node:fs`, `../../es2-feasibility/src/d1_adapter_and_workloads.mjs`; API: `/api/tasks/1/attachments`, `/api/tasks/1/attachments/${att.attachmentId}`, `/api/internal/scan-callback` | Test | Test / Fixture |
| [`workers/r4-2-gateway/tests/phase_g_recovery_faults.test.mjs`](workers/r4-2-gateway/tests/phase_g_recovery_faults.test.mjs) | `.mjs` | 223 | Gateway unit/integration/isolation test: phase_g_recovery_faults.test | — | `node:test`, `node:assert/strict`, `node:crypto`, `node:fs` | Test | Test / Fixture |
| [`workers/r4-2-gateway/tests/r4_2_gateway.test.mjs`](workers/r4-2-gateway/tests/r4_2_gateway.test.mjs) | `.mjs` | 167 | Gateway unit/integration/isolation test: r4_2_gateway.test | — | `node:assert/strict`, `node:test`, `../src/router.mjs`, `../src/core/auth_boundary.mjs` | Test | Test / Fixture |
| [`workers/r4-2-gateway/tests/rev4_r1_ai_registry_byok.test.mjs`](workers/r4-2-gateway/tests/rev4_r1_ai_registry_byok.test.mjs) | `.mjs` | 510 | Gateway unit/integration/isolation test: rev4_r1_ai_registry_byok.test | — | `node:test`, `node:assert/strict`, `node:fs`, `../../es2-feasibility/src/d1_adapter_and_workloads.mjs`; API: `/api/ai/registry/catalog`, `/api/ai/registry/connections/personal`, `/api/ai/registry/connections/workspace` | Test | Test / Fixture |
| [`workers/r4-2-gateway/tests/rev4_r2_r3_r4_r5_integration.test.mjs`](workers/r4-2-gateway/tests/rev4_r2_r3_r4_r5_integration.test.mjs) | `.mjs` | 441 | Gateway unit/integration/isolation test: rev4_r2_r3_r4_r5_integration.test | — | `node:test`, `node:assert/strict`, `node:fs`, `../../es2-feasibility/src/d1_adapter_and_workloads.mjs`; API: `/api/knowledge/collections`, `/api/knowledge/collections/${colA.collectionId}/profile`, `/api/knowledge/collections/${colA.collectionId}/reindex` | Test | Test / Fixture |
| [`workers/r4-2-gateway/tests/seed_eu_staging_12_tenants.test.mjs`](workers/r4-2-gateway/tests/seed_eu_staging_12_tenants.test.mjs) | `.mjs` | 368 | Gateway unit/integration/isolation test: seed_eu_staging_12_tenants.test | exports: `generateSyntheticSeedBundle`, `generateSyntheticResetSql` | `node:assert/strict`, `node:fs`, `node:child_process`, `node:os` | Test | Test / Fixture |
| [`workers/r4-2-gateway/tests/x1_identity_isolation.test.mjs`](workers/r4-2-gateway/tests/x1_identity_isolation.test.mjs) | `.mjs` | 213 | Gateway unit/integration/isolation test: x1_identity_isolation.test | — | `node:test`, `node:assert/strict`, `node:fs`, `../../es2-feasibility/src/d1_adapter_and_workloads.mjs`; API: `/api/onboarding/workspaces`, `/api/projects`, `/api/users/${wsB.ownerUserId}` | Test | Test / Fixture |

#### Earlier Workers — `workers/api/`, `es2-feasibility/`, `r4-1-bench/` (43 files)

| File | Type | LOC | Purpose | Key Symbols / Tables | Dependencies | Role | Status |
|---|---|---:|---|---|---|---|---|
| [`workers/.gitignore`](workers/.gitignore) | `(no ext)` | 0 | Project file: .gitignore | — | — | Workers Gateway | Active Config / Doc |
| [`workers/api/migrations/0001_initial_d1_schema.sql`](workers/api/migrations/0001_initial_d1_schema.sql) | `.sql` | 150 | Schema/SQL defining companies, users, refresh_tokens, projects... | tables: `companies`, `users`, `refresh_tokens`, `projects`, `tasks`, `task_comments`, `ai_configurations`, `outbox_events` | — | Migration / SQL | Prototype / Benchmark |
| [`workers/api/migrations/0002_schema_migrations_and_tracking.sql`](workers/api/migrations/0002_schema_migrations_and_tracking.sql) | `.sql` | 13 | Schema/SQL defining schema_migrations | tables: `schema_migrations` | — | Migration / SQL | Prototype / Benchmark |
| [`workers/api/migrations/0003_subtasks_and_conversations.sql`](workers/api/migrations/0003_subtasks_and_conversations.sql) | `.sql` | 50 | Schema/SQL defining subtasks, ai_conversations, ai_messages | tables: `subtasks`, `ai_conversations`, `ai_messages` | — | Migration / SQL | Prototype / Benchmark |
| [`workers/api/migrations/0004_knowledge_rag_and_quotas.sql`](workers/api/migrations/0004_knowledge_rag_and_quotas.sql) | `.sql` | 40 | Schema/SQL defining knowledge_collections, knowledge_chunks, tenant_quotas | tables: `knowledge_collections`, `knowledge_chunks`, `tenant_quotas` | — | Migration / SQL | Prototype / Benchmark |
| [`workers/api/src/app.mjs`](workers/api/src/app.mjs) | `.mjs` | 388 | Project file: app | exports: `createCoreApiApp` | `./repositories/tenant_scoped_repo.mjs`, `./middleware/auth.mjs`, `./validation/dtos.mjs`, `../../es2-feasibility/src/byok_keyring_crypto.mjs`; API: `/api/health/live`, `/api/health/ready`, `/api/attachments` | Workers Gateway | Prototype / Benchmark |
| [`workers/api/src/index.mjs`](workers/api/src/index.mjs) | `.mjs` | 35 | Project file: index | exports: `TenantRateLimiterDO` | `./app.mjs`, `./middleware/auth.mjs`, `./ports/password_hasher.mjs`, `../../es2-feasibility/src/bcrypt_pure.mjs` | Workers Gateway | Prototype / Benchmark |
| [`workers/api/src/middleware/auth.mjs`](workers/api/src/middleware/auth.mjs) | `.mjs` | 35 | Project file: auth | exports: `createJwtTenantResolver`, `requireRole` | `../../../es2-feasibility/src/jwt_and_tenancy.mjs` | Workers Gateway | Prototype / Benchmark |
| [`workers/api/src/middleware/quota_guard.mjs`](workers/api/src/middleware/quota_guard.mjs) | `.mjs` | 17 | Project file: quota_guard | exports: `evaluateQuotaDecision` | — | Workers Gateway | Prototype / Benchmark |
| [`workers/api/src/ports/password_hasher.mjs`](workers/api/src/ports/password_hasher.mjs) | `.mjs` | 43 | Project file: password_hasher | exports: `PasswordHasherPort`, `createLegacyBcryptOnlyAdapter` | — | Workers Gateway | Prototype / Benchmark |
| [`workers/api/src/repositories/tenant_scoped_repo.mjs`](workers/api/src/repositories/tenant_scoped_repo.mjs) | `.mjs` | 386 | Project file: tenant_scoped_repo | exports: `TenantScopedD1Repository` | — | Workers Gateway | Prototype / Benchmark |
| [`workers/api/src/services/agent_gateway_client.mjs`](workers/api/src/services/agent_gateway_client.mjs) | `.mjs` | 76 | Project file: agent_gateway_client | exports: `signAgentEnvelope`, `createAgentGatewayClient` | — | Workers Gateway | Prototype / Benchmark |
| [`workers/api/src/services/rag_engine.mjs`](workers/api/src/services/rag_engine.mjs) | `.mjs` | 242 | Project file: rag_engine | exports: `EMBEDDING_DIM`, `tokenizeMultilingual`, `embedText384`, `cosineSimilarity`, `chunkDocument`, `detectLanguage` | — | Workers Gateway | Prototype / Benchmark |
| [`workers/api/src/services/rag_engine_v2_baseline.mjs`](workers/api/src/services/rag_engine_v2_baseline.mjs) | `.mjs` | 184 | Project file: rag_engine_v2_baseline | exports: `EMBEDDING_DIM`, `tokenizeMultilingual`, `embedText384`, `cosineSimilarity`, `chunkDocument`, `detectLanguage` | — | Workers Gateway | Prototype / Benchmark |
| [`workers/api/src/services/rag_engine_v3_baseline.mjs`](workers/api/src/services/rag_engine_v3_baseline.mjs) | `.mjs` | 219 | Project file: rag_engine_v3_baseline | exports: `EMBEDDING_DIM`, `tokenizeMultilingual`, `embedText384`, `cosineSimilarity`, `chunkDocument`, `detectLanguage` | — | Workers Gateway | Prototype / Benchmark |
| [`workers/api/src/validation/dtos.mjs`](workers/api/src/validation/dtos.mjs) | `.mjs` | 109 | Project file: dtos | exports: `validateCreateProject`, `validateCreateTask`, `validateUpdateTaskStatus`, `validateCreateComment`, `validateUpsertAiConfig`, `validateCreateSubtask` | — | Workers Gateway | Prototype / Benchmark |
| [`workers/api/tests/es3_es5_slice.test.mjs`](workers/api/tests/es3_es5_slice.test.mjs) | `.mjs` | 484 | Project file: es3_es5_slice.test | — | `node:test`, `node:assert/strict`, `node:fs`, `node:path` | Test | Prototype / Benchmark |
| [`workers/api/tests/es8_rag_and_quota.test.mjs`](workers/api/tests/es8_rag_and_quota.test.mjs) | `.mjs` | 156 | Project file: es8_rag_and_quota.test | — | `node:test`, `node:assert/strict`, `node:fs`, `node:path` | Test | Prototype / Benchmark |
| [`workers/api/tests/es8_rag_dev_eval.test.mjs`](workers/api/tests/es8_rag_dev_eval.test.mjs) | `.mjs` | 166 | Project file: es8_rag_dev_eval.test | — | `node:test`, `node:assert/strict`, `../src/services/rag_engine_v2_baseline.mjs`, `../src/services/rag_engine.mjs` | Test | Prototype / Benchmark |
| [`workers/api/tests/es8_rag_holdout_eval.test.mjs`](workers/api/tests/es8_rag_holdout_eval.test.mjs) | `.mjs` | 183 | Project file: es8_rag_holdout_eval.test | — | `node:test`, `node:assert/strict`, `../src/services/rag_engine.mjs` | Test | Prototype / Benchmark |
| [`workers/api/tests/es8_rag_holdout_v2_eval.test.mjs`](workers/api/tests/es8_rag_holdout_v2_eval.test.mjs) | `.mjs` | 113 | Project file: es8_rag_holdout_v2_eval.test | — | `node:test`, `node:assert/strict`, `../src/services/rag_engine_v2_baseline.mjs`, `../src/services/rag_engine_v3_baseline.mjs` | Test | Prototype / Benchmark |
| [`workers/api/tests/es8_rag_quality_eval.test.mjs`](workers/api/tests/es8_rag_quality_eval.test.mjs) | `.mjs` | 177 | Project file: es8_rag_quality_eval.test | — | `node:test`, `node:assert/strict`, `node:fs`, `node:path` | Test | Prototype / Benchmark |
| [`workers/api/wrangler.toml`](workers/api/wrangler.toml) | `.toml` | 23 | Base Wrangler Worker configuration | — | — | Workers Gateway | Prototype / Benchmark |
| [`workers/es2-feasibility/python-agent-probe/pyproject.toml`](workers/es2-feasibility/python-agent-probe/pyproject.toml) | `.toml` | 24 | Project file: pyproject | — | — | Workers Gateway | Prototype / Benchmark |
| [`workers/es2-feasibility/python-agent-probe/src/direct_llm_http.py`](workers/es2-feasibility/python-agent-probe/src/direct_llm_http.py) | `.py` | 339 | Project file: direct_llm_http | classes: `LLMConfig`, `LLMResult`; fn: `redact_secrets`, `validate_workers_egress_url`, `estimate_cost_usd`, `build_provider_request`, `parse_non_stream_response` | `__future__`, `asyncio`, `ipaddress`, `json` | Workers Gateway | Prototype / Benchmark |
| [`workers/es2-feasibility/python-agent-probe/src/entry.py`](workers/es2-feasibility/python-agent-probe/src/entry.py) | `.py` | 270 | Project file: entry | fn: `_build_minimal_pdf`, `_run_pure_state_graph`, `_check_providers`, `_check_pypdf`, `_check_langgraph` | `__future__`, `asyncio`, `importlib`, `io` | Workers Gateway | Prototype / Benchmark |
| [`workers/es2-feasibility/python-agent-probe/wrangler.toml`](workers/es2-feasibility/python-agent-probe/wrangler.toml) | `.toml` | 11 | Base Wrangler Worker configuration | — | — | Workers Gateway | Prototype / Benchmark |
| [`workers/es2-feasibility/python-agent-probe/wrangler.toml.template`](workers/es2-feasibility/python-agent-probe/wrangler.toml.template) | `.template` | 0 | Project file: wrangler.toml | — | — | Workers Gateway | Prototype / Benchmark |
| [`workers/es2-feasibility/README.md`](workers/es2-feasibility/README.md) | `.md` | 18 | Project file: README | — | — | Workers Gateway | Prototype / Benchmark |
| [`workers/es2-feasibility/src/bcrypt_pure.mjs`](workers/es2-feasibility/src/bcrypt_pure.mjs) | `.mjs` | 251 | Project file: bcrypt_pure | exports: `constantTimeEqualBytes`, `computeBcryptHash`, `verifyBcrypt` | — | Workers Gateway | Prototype / Benchmark |
| [`workers/es2-feasibility/src/byok_keyring_crypto.mjs`](workers/es2-feasibility/src/byok_keyring_crypto.mjs) | `.mjs` | 123 | Project file: byok_keyring_crypto | exports: `protectSecretV2`, `unprotectSecret` | — | Workers Gateway | Prototype / Benchmark |
| [`workers/es2-feasibility/src/d1_adapter_and_workloads.mjs`](workers/es2-feasibility/src/d1_adapter_and_workloads.mjs) | `.mjs` | 334 | Project file: d1_adapter_and_workloads | exports: `LocalD1ContractAdapter`, `initTaskTuneD1Schema`, `reserveAiQuota`, `settleOrRefundAiQuota`, `inviteUserIfSeatAvailable`, `addTextDocIfStorageAvailable` | `node:sqlite` | Workers Gateway | Prototype / Benchmark |
| [`workers/es2-feasibility/src/jwt_and_tenancy.mjs`](workers/es2-feasibility/src/jwt_and_tenancy.mjs) | `.mjs` | 128 | Project file: jwt_and_tenancy | exports: `signJwtHs256`, `verifyJwtHs256`, `createTenantContextFromClaims`, `TenantScopedD1Repository`, `TenantRateLimiterBucket` | — | Workers Gateway | Prototype / Benchmark |
| [`workers/es2-feasibility/src/password_security.mjs`](workers/es2-feasibility/src/password_security.mjs) | `.mjs` | 127 | Project file: password_security | exports: `PBKDF2_DEFAULT_ITERATIONS`, `PBKDF2_MIN_ITERATIONS`, `PBKDF2_SALT_BYTES`, `PBKDF2_KEY_BYTES`, `isBcryptHash`, `isPbkdf2Hash` | `./bcrypt_pure.mjs` | Workers Gateway | Prototype / Benchmark |
| [`workers/es2-feasibility/src/probe_worker.mjs`](workers/es2-feasibility/src/probe_worker.mjs) | `.mjs` | 284 | Project file: probe_worker | exports: `TenantRateLimiterDO` | `./password_security.mjs`, `./bcrypt_pure.mjs`, `./byok_keyring_crypto.mjs`, `./jwt_and_tenancy.mjs` | Workers Gateway | Prototype / Benchmark |
| [`workers/es2-feasibility/tests/es2_workers_harness.test.mjs`](workers/es2-feasibility/tests/es2_workers_harness.test.mjs) | `.mjs` | 252 | Project file: es2_workers_harness.test | — | `node:test`, `node:assert/strict`, `node:perf_hooks`, `../src/bcrypt_pure.mjs` | Test | Prototype / Benchmark |
| [`workers/es2-feasibility/wrangler.toml`](workers/es2-feasibility/wrangler.toml) | `.toml` | 23 | Base Wrangler Worker configuration | — | — | Workers Gateway | Prototype / Benchmark |
| [`workers/es2-feasibility/wrangler.toml.template`](workers/es2-feasibility/wrangler.toml.template) | `.template` | 0 | Project file: wrangler.toml | — | — | Workers Gateway | Prototype / Benchmark |
| [`workers/r4-1-bench/src/agent1_ts.mjs`](workers/r4-1-bench/src/agent1_ts.mjs) | `.mjs` | 344 | Project file: agent1_ts | exports: `UNTRUSTED_DATA_POLICY`, `SUPPORTED_PROVIDERS`, `DEFAULT_BASE_URLS`, `redactSecrets`, `sanitizeUntrustedText`, `wrapUntrusted` | ` +
  ` | Workers Gateway | Prototype / Benchmark |
| [`workers/r4-1-bench/src/index.mjs`](workers/r4-1-bench/src/index.mjs) | `.mjs` | 80 | Project file: index | — | `./password_bench.mjs`, `../../es2-feasibility/src/bcrypt_pure.mjs`, `./agent1_ts.mjs` | Workers Gateway | Prototype / Benchmark |
| [`workers/r4-1-bench/src/password_bench.mjs`](workers/r4-1-bench/src/password_bench.mjs) | `.mjs` | 104 | Project file: password_bench | exports: `hmacPepper`, `hashOptionC`, `verifyOptionC`, `hashOptionD`, `verifyOptionD`, `verifyOptionA` | `../../es2-feasibility/src/bcrypt_pure.mjs` | Workers Gateway | Prototype / Benchmark |
| [`workers/r4-1-bench/tests/r4_1_local_parity.test.mjs`](workers/r4-1-bench/tests/r4_1_local_parity.test.mjs) | `.mjs` | 155 | Project file: r4_1_local_parity.test | — | `node:assert/strict`, `node:test`, `../src/password_bench.mjs`, `../src/agent1_ts.mjs` | Test | Prototype / Benchmark |
| [`workers/r4-1-bench/wrangler.toml`](workers/r4-1-bench/wrangler.toml) | `.toml` | 6 | Base Wrangler Worker configuration | — | — | Workers Gateway | Prototype / Benchmark |

### 54.6 Area C — Python AI Agents (`tasktune-agents/`, 84 files)


#### Root Security, Entry & Config (14 files)

| File | Type | LOC | Purpose | Key Symbols / Tables | Dependencies | Role | Status |
|---|---|---:|---|---|---|---|---|
| [`tasktune-agents/.dockerignore`](tasktune-agents/.dockerignore) | `(no ext)` | 0 | Project file: .dockerignore | — | — | Python Agent | Active Agent (Sidecar) |
| `tasktune-agents/.env` *(protected)* | `(no ext)` | 0 | Local/staging sensitive config (contents intentionally not read) | — | — | Sensitive Config | Local-only / Sensitive |
| [`tasktune-agents/.env.example`](tasktune-agents/.env.example) | `.example` | 0 | Project file: .env | — | — | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/.gitignore`](tasktune-agents/.gitignore) | `(no ext)` | 0 | Project file: .gitignore | — | — | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent_security.py`](tasktune-agents/agent_security.py) | `.py` | 157 | agent_security.py module: agent_security | classes: `AgentSecurityMiddleware`; fn: `add_agent_security` | `__future__`, `asyncio`, `os`, `collections`; API: `/api/health` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/constraints.txt`](tasktune-agents/constraints.txt) | `.txt` | 0 | Project file: constraints | — | — | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/Dockerfile`](tasktune-agents/Dockerfile) | `(no ext)` | 0 | Project file: Dockerfile | — | — | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/eval/eval_dataset_5agents.json`](tasktune-agents/eval/eval_dataset_5agents.json) | `.json` | 89 | Project file: eval_dataset_5agents | — | — | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/internal_service/app.py`](tasktune-agents/internal_service/app.py) | `.py` | 162 | Project file: app | fn: `compute_envelope_signature`, `resolve_hmac_secret`, `verify_internal_envelope`, `create_internal_app` | `__future__`, `hashlib`, `hmac`, `json` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/project_run_guide.md`](tasktune-agents/project_run_guide.md) | `.md` | 59 | Project file: project_run_guide | — | — | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/requirements.txt`](tasktune-agents/requirements.txt) | `.txt` | 0 | Project file: requirements | — | — | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/service_auth.py`](tasktune-agents/service_auth.py) | `.py` | 14 | Project file: service_auth | fn: `is_valid_service_key` | `__future__`, `hmac` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/start_all_agents.py`](tasktune-agents/start_all_agents.py) | `.py` | 98 | Project file: start_all_agents | fn: `main` | `subprocess`, `sys`, `signal`, `os` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/usage_metadata.py`](tasktune-agents/usage_metadata.py) | `.py` | 148 | Project file: usage_metadata | fn: `extract_token_usage`, `merge_token_usage`, `extract_json_object`, `sanitize_upstream_error`, `invoke_structured_with_usage` | `__future__`, `json`, `re`, `collections.abc` | Python Agent | Active Agent (Sidecar) |

#### Shared Python Guards & LLM Factory (`tasktune_shared/`) (5 files)

| File | Type | LOC | Purpose | Key Symbols / Tables | Dependencies | Role | Status |
|---|---|---:|---|---|---|---|---|
| [`tasktune-agents/tasktune_shared/__init__.py`](tasktune-agents/tasktune_shared/__init__.py) | `.py` | 12 | Shared Python agent guard/factory: __init__ | — | `llm_factory`, `prompt_guard` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/tasktune_shared/llm_factory.py`](tasktune-agents/tasktune_shared/llm_factory.py) | `.py` | 280 | Shared Python agent guard/factory: llm_factory | classes: `AgentConfigurationError`, `AnthropicMessagesChatModel`; fn: `_as_dict`, `build_chat_llm` | `__future__`, `os`, `typing`, `langchain_core.callbacks` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/tasktune_shared/prompt_guard.py`](tasktune-agents/tasktune_shared/prompt_guard.py) | `.py` | 35 | Shared Python agent guard/factory: prompt_guard | fn: `sanitize_untrusted_text`, `wrap_untrusted` | `__future__`, `json`, `re`, `typing` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/tasktune_shared/provider_egress.py`](tasktune-agents/tasktune_shared/provider_egress.py) | `.py` | 293 | Shared Python agent guard/factory: provider_egress | classes: `WorkersSafeAsyncTransport`, `SafeSyncNetworkBackend`, `SafeAsyncNetworkBackend`, `CookieFreeSyncTransport`; fn: `is_workers_runtime`, `validate_workers_egress_url`, `build_workers_safe_async_httpx_client`, `_allowed_private_destinations`, `_resolve_allowed_addresses` | `__future__`, `asyncio`, `ipaddress`, `os` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/tasktune_shared/pure_state_runner.py`](tasktune-agents/tasktune_shared/pure_state_runner.py) | `.py` | 80 | Shared Python agent guard/factory: pure_state_runner | classes: `PureAsyncStateRunner` | `__future__`, `asyncio`, `inspect`, `typing` | Python Agent | Active Agent (Sidecar) |

#### Agent 1 — Chatbot (`agent1_chatbot/`) (7 files)

| File | Type | LOC | Purpose | Key Symbols / Tables | Dependencies | Role | Status |
|---|---|---:|---|---|---|---|---|
| [`tasktune-agents/agent1_chatbot/__init__.py`](tasktune-agents/agent1_chatbot/__init__.py) | `.py` | 1 | agent1_chatbot module: __init__ | — | — | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent1_chatbot/__main__.py`](tasktune-agents/agent1_chatbot/__main__.py) | `.py` | 11 | agent1_chatbot module: __main__ | — | `__future__`, `os`, `uvicorn` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent1_chatbot/graph.py`](tasktune-agents/agent1_chatbot/graph.py) | `.py` | 32 | agent1_chatbot module: graph | fn: `build_chatbot_pure_runner`, `run_chatbot`, `arun_chatbot`, `arun_chatbot_pure` | `__future__`, `tasktune_shared.pure_state_runner`, `models`, `nodes` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent1_chatbot/models.py`](tasktune-agents/agent1_chatbot/models.py) | `.py` | 67 | agent1_chatbot module: models | classes: `ChatbotUser`, `ChatbotThread`, `ChatbotHistoryItem`, `ChatbotAgentConfig` | `__future__`, `typing`, `pydantic` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent1_chatbot/nodes.py`](tasktune-agents/agent1_chatbot/nodes.py) | `.py` | 81 | agent1_chatbot module: nodes | classes: `ChatbotReply`; fn: `_truncate_items`, `_build_scope_snapshot`, `generate_reply` | `__future__`, `datetime`, `typing`, `langchain_core.messages` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent1_chatbot/server.py`](tasktune-agents/agent1_chatbot/server.py) | `.py` | 90 | agent1_chatbot module: server | classes: `ExtractPdfRequest`; fn: `chat`, `extract_pdf`, `health` | `__future__`, `base64`, `io`, `logging`; API: `/api/chat`, `/api/extract-pdf`, `/api/health` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent1_chatbot/state.py`](tasktune-agents/agent1_chatbot/state.py) | `.py` | 10 | agent1_chatbot module: state | classes: `ChatbotState` | `__future__`, `typing`, `models` | Python Agent | Active Agent (Sidecar) |

#### Agent 2 — Task Guidance (`agent2_task_guidance/`) (9 files)

| File | Type | LOC | Purpose | Key Symbols / Tables | Dependencies | Role | Status |
|---|---|---:|---|---|---|---|---|
| [`tasktune-agents/agent2_task_guidance/__init__.py`](tasktune-agents/agent2_task_guidance/__init__.py) | `.py` | 3 | agent2_task_guidance module: __init__ | — | `graph` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent2_task_guidance/__main__.py`](tasktune-agents/agent2_task_guidance/__main__.py) | `.py` | 43 | agent2_task_guidance module: __main__ | fn: `main` | `__future__`, `json`, `sys`, `pathlib` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent2_task_guidance/demo.py`](tasktune-agents/agent2_task_guidance/demo.py) | `.py` | 292 | agent2_task_guidance module: demo | fn: `print_header`, `print_section`, `display_breakdown`, `display_success_criteria`, `display_result` | `__future__`, `argparse`, `json`, `os` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent2_task_guidance/graph.py`](tasktune-agents/agent2_task_guidance/graph.py) | `.py` | 118 | agent2_task_guidance module: graph | fn: `_route_by_complexity`, `build_task_guidance_pure_runner`, `arun_task_guidance_pure`, `build_task_guidance_graph`, `run_task_guidance` | `__future__`, `typing`, `tasktune_shared.pure_state_runner`, `nodes` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent2_task_guidance/models.py`](tasktune-agents/agent2_task_guidance/models.py) | `.py` | 116 | agent2_task_guidance module: models | classes: `TaskComplexityAnalysis`, `TaskBreakdownItem`, `QuickGuidance`, `DetailedGuidance` | `__future__`, `pydantic` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent2_task_guidance/nodes.py`](tasktune-agents/agent2_task_guidance/nodes.py) | `.py` | 196 | agent2_task_guidance module: nodes | fn: `_get_agent_config`, `_get_llm`, `_invoke_prompt_structured`, `_task_vars`, `analyze_task` | `__future__`, `json`, `typing`, `tasktune_shared` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent2_task_guidance/prompts.py`](tasktune-agents/agent2_task_guidance/prompts.py) | `.py` | 163 | agent2_task_guidance module: prompts | — | `langchain_core.prompts` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent2_task_guidance/server.py`](tasktune-agents/agent2_task_guidance/server.py) | `.py` | 92 | agent2_task_guidance module: server | classes: `GuidanceRequest`, `GuidanceResponse`; fn: `generate_guidance`, `health` | `__future__`, `logging`, `os`, `sys`; API: `/api/guidance`, `/api/health` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent2_task_guidance/state.py`](tasktune-agents/agent2_task_guidance/state.py) | `.py` | 49 | agent2_task_guidance module: state | classes: `TaskInput`, `TaskGuidanceState` | `__future__`, `operator`, `typing`, `usage_metadata` | Python Agent | Active Agent (Sidecar) |

#### Agent 3 — Progress Tracking (`agent3_progress_tracking/`) (13 files)

| File | Type | LOC | Purpose | Key Symbols / Tables | Dependencies | Role | Status |
|---|---|---:|---|---|---|---|---|
| [`tasktune-agents/agent3_progress_tracking/.env.example`](tasktune-agents/agent3_progress_tracking/.env.example) | `.example` | 0 | agent3_progress_tracking module: .env | — | — | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent3_progress_tracking/.gitignore`](tasktune-agents/agent3_progress_tracking/.gitignore) | `(no ext)` | 0 | agent3_progress_tracking module: .gitignore | — | — | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent3_progress_tracking/__init__.py`](tasktune-agents/agent3_progress_tracking/__init__.py) | `.py` | 3 | agent3_progress_tracking module: __init__ | — | `graph` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent3_progress_tracking/__main__.py`](tasktune-agents/agent3_progress_tracking/__main__.py) | `.py` | 43 | agent3_progress_tracking module: __main__ | fn: `main` | `__future__`, `json`, `sys`, `pathlib` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent3_progress_tracking/demo.py`](tasktune-agents/agent3_progress_tracking/demo.py) | `.py` | 267 | agent3_progress_tracking module: demo | fn: `print_header`, `print_section`, `display_result`, `get_custom_task`, `main` | `__future__`, `argparse`, `json`, `os` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent3_progress_tracking/graph.py`](tasktune-agents/agent3_progress_tracking/graph.py) | `.py` | 90 | agent3_progress_tracking module: graph | fn: `build_progress_tracking_pure_runner`, `arun_progress_tracking_pure`, `build_progress_tracking_graph`, `run_progress_tracking`, `arun_progress_tracking` | `__future__`, `typing`, `tasktune_shared.pure_state_runner`, `nodes` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent3_progress_tracking/models.py`](tasktune-agents/agent3_progress_tracking/models.py) | `.py` | 76 | agent3_progress_tracking module: models | classes: `ProgressUpdateModel`, `UserPerformanceModel`, `ProgressTrackingRequest`, `ProgressTrackingResponse` | `__future__`, `typing`, `pydantic` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent3_progress_tracking/nodes.py`](tasktune-agents/agent3_progress_tracking/nodes.py) | `.py` | 182 | agent3_progress_tracking module: nodes | fn: `_get_agent_config`, `_get_llm`, `_parse_json_response`, `_input_vars`, `analyze_progress` | `__future__`, `json`, `logging`, `typing` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent3_progress_tracking/prompts.py`](tasktune-agents/agent3_progress_tracking/prompts.py) | `.py` | 174 | agent3_progress_tracking module: prompts | — | `langchain_core.prompts` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent3_progress_tracking/README.md`](tasktune-agents/agent3_progress_tracking/README.md) | `.md` | 218 | agent3_progress_tracking module: README | — | — | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent3_progress_tracking/requirements.txt`](tasktune-agents/agent3_progress_tracking/requirements.txt) | `.txt` | 0 | agent3_progress_tracking module: requirements | — | — | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent3_progress_tracking/server.py`](tasktune-agents/agent3_progress_tracking/server.py) | `.py` | 67 | agent3_progress_tracking module: server | fn: `progress_tracking`, `health` | `__future__`, `logging`, `os`, `sys`; API: `/api/ai/progress-tracking`, `/api/health` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent3_progress_tracking/state.py`](tasktune-agents/agent3_progress_tracking/state.py) | `.py` | 47 | agent3_progress_tracking module: state | classes: `ProgressTrackingInput`, `ProgressTrackingState` | `__future__`, `operator`, `typing`, `typing_extensions` | Python Agent | Active Agent (Sidecar) |

#### Agent 4 — Report Agent (`agent4_Report_Agent/`) (15 files)

| File | Type | LOC | Purpose | Key Symbols / Tables | Dependencies | Role | Status |
|---|---|---:|---|---|---|---|---|
| [`tasktune-agents/agent4_Report_Agent/.gitignore`](tasktune-agents/agent4_Report_Agent/.gitignore) | `(no ext)` | 0 | agent4_Report_Agent module: .gitignore | — | — | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent4_Report_Agent/__init__.py`](tasktune-agents/agent4_Report_Agent/__init__.py) | `.py` | 1 | agent4_Report_Agent module: __init__ | — | — | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent4_Report_Agent/__main__.py`](tasktune-agents/agent4_Report_Agent/__main__.py) | `.py` | 21 | agent4_Report_Agent module: __main__ | — | `uvicorn`, `os`, `sys`, `pathlib` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent4_Report_Agent/agents/__init__.py`](tasktune-agents/agent4_Report_Agent/agents/__init__.py) | `.py` | 3 | agent4_Report_Agent module: __init__ | — | `progress_agent` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent4_Report_Agent/agents/nodes/__init__.py`](tasktune-agents/agent4_Report_Agent/agents/nodes/__init__.py) | `.py` | 12 | agent4_Report_Agent module: __init__ | — | `fetch_data`, `validate`, `analyze`, `build_report` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent4_Report_Agent/agents/nodes/analyze.py`](tasktune-agents/agent4_Report_Agent/agents/nodes/analyze.py) | `.py` | 122 | agent4_Report_Agent module: analyze | fn: `_build_employee_summaries`, `_build_prompt`, `analyze_with_ai` | `__future__`, `datetime`, `json`, `langchain_core.messages` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent4_Report_Agent/agents/nodes/build_report.py`](tasktune-agents/agent4_Report_Agent/agents/nodes/build_report.py) | `.py` | 83 | agent4_Report_Agent module: build_report | fn: `_build_employee_summaries`, `build_report` | `agent4_Report_Agent.models.state`, `agent4_Report_Agent.models.schemas`, `datetime` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent4_Report_Agent/agents/nodes/fetch_data.py`](tasktune-agents/agent4_Report_Agent/agents/nodes/fetch_data.py) | `.py` | 29 | agent4_Report_Agent module: fetch_data | fn: `fetch_data` | `agent4_Report_Agent.models.state` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent4_Report_Agent/agents/nodes/validate.py`](tasktune-agents/agent4_Report_Agent/agents/nodes/validate.py) | `.py` | 41 | agent4_Report_Agent module: validate | fn: `validate_data`, `should_continue` | `agent4_Report_Agent.models.state` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent4_Report_Agent/agents/progress_agent.py`](tasktune-agents/agent4_Report_Agent/agents/progress_agent.py) | `.py` | 70 | agent4_Report_Agent module: progress_agent | fn: `log_error`, `build_progress_agent_pure_runner`, `arun_progress_agent_pure`, `build_progress_agent` | `tasktune_shared.pure_state_runner`, `agent4_Report_Agent.models.state`, `agent4_Report_Agent.agents.nodes.fetch_data`, `agent4_Report_Agent.agents.nodes.validate` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent4_Report_Agent/config.py`](tasktune-agents/agent4_Report_Agent/config.py) | `.py` | 20 | agent4_Report_Agent module: config | classes: `Settings`; fn: `get_settings` | `functools`, `pydantic_settings` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent4_Report_Agent/models/__init__.py`](tasktune-agents/agent4_Report_Agent/models/__init__.py) | `.py` | 10 | agent4_Report_Agent module: __init__ | — | `schemas`, `state` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent4_Report_Agent/models/schemas.py`](tasktune-agents/agent4_Report_Agent/models/schemas.py) | `.py` | 47 | agent4_Report_Agent module: schemas | classes: `TaskProgress`, `EmployeeSummary`, `AIAnalysis`, `ReportOutput` | `pydantic`, `datetime`, `typing` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent4_Report_Agent/models/state.py`](tasktune-agents/agent4_Report_Agent/models/state.py) | `.py` | 17 | agent4_Report_Agent module: state | classes: `ProgressReportState` | `typing`, `schemas` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent4_Report_Agent/server.py`](tasktune-agents/agent4_Report_Agent/server.py) | `.py` | 249 | agent4_Report_Agent module: server | classes: `TaskItem`, `ReportRequest`, `EmployeeSummaryResponse`, `AIAnalysisResponse`; fn: `generate_report`, `health` | `__future__`, `logging`, `os`, `sys`; API: `/api/report/generate`, `/api/health` | Python Agent | Active Agent (Sidecar) |

#### Agent 5 — Email Agent (`agent5_email/`) (8 files)

| File | Type | LOC | Purpose | Key Symbols / Tables | Dependencies | Role | Status |
|---|---|---:|---|---|---|---|---|
| [`tasktune-agents/agent5_email/__init__.py`](tasktune-agents/agent5_email/__init__.py) | `.py` | 1 | agent5_email module: __init__ | — | — | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent5_email/__main__.py`](tasktune-agents/agent5_email/__main__.py) | `.py` | 11 | agent5_email module: __main__ | — | `__future__`, `os`, `uvicorn` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent5_email/graph.py`](tasktune-agents/agent5_email/graph.py) | `.py` | 32 | agent5_email module: graph | fn: `build_email_pure_runner`, `run_email_recommendation`, `arun_email_recommendation`, `arun_email_recommendation_pure` | `__future__`, `tasktune_shared.pure_state_runner`, `models`, `nodes` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent5_email/models.py`](tasktune-agents/agent5_email/models.py) | `.py` | 45 | agent5_email module: models | classes: `EmailRecipient`, `EmailTemplate`, `EmailSender`, `EmailRecommendationRequest` | `__future__`, `pydantic` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent5_email/nodes.py`](tasktune-agents/agent5_email/nodes.py) | `.py` | 73 | agent5_email module: nodes | classes: `EmailRecommendationResult`; fn: `_get_llm`, `generate_recommendation` | `__future__`, `os`, `langchain_core.messages`, `pydantic` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent5_email/requirements.txt`](tasktune-agents/agent5_email/requirements.txt) | `.txt` | 0 | agent5_email module: requirements | — | — | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent5_email/server.py`](tasktune-agents/agent5_email/server.py) | `.py` | 67 | agent5_email module: server | fn: `recommend_email`, `health` | `__future__`, `logging`, `os`, `sys`; API: `/api/email/recommendation`, `/api/health` | Python Agent | Active Agent (Sidecar) |
| [`tasktune-agents/agent5_email/state.py`](tasktune-agents/agent5_email/state.py) | `.py` | 14 | agent5_email module: state | classes: `EmailRecommendationState` | `__future__`, `typing`, `models` | Python Agent | Active Agent (Sidecar) |

#### Agent Tests (`tasktune-agents/tests/`) (13 files)

| File | Type | LOC | Purpose | Key Symbols / Tables | Dependencies | Role | Status |
|---|---|---:|---|---|---|---|---|
| [`tasktune-agents/tests/test_agent_security.py`](tasktune-agents/tests/test_agent_security.py) | `.py` | 28 | Python agent/security/registry test: test_agent_security | classes: `AgentServiceKeyTests` | `__future__`, `sys`, `unittest`, `pathlib` | Test | Test / Fixture |
| [`tasktune-agents/tests/test_agents_endpoints_and_grounding.py`](tasktune-agents/tests/test_agents_endpoints_and_grounding.py) | `.py` | 210 | Python agent/security/registry test: test_agents_endpoints_and_grounding | fn: `_clean_env`, `test_prompt_guard_strips_control_chars_and_escapes_closing_tag`, `test_llm_factory_fails_closed_without_api_key`, `test_health_routes_are_public_and_action_routes_enforce_service_key`, `test_missing_provider_key_returns_502_never_fake_200` | `__future__`, `json`, `sys`, `pathlib`; API: `/api/chat`, `/api/guidance`, `/api/ai/progress-tracking` | Test | Test / Fixture |
| [`tasktune-agents/tests/test_es2_all_providers_and_agents.py`](tasktune-agents/tests/test_es2_all_providers_and_agents.py) | `.py` | 275 | Python agent/security/registry test: test_es2_all_providers_and_agents | fn: `_make_sample_pdf_bytes`, `test_all_11_providers_present_and_configurable`, `test_ollama_private_network_limitation_on_workers`, `test_workers_safe_async_transport_strips_cookies_and_blocks_ssrf`, `test_anthropic_async_generate_and_error_redaction` | `__future__`, `asyncio`, `base64`, `io`; API: `/api/extract-pdf`, `/api/report/generate` | Test | Test / Fixture |
| [`tasktune-agents/tests/test_es2_slim_direct_http_5agents.py`](tasktune-agents/tests/test_es2_slim_direct_http_5agents.py) | `.py` | 221 | Python agent/security/registry test: test_es2_slim_direct_http_5agents | fn: `_make_mock_transport`, `test_all_11_providers_non_stream_and_stream_en_ar`, `test_retry_timeout_and_key_redaction`, `test_slim_probe_execute_all_pure_runner_pypdf_en_ar`, `test_all_5_actual_tasktune_agent_graphs_compile_and_invoke_with_slim_http` | `__future__`, `asyncio`, `importlib.util`, `io` | Test | Test / Fixture |
| [`tasktune-agents/tests/test_es7_actual_agents_pure_runner.py`](tasktune-agents/tests/test_es7_actual_agents_pure_runner.py) | `.py` | 104 | Python agent/security/registry test: test_es7_actual_agents_pure_runner | fn: `test_agent2_pure_runner_topology_matches_real_nodes`, `test_agent3_pure_runner_topology_matches_real_nodes`, `test_agent2_pure_runner_executes_real_graph_conditional_routing`, `test_agent3_pure_runner_executes_real_chain_order`, `test_all_5_agent_entrypoints_present_and_agent4_thread_free` | `__future__`, `asyncio`, `pathlib`, `sys` | Test | Test / Fixture |
| [`tasktune-agents/tests/test_es7_agents_1_4_5_equiv.py`](tasktune-agents/tests/test_es7_agents_1_4_5_equiv.py) | `.py` | 78 | Python agent/security/registry test: test_es7_agents_1_4_5_equiv | fn: `test_agent1_chatbot_pure_runner_equiv`, `test_agent5_email_pure_runner_equiv`, `test_agent4_report_pure_runner_topology_and_conditional_routing` | `__future__`, `asyncio`, `pathlib`, `sys` | Test | Test / Fixture |
| [`tasktune-agents/tests/test_es7_hmac_security_and_rotation.py`](tasktune-agents/tests/test_es7_hmac_security_and_rotation.py) | `.py` | 126 | Python agent/security/registry test: test_es7_hmac_security_and_rotation | fn: `test_hmac_key_rotation_and_unknown_key_rejected`, `test_oversized_payload_rejected_413`, `test_cross_runtime_node_webcrypto_hmac_matches_python` | `__future__`, `json`, `pathlib`, `subprocess` | Test | Test / Fixture |
| [`tasktune-agents/tests/test_es7_internal_service_and_eval.py`](tasktune-agents/tests/test_es7_internal_service_and_eval.py) | `.py` | 118 | Python agent/security/registry test: test_es7_internal_service_and_eval | fn: `_signed_headers`, `_make_stub_app`, `test_internal_service_rejects_unauthenticated_tampered_replayed_and_mismatched_tenant`, `test_eval_dataset_all_5_agents_en_ar_structure_and_routing_parity` | `__future__`, `json`, `pathlib`, `sys` | Test | Test / Fixture |
| [`tasktune-agents/tests/test_es7_pure_state_runner_equiv.py`](tasktune-agents/tests/test_es7_pure_state_runner_equiv.py) | `.py` | 96 | Python agent/security/registry test: test_es7_pure_state_runner_equiv | classes: `GuidanceState`; fn: `_classify`, `_router`, `_quick`, `_detailed`, `test_pure_runner_matches_langgraph_conditional_routing_en_ar` | `__future__`, `asyncio`, `pathlib`, `sys` | Test | Test / Fixture |
| [`tasktune-agents/tests/test_migration_registry.py`](tasktune-agents/tests/test_migration_registry.py) | `.py` | 76 | Python agent/security/registry test: test_migration_registry | classes: `MigrationRegistryTests`, `SecurityMatrixInventoryTests`; fn: `registry_scripts`, `sql_file_checksum` | `__future__`, `hashlib`, `re`, `unittest` | Test | Test / Fixture |
| [`tasktune-agents/tests/test_multi_provider_and_rag.py`](tasktune-agents/tests/test_multi_provider_and_rag.py) | `.py` | 297 | Python agent/security/registry test: test_multi_provider_and_rag | classes: `MultiProviderAndRagTests` | `__future__`, `asyncio`, `base64`, `io`; API: `/api/extract-pdf` | Test | Test / Fixture |
| [`tasktune-agents/tests/test_provider_egress.py`](tasktune-agents/tests/test_provider_egress.py) | `.py` | 180 | Python agent/security/registry test: test_provider_egress | classes: `_SyncStream`, `_AsyncStream`, `_SyncDelegate`, `_AsyncDelegate`; fn: `_answers` | `__future__`, `asyncio`, `socket`, `sys` | Test | Test / Fixture |
| [`tasktune-agents/tests/test_usage_metadata.py`](tasktune-agents/tests/test_usage_metadata.py) | `.py` | 68 | Python agent/security/registry test: test_usage_metadata | classes: `FakeMessage`, `UsageMetadataTests` | `__future__`, `unittest`, `usage_metadata` | Test | Test / Fixture |

### 54.7 Area D — Legacy / Reference Backend (`tasktune-backend/`, 290 files)

> Retained strictly as a **reference / legacy `.NET 10` + SQL Server implementation** — NOT used by the active Cloudflare Workers/D1 SaaS runtime.

| Subdirectory | Files | LOC | Notable Symbols / Purpose |
|---|---:|---:|---|
| `tasktune-backend/Script Database/Migrations/` | `22` | `1,938` | `UserSessions`, `AccountSecurityTokens`, `CommunicationApprovals`, `CommunicationOutbox`, `TenantLifecycleEvents`, `SubscriptionPlans`, `SubscriptionPlanFeatures`, `TenantUsageEvents` |
| `tasktune-backend/Script Database/TaskTuneAI_Full.sql/` | `1` | `3,521` | 1 files (`.sql`) |
| `tasktune-backend/Script Database/TaskTuneAI_Full_v2.sql/` | `1` | `1,941` | 1 files (`.sql`) |
| `tasktune-backend/Script Database/TaskTuneMerged.sql/` | `1` | `3,958` | 1 files (`.sql`) |
| `tasktune-backend/Script Database/fix_mock_org_and_dash.sql/` | `1` | `101` | 1 files (`.sql`) |
| `tasktune-backend/Script Database/insert_tasktune_mock_data.sql/` | `1` | `98` | 1 files (`.sql`) |
| `tasktune-backend/Script Database/insert_tasktune_users.sql/` | `1` | `38` | 1 files (`.sql`) |
| `tasktune-backend/Script Database/seed_auditlogs.sql/` | `1` | `12` | 1 files (`.sql`) |
| `tasktune-backend/Script Database/seed_historical_6mo_tasktune.sql/` | `1` | `86` | 1 files (`.sql`) |
| `tasktune-backend/Script Database/seed_massive_tasktune_data.sql/` | `1` | `158` | 1 files (`.sql`) |
| `tasktune-backend/Script Database/seed_real_multitenant_data.sql/` | `1` | `437` | 1 files (`.sql`) |
| `tasktune-backend/Script Database/setup_database.sql/` | `1` | `627` | `Companies`, `Departments` |
| `tasktune-backend/TaskTuneAPI/.dockerignore/` | `1` | `0` | 1 files (`(no ext)`) |
| `tasktune-backend/TaskTuneAPI/.gitignore/` | `1` | `0` | 1 files (`(no ext)`) |
| `tasktune-backend/TaskTuneAPI/Directory.Build.props/` | `1` | `0` | 1 files (`.props`) |
| `tasktune-backend/TaskTuneAPI/TaskTune.API/` | `7` | `959` | `Program` |
| `tasktune-backend/TaskTuneAPI/TaskTune.API/App_Data/` | `2` | `11` | 2 files (`.md, .pdf`) |
| `tasktune-backend/TaskTuneAPI/TaskTune.API/Controllers/` | `45` | `14,307` | `AIConfigController`, `DiscoveredModelItem`, `AttachmentsController`, `AttendanceController`, `AdjustAttendanceRequest`, `AuditLogsController`, `AuthController`, `ForgotPasswordDto` |
| `tasktune-backend/TaskTuneAPI/TaskTune.API/Middleware/` | `5` | `326` | `DistributedRateLimitMiddleware`, `GlobalExceptionHandler`, `MfaStepUpMiddleware`, `TenantMembershipMiddleware`, `ThreatGuardMiddleware` |
| `tasktune-backend/TaskTuneAPI/TaskTune.API/Properties/` | `3` | `40` | 3 files (`.json`) |
| `tasktune-backend/TaskTuneAPI/TaskTune.API/Support/` | `41` | `7,810` | `TaskTuneAIConfiguration`, `AIFeaturesConfig`, `AIProviderHttpHandlerFactory`, `AIProviderDescriptor`, `AIProviderRegistry`, `AccountWorkflowResult`, `AccountSecurityWorkflowService`, `AgentServiceSecurity` |
| `tasktune-backend/TaskTuneAPI/TaskTune.API/Tenancy/` | `1` | `18` | `HttpTenantContext` |
| `tasktune-backend/TaskTuneAPI/TaskTune.API/logs/` | `4` | `0` | 4 files (`.txt`) |
| `tasktune-backend/TaskTuneAPI/TaskTune.Application/` | `2` | `23` | 2 files (`.csproj, .json`) |
| `tasktune-backend/TaskTuneAPI/TaskTune.Application/DTOs/` | `11` | `120` | `PagedResultDto`, `UserSummaryDto`, `LoginRequestDto`, `RefreshTokenRequestDto`, `TokenResponseDto`, `CreateEvaluationDto` |
| `tasktune-backend/TaskTuneAPI/TaskTune.Application/Interfaces/` | `2` | `40` | `LoginOutcome`, `LoginAttemptResult`, `ITaskService` |
| `tasktune-backend/TaskTuneAPI/TaskTune.AttachmentMigration/` | `5` | `829` | `AttachmentMigrationSafety`, `Program` |
| `tasktune-backend/TaskTuneAPI/TaskTune.Infrastructure/` | `3` | `632` | 3 files (`.csproj, .json`) |
| `tasktune-backend/TaskTuneAPI/TaskTune.Infrastructure/Models/` | `54` | `3,061` | `AIActionsLog`, `AccountSecurityToken`, `AttendanceRecord`, `AuditLog`, `Bug`, `ChatMessage` |
| `tasktune-backend/TaskTuneAPI/TaskTune.Infrastructure/Services/` | `4` | `1,129` | `AuthService`, `SecurityChainVerificationResult`, `SecurityEventLogger`, `TaskService`, `TotpMfaService` |
| `tasktune-backend/TaskTuneAPI/TaskTune.Tests/` | `63` | `12,609` | `AIConfigurationStoreTests`, `AccountSecurityWorkflowTests`, `AdversarialAuthorizationSqlTests`, `AiQuotaReservationAdversarialTests`, `AiSecretKeyRecoveryTests`, `AttachmentMigrationSafetyTests` |
| `tasktune-backend/TaskTuneAPI/TaskTune.slnx/` | `1` | `7` | 1 files (`.slnx`) |
| `tasktune-backend/TaskTuneAPI/dotnet-tools.json/` | `1` | `13` | 1 files (`.json`) |

#### Key SQL Server Scripts & Migrations (`tasktune-backend/Script Database/`)

| File | Type | LOC | Purpose | Key Symbols / Tables | Dependencies | Role | Status |
|---|---|---:|---|---|---|---|---|
| [`tasktune-backend/Script Database/fix_mock_org_and_dash.sql`](tasktune-backend/Script Database/fix_mock_org_and_dash.sql) | `.sql` | 101 | Reference .NET backend (fix_mock_org_and_dash.sql): fix_mock_org_and_dash | — | — | Migration / SQL | Reference / Legacy |
| [`tasktune-backend/Script Database/insert_tasktune_mock_data.sql`](tasktune-backend/Script Database/insert_tasktune_mock_data.sql) | `.sql` | 98 | Reference .NET backend (insert_tasktune_mock_data.sql): insert_tasktune_mock_data | — | — | Migration / SQL | Reference / Legacy |
| [`tasktune-backend/Script Database/insert_tasktune_users.sql`](tasktune-backend/Script Database/insert_tasktune_users.sql) | `.sql` | 38 | Reference .NET backend (insert_tasktune_users.sql): insert_tasktune_users | — | — | Migration / SQL | Reference / Legacy |
| [`tasktune-backend/Script Database/Migrations/20261117_002_account_security.sql`](tasktune-backend/Script Database/Migrations/20261117_002_account_security.sql) | `.sql` | 69 | Schema/SQL defining UserSessions, AccountSecurityTokens | tables: `UserSessions`, `AccountSecurityTokens` | — | Migration / SQL | Reference / Legacy |
| [`tasktune-backend/Script Database/Migrations/20261117_003_communication_approval_outbox.sql`](tasktune-backend/Script Database/Migrations/20261117_003_communication_approval_outbox.sql) | `.sql` | 64 | Schema/SQL defining CommunicationApprovals, CommunicationOutbox | tables: `CommunicationApprovals`, `CommunicationOutbox` | — | Migration / SQL | Reference / Legacy |
| [`tasktune-backend/Script Database/Migrations/20261117_004_communication_outbox_leases.sql`](tasktune-backend/Script Database/Migrations/20261117_004_communication_outbox_leases.sql) | `.sql` | 24 | Reference .NET backend (Migrations): 20261117_004_communication_outbox_leases | — | — | Migration / SQL | Reference / Legacy |
| [`tasktune-backend/Script Database/Migrations/20261118_006_tenant_lifecycle.sql`](tasktune-backend/Script Database/Migrations/20261118_006_tenant_lifecycle.sql) | `.sql` | 39 | Schema/SQL defining TenantLifecycleEvents | tables: `TenantLifecycleEvents` | — | Migration / SQL | Reference / Legacy |
| [`tasktune-backend/Script Database/Migrations/20261118_007_subscription_entitlements.sql`](tasktune-backend/Script Database/Migrations/20261118_007_subscription_entitlements.sql) | `.sql` | 90 | Schema/SQL defining SubscriptionPlans, SubscriptionPlanFeatures, TenantSubscriptions, TenantSubscriptionEvents | tables: `SubscriptionPlans`, `SubscriptionPlanFeatures`, `TenantSubscriptions`, `TenantSubscriptionEvents` | — | Migration / SQL | Reference / Legacy |
| [`tasktune-backend/Script Database/Migrations/20261118_008_usage_metering.sql`](tasktune-backend/Script Database/Migrations/20261118_008_usage_metering.sql) | `.sql` | 25 | Schema/SQL defining TenantUsageEvents | tables: `TenantUsageEvents` | — | Migration / SQL | Reference / Legacy |
| [`tasktune-backend/Script Database/Migrations/20261128_009_schema_reconciliation_and_platform_audit.sql`](tasktune-backend/Script Database/Migrations/20261128_009_schema_reconciliation_and_platform_audit.sql) | `.sql` | 132 | Schema/SQL defining SchemaMigrations, PlatformAuditLogs | tables: `SchemaMigrations`, `PlatformAuditLogs` | — | Migration / SQL | Reference / Legacy |
| [`tasktune-backend/Script Database/Migrations/20261128_010_ai_quotas_billing_onboarding.sql`](tasktune-backend/Script Database/Migrations/20261128_010_ai_quotas_billing_onboarding.sql) | `.sql` | 325 | Schema/SQL defining TenantAiUsageReservations, AiProviderCostLedger, BillingCustomers, BillingCheckoutSessions... | tables: `TenantAiUsageReservations`, `AiProviderCostLedger`, `BillingCustomers`, `BillingCheckoutSessions`, `BillingWebhookEvents`, `BillingInvoices`, `TenantOnboardingStates`, `TenantDataExportRequests` | — | Migration / SQL | Reference / Legacy |
| [`tasktune-backend/Script Database/Migrations/20261128_011_byok_plans_and_platform_owner.sql`](tasktune-backend/Script Database/Migrations/20261128_011_byok_plans_and_platform_owner.sql) | `.sql` | 59 | Reference .NET backend (Migrations): 20261128_011_byok_plans_and_platform_owner | — | — | Migration / SQL | Reference / Legacy |
| [`tasktune-backend/Script Database/Migrations/20261128_012_api_key_consumption_tracking.sql`](tasktune-backend/Script Database/Migrations/20261128_012_api_key_consumption_tracking.sql) | `.sql` | 52 | Reference .NET backend (Migrations): 20261128_012_api_key_consumption_tracking | — | — | Migration / SQL | Reference / Legacy |
| [`tasktune-backend/Script Database/Migrations/20261128_013_knowledge_base_rag.sql`](tasktune-backend/Script Database/Migrations/20261128_013_knowledge_base_rag.sql) | `.sql` | 147 | Schema/SQL defining KnowledgeCollections, KnowledgeDocuments, KnowledgeChunks, KnowledgeCollectionAccess | tables: `KnowledgeCollections`, `KnowledgeDocuments`, `KnowledgeChunks`, `KnowledgeCollectionAccess` | — | Migration / SQL | Reference / Legacy |
| [`tasktune-backend/Script Database/Migrations/20261128_014_security_threatguard_and_mfa.sql`](tasktune-backend/Script Database/Migrations/20261128_014_security_threatguard_and_mfa.sql) | `.sql` | 122 | Schema/SQL defining UserMfaSettings, SecurityEvents, SecurityBlockedTargets | tables: `UserMfaSettings`, `SecurityEvents`, `SecurityBlockedTargets` | — | Migration / SQL | Reference / Legacy |
| [`tasktune-backend/Script Database/Migrations/20261129_015_employee_access_and_reporting.sql`](tasktune-backend/Script Database/Migrations/20261129_015_employee_access_and_reporting.sql) | `.sql` | 68 | Schema/SQL defining UserPermissionOverrides, EmployeeReportingLines | tables: `UserPermissionOverrides`, `EmployeeReportingLines` | — | Migration / SQL | Reference / Legacy |
| [`tasktune-backend/Script Database/Migrations/20261129_016_leave_management.sql`](tasktune-backend/Script Database/Migrations/20261129_016_leave_management.sql) | `.sql` | 151 | Schema/SQL defining LeaveTypes, LeaveBalances, LeaveRequests, CompanyHolidays... | tables: `LeaveTypes`, `LeaveBalances`, `LeaveRequests`, `CompanyHolidays`, `LeaveRequestBalanceAllocations` | — | Migration / SQL | Reference / Legacy |
| [`tasktune-backend/Script Database/Migrations/20261129_017_attendance_and_shifts.sql`](tasktune-backend/Script Database/Migrations/20261129_017_attendance_and_shifts.sql) | `.sql` | 100 | Schema/SQL defining WorkShifts, EmployeeShiftAssignments, AttendanceRecords | tables: `WorkShifts`, `EmployeeShiftAssignments`, `AttendanceRecords` | — | Migration / SQL | Reference / Legacy |
| [`tasktune-backend/Script Database/Migrations/20261129_018_attendance_system_capture_source.sql`](tasktune-backend/Script Database/Migrations/20261129_018_attendance_system_capture_source.sql) | `.sql` | 32 | Reference .NET backend (Migrations): 20261129_018_attendance_system_capture_source | — | — | Migration / SQL | Reference / Legacy |
| [`tasktune-backend/Script Database/Migrations/20261129_019_hr_workforce_lifecycle.sql`](tasktune-backend/Script Database/Migrations/20261129_019_hr_workforce_lifecycle.sql) | `.sql` | 171 | Schema/SQL defining JobApplicants, OnboardingTasks, PerformanceGoals, ExpenseClaims... | tables: `JobApplicants`, `OnboardingTasks`, `PerformanceGoals`, `ExpenseClaims`, `CompanyAssets`, `BenefitPlans`, `BenefitEnrollments` | — | Migration / SQL | Reference / Legacy |
| [`tasktune-backend/Script Database/Migrations/20261129_020_payroll_foundation.sql`](tasktune-backend/Script Database/Migrations/20261129_020_payroll_foundation.sql) | `.sql` | 65 | Schema/SQL defining PayrollPeriods, Payslips | tables: `PayrollPeriods`, `Payslips` | — | Migration / SQL | Reference / Legacy |
| [`tasktune-backend/Script Database/Migrations/20261129_021_hr_module_feature_entitlements.sql`](tasktune-backend/Script Database/Migrations/20261129_021_hr_module_feature_entitlements.sql) | `.sql` | 44 | Reference .NET backend (Migrations): 20261129_021_hr_module_feature_entitlements | — | — | Migration / SQL | Reference / Legacy |
| [`tasktune-backend/Script Database/Migrations/20261130_022_privileged_session_mfa_assurance.sql`](tasktune-backend/Script Database/Migrations/20261130_022_privileged_session_mfa_assurance.sql) | `.sql` | 28 | Reference .NET backend (Migrations): 20261130_022_privileged_session_mfa_assurance | — | — | Migration / SQL | Reference / Legacy |
| [`tasktune-backend/Script Database/Migrations/20261220_023_system_email_outbox.sql`](tasktune-backend/Script Database/Migrations/20261220_023_system_email_outbox.sql) | `.sql` | 54 | Schema/SQL defining SystemEmailOutbox | tables: `SystemEmailOutbox` | — | Migration / SQL | Reference / Legacy |
| [`tasktune-backend/Script Database/Migrations/20261220_024_billing_invoices_refunds_sequences.sql`](tasktune-backend/Script Database/Migrations/20261220_024_billing_invoices_refunds_sequences.sql) | `.sql` | 77 | Schema/SQL defining BillingRefunds | tables: `BillingRefunds` | — | Migration / SQL | Reference / Legacy |
| [`tasktune-backend/Script Database/seed_auditlogs.sql`](tasktune-backend/Script Database/seed_auditlogs.sql) | `.sql` | 12 | Reference .NET backend (seed_auditlogs.sql): seed_auditlogs | — | — | Migration / SQL | Reference / Legacy |
| [`tasktune-backend/Script Database/seed_historical_6mo_tasktune.sql`](tasktune-backend/Script Database/seed_historical_6mo_tasktune.sql) | `.sql` | 86 | Reference .NET backend (seed_historical_6mo_tasktune.sql): seed_historical_6mo_tasktune | — | — | Migration / SQL | Reference / Legacy |
| [`tasktune-backend/Script Database/seed_massive_tasktune_data.sql`](tasktune-backend/Script Database/seed_massive_tasktune_data.sql) | `.sql` | 158 | Reference .NET backend (seed_massive_tasktune_data.sql): seed_massive_tasktune_data | — | — | Migration / SQL | Reference / Legacy |
| [`tasktune-backend/Script Database/seed_real_multitenant_data.sql`](tasktune-backend/Script Database/seed_real_multitenant_data.sql) | `.sql` | 437 | Reference .NET backend (seed_real_multitenant_data.sql): seed_real_multitenant_data | — | — | Migration / SQL | Reference / Legacy |
| [`tasktune-backend/Script Database/setup_database.sql`](tasktune-backend/Script Database/setup_database.sql) | `.sql` | 627 | Schema/SQL defining Companies, Departments, Positions, Users... | tables: `Companies`, `Departments`, `Positions`, `Users`, `Projects`, `Tasks`, `Subtasks`, `TaskProgress` | — | Migration / SQL | Reference / Legacy |
| [`tasktune-backend/Script Database/TaskTuneAI_Full.sql`](tasktune-backend/Script Database/TaskTuneAI_Full.sql) | `.sql` | 3521 | Reference .NET backend (TaskTuneAI_Full.sql): TaskTuneAI_Full | — | — | Migration / SQL | Reference / Legacy |
| [`tasktune-backend/Script Database/TaskTuneAI_Full_v2.sql`](tasktune-backend/Script Database/TaskTuneAI_Full_v2.sql) | `.sql` | 1941 | Reference .NET backend (TaskTuneAI_Full_v2.sql): TaskTuneAI_Full_v2 | — | — | Migration / SQL | Reference / Legacy |
| [`tasktune-backend/Script Database/TaskTuneMerged.sql`](tasktune-backend/Script Database/TaskTuneMerged.sql) | `.sql` | 3958 | Reference .NET backend (TaskTuneMerged.sql): TaskTuneMerged | — | — | Migration / SQL | Reference / Legacy |

### 54.8 Area E — Scripts, Tooling & Audit Data (`scripts/`, 41 files)


#### Top-Level Verification, Governance & Seeding Scripts (`scripts/`) (19 files)

| File | Type | LOC | Purpose | Key Symbols / Tables | Dependencies | Role | Status |
|---|---|---:|---|---|---|---|---|
| [`scripts/backup-and-restore-drill.ps1`](scripts/backup-and-restore-drill.ps1) | `.ps1` | 140 | Developer/governance/verification script: backup-and-restore-drill | — | — | Developer Tooling | Active Tooling |
| [`scripts/build-route-authorization-coverage.py`](scripts/build-route-authorization-coverage.py) | `.py` | 163 | Developer/governance/verification script: build-route-authorization-coverage | fn: `evidence` | `csv`, `pathlib` | Developer Tooling | Active Tooling |
| [`scripts/build_cloudflare_migration_inventory.py`](scripts/build_cloudflare_migration_inventory.py) | `.py` | 312 | Developer/governance/verification script: build_cloudflare_migration_inventory | fn: `sha256_bytes`, `canonical_json`, `build_controllers_inventory`, `build_d1_schema_inventory`, `build_python_and_providers_inventory` | `__future__`, `argparse`, `csv`, `hashlib` | Developer Tooling | Active Tooling |
| [`scripts/check-licenses.py`](scripts/check-licenses.py) | `.py` | 123 | Developer/governance/verification script: check-licenses | fn: `load_policy`, `is_violation`, `check_nuget`, `check_npm`, `check_python` | `__future__`, `importlib.metadata`, `json`, `os` | Developer Tooling | Active Tooling |
| [`scripts/check-python-vulns.py`](scripts/check-python-vulns.py) | `.py` | 101 | Developer/governance/verification script: check-python-vulns | fn: `load_waivers`, `evaluate_audit_report`, `main` | `__future__`, `datetime`, `json`, `subprocess` | Developer Tooling | Active Tooling |
| [`scripts/generate-sboms.py`](scripts/generate-sboms.py) | `.py` | 126 | Developer/governance/verification script: generate-sboms | fn: `source_fingerprint`, `source_manifest`, `component`, `write_bom`, `main` | `__future__`, `hashlib`, `json`, `subprocess` | Developer Tooling | Active Tooling |
| [`scripts/license-policy.json`](scripts/license-policy.json) | `.json` | 6 | Developer/governance/verification script: license-policy | — | — | Developer Tooling | Active Tooling |
| [`scripts/migrate_sqlserver_to_d1.py`](scripts/migrate_sqlserver_to_d1.py) | `.py` | 231 | Developer/governance/verification script: migrate_sqlserver_to_d1 | fn: `normalize_utc`, `apply_all_d1_migrations`, `migrate_dataset_to_d1` | `__future__`, `hashlib`, `json`, `sqlite3` | Developer Tooling | Active Tooling |
| [`scripts/r4_route_inventory.py`](scripts/r4_route_inventory.py) | `.py` | 52 | Developer/governance/verification script: r4_route_inventory | fn: `classify`, `main` | `csv`, `re`, `sys`, `pathlib` | Developer Tooling | Active Tooling |
| [`scripts/run-isolated-e2e.ps1`](scripts/run-isolated-e2e.ps1) | `.ps1` | 105 | Developer/governance/verification script: run-isolated-e2e | — | — | Developer Tooling | Active Tooling |
| [`scripts/seed_eu_staging_12_tenants.mjs`](scripts/seed_eu_staging_12_tenants.mjs) | `.mjs` | 899 | Developer/governance/verification script: seed_eu_staging_12_tenants | exports: `SYNTHETIC_COMPANIES`, `SYNTHETIC_PLATFORM_ADMINS`, `SYNTHETIC_GLOBAL_IDENTITY`, `COMPANY_DEPENDENT_TABLES_FK_ORDER`, `buildAllowedCompanySubquery`, `getAllSyntheticEmails` | `node:crypto`, `node:fs`, `node:child_process`, `node:path` | Developer Tooling | Active Tooling |
| [`scripts/validate-compose.py`](scripts/validate-compose.py) | `.py` | 71 | Developer/governance/verification script: validate-compose | fn: `main` | `__future__`, `json`, `os`, `subprocess` | Developer Tooling | Active Tooling |
| [`scripts/verify_api_parity_inventory.py`](scripts/verify_api_parity_inventory.py) | `.py` | 124 | Developer/governance/verification script: verify_api_parity_inventory | fn: `_resolve_test_file`, `verify_inventory`, `main` | `__future__`, `argparse`, `collections`, `csv` | Developer Tooling | Active Tooling |
| [`scripts/verify_d1_tenant_isolation.py`](scripts/verify_d1_tenant_isolation.py) | `.py` | 100 | Developer/governance/verification script: verify_d1_tenant_isolation | fn: `_strip_comments`, `audit_workers_api` | `__future__`, `json`, `pathlib`, `re` | Developer Tooling | Active Tooling |
| [`scripts/verify_es_governance.py`](scripts/verify_es_governance.py) | `.py` | 291 | Developer/governance/verification script: verify_es_governance | fn: `sha256_upper`, `check_protected_files`, `check_git_state`, `check_archive`, `check_rev3_docs` | `__future__`, `argparse`, `hashlib`, `json` | Developer Tooling | Active Tooling |
| [`scripts/verify_r4_local.cjs`](scripts/verify_r4_local.cjs) | `.cjs` | 96 | Developer/governance/verification script: verify_r4_local | — | — | Developer Tooling | Active Tooling |
| [`scripts/verify_r4_wave2.py`](scripts/verify_r4_wave2.py) | `.py` | 394 | Developer/governance/verification script: verify_r4_wave2 | fn: `compute_hash`, `run` | `__future__`, `hashlib`, `os`, `shutil` | Developer Tooling | Active Tooling |
| [`scripts/verify_rev4_free_template.py`](scripts/verify_rev4_free_template.py) | `.py` | 130 | Developer/governance/verification script: verify_rev4_free_template | fn: `validate_template`, `main` | `__future__`, `json`, `pathlib`, `sys` | Developer Tooling | Active Tooling |
| [`scripts/vulnerability-waivers.json`](scripts/vulnerability-waivers.json) | `.json` | 36 | Developer/governance/verification script: vulnerability-waivers | — | — | Developer Tooling | Active Tooling |

#### Machine-Readable Audit Data & SBOMs (`scripts/data/`) (11 files)

| File | Type | LOC | Purpose | Key Symbols / Tables | Dependencies | Role | Status |
|---|---|---:|---|---|---|---|---|
| [`scripts/data/additions.json`](scripts/data/additions.json) | `.json` | 5 | Machine-readable audit/governance/SBOM input relocated from docs/ | — | — | Machine-Readable Data | Audit Data / SBOM |
| [`scripts/data/baseline.json`](scripts/data/baseline.json) | `.json` | 15 | Machine-readable audit/governance/SBOM input relocated from docs/ | — | — | Machine-Readable Data | Audit Data / SBOM |
| [`scripts/data/candidate-source-manifest.json`](scripts/data/candidate-source-manifest.json) | `.json` | 2698 | Machine-readable audit/governance/SBOM input relocated from docs/ | — | — | Machine-Readable Data | Audit Data / SBOM |
| [`scripts/data/endpoint-authorization-audit.md`](scripts/data/endpoint-authorization-audit.md) | `.md` | 152 | Machine-readable audit/governance/SBOM input relocated from docs/ | — | — | Machine-Readable Data | Audit Data / SBOM |
| [`scripts/data/endpoint-authorization-matrix.csv`](scripts/data/endpoint-authorization-matrix.csv) | `.csv` | 0 | Machine-readable audit/governance/SBOM input relocated from docs/ | — | — | Machine-Readable Data | Audit Data / SBOM |
| [`scripts/data/MIGRATION_REGISTRY.md`](scripts/data/MIGRATION_REGISTRY.md) | `.md` | 47 | Machine-readable audit/governance/SBOM input relocated from docs/ | — | — | Machine-Readable Data | Audit Data / SBOM |
| [`scripts/data/route-authorization-runtime-coverage.csv`](scripts/data/route-authorization-runtime-coverage.csv) | `.csv` | 0 | Machine-readable audit/governance/SBOM input relocated from docs/ | — | — | Machine-Readable Data | Audit Data / SBOM |
| [`scripts/data/sbom-dotnet.cdx.json`](scripts/data/sbom-dotnet.cdx.json) | `.json` | 819 | Machine-readable audit/governance/SBOM input relocated from docs/ | — | — | Machine-Readable Data | Audit Data / SBOM |
| [`scripts/data/sbom-frontend.cdx.json`](scripts/data/sbom-frontend.cdx.json) | `.json` | 2807 | Machine-readable audit/governance/SBOM input relocated from docs/ | — | — | Machine-Readable Data | Audit Data / SBOM |
| [`scripts/data/sbom-python.cdx.json`](scripts/data/sbom-python.cdx.json) | `.json` | 623 | Machine-readable audit/governance/SBOM input relocated from docs/ | — | — | Machine-Readable Data | Audit Data / SBOM |
| [`scripts/data/TASKTUNE-API-PARITY-MASTER-INVENTORY.csv`](scripts/data/TASKTUNE-API-PARITY-MASTER-INVENTORY.csv) | `.csv` | 0 | Machine-readable audit/governance/SBOM input relocated from docs/ | — | — | Machine-Readable Data | Audit Data / SBOM |

#### Script Regression Tests (`scripts/tests/`) (10 files)

| File | Type | LOC | Purpose | Key Symbols / Tables | Dependencies | Role | Status |
|---|---|---:|---|---|---|---|---|
| [`scripts/tests/test_api_parity_inventory.py`](scripts/tests/test_api_parity_inventory.py) | `.py` | 39 | Python script regression test: test_api_parity_inventory | fn: `test_real_inventory_passes_strict`, `test_rejects_fabricated_lines_and_partial` | `__future__`, `csv`, `sys`, `pathlib` | Test | Test / Fixture |
| [`scripts/tests/test_check_licenses.py`](scripts/tests/test_check_licenses.py) | `.py` | 43 | Python script regression test: test_check_licenses | — | — | Test | Test / Fixture |
| [`scripts/tests/test_check_python_vulns.py`](scripts/tests/test_check_python_vulns.py) | `.py` | 54 | Python script regression test: test_check_python_vulns | fn: `test_unfixed_waived_vuln_passes_before_expiry`, `test_waiver_fails_immediately_when_upstream_fix_ships`, `test_expired_waiver_or_unknown_vuln_blocks` | `datetime`, `importlib.util`, `pathlib` | Test | Test / Fixture |
| [`scripts/tests/test_cloudflare_migration_inventory.py`](scripts/tests/test_cloudflare_migration_inventory.py) | `.py` | 48 | Python script regression test: test_cloudflare_migration_inventory | fn: `test_inventory_exact_counts_and_double_run_determinism` | `__future__`, `json`, `sys`, `pathlib` | Test | Test / Fixture |
| [`scripts/tests/test_compose_topology.py`](scripts/tests/test_compose_topology.py) | `.py` | 95 | Python script regression test: test_compose_topology | fn: `render_compose`, `test_networks_separate_edge_internal_and_egress`, `test_only_caddy_publishes_host_ports_and_has_fixed_edge_ip`, `test_agents_and_clamav_have_egress_while_datastores_remain_internal_only`, `test_healthchecks_and_startup_dependencies_present` | `__future__`, `json`, `os`, `subprocess` | Test | Test / Fixture |
| [`scripts/tests/test_d1_tenant_isolation.py`](scripts/tests/test_d1_tenant_isolation.py) | `.py` | 45 | Python script regression test: test_d1_tenant_isolation | fn: `test_real_workers_api_src_passes_lint`, `test_lint_flags_raw_prepare_and_password_hash_leak`, `test_real_gateway_src_passes_lint`, `test_gateway_lint_flags_raw_prepare_and_secret_columns` | `__future__`, `pathlib`, `sys`, `verify_d1_tenant_isolation` | Test | Test / Fixture |
| [`scripts/tests/test_es_governance.py`](scripts/tests/test_es_governance.py) | `.py` | 68 | Python script regression test: test_es_governance | fn: `test_real_repo_passes_es0_governance`, `test_detects_tampered_protected_file`, `test_detects_broken_link_and_forbidden_infra`, `test_detects_archive_sha_mismatch` | `__future__`, `hashlib`, `json`, `sys` | Test | Test / Fixture |
| [`scripts/tests/test_infra_security.py`](scripts/tests/test_infra_security.py) | `.py` | 47 | Python script regression test: test_infra_security | fn: `test_redis_enforces_password_noeviction_and_disables_dangerous_commands`, `test_qdrant_enforces_api_key_in_service_and_api`, `test_api_appdata_uses_persistent_volume_not_tmpfs`, `test_least_privilege_and_pids_limits_across_services` | `__future__`, `test_compose_topology` | Test | Test / Fixture |
| [`scripts/tests/test_r4_migrations.py`](scripts/tests/test_r4_migrations.py) | `.py` | 286 | Python script regression test: test_r4_migrations | fn: `test_frozen_assets`, `db`, `upgrade`, `test_upgrade_and_repeat`, `test_interrupted_upgrade_and_conflict` | `hashlib`, `json`, `sqlite3`, `contextlib` | Test | Test / Fixture |
| [`scripts/tests/test_sqlserver_to_d1_migration.py`](scripts/tests/test_sqlserver_to_d1_migration.py) | `.py` | 72 | Python script regression test: test_sqlserver_to_d1_migration | fn: `test_sqlserver_to_d1_representative_dry_run_idempotent_and_rejects_orphans` | `__future__`, `sqlite3`, `pathlib`, `scripts.migrate_sqlserver_to_d1` | Test | Test / Fixture |

### 54.9 Area F — GitHub Actions & CI/CD (`.github/`, 8 files)

| File | Type | LOC | Purpose | Key Symbols / Tables | Dependencies | Role | Status |
|---|---|---:|---|---|---|---|---|
| [`.github/dependabot.yml`](.github/dependabot.yml) | `.yml` | 23 | Project file: dependabot | — | — | CI/CD | CI/CD |
| [`.github/ISSUE_TEMPLATE/feature.yml`](.github/ISSUE_TEMPLATE/feature.yml) | `.yml` | 24 | Project file: feature | — | — | CI/CD | CI/CD |
| [`.github/pull_request_template.md`](.github/pull_request_template.md) | `.md` | 18 | Project file: pull_request_template | — | — | CI/CD | CI/CD |
| [`.github/workflows/ci-release-pipeline.yml`](.github/workflows/ci-release-pipeline.yml) | `.yml` | 182 | GitHub Actions CI workflow: ci-release-pipeline | — | — | CI/CD | CI/CD |
| [`.github/workflows/dependency-scan.yml`](.github/workflows/dependency-scan.yml) | `.yml` | 68 | GitHub Actions CI workflow: dependency-scan | — | — | CI/CD | CI/CD |
| [`.github/workflows/e2e.yml`](.github/workflows/e2e.yml) | `.yml` | 43 | GitHub Actions CI workflow: e2e | — | — | CI/CD | CI/CD |
| [`.github/workflows/license-policy.yml`](.github/workflows/license-policy.yml) | `.yml` | 80 | GitHub Actions CI workflow: license-policy | — | — | CI/CD | CI/CD |
| [`.github/workflows/quality.yml`](.github/workflows/quality.yml) | `.yml` | 89 | GitHub Actions CI workflow: quality | — | — | CI/CD | CI/CD |

### 54.10 Area G — Deployment & Load Testing (`deploy/`, `load/`, 9 files)

| File | Type | LOC | Purpose | Key Symbols / Tables | Dependencies | Role | Status |
|---|---|---:|---|---|---|---|---|
| [`deploy/Caddyfile`](deploy/Caddyfile) | `(no ext)` | 0 | Project file: Caddyfile | — | — | Deployment | Deploy Config (Ref) |
| [`deploy/cloudflare-security-rules.json`](deploy/cloudflare-security-rules.json) | `.json` | 77 | Project file: cloudflare-security-rules | — | — | Deployment | Deploy Config (Ref) |
| [`deploy/cloudflared/config.yml.template`](deploy/cloudflared/config.yml.template) | `.template` | 0 | Project file: config.yml | — | — | Deployment | Deploy Config (Ref) |
| [`deploy/cloudflared/SETUP_RUNBOOK.md`](deploy/cloudflared/SETUP_RUNBOOK.md) | `.md` | 56 | Project file: SETUP_RUNBOOK | — | — | Deployment | Deploy Config (Ref) |
| [`deploy/Dockerfile.caddy`](deploy/Dockerfile.caddy) | `.caddy` | 0 | Project file: Dockerfile | — | — | Deployment | Deploy Config (Ref) |
| [`deploy/dotnet-gateway/Program.cs`](deploy/dotnet-gateway/Program.cs) | `.cs` | 162 | Project file: Program | — | — | Deployment | Deploy Config (Ref) |
| [`deploy/dotnet-gateway/TaskTune.AgentGateway.csproj`](deploy/dotnet-gateway/TaskTune.AgentGateway.csproj) | `.csproj` | 7 | .NET project manifest for TaskTune.AgentGateway | — | — | Deployment | Deploy Config (Ref) |
| [`deploy/monitoring/alerts.yml`](deploy/monitoring/alerts.yml) | `.yml` | 50 | Project file: alerts | — | — | Deployment | Deploy Config (Ref) |
| [`load/k6-ramp-5000.js`](load/k6-ramp-5000.js) | `.js` | 62 | Project file: k6-ramp-5000 | exports: `options`, `setup` | `k6/http`, `k6`, `k6/metrics` | Load Testing | Test / Fixture |

### 54.11 D1 Migration Dependency Map (`0001` → `0019`)

```mermaid
flowchart LR
    M1["0001-0004 (workers/api)\nCore, Subtasks, KB, Quotas"] --> M5["0005-0009 (r4-2-gateway)\nP1 Parity, Wave2, Usage, Settings"]
    M5 --> M10["0010-0011\nReporting Lines, Progress, AI Artifacts"]
    M10 --> M12["0012-0013\nSessions, MFA, Billing, Attachments, Jobs"]
    M12 --> M14["0014-0015\nGlobal Identity, Lifecycle, Meters, Webhooks"]
    M14 --> M16["0016-0017\nAI Registry, BYOK Vault, Egress Audit"]
    M16 --> M18["0018\nEmbedding Profiles & FTS5"]
    M18 --> M19["0019\nTenant Region (eu), D1 Caps, GDPR"]
```

### 54.12 Module Dependency Map (Derived from Actual Imports)

```mermaid
flowchart TD
    FE["tasktune-frontend/src/pages/*"] --> SVC["src/services/*"]
    SVC -->|"HTTPS /api/*"| IDX["workers/r4-2-gateway/src/index.mjs"]
    IDX --> RTR["src/router.mjs"]
    RTR --> AUTH["core/cf05_auth_service.mjs"]
    RTR --> P1["src/p1_routes.mjs"]
    RTR --> PLAT["core/control_plane_repo.mjs"]
    RTR --> TURN["core/turnstile.mjs & abuse_limiter_do.mjs"]
    P1 --> AI["core/ai/provider_registry_service.mjs"]
    AI --> VAULT["core/ai/byok_vault.mjs"]
    AI --> EGR["core/ai/egress_guard.mjs"]
    AI --> ADP["core/ai/provider_adapters.mjs"]
    P1 --> RAG["core/rag/rag_profiles.mjs & cf06_hybrid_rag.mjs"]
    P1 --> REG["core/region_and_free_controls.mjs"]
    P1 --> BIL["core/billing_service.mjs"]
    P1 --> REPO["core/d1_sql_repo.mjs & p1/p2/p3_*_repo.mjs"]
    REPO --> D1[("EU D1 (91 tables)")]
    RAG --> D1
    AG["tasktune-agents/agent1..5"] --> SH["tasktune_shared/* (prompt_guard, provider_egress, llm_factory)"]
    CI[".github/workflows/*.yml"] --> SCR["scripts/* & scripts/data/*"]
```

### 54.13 Generated, Ignored, Backup & Sensitive Directories

| Directory | Files | Total Size | Tracked | Safe to Regenerate | Purpose |
|---|---:|---:|---|---|---|
| `.git/` | `49` | 21.8 MiB | Ignored | No | Git repository object database & history |
| `.local-staging-secrets/` | `7` | 102.6 KiB | Ignored | No | Protected local staging credentials & preflight proofs (ACL-restricted; NEVER commit) |
| `.pytest_cache/` | `5` | 16.9 KiB | Ignored | Yes | pytest execution cache |
| `.serena/` | `4` | 22.3 KiB | Ignored | Yes | Local semantic indexer cache |
| `.venv-remediation/` | `11,618` | 119.5 MiB | Ignored | Yes | Python `3.12` virtual environment |
| `backups/` | `1,562` | 111.4 MiB | Ignored | No | Verified recovery snapshots & pre-consolidation Git bundle (NEVER delete) |
| `.pytest_cache/` | `5` | 16.9 KiB | Ignored | Yes | Generated build/dependency/cache output |
| `deploy/dotnet-gateway/bin/` | `6` | 202.5 KiB | Ignored | Yes | Generated build/dependency/cache output |
| `deploy/dotnet-gateway/obj/` | `29` | 288.2 KiB | Ignored | Yes | Generated build/dependency/cache output |
| `scripts/__pycache__/` | `7` | 69.0 KiB | Ignored | Yes | Generated build/dependency/cache output |
| `scripts/tests/__pycache__/` | `20` | 317.5 KiB | Ignored | Yes | Generated build/dependency/cache output |
| `tasktune-agents/.pytest_cache/` | `5` | 6.3 KiB | Ignored | Yes | Generated build/dependency/cache output |
| `tasktune-agents/__pycache__/` | `4` | 20.6 KiB | Ignored | Yes | Generated build/dependency/cache output |
| `tasktune-agents/agent1_chatbot/__pycache__/` | `7` | 15.8 KiB | Ignored | Yes | Generated build/dependency/cache output |
| `tasktune-agents/agent2_task_guidance/__pycache__/` | `9` | 43.8 KiB | Ignored | Yes | Generated build/dependency/cache output |
| `tasktune-agents/agent3_progress_tracking/__pycache__/` | `9` | 39.3 KiB | Ignored | Yes | Generated build/dependency/cache output |
| `tasktune-agents/agent4_Report_Agent/__pycache__/` | `4` | 12.5 KiB | Ignored | Yes | Generated build/dependency/cache output |
| `tasktune-agents/agent4_Report_Agent/agents/__pycache__/` | `2` | 3.4 KiB | Ignored | Yes | Generated build/dependency/cache output |
| `tasktune-agents/agent4_Report_Agent/agents/nodes/__pycache__/` | `5` | 13.8 KiB | Ignored | Yes | Generated build/dependency/cache output |
| `tasktune-agents/agent4_Report_Agent/models/__pycache__/` | `3` | 3.4 KiB | Ignored | Yes | Generated build/dependency/cache output |
| `tasktune-agents/agent5_email/__pycache__/` | `7` | 12.7 KiB | Ignored | Yes | Generated build/dependency/cache output |
| `tasktune-agents/internal_service/__pycache__/` | `1` | 7.8 KiB | Ignored | Yes | Generated build/dependency/cache output |
| `tasktune-agents/tasktune_shared/__pycache__/` | `5` | 37.4 KiB | Ignored | Yes | Generated build/dependency/cache output |
| `tasktune-agents/tests/__pycache__/` | `39` | 528.1 KiB | Ignored | Yes | Generated build/dependency/cache output |
| `tasktune-backend/TaskTuneAPI/TaskTune.API/bin/` | `305` | 94.8 MiB | Ignored | Yes | Generated build/dependency/cache output |
| `tasktune-backend/TaskTuneAPI/TaskTune.API/obj/` | `59` | 7.4 MiB | Ignored | Yes | Generated build/dependency/cache output |
| `tasktune-backend/TaskTuneAPI/TaskTune.Application/bin/` | `6` | 116.3 KiB | Ignored | Yes | Generated build/dependency/cache output |
| `tasktune-backend/TaskTuneAPI/TaskTune.Application/obj/` | `35` | 256.2 KiB | Ignored | Yes | Generated build/dependency/cache output |
| `tasktune-backend/TaskTuneAPI/TaskTune.AttachmentMigration/bin/` | `99` | 20.3 MiB | Ignored | Yes | Generated build/dependency/cache output |
| `tasktune-backend/TaskTuneAPI/TaskTune.AttachmentMigration/obj/` | `39` | 688.0 KiB | Ignored | Yes | Generated build/dependency/cache output |
| `tasktune-backend/TaskTuneAPI/TaskTune.Infrastructure/bin/` | `13` | 1.1 MiB | Ignored | Yes | Generated build/dependency/cache output |
| `tasktune-backend/TaskTuneAPI/TaskTune.Infrastructure/obj/` | `37` | 1.7 MiB | Ignored | Yes | Generated build/dependency/cache output |
| `tasktune-backend/TaskTuneAPI/TaskTune.Tests/bin/` | `351` | 59.7 MiB | Ignored | Yes | Generated build/dependency/cache output |
| `tasktune-backend/TaskTuneAPI/TaskTune.Tests/obj/` | `37` | 2.6 MiB | Ignored | Yes | Generated build/dependency/cache output |
| `tasktune-frontend/dist/` | `58` | 2.1 MiB | Ignored | Yes | Generated build/dependency/cache output |
| `tasktune-frontend/node_modules/` | `22,252` | 220.6 MiB | Ignored | Yes | Generated build/dependency/cache output |
| `tasktune-frontend/test-results/` | `1` | 45 B | Ignored | Yes | Generated build/dependency/cache output |
| `workers/api/.wrangler/` | `1` | 119 B | Ignored | Yes | Generated build/dependency/cache output |
| `workers/es2-feasibility/.wrangler/` | `29` | 720.4 KiB | Ignored | Yes | Generated build/dependency/cache output |
| `workers/es2-feasibility/python-agent-probe/src/__pycache__/` | `2` | 33.5 KiB | Ignored | Yes | Generated build/dependency/cache output |
| `workers/r4-1-bench/.wrangler/` | `1` | 119 B | Ignored | Yes | Generated build/dependency/cache output |
| `workers/r4-2-gateway/.wrangler/` | `2` | 2.5 KiB | Ignored | Yes | Generated build/dependency/cache output |

### 54.14 File Inventory Verification Metadata

- **Inventory command:** `E:\TaskTune\.venv-remediation\Scripts\python.exe repo_inventory.py` (read-only AST/regex walk of `E:\TaskTune`).
- **Files inspected & documented:** `689` project-owned files across `9` top-level areas (`0` unknown files).
- **Generated/ignored files grouped separately:** All `node_modules/`, `.venv-remediation/`, `.git/`, `dist/`, `bin/`, `obj/`, `backups/`, `.local-staging-secrets/`, and cache directories summarized by count and byte size.
- **Mutation guarantee:** Documentation-only extension — zero application source changes, zero migrations changed, zero files deleted, zero Git commits/pushes, zero Cloudflare mutations.
