# TaskTune AI — Enterprise Scalability, Multi-Tenant Isolation and Resource Optimisation Master Plan

**Status:** **REVISION 2 — PLANNING ONLY. Overall direction approved in principle; awaiting owner approval of this revised plan before authorizing ES-0. NOTHING IMPLEMENTED, COMMITTED, PUSHED OR DEPLOYED.**
**Date:** 2026-12-20 · **Repo inspected:** `Kyrollo/tasktune-ai`, worktree `E:\TaskTune\tasktune-ai-remediation`, branch `feat/production-remediation`, HEAD `12a7bd5` (21 commits ahead of origin) · **Phase 8.1:** scoped local verification passed, owner review pending; **Phases 8.2–8.13:** NOT authorized / NOT started · **Evidence:** AEKB V3_7 + Primary Vendor Docs P1–P12 (see [evidence index](AEKB_RESEARCH_AND_EVIDENCE_INDEX.md)) · **Changes:** [REVISION_CHANGELOG.md](REVISION_CHANGELOG.md)

## Document set

| # | Document |
|---|---|
| 1 | this file |
| 2 | [Current architecture and bottleneck assessment](CURRENT_ARCHITECTURE_AND_BOTTLENECK_ASSESSMENT.md) |
| 3 | [Multi-tenant isolation architecture](MULTI_TENANT_ISOLATION_ARCHITECTURE.md) |
| 4 | [Database scalability and performance plan](DATABASE_SCALABILITY_AND_PERFORMANCE_PLAN.md) |
| 5 | [Infrastructure and resource capacity plan](INFRASTRUCTURE_AND_RESOURCE_CAPACITY_PLAN.md) |
| 6 | [Load and stress testing strategy](LOAD_AND_STRESS_TESTING_STRATEGY.md) |
| 7 | [High availability and disaster recovery plan](HIGH_AVAILABILITY_AND_DISASTER_RECOVERY_PLAN.md) |
| 8 | [Observability and operations plan](OBSERVABILITY_AND_OPERATIONS_PLAN.md) |
| 9 | [Centralized deployment and release strategy](CENTRALIZED_DEPLOYMENT_AND_RELEASE_STRATEGY.md) |
| 10 | [Architecture decision records](ARCHITECTURE_DECISION_RECORDS.md) |
| 11 | [Implementation phases and acceptance criteria](IMPLEMENTATION_PHASES_AND_ACCEPTANCE_CRITERIA.md) |
| 12 | [AEKB research and evidence index](AEKB_RESEARCH_AND_EVIDENCE_INDEX.md) |
| — | [Revision changelog & 12-document consistency check](REVISION_CHANGELOG.md) |

**Evidence classification legend:** **`[AEKB E#]`** AEKB V3_7 literature (supporting) · **`[Primary Doc P#]`** official vendor docs verified 2026-12-20 · **`[Repo]`** direct read-only inspection at `12a7bd5` · **`[Assumption]`/`[Own]`** provisional engineering judgment (not verified until prototyped/measured).

Location rationale: the repo keeps engineering planning under `docs/engineering/` (Phase 8 plan, `DECISIONS/`, `plan/`, `phase-reports/`); a dedicated sub-folder avoids colliding with those and with `PHASE-8-PRODUCTION-READINESS-PLAN.md`. No existing file was edited.

---
## 1. Executive architecture recommendation

1. **Keep one codebase, one image, one release train.** TaskTune already is a pool-model multi-tenant SaaS (`CompanyId`, entitlements, usage meters). The task is **hardening and scaling**, not re-architecting.
2. **Isolation model: pooled shared database as default, hardened with SQL Server Row-Level Security and separate SQL principals; an optional dedicated-database "silo" tier designed behind a routing abstraction but built only when a customer commitment justifies it. Schema-per-tenant is rejected.** (ESADR-001/002)
3. **Treat tenant isolation as a release-blocking invariant** enforced in five independent layers (JWT claim → EF filter + write guard → RLS → composite integrity → store-specific controls for Redis/Qdrant/agents/files) and proven by a mandatory negative-test suite on every release.
4. **Scale the stateless tiers horizontally and the stateful tiers deliberately:** API, workers and agents become separately deployed, ≥ 2 replicas, autoscaled on queue/in-flight signals; AI becomes asynchronous (202 + job) with per-tenant token budgets; SQL Server scales vertically first and by measurement-driven optimisation — **no sharding, CQRS or Kubernetes now**, each with explicit numeric triggers.
5. **Run on a managed container platform** with managed SQL (HA + PITR), mandatory object storage and CDN; keep images orchestrator-neutral so Kubernetes remains a mechanical option later. (ESADR-003, owner decision)
6. **Measure before claiming:** observability (OpenTelemetry) comes first, then DB baselines, then staged load/soak tests, then capacity statements. All numeric targets in this plan are **provisional**.
7. **Release centrally and safely:** build once, digest-pinned, canary with SLI gates, expand-contract migrations, feature flags for tenant/plan variation; rollback in seconds (flag) to minutes (digest).

## 2. Current-state findings (summary)

Full detail: [assessment](CURRENT_ARCHITECTURE_AND_BOTTLENECK_ASSESSMENT.md). Top items:

| ID | Finding |
|---|---|
| F-01 | **No database-level isolation** (no RLS/`SESSION_CONTEXT`); isolation relies on EF filters. |
| F-02 | `IgnoreQueryFilters` ×145 in 31 files; raw SQL in 10 files — bypass surface not yet governed by an allow-list. |
| F-03 | No write-side tenant guard / uniform composite FKs. |
| F-05 | Observability not wired: no OTel/Prometheus/metrics/correlation ID; shipped alert rules reference metrics nothing emits. |
| F-06 | Fairness is per-process: AI gate 12/tenant/instance (×4 replicas), limiters keyed by user/IP. |
| F-07 | Readiness couples every instance to ClamAV. |
| F-08 | Synchronous AI calls up to 180 s on request threads; no breaker/retry budget. |
| F-09 | Agents single-replica, one shared service key. |
| F-10 | DB connections: pool ≥ 200 × 4 replicas, never sized against SQL Server. |
| F-12/13 | Local shared file volume; SPOFs (Caddy, Redis, Qdrant, ClamAV, agents, host); SQL topology undefined. |
| F-16/17 | Qdrant tenant-filter live test is skipped; no deploy/migration automation. |

**Strengths preserved:** fail-closed filters, 235-route authz reconciliation, atomic AI quota reserve/settle, leased SQL outbox, entitlement model, hardened containers, locked dependencies/SBOM, numbered idempotent migrations, correct liveness probe.

## 3. Target architecture

```mermaid
flowchart TB
  U[Users of many companies] --> CDN[CDN + WAF]
  CDN --> LB[Health-gated LB, 2+ zones]
  LB --> API[API pool - stateless, autoscaled]
  API -->|tenant ctx from JWT only| MW[Tenancy, limiter, resilience]
  MW --> SQLP[(SQL Server HA - pool tier<br/>EF filter + RLS + composite FKs)]
  MW -.routing.-> SQLS[(Silo DBs - optional enterprise tier)]
  MW --> RC[(Redis cache)]
  MW --> RS[(Redis state)]
  MW --> VEC[TenantScopedVectorClient] --> QD[(Qdrant)]
  MW --> OBJ[(Object storage t/companyId/)]
  MW --> JOBS[[Job queue: SQL outbox + Redis budgets]]
  JOBS --> WK[Worker pool]
  JOBS --> AGW[Agent pools 5 services, signed envelope]
  AGW --> LLM[(LLM providers)]
  API & WK & AGW --> OTEL[OTel collector with redaction] --> OBS[(Metrics, logs, traces, SLO alerts)]
  CI[CI/CD: build once, sign, canary, migrate expand-contract] --> API & WK & AGW
```

### Scaling topology and noisy-neighbour defence

```mermaid
flowchart LR
  R[Request] --> E1[Edge limit - coarse]
  E1 --> T1[Tenant token bucket - Redis Lua]
  T1 --> T2[User bucket]
  T2 --> Q1[Tenant concurrency cap - AI, reports]
  Q1 --> D1[Command timeout class + DB pool cap]
  D1 --> P[Plan quota ceilings - existing entitlements]
  P --> B[Per-tenant+provider breaker]
```
Each layer stands alone ([AEKB E5]); S12 (noisy tenant) is the acceptance test.

### AI asynchronous execution

```mermaid
sequenceDiagram
  participant C as Client
  participant A as API
  participant S as SQL (quota + job)
  participant W as AI worker
  participant G as Agent
  participant P as Provider
  C->>A: POST /chat (JWT)
  A->>S: atomic quota reserve + insert job (tenant ctx)
  A-->>C: 202 + jobId
  W->>S: lease job (UPDLOCK/READPAST)
  W->>G: signed envelope (companyId, userId, exp, nonce)
  G->>P: LLM call under per-tenant breaker
  P-->>G: result / 429 / error
  G-->>W: result
  W->>S: settle or refund quota, store result
  C->>A: poll / SSE status
```

### Deployment and rollback

```mermaid
flowchart LR
  B[Build digest] --> M[Migrate: expand] --> R0[Ring 0] --> C1[Canary 5 pct] --> G{SLI gate}
  G -->|ok| F[100 pct] --> K[Bake] --> X[Contract in later release]
  G -->|breach| RB[Traffic back to previous digest + flag off]
```

### Failure recovery

```mermaid
flowchart TB
  F1[Instance dies] --> A1[LB removes, autoscaler replaces]
  F2[Redis cache down] --> A2[Fail open to SQL]
  F3[Redis state down] --> A3[Sensitive limits fail closed, AI rejected 503, SQL quota authoritative]
  F4[SQL overloaded] --> A4[Shed by tenant, pause reports, scale up]
  F5[Qdrant down] --> A5[Explicit no-retrieval mode, never fake data]
  F6[Provider down] --> A6[Breaker opens, bounded jittered retry, quota refund]
  F7[Worker dies] --> A7[Lease expires, another worker reclaims, idempotent]
  F8[Spike] --> A8[Autoscale + limiter + queue]
```

## 4. Tenant isolation strategy (summary)

Five layers + data-path controls (Redis `TenantKey`, Qdrant tenant-scoped client + SQL revalidation, agent signed envelope, tenant-prefixed objects, tenant-safe telemetry), a 15-threat model and **17 mandatory negative-test families** (IDOR/BOLA, enumeration, tenant-context manipulation, privilege escalation, cache poisoning, RAG leakage, spoofed agents, export leakage, etc.). → [isolation architecture](MULTI_TENANT_ISOLATION_ARCHITECTURE.md).

## 5. Database and resource strategy (summary)

Measurement first (Query Store baseline), then evidence-ordered fixes (indexes, N+1, connection budget, statement classes, maybe RCSI), caching only measured hot spots, retention/partitioning by measured growth; **replicas/reporting store/sharding/CQRS only on numeric triggers**. Resource profiles (Dev/Small/Medium/Large/Enterprise) exist as *shapes with provisional sizes*; real numbers come from ES-8. Cost model per company/user/workload uses the existing usage meter. → [DB plan](DATABASE_SCALABILITY_AND_PERFORMANCE_PLAN.md), [infrastructure plan](INFRASTRUCTURE_AND_RESOURCE_CAPACITY_PLAN.md).

## 6. Scalability and availability strategy (summary)

Stateless API/worker/agent tiers, readiness split, graceful shutdown, concurrency limits and backpressure, resilience pipeline, per-tenant breakers, async AI, ≥ 2 zones, HA SQL, replicated Redis, object storage, CDN. A failure-behaviour matrix defines required behaviour for every scenario requested. → [HA/DR](HIGH_AVAILABILITY_AND_DISASTER_RECOVERY_PLAN.md).

## 7. Performance and security testing strategy (summary)

k6 (open-model scenarios) on a prod-like perf environment with synthetic multi-tenant data; 15 scenarios from smoke to soak, noisy-tenant and failure injection; staged 50→1,000+ concurrent users as **targets**; SLOs provisional until measured; pass criteria include saturation early-warning. Security: isolation suite in CI, ZAP, SAST/SCA/SBOM, external pentest and tenant-boundary red team. → [load strategy](LOAD_AND_STRESS_TESTING_STRATEGY.md), ES-11.

## 8. AEKB and primary-document evidence summary

AEKB V3_7 was healthy and used for 22 retrieval queries and 3 claim checks (**[AEKB E1–E18]**), materially shaping eight architecture decisions (see [evidence index §4](AEKB_RESEARCH_AND_EVIDENCE_INDEX.md)). Revision 2 **preserves the original AEKB index intact** and adds **12 official vendor primary-document references (`[Primary Doc P1–P12]`)** closing documentation gaps for SQL Server RLS/`SESSION_CONTEXT`/pooling/editions/Basic AG/RCSI, EF Core multi-tenancy & EF 10 named query filters, Qdrant `is_tenant: true` (`>= v1.11.0`) vs Tiered Multitenancy (`>= v1.16.0`), and representative managed-container probes/zone redundancy (ACA). Remaining doc gaps (k6 executors, .NET 10 / Polly v8 / OTel SDK, SRE Workbook exact burn-rate factors) stay explicitly scheduled for closure in **ES-0** before implementation. **No vendor doc substitutes for runtime prototype or benchmark evidence.**

## 9. Non-negotiable requirements — how each is met and what proves it

| # | Requirement | Mechanism | Proof required (not yet achieved) |
|---|---|---|---|
| 1 | One maintained codebase | single image; tenant variation = data/flags; lint against `companyId ==` branches | code review + flag test matrix |
| 2 | Centralised releases | ES-10 pipeline, rings (runs after ES-8, before ES-9) | two pipeline-only releases + S14 |
| 3 | Strong data isolation | 5 layers, EF 10 named filters, RLS + Prototype P-1..P-6 | TI-01..TI-17 + RLS probe + pentest |
| 4 | No cross-tenant access (API/DB/AI/cache/exports/jobs/storage/logs/backups) | per-path controls | all **17 Sev-0 families** green in CI/DR |
| 5 | HA and controlled failure | SPOF inventory, multi-zone failover, failure matrix | S13 + drills (ES-9) |
| 6 | Horizontal scalability | stateless tiers, autoscale | S3 staged results (ES-8) |
| 7 | Noisy-tenant protection | layered quotas/bulkheads | S12 / TI-17 (Jain ≥ 0.90, victim ≤ +20 %) |
| 8 | DB performance under concurrency | DB ladder + SQL 2022 edition match | ES-3/ES-8 evidence |
| 9 | Measured resource use | OTel + 5 explicit profiles | capacity tables from runs |
| 10 | Defined limits/thresholds | max-safe = 70 % of tested | ES-8 |
| 11 | Cost-aware | cost allocation model (company/user/workload), budgets | cost report |
| 12 | Zero-downtime deploy objective | rolling/canary/N-1 | S14 (ES-10) |
| 13 | Verified backups/DR | off-host PITR + TI-16 + Qdrant rebuild | evidence bundles (ES-9) |
| 14 | Continuous perf & security validation | nightly/weekly jobs, required checks | pipeline history |

**Today none of the 14 is *evidenced*; several are partially implemented in code. Scope guardrail:** Kubernetes, database sharding, CQRS, and dedicated tenant silo infrastructure remain **deferred** until explicit numeric triggers and owner approval are recorded.

## 10. Revision 2 cross-check results

| Check | Result |
|---|---|
| Recommendations vs codebase | Findings cite verified repo files/settings (`docker-compose.prod.yml` verbatim, `TaskTune.Tests/` exact test files, `Program.cs` lines). Text-search counts are labeled as such; AST/call-graph audit occurs in ES-1. |
| Recommendations vs AEKB & Primary Docs | Four-class taxonomy enforced (`[AEKB]`, `[Primary Doc]`, `[Repo]`, `[Assumption]`). Key SQL Server/EF Core/Qdrant/ACA facts verified against official vendor docs (**P1–P12**). |
| Roadmap consistency | **ES-9/ES-10 ordering reconciled:** acyclic DAG `ES-7 → ES-8 → ES-10 → ES-9 → ES-11 → ES-12`, 1:1 gates `G0..G13`. Every phase requires explicit owner start approval. |
| Phase 8.x alignment | `Phase 8.1` = scoped local pass / owner review pending (`12a7bd5`, unpushed). `Phases 8.2–8.13` = **NOT authorized / NOT started**. No unstarted Phase 8 phase is treated as complete. |
| Existing user changes | Preserved untouched (`endpoint-authorization-matrix.csv`, `nodes.py`, `PHASE-8-PRODUCTION-READINESS-PLAN.md`, Phase 8.1 artifacts). |
| Achieved claims | None. All capacity, SLO, resource, RTO/RPO, and isolation targets are **provisional / unverified** until run IDs exist. |
| Full consistency check | Documented in [REVISION_CHANGELOG.md](REVISION_CHANGELOG.md). |

## 11. Unresolved technical risks register

| ID | Risk | Severity | Why unresolved | Resolution / gate |
|---|---|---|---|---|
| **TR-01** | SQL Server parallel-plan `SESSION_CONTEXT` AV/wrong-results bug (**TF 11042** workaround **[P2]**) | High | Managed/target SQL offering may restrict startup trace flags or differ by CU | Verify exact SQL edition/CU & TF 11042 availability/perf in **ES-2 Prototype P-5** |
| **TR-02** | `sp_reset_connection` / manual `SqlConnection` reuse edge cases | High | Primary docs confirm reset semantics, **not** TaskTune's actual `SqlClient` 7.1.2 + EF 10 code paths | Prove with **ES-2 Prototype P-1..P-4, P-6** (`Max Pool Size=1` `@@SPID`, 10⁴ interleaving) |
| **TR-03** | Production SQL Server edition/HA mismatch (Express 10 GB / 1.41 GB RAM / no HA / no TDE **[P7]**; Standard Basic AG has no readable secondary **[P8]**) | High | Production SQL SKU not yet selected (**D-02**) | Lock production SKU before ES-3/ES-7 |
| **TR-04** | Hidden cross-tenant code paths among 145 `IgnoreQueryFilters()` / 10 raw-SQL files | High | Not yet classified via AST/call-graph or run under RLS | Full classification + CI allow-list in **ES-1**, RLS shadow audit in **ES-2** |
| **TR-05** | Qdrant `v1.13.4` lacks Tiered Multitenancy (`>= v1.16.0` **[P9]**); authenticated live test skipped | Medium | `QdrantVectorLifecycleTests.cs` omits `QdrantApiKey`; single-node SPOF | Close in **Phase 8.4 / ES-4**; plan upgrade trigger for ≥ v1.16.0 |
| **TR-06** | Unbounded container memory/CPU on agents, Qdrant, Redis, ClamAV, Caddy in `docker-compose.prod.yml` | Medium | Compose sets limits only on `api` | Add limits in **ES-7** (and dev/small Compose fallback) |
| **TR-07** | Redis `noeviction` 512 MB fills under multi-tenant growth | Medium | No split between LRU cache and persisted state; no multi-tenant memory benchmark | Split + measure in **ES-4** |
| **TR-08** | Async AI UX & provider-stub fidelity | Medium | Stubs cannot mirror real LLM latency/token bursts; product UX impact of HTTP 202 unapproved | **D-13** + small capped real-provider canary in **ES-8** |
| **TR-09** | Remaining unclosed doc gaps (k6 executors, Polly v8, OTel SDK, SRE Workbook exact burn-rate tables) | Low-Med | Out of scope for Revision 2 fetch | Close in **ES-0** before ES-5/ES-6/ES-8 |
| **TR-10** | Unpushed 21 commits + divergent Worktree B (`feat/p2-ops-load-zap`) | Medium | Outside planning-task authority | Owner decision **D-14** before ES-0 |

## 12. Complexity and infrastructure dependencies

≈ **56–87 engineer-weeks** across 13 phases (`ES-0..ES-12`; silo tier extra ≈ 6–10 EW only if approved). Infrastructure needed (all **not yet approved/provisioned**): staging + perf environments (prod-like SQL Server), managed HA SQL with PITR, object storage (R2/S3), CDN/WAF, managed container platform, Redis (cache + state), observability backend + paging tool, container registry, secret manager, off-host backup target, AI provider test accounts + spend caps, pentest vendor. Breakdown per phase in [phases doc §3](IMPLEMENTATION_PHASES_AND_ACCEPTANCE_CRITERIA.md).

## 13. Owner decisions

### 13.1 Required **BEFORE authorizing ES-0**

| ID | Decision | Impact if deferred |
|---|---|---|
| **D-01** | Business scale assumptions: expected tenants/MAU/peak concurrent at 12 & 24 months, largest tenant size, data-residency regions | Cannot freeze capacity profiles or dataset generator |
| **D-02** | Target cloud platform / orchestrator + budget + **SQL Server edition & HA offering** (NOT Express **[P7]**) | Blocks ES-0 provider doc check, TF 11042 check, and ES-3/ES-7 sizing |
| **D-03** | Confirm pool + RLS default and confirm **silo tier stays design-only** until a customer trigger | Blocks ES-2 routing-column scope |
| **D-06** | Proposed RTO / RPO targets and primary/DR geography | Blocks ES-7/ES-9 architecture |
| **D-14** | Branch convergence (`feat/production-remediation` 21 unpushed commits vs `feat/p2-ops-load-zap`) and Phase 8.1 owner review sign-off | Blocks clean baseline for ES-0/Phase 8.2 |

### 13.2 Required before later phases (tracked now, decided at matching gate)

| ID | Decision | Needed before |
|---|---|---|
| **D-04** | SQL principal separation (`app` / `platform` / `migrator`) & migrator credential custody | ES-2 (G2) |
| **D-05** | Approve SLOs / performance budgets after measured baselines | ES-3 exit (G4) / ES-8 |
| **D-07** | RAG/Qdrant criticality (snapshot+rebuild vs replicated HA cluster) | ES-4 (G3/G4) |
| **D-08** | On-call model (24×7 vs business hours), incident commander roster, paging tool, release approvers | ES-6 (G1) / ES-10 |
| **D-09** | Observability stack: managed vs self-hosted | ES-6 (G1) |
| **D-10** | Retention periods (logs, traces, audit, deleted tenant data) & privacy/legal review | ES-3 / ES-6 |
| **D-11** | Feature-flag service: build vs buy | ES-10 (G9) |
| **D-12** | IaC tool, cloud accounts & IAM model | ES-7 (G7) |
| **D-13** | AI fallback-provider policy (tenant consent) & HTTP 202 async-chat UX acceptance | ES-5 (G6) |

## 14. What requires your approval now

1. **Approve this Revision 2 master plan + supporting documents** (12 core docs + `REVISION_CHANGELOG.md`).
2. **Confirm Phase 8.1 review status** and answer **D-01, D-02, D-03, D-06, D-14** before authorizing ES-0.
3. **Explicitly authorize ES-0 ONLY** (or request further revisions) — no phase starts automatically.
4. **Separate explicit approval** remains required for *any*: external infrastructure provisioning, cloud/service spend, secret/credential creation, GitHub branch-protection/environment changes, AI-provider test accounts/spend caps, pentest vendor engagement, commits, pushes, or deployments.

**Stopping here as instructed. No application code, infrastructure, dependency, commit, push, or deployment was performed, and ES-0 has NOT started.**
