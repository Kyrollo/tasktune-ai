# Implementation Phases and Acceptance Criteria

**Status:** PLANNING ONLY — no phase is authorized. Parent: [Master Plan](TASKTUNE_ENTERPRISE_SCALABILITY_MASTER_PLAN.md).
Phase IDs use the prefix **ES-** (Enterprise Scalability) to avoid clashing with Phase 8.x. ES phases **consume** Phase 8 outputs and do not rewrite Phase 8.1 evidence.

## 0. Global rules

1. **No phase may start without explicit owner approval.** Approval of the master plan approves direction only — **not** ES-0 or any later phase.
2. **No phase is complete on code alone.** Completion = reproducible test run IDs + evidence artifacts stored under `docs/engineering/artifacts/es-<n>/<UTC>-<sha>/` with receipts (reusing the Phase 8.1 receipt/manifest pattern **[Repo]**), reviewed and signed off by the named owner.
3. One phase (or approved parallel track) at a time; each phase uses separate branch/PR(s); owner sign-off at both start and exit gate.
4. A tenant-isolation test failure (TI-01..TI-17) at any point is a **release-blocking Sev-0**.
5. Every phase states a rollback. **All external infrastructure, spending, cloud/registry accounts, credentials, GitHub settings changes, pushes, deploys, and vendor engagements require explicit owner approval.**
6. Numeric targets stay **provisional** until measured in ES-3/ES-8.
7. **No Kubernetes, database sharding, CQRS, or dedicated tenant silo build** unless explicit numeric triggers and owner approval are recorded.

### 0.1 Actual Phase 8.x status baseline (verified read-only, 2026-12-20) **[Repo]**

| Phase 8.x item | Verified status | How ES phases treat it |
|---|---|---|
| **Phase 8.1** — Baseline reconciliation & local verification | **Scoped local verification passed; owner review pending.** Committed locally at `12a7bd5` (21 commits ahead of `origin/feat/production-remediation`). NOT pushed or merged. Production remains **NO-GO**. | Reference baseline only; never rewritten or invalidated. |
| **Phase 8.2** — Remote CI & GitHub release governance | **NOT authorized; NOT started.** | Required prerequisite before **ES-1 / ES-10** branch-protection enforcement. |
| **Phase 8.3** — Secrets & production config delivery | **NOT authorized; NOT started.** | Required prerequisite before **ES-7** production config. |
| **Phase 8.4** — Containers, networking & readiness validation | **NOT authorized; NOT started.** (Holds the 3 skipped tests: ClamAV, Redis, Qdrant.) | Required prerequisite before **ES-4**. |
| **Phase 8.5–8.13** — DR, Stripe, Paymob, Email, Obs, AI, Security, Load, Final | **NOT authorized; NOT started.** | Not assumed complete. ES-6 extends 8.9; ES-8 extends 8.12; ES-9 extends 8.5; ES-12 aligns with 8.13. |

## 1. Dependency graph (acyclic, reconciled — Revision 2)

> Execution order keeps stable phase IDs `ES-0..ES-12`. **Note on ES-8 → ES-10 → ES-9:** ES-8 (load/capacity using k6 harness, S1–S13/S15) precedes ES-10 (deploy automation, which runs **S14 deploy-under-load** using ES-8's k6 harness), and **both ES-8 and ES-10 feed ES-9** (HA/DR drills including bad-deployment rollback and PITR/single-tenant restore).

```mermaid
flowchart LR
  P81["Phase 8.1: local pass / review pending"] --> ES0["ES-0: Baseline, decisions & remaining gaps"]
  P82["Phase 8.2-8.3: NOT started (CI, secrets)"] -.prerequisite.-> ES1["ES-1: App isolation & TI suite"]
  P84["Phase 8.4: NOT started (containers)"] -.prerequisite.-> ES4["ES-4: Redis, Qdrant & ClamAV"]
  ES0 --> ES1
  ES0 --> ES3["ES-3: DB baseline & optimization"]
  ES0 --> ES6["ES-6: Observability & burn alerts"]
  ES1 --> ES2["ES-2: RLS prototype, principals & FKs"]
  ES2 --> ES4
  ES3 --> ES4
  ES4 --> ES5["ES-5: App, AI async & fairness"]
  ES6 --> ES5
  ES5 --> ES7["ES-7: Managed HA infra & IaC"]
  ES6 --> ES7
  ES7 --> ES8["ES-8: Load, stress, soak & capacity"]
  ES8 --> ES10["ES-10: Deploy automation & S14"]
  ES7 --> ES10
  ES10 --> ES9["ES-9: HA, failure recovery & DR drills"]
  ES8 --> ES9
  ES9 --> ES11["ES-11: External security & red team"]
  ES11 --> ES12["ES-12: Final capacity & readiness"]
```

## 2. Gate definitions (1:1 reconciled — every gate requires explicit owner sign-off)

| Gate | Transition | Required pass conditions (all mandatory) |
|---|---|---|
| **G0** | plan → **ES-0** | Owner approves revised master plan + explicitly authorizes **ES-0 only**; D-01, D-02, D-03, D-06, D-14 recorded. |
| **G1** | ES-0 → **ES-1 / ES-3 / ES-6** | Decision log signed; remaining doc gaps closed (k6, .NET/Polly/OTel, SRE burn-rate); deterministic synthetic dataset verified; Phase 8.1 review status settled. |
| **G2** | ES-1 → **ES-2** | Named EF Core 10 filter split live; allow-list active; write guard live; TI-01..05, TI-08, TI-12..14 green in CI on real containers; mutation check catches removed filter; Phase 8.2 CI governance complete (or approved staging equivalent). |
| **G3** | ES-2 → **ES-4** | **RLS Prototype P-1..P-6 passed** (incl. `Max Pool Size=1` reset proof, TF 11042 check, `MARS=False`); RLS ON in staging; `tasktune_app/platform/migrator` live; TI-06 & TI-07 green; p95 delta ≤ provisional +10 %. |
| **G4** | ES-3 → **ES-4** | Query Store baseline captured; SQL 2022 edition limits reconciled; top-20 queries meet targets or have owner exception; connection budget documented; SLOs approved (D-05). |
| **G5** | ES-6 → **ES-5 / ES-7** | OTel metrics/logs/traces live in staging; 6 legacy alerts proven to fire; burn-rate rules `promtool`-tested; TI-15 redaction canary green. |
| **G6** | ES-4 (+ Phase 8.4) → **ES-5** | Previously skipped ClamAV, Redis, Qdrant live tests green; Redis cache/state split proven; Qdrant `is_tenant: true` + rebuild-from-source verified; TI-09, TI-10 green. |
| **G7** | ES-5 → **ES-7** | Async 202 AI jobs + Redis per-tenant limits + Polly v8 breakers + signed agent envelopes live in staging; TI-11 green; 30 s provider stall does not degrade non-AI p95 > +10 %. |
| **G8** | ES-7 → **ES-8** | Phase 8.3 secrets delivery complete; managed HA topology reproducible via IaC twice; **every** service has CPU/memory limits; object storage mandatory; cost tags active; owner spend approved. |
| **G9** | ES-8 → **ES-10** | S1–S13 & S15 executed; **TI-17** noisy-tenant proof passed (victim p95 ≤ +20 %, Jain ≥ 0.90); soak flat memory slope; provisional profiles updated with measured capacity (operating limit = 70 % of tested). |
| **G10** | ES-10 → **ES-9** | Two consecutive pipeline-only releases; **S14** deploy-under-load passed; injected canary regression auto-aborted; rollback timed; one expand→contract cycle completed; zero manual per-tenant steps. |
| **G11** | ES-9 → **ES-11** | Off-host encrypted backups + timed PITR + **TI-16** single-tenant restore + Qdrant rebuild + object version restore + full-env rebuild + failure-injection matrix executed with signed evidence; achieved vs proposed RTO/RPO recorded. |
| **G12** | ES-11 → **ES-12** | External pentest + tenant-boundary red team + ZAP/SAST/SCA/SBOM: 0 open Critical/High; Mediums triaged with owner. |
| **G13** | ES-12 → **Production Go/No-Go** | All gates G0–G12 evidenced with run IDs + SHAs; Phase 8.13 aligned; residual risks accepted; **explicit owner production sign-off**. |

Effort figures are **rough engineer-weeks (EW) estimates, not commitments**; they assume 1–2 engineers + owner reviews and exclude waiting on external accounts.

---
## ES-0 — Architecture and baseline assessment  *(≈2–3 EW, Low-Med)*
- **Objective:** freeze decisions, create the measurement foundation, close remaining doc gaps (k6, .NET/Polly/OTel, SRE burn-rate).
- **Current problems:** undefined SQL edition/HA/orchestrator/tenant volume; no measurements; remaining doc gaps (`AEKB` §9).
- **Start gate:** **G0 + explicit owner approval.** *(Note: Phase 8.1 is scoped local pass / owner review pending; Phases 8.2–8.4 are NOT started and are tracked as downstream prerequisites to ES-1/ES-4/ES-7, not assumed complete.)*
- **Repo files/services:** new `docs/engineering/artifacts/es-0/`, `load/` (dataset generator), `docs/engineering/DECISIONS/` (ADRs), no production code.
- **Decisions needed:** D-01, D-02, D-03, D-06, D-14 (see master plan §13.1 — required *before* ES-0).
- **Tasks:** (1) record owner answers (D-01..D-14); (2) build deterministic synthetic multi-tenant dataset generator; (3) close remaining doc gaps (k6 open-model executors, .NET 10 / Polly v8 / OTel SDK, Google SRE Workbook burn-rate factors) + re-verify chosen cloud provider equivalent of P11/P12; (4) draft staging/perf environment spec (**no provisioning/spend** without approval); (5) record `db-baseline` capture plan; (6) reconcile worktrees/branch plan (D-14).
- **DB changes:** none. **Security:** synthetic data only, no prod data.
- **Tests:** dataset determinism test.
- **Acceptance:** signed decision log; gap-validation memo per topic with source links; dataset generator reproduces identical checksums twice.
- **Evidence:** `decision-log.md`, `gap-validation/*.md`, dataset manifest.
- **Risks:** owner decisions delayed; wrong assumptions. **Rollback:** docs only.
- **External access:** none beyond web docs.

## ES-1 — Tenant-isolation hardening (application layer)  *(≈4–6 EW, Med-High)*
- **Objective:** make the application provably tenant-safe before adding DB enforcement.
- **Current problems:** F-02 (combined unnamed query filter + 145 `IgnoreQueryFilters`), F-03, F-04, F-09 (partly).
- **Start gate:** **G1 + explicit owner approval.** *(Branch-protection enforcement on `main` depends on Phase 8.2 + owner approval.)*
- **Files:** `TaskTune.Infrastructure/Models/TaskTuneDbContext.cs` (named filters + write guard interceptor), `TaskTune.API/Tenancy/*`, 10 raw-SQL files (assessment F-04), `BillingWebhooksController`, `AccountSecurityWorkflowService`, `AuthService`, `SystemEmailOutboxService`, `PlatformTenantsController`, `TenantUsageMeterService`, `TaskTune.Tests/TenantIsolation/*`, `.github/workflows/quality.yml`, `docs/security/*matrix*.csv`.
- **Tasks:** (1) classify every `IgnoreQueryFilters`/raw-SQL site; (2) **split combined filter into EF Core 10 named filters** (`"TenantFilter"` + `"SoftDeleteFilter"`, **[Primary Doc P6]**) and audit required-navigation `INNER JOIN` drops; (3) allow-list file + analyzer/test failing build on any unlisted `"TenantFilter"` bypass or raw SQL; (4) scoped `ISaveChangesInterceptor` write guard; (5) composite-reference validation in services; (6) auto-generated cross-tenant route matrix test over all 235 actions (**TI-01**); (7) `TenantKey` factory + Redis key lint; (8) `TenantScopedVectorClient` wrapper; (9) uniform 404 for foreign IDs; (10) wire `tenant-isolation-suite` in CI.
- **DB changes:** none (code only).
- **Security:** threat catalogue T1–T6, T10, T12.
- **Tests:** **TI-01..TI-05, TI-08, TI-12..TI-14** (isolation doc §5).
- **Benchmarks:** query-count/latency baseline before/after (no regression > 5 %).
- **Acceptance:** 100 % of 235 actions covered (or explicitly excluded with justification); named filters + allow-list gate active; **0 cross-tenant leakage** (Sev-0 gate); mutation check passes.
- **Evidence:** TRX, route×tenant matrix CSV, allow-list diff, mutation-test proof.
- **Risks:** false confidence from synthetic tenants; refactor regressions. **Rollback:** revert PRs.
- **External:** CI containers. **Owner decisions:** allow-list approvals; GitHub branch-protection change (Phase 8.2 / D-14).

## ES-2 — SQL Server enforcement: RLS prototype, principals, composite integrity, silo abstraction  *(≈5–8 EW, High)*
- **Objective:** prove `SESSION_CONTEXT` + `@read_only=1` + `sp_reset_connection` behavior with a bounded prototype, then enforce DB-level RLS and principal separation across all tenant tables.
- **Current problems:** F-01; no principal separation; no composite FKs; no routing abstraction; TF 11042 not yet tested on target build.
- **Start gate:** **G2 + explicit owner approval.**
- **Files:** `Script Database/Migrations/20xx_025+_*.sql`, `TaskTuneDbContext`, new `ITenantDataSource`, `TenantConnectionInterceptor`, `Program.cs`, `docker-compose*.yml` (principals), `docs/engineering/MIGRATION_REGISTRY.md`, `TaskTune.Tests/TenantIsolation/SqlServerRlsPolicyTests.cs`, `SqlConnectionPoolIsolationTests.cs`.
- **Decisions:** ESADR-002; D-04 principals.
- **Tasks:** (0) **Execute Prototype P-1..P-6** (isolation doc §3.1.2: `Max Pool Size=1` `@@SPID` reset check, unset fail-closed, `@read_only=1` overwrite rejection, 50-thread × 10⁴ pool interleaving, `MAXDOP 4` parallel plan + **Trace Flag `11042`**, `MultipleActiveResultSets=False` startup check); (1) create `tasktune_app`/`tasktune_platform`/`tasktune_migrator` principals (no `db_owner`/`ALTER ANY SECURITY POLICY` for app); (2) `Security.fn_TenantPredicate` (`SqlDbType.Int`, `SCHEMABINDING`); (3) policies `OFF → shadow audit → ON` in batches + `DENY UPDATE ON <table>(CompanyId)`; (4) scoped `DbConnectionInterceptor` + `TenantDbConnectionFactory` for manual SQL; (5) platform principal path for webhooks/outbox/metering/platform controllers; (6) composite unique/FK `(CompanyId, Id)` via expand-contract; (7) tenant-leading index review (with ES-3); (8) `ITenantDataSource` + `Tenants.IsolationTier/ConnectionRef` (routing abstraction only — **no silo build without D-03 trigger**); (9) alert if any policy `is_enabled=0`.
- **DB changes:** new migrations numbered after 024, registered.
- **Security:** T5/T6; `db_owner` drop-policy caveat mitigated by least privilege + audit.
- **Tests:** **TI-06, TI-07**, full suite under RLS, migration upgrade rehearsal, restore + policy presence test.
- **Benchmarks:** replay top-20 queries pre/post RLS & TF 11042; ≤ provisional +10 % p95 delta.
- **Acceptance:** Prototype P-1..P-6 transcript green; RLS ON for every tenant table in staging; app login cannot disable policies; 10⁴ pooled test clean; perf budget met or owner exception signed.
- **Evidence:** `sys.security_policies` export, P-1..P-6 transcripts, perf comparison, migration rehearsal log.
- **Risks:** TF 11042 availability on managed SQL; hidden cross-tenant code paths. **Rollback:** `ALTER SECURITY POLICY … WITH (STATE = OFF)` + revert interceptor; down-scripts.
- **External:** staging SQL Server (target edition/CU); DBA review. **Owner:** D-03/D-04.

## ES-3 — Database baseline and optimisation  *(≈4–6 EW, Med; parallel with ES-1/2)*
- **Objective:** replace assumptions with measurements; remove top DB bottlenecks; validate SQL 2022 edition capabilities.
- **Problems:** F-10, F-15, H1/H5/H6; unknown schema/query efficiency.
- **Start gate:** **G1 + explicit owner approval.**
- **Files:** `Script Database/Migrations/` (indexes), services with high `Include` counts, `Program.cs` (pool/timeouts, `Min Pool Size=0`), new `db-baseline` scripts/docs.
- **Tasks:** D1 → D6 → D2/D3/D4 → D7/D8 → D5 → D9 (per [DB plan](DATABASE_SCALABILITY_AND_PERFORMANCE_PLAN.md)); per-endpoint query-count budgets; connection budget formula; maintenance jobs (note online rebuild = Enterprise only **[P7]**); data-growth forecast; retention/archival design (D13/D14).
- **DB changes:** index adds/drops, stats jobs, optional RCSI **[P10]**, retention jobs — expand-contract + reversible.
- **Security:** retention deletions tenant-scoped; no PII in captured query text (scrub).
- **Tests:** plan-regression tests on top queries; deadlock replay; query-count CI tests.
- **Benchmarks:** DB performance budgets table (provisional → measured).
- **Acceptance:** baseline report; top-20 queries meet targets or owner exception; connection budget documented; maintenance runs recorded; owner approves SLOs (D-05).
- **Evidence:** Query Store exports, DMV snapshots, before/after plans, migration logs.
- **Risks:** staging data unrepresentative; RCSI `tempdb` side-effects. **Rollback:** per-change reverse scripts; `READ_COMMITTED_SNAPSHOT OFF`.
- **External:** SQL staging with Query Store. **Owner:** SLO approval (D-05), retention policy (D-10).

## ES-4 — Redis and Qdrant production validation  *(≈3–5 EW, Med)*
- **Objective:** prove the two stateful dependencies' isolation, failure behaviour and capacity.
- **Problems:** F-11, F-16, H4; 3 tests skipped in Phase 8.1 (assigned to **Phase 8.4 — NOT started**).
- **Start gate:** **G3 + G4 + Phase 8.4 container gate + explicit owner approval.**
- **Files:** `docker-compose.prod.yml`, `Support/Security/DistributedRateLimitStore.cs`, `IThreatGuardCounterStore.cs`, `Support/Knowledge/KnowledgeVectorStore.cs`, `QdrantVectorLifecycleTests.cs` (add `QdrantApiKey` config), `RedisDistributedRateLimitIntegrationTests.cs`.
- **Tasks:** split Redis cache (LRU) vs state (noeviction + replica); per-use fail-open/closed policy + tests; memory sizing with multi-tenant counters; Redis failover drill; Qdrant **`is_tenant: true`** keyword payload index (`v1.13.4` supports it **[P9]**), benchmark `m: 0, payload_m: 16`, document upgrade trigger for Tiered Multitenancy (`>= v1.16.0` **[P9]**), authenticated topology test, snapshot + **rebuild-from-source** drill; ClamAV capacity/degradation test.
- **DB changes:** none (optional chunk table indexes). **Security:** **TI-09, TI-10**; API keys not logged.
- **Tests:** previously skipped 3 tests executed and **green**; Redis/Qdrant down drills; cache key-collision tests.
- **Benchmarks:** Redis ops latency p99, memory/tenant; Qdrant p95 vs corpus size, RAM per 1M vectors (measured).
- **Acceptance:** live tests green with evidence; degradation matrix rows pass; sizing table measured; trigger thresholds recorded.
- **Evidence:** TRX, container logs, drill transcripts, sizing CSV. **Risks:** Qdrant version/API changes. **Rollback:** compose revert; feature flags (RAG fallback).
- **External:** Docker/staging hosts. **Owner:** D-07 RAG criticality.

## ES-5 — Application, AI-worker and tenant-fairness scalability  *(≈8–12 EW, High)*
- **Objective:** stateless horizontally-scalable app; async AI; distributed fairness; resilience.
- **Problems:** F-06, F-07, F-08, F-09, F-12, F-14.
- **Start gate:** **G5 + G6 + explicit owner approval.**
- **Files:** `Program.cs`, `HealthCheckController.cs`, `TenantAiConcurrencyGate.cs`, rate limiter config, `Support/TenantAiQuotaReservationService.cs`, `ChatbotController`, `TasksController`, `ReportsController`, `CommunicationsController`, `CommunicationOutboxWorker.cs`, `KnowledgeBlobStorageService.cs`, new job tables (migration), `tasktune-agents/agent_security.py`, `service_auth.py`, `tasktune_shared/*`, agents Dockerfile/compose.
- **Tasks:** readiness split (decouple ClamAV); graceful shutdown settings; concurrency limiter + request/queue timeouts + `Retry-After`; Redis token-bucket per tenant/user + distributed per-tenant concurrency; Polly v8 resilience pipeline (ESADR-007); async job framework on SQL outbox (HTTP 202 + status/SSE) for reports/ingestion/long chat; worker role split; per-agent keys + signed envelope (`contextvars`); agent replicas ≥ 2 + queue-based autoscale signals; AI cost budgets + global kill switch; object storage mandatory.
- **DB changes:** job/outbox tables and idempotency keys (expand-contract). **Security:** T8–T10, T13; replay protection.
- **Tests:** **TI-11**, TI-13; S8/S12 small scale; fault injection; idempotency/duplicate-delivery; shutdown test (no lost jobs).
- **Benchmarks:** accept-path latency; worker throughput/replica; thread/connection use under provider latency.
- **Acceptance:** 30 s provider stall shifts non-AI p95 ≤ +10 %; noisy tenant receives 429 while others within budget (staging); kill-instance/worker/agent drills pass; no per-instance limiter in AI/report paths.
- **Evidence:** TRX, k6 summaries, trace exports, drill logs. **Risks:** async UX changes; duplicate work. **Rollback:** per-endpoint flag back to sync; revert limiter config.
- **External:** Redis staging, provider stub. **Owner:** UX acceptance of async, AI fallback policy (D-13).

## ES-6 — Observability  *(≈4–6 EW, Med; parallel with ES-1/ES-3)*
- **Objective:** make the existing alerts real; add SLO burn alerts, tenant-safe telemetry, dashboards. *(Extends Phase 8.9 — NOT started.)*
- **Problems:** F-05, F-18.
- **Start gate:** **G1 + explicit owner approval.**
- **Files:** `TaskTune.API.csproj`, `Program.cs`, correlation middleware, agents (`tasktune_shared`), `deploy/monitoring/*`, collector config, `docs/operations/observability.md`, runbooks.
- **Tasks:** per [observability plan](OBSERVABILITY_AND_OPERATIONS_PLAN.md) §2–§9 (incl. `CACHESTORE_SESSION_CONTEXT`, RLS `is_enabled`, fairness metrics off-Prometheus). **DB changes:** none. **Security:** redaction processor + canary leak test; RBAC on dashboards.
- **Tests:** `promtool` alert unit tests, **TI-15** redaction canary, cardinality budget test, synthetic probes.
- **Benchmarks:** SDK overhead ≤ provisional 3 % CPU/latency.
- **Acceptance:** all catalogue metrics visible; 6 legacy alerts proven to fire; burn-rate alerts tested; paging drill executed.
- **Evidence:** dashboards export, rule test output, drill timeline. **Risks:** cost/cardinality blow-up. **Rollback:** disable exporters by config.
- **External:** metrics/logs/traces backend (D-09), paging tool. **Owner:** retention (D-10), on-call (D-08).

## ES-7 — Infrastructure and resource optimisation  *(≈6–10 EW, High)*
- **Objective:** deploy the target managed HA topology reproducibly with declared CPU/memory limits on **every** service and no critical SPOFs.
- **Problems:** F-12, F-13, F-17 (only `api` has CPU/RAM limits today).
- **Start gate:** **G7 + G5 + explicit owner approval (cloud spend, D-02, D-12) + Phase 8.3 secrets delivery.**
- **Files:** new IaC dir (`deploy/iac/`), `docker-compose.prod.yml` (dev/small fallback — add missing resource limits!), Dockerfiles, `deploy/Caddyfile` → CDN/LB config.
- **Tasks:** provision staging+perf+prod skeleton per profile (**no Kubernetes unless triggers + approval**); managed DB with HA/PITR (**not Express [P7]**); object storage; CDN/WAF; secret manager integration; network segmentation; autoscaling policies (provisional thresholds); CPU/mem/PIDs limits on every service; cost tags.
- **DB changes:** none. **Security:** private networking, egress allow-lists, least-privilege IAM, encryption at rest/in transit.
- **Tests:** IaC plan/validate, network reachability tests (pos/neg), config drift check.
- **Benchmarks:** boot-to-ready time; scale-out time.
- **Acceptance:** environment rebuilt from IaC from scratch twice with identical results; every service has resource limits & health probes; autoscale triggers fire in controlled test.
- **Evidence:** IaC plan outputs, drift report, rebuild logs, cost report. **Risks:** spend; vendor lock-in. **Rollback:** `destroy`/previous IaC state; compose path retained.
- **External:** cloud account, budget, DNS/domain, TLS. **Owner:** ALL spend and provider selection.

## ES-8 — Load, stress, spike, soak and capacity measurement  *(≈4–6 EW + run time, Med)*
- **Objective:** produce measured capacity, safe limits, Jain fairness proof, and validated resource/cost profiles.
- **Start gate:** **G8 + explicit owner approval.** *(Note: S14 deploy-under-load executes in ES-10 using the k6 harness built here.)*
- **Files:** `load/` (scenarios S1–S13, S15), dataset generator, `docs/engineering/artifacts/es-8/`.
- **Tasks:** per [load strategy](LOAD_AND_STRESS_TESTING_STRATEGY.md); fill capacity tables (min/recommended/peak/max-safe/threshold) per profile; cost per company/user/workload; tune autoscale; record knee points and failure modes.
- **DB changes:** only indexes/params found necessary (loop back to ES-3 changes via PR). **Security:** synthetic data; load tests never against production; abuse-protection exceptions for test IPs documented.
- **Tests:** S1–S13/S15; **TI-17** noisy-tenant proof; isolation canary during every run.
- **Acceptance:** tested capacity stages 50→1,000 (and beyond if justified) each with pass/fail vs approved SLOs; Jain fairness index ≥ 0.90 (provisional); victim p95 ≤ +20 %; soak with flat memory slope; saturation early-warning demonstrated.
- **Evidence:** run reports, k6 JSON, metric snapshots, capacity tables.
- **Risks:** environment variance. **Rollback:** n/a (tests); config reverts for tuned values.
- **External:** perf environment, provider stub, generator hosts, AI spend cap approval.

## ES-10 — Deployment automation and zero-downtime releases  *(≈5–8 EW, Med-High; runs BEFORE ES-9)*
- **Objective:** centralised, repeatable, gated releases with automated canary abort and rollback.
- **Start gate:** **G9 + explicit owner approval** *(requires ES-7 staging topology & ES-8 k6 harness for S14)*.
- **Files:** `.github/workflows/` (build-publish, deploy, migrate, canary-promote), `scripts/` (migration runner with lock/checksum), Dockerfiles, flag service, `docs/engineering/DEPLOYMENT.md`.
- **Tasks:** per [deployment strategy](CENTRALIZED_DEPLOYMENT_AND_RELEASE_STRATEGY.md): digest-pinned build/sign/SBOM; migration step + expand-contract lint; rolling+canary with SLI gates; flag service; version endpoint + N-1/N+1 compatibility tests; silo ring fan-out (if approved & built).
- **DB changes:** migration registry enhancements only.
- **Security:** OIDC to cloud (no long-lived keys), environment protection rules, required reviewers, signed images.
- **Tests:** **S14** deploy-under-load; injected-regression canary abort; rollback drill; migration N-1 test (old app on new schema).
- **Acceptance:** two pipeline-only releases; zero manual steps; rollback < target under load; one full expand→contract cycle.
- **Evidence:** pipeline run URLs/IDs, canary gate logs, S14 report. **Risks:** pipeline secrets, prod-only differences. **Rollback:** manual runbook = redeploy previous digest.
- **External:** registry, deployment credentials, GitHub environments (**changing GitHub settings needs explicit owner approval**). **Owner:** release approvers (D-08/D-11).

## ES-9 — High availability, failure recovery and disaster recovery  *(≈5–8 EW, High; runs AFTER ES-8 & ES-10)*
- **Objective:** prove behaviour under each failure (incl. bad-deploy rollback from ES-10) and verified off-host restore capability.
- **Start gate:** **G10 + explicit owner approval** *(consumes ES-8 capacity baselines + ES-10 rollback mechanics)*.
- **Files:** HA plan, runbooks `docs/operations/runbooks/`, backup scripts (`scripts/backup-and-restore-drill.ps1` extended), IaC.
- **Tasks:** per [HA/DR plan](HIGH_AVAILABILITY_AND_DISASTER_RECOVERY_PLAN.md) §3–§8: off-host encrypted backups + log backups; timed PITR; single-tenant restore (**TI-16**); Qdrant rebuild; object version restore; full environment rebuild; failure-injection matrix (incl. multi-zone failover); game day.
- **Security:** immutable backups, restore access control, no production data in staging (restore to isolated vault).
- **Tests:** S13; **TI-16**; restore verification suite (`DBCC CHECKDB`, checksums, isolation suite on restored DB).
- **Acceptance:** all drills pass with measured RTO/RPO and signed evidence; achieved vs proposed target recorded; gaps ticketed or risk-accepted by the owner.
- **Evidence:** drill bundles. **Risks:** drill causes outage (do in staging; prod game day only with approval). **Rollback:** abort drill procedure.
- **External:** off-host storage, HA DB, on-call roster. **Owner:** RTO/RPO (D-06).

## ES-11 — Security testing  *(≈4–6 EW + vendor time, Med)*
- **Objective:** independent verification of isolation and application security.
- **Start gate:** **G11 + explicit owner approval.**
- **Tasks:** full isolation suite (TI-01..TI-17) re-run on release candidate; authorised ZAP/Burp authenticated scans; IDOR/BOLA fuzzing across all routes; external penetration test including tenant-boundary red team and AI/RAG prompt-injection cross-tenant tests; secrets scan; SAST/SCA/SBOM/licence; WAF/DDoS rule validation; rate-limit abuse tests; backup access review; SonarQube quality gate if adopted.
- **Acceptance:** no open Critical/High; all Mediums triaged with owner; isolation red team reports **no** cross-tenant read/write/enumeration.
- **Evidence:** vendor report, scan outputs, retest results. **Risks:** findings late. **Rollback:** n/a.
- **External:** pentest vendor/approval, scan targets in staging. **Owner:** scope and risk acceptance.

## ES-12 — Final capacity and production-readiness assessment  *(≈2–3 EW, Low)*
- **Objective:** attest, with evidence only, what the platform can do and what remains unproven.
- **Start gate:** **G12 + explicit owner approval.**
- **Tasks:** compile all evidence; verify against checklist (non-negotiable list in the master plan §9); capacity statement ("tested capacity X on topology Y; operating limit 70 %"); residual-risk register; align with Phase 8.13 attestation inputs; go/no-go recommendation.
- **Acceptance:** every gate **G0–G12** evidenced; owner sign-off at **G13**; no claim without run ID; Phase 8.13 consistent with ES-12.
- **Evidence:** `FINAL_ES_ATTESTATION.md`, artifact index with hashes.
- **Rollback:** n/a.

---
## 3. Complexity and cost summary (estimates, not commitments)

| Phase | Complexity | Rough effort (EW) | Main external dependency |
|---|---|---|---|
| ES-0 | Low-Med | 2–3 | owner decisions |
| ES-1 | Med-High | 4–6 | CI containers |
| ES-2 | High | 5–8 | staging SQL Server |
| ES-3 | Med | 4–6 | staging SQL w/ Query Store |
| ES-4 | Med | 3–5 | Docker/staging |
| ES-5 | High | 8–12 | Redis, provider stub |
| ES-6 | Med | 4–6 | observability backend |
| ES-7 | High | 6–10 | cloud account/budget |
| ES-8 | Med | 4–6 + run time | perf env |
| ES-9 | High | 5–8 | off-host storage, HA DB |
| ES-10 | Med-High | 5–8 | registry, GitHub envs |
| ES-11 | Med | 4–6 + vendor | pentest vendor |
| ES-12 | Low | 2–3 | — |
| **Total** | | **≈56–87 EW** (≈ 13–20 months for one engineer; ≈ 7–10 for two with parallel tracks) | |

The silo tier (ESADR-001 option) is **not** included above (+6–10 EW, only if approved).
