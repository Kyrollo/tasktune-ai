# TaskTune AI — Architecture Decision Records (ADRs)

## ADR-001: Modular Monolith on Cloudflare Workers + D1 as Single Authoritative Backend
- **Status:** Accepted (Implemented)
- **Context:** The repository previously contained both `.NET 10` + SQL Server (`tasktune-backend/`) + Python LangGraph (`tasktune-agents/`) and Cloudflare Workers (`workers/r4-2-gateway/`) + D1. Maintaining two independent write backends risks split-brain state, duplicated auth logic, and inconsistent multi-tenancy.
- **Decision:** Standardize on `workers/r4-2-gateway` + Cloudflare D1 (EU jurisdiction) as the **sole authoritative SaaS write backend**, organized as a modular monolith (`src/router.mjs`, `src/modules/*/routes.mjs`, cohesive domain services/adapters, tenant-scoped repositories). Legacy `.NET`/Python code remains archived for reference and regression comparison only — zero dual-writes.
- **Consequences:** Single deployment artifact, unified auth/RBAC/tenant boundary, lower operational overhead. Oversized core modules are incrementally decomposed into `src/modules/<domain>/` with backwards-compatible re-exports.

## ADR-002: Shared-Schema Multi-Tenancy with Mandatory `company_id` Scoping
- **Status:** Accepted (Implemented & Hardened in Phase 3)
- **Context:** TaskTune targets 200+ active B2B companies. Database-per-tenant at `$0` Free budget is constrained by operational management and plan caps, while logical isolation requires airtight query discipline.
- **Decision:** Shared D1 schema with `company_id` on every tenant-owned table, composite indexes starting with `company_id`, tenant-integrity triggers where legacy migrations lacked FKs, and tenant context derived strictly from verified JWTs + active DB session/membership checks. Static analysis (`scripts/verify_d1_tenant_isolation.py`) enforces tenant scoping, explicit column projections, and bounded reads across all gateway files.
- **Consequences:** Simple schema rollout and backup strategy today; clean future upgrade path to horizontal D1 sharding via `src/core/db_router.mjs`.

## ADR-003: PBKDF2-SHA256-100k CPU Budget vs Cloudflare Workers Free
- **Status:** Accepted (Security Non-Negotiable; Capacity Gate Open)
- **Context:** Live `wrangler tail` telemetry on `tasktune-saas-staging` measured `POST /api/auth/login` at `15–19 ms` CPU (`p50=16 ms`) and `POST /api/platform/auth/login` at `20–22 ms` CPU, exceeding the documented `10 ms` nominal Workers Free CPU cap.
- **Decision:** **Do NOT weaken PBKDF2-100k iterations, MFA, lockout, or CSRF.** Operate staging at `$0` Workers Free for bounded testing only. Require owner approval for **Cloudflare Workers Paid (`$5/mo`, up to `30s` CPU)** or a dedicated external authentication verifier prior to production launch.
- **Consequences:** Zero compromise on OWASP password storage strength; honest production release gate recorded in `docs/performance/CAPACITY_PLAN.md`.

## ADR-004: D1 Capacity Strategy (Single D1 vs Horizontal D1 Sharding vs Managed PostgreSQL via Hyperdrive)
- **Status:** Proposed (Benchmarked in Phase 9)
- **Context:** D1 processes queries single-threadedly per database instance; Workers Free limits daily reads/writes (`5M` read / `100k` written rows/day) and Worker requests (`100k/day`).
- **Decision:** Keep a single optimized EU D1 (`0027` composite indexes + keyset pagination + bounded reads) while on `$0` budget, behind the `src/core/db_router.mjs` abstraction. Avoid dual-writing or premature migration. Re-evaluate horizontal tenant D1 sharding (Option B) or managed PostgreSQL via Hyperdrive (Option C) strictly using measured 200-tenant benchmark throughput documented in `docs/performance/CAPACITY_PLAN.md`.
- **Consequences:** Zero unnecessary cost or migration churn while preserving clean future horizontal scale-out.

## ADR-005: Provider-Agnostic BYOK AI Model with Honest Disabled States
- **Status:** Accepted (Implemented)
- **Context:** Under the `$0` operating budget and owner decision, subscription plans do not bundle platform-paid AI tokens.
- **Decision:** Each tenant or user supplies its own API key encrypted with AES-256-GCM (`enc:v2`) inside the BYOK vault. Central platform AI keys remain disabled (`PLATFORM_AI_KEYS_ENABLED="false"`). Missing keys return honest `400 AI_BYOK_REQUIRED` — never fake `200` fallback responses. Only 5 single-job agents exist.
- **Consequences:** Zero runaway LLM COGS, clear cost attribution, strict per-tenant isolation.

## ADR-006: Paddle Merchant of Record (No Stripe for Egypt Individual Seller)
- **Status:** Accepted (Implemented, Pending External Onboarding)
- **Context:** Owner operates from Egypt as an individual developer. Stripe does not support individual Egypt-based sellers directly.
- **Decision:** Integrate Paddle as Merchant of Record behind `src/modules/billing/adapters.mjs`. Disable billing checkout (`BILLING_PROVIDER="disabled"`) until Paddle Egypt individual-seller onboarding and approved pricing are finalized. Sandbox/stripe_test direct-completion modes are hard-blocked in `staging` and `production`.
- **Consequences:** Clean tax/MoR compliance path with fail-closed production safety.

## ADR-007: Public Customer App vs Access-Protected Platform Administration
- **Status:** Accepted (Hardened in Phase 4)
- **Context:** Platform administration exposes cross-tenant control-plane operations (lifecycle suspension, plan management, monitoring, DLQ retry).
- **Decision:** Protect administrative hosts/staging perimeter with Cloudflare Access, verify `Cf-Access-Jwt-Assertion` inside `/api/platform/*` when `REQUIRE_CF_ACCESS_FOR_PLATFORM="true"`, remove public operator login links from customer `/login`, and keep mandatory TOTP MFA + step-up verification on every mutation.
- **Consequences:** Defense-in-depth perimeter + identity + step-up isolation.

## ADR-008: D1 FTS5 Lexical Search Default (Vector Search Deferred)
- **Status:** Accepted (Implemented)
- **Context:** Paid vector indexes (`Vectorize`) and embedding APIs are excluded under the `$0` budget.
- **Decision:** Use EU D1 SQLite FTS5 (`knowledge_chunks_fts`) with live D1 ACL filtering for EN/AR lexical retrieval. Document the operational caveat that `wrangler d1 export --remote` skips FTS5 virtual tables, requiring FTS5 index rebuild after logical restores.
- **Consequences:** Fast EU-resident bilingual search at `$0`, honest non-semantic capability disclosure.

## ADR-009: Restrained Enterprise SaaS Design System & WCAG 2.2 AA
- **Status:** Accepted (Implemented in Phase 6)
- **Context:** Early screens mixed card-heavy layouts, missing `<main>` landmarks on auth views, and unlabeled icon buttons.
- **Decision:** Standardize on flat hairline surfaces, tabular numerals, concise role-specific workflows, shared accessible UI primitives (`PageHeader`, `MetricStrip`, `Alert`, `EmptyState`, `ConfirmDialog`, `Pagination`, focus-trapped `Modal`), and full EN (LTR) / AR (RTL) parity.
- **Consequences:** Professional, dense, accessible product UI without generic decorative clutter.
