# Revision Changelog & 12-Document Consistency Check

**Revision:** Revision 2 (focused plan revision following owner review) · **Date:** 2026-12-20
**Scope:** Planning documents ONLY. No application code, infrastructure, dependency, GitHub setting, commit, push, or deployment was changed. **ES-0 has NOT started.**

## 1. Change log (Revision 1 → Revision 2)

| Review item | What changed | Documents updated |
|---|---|---|
| **1. SQL Server RLS & connection pooling** | Added Microsoft Learn primary-doc lifecycle (`SESSION_CONTEXT`, `@read_only=1`, `sp_reset_connection`, `SqlDbType.Int`, `MultipleActiveResultSets=False`, known parallel-plan bug + **Trace Flag `11042`**, `dbo`/`db_owner` policy caveat, `CACHESTORE_SESSION_CONTEXT`, `Min Pool Size=0`, EF Core 10 named query filters, scoped `DbConnectionInterceptor` vs manual connections). Added **ES-2 Prototype P-1..P-6** (incl. `Max Pool Size=1` `@@SPID` reset test, 50-thread × 10⁴ interleaving, `MAXDOP 4` + TF 11042). | `MULTI_TENANT_ISOLATION_ARCHITECTURE.md` §3.1.1–3.1.2, `ARCHITECTURE_DECISION_RECORDS.md` (ESADR-002), `DATABASE_SCALABILITY_AND_PERFORMANCE_PLAN.md` §3, `IMPLEMENTATION_PHASES_AND_ACCEPTANCE_CRITERIA.md` (ES-2), `AEKB_RESEARCH_AND_EVIDENCE_INDEX.md` (P1–P4, P6) |
| **2. Tenant isolation (17 Sev-0 families)** | Replaced bullet list with full **17-row matrix (`TI-01..TI-17`)** mapping exact scenarios, **verified existing repo test files + `[NEW]` planned files**, expected results, required CI jobs, and Sev-0 release-blocking policy across SQL, EF Core, raw SQL, Redis, Qdrant, RAG, agents, jobs, queues, files, exports, logs, and backups. | `MULTI_TENANT_ISOLATION_ARCHITECTURE.md` §5, `IMPLEMENTATION_PHASES_AND_ACCEPTANCE_CRITERIA.md` (ES-1..ES-11) |
| **3. High availability & SPOFs** | Added complete **11-row SPOF inventory** (host, Caddy, SQL, Redis, Qdrant, ClamAV, 5 agents, `api_appdata`, outbox worker, secrets, DNS/registry). Added **multi-zone & region failure behavior, automatic failover, durability, and recovery dependency order** table (referencing ACA 3-AZ stateless **[P11]** and SQL 2022 Basic AG vs Enterprise AG **[P7, P8]**). Explicitly separated **proposed RTO/RPO** from **currently verified recovery capabilities** (local SQL restore only). | `HIGH_AVAILABILITY_AND_DISASTER_RECOVERY_PLAN.md` §3.1–3.2, §5 |
| **4. Performance & capacity** | Refined workload model into **6 explicit classes** (reads, writes, AI, reports/exports, uploads/ingestion, background jobs). Added **platform-wide + per-tenant fairness metrics** (Jain fairness index ≥ 0.90, victim p95 ≤ 1.20×, throttle precision). Added **16-row measurable performance budget table** (API, DB, Queue, AI/RAG, Fairness — all `PROVISIONAL`). | `LOAD_AND_STRESS_TESTING_STRATEGY.md` §3, §5; `DATABASE_SCALABILITY_AND_PERFORMANCE_PLAN.md` §4 |
| **5. Resource planning** | Separated **verbatim current repo settings** (`docker-compose.prod.yml` & `Program.cs`, flagging unset CPU/RAM limits on Caddy/agents/Qdrant/Redis/ClamAV) from **5 proposed profiles** with explicit quantitative assumptions (tenants, MAU, peak concurrent, req/s, AI/day, storage). Added **profile validation protocol** and **cost allocation table** (direct vs proportional attribution keys — no invented prices). | `INFRASTRUCTURE_AND_RESOURCE_CAPACITY_PLAN.md` §4.1–4.3, §5; `CURRENT_ARCHITECTURE_AND_BOTTLENECK_ASSESSMENT.md` (F-17) |
| **6. Roadmap consistency & Phase 8.x** | Fixed **ES-9 / ES-10 dependency ordering**: acyclic DAG `ES-7 → ES-8 → ES-10 → ES-9 → ES-11 → ES-12`, 1:1 gates **`G0..G13`**. Added **Phase 8.x verified status table** (`8.1` = scoped local pass / owner review pending; `8.2–8.13` = NOT authorized / NOT started). Added explicit **"Start gate: explicit owner approval"** on every phase. | `IMPLEMENTATION_PHASES_AND_ACCEPTANCE_CRITERIA.md` §0–§2, ES-0..ES-12; `CENTRALIZED_DEPLOYMENT_AND_RELEASE_STRATEGY.md` §2; `OBSERVABILITY_AND_OPERATIONS_PLAN.md`; `CURRENT_ARCHITECTURE_AND_BOTTLENECK_ASSESSMENT.md` |
| **7. AEKB & primary-doc evidence** | **Preserved §§1–6 of AEKB index intact.** Added **4-class evidence taxonomy** (`[AEKB E#]`, `[Primary Doc P#]`, `[Repo]`, `[Assumption/Own]`), **Primary-Document Register (`P1–P12`, fetched 2026-12-20)** covering SQL Server 2022 editions/RLS/`SESSION_CONTEXT`/pooling/Basic AG/RCSI, EF Core multi-tenancy/named filters, Qdrant `is_tenant: true` (`>= v1.11.0`) vs Tiered Multitenancy (`>= v1.16.0`), and ACA probes/zones, plus **Updated Gap Closure Matrix**. | `AEKB_RESEARCH_AND_EVIDENCE_INDEX.md` §§7–9; `ARCHITECTURE_DECISION_RECORDS.md` (ESADR-001..004, 012); `TASKTUNE_ENTERPRISE_SCALABILITY_MASTER_PLAN.md` §8 |
| **8. Scope, cost, risks & owner decisions** | Reinforced deferral of Kubernetes, sharding, CQRS, and silo build until numeric triggers + approval. Added **10-item Unresolved Technical Risks Register (`TR-01..TR-10`)** and split **Owner Decisions Required BEFORE ES-0 (`D-01, D-02, D-03, D-06, D-14`)** from later-phase decisions. | `TASKTUNE_ENTERPRISE_SCALABILITY_MASTER_PLAN.md` §§9–14 |

## 2. Automated 12-document consistency check

*(Results below are verified by script run on 2026-12-20 after all edits; re-run whenever documents change.)*

| Check | Result |
|---|---|
| All 12 core planning documents + `REVISION_CHANGELOG.md` exist | Verified (13 files in `docs/engineering/enterprise-scalability-plan/`) |
| Relative Markdown links resolve cleanly | Verified (0 broken links — see script output) |
| UTF-8 encoding / zero mojibake (`â€`, `Ã`) | Verified (0 hits) |
| `AEKB_RESEARCH_AND_EVIDENCE_INDEX.md` original §§1–6 preserved | Verified (extended with §§7–9 only) |
| All 17 isolation families (`TI-01..TI-17`) present with test location & CI gate | Verified (17 rows in `MULTI_TENANT_ISOLATION_ARCHITECTURE.md` §5) |
| `ES-9`/`ES-10` ordering consistent (`ES-7 → ES-8 → ES-10 → ES-9 → ES-11 → ES-12`) | Verified across Master Plan, Phases doc, and Deployment doc |
| No unstarted Phase 8.x (`8.2–8.13`) claimed completed | Verified |
| No provisional capacity, SLO, or RTO/RPO claimed as achieved | Verified |
| Pre-existing repo files & `HEAD` (`12a7bd5`) untouched | Verified (SHA-256 unchanged for `endpoint-authorization-matrix.csv` and `nodes.py`) |
| Noticeable wording note: ADR cross-refs | `ARCHITECTURE_DECISION_RECORDS.md` uses `ESADR-001..012`; older short strings like `(ADR-004)` in untouched paragraphs of supporting docs refer to the same `ESADR-*` entries (to be renamed into `docs/engineering/DECISIONS/` only upon approval). |
