# TaskTune AI SaaS — Authoritative Master Execution Plan (Revision 4)

- **Document Status:** `REVISION 4 — APPROVED BY OWNER WITH CORRECTIONS A & B (EXECUTING LOCAL R1–R8)`
- **Revision Date:** `2026-12-30`
- **Current Engineering Classification:** **`LOCAL IMPLEMENTATION`** (NOT staging-deployed, NOT production-ready)
- **Canonical Repository / Branch:** `E:\TaskTune\tasktune-ai-remediation` (`feat/saas-v1`, local base `8824270`)
- **Authoritative Companions:** [REVISION-RECORD-2026-12-30.md](REVISION-RECORD-2026-12-30.md) · [FREE-TIER-FEASIBILITY-MATRIX.md](FREE-TIER-FEASIBILITY-MATRIX.md) · [DECISION-REGISTER.md](DECISION-REGISTER.md) · [STAGING-AUTHORIZATION-PACKET.md](STAGING-AUTHORIZATION-PACKET.md) · [ADR-004](DECISIONS/ADR-004-password-hashing-workers.md) · [ADR-005](DECISIONS/ADR-005-zero-budget-free-tier-deployment.md) · [ADR-006](DECISIONS/ADR-006-provider-agnostic-ai-platform.md) · [ADR-007](DECISIONS/ADR-007-eu-first-data-residency-and-region-aware-architecture.md) · [ADR-008](DECISIONS/ADR-008-turnstile-and-abuse-protection.md) · [ADR-009](DECISIONS/ADR-009-provider-abstractions-billing-email-scanning-analytics.md)
- **Supersession:** Single canonical forward master plan; supersedes Revision 3 draft and conflicting budget/vendor/residency/DB assumptions in [TASKTUNE_SAAS_MASTER_PRODUCT_ENGINEERING_CHARTER.md](../TASKTUNE_SAAS_MASTER_PRODUCT_ENGINEERING_CHARTER.md) while preserving the Charter's engineering, testing, isolation, and evidence-labeling standards.

---

## 1. Executive Summary of Final Revision 4 Decisions

| Domain | Final Revision 4 Posture | Status |
|---|---|---|
| **Budget (`O2`)** | **`$0` available budget now.** Cloudflare Free + genuinely free services only; zero Workers Paid, zero R2 card-on-file/overage dependencies, zero paid APIs/trials/credits. Never weaken security to fit Free limits. | `CONFIRMED` |
| **AI Platform (`O4`)** | **Provider-agnostic AI platform.** OpenAI-compatible + native protocol adapters; 9 independent capabilities; platform → tenant → Workspace → personal user hierarchy; explicit-only fallback. | `CONFIRMED` / `SELECTED DEFAULT` |
| **AI Key Ownership (`O4a`)** | **BYOK initial operating model** with explicit credential-source selection & billing ownership (Workspace shared vs. personal user credentials where permitted; Workspace admins can never access personal keys; zero silent payer switch or cross-source fallback; audit/usage attribution by source without secret leakage). Future-ready **Hybrid** central keys stay **DISABLED** (`$0` TaskTune AI spend). | `CONFIRMED` (BYOK) / `SEPARATE APPROVAL GATE` (Hybrid) |
| **Current Database (`D8`)** | Existing repo DB is **development/test ONLY** — NEVER migrated or copied to staging/prod. Staging gets a brand-new `--jurisdiction=eu` D1 with synthetic data; future production DB is a separate clean-room gate; portable `TenantRepository` preserved. | `CONFIRMED` |
| **Geography (`D9`)** | **EU-27 first** (GDPR foundational, EU data-at-rest `--jurisdiction=eu`, honest global-edge disclosure). UK/Switzerland/non-EU EEA and **Egypt** are later expansion workstreams (`O6`, Phase R14). No Egyptian production data handled merely due to owner location. | `CONFIRMED` / `SELECTED DEFAULT` |
| **Anti-Bot (`D10`)** | **Cloudflare Turnstile** (Managed mode) + mandatory server-side Siteverify (`300s`/single-use + replay guard, action/hostname checks, fail-closed signup/reset/invite, risk-based login) + layered DO rate limits + SPA CSP + local test verifier. | `CONFIRMED` / `SELECTED DEFAULT` |
| **RAG & Search** | **D1 FTS5 lexical search** as `$0` default (honestly disclosed as lexical, NOT semantic vector retrieval). Semantic vector search **disabled** until an EU-compatible `$0` or funded vector DB is verified. | `SELECTED DEFAULT` |
| **Email, Attachments & Billing** | Live email **disabled** (`EMAIL_PROVIDER=disabled`, local fake in dev/CI); attachments & scanning **disabled** (`ENABLE_ATTACHMENTS=false`, local EICAR fake; public free scanners prohibited); billing **disabled** (`BILLING_PROVIDER=disabled`, zero published prices; `minimal`/`default`/`max` profiles retained; Stripe optional plugin only). | `SELECTED DEFAULT` / `DEFERRED` |
| **Auth CPU Guard** | Preserve `PBKDF2-100k` / legacy BCrypt (`ADR-004`). Prior `39 ms` probe is **not** proof of exceeding Free `10 ms` CPU; R10 must measure `performance.now()` wall-clock duration and actual platform CPU time separately (cold/warm, hash/verify, p50/p95/p99, concurrency, `1102` errors). No Free-tier auth compatibility claim before R10; keep public login disabled if unreliable rather than weakening hashing. | `CONFIRMED` |
| **Preserved Local Work** | Completed local Phases **0–G** & Tracks **X1–X3** (`c3fe673`..`8824270`, verified `wave5-suite.json`: Workers `82/82`, Migrations `21/21`, D1 lint `45/45`, API parity `155/0`, Python `144/144`, Vitest `26/26`, Playwright `30/30`) preserved intact. | `LOCAL IMPLEMENTATION` |

---

## 2. Complete Product & System Architecture

```mermaid
flowchart TB
  subgraph Client["Browser / SPA (EN/AR · LTR/RTL)"]
    SPA["React SPA (Workers Static Assets — Free Unlimited)"]
    TW["Cloudflare Turnstile (Managed Mode · SPA CSP _headers)"]
  end

  subgraph Edge["Cloudflare Free Account 776f0b633de4beac53f0148f457c14ec ($0.00)"]
    GW["Workers Free Gateway (100k req/day · 10ms CPU · workers.dev)<br/>Auth/MFA · TenantContext · PlatformContext · Turnstile Siteverify · Observability"]
    DO["EU SQLite Durable Object (.jurisdiction('eu'))<br/>AbuseLimiterDO — Auth/Signup/Reset/Turnstile Counters Only"]
    D1["Fresh EU-Jurisdiction D1 (--jurisdiction=eu · Synthetic Data in R9)<br/>500MB/DB · 100k writes/day · 7d Time Travel<br/>Core Schema + D1 FTS5 Lexical Search + Bounded async_jobs Outbox"]
    CRON["1 Bounded Cron Trigger (<=10ms CPU, <=15m polling)<br/>Lightweight Maintenance & Non-Critical Outbox Drain (NOT Queue SLA)"]
    LOGS["Workers Logs Free (<=10% sampled · Redacted JSON · 7d retention)"]
  end

  subgraph AI["Provider-Agnostic BYOK AI Layer (ADR-006)"]
    POL["6-Step Policy & Credential Resolver<br/>Platform Catalog -> Tenant Policy -> Workspace BYOK -> Personal BYOK -> Model/Capability -> (Platform Keys OFF)"]
    EGR["Hardened Egress Gateway<br/>HTTPS-Only · Private/Metadata Block · Allow-List · DoH · Manual Redirect · 2MiB Cap · Breaker"]
    AD["Protocol Adapters<br/>OpenAI-Compatible · Native (Anthropic/Gemini/etc.) · LocalFake (CI)"]
  end

  subgraph Off["Disabled at $0 (Deterministic Local Fakes in Dev/CI; Funded Gate R12)"]
    R2["Object Storage / R2 EU (Card-on-file overage risk -> OFF)"]
    AV["MalwareScannerAdapter (Private Scanner Required -> OFF)"]
    VEC["Semantic VectorStoreAdapter (No EU Free Vector DB -> OFF)"]
    MAIL["EmailProvider (Domain O1 + Legal Needed -> OFF)"]
    BILL["BillingProvider Checkout (BILLING_PROVIDER=disabled)"]
  end

  SPA --> GW
  TW -.token.-> GW
  GW --> DO
  GW --> D1
  CRON --> D1
  GW --> LOGS
  GW --> POL --> EGR --> AD
  GW -.flagged OFF at $0.-> Off
```

---

## 3. Provider-Agnostic AI Design & BYOK Security Model (`ADR-006`)
- **Initial Mode (`CONFIRMED`):** **BYOK with Explicit Credential Selection & Billing Ownership** — Workspace admins define permitted credential sources (`allow_personal_keys`, explicit `credential_selection_policy`, allowed providers/capabilities, revocation). Individual users manage personal credentials only where Workspace policy permits, and **Workspace administrators can NEVER access, decrypt, or invoke personal user credentials**. If both sources exist, resolution applies the user's explicit preference or Workspace's explicit policy — **NEVER silently selecting a credential that changes who pays** and **NEVER silently falling back from one credential source to another**. Every request emits audit & usage attribution `(company_id, user_id, provider_id, model_id, credential_source, connection_id)` without exposing secrets. UI & Terms explicitly disclose that the provider bills the credential owner directly. Platform-managed keys stay **disabled** (`$0` TaskTune inference, zero central fallback).
- **Precedence & Hierarchy:** (1) Platform adapter catalog → (2) Tenant policy (`allow_personal_keys`, explicit `credential_selection_policy`, allowed providers/capabilities/regions) → (3) Explicit credential source (`Workspace` vs. `Personal`, zero silent switch/fallback) → (4) Verified capability + model binding → (5) Platform keys disabled.
- **Two Protocol Levels + 9 Independent Capabilities:** OpenAI-compatible adapter (Base URL, API key, model ID, endpoints, limits) + Native adapters; independent model-scoped capabilities (`chat`, `tools`, `json_schema`, `embeddings`, `rerank`, `vision`, `stt`, `tts`, `image_generation`) gated by bounded tenant-initiated probes.
- **Vault & Egress Security:** AES-256-GCM with `company_id|connection_id|owner_type|owner_user_id|provider_id|key_version` AAD; strict separation of personal vs Workspace keys; write-only API (fingerprint only); versioned rotation, immediate revocation, audit trail, documented master-key backup/rotation; zero logging of keys/prompts/documents. Custom Base URLs are **Workspace-admin opt-in** (platform default OFF): HTTPS-only, approved ports, private/loopback/link-local/metadata IP block, exact-host allow-list, DoH validation, `redirect: "manual"` (zero cross-host credential forwarding), `2 MiB` response cap, egress audit events, and fail-closed disable if runtime cannot enforce a security guarantee (`RSK-17`).
- **RAG & Embeddings (`SELECTED DEFAULT`):** D1 FTS5 lexical search at `$0` (honestly disclosed as lexical, NOT semantic vector search; backup/restore recreates virtual tables via migration + rebuild from `knowledge_chunks`). Semantic vector search stays **disabled** until an EU-compatible zero-cost or funded store is verified. Each collection stores `embedding_provider`, `model_id`, `dimensions`, `version`, `chunking_config_json`, `index_version`, `region_tag`, `reindexing_status`; incompatible dimensions rejected (`409`); live D1 ACL check always precedes prompts.

---

## 4. EU-27 First Data & Database Architecture (`ADR-007`)
- **EU-27 First (`SELECTED DEFAULT`):** GDPR foundational; new staging D1 uses `--jurisdiction=eu` (irreversible, verified at creation) and `AbuseLimiterDO` uses `.jurisdiction("eu")`. Global processing of Workers compute, Turnstile, `DurableObjectId` debug logs, and sampled Workers Logs is explicitly disclosed — **never claim EU-only compute/processing on Cloudflare Free.**
- **Real Customer Data Restriction:** Staging runs strictly on synthetic data; real EU customer data is **blocked** until all 7 legal/DPA/controller/transfer/retention/entity/beta-gate prerequisites (`ADR-007` §3) are approved.
- **Database Lifecycle (`CONFIRMED` `D8`):** Current repo DB = **dev/test ONLY** (preserved for dev/regression, never migrated or copied to staging/prod); EU staging (R9) = fresh synthetic EU D1; Production (R13) = clean-room production DB under separate approval (`O9`); portable `TenantRepository` preserved for future EU PostgreSQL or regional cell.

---

## 5. Zero-Budget Cloudflare Free, Turnstile, Email, Attachments & Billing
- **Cloudflare Free (`ADR-005`, [FREE-TIER-FEASIBILITY-MATRIX.md](FREE-TIER-FEASIBILITY-MATRIX.md)):** Workers Free (`100k req/day`, `10 ms` CPU), EU D1 (`5M reads/day`, `100k writes/day`, `500 MB/DB`, `7d` Time Travel — verified `2026-12-30`), minimal EU SQLite DO (`100k req/day`), 1 bounded Cron Trigger (polling outbox — NOT production queue guarantees!), Turnstile Free (unlimited, `*.workers.dev` FQDN verified), sampled redacted logs (`0.5 GB/day`, `7d`). Excluded at `$0`: Workers Paid, R2, Queues/DLQ, Vectorize, Workflows, paid containers/DB/monitoring.
- **Turnstile (`ADR-008`):** Managed mode + mandatory server Siteverify (`300s`/single-use + 5-min replay cache, action+hostname checks, `3s` timeout, fail-closed `503` on signup/reset/invite/public forms, risk-based login challenge after 3 failures) + EU `AbuseLimiterDO` + SPA-only CSP (`public/_headers`) + offline `LocalTurnstileVerifier`.
- **Email (`ADR-009`):** `EMAIL_PROVIDER=disabled` in staging; local fake in dev/CI; zero vendor assumptions; never claim live email verification works until verified domain (`O1`) + SPF/DKIM/DMARC + approved provider exist.
- **Attachments & Malware Scanning (`ADR-009`):** `ENABLE_ATTACHMENTS=false` in staging; local EICAR scanner in dev/CI; public free scanners (VirusTotal Free, etc.) **prohibited**; never claim file security while disabled; require real Clean scan before downloads when funded (R12).
- **Billing (`ADR-009`):** `BILLING_PROVIDER=disabled`, checkout disabled, zero published prices, `minimal`/`default`/`max` profiles preserved, Stripe optional plugin only; EU MoR (Paddle/Lemon Squeezy) vs EU Gateways (Stripe/Mollie) vs Egypt Gateways (Paymob/Kashier/Fawry) researched without activating any vendor.

---

## 6. Full Phase-by-Phase Execution Roadmap (Preserved 0–G + Forward R1–R15)

### Preserved Completed Local Baseline (`LOCAL IMPLEMENTATION` — Do Not Rewrite)
Phases **0–G** & Tracks **X1–X3** (`c3fe673`..`8824270`, verified `wave5-suite.json`: Workers `82/82`, Migrations `21/21`, Wave-2 `PASS`, D1 lint `45/45`, API parity `155/0`, Python `144/144`, ESLint `0`, Vitest `26/26`, Vite build `PASS`, Playwright `30/30`, supply-chain `0` blocking vulns, `ZERO_SECRET_HITS`).

---

### Local Zero-Cost Engineering Phases (R1–R8 — Cost Class: `Local / Offline $0`)

#### Phase R1 — Provider-Agnostic AI Core & BYOK Vault
- **Objective:** Implement [ADR-006](DECISIONS/ADR-006-provider-agnostic-ai-platform.md) provider registry, capability catalog/probes, Workspace + personal BYOK vault, OpenAI-compatible & native adapters, hardened SSRF/DoH egress, normalized errors, and explicit-only fallback.
- **Dependencies:** Owner approval of Revision 4 plan to start R1.
- **Scope:** Additive migrations `0016`–`0017`; provider/model catalog & capability declarations (9 capabilities); Workspace + personal AES-256-GCM vault (AAD-bound, write-only, rotate/revoke/delete, master-key rotation runbook; personal credentials inaccessible to Workspace admins); explicit credential-source precedence & billing ownership (`allow_personal_keys`, `credential_selection_policy`, explicit user selection, zero silent payer switch or cross-source fallback, audit/usage attribution by source without key leakage, platform keys disabled); hardened egress (HTTPS, private/metadata IP block, Workspace opt-in allow-list, DoH, `redirect: "manual"`, `2 MiB` cap, egress audit); backwards-compatible `/api/ai/config` facade.
- **Likely Files Affected:** `workers/r4-2-gateway/migrations/0016–0017*.sql`, `workers/r4-2-gateway/src/core/ai/*`, `provider_egress.mjs`, `cf06_quota_and_ai.mjs`, `p3_ai_kb_core_repo.mjs`, `p1_routes.mjs`, `scripts/tests/test_r4_migrations.py`, `scripts/verify_d1_tenant_isolation.py`.
- **Tests:** ≥60 SSRF/redirect/IP-encoding/DNS-rebinding block tests; capability-gating `400`; credential-source precedence, explicit payer ownership, admin blocked from personal keys, revocation, zero silent fallback between sources/providers; key masking/rotation/revocation; usage & audit attribution without key exposure; cross-tenant isolation; existing `82/82` Worker tests green.
- **Acceptance Criteria:** Adding an OpenAI-compatible provider needs zero business-logic edits; zero plaintext key exposure; zero silent credential/payer switching; Workspace admins cannot access personal keys; zero TaskTune central key usage; D1 lint `0` errors.
- **Cost Class:** `Local / Offline $0` · **Security Implications:** High (credential vault `RSK-19`, custom egress SSRF `RSK-17`). · **Risks:** `RSK-06`, `RSK-16`, `RSK-17`, `RSK-19`. · **Owner Input:** None (all technical defaults finalized in Revision 4).
- **Exit Gate:** `Unit` + `Local Integration` + `Static` D1 lint 100% PASS with `LocalFakeAiAdapter`.

#### Phase R2 — RAG & Embedding Profiles (D1 FTS5 Lexical Default)
- **Objective:** Decouple RAG from Vectorize and any single embedding vendor; ship EU-resident D1 FTS5 lexical search as `$0` default while preserving clean vector-adapter portability.
- **Dependencies:** R1.
- **Scope:** Additive migration `0018` (`embedding_provider_id`, `embedding_model`, `embedding_dimensions`, `embedding_version`, `chunking_config_json`, `index_version`, `region_tag`, `reindexing_status`, `vector_store`, FTS5 virtual table + sync triggers); `EmbeddingProvider` & `VectorStoreAdapter` (`D1Fts5LexicalStore` active, semantic vector search disabled at `$0`); dimension/model mismatch guard (`409`); budgeted shadow re-indexing workflow; live D1 `knowledge_access_grants` ACL check; FTS5 rebuild helper for backup/restore; EN/AR lexical evaluation report disclosing limitations vs semantic search.
- **Likely Files Affected:** `migrations/0018*.sql`, `src/core/cf06_hybrid_rag.mjs`, `src/core/rag/*`, `p1_routes.mjs`, `tests/phase_e_integrations_rag.test.mjs`.
- **Tests:** Mismatch `409`, shadow re-index atomic flip, ACL revoke drop (`0` leaks), FTS5 migration rebuild drill, EN/AR lexical baseline on `rag_en_ar_ground_truth.json`.
- **Acceptance Criteria:** Zero mixed dimensions/models; zero ACL leaks; honest lexical-baseline recall/MRR recorded; zero paid embedding/vector dependency.
- **Cost Class:** `Local / Offline $0` · **Security Implications:** Tenant ACL enforcement before prompts (`RSK-01`). · **Risks:** `RSK-09`, `RSK-21`, `RSK-25` (FTS5 export/write amplification). · **Owner Input:** None for R2 build (`O10` Arabic review before beta sign-off).
- **Exit Gate:** `Local Integration` RAG/ACL/FTS5 rebuild tests 100% PASS.

#### Phase R3 — Cloudflare Turnstile & Layered Abuse Prevention
- **Objective:** Implement [ADR-008](DECISIONS/ADR-008-turnstile-and-abuse-protection.md) server-side Siteverify, replay/expiry enforcement, layered DO rate limits, SPA CSP, and local test verifier.
- **Dependencies:** Baseline Phase G.
- **Scope:** `workers/r4-2-gateway/src/core/turnstile.mjs` (Siteverify client, `300s`/single-use + 5-min token-hash replay cache, `3s` timeout, `1` retry w/ `idempotency_key`, `action` + `hostname` check, `LocalTurnstileVerifier`); protect onboarding/registration, password reset, invitations, public forms (fail-closed `503`), and risk-based login (after 3 failures); minimal EU SQLite `AbuseLimiterDO`; SPA `public/_headers` Turnstile CSP (keeping API `default-src 'none'`).
- **Likely Files Affected:** `src/core/turnstile.mjs`, `src/core/abuse_limiter_do.mjs`, `router.mjs`, `cf05_auth_service.mjs`, `control_plane_repo.mjs`, `tasktune-frontend/public/_headers`.
- **Tests:** Missing/invalid/expired/replayed/wrong-action/wrong-hostname token → `403`; Siteverify timeout → fail-closed `503` on signup/reset/invite; risk-triggered login challenge after 3 failures; zero live Cloudflare calls in CI.
- **Acceptance Criteria:** Zero frontend-only bypasses; deterministic offline test suite PASS.
- **Cost Class:** `Local / Offline $0` · **Security Implications:** Blocks bot signup, credential stuffing, and Free-quota exhaustion (`RSK-14`). · **Risks:** `RSK-14`. · **Owner Input:** None.
- **Exit Gate:** `Unit` + `Local Integration` Turnstile/abuse tests 100% PASS.

#### Phase R4 — Tenant Region, Repository Portability, Free-Tier Guardrails & GDPR Helpers
- **Objective:** Implement [ADR-007](DECISIONS/ADR-007-eu-first-data-residency-and-region-aware-architecture.md) and [ADR-005](DECISIONS/ADR-005-zero-budget-free-tier-deployment.md) data/quota controls.
- **Dependencies:** Baseline Phase G.
- **Scope:** Additive migration `0019` (`data_region='eu'`, `db_shard_key`, `residency_mode`, `allowed_ai_regions_json`, per-tenant daily req/write guardrails); portable `TenantRepository` & `resolveTenantDb(env, region)` seam; local D1 write-amplification profiler (`rows_read`/`rows_written` per journey, incl. FTS5 triggers) + session `last_used_at` throttling; `1` bounded Cron Trigger handler (`scheduled`) draining lightweight `async_jobs` with `<=10 ms` batch cap (explicitly documented as best-effort, NOT queue SLA); `PLATFORM_READ_ONLY` switch; GDPR user-level DSAR export & pseudonymized erasure preserving tenant FK integrity.
- **Likely Files Affected:** `migrations/0019*.sql`, `d1_sql_repo.mjs`, `control_plane_repo.mjs`, `cf06_integrations.mjs`, `router.mjs`, `index.mjs`.
- **Tests:** Write-profiler assertions per API flow; hot-tenant cap trips `429` before global cap; cron outbox drain + `DeadLetter` after 3 fails; user DSAR export & pseudonymized erasure preserving audit integrity.
- **Acceptance Criteria:** Measured local write profile saved; `PLATFORM_READ_ONLY` keeps export/delete alive; portable repository seam clean.
- **Cost Class:** `Local / Offline $0` · **Security Implications:** GDPR Art. 15–20 readiness & noisy-neighbor containment. · **Risks:** `RSK-03`, `RSK-14`, `RSK-18`, `RSK-20`, `RSK-25`. · **Owner Input:** None for local build (`O6` legal entity before R11).
- **Exit Gate:** Profiler report + `Local Integration` tests PASS.

#### Phase R5 — Vendor-Neutral Integrations & Disabled `$0` Defaults
- **Objective:** Implement [ADR-009](DECISIONS/ADR-009-provider-abstractions-billing-email-scanning-analytics.md) clean disabled defaults and decoupled interfaces across Billing, Email, Scanning, Storage, Analytics, and Monitoring.
- **Dependencies:** R4.
- **Scope:** `BILLING_PROVIDER=disabled` default (checkout/webhooks return controlled `503 BILLING_DISABLED`; entitlement profiles still enforced; Stripe test adapter kept strictly as optional plugin); `EMAIL_PROVIDER=disabled` / `local_fake`; `ENABLE_ATTACHMENTS=false` default + `MalwareScannerAdapter` (`local_eicar` / `disabled`) + `ObjectStorageAdapter` (`in_memory` / `disabled`); `AnalyticsAdapter` (`noop`); `ObservabilitySink`.
- **Likely Files Affected:** `billing_service.mjs`, `cf06_integrations.mjs`, `router.mjs`, `p1_routes.mjs`, new adapter registries.
- **Tests:** Full local suite passes in **both** zero-budget disabled mode (`BILLING_PROVIDER=disabled`, `ENABLE_ATTACHMENTS=false`, `EMAIL_PROVIDER=disabled`) AND offline deterministic-adapter mode.
- **Acceptance Criteria:** Zero mandatory vendor lock-in; zero live external URLs reachable in local/CI.
- **Cost Class:** `Local / Offline $0` · **Security Implications:** Eliminates accidental billing (`RSK-15`) and unsafe public scanner usage (`RSK-23`). · **Risks:** `RSK-15`, `RSK-22`, `RSK-23`, `RSK-24`. · **Owner Input:** None.
- **Exit Gate:** Dual-mode `Local Integration` tests 100% PASS.

#### Phase R6 — Frontend Alignment, BYOK UX, Turnstile & Polish
- **Objective:** Align React SPA with Revision 4 architecture, close Phase F visual notes, and show honest disabled-feature and BYOK billing disclosures.
- **Dependencies:** R1, R2, R3, R5.
- **Scope:** Update `AIControlPanel.jsx` (provider registry, Workspace vs personal BYOK credentials with explicit credential-source selector/badge, explicit cost-owner/provider-billing disclosure, Workspace admin policy controls for `allow_personal_keys` & `credential_selection_policy`, Validate probe, capability-aware model picker, region badge, explicit fallback warning, rotate/revoke, zero secret echo, remove OpenAI/Groq lock-in copy); update `KnowledgeBase.jsx` (lexical D1 FTS5 disclosure, embedding profile status); integrate `TurnstileWidget.jsx` on onboarding, forgot/reset password, accept invitation, public forms, and risk-login; honest disabled banners on `UsageAndBilling.jsx` & attachments UI; fix Phase F polish (`Landing.jsx` 390px header wrap, FAB spacing on billing page, Arabic copy pending `O10`).
- **Likely Files Affected:** `tasktune-frontend/src/pages/{Landing,admin/AIControlPanel,admin/UsageAndBilling,shared/KnowledgeBase,auth/Login,auth/ForgotPassword,auth/AcceptInvitation,onboarding/WorkspaceOnboarding}.jsx`, `src/components/TurnstileWidget.jsx`, `src/i18n/translations.js`, `e2e/saas-20-journeys.spec.js`.
- **Tests:** ESLint `0`, Vitest unit suite, Vite build, Playwright `30/30+` journeys covering BYOK Workspace/personal separation, capability gating, Turnstile offline flows, lexical RAG, disabled billing/attachments, and 390/768/1440 LTR/RTL screenshots.
- **Acceptance Criteria:** Zero console/page errors; zero overflow at 390/768/1440 LTR & RTL; clear BYOK & disabled-feature disclosures.
- **Cost Class:** `Local / Offline $0` · **Security Implications:** Zero secret echo in DOM/network; Turnstile CSP compliance. · **Risks:** `RSK-12`, `RSK-16`, `RSK-19`. · **Owner Input:** `O10` (Arabic copy & RTL sign-off before beta).
- **Exit Gate:** `Static` + `Unit` + `Browser E2E` (local Chromium) + visual screenshot audit PASS.

#### Phase R7 — Security, 18-Family Isolation, Recovery & Supply-Chain Re-Verification
- **Objective:** Re-verify every security, isolation, recovery, and supply-chain invariant after R1–R6.
- **Dependencies:** R1–R6.
- **Scope:** Expand `tests/isolation/` to **18 families** (+F18: personal-vs-Workspace BYOK cross-user/cross-tenant isolation, custom Base URL SSRF/DoH/redirect fuzzing, Turnstile replay/action spoofing, EU region policy enforcement); extend log-redaction canary for arbitrary BYOK keys/prompts; run local SQLite backup/restore RPO-RTO drill including **FTS5 drop-and-rebuild from `knowledge_chunks`** (`0001`–`0019`); re-run `check-python-vulns.py` (`RSK-11`), `check-licenses.py --strict`, `generate-sboms.py`, `npm audit --audit-level=high`, secret regex scan; verify `STRIDE-THREAT-MODEL-V1.md` & `TENANT-ISOLATION-MATRIX.md`.
- **Likely Files Affected:** `tests/isolation/*`, `tests/phase_g_recovery_faults.test.mjs`, `docs/engineering/TENANT-ISOLATION-MATRIX.md`, `docs/security/STRIDE-THREAT-MODEL-V1.md`.
- **Tests:** Full `wave-r7-suite.json` (`18/18` isolation, fault injection, FTS5 restore drill, supply-chain/SBOM/secret scans, 30+ Playwright E2E).
- **Acceptance Criteria:** `0` Sev-0/Critical issues, `0` unwaived High/Critical vulns, `0` secret hits, D1 lint `0` errors.
- **Cost Class:** `Local / Offline $0` · **Security Implications:** Mandatory pre-staging security gate. · **Risks:** `RSK-01`, `RSK-11`, `RSK-17`, `RSK-19`. · **Owner Input:** None.
- **Exit Gate:** Clean local full regression report saved in `TaskTune-LATEST/reports/`.

#### Phase R8 — Zero-Budget Deployment Preparation
- **Objective:** Validate exact Cloudflare Free EU configuration, bundle headroom, and rollback runbook locally prior to requesting Gate 1.
- **Dependencies:** R7.
- **Scope:** Verify `workers/r4-2-gateway/wrangler.saas.template.toml` (EU D1, SQLite `AbuseLimiterDO`, 1 cron, sampled redacted logs, `ENABLE_ATTACHMENTS=false`, `BILLING_PROVIDER=disabled`, `EMAIL_PROVIDER=disabled`, `TURNSTILE_MODE=enforce`, zero R2/Queues/Vectorize/Paid); update `.github/workflows/ci-release-pipeline.yml` to run R1–R7 checks and enforce `--jurisdiction=eu` + zero-paid guard; run `wrangler deploy --dry-run` confirming uncompressed bundle `<< 64 MiB`; finalize `STAGING-AUTHORIZATION-PACKET.md` with exact candidate SHA.
- **Likely Files Affected:** `workers/r4-2-gateway/wrangler.saas.template.toml`, `.github/workflows/ci-release-pipeline.yml`, `docs/engineering/STAGING-AUTHORIZATION-PACKET.md`.
- **Tests:** YAML lint, `wrangler deploy --dry-run`, `verify_es_governance.py`.
- **Acceptance Criteria:** Zero paid/card-on-file bindings in template; dry-run PASS; rollback commands verified.
- **Cost Class:** `Local / Offline $0` · **Security Implications:** Ensures canonical account `...14ec` & ephemeral-token discipline (`RSK-04`). · **Risks:** `RSK-04`, `RSK-15`. · **Owner Input:** Triggers **Gate 1**.
- **Exit Gate:** Candidate SHA frozen locally; ready for **Gate 1 (Staging Provisioning Approval)**.

---

### Cloudflare Free EU Staging Phases (R9–R10 — Cost Class: `Cloudflare Free $0` · `SEPARATE APPROVAL GATE`)

#### Phase R9 — Cloudflare Free EU Staging Provisioning (`SEPARATE APPROVAL GATE`)
- **Objective:** Provision minimal `$0` EU staging on `776f0b633de4beac53f0148f457c14ec` using `workers.dev` and a brand-new EU-jurisdiction D1 populated strictly with synthetic data.
- **Dependencies:** R8 PASS + **🛑 Gate 1 Owner Approval** (ephemeral scoped API token; host default `...045d` untouched).
- **Scope:** Create brand-new `tasktune-d1-eu-staging --jurisdiction=eu` (verify `eu` immediately — irreversible); create Turnstile Free widget (Managed mode, staging `*.workers.dev` FQDN); apply migrations `0001`–`0019`; upload staging secrets (`JWT_SECRET`, `BYOK_MASTER_KEY`, `MFA_ENC_KEY`, `TURNSTILE_SECRET_KEY`, `HMAC_KEYRING_JSON`); deploy `tasktune-saas-staging` from exact candidate SHA; seed 3+ synthetic tenants. **Zero Workers Paid, zero R2, zero Vectorize, zero Queues, zero live vendor credentials, zero production data, zero DNS edits.**
- **Tests:** Live `/api/health`, `d1 info` jurisdiction = `eu`, SPA loads over `workers.dev`, security headers + Turnstile CSP, live Turnstile Managed verification, 3-tenant isolation smoke, instant `wrangler rollback`.
- **Acceptance Criteria:** All staging smoke checks pass at `$0.00` verified spend; zero errors.
- **Cost Class:** `Cloudflare Free $0` (requires ephemeral Cloudflare API token) · **Security Implications:** Real secret boundary & EU jurisdiction verification. · **Risks:** `RSK-04`, `RSK-13`, `RSK-14`, `RSK-20`. · **Owner Input:** Gate 1 approval + ephemeral token.
- **Exit Gate:** Live EU staging deployed & rollback verified (`Staging` evidence).

#### Phase R10 — Real Staging Acceptance & Blocking Auth CPU Benchmark
- **Objective:** Produce real measured Free-tier staging evidence (auth CPU, quota consumption, isolation, Turnstile, backup/restore, rollback) with zero fabricated capacity claims.
- **Dependencies:** R9.
- **Scope:**
  1. **Blocking Auth Benchmark (`RSK-13`, `ADR-004` — Wall-Clock vs. Actual Platform CPU Separation):** Prior `39 ms` probe is **NOT** treated as proof of exceeding Free `10 ms` CPU. Measure separately under the exact deployed Free runtime: `performance.now()` wall-clock duration vs. actual Cloudflare platform CPU time (where available), cold-start vs. warm, `hashPassword` vs. `verifyPassword` separately, `p50`/`p95`/`p99`, CPU time distribution & HTTP `1102` error behavior, concurrent logins & bursts, and memory usage if available. (Instrumentation & JSON output schema validated locally in R7/R8 and labeled `Local` only — zero Free-tier claims before R10.) If live R10 results show secure hashing cannot operate reliably within Free limits, keep public registration/login **disabled** and escalate for secure alternative auth or Workers Paid — **never weaken hashing**.
  2. **Free-Safe Capacity & Quota Profile:** Capped `scripts/perf/k6-saas-load.js` strictly `<25k` reqs and `<30k` D1 writes (`<50%` of daily caps); measure p95/p99 latency, `rows_read`/`rows_written` (incl. FTS5), DO reqs, and assert `0` cross-tenant leaks across 3 synthetic tenants.
  3. **Live Turnstile Verification:** Real Managed-mode pass, replay rejection, and timeout fail-closed verification.
  4. **EU D1 Backup, Export, FTS5 Rebuild & Time Travel Restore Drill:** Run `wrangler d1 export` + Time Travel restore (`7d` Free retention verified `2026-12-30`) + FTS5 index rebuild from `knowledge_chunks`; verify SHA-256 & 3-tenant isolation; record real RPO/RTO.
  5. **Honest Capacity Report:** Publish measured numbers (or explicit "blocked on Free CPU") — zero SLA promises on Free.
- **Tests:** Live staging acceptance suite + k6 Free-safe run + D1 Time Travel/export drill + rollback drill.
- **Acceptance Criteria:** Zero Sev-0/cross-tenant leaks; every limit measured and recorded honestly.
- **Cost Class:** `Cloudflare Free $0` (+ optional owner-supplied free AI key on synthetic data only if separately approved) · **Security Implications:** Validates real Workers runtime behavior. · **Risks:** `RSK-02`, `RSK-03`, `RSK-13`, `RSK-14`, `RSK-25`. · **Owner Input:** Review measured numbers against `O7` provisional targets.
- **Exit Gate:** Signed `STAGING ACCEPTED — FREE SCOPE` report (or documented auth-architecture escalation if `PBKDF2-100k` fails Free CPU).

---

### Beta, Funding, Production, Egypt & Operations Phases (R11–R15 — Separately Gated)

#### Phase R11 — EU-27 Private Beta Readiness (`OWNER INPUT REQUIRED` + Legal Gate)
- **Objective:** Satisfy all legal, privacy, domain, and localization prerequisites before admitting any real EU-27 customer data.
- **Dependencies:** R10 PASS (including passing auth benchmark) + Legal Counsel Review + `O1`, `O5`, `O6`, `O7`, `O10`.
- **Scope:** Establish operating legal entity & tax registration (`O6`), finalize & approve GDPR Privacy Policy, Terms (incl. BYOK provider-billing disclosure), DPA + Subprocessor Register, executed Cloudflare DPA/SCCs, AI data-handling legal sign-off (`O5`), Retention/DSAR policy, custom domain cutover (`O1`, `tasktune.ai`), optional verified-domain free email onboarding (with SPF/DKIM/DMARC), owner Arabic/RTL & RAG review (`O10`), capped invite-only EU-27 beta cohort strictly below measured R10 Free limits.
- **Cost Class:** `Legal / Domain External` (`$0` infra if within Free cohort cap) · **Security/Legal:** Enforces Real Customer Data Restriction (`ADR-007` §3). · **Risks:** `RSK-10`, `RSK-18`, `RSK-22`. · **Owner Input:** `O1`, `O5`, `O6`, `O7`, `O10`.
- **Exit Gate:** Written EU Beta Gate approval + Legal Sign-Off + Cohort Cap.

#### Phase R12 — Funded Feature Expansion (`SEPARATE APPROVAL GATE` — Funding Required)
- **Objective:** Activate features intentionally disabled at `$0` once separate funding and commercial terms are approved.
- **Dependencies:** R11 + **🛑 Separate Funding & Commercial Approval** (lift `O2`, resolve `O3`, `O6`).
- **Scope:** Workers Paid (`30s–5m` CPU, `30d` D1 Time Travel, `10 GB/DB`, resolving `RSK-13`); EU R2 (`--jurisdiction eu`) + private zero-retention malware scanner (ClamAV sidecar or private DPA scanner — never public free scanners) enabling attachments; EU-compatible semantic vector store (`pgvector`/Qdrant) enabling hybrid semantic+lexical RAG; production transactional email; optional Hybrid TaskTune-managed AI keys (`ai_managed_credit_ledger`); commercial billing & payment provider / MoR (`O3`, `O6`) with VAT/tax/refund automation.
- **Cost Class:** `Requires Separate Future Funding` · **Security Implications:** Payment/VAT compliance, private file scanning, central AI budget/abuse protection. · **Risks:** `RSK-07`, `RSK-15`, `RSK-23`, `RSK-24`. · **Owner Input:** Funding cap + `O3` + `O6`.
- **Exit Gate:** Live vendor sandboxes, billing reconciliation, AV EICAR live test, and paid-tier soak tests PASS.

#### Phase R13 — Production Database Creation & Production Go-Live (`SEPARATE APPROVAL GATE` `O9`)
- **Objective:** Create a brand-new clean-room production EU database (never migrated from dev/test DB) and launch exact staging-verified SHA to production.
- **Dependencies:** R11 (for capped free EU-27 beta) or R12 (for commercial launch) + **🛑 Separate Approvals for Production DB & Go-Live (`O9`)**.
- **Scope:** Provision brand-new production EU database (D1 Paid EU or portable EU PostgreSQL via `TenantRepository`), apply clean migrations, bind production secrets, run canary/smoke/isolation/Turnstile/rollback checks, activate incident & monitoring runbooks.
- **Cost Class:** Per approved production tier · **Security Implications:** Production boundary isolation & zero dev/test contamination (`D8`). · **Risks:** `RSK-01`, `RSK-04`, `RSK-08`. · **Owner Input:** Explicit `O9` Go/No-Go sign-off.
- **Exit Gate:** Signed Production Go-Live Certificate + post-deploy smoke PASS.

#### Phase R14 — Egypt Market Expansion Roadmap (Market #2 — Separate Gate)
- **Objective:** Prepare compliant, localized expansion into Egypt after EU-27 validation. *(No Egyptian production data is handled prior to this gate merely because the owner is located in Egypt.)*
- **Dependencies:** R11/R13 + Egypt Legal & Payment Review + `O10`.
- **Scope:** (1) Egypt PDPL (Law No. 151 of 2020) privacy & cross-border transfer legal assessment; (2) full Arabic UX, RTL polish, and owner-approved EN/AR RAG evaluation (`O10`); (3) Egypt payment gateway adapter (`Paymob` / `Kashier` / optional B2B `Fawry` via `BillingProvider`, EGP/Meeza/wallets); (4) regional hosting assessment (Cloudflare D1 lacks Egypt residency — deploy dedicated Egypt PostgreSQL + object-storage cell via portable abstractions if legally/commercially required); (5) AI/email/scanner provider availability & transfer review for Egypt; (6) Egypt-specific customer support & localized Terms/Privacy.
- **Cost Class:** `Market #2 Funded Workstream` · **Risks:** `RSK-10`, `RSK-18`, `RSK-20`, `RSK-24`. · **Owner Input:** Egypt legal counsel, `O10`, Egypt payment entity/gateway choice.
- **Exit Gate:** Egypt legal sign-off + Arabic/payment E2E acceptance PASS.

#### Phase R15 — Long-Term Operations & Funded Scaling
- **Objective:** Operate securely and scale horizontally beyond single-DB/Free limits once funded.
- **Dependencies:** R13 + Funding.
- **Scope:** D1 horizontal sharding or migration to EU managed PostgreSQL via `TenantRepository`; dedicated EU vector DB; Workers Paid + DO distributed AI circuit breakers; full OpenTelemetry/SIEM log drains; weekly automated 18-family isolation checks, monthly backup/restore & FTS5 rebuild drills, quarterly supply-chain/waiver audits (`RSK-11`), incident drills, and unit-economics reviews.
- **Cost Class:** `Funded Operations` · **Exit Gate:** Ongoing SLO adherence & audit compliance.

---

## 7. Security, Testing, Performance, Reliability & DR Gate Matrix
| Gate Layer | Evidence Label | Local (R1–R8) | Staging (R9–R10) | Production (R13) |
|---|---|---|---|---|
| Static / Supply Chain | `Static` | D1 lint `0`, ESLint `0`, Python vulns (`0` blocking), licenses `0`, SBOMs, `npm audit`, secret scan | Same SHA verified | Same SHA verified |
| Unit & Contract | `Unit` / `Local Integration` | Workers `82+` + R1–R5 suites, Python `144+`, Vitest `26+` | N/A | N/A |
| Browser E2E | `Browser E2E` | Playwright `30+` journeys (local Chromium + local Worker + SQLite + fakes) | Staging Chromium smoke (`workers.dev`) | Post-deploy smoke |
| Isolation & Security | `Local Integration` / `Staging` | `18/18` isolation families, ≥60 SSRF tests, Turnstile replay, redaction canary | 3-tenant live isolation + header/CSP check | Continuous canary |
| Auth CPU & Capacity | `Staging` | Local D1 write profiler (R4) — **no capacity claim** | **Blocking `PBKDF2-100k` Free CPU/`1102` benchmark** + `<50%` Free k6 run | Measured funded tier SLO |
| Backup & Recovery | `Local Integration` / `Staging` | Local SQLite RPO/RTO + FTS5 drop/rebuild drill | Live `wrangler d1 export` + `7d` Time Travel restore + FTS5 rebuild + `wrangler rollback` | Monthly scheduled DR drill |

---

## 8. Remaining Owner-Dependent Decisions & Separate Approval Gates
Only genuinely owner-dependent decisions remain open in [DECISION-REGISTER.md](DECISION-REGISTER.md):
- **`O1`** (`tasktune.ai` zone ownership — use `workers.dev` until custom domain required)
- **`O3`** (commercial pricing, VAT/tax, currency, refunds, future payment provider tied to legal entity)
- **`O5`** (final legal approval of AI DPAs, processor terms, and cross-border transfers)
- **`O6`** (operating legal entity & registration country, business address & tax ID, optional UK/CH/non-EU EEA later expansion, whether strict EU-only compute is contractually required)
- **`O7`** (provisional operational/beta targets; no SLA/capacity claim until R10 measurements)
- **`O9`** (separate production DB creation & production go-live approval)
- **`O10`** (owner review of Arabic landing copy, RTL experience, and Arabic RAG ground-truth queries)

**Separate Hard Gates:** (1) Start Local R1–R8 (`$0`) · (2) Gate 1: R9–R10 Cloudflare Free EU Staging (`$0`, ephemeral token) · (3) Gate 2: R11 EU-27 Private Beta (Legal + `O1`/`O5`/`O6`/`O10`) · (4) Gate 3: R12 Funded Features & Billing (lift `O2`, `O3`) · (5) Gate 4: R13 Production DB & Go-Live (`O9`) · (6) Gate 5: R14 Egypt Expansion.
