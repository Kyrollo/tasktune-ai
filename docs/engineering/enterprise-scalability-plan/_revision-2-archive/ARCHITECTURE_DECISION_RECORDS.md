# Architecture Decision Records (Proposed)

**Status:** all ADRs are **PROPOSED**, awaiting owner approval. Existing ADR convention: `docs/engineering/DECISIONS/ADR-001-canonical-branch-and-migrations.md` and `ADR_TEMPLATE.md` **[Repo]**. On approval these will be re-numbered into that folder (e.g. `ADR-002…`) — the `ESADR-` prefix below avoids a collision now.
Fields per ADR (as requested): Current · Problem · Evidence · Candidates · Comparison · Recommendation · Why for TaskTune · Cost/ops · Security · Tests · Rollback.

---
## ESADR-001 Tenant data isolation model
- **Current:** shared DB, shared tables, `CompanyId`, EF filters (fail-closed). **[Repo]**
- **Problem:** isolation is single-layer (F-01..F-04); no path for customers needing physical separation.
- **Evidence:** repo greps; **[AEKB E1, E2, E12]**; **[Primary Doc P5]** (EF Core lists schema-per-tenant as *"Not supported"* natively).
- **Candidates:** (1) pool; (2) schema/tenant; (3) DB/tenant; (4) hybrid.
- **Comparison:** see [isolation doc §2](MULTI_TENANT_ISOLATION_ARCHITECTURE.md).
- **Recommendation:** **Pool default hardened with RLS + optional silo tier (DB/tenant) behind a routing abstraction; reject schema-per-tenant; build silo only on approved customer demand.**
- **Why TaskTune:** matches existing code and density; hybrid is optionality at small cost; aligns with EF Core support matrix **[P5]**.
- **Cost/ops:** pool: none new; silo: provisioning, migration fan-out, per-DB monitoring/backups (only when sold & owner-approved).
- **Security:** RLS closes F-01; silo gives physical boundary.
- **Tests:** isolation suite (17 Sev-0 families), tier-migration checksum + shadow-read test.
- **Rollback:** `IsolationTier` flag back to pool; RLS policy `STATE = OFF`.

## ESADR-002 Database-enforced isolation and SQL principals
- **Current:** one DB login; no RLS; combined `!IsDeleted && CompanyId` unnamed query filter. **[Repo]**
- **Problem:** a missed filter or `IgnoreQueryFilters()` disables both soft-delete and tenant isolation and leaks data.
- **Evidence:** F-01/F-02; **[AEKB E2, E3]** (Postgres); **[Primary Doc P1–P4, P6, P7]** (`sp_set_session_context`, `@read_only=1`, `sp_reset_connection`, MARS restriction, Trace Flag `11042`, `db_owner` caveat, EF Core 10 named query filters, RLS on all SQL 2022 editions).
- **Candidates:** (a) EF filters only; (b) + named filters + RLS with `SESSION_CONTEXT` + `MultipleActiveResultSets=False`; (c) per-tenant SQL users.
- **Recommendation:** (b) with separate `tasktune_app` / `tasktune_platform` / `tasktune_migrator` principals; `read_only=1` `SqlDbType.Int` session context set via scoped `DbConnectionInterceptor` (plus helper/transaction pinning for manual SQL); policies introduced `OFF → audit → ON` after Prototype P-1..P-6; evaluate TF `11042`. (c) rejected (user-per-tenant sprawl; **[AEKB E3]** cites AWS guidance to prefer runtime variable).
- **Why TaskTune:** 145 `IgnoreQueryFilters` sites mean soft-delete bypasses must be split from tenant bypasses (EF 10 named filters **[P6]**) and platform/system code needs a separate SQL principal. **Cost:** DB work + perf check (≤ provisional +10 % p95). **Security:** defense-in-depth. **Tests:** TI-06, TI-07, TI-08, Prototype P-1..P-6. **Rollback:** policy OFF; revert interceptor.
- **Open risk:** Target SQL build/cloud offering exposure of TF `11042` and exact overhead — verified in ES-2 Prototype P-5 before rollout.

## ESADR-003 Runtime/orchestrator
- **Current:** Docker Compose, single host (no CPU/mem limits on agents/Qdrant/Redis/ClamAV/Caddy). **[Repo]**
- **Problem:** SPOFs, no rolling deploy, volume pinned to host. **Candidates:** Compose host; managed container platform; Kubernetes; VMs+Nomad. **Recommendation:** **managed container platform** (orchestrator-neutral images; ACA used as reference **[Primary Doc P11, P12]** for stateless 3-AZ zone redundancy + distinct Startup/Liveness/Readiness probes); **Kubernetes deferred** with explicit numeric triggers ([infra plan §1](INFRASTRUCTURE_AND_RESOURCE_CAPACITY_PLAN.md)). **Evidence:** repo + **[Assumption / Own]** + **[P11, P12]**; AEKB generic **[Gap]**. **Cost:** managed-platform fees vs ops hours; K8s fixed overhead avoided. **Security:** network policy/private networking parity required. **Tests:** S13/S14. **Rollback:** images portable back to Compose/VMs. **Owner decision D-02.**

## ESADR-004 Vector/RAG isolation
- **Current:** one Qdrant collection (`qdrant/qdrant:v1.13.4`), `companyId`/`collectionId` payload `must` filters (pre-filter). **[Repo]**
- **Problem:** shared failure/index domain; live test skipped; no `is_tenant: true` optimization confirmed.
- **Evidence:** **[AEKB E4, E17]**; **[Primary Doc P9]** (`is_tenant: true` available from v1.11.0 → supported on v1.13.4; Tiered Multitenancy requires **>= v1.16.0**; Qdrant Cloud default cap 1,000 collections; BM25/sparse IDF caveat).
- **Candidates:** payload filter (shared, `is_tenant: true`); Tiered Multitenancy (upgrade to `>= v1.16.0`); per-tenant collection; dedicated cluster.
- **Recommendation:** keep shared collection + **`is_tenant: true`** keyword index + **mandatory server-side `TenantScopedVectorClient`** + SQL revalidation now; evaluate `m: 0, payload_m: 16` in ES-4; define **numeric triggers** to upgrade Qdrant (`>= v1.16.0`) for Tiered Multitenancy or move regulated tenants to dedicated collection/cluster. **Cost:** low now; avoid collection-per-tenant at high counts **[P9]**. **Security:** no post-filtering anywhere; deletion propagation tested (TI-10). **Rollback:** client is an abstraction, routing is config.

## ESADR-005 Asynchronous AI execution and agent trust
- **Current:** synchronous HTTP 60–180 s from controllers; shared service key; 1 replica/agent. **Problem:** thread/connection exhaustion, no backpressure, shared secret. **Evidence:** F-08/F-09; [AEKB E11 outbox, E13 per-tenant budgets, E7 retries]. **Candidates:** (a) keep sync + resilience handlers; (b) **async jobs** (HTTP 202 + status/SSE) on the existing SQL outbox pattern, broker only when SQL queue proves insufficient; (c) full broker (RabbitMQ/Service Bus/SQS) now. **Recommendation:** (b) for report/email/ingestion/long chat; keep short guidance calls sync behind breakers/timeouts; adopt broker only if queue throughput/latency evidence requires. Signed per-request envelope + per-agent keys. **Cost:** moderate code + UI polling/SSE. **Security:** tenant context from envelope; replay protection. **Tests:** suite item 11, S8, crash/retry idempotency tests. **Rollback:** feature flag per endpoint to sync path.

## ESADR-006 Noisy-neighbour and quota architecture
- **Current:** in-process per-instance limiters keyed by user/IP; per-tenant AI gate 12×replicas. **Evidence:** F-06; [AEKB E5]. **Recommendation:** layered: (1) edge/WAF coarse limits; (2) **Redis token bucket per tenant and per user** (atomic Lua) with plan-derived rates; (3) per-tenant concurrency (distributed semaphore/leases) for AI and reports; (4) DB command-timeout classes + per-tenant concurrency on heavy queries; (5) plan quotas (exist) as monthly ceilings; (6) per-tenant circuit breakers; (7) priority classes so interactive work beats reports. Cells/silo for the extreme. **Cost:** Redis ops. **Tests:** S12. **Rollback:** fall back to local limiters (config).

## ESADR-007 Resilience policy
- **Current:** per-call `HttpClient.Timeout`; no retry/breaker libs; EF retry off. **Recommendation:** `Microsoft.Extensions.Http.Resilience` (Polly v8) standard pipeline: total deadline, per-attempt timeout, **retry only idempotent** with full jitter and a retry budget, **per-tenant+provider** breaker, concurrency limiter; propagate `CancellationToken`; EF `EnableRetryOnFailure` with idempotent-safe handling; idempotency keys on mutating retried endpoints. **Evidence:** [AEKB E7]; .NET libraries **[Own/Gap]**. **Tests:** fault injection (provider latency/5xx/429), retry-storm test. **Rollback:** config.

## ESADR-008 Observability stack
OpenTelemetry-first with collector-side redaction; Prometheus-compatible metrics; SLO burn-rate alerts; tenant-safe labelling rules. **Evidence:** [AEKB E8, E18], F-05. Hosted vs self-hosted = D-09. **Rollback:** exporters configurable; SDK overhead measured (≤ provisional 3 % CPU).

## ESADR-009 Migrations and releases
Expand-contract, N-1 compatibility, migrator principal, separate pipeline step, canary + feature flags, digest-pinned images. **Evidence:** [AEKB E6]. **Cost:** slower contract steps. **Rollback:** app digest rollback is always safe because schema is N-1 compatible.

## ESADR-010 Redis topology and caching
Split **cache** (LRU) from **state** (noeviction + persistence), `TenantKey` factory, per-use failure policy, cache only measured hot spots (entitlements/permissions), single-flight. **Evidence:** [AEKB E14], F-11, F-15. **Cost:** second Redis instance/keyspace. **Tests:** suite item 9, Redis-down drills. **Rollback:** disable cache flag (SQL fallback).

## ESADR-011 File storage
Object storage mandatory in production (R2 already supported); tenant prefix + SQL ownership check; short-lived signed URLs or API streaming; versioning + cross-region copy; remove shared local volume from production. **Evidence:** F-12, [Repo]. **Rollback:** local provider retained for dev only.

## ESADR-012 Database scaling ladder (no premature sharding)
Order D1…D14 per [DB plan](DATABASE_SCALABILITY_AND_PERFORMANCE_PLAN.md); note **SQL Server 2022 edition limits [Primary Doc P7, P8]** (Express = 10 GB / 1.41 GB RAM / no HA / no TDE — dev/test only; Standard Basic AG = no readable secondary; Resource Governor & online rebuilds = Enterprise only). Replicas/reporting store only on evidence; **sharding and CQRS explicitly deferred** with numeric triggers; silo/cell tier is the first answer to a single giant tenant. **Evidence:** **[P7, P8]**; none yet for needing replicas/sharding (no measurements). **Rollback:** each step is reversible migration/config.
