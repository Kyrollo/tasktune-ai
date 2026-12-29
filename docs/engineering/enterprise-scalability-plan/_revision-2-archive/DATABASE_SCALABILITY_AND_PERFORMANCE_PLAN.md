# Database Scalability and Performance Plan

**Status:** PLANNING ONLY · Parent: [Master Plan](TASKTUNE_ENTERPRISE_SCALABILITY_MASTER_PLAN.md)
Tags: **[Repo]**, **[Own]**, **[AEKB E#]**, **[Gap]**. 

> [!NOTE]
> **Evidence status (Revision 2):** AEKB V3_7 has no SQL Server evidence (`out_of_scope`; only PostgreSQL docs). Official Microsoft Learn primary documentation was fetched in Revision 2 (**[Primary Doc P1–P4, P7, P8, P10]** in [evidence index §8](AEKB_RESEARCH_AND_EVIDENCE_INDEX.md)) to verify edition limits, RLS, `SESSION_CONTEXT`, pooling, Basic AG, and RCSI. Runtime behavior, query plans, and performance numbers remain **unmeasured** until ES-2/ES-3/ES-8.

## 1. Current-state facts [Repo]

| Item | Fact |
|---|---|
| Engine | SQL Server (tests on 2022 RTM-CU28 container and local SQLEXPRESS 2025); **production edition/topology undefined** |
| Access | EF Core 10; non-pooled `AddDbContext`; `CommandTimeout(30)`; `MaxBatchSize(64)`; EF retry off by default (`Database:EnableEfRetryingStrategy`); ADO pool `MaxPoolSize` forced ≥ 200 per API process (`Program.cs:92`); 4 replicas → up to **800** pooled connections + outbox/workers |
| Schema | 43 `DbSet`s; 22 numbered migrations (48 `CREATE TABLE`, 63 index statements); `CompanyId` pervasive |
| Query patterns | 165 `AsNoTracking`, 82 `Include(` in 22 files, 10 raw-SQL files, outbox claim with `UPDLOCK, READPAST` |
| Isolation level | Not configured in code (SQL Server default READ COMMITTED, lock-based unless RCSI is enabled on the database) **[Assumption]** |
| Workloads | OLTP (tasks/projects/HR/attendance/payroll), reports (agent 4, up to 180 s), AI usage metering/quota reservation, RAG fallback scoring in SQL, outbox |
| Measurements | **None** (no Query Store export, no DMV capture, no slow-query log in the inspected evidence) |

### 1.1 Verified SQL Server 2022 edition capability matrix **[Primary Doc P7, P8]**

*(Applies to self-hosted / VM SQL Server 2022. Managed offerings such as Azure SQL Database have separate tier rules to verify if chosen in D-02.)*

| Capability | Express | Standard | Enterprise | Impact on TaskTune plan |
|---|---|---|---|---|
| Row-Level Security (RLS) | Yes | Yes | Yes | Available on **all** editions (ES-2) |
| Query Store (on by default + hints) | Yes | Yes | Yes | Available on **all** editions (ES-3 baseline) |
| Query Store on readable secondaries | No | No | Yes | Enterprise only |
| Table/index partitioning & data compression | Yes | Yes | Yes | Available on **all** editions |
| TDE, Backup compression, ADR | No | Yes | Yes | **Express lacks TDE & backup compression — unsuitable for production SaaS** |
| Resource Governor | No | No | Yes | Per-tenant DB CPU/IO caps require Enterprise or managed tier |
| Online / resumable index rebuilds | No | No | Yes | Standard requires maintenance-safe windows or short ops |
| High Availability (AG) | None | **Basic AG** (1 DB, 2 replicas, **no readable secondary**) | Full AG (multi-DB, readable secondaries, auto read-write routing) | Standard **cannot** offload reports to an AG secondary **[P8]** |
| Max DB size | **10 GB** | 524 PB | 524 PB | **Express hard-caps growth at 10 GB** |
| Max buffer pool memory | **1,410 MB** | **128 GB** | OS max | Express severely caps working-set cache |
| Max compute | 1 socket / 4 cores | 4 sockets / 24 cores | OS max | Express is dev/test only |

## 2. Technique register (evidence-based, no speculative sharding)

For each: *problem · does TaskTune have it today? · evidence required · expected benefit · trade-offs · complexity · validation.*

| # | Technique | Problem addressed | Present in TaskTune? | Evidence required to proceed | Benefit | Trade-off | Complexity | Validation |
|---|---|---|---|---|---|---|---|---|
| D1 | **Enable Query Store + baseline capture** | Unknown top queries | Unknown | none (do first, cheap) | Data for every later decision | small storage/CPU overhead | Low | 7-day capture, top-20 by duration/CPU/reads |
| D2 | **Index optimisation** (tenant-leading composites, covering for hot list queries, drop unused) | Scans on large tables, wasted writes | Unknown; 63 index statements, no usage stats | Query Store plans + `sys.dm_db_index_usage_stats` / missing-index DMVs over a representative window | Lower reads/latency | write amplification, storage | Low–Med | before/after plans and logical reads on replay |
| D3 | **Index/statistics maintenance** (reorganise/rebuild by fragmentation & size threshold, stats updates, off-peak, resumable/online where edition allows) | Fragmentation, stale stats | Unknown; no job exists | `sys.dm_db_index_physical_stats` on tables > N pages | stable plans | maintenance windows; ONLINE rebuild is edition-dependent **[Gap]** | Low | maintenance job run log + plan regression test |
| D4 | **N+1 / Cartesian-include elimination** | 82 `Include(` sites; possible N+1 | Unknown | EF `ILogger` SQL counts per endpoint under test (`requests × queries`), `AsSplitQuery` where needed | fewer round trips | code churn | Med | per-endpoint query-count budget test in CI |
| D5 | **RCSI (READ_COMMITTED_SNAPSHOT)** | Reader/writer blocking, deadlocks between reports and OLTP | Hypothesis only | lock-wait stats / deadlock graph (`system_health` XEvents) showing reader–writer contention | readers stop blocking writers | tempdb/version-store growth; `SNAPSHOT` semantics change; test all code paths | Low config, Med validation | deadlock count + p95 under mixed workload before/after |
| D6 | **Connection budgeting & pooling** | 4×200 pool ceiling vs SQL Server worker threads; pool exhaustion | Likely at scale | `sys.dm_exec_sessions`, `dm_os_wait_stats` (THREADPOOL), ADO.NET pool counters | predictable saturation; fail fast | lower pool size can queue requests | Low | stress test shows queueing/timeouts instead of server collapse |
| D7 | **Per-request/per-tenant statement limits** | One tenant's runaway query | Not present (30 s global) | slow-query evidence per tenant | bounded blast radius | may reject legitimate heavy reports | Low | injected slow query test; only that tenant impacted |
| D8 | **Transaction shortening, lock hygiene** | Long transactions, lock chains | Unknown | `dm_tran_active_transactions`, blocked-process report | fewer timeouts | refactoring | Med | max transaction duration SLO |
| D9 | **Application caching (Redis) for hot read-mostly data** (entitlements, permissions, plan limits, reference data) | Repeated identical reads | Probable for entitlements/permissions per request **[Own]** | per-query call frequency from D1/D4 | CPU/IO relief, latency | invalidation bugs, tenant-key risk | Med | hit ratio ≥ target (provisional ≥ 90 % on cached keys), stale-read tests, isolation tests. [AEKB E14]: measure hit ratio first, single-flight |
| D10 | **Read replica / Always On readable secondary / read-scale-out** for reports | Reporting competes with OLTP | Hypothesis (H5) | CPU/IO split between reports and OLTP in mixed test; edition supports it **[Gap]** | isolates reports | replica lag, cost, license edition | High | lag SLO, report freshness label |
| D11 | **Separate reporting store** (snapshot tables / columnstore / warehouse) | Large aggregate reports | Not yet | report duration > budget on production-size data | fast analytics | ETL, staleness | High | report p95 under budget |
| D12 | **Async writes / queueing** for non-critical writes (audit batches, usage events) | Write spikes | Partially (usage events are batched in-request) | write contention evidence | smoother p99 | eventual consistency | Med | loss-free under crash (outbox, [AEKB E11]) |
| D13 | **Partitioning / archiving** (audit logs, attendance, usage events, outbox, notifications) | Table/index growth, maintenance time | Not yet, tables likely to grow fastest: audit, usage events, attendance, outbox | size growth projection per table (measured monthly) | cheaper maintenance, fast purge | partition-key choice, edition features **[Gap]** | Med–High | purge/switch rehearsal; plan stability |
| D14 | **Data retention policy** | Unbounded growth, GDPR | Retention doc exists (`docs/security/privacy-and-data-retention.md`) but enforcement jobs not verified | policy + legal decision | stable size | deletion risk | Med | tenant-scoped purge tests, restore after purge |
| D15 | **CQRS / separate read model** | Read model divergence | **No** | only if D10/D11 insufficient | — | high complexity | High | **Not recommended now** |
| D16 | **Sharding (multi-instance horizontal)** | Single-instance write ceiling | **No evidence** | measured sustained saturation after D1–D13 on largest feasible instance, with growth forecast | linear scale | cross-tenant ops, routing | Very High | **Not recommended; silo/cell tier covers the large-tenant case first** |
| D17 | **Sequence/identity & hot-page contention** | Insert hot spots | Unknown | `PAGELATCH` waits | — | — | Low | wait stats |

**Order of operations:** D1 → D6 → D2/D3/D4 → D7/D8 → D5 → D9 → D13/D14 → (only if proven) D10/D11 → never D15/D16 without measured justification.

## 3. SQL Server tenant-aware design notes **[Primary Doc P1–P4, P7, P10 + Own]**

- **RLS performance & known bug:** inline TVF predicate on `CompanyId` is sargable when `CompanyId` leads an index; verify with plans (RLS adds a predicate, not a join). Predicates must not call scalar UDFs or perform type conversions (`CompanyId` passed as `SqlDbType.Int`, not string) **[P1, P4]**. Evaluate **Trace Flag `11042`** on target SQL 2022/2025 build to mitigate the documented parallel-plan `SESSION_CONTEXT` AV/wrong-results issue after session reset **[P2]**. Enforce `MultipleActiveResultSets=False` **[P2]**.
- **Pooling:** follow Microsoft guidance to keep `Min Pool Size=0` unless measured cold-start justifies retained sessions **[P3]**, and calculate `instances × MaxPoolSize × pool_keys` against the DB connection ceiling.
- **RCSI:** `READ_COMMITTED_SNAPSHOT` executes read-committed transactions using row versioning in `tempdb` (readers stop blocking writers; `READ UNCOMMITTED` ignored at session level when ON) **[P10]** — validate `tempdb` sizing and concurrency assumptions (especially quota reservation & seat capacity updates) before enabling.
- **Index convention:** `IX_<Table>_Company_<cols>` with `CompanyId` first; unique constraints become `(CompanyId, <natural key>)` rather than global (also prevents cross-tenant uniqueness side-channels).
- **Large-tenant skew:** parameter-sniffing risk when one `CompanyId` has 100× more rows → use Query Store plan forcing, `OPTION (RECOMPILE)` selectively, or `OPTIMIZE FOR UNKNOWN`; measured, not blanket.
- **Statement timeouts / governors:** SQL Server has no per-tenant `statement_timeout`; use EF `CommandTimeout` per operation class (interactive 5–10 s, reports 60–120 s, bulk jobs separate) plus Resource Governor workload groups **only on Enterprise edition** **[P7]**. **[AEKB E5/E16]** describe the Postgres analogue (per-tier pools, `statement_timeout`).
- **Optimistic concurrency:** add `rowversion` to contended entities (task updates) rather than long pessimistic locks.
- **Outbox/queue tables:** keep narrow, filtered index on `(Status, NextAttemptAt)`; purge dead-lettered after retention.

## 4. Performance targets and acceptance criteria (PROVISIONAL — replaced by measured baselines in ES-3/ES-8)

| Metric | Provisional budget (NOT verified) | Verified baseline | How measured | Gate |
|---|---|---|---|---|
| p95 DB time per interactive API request | ≤ 50 ms | TBD (unmeasured) | Query Store + API trace spans | ES-3 exit |
| p99 single-statement duration (OLTP) | ≤ 250 ms | TBD (unmeasured) | Query Store | ES-3 |
| Blocked-process / deadlocks | 0 deadlocks per 1M requests in soak; blocked > 5 s = 0 | TBD (unmeasured) | XEvents (`system_health`) | ES-8 |
| Pool utilisation | alert ≥ 70 %, hard fail < 95 % at designed load | TBD (unmeasured) | ADO.NET `SqlClient` counters | ES-8 |
| Max transaction duration (interactive) | ≤ 2 s | TBD (unmeasured) | DMV sampling | ES-3 |
| Index fragmentation (>1000 pages) | < 30 % (post-maintenance) | TBD (unmeasured) | `sys.dm_db_index_physical_stats` | ES-3 |
| Query count per endpoint | per-endpoint budget (set from baseline), regressions fail CI | TBD (unmeasured) | EF logging test | ES-3 |
| RLS + TF 11042 overhead | ≤ 10 % p95 regression vs baseline on top-20 queries | TBD (unmeasured) | A/B on replay (Prototype P-5) | ES-2 exit |
| `CACHESTORE_SESSION_CONTEXT` memory | bounded / zero monotonic growth | TBD (unmeasured) | `sys.dm_os_memory_cache_counters` **[P1]** | ES-8 soak |
| Storage growth | forecast with ≥ 6 months headroom (and < 80 % edition cap) | TBD (unmeasured) | monthly capacity report | ES-8 |
| Restore | see DR plan RTO/RPO | **Unverified off-host/PITR** | restore drill | ES-9 |

All numbers are starting **hypotheses**; ES-3 turns them into measured baselines + owner-approved SLOs. A number cannot be reported as "achieved" without a linked run ID.

## 5. Plan of work (maps to phases)

1. **ES-3a Baseline:** enable Query Store (non-prod copy first), capture workload from the integration/load runs, collect wait stats, index usage, table sizes. *Output:* `db-baseline-<run>/` (top queries, plans, waits, sizes).
2. **ES-3b Fixes by evidence:** D2/D3/D4/D6/D7/D8; each change = migration script (expand-contract if schema) + before/after evidence.
3. **ES-3c Concurrency:** D5 decision via deadlock/lock evidence; transaction audit.
4. **ES-3d Growth:** D13/D14 sized from measured growth; design archive/purge jobs, **tenant-scoped**.
5. **ES-3e Scale-out options memo:** D10/D11 only if the mixed-workload test shows report interference; D16 explicitly deferred with the numeric trigger: *sustained primary CPU > 70 % or log-write waits dominant at the largest feasible instance after D1–D13, with ≥ 12-month forecast beyond capacity*.
6. **Silo readiness (ES-2/ES-3):** migration scripts parameterised by connection so the same scripts run on a silo DB; `ITenantDataSource` abstraction.

## 6. Rollback

Every DB change ships as an idempotent migration plus a documented reverse (drop index, disable RCSI via `ALTER DATABASE`, disable security policy `WITH (STATE = OFF)`), validated on a restore of a recent backup. Index changes are online-capable where edition permits; otherwise executed in a window. RLS is introduced in **`STATE = OFF` → shadow audit → `ON`** order so it can be disabled instantly without redeploy (and RLS-off in production is a Sev-1 alert once enabled).

## 7. External access required

A production-like SQL Server (same edition/version) with Query Store enabled and representative data volume; DBA decision on edition/HA; staging restore target; Microsoft primary documentation access for validation.
