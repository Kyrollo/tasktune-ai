# Current Architecture and Bottleneck Assessment

**Status:** PLANNING ONLY · Read-only inspection, 2026-12-20 · Nothing was built, run, modified, committed or pushed.
**Parent:** [Master Plan](TASKTUNE_ENTERPRISE_SCALABILITY_MASTER_PLAN.md) · Evidence tags: **[Repo]** verified in source/config · **[Own]** my analysis · **[AEKB E#]** see [evidence index](AEKB_RESEARCH_AND_EVIDENCE_INDEX.md)

## 1. Repository state

| Item | Observed |
|---|---|
| Remote | `https://github.com/Kyrollo/tasktune-ai.git` |
| Worktree A (Phase 8.1 authority) | `E:\TaskTune\tasktune-ai-remediation`, branch `feat/production-remediation`, HEAD `12a7bd5` ("test: add Phase 8.1 verification evidence"). **21 commits ahead** of `origin/feat/production-remediation` (`16613e4`, confirmed by `git ls-remote`); remote `main` = `304075a`. |
| A: working tree at inspection | ` M docs/security/endpoint-authorization-matrix.csv`, ` M tasktune-agents/agent1_chatbot/nodes.py`, `?? docs/engineering/PHASE-8-PRODUCTION-READINESS-PLAN.md` (pre-existing user changes; untouched). My only additions are the new `docs/engineering/enterprise-scalability-plan/` files. |
| Worktree B | `E:\TaskTune\tasktune-ai`, branch `feat/p2-ops-load-zap`, HEAD `8dcf1be`, in sync with its upstream. An older line (Caddy/alerts/k6/ZAP evidence) that predates Worktree A. Not inspected in depth; its k6/ZAP evidence is **not re-verified here**. |
| `E:\TaskTune` root | Not a Git repository. Contains both worktrees, `backups/`, and earlier planning folders (`SAAS_ARCHITECTURE_PLAN`, `SAAS_ARCHITECTURE_PLAN_V2`) that were not used as authority. |
| Phase 8.1 | `docs/engineering/artifacts/phase8-1/20261220T181037Z-1e718db/COMPLETION_REPORT.md`: backend 259 total / **256 passed / 0 failed / 3 skipped**, agents 48 passed, scripts 25 passed (after one rejected failing-exit attempt), Vitest 20 passed, ESLint/Vite build OK, **235 API actions reconciled**. **Scoped local verification passed; owner review pending.** Production remains **NO-GO**. Deferred to Phase 8.4 (**not authorized / not started**): ClamAV, Redis distributed-rate-limit, and Qdrant tenant-filter integration tests. |
| Existing plan | `docs/engineering/PHASE-8-PRODUCTION-READINESS-PLAN.md` (phases 8.1–8.13). **Phases 8.2–8.13 are NOT authorized and NOT started.** This plan **does not replace it**; see §9 and the [roadmap](IMPLEMENTATION_PHASES_AND_ACCEPTANCE_CRITERIA.md). |

## 2. Verified architecture (as implemented, not as aspired)

```mermaid
flowchart LR
  B[Browser SPA<br/>React 19 / Vite 6] -->|HTTPS| C[Caddy x1<br/>TLS + static + reverse proxy]
  C --> A[TaskTune.API x4 replicas<br/>.NET 10, 2 CPU / 2 GB each]
  A --> S[(SQL Server<br/>EXTERNAL to compose)]
  A --> R[(Redis 7.4 x1<br/>512 MB, noeviction, AOF)]
  A --> Q[(Qdrant 1.13.4 x1<br/>one collection)]
  A --> V[ClamAV x1]
  A -->|sync HTTP 60-180 s<br/>X-TaskTune-Service-Key| G1[agent1 chatbot x1]
  A --> G2[agent2 guidance x1]
  A --> G3[agent3 progress x1]
  A --> G4[agent4 report x1]
  A --> G5[agent5 email x1]
  A --> O[(Cloudflare R2 optional<br/>else local api_appdata volume)]
  G1 & G2 & G3 & G4 & G5 --> L[External LLM providers]
```

| Component | Verified detail | Source |
|---|---|---|
| Frontend | React 19.1, Vite 6.3, react-router 7, axios, recharts; 86 source files; 30 `lazy(` usages. Served by Caddy from the same image. | `tasktune-frontend/package.json`, `src` |
| Backend | `net10.0`; projects API (93 `.cs`), Application (13), Infrastructure (58), AttachmentMigration (2), Tests (60). Controllers + services; **no message bus**. | `TaskTuneAPI/` |
| ORM / DB | EF Core 10 SqlServer, `TaskTuneDbContext` (916 lines, 43 `DbSet`s). SQL Server is **not in `docker-compose.prod.yml`**; supplied by `TASKTUNE_SQL_CONNECTION`. Local drills used `localhost\SQLEXPRESS` (2025) and a SQL Server 2022 container; **the production edition/HA topology is undefined**. | `Program.cs`, `docs/engineering/backup-restore-report.md`, FINAL_IMPLEMENTATION_GAP_AUDIT.md |
| Migrations | 22 numbered idempotent SQL scripts (`20261117_002` … `20261220_024`) tracked in `dbo.SchemaMigrations`; also dev seed scripts and `TaskTuneAI_Full*.sql` snapshots in `Script Database/`. 48 `CREATE TABLE`, 63 index statements across the scripts. No CI migration job. | `tasktune-backend/Script Database` |
| Auth / tenancy | JWT with `companyId` claim → `HttpTenantContext.CompanyId`. EF query filters on tenant-scoped entities fail closed when tenant ≤ 0. | `Tenancy/HttpTenantContext.cs`, `TaskTuneDbContext.cs:788+` |
| Redis | `StackExchange.Redis` singleton used **only** for ThreatGuard counters and distributed rate-limit counters. **No application data cache.** Required outside Development. | `Program.cs:113-130` |
| Qdrant | Single collection; points carry `companyId` + `collectionId` payload; search/delete use `must` filters; SQL-Server-based hybrid fallback when Qdrant unset. | `Support/Knowledge/KnowledgeVectorStore.cs` |
| Agents | 5 FastAPI apps, each `uvicorn --workers 2`, **1 replica each**, per-process `asyncio.Semaphore` (`AGENT_MAX_CONCURRENCY` 16–24), shared service-key ASGI guard, read-only root FS, no checkpointer/queue. | `docker-compose.prod.yml`, `agent_security.py` |
| Background work | One `BackgroundService` (`CommunicationOutboxWorker`): SQL lease with `UPDLOCK/READPAST`, disabled unless `Email:Outbox:Enabled`. Runs inside **every API replica**. | `Support/CommunicationOutboxWorker.cs` |
| Edge | Single Caddy: auto-TLS, HSTS/CSP, `health_uri /api/health/live`. | `deploy/Caddyfile` |
| CI | `quality`, `e2e` (Vite preview only), `dependency-scan`, `license-policy`. **No image build/publish, no deploy, no migration, no load-test job.** | `.github/workflows` |
| Load script | `load/k6-ramp-5000.js`: ramp to 5,000 VUs, **one demo credential (single tenant)**, thresholds p95 < 300 ms and <0.5 % errors. Never executed against a multi-tenant dataset in the inspected evidence. | `load/k6-ramp-5000.js` |
| Monitoring | Serilog console + local file; `deploy/monitoring/alerts.yml` (6 rules). | see F-05 |

## 3. Findings (ranked)

Severity reflects scalability/isolation impact, not exploit proof. None of these was reproduced by execution.

| ID | Sev | Finding | Evidence | Why it matters |
|---|---|---|---|---|
| **F-01** | High | **Tenant isolation is application-layer only.** No RLS, no `SESSION_CONTEXT`, no `SECURITY POLICY` anywhere in code or migrations. | grep: 0 hits outside an unrelated test string | A single missed filter or raw-SQL path leaks across tenants. [AEKB E3] says the DB should return zero rows in that case. |
| **F-02** | High | **`IgnoreQueryFilters()` is widespread** and TaskTune uses a **single unnamed combined filter** (`!IsDeleted && CompanyId == ...`): 145 occurrences in 31 files (incl. tests). Non-test hot spots: `BillingWebhooksController` 21, `AccountSecurityWorkflowService` 12, `AuthService` 12, `SystemEmailOutboxService` 10, `PlatformTenantsController` 10, `TenantUsageMeterService` 7. | grep + `TaskTuneDbContext.cs:788+` | Calling `IgnoreQueryFilters()` disables **both** soft-delete and tenant isolation at once. EF Core 10 supports **named query filters** (`[Primary Doc P6]`) so soft-delete queries can stay tenant-filtered. Remaining bypasses need an audited allow-list. |
| **F-03** | High | **No write-side tenant guard**: `SaveChanges` is not overridden; no stamping/verification of `CompanyId` on insert/update; no uniform composite-FK `(CompanyId, Id)` rule was established (a regex over the migrations matched 43 foreign-key lines mentioning Company/CompanyId and 98 index/key lines containing `CompanyId`; these are raw counts, not a verified per-table review). | `TaskTuneDbContext.cs`; migrations | Cross-tenant writes/foreign references are possible if a request supplies a foreign child id and the filter is bypassed. Needs verification in ES-1. |
| **F-04** | High | **Raw SQL surfaces**: 35 hits in 10 files (`TenantAiQuotaReservationService`, `TenantSeatCapacityService`, `TenantStorageCapacityService`, `CommunicationOutboxWorker`, `SystemEmailOutboxService`, `TaskTune.AttachmentMigration/Program.cs`). Raw SQL bypasses EF filters by definition. | grep | Each must be reviewed for tenant predicate and parameterisation (ES-1). |
| **F-05** | High | **Observability is largely not wired.** No OpenTelemetry/Prometheus packages in the API `csproj`; no `/metrics`; no `Meter`/`ActivitySource`; no correlation-ID middleware found in source. `alerts.yml` references `http_server_request_duration_seconds_*` and `tasktune_outbox_dead_letter_count`, `tasktune_threatguard_blocks_total`, `tasktune_system_email_*`, which **no inspected code emits**. `docs/operations/observability.md` *describes* `X-Correlation-ID` and `companyId` log fields; I found no implementation. No Prometheus/Grafana/collector in `docker-compose.prod.yml`. | `TaskTune.API.csproj`, grep, `alerts.yml` | The shipped alert rules cannot fire as written. Capacity work (ES-8) is blind without this. (Phase 8.9 covers part of this.) |
| **F-06** | High | **Per-tenant fairness is per-process, not distributed.** `TenantAiConcurrencyGate` (12 slots/tenant) is an in-memory `SemaphoreSlim` → effective limit is **12 × 4 replicas = 48** and unbounded after scale-out. The `ai`/`upload` rate limiters are in-process fixed-window keyed by **user** (`sub`), not tenant; `auth` is keyed by IP. Fixed windows allow 2× bursts at the boundary. A Redis-backed distributed limiter exists but is used for ThreatGuard/auth-style counters. | `TenantAiConcurrencyGate.cs`, `Program.cs:177-218` | A large tenant with many users gets N× the intended AI throughput; limits change with replica count. [AEKB E5] requires per-tenant token buckets at the edge. |
| **F-07** | Med-High | **Readiness couples all tenants to ClamAV.** `/api/health/ready` returns 503 when ClamAV is `Unavailable`. Caddy only uses `/live`, so today this is latent; an orchestrator that gates on `ready` would drain *every* API instance when the scanner is down, taking down non-upload traffic. | `HealthCheckController.cs` | [AEKB E10]: deep/dependency checks used for traffic gating turn every dependency into a hard dependency. Also: `ready` does not check Redis, Qdrant or agents. |
| **F-08** | Med-High | **Synchronous AI on request threads.** Controllers call agents with `HttpClient.Timeout` of 60–180 s (`ChatbotController` 90 s, `TasksController` 60 s, `ReportsController` 180 s, `CommunicationsController` 90 s). No queue, no cancellation propagation checked, no resilience handler (no Polly / `AddResilienceHandler` in the project). Provider outage = threads held until timeout. | grep | Thread/connection exhaustion path; no breaker or retry budget; no backpressure. |
| **F-09** | Med-High | **Agents are single-replica and share one service key.** Each agent has 1 container (2 workers); a crash is a full outage for that capability. One shared `X-TaskTune-Service-Key` for all five agents and all tenants; no signed per-request tenant/user assertion. Agents mostly receive *pre-scoped data in the request body* (positive: little tenant logic inside agents), so authorisation lives entirely in the API. | `docker-compose.prod.yml`, `agent_security.py` | Compromise of one agent exposes the key for all agents. Tenant context spoofing risk is bounded because agents hold no tenant data store — but they trust whatever the key-holder sends. |
| **F-10** | Medium | **DB connection budget is not designed.** `MaxPoolSize` is *forced up to ≥ 200 per API process* (`Program.cs:92`); 4 replicas → up to **800** pooled connections plus the outbox worker. `AddDbContext` (not pooled) is used; EF retry-on-failure is **off by default** (`Database:EnableEfRetryingStrategy`); `CommandTimeout(30)`. No evidence SQL Server's `max worker threads`/memory was sized for this. | `Program.cs:86-110` | Scale-out multiplies connections; saturation behaviour untested. |
| **F-11** | Medium | **Redis is a hard dependency with no degradation policy.** `ConnectionMultiplexer.Connect` at first resolve; `maxmemory 512mb` + `noeviction`: when full, writes error rather than evicting; `KEYS/FLUSHALL/CONFIG` disabled (good). No documented fail-open/closed behaviour per use (auth throttling vs AI quota). Single instance, AOF only. | `Program.cs`, compose | Redis outage = unknown behaviour for auth/rate limits. |
| **F-12** | Medium | **Shared-volume file storage.** `api_appdata` is a local Docker volume mounted on all 4 replicas; R2 is optional. Works only on a single host; breaks with multi-host scaling; single disk is a SPOF and not tenant-partitioned for backup. | compose, `KnowledgeBlobStorageService.cs` | Blocks horizontal scale beyond one host unless R2 (or equivalent) is mandatory. |
| **F-13** | Medium | **Single points of failure**: Caddy ×1, Redis ×1, Qdrant ×1, ClamAV ×1, each agent ×1, SQL Server (unspecified), one Docker host (unspecified). | compose | HA is not achievable without topology change. |
| **F-14** | Medium | **Outbox worker runs in every API replica** (SQL lease, `UPDLOCK, READPAST`). Correct under concurrency (design is sound), but its load scales with replicas and shares API CPU. | `CommunicationOutboxWorker.cs` | Move to dedicated worker role before scale-out. |
| **F-15** | Medium | **No data-level caching**; every request hits SQL Server. 165 `AsNoTracking`, 82 `Include(` in 22 files. N+1/Cartesian risks **not measured**. | grep | Unknown until query profiling; do not add cache before measuring ([AEKB E14]: "measure hit ratio first"). |
| **F-16** | Medium | **Single shared Qdrant collection (`v1.13.4`)** with payload filtering; correct pre-filter pattern, but no `is_tenant: true` keyword index confirmed, all tenants share one index/failure domain, Tiered Multitenancy requires Qdrant **`>= v1.16.0`** (**[Primary Doc P9]**), and the live test (`QdrantVectorLifecycleTests.cs`) omits `QdrantApiKey` config and is **skipped in Phase 8.1**. | `KnowledgeVectorStore.cs`, `QdrantVectorLifecycleTests.cs`, 8.1 report | Isolation claim not yet evidenced by an executed authenticated test. |
| **F-17** | Medium | **Deploy automation & container resource limits absent.** Compose sets CPU/RAM limits **only on `api`**; Caddy, all 5 agents, Qdrant, Redis, and ClamAV have **no CPU/memory limits** (PIDs only). No image registry/publish, no blue/green or rolling procedure, no migration orchestration, `.env.production.example` untracked (gitignored `.env*`). | `docker-compose.prod.yml`, `.github`, Phase 8 plan | Unbounded containers can OOM-starve co-located services; centralised release exists as a goal, not a mechanism. |
| **F-18** | Low-Med | **Logs may be a tenant-leak and disk risk**: Serilog file sink inside the container (`logs/tasktune-.txt`), no retention config; tenant-safe logging policy is documented but not enforced. | `Program.cs:77-81` | |
| **F-19** | Low | **Test evidence is local only** and deliberately skips infrastructure-dependent tests (3 skipped). | Phase 8.1 | Not a defect; defines what cannot yet be claimed. |

## 4. Strengths to preserve (do not re-do)

- Fail-closed EF tenant filters with a metadata test (`TenantQueryFilterMetadataTests`) and **235-action route-authorization reconciliation**.
- Atomic AI quota reservation *before* agent calls with settle/refund (AGENTS.md rule 4) — a correct reserve/settle shape matching [AEKB E13].
- Leased SQL outbox with `READPAST` for email; transactional outbox shape matches [AEKB E11].
- Tenant entitlements, seat, storage and AI-token plan limits already modelled (`SubscriptionPlans`, `TenantSubscriptions`, usage metering).
- Hardened containers (`cap_drop: ALL`, `read_only`, `no-new-privileges`, internal-only network for datastores), CSP/HSTS at the edge, ClamAV upload gate, DNS-pinned provider egress.
- Locked dependency restore, SBOMs, license policy, dependency scans.
- Idempotent numbered migrations with a registry.
- Liveness correctly does not depend on SQL ([AEKB E10] pitfall avoided).

## 5. Technical debt and duplication

- Two worktrees/branches with divergent infrastructure artifacts (`feat/p2-ops-load-zap` vs `feat/production-remediation`); `SAAS_ARCHITECTURE_PLAN*` folders outside Git.
- Two schema sources of truth: numbered migrations vs `TaskTuneAI_Full*.sql` snapshots + EF model — must be reconciled (the repo already carries a MIGRATION_REGISTRY and rehearsal reports).
- Seed/mock SQL scripts inside the production script folder (`seed_massive_tasktune_data.sql`, etc.) — risk of accidental use against a real DB.
- Duplicate control concepts: ThreatGuard counters, built-in rate limiter, distributed store, AI concurrency gate — four separate limiting mechanisms with different keys and scopes.

## 6. Bottleneck hypotheses (to be *tested*, not assumed)

| # | Hypothesis | How to test | Phase |
|---|---|---|---|
| H1 | SQL Server is the first saturation point (connections, CPU, tempdb, locks) because every request hits it uncached. | Query Store + DMVs under staged load | ES-3, ES-8 |
| H2 | API threads/connections are exhausted by long agent calls before CPU is. | k6 AI scenario with provider latency injection | ES-5, ES-8 |
| H3 | One agent replica saturates (`workers=2`, semaphore 16–24) well below API capacity. | Agent concurrency/queue-depth metrics | ES-5 |
| H4 | Redis `noeviction` at 512 MB fills under many tenants' counters. | Redis `used_memory` growth under multi-tenant test | ES-4 |
| H5 | Reports/exports (180 s) contend with OLTP on the same SQL instance. | Mixed workload test | ES-3 |
| H6 | Outbox worker per-replica polling adds baseline SQL load. | Query Store for the lease statement at idle | ES-3 |

## 7. Things I could not establish

- Production SQL Server edition, size, HA, storage and IOPS (none defined).
- Real tenant counts, user counts, data volumes, usage patterns (no production telemetry exists).
- Existing p95/p99 numbers for the current build (no metrics emitted).
- Executed results of the k6/ZAP runs in Worktree B.
- Whether any row in production data crosses tenants (no production data inspected).

## 8. Phase 8.1 compatibility

Nothing in this plan edits, reinterprets or supersedes Phase 8.1 evidence. The deferred Redis/Qdrant/ClamAV tests (Phase 8.4) are listed here as **prerequisites** to ES-4/ES-5 rather than being redefined.

## 9. Relationship to the Phase 8 roadmap

| Existing Phase 8 item | Enterprise-scalability relationship |
|---|---|
| 8.2 CI/GitHub governance | Prerequisite for ES-10 pipeline. |
| 8.3 secrets/config delivery | Prerequisite for ES-0 environment. |
| 8.4 container/network/readiness validation | **Hard prerequisite** for ES-4/ES-5 (runs the skipped Redis/Qdrant/ClamAV tests). |
| 8.5 schema upgrade + DR | Provides base restore evidence; ES-9 extends to tenant-level restore and PITR. |
| 8.9 observability | ES-6 *extends* it with OTel, tenant-safe telemetry and SLO alerts. |
| 8.12 capacity/fairness | ES-8 *extends* it with multi-tenant mix, noisy-tenant and soak. |
| 8.13 final attestation | ES-12 is the scalability-specific analogue; both must pass. |
