# AEKB Research and Evidence Index

**Status:** PLANNING ONLY · Prepared 2026-12-20 · Part of the [Enterprise Scalability Master Plan](TASKTUNE_ENTERPRISE_SCALABILITY_MASTER_PLAN.md)

## 1. AEKB installation and version (verified, not assumed)

| Item | Observed value | How verified |
|---|---|---|
| Installation | `E:\AEKB Skill` (MCP server `aekb`; skill `aekb-engineering`) | directory listing, MCP calls |
| Active index | **V3_7**, `IDX-20261210-V3_7-CANDIDATE`, previous V3_6 | `aekb_health` → `status: healthy`, `degraded: false`; `data/indexes/ACTIVE_INDEX.json` |
| Retrieval modes | hybrid (FTS + dense `BAAI/bge-small-en-v1.5`, 384-d); reranker **disabled** | `aekb_health`, `MANIFEST_V3_7.json` |
| Packs installed | `aekb-core-v1`, `aekb-standard-v1`, `aekb-full-v1` (all 1.0.0) | `aekb_health` |
| Corpus | 334,597 passages (332,970 eligible, 1,627 quarantined) | `MANIFEST_V3_7.json` |
| Page provenance | Populated for only 29,690 of 334,597 rows → **no page numbers are cited in this plan**; `passage_id` + section path are used instead | manifest; every retrieved item had `page_verified=False` |
| Promotion record | "Owner approved promotion after reported 6/6 gate pass"; `evidence_path` is **empty** | `ACTIVE_INDEX.json` |

> [!NOTE]
> The index id contains the word `CANDIDATE`, and the promotion record carries no evidence path. I could verify that V3_7 is the *active, healthy* index and that the owner's promotion is recorded. I could **not** independently verify the underlying "6/6 gate pass". This plan treats V3_7 as the active index, not as independently re-certified.

## 2. Method

1. `aekb_health` to confirm runtime readiness.
2. 22 `aekb_search_evidence` queries (hybrid, `top_k` 3–5) across the required topics.
3. 3 `aekb_check_evidence` calls on the claims that most influenced decisions (all returned `direct`).
4. Retrieved text was treated as quoted reference material only.
5. Where a claim rests on AEKB it is tagged **[AEKB E#]** in the other documents; claims without a tag are **[Own analysis]** (derived from the repository inspection) or **[Gap]**.

## 3. Evidence register

All passages come from `CAT-ASSET-034-F85BCD19` ("The Engineering Handbook", upstream `handbook-academy/engineering-handbook`) unless a different source is shown. This single secondary source dominates the evidence; see §5.

| ID | Passage ID | Topic | Bundle | Support | Influenced |
|---|---|---|---|---|---|
| E1 | `…::chunk_136540` | Silo / Pool / Bridge definitions, cost 10–100× for silo; schema-per-tenant catalog-bloat limit (Postgres) | EB-E9A454134F39 | direct | ADR-001 |
| E2 | `…::chunk_138060` | Pool + RLS (`FORCE ROW LEVEL SECURITY`), bridge, silo; "mature platform runs all three" | EB-E90938426C86 | direct | ADR-001, ADR-002 |
| E3 | `…::chunk_136541` | RLS as defense-in-depth; app still filters for index use; **connection-pooler session-variable leak trap** | EB-E90938426C86 | direct (`aekb_check_evidence`: direct) | ADR-002, ES-2 tests |
| E4 | `…::chunk_132293` | Post-filtering vector results is "security theater"; isolate **before** the search | EB-4600BFD76B69 | direct (`check`: direct) | ADR-004, ES-4 |
| E5 | `…::chunk_136542`, `…::chunk_138061` | Layered noisy-neighbor defense: per-tenant token bucket → quota → compute isolation → per-tenant pool caps; statement timeouts; governor limits; cells | EB-4E2842DBD77C | direct | ADR-006, ES-5 |
| E6 | `…::chunk_136683`, `…::chunk_136689` | Expand-contract in three rollback-safe deploys, N-1 compatibility; canary with SLI-gated promotion; flag flip rollback faster than redeploy | EB-8AE1D94CB99E | direct (`check`: direct) | ADR-009, ES-10 |
| E7 | `IMPL-10-RELIABILITY-CIRCUIT-BREAKER-RATE-LIMITER::chunk_15371`, `chunk_15368`; `…::chunk_136614` | Retry only idempotent calls; full-jitter backoff; bound retry budgets; **isolate circuit breakers per tenant/downstream**; composite-availability math | EB-74D1361E0438 | direct | ADR-007, ES-5 |
| E8 | `…::chunk_136602`, `…::chunk_138321` | Multi-window, multi-burn-rate SLO alerting; naive threshold alerts page without SLO danger | EB-5F474662FA4F | direct | ADR-008, ES-6 |
| E9 | `…::chunk_136519`; `V35-MICROSOFT-CODE-WITH-ENGI::chunk_355478`; `V35-GITLAB-ENGINEERING-LEADE::chunk_345733` | RTO/RPO definitions; backup/restore + PITR testing practice | EB-08F2912CBEA7, EB-114A19434958 | direct (generic) | ES-9, HA/DR plan |
| E10 | `…::chunk_136741`, `…::chunk_136745`, `…::chunk_136747` | Liveness restarts, readiness drains; **do not hit DB in liveness; keep external checks shallow; a Redis blip must not take every instance out** | EB-B4D39D939D04 | direct | Finding F-07, ES-5 |
| E11 | `…::chunk_136081`, `…::chunk_136252`; `DOC-DOC-CORP-04::chunk_320364` | Transactional outbox, at-least-once delivery | EB-17BCF0C8F2CD | direct | ADR-005 (async AI jobs) |
| E12 | `…::chunk_138068`, `…::chunk_136545` | Pool→silo migration: dual-write, backfill, checksum verify, shadow-read cutover; crypto-shredding for erasure | EB-CD58FE969886 | direct | Tier migration §6 of isolation doc |
| E13 | `…::chunk_132552`, `…::chunk_137937` | Per-tenant AI budgets at the gateway; Redis Lua token bucket in USD cents with reserve/settle | EB-356F361A05E6 | direct | ADR-005, ES-5 |
| E14 | `…::chunk_135710`, `…::chunk_137910`, `…::chunk_133194` | Cache stampede, singleflight, measure hit ratio first | EB-B50D45F52E41 | direct | ADR-010 (cache) |
| E15 | `V35-MICROSOFT-CODE-WITH-ENGI::chunk_354510`, `…::chunk_354515`, `…::chunk_354483` | Load-test planning; soak/endurance as follow-on | EB-6DF4A2381A81, EB-A9494AAF350D | direct (generic) | Load strategy |
| E16 | `…::chunk_138061` (per-tier PgBouncer pools, `statement_timeout`) | Tiered connection pools, per-tenant statement timeouts | EB-4E2842DBD77C | direct (Postgres-flavoured) | DB plan (adapted, see gaps) |
| E17 | `…::chunk_137909`, `…::chunk_137780` | RAG/semantic-cache tenancy levels: shared index + payload filter vs per-tenant collection vs dedicated cluster | EB-B2681FC64143 | direct | ADR-004 |
| E18 | `BOOK-OPENTELEMETRY-SPECIFICATION::chunk_4029` (+ others) | OTel logging/OTLP spec | EB-FBB88D68A12A | direct (spec only) | ADR-008 |

## 4. How AEKB changed the plan (material influence, not decoration)

| # | Without AEKB I would have… | AEKB evidence | Resulting decision |
|---|---|---|---|
| 1 | Treated EF query filters as the isolation boundary (what the repo does today). | E3: the dominant multi-tenant bug is a missing filter; the DB should make it return zero rows. | ES-2 adds SQL Server RLS as a second, independent enforcement layer and makes "RLS-off" a release blocker. |
| 2 | Debated schema-per-tenant as a mid-point. | E1: bridge has a hard catalog limit (Postgres figure) and heavy per-tenant migration cost. | Schema-per-tenant is **rejected**; the plan is *pool + optional silo* (see Own-analysis caveat for SQL Server). |
| 3 | Accepted a single Qdrant collection with a payload filter as "good enough". | E4/E17: isolate before search; structural isolation preferred where authorization is complex. | Payload filter is retained as the *baseline* (it is a pre-filter inside Qdrant, not a post-filter), but ES-4 adds a mandatory server-side tenant guard, a negative-test suite, and a decision gate for per-tenant collections/shards for large tenants. |
| 4 | Put circuit breakers globally. | E7: isolate breakers per tenant/downstream; bound retry budgets. | ES-5 specifies per-tenant+per-provider breakers and a retry budget. |
| 5 | Left `ready` coupled to ClamAV and called it done. | E10: external/deep checks at the LB turn every dependency into a hard dependency. | Finding F-07; ES-5 splits readiness into *traffic-gating* vs *degradation-reporting* checks. |
| 6 | Used simple threshold alerts (the repo's current `alerts.yml`). | E8: naive thresholds cause pages without SLO risk. | Multi-window burn-rate alerts replace them (ES-6). |
| 7 | Rolled AI in-process (current design). | E11/E13: outbox + reserve/settle token budget at a gateway. | AI jobs become queue-backed with Redis token-bucket budgets (ES-5); existing SQL quota reservation is kept as the system of record. |
| 8 | Planned migrations as one-step scripts. | E6: three deploys, N-1 compatibility. | Expand-contract is mandatory for every migration after ES-10. |

## 5. Evidence quality and gaps (explicit)

| Gap | Evidence | Consequence |
|---|---|---|
| **SQL Server specifics** (RCSI, deadlock graphs, Query Store, index maintenance, `SESSION_CONTEXT` RLS, Always On) | Query returned `support_state: out_of_scope` (EB-45C7E8867A01); results were PostgreSQL 17 docs only. | All SQL Server-specific recommendations are **[Own analysis]** and must be validated against Microsoft primary documentation (via `firecrawl`/`context7`) before ES-2/ES-3 implementation. RLS design is adapted from Postgres evidence E2/E3. |
| **EF Core global query filters / multi-tenancy** | `insufficient` (EB-3CCDF9B54A2C). | EF Core guidance is **[Own analysis]** + repository evidence. |
| **Kubernetes vs simpler runtime decision rule** | Passages are generic Kubernetes concept docs (EB-39DC4CD033CB), no decision criteria. | Orchestrator recommendation is **[Own analysis]** (ADR-003) plus the owner's still-undecided orchestrator (DECISIONS_REQUIRED.md). |
| **Qdrant-specific operations** (shard keys, snapshots, HA) | Only generic vector-DB passages (EB-B2681FC64143). | Qdrant HA/multitenancy specifics must be confirmed with Qdrant primary docs in ES-4. |
| **k6 specifics** | Generic load-test planning only (EB-A9494AAF350D). | k6 scenario design is **[Own analysis]**; tool choice must be re-validated against k6 docs. |
| **ASP.NET Core / .NET health, shutdown, rate limiter** | Not retrieved. | .NET specifics are **[Own analysis]**. |
| **Source concentration** | Most cited passages come from one handbook (not counted precisely); the others are Microsoft/GitLab/SRE texts. Several numbers in the handbook (e.g. "10–100×", "~80 %") are secondary claims. | No AEKB number is used as a TaskTune target. Numeric targets are provisional and measured in ES-8. |
| **Page provenance** | `page_verified=False` on all retrieved items. | No page numbers cited. |

## 6. Reproduction

Queries used (all `mode=hybrid`): multi-tenant isolation models; RLS tenant isolation; connection pooling/exhaustion; circuit breaker/bulkhead/jitter/idempotency; SLO burn-rate; backup/restore/RTO/RPO/PITR; expand-contract/canary; outbox/queue; vector multi-tenant pre-filter; noisy neighbor/quotas; cache invalidation/stampede; load/stress/spike/soak; OpenTelemetry; Kubernetes vs simpler; SQL Server deadlock/RCSI; LLM rate limit/cost; restore verification; graceful shutdown/readiness; tenant export/deletion/cells; EF Core query filters; Qdrant multitenancy; k6.
The same retrieval can be repeated through `aekb_search_evidence` or `python ./scripts/query_aekb.py search "<query>" --top-k 6` in `E:\AEKB Skill`.

---

## 7. Evidence classification legend (Revision 2)

Every material statement across the 12 planning documents is classified into one of four mutually exclusive categories so reviewers can distinguish proven facts from judgments:

| Tag | Meaning | Authority level |
|---|---|---|
| **[AEKB E#]** | Passage retrieved from AEKB V3_7 (`IDX-20261210-V3_7-CANDIDATE`, see §§1–3 above) | Supporting engineering literature (mostly secondary handbook; no verified page numbers) |
| **[Primary Doc P#]** | Official vendor documentation fetched and verified on 2026-12-20 (§8 below) | Authoritative for platform behavior, syntax, and edition limits |
| **[Repo]** | Direct read-only inspection of `E:\TaskTune\tasktune-ai-remediation` at `12a7bd5` (plus pre-existing working-tree state) | Authoritative for current repository code/config (not runtime behavior) |
| **[Assumption]** / **[Own]** | Engineering judgment, provisional target, workload hypothesis, or sizing estimate | **Not proven**; requires prototype, owner confirmation, or benchmark evidence before commitment |

## 8. Primary-document evidence register (Revision 2 — fetched 2026-12-20)

These official vendor documents were fetched directly during Revision 2 to close critical documentation gaps identified in §5. None substitutes for **runtime prototype or benchmark verification** inside TaskTune.

| ID | Source & URL | Key verified facts | Used in |
|---|---|---|---|
| **P1** | Microsoft Learn — `sp_set_session_context` (Transact-SQL, `sql-server-ver17`, updated 2026-07-21) — `https://learn.microsoft.com/en-us/sql/relational-databases/system-stored-procedures/sp-set-session-context-transact-sql?view=sql-server-ver17` | Applies SQL Server 2016+. `@key` is `sysname` (max 128 B); `@value` is `sql_variant` (max 8,000 B; `NULL` frees memory); total session context limit **1 MB**. `@read_only = 1` prevents changing that key again on the **logical connection**. Only literals/variables allowed. Monitor memory via `sys.dm_os_memory_cache_counters WHERE type = 'CACHESTORE_SESSION_CONTEXT'`. | ESADR-002, Isolation §3.1, Observability §4 |
| **P2** | Microsoft Learn — `SESSION_CONTEXT` (Transact-SQL, `sql-server-ver17`, updated 2026-08-24) — `https://learn.microsoft.com/en-us/sql/t-sql/functions/session-context-transact-sql?view=sql-server-ver17` | Returns `sql_variant` or `NULL`. **MARS restriction:** when multiple MARS batches are active on a connection, values **cannot** be set as `read_only`. **Known issue (Jan 2022, status: Has workaround):** Access Violation (AV) or wrong results possible when `SESSION_CONTEXT` runs inside a **parallel execution plan after session reset for reuse** (SQL Server 2019 CU14+ and later); workaround is **Trace Flag 11042** (startup/global/session) forcing serial evaluation. | ESADR-002, Isolation §3.1, DB Plan §3 |
| **P3** | Microsoft Learn — SQL Server Connection Pooling (`Microsoft.Data.SqlClient`) — `https://learn.microsoft.com/en-us/sql/connect/ado-net/sql-server-connection-pooling` | Pools are local to app process and keyed by exact connection string/config. On reuse, pool resets reusable SQL Server session state (via `sp_reset_connection`) before assigning to another logical connection. **Docs explicitly state:** *"Application code should still set any required session state within its unit of work"* and *"Don't rely on temporary tables or other session state surviving across logical connections."* `Min Pool Size=0` recommended unless cold-start measured. Size pools across *all* instances × pool keys × replicas. Never use `USE <untrusted>` or `sp_setapprole` with ordinary pooling. `ClearPool`/`ClearAllPools` only for credential/config boundaries. | ESADR-002, Isolation §3.1, DB Plan §2 |
| **P4** | Microsoft Learn — Row-Level Security (`sql-server-ver17`) — `https://learn.microsoft.com/en-us/sql/relational-databases/security/row-level-security?view=sql-server-ver17` | `FILTER` predicates silently filter `SELECT/UPDATE/DELETE`; `BLOCK` predicates (`AFTER INSERT`, `AFTER UPDATE`, etc.) reject writes. Setting `@read_only=1` prevents changing `SESSION_CONTEXT` *"until the connection is closed (returned to the connection pool)"*. **Policies apply to `dbo` / `db_owner`**, though `dbo` can alter/drop policies (auditable). Best practice: separate schema for RLS objects; avoid type conversions and recursion in predicates; pair with `DENY UPDATE ON <table>(<tenant_col>)`. Creating/altering policies requires `ALTER ANY SECURITY POLICY`. Side-channel warning for malicious policy managers. | ESADR-002, Isolation §3.1 |
| **P5** | Microsoft Learn — EF Core Multi-tenancy — `https://learn.microsoft.com/en-us/ef/core/miscellaneous/multitenancy` | Lists three models: **Discriminator column** (Global query filter supported), **Database per tenant** (Configuration supported), **Schema per tenant** (**"Not supported"**). Warns against singleton `DbContextFactory` caching per-tenant connection strings (use `Scoped` when connection string varies per tenant). | ESADR-001, Isolation §2 |
| **P6** | Microsoft Learn — EF Core Global Query Filters & Interceptors — `https://learn.microsoft.com/en-us/ef/core/querying/filters` and `https://learn.microsoft.com/en-us/ef/core/logging-events-diagnostics/interceptors` | **EF Core 10 supports named query filters** — `IgnoreQueryFilters(["SoftDeletionFilter"])` disables *only* the named filter without disabling a separate tenant filter. Caution: required navigations with filtered targets generate `INNER JOIN`s that can silently drop parent rows. `IDbConnectionInterceptor` intercepts `ConnectionOpening`/`ConnectionOpened` (async & sync); `ISaveChangesInterceptor` intercepts `SavingChanges`/`SavedChanges`. `DbConnectionInterceptor` and `SaveChangesInterceptor` are **not** singleton-safe if holding scoped tenant state. | ESADR-002, Isolation §3.1, Current Assessment |
| **P7** | Microsoft Learn — SQL Server 2022 Editions and Components (`sql-server-ver16`) — `https://learn.microsoft.com/en-us/sql/sql-server/editions-and-components-of-sql-server-2022?view=sql-server-ver16` | **RLS, Query Store (on by default + hints), Table/index partitioning, Data compression:** ALL editions (incl. Standard & Express). **TDE, Backup compression, ADR:** Enterprise & Standard only. **Resource Governor, Online/resumable index rebuilds, Query Store on secondaries, Full Always On AG (readable secondaries/multi-DB):** **Enterprise ONLY**. **Basic AG:** Standard only (2 replicas, 1 DB, no readable secondary). **Scale limits:** Express = 10 GB max DB, 1,410 MB buffer pool, 4 cores; Standard = 524 PB max DB, 128 GB buffer pool, 24 cores / 4 sockets. | DB Plan §1.1, HA/DR §3–4, ESADR-012 |
| **P8** | Microsoft Learn — Basic Always On Availability Groups (`sql-server-ver17`) — `https://learn.microsoft.com/en-us/sql/database-engine/availability-groups/windows/basic-availability-groups-always-on-availability-groups?view=sql-server-ver17` | Standard edition Basic AG: single database only, limit 2 replicas (primary + inactive secondary), sync or async commit, **no read access on secondary**. Replaces deprecated Database Mirroring. Linux SQL Server 2017+ allows extra configuration-only replica. | DB Plan §1.1, HA/DR §3 |
| **P9** | Qdrant Docs — Multitenancy / Multiple Partitions — `https://qdrant.tech/documentation/guides/multiple-partitions/` | `is_tenant: true` keyword payload index available as of **v1.11.0** (supported on TaskTune's `v1.13.4`). For pure per-tenant queries, set `m: 0` + `payload_m: 16` in HNSW config. Global requests without tenant filter are slower. **BM25 / sparse IDF limitation:** payload-partitioned collections compute IDF differently vs shard-isolated collections. **Tiered Multitenancy** (fallback shard + transparent promotion to dedicated shard) requires **>= v1.16.0** (not in `v1.13.4`). Notes Qdrant Cloud default cap of **1,000 collections/cluster** — avoid collection-per-tenant at high tenant counts. | ESADR-004, Isolation §3.3, ES-4 |
| **P10** | Microsoft Learn — SQL Server `SET TRANSACTION ISOLATION LEVEL` (`sql-server-ver17`) — `https://learn.microsoft.com/en-us/sql/t-sql/statements/set-transaction-isolation-level-transact-sql?view=sql-server-ver17` | `READ_COMMITTED_SNAPSHOT` (RCSI) is a database option executing all transactions under row-versioning read committed semantics (readers do not block writers; `READ UNCOMMITTED` ignored at session level when on; increases `tempdb` version store usage — validate on workload). | DB Plan §2 |
| **P11** | Microsoft Learn — Reliability in Azure Container Apps — `https://learn.microsoft.com/en-us/azure/reliability/reliability-azure-container-apps` | Zone-redundant ACA spreads replicas across 3 AZs with automatic failover; **stateless only** (ephemeral container/replica storage is deleted on shutdown; stateful data requires external storage). Microsoft does not auto-notify on zone outage (monitor via Service Health). | ESADR-003, HA/DR §3.2, Infra §1 |
| **P12** | Microsoft Learn — Health Probes in Azure Container Apps — `https://learn.microsoft.com/en-us/azure/container-apps/health-probes` | Distinct `Startup`, `Liveness`, and `Readiness` probes supported over HTTP(S) (`200..399` healthy) or TCP. Aligns with readiness/liveness split in HA/DR §2. | ESADR-003, HA/DR §2 |

## 9. Updated gap closure status (Revision 2)

| Previous §5 gap | Doc-level status after Revision 2 | Remaining validation required before implementation |
|---|---|---|
| SQL Server RLS / `SESSION_CONTEXT` / pooling / editions / Basic AG / RCSI | **Closed at primary-doc level (P1–P4, P7, P8, P10)** | **Runtime prototype required in ES-2** (verify TF 11042 impact, `sp_reset_connection`, MARS=False, `SqlClient` 7.1.2 behavior, actual production SQL edition) |
| EF Core multi-tenancy / named query filters / interceptors | **Closed at primary-doc level (P5, P6)** | **ES-1/ES-2** test verifying scoped interceptor safety + named filter split + required-navigation `INNER JOIN` audit |
| Qdrant multitenancy (`is_tenant`, sharding, v1.13.4 vs v1.16.0) | **Closed at primary-doc level (P9)** | **ES-4** live container test (incl. auth key, Qdrant snapshot/rebuild, benchmark of `is_tenant` + `payload_m: 16`) |
| Deployment-platform (ACA reference) probes & zone redundancy | **Partially closed at primary-doc level (P11, P12)** — ACA used only as representative managed container platform | **ES-0 / D-02** owner must choose actual cloud provider (Azure/AWS/GCP); re-verify equivalent docs for chosen provider before ES-7 |
| Kubernetes vs simpler runtime decision rule | Still **[Assumption / Own]** (no AEKB rule; vendor-neutral decision) | **D-02** owner decision; revisit only when numeric triggers in Infra §1 are met |
| k6 open-model executors & thresholds | Still **[Gap]** (only generic AEKB E15) | **ES-0** validate against official k6 docs before authoring ES-8 scripts |
| ASP.NET Core / Polly v8 (`Microsoft.Extensions.Http.Resilience`) / OTel SDK | Still **[Gap]** | **ES-0** validate against official .NET 10 / Polly v8 / OTel docs before ES-5/ES-6 |
| SRE Workbook exact multi-window burn-rate factors | Still **[Gap]** (principle in AEKB E8 only) | **ES-0 / ES-6** verify exact tables in Google SRE Workbook before finalizing `alerts.yml` |

---

## 10. Revision 3 — Historical Notice on §§1–9

Sections 1–9 above are **preserved verbatim** from Revisions 1 and 2 for audit continuity (byte-for-byte copy also stored in `_revision-2-archive/AEKB_RESEARCH_AND_EVIDENCE_INDEX.md`). Under Revision 3 (`D-02` Cloudflare-only `$0/month` and `D-03` shared D1), **P1–P12** (SQL Server, EF Core, Qdrant, Azure Container Apps) describe the **superseded** Revision 2 target and remain relevant only when inspecting the **legacy** ASP.NET Core codebase or revisiting a future non-`$0` decision.

## 11. Revision 3 — AEKB V3.7 Edge & Cloudflare Evidence

Query executed `2026-12-21` via `aekb_search_evidence(query="Cloudflare Workers D1 Durable Objects edge multi-tenant", mode="hybrid", top_k=4)`:
- Bundle: **`EB-4A83BEAA27E4`** (`support_state: direct`).

| ID | Passage ID | Source / Section | Key Evidence | Relevance |
|---|---|---|---|---|
| **E19** | `CAT-ASSET-034-F85BCD19::chunk_135938` | *Edge Computing (Cloudflare Workers, Lambda@Edge, Deno Deploy)* | Edge runtimes execute statelessly in hundreds of PoPs; distinguish global stateless compute from single-region/primary data locality. | Informs HA/DR §1 (global edge ≠ multi-region DB HA) |
| **E20** | `CAT-ASSET-034-F85BCD19::chunk_135943` | *Stateful edge with Durable Objects* | Durable Objects break stateless edge limits by providing single-instance, named, strongly consistent state/coordination per entity/tenant. | Supports `CFADR-006` (SQLite DO per tenant for rate limits/counters) |
| **E21** | `CAT-ASSET-034-F85BCD19::chunk_135955` | *References (Cloud Computing without Containers)* | Historical architectural reference for V8-isolate execution model vs container startup overhead. | Context for Workers isolate model |

**AEKB gaps for Revision 3:** AEKB V3.7 does not contain current Cloudflare pricing, Free-plan quotas, Python Workers Pyodide wheel support, D1 `db.batch()` semantics, Vectorize dimension caps, or R2 billing rules. All Cloudflare-specific limits come strictly from the **official Cloudflare primary-document register below (`P13–P29`)**.

## 12. Revision 3 — Official Cloudflare Primary-Document Register (Verified `2026-12-21`)

All URLs below were fetched directly from `developers.cloudflare.com` on `2026-12-21`. **"Documented"** confirms vendor documentation only — **runtime behavior must still be tested in ES-2+** (`PASS` vs `BLOCKED`).

| ID | Official Source URL | Key Verified Limits / Compatibility Details | Status |
|---|---|---|---|
| **P13** | `https://developers.cloudflare.com/workers/platform/limits/` · `https://developers.cloudflare.com/workers/platform/pricing/` | Free: **100,000 req/day**, **10 ms CPU/invocation**, **128 MB RAM**, **50 subrequests/req**, **6 concurrent outbound conns**, **1 s startup**, **64 MiB script**, **100 Workers**, **5 Cron Triggers/acct**, **64 vars/Worker (5 KB)**. **I/O wait (`fetch()`, D1) does NOT count toward 10 ms CPU.** HTTP-triggered Workers have **no hard wall-clock duration cap** while client stays connected. Resets 00:00 UTC. | Documented; CPU/RAM test required (ES-2) |
| **P14** | `https://developers.cloudflare.com/workers/languages/python/` | First-class Python Workers experience; requires `python_workers` compatibility flag; managed via `pywrangler` CLI (`uv` + Node). Bindings expose D1, KV, DO, Vectorize, Queues, Workflows, R2, Service Bindings. | Documented; **GA vs Beta label unverified in extracted snippet** — verify during ES-2 |
| **P15** | `https://developers.cloudflare.com/workers/languages/python/packages/fastapi/` | FastAPI runs directly via Python Workers' built-in ASGI server (no `uvicorn` socket server needed). | Documented; real cold-start/RAM test required (ES-2) |
| **P16** | `https://developers.cloudflare.com/workers/languages/python/packages/` · `.../langchain/` | Supports pure-Python, Pyodide, and PyEmscripten wheels on PyPI. LangChain example exists (`langchain_core`, `langchain_openai`). **`langgraph`, `groq`, `jiter`, `tiktoken`, `ormsgpack`, `xxhash`, `uuid_utils` are NOT explicitly listed.** | Documented; wheel resolution **requires `pywrangler` test (ES-2)** |
| **P17** | `https://developers.cloudflare.com/workers/languages/python/stdlib/` · `.../how-python-workers-work/` | Top-level imports snapshotted into WASM linear memory. **`threading` and `multiprocessing` are importable but non-functional.** Raw TCP sockets unavailable in standard Python stdlib. | Documented; drove ES-2 fixes to `agent4` & `provider_egress.py` |
| **P18** | `https://developers.cloudflare.com/d1/platform/limits/` | Free: **10 DBs/acct**, **500 MB/DB**, **5 GB/acct**, **7-day Time Travel**, **10 restores / 10 min**, **50 queries/Worker invocation** (`db.batch()` counts as **1** query), **100 bound params/stmt**, **2 MB/row**, **100 KB SQL stmt**, **30 s query timeout**, **50 MB result**. **No RLS / `SESSION_CONTEXT`.** | Documented; concurrency & `batch()` test required (ES-2/ES-5) |
| **P19** | `https://developers.cloudflare.com/d1/platform/pricing/` · `https://developers.cloudflare.com/d1/worker-api/d1-database/` | Free: **5M rows read/day**, **100k rows written/day**, **5 GB total**. `db.batch([...])` executes atomically; D1 **rejects SQL transaction control statements (`BEGIN`/`COMMIT`/`ROLLBACK`)**. No per-query timeout or `AbortSignal`. | Documented; `W1–W5` live test required (ES-5) |
| **P20** | `https://developers.cloudflare.com/d1/reference/time-travel/` | Always-on PITR; restore to any minute within **7 days on Free** (30 days Paid); zero extra charge; legacy alpha snapshot backups deprecated. | Documented; restore drill required (ES-5/ES-11) |
| **P21** | `https://developers.cloudflare.com/r2/pricing/` | Free tier: 10 GB-mo, 1M Class A/mo, 10M Class B/mo, free egress (Standard only). **Standard storage rises from `$0.015` to `$0.0185`/GB-mo on Jan 1, 2027 (new subs).** Overages are billed automatically; no hard `$0` stop documented. | Documented → **EXCLUDED from `$0` pilot** |
| **P22** | `https://developers.cloudflare.com/r2/get-started/` | Requires completing a **checkout flow to add an R2 subscription** to the account before use. | Documented → **EXCLUDED from `$0` pilot** |
| **P23** | `https://developers.cloudflare.com/vectorize/platform/limits/` · `.../pricing/` | Free: **5M stored vector dims**, **30M queried dims/mo** (`(queries+stored) × dims`), **100 indexes**, **1,000 namespaces**, max **1,536 dims**, **10 KiB metadata**, `topK ≤ 50` w/ metadata, **10 metadata indexes**. Exhaustion behavior not specified on pricing page. | Documented; live cap & EN/AR test required (ES-8) |
| **P24** | `https://developers.cloudflare.com/workflows/reference/limits/` · `.../pricing/` | Free: **100 concurrent instances**, **3,000 steps/day**, **10 ms CPU/step**, **100 MB state**, **1 MiB step result**, **3 d retention**, shared 100k req/day. *(Docs note step/storage billing deferred until announced changelog date — re-verify before prod!)* | Documented; re-verify billing notice pre-prod |
| **P24b** | `https://developers.cloudflare.com/queues/platform/limits/` · `.../pricing/` | Free: **10,000 standard ops/day** (write+read+delete = 3 ops/msg), **24 h fixed retention**, **128 KB msg**, **100 retries**, 10,000 queues. | Documented; DLQ/retry test required (ES-9) |
| **P25** | `https://developers.cloudflare.com/durable-objects/platform/pricing/` · `.../limits/` | Free: **100,000 req/day**, **13,000 GB-s/day**, **SQLite storage backend ONLY** (KV backend Paid-only). Exceeding daily free limit errors until 00:00 UTC reset. | Documented; live concurrency test required (ES-6/ES-9) |
| **P25b** | `https://developers.cloudflare.com/kv/platform/limits/` · `.../pricing/` | Free: **100,000 reads/day**, **1,000 writes/day**, **1,000 deletes/day**, **1,000 lists/day**, **1 GB**, eventually consistent, 1 write/s/key. | Documented; config-only |
| **P25c** | `https://developers.cloudflare.com/workers-ai/platform/pricing/` · `.../limits/` | Free: **10,000 Neurons/day**; text gen 300 req/min, embeddings 3,000 req/min. `llama-3.1-8b-instruct-fp8-fast` = 4,119 neurons/M input + 34,868 neurons/M output. | Documented (optional auxiliary only; **not** replacing BYOK) |
| **P26** | `https://developers.cloudflare.com/email-service/` | **Email Sending (Beta)** on Workers Free sends **only to verified destination addresses** in the account. Arbitrary recipients require Workers Paid. | Documented → **admin-managed pilot** |
| **P27** | `https://developers.cloudflare.com/pages/platform/limits/` | Free: **500 builds/mo**, **1 concurrent build**, 20 min build timeout, **100 custom domains**, 100 most recent deploys + 30 d retention. | Documented; preview test in ES-9 |
| **P28** | `https://developers.cloudflare.com/containers/pricing/` | Containers: **Free = N/A** (requires `$5/mo` Workers Paid plan). | Documented → **FORBIDDEN** |
| **P29** | `https://developers.cloudflare.com/workers/observability/logs/workers-logs/` · `.../runtime-apis/web-crypto/` · `.../versions-and-deployments/rollbacks/` | Structured JSON Workers Logs (`wrangler`/`cf observability tail`); native WebCrypto `PBKDF2`, `AES-GCM`, `HMAC`, `ECDSA`; instant Worker version rollback (propagation window noted). | Documented; CPU bench for PBKDF2 `100k` required (ES-2) |

## 13. Evidence Separation Matrix (Revision 3)

| Evidence Class | Source | Example Claims in Revision 3 |
|---|---|---|
| **Verified repo facts** | Read-only inspection of `12a7bd5` | 45 `*Controller.cs` (44 route-bearing, 235 actions), 43 `DbSet`s, 22 SQL migrations, 5 Python agents, 11 LLM providers, `enc:v1/v2` AES-GCM byte layout, 23 `.pyd` native extensions |
| **Official vendor docs** | `developers.cloudflare.com` fetched `2026-12-21` | `P13–P29` limits, R2 subscription requirement, Containers N/A on Free, Email verified-address restriction, D1 `db.batch()` semantics |
| **AEKB literature** | `E:\AEKB Skill` V3_7 | `E1–E21` (multi-tenancy principles, vector pre-filtering, outbox, burn-rate, edge vs DO) |
| **Estimates & assumptions** | Planning formulas (explicitly labeled) | Pilot/12m/24m traffic, D1 row-read/write counts, Vectorize stored-dim counts, engineer-week effort estimates |
| **Unverified hypotheses** | Pending ES-2+ runtime tests | BCrypt `$2b$11` vs 10 ms Free CPU, `langgraph`/`.pyd` Pyodide wheel support, live Vectorize cap behavior, EN/AR recall parity |
| **Actual runtime test results** | Phase 8.1 + ES-0/ES-1/ES-2 artifacts | Only outputs with saved receipts/logs labeled `PASS` / `PASS (Local only)` / `FAIL` / `BLOCKED` / `NOT RUN` |



