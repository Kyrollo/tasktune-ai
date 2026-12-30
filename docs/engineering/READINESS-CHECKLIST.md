# TaskTune AI — Release Readiness Checklist (Revision 4)

**Current Classification:** **`LOCAL IMPLEMENTATION`** (NOT Staging Deployed, NOT Staging Accepted, NOT Production Ready)
**Canonical Plan:** [REVISED-MASTER-EXECUTION-PLAN.md](REVISED-MASTER-EXECUTION-PLAN.md) (`$0` Cloudflare Free, Provider-Agnostic AI + **BYOK `CONFIRMED`**, **EU-27 First** → Egypt Second, Turnstile `CONFIRMED`, Dev/Test-Only DB `CONFIRMED`).

### Completed Local Foundations (Preserved — `wave5-suite.json`)
- [x] One canonical standalone repository (`E:\TaskTune\tasktune-ai-remediation`) and one verified restorable backup (`E:\TaskTune\backups\TaskTune-LATEST\`, `362/362` SHA-256).
- [x] Revision 4 documentation fully reconciled, indexed ([docs/INDEX.md](../INDEX.md)), and link-verified (`verify_es_governance.py` `PASS`).
- [x] 23 `PARTIAL_PARITY` API gaps closed (`155` verified / `0` partial, `7c2dcc5`).
- [x] D2 global identities/memberships/workspace switching, 9-state lifecycle, 19-action control plane, server-side entitlement profiles (`minimal`/`default`/`max`), and partitioned usage meters verified locally (`d4d839e`, `8b97614`).
- [x] 3-tenant Playwright suite (`30/30`: `10` RC + `20` J1–J20) passes locally (`1db505f`, local Chromium + Worker + SQLite + fakes).
- [x] 17 baseline tenant-isolation families, local SQLite RPO/RTO drill, security headers, `traceparent`, redaction canary, and local supply-chain scans (`0` blocking Python vulns, `8` waived `orjson`, `0` license violations, `0` High/Crit npm, `ZERO_SECRET_HITS`) pass locally (`01d9dce`).

### Required Local Revision 4 Alignment (Phases R1–R8 — `$0.00`, Authorized for Local Execution)
- [ ] **R1:** Provider-agnostic AI registry, 9 independent capabilities + probes, Workspace + personal **BYOK** AES-GCM vault (separate scopes; Workspace admins NEVER access personal keys; explicit credential-source precedence & billing ownership; zero silent payer switch or cross-source fallback; audit/usage attribution by source without secret exposure; rotate/revoke/backup), OpenAI-compatible & native adapters, hardened SSRF/DoH/no-redirect egress, platform keys disabled (`0016`–`0017`).
- [ ] **R2:** Per-collection embedding metadata (`provider`, `model`, `dims`, `version`, `chunking`, `index_version`, `region`, `reindexing_status` — `0018`), EU D1 FTS5 lexical default (non-semantic limitations disclosed + FTS5 rebuild helper), `VectorStoreAdapter` (semantic OFF at `$0`), live D1 ACL before prompts, EN/AR lexical baseline.
- [ ] **R3:** Turnstile Managed + mandatory server Siteverify (`300s`/single-use + replay cache, action/hostname, fail-closed signup/reset/invite/public forms, risk-based login), EU SQLite `AbuseLimiterDO`, SPA CSP `_headers`, offline `LocalTurnstileVerifier`.
- [ ] **R4:** Tenant region metadata (`data_region='eu'`, `0019`), portable `TenantRepository` seam, D1 write profiler & throttling, per-tenant Free caps, bounded 1-cron `async_jobs` outbox (non-queue limits documented), `PLATFORM_READ_ONLY`, GDPR user DSAR export & pseudonymized erasure.
- [ ] **R5:** Vendor-neutral `BillingProvider` (`BILLING_PROVIDER=disabled`), `EmailProvider` (`disabled`/`local_fake`), `ENABLE_ATTACHMENTS=false` + `MalwareScannerAdapter` (`local_eicar`/`disabled`) + `ObjectStorageAdapter`, `AnalyticsAdapter` (`noop`), `ObservabilitySink`.
- [ ] **R6:** Frontend aligned to AI registry, Workspace/personal BYOK UX with explicit credential-source display & direct provider-billing disclosure, lexical/embedding status, Turnstile widget, disabled-feature banners, Phase F visual/RTL polish (`390px` header, FAB spacing), Playwright `30/30+` PASS.
- [ ] **R7:** 18-family isolation suite (+F18 BYOK personal/Workspace privacy & precedence, SSRF/DoH/redirect/DNS-rebinding, Turnstile replay, EU region), extended redaction canary, local auth benchmark instrumentation validated (`Local` label only — never equated to Cloudflare platform CPU), supply-chain/SBOM/secret re-audit (`RSK-11`), SQLite RPO/RTO + FTS5 rebuild drill (`0001`–`0019`).
- [ ] **R8:** Free-tier `wrangler.saas.template.toml` & `ci-release-pipeline.yml` verified locally (`<64 MiB` bundle, zero paid/R2/Queues/Vectorize, offline build checks only without remote Cloudflare auth), staging authorization packet & rollback runbook finalized.

### Zero-Budget EU Staging Gates (Phases R9–R10 — `$0.00` Cloudflare Free, `SEPARATE APPROVAL GATE`)
- [ ] **Gate 1 approved** ([STAGING-AUTHORIZATION-PACKET.md](STAGING-AUTHORIZATION-PACKET.md) v3: account `776f0b633de4beac53f0148f457c14ec`, `workers.dev`, Free only, ephemeral scoped token).
- [ ] Brand-new `--jurisdiction=eu` D1 verified `eu` at creation and seeded strictly with synthetic data (dev/test DB NEVER copied) (R9).
- [ ] **Blocking Auth Benchmark (`RSK-13`, Correction B):** Measure separately on deployed Free Worker: `performance.now()` wall-clock duration vs. actual Cloudflare platform CPU time, cold/warm, `hashPassword`/`verifyPassword` separately, `p50`/`p95`/`p99`, CPU distribution & `1102` errors, concurrency/bursts, memory where available (prior `39 ms` probe is NOT proof of CPU limit breach; zero Free-tier claims before R10; keep public registration/login disabled if unreliable rather than weakening hashing) (R10).
- [ ] Free-safe `<50%` quota capacity profile, live 3-tenant isolation, live Turnstile Managed check, EU D1 `export` + `7d` Time Travel restore + FTS5 rebuild drill, and instant `wrangler rollback` pass (R9–R10).
- [ ] Signed Free-Tier Staging Acceptance Report completed (`O7` targets calibrated from real data) (R10).

### EU-27 Private Beta, Funded Expansion, Production & Egypt Gates (Phases R11–R14 — Separately Gated)
- [ ] **All 7 Real EU Customer Data prerequisites (`ADR-007` §3)** verified: documented processing flows, Controller/Processor split, Cloudflare DPA/SCCs, subprocessor DPAs, AI data legal approval (`O5`), retention/DSAR review, operating legal entity & tax registration (`O6`), and owner EU Beta Gate approval (R11).
- [ ] Domain ownership (`O1`, `tasktune.ai`) resolved and custom domain / SPF-DKIM-DMARC verified before live email (R11).
- [ ] Owner Arabic landing copy, RTL experience, and Arabic RAG ground-truth queries reviewed (`O10`) (R6/R11/R14).
- [ ] **Gate 3 (Funding & Commercial — R12):** Separate approval to lift `$0` budget (`O2`), activate Workers Paid (if needed), EU R2 + private malware scanner, EU semantic vector store, paid email, optional Hybrid platform AI keys, and commercial billing/payment provider (`O3`).
- [ ] **Gate 4 (Production — R13):** Separate approvals for clean-room production EU DB creation & production Go-Live (`O9`), plus post-deploy smoke & rollback verification.
- [ ] **Gate 5 (Egypt Market #2 — R14):** Egypt PDPL legal assessment, finalized Arabic UX/RAG (`O10`), Egypt payment adapter (`Paymob`/`Kashier`), regional hosting assessment (D1 lacks Egypt residency), provider transfers, and Egypt support/terms.
