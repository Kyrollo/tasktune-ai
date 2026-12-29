# Multi-Tenant Isolation Architecture

**Status:** PLANNING ONLY · Parent: [Master Plan](TASKTUNE_ENTERPRISE_SCALABILITY_MASTER_PLAN.md) · Tags: **[Repo]**, **[Own]**, **[AEKB E#]**, **[Gap]** (see [evidence index](AEKB_RESEARCH_AND_EVIDENCE_INDEX.md))

> [!IMPORTANT]
> **Security invariant:** no request, job, agent call, cache read, retrieval, export or log line may expose Company A data to Company B. Any confirmed violation is a **release-blocking Sev-0**.

## 1. One codebase, many companies

TaskTune already has this shape [Repo]: one API image, `Company` rows, `CompanyId` on tenant tables, entitlements (`SubscriptionPlans`, `SubscriptionPlanFeatures`, `TenantSubscriptions`), per-tenant AI quotas/usage metering, tenant lifecycle. The plan keeps one build and one release train and adds **control-plane / data-plane separation**:

| Concern | Mechanism | Per-company variability allowed | Stays global |
|---|---|---|---|
| Code & release | One container image per release | none | all |
| Config & feature flags | `TenantSettings` + plan features (existing entitlements) evaluated at request time | flags, limits, AI provider/model, branding | schema, binaries |
| Users/roles/permissions/departments/workflows | Existing tenant rows + role tables | fully | engine code |
| AI settings & data | Tenant AI config (BYOK exists), tenant Qdrant payload/collection, tenant quotas | provider, keys (encrypted), limits | agent code |
| Storage & exports | Tenant-prefixed object keys (`t/{companyId}/…`) | quota | storage backend |
| Audit | `CompanyId`-stamped audit rows + separate platform audit (migration 009) | retention by plan | schema |
| Optional enterprise features | Entitlement flag **in the same code path**, never a branch/fork | on/off, limits | code |

**Rule:** tenant customization is *data*, never *code*. A flag that cannot be evaluated from tenant data is rejected in design review. To stop one tenant's settings breaking others: every tenant setting has a schema-validated type, a platform-enforced min/max, a default, and a contract test that runs the whole suite under `default`, `minimal-plan` and `max-plan` tenant profiles.

## 2. Tenant database models compared

Rating: ●●● best … ● worst, for **TaskTune's** context (SQL Server, .NET/EF Core, 5 agents, small team, unknown tenant count, owner-gated infrastructure).

| Criterion | 1. Shared DB, shared tables + `CompanyId` (**current**) | 2. Schema per tenant | 3. Database per tenant | 4. Hybrid tiers |
|---|---|---|---|---|
| Security / blast radius | ●● app-enforced today; ●●● with RLS (ES-2) | ●● (permission boundary, but same DB, same app login) | ●●● physical boundary, per-DB credentials possible | ●●● for silo tier, ●●–●●● for pool |
| Performance isolation | ● noisy neighbours share everything | ● same instance; some plan isolation | ●●● per-DB resources if separate instances; ●● if one instance | ●●● top tier isolated |
| Operational complexity | ●●● one schema, one migration | ● N× migrations; EF model/plan-cache per schema | ● N× migrations, connections, backups | ●● two paths to maintain |
| Resource / cost | ●●● best density | ●● | ● (10–100× per tenant cited generically by [AEKB E1]) | ●● silo cost passed to price |
| Backup / restore | ● single tenant restore is hard (needs logical export/`CompanyId` surgical restore) | ●● | ●●● restore one tenant independently | ●●● silo ; ● pool |
| Migration complexity | ●●● | ● | ● | ●● |
| Scalability (tenant count) | ●●● to very large | ●–●● ([AEKB E1] Postgres catalog limit ~1k–10k tenants; **[Primary Doc P5]** EF Core lists schema-per-tenant as **"Not supported"** natively) | ●–●● (connection pools × N, file counts; elastic pools help only in Azure SQL) | ●●● |
| Enterprise suitability (residency, audit, bespoke SLA) | ●● with RLS + contracts | ●● | ●●● | ●●● |
| Reuse of existing code | ●●● everything | ● rewrite data access | ● routing layer + migration tooling | ●● pool unchanged + routing layer |

### Recommendation (ADR-001)

**Adopt Model 4 in a staged way, with Model 1 as the default tier hardened by RLS, and Model 3 as an *optional* "silo" tier that is designed now but built only on demand.** Reject Model 2.

1. **Pool tier (default)** — existing shared tables + EF filters + **SQL Server RLS** (`SECURITY POLICY` with filter *and* block predicates keyed on `SESSION_CONTEXT('CompanyId')`) + write-side guard. Rationale: it matches the shipped code, maximises density and keeps one migration path **[Repo]**; RLS makes a missed filter return zero rows instead of leaking **[AEKB E3, E2]**.
2. **Silo tier (on demand)** — a dedicated SQL database (optionally dedicated Qdrant collection/Redis keyspace/R2 prefix) for tenants that contractually require physical separation, data residency, bespoke restore or isolated performance **[AEKB E2 "mature platform runs all three"]**. Built only after the owner approves a first enterprise commitment (Decision D-03) because it adds routing, per-tenant migration fan-out and monitoring cost **[Own]**.
3. **Rejected: schema-per-tenant.** It buys moderately stronger separation than RLS but costs N× migrations, defeats EF model/plan reuse and has a documented scale ceiling in the closest evidence **[AEKB E1]**; there is no TaskTune requirement it uniquely satisfies **[Own]**.
4. **Not recommended now:** database-per-tenant for everyone. Per-tenant cost and operational load grow linearly with tenant count, and TaskTune has no measured need.

*Why a hybrid is justified:* it is a decision about **optionality**, not an immediate build. The cost today is only (a) a tenant **routing abstraction** (`ITenantDataSource`) and (b) a control-plane `Tenants.IsolationTier/ConnectionRef` column — cheap, and it avoids a rewrite later.

### Tier migration pool → silo (design; follows [AEKB E12] adapted)

```mermaid
sequenceDiagram
  participant Op as Operator
  participant CP as Control plane
  participant P as Pool DB
  participant S as Silo DB
  Op->>CP: Start migration (tenant T)
  CP->>S: Provision DB, apply all migrations (same scripts)
  CP->>P: Enable dual-write flag for T (no downtime)
  Note over P,S: Dual-write T's changes (outbox/CDC), backfill history in batches
  CP->>CP: Verify row counts + per-table checksums (T only)
  CP->>S: Shadow-read compare (sampled)
  CP->>CP: Cut reads to S, keep writes dual
  CP->>CP: Cut writes to S, freeze P rows for T (retain N days)
  CP->>P: After retention, crypto-shred / delete T rows with audit
```
Rollback at every step = flip `IsolationTier` back to pool (data still intact until final purge). The silo→pool direction uses the same steps reversed. **Qdrant/R2/Redis** follow the same dual-write pattern per data store. Acceptance: checksum equality, zero cross-tenant rows in either side (negative test), restore rehearsal of the silo DB.

## 3. Defense-in-depth design

```mermaid
flowchart TB
  subgraph Edge
    J[JWT validated: iss/aud/exp + companyId claim]
  end
  subgraph API
    T[ITenantContext from claim ONLY\nnever from body/query/header]
    F[EF global filter: CompanyId == tenant AND !IsDeleted]
    W[SaveChanges guard: stamp + verify CompanyId]
    A[Object-level authz: BOLA check per id]
  end
  subgraph Data
    RLS[SQL Server RLS: SESSION_CONTEXT filter+block predicates]
    FK[Composite keys/FKs include CompanyId]
    IDX[Indexes lead with CompanyId]
  end
  J-->T-->F-->W-->A-->RLS-->FK
  T-.signed assertion.->AG[Agents]
  T-.keys prefixed.->RD[Redis]
  T-.pre-filter / shard.->Q[Qdrant]
  T-.prefix + authz.->O[Object storage]
```
Layers are **independent**: removing any one must not by itself open a leak.

### 3.1 SQL Server (ESADR-002)

| Control | Design | Evidence |
|---|---|---|
| Tenant ownership | `CompanyId INT NOT NULL` on every tenant table; inventory test fails the build if a new table with a tenant-owned FK lacks it (extend `TenantQueryFilterMetadataTests.cs`). | **[Repo]** partial today |
| EF Core 10 named query filters | Split the current combined filter (`!e.IsDeleted && e.CompanyId == TenantIdOrDefault`) into **two named filters**: `"TenantFilter"` and `"SoftDeleteFilter"`. Soft-delete admin/history queries call `IgnoreQueryFilters(["SoftDeleteFilter"])` so `"TenantFilter"` stays active. Audit required navigations to avoid unexpected `INNER JOIN` drops. | **[Primary Doc P6]** (EF Core 10 feature); **[Repo]** combined filter today |
| `IgnoreQueryFilters` & raw-SQL allow-list | Roslyn/unit gate ensuring every remaining `IgnoreQueryFilters()` (disabling `"TenantFilter"`) or raw-SQL site is on a reviewed allow-list (file + method + justification) with explicit `CompanyId` predicate or platform scope. | F-02, F-04 |
| RLS security policy | Dedicated `Security` schema. Inline TVF `Security.fn_TenantPredicate(@CompanyId INT)` (`WITH SCHEMABINDING`, no type conversions/scalar UDFs/recursion) checks `@CompanyId = CAST(SESSION_CONTEXT(N'CompanyId') AS INT)` (returns zero rows when `SESSION_CONTEXT` is `NULL` — **fail closed**). Bind `ADD FILTER PREDICATE` (reads/updates/deletes) and `ADD BLOCK PREDICATE AFTER INSERT`, `AFTER UPDATE` (rejects cross-tenant writes) on every tenant table. Pair with `DENY UPDATE ON <table>(CompanyId) TO tasktune_app`. | **[Primary Doc P4, P7]** (supported in SQL Server 2022 Express, Standard, Enterprise); **[AEKB E2, E3]** |
| Platform/system access | **Separate SQL principals**: `tasktune_app` (RLS enforced; NO `db_owner`, NO `sysadmin`, NO `ALTER ANY SECURITY POLICY`), `tasktune_platform` (explicit predicate branch for cross-tenant webhooks, outbox, metering, platform admin; **never** by dropping policy), `tasktune_migrator` (DDL only, CI pipeline). | **[Primary Doc P4]** (`dbo`/`db_owner` are still filtered by RLS *but* can alter/drop policies); Decision D-04 |
| Write guard | `ISaveChangesInterceptor` (registered scoped/per-context, **never** singleton holding tenant state): on added/modified tenant entities, assert `entity.CompanyId == tenant` and reject mutations to `CompanyId`; RLS `BLOCK` predicates + `DENY UPDATE` provide defense-in-depth. | **[Primary Doc P6]**; closes F-03 |
| Composite integrity | For child tables whose parent is tenant-owned: `UNIQUE (CompanyId, Id)` on parent and `FOREIGN KEY (CompanyId, ParentId)` on child, introduced via expand-contract migrations, highest-risk tables first. | prevents cross-tenant FK references |
| Indexes | Tenant-leading composite indexes `(CompanyId, …)` for hot queries; confirmed by Query Store, not guesswork. | see DB plan |
| Raw SQL / stored procs | Allow-list of the 10 raw-SQL files; each must (a) parameterise, (b) include `CompanyId` or run under RLS principal, (c) have a negative test. `TaskTune.AttachmentMigration` stays a one-shot tool under `tasktune_migrator`/platform login. | F-04 |
| Background jobs | Run as `tasktune_platform`; each work item re-establishes tenant context from the row's `CompanyId` before touching tenant data; no ambient `HttpContext`. | outbox, metering, quota |
| Reporting | Reports read via the tenant principal (RLS) or a **tenant-partitioned reporting store**; no unscoped aggregate returns tenant rows; platform-wide metrics are aggregate-only. | |
| Backup / restore per tenant | Pool: full-DB PITR for disasters + a tested **logical tenant export/restore procedure** (not "restore the whole DB over everyone"); silo: native per-DB restore. | HA/DR plan |
| Migrations | Same ordered scripts for pool and silo; expand-contract; `tasktune_migrator` only. | deployment strategy |

#### 3.1.1 Verified `SESSION_CONTEXT` + `@read_only = 1` + connection-pooling lifecycle

This section addresses how tenant context is established, protected, isolated, and reset across pooled `Microsoft.Data.SqlClient` connections, grounded in Microsoft Learn primary documentation **[Primary Doc P1, P2, P3, P4, P6]**.

```mermaid
sequenceDiagram
  participant Req as HTTP Request / Job (Tenant A)
  participant DI as Scoped DbContext + Interceptor
  participant Pool as SqlClient Connection Pool
  participant SQL as SQL Server Session
  Req->>DI: Open/query (Tenant A from JWT/row)
  DI->>Pool: OpenAsync()
  Pool->>SQL: Physical conn checked out -> sp_reset_connection
  Note over SQL: SESSION_CONTEXT cleared to NULL (verified rule P3; STILL must be tested!)
  SQL-->>DI: ConnectionOpenedAsync fires
  DI->>SQL: EXEC sys.sp_set_session_context @key=N'CompanyId', @value=@intA, @read_only=1
  Note over SQL: Locked for THIS logical connection only (P1, P4)
  DI->>SQL: Queries & writes (FILTER + BLOCK predicates enforce @intA)
  Req->>DI: Request completes -> DisposeAsync()
  DI->>Pool: Return physical conn to pool
  Note over Pool,SQL: Next checkout triggers sp_reset_connection -> NULL again
```

Key verified rules and operational traps (all require runtime verification in ES-2 — **never assume cleanup works without evidence**):

1. **Exact reset semantics [P1, P3, P4]:** Setting `@read_only = 1` locks `N'CompanyId'` for the remainder of that **logical connection**; attempting to overwrite it throws a SQL error (fail-closed rather than silent switch). When the connection is closed/disposed back to the `Microsoft.Data.SqlClient` pool and later checked out for a new logical connection, SQL Server executes **`sp_reset_connection`**, which wipes reusable session state including `SESSION_CONTEXT` back to `NULL` so the next request starts clean and can set Tenant B's `CompanyId` with `@read_only = 1`.
2. **Never rely solely on pool reset [P3]:** Microsoft explicitly warns: *"Application code should still set any required session state within its unit of work."* Because `SESSION_CONTEXT` defaults to `NULL` after reset, any query executed before setting it evaluates `CompanyId = NULL` → **0 rows returned (fail-closed)**, never another tenant's rows.
3. **EF Core `DbConnectionInterceptor` edge cases [P6]:**
   - `ConnectionOpenedAsync`/`ConnectionOpened` fires only when EF opens a closed connection. **Gap to eliminate:** if code calls `Database.GetDbConnection()` directly on an *already-open* connection, or constructs a raw `new SqlConnection(...)`, the interceptor does **not** run for the second logical unit of work.
   - **Mitigation:** (a) never reuse a `DbContext` or `SqlConnection` across tenants or background iterations; (b) enforce `Scoped` lifetime for `ITenantContext`, `TenantConnectionInterceptor`, and `DbContext`; (c) wrap multi-statement raw SQL / manual connections in a `TenantDbConnectionFactory` helper that opens the connection, sets `sp_set_session_context`, executes within a short-lived transaction (pinning connection affinity), and disposes inside `using`; (d) **never** use `sp_setapprole` or dynamic `USE <db>` on pooled connections [P3].
4. **Type safety (`sql_variant`) [P1, P4]:** Pass `CompanyId` as a strongly typed `SqlDbType.Int` parameter (never a string literal or `NVARCHAR`), so `CAST(SESSION_CONTEXT(N'CompanyId') AS INT)` avoids implicit conversion errors and injection risk. Total session context limit is 1 MB (key ≤ 128 B, value ≤ 8,000 B); monitor via `sys.dm_os_memory_cache_counters WHERE type = 'CACHESTORE_SESSION_CONTEXT'`.
5. **MARS prohibition [P2]:** Microsoft Learn documents that when multiple MARS batches are active on a connection, keys **cannot** be set as `read_only`. **Rule:** enforce `MultipleActiveResultSets=False` in all TaskTune SQL connection strings (validated by a startup/test assertion).
6. **Parallel-plan bug mitigation — Trace Flag 11042 [P2]:** Microsoft Learn documents a **known SQL Server issue** (SQL Server 2019 CU14+ and later, status: *Has workaround* as of 2026-08-24): Access Violation (AV) exceptions or wrong results can occur when `SESSION_CONTEXT` executes inside a **parallel execution plan after session reset for reuse**. **Mitigation:** evaluate and benchmark **Trace Flag `11042`** (startup/global or session flag forcing serial evaluation of `SESSION_CONTEXT`) on the target SQL Server 2022/2025 version/CU during ES-2; if the target build/cloud service (e.g. Azure SQL vs VM SQL Server) handles or exposes TF 11042 differently, document the exact vendor-confirmed mitigation before production launch.
7. **`ClearPool` / `Min Pool Size` [P3]:** Keep `Min Pool Size=0` unless measured cold-start requires retained sessions. Do **not** use `ClearPool()` as routine cleanup; reserve it for credential rotation or pool corruption boundaries.

#### 3.1.2 ES-2 practical prototype & negative-test plan (mandatory before full rollout)

Before binding RLS to all tenant tables, execute a **bounded prototype** on a disposable SQL Server 2022 container (matching target edition/CU) and record raw outputs:

1. **Prototype scope:** 2–3 representative tables (`Users`, `Tasks`, `KnowledgeChunks`) + `tasktune_app` / `tasktune_platform` / `tasktune_migrator` principals + `Security.fn_TenantPredicate` + `TenantConnectionInterceptor` + `MultipleActiveResultSets=False`.
2. **Test P-1 (Reset proof):** `Max Pool Size=1`, `Pooling=True`. Request A sets `CompanyId=1, @read_only=1` and reads rows; close/dispose. Request B opens (forced to reuse the *exact same* `@@SPID`), asserts `SESSION_CONTEXT(N'CompanyId') IS NULL` **before** setting `CompanyId=2, @read_only=1`, then reads Tenant 2 rows only.
3. **Test P-2 (Unset fail-closed):** Same pooled connection immediately after close/reopen without calling `sp_set_session_context`: `SELECT COUNT(*)` from each protected table returns `0`; `INSERT` fails with RLS block error.
4. **Test P-3 (Tamper / overwrite blocked):** After setting `CompanyId=1, @read_only=1`, attempt `EXEC sp_set_session_context N'CompanyId', 2, 1` and `UPDATE Tasks SET CompanyId = 2` on the same logical connection → both must throw SQL errors.
5. **Test P-4 (High-concurrency interleaving):** 50 concurrent tasks alternating Tenant A and Tenant B across 10,000 iterations with `Max Pool Size=5` (high pool reuse contention) → **0** cross-tenant rows, **0** AV/errors.
6. **Test P-5 (Parallel plan + TF 11042 benchmark):** Force parallel query plans (`OPTION (MAXDOP 4)` / large synthetic table) immediately after pooled session reset, with TF 11042 OFF vs ON → record stability and p95 latency impact (provisional budget ≤ 10 % regression).
7. **Test P-6 (Manual/raw SQL & `sp_reset_connection` audit):** Verify raw `SqlConnection` helper works, `MARS=True` is rejected by startup config check, and `tasktune_app` cannot execute `ALTER SECURITY POLICY`.
8. **Exit gate:** Prototype transcript + query plans + latency diff attached to ES-2 artifact bundle before applying policies to remaining tables in staged `STATE = OFF → shadow audit → ON` batches.

### 3.2 Redis (ADR-010)

- **Key contract:** `tt:{env}:{companyId}:{domain}:{id}` — constructed **only** through a `TenantKey` factory that takes `ITenantContext` (compile-time impossible to build a tenant key without a tenant). Platform keys use `tt:{env}:_platform:…`.
- **Rate limits & quotas:** keyed on `companyId` (tenant bucket) **and** `userId` (user bucket) using one Lua token-bucket script (atomic) **[AEKB E13]**; separate budget for AI tokens in cost units.
- **Authorization/session caches:** *Do not cache authorization decisions across tenants*; cache entries embed `companyId` + permission version; invalidate by bumping a per-tenant version key on role/permission change.
- **No shared mutable objects:** cache values are serialised DTOs including `companyId`; deserialisation asserts it equals the request tenant (cache-poisoning/defence against key collision).
- **Eviction:** keep `noeviction` for counters/queues; use **separate Redis instances (or logical DBs with distinct maxmemory)** for *cache* (allkeys-lru) vs *state* (counters, queues, locks) so a cache fill cannot drop rate-limit state. **[Own]**
- **Stampede control:** single-flight + jittered TTL on hot keys **[AEKB E14]**; measure hit ratio before caching anything new.
- **Failure policy per use:** auth throttling → fail **closed** for sensitive endpoints with a local conservative fallback; AI quota → fail closed (SQL reservation remains authoritative); read-cache → fail **open** (go to SQL).

### 3.3 Qdrant and RAG (ESADR-004)

- Today: one collection (`qdrant/qdrant:v1.13.4` **[Repo]**), `must` filter on `companyId` and `collectionId` **inside the Qdrant query** (a pre-filter, so it is *not* the post-filtering anti-pattern in **[AEKB E4]**) **[Repo]**. ACL intersect is done via `allowedCollectionIds`.
- Hardening: (1) a single `TenantScopedVectorClient` is the only code allowed to talk to Qdrant; it **always** injects the tenant filter from `ITenantContext` and refuses queries lacking it; (2) Qdrant API key stays server-side only; (3) keyword payload index on `companyId` with **`is_tenant: true`** (supported from **Qdrant v1.11.0**, so available on `v1.13.4` **[Primary Doc P9]**) plus index on `collectionId`; optionally evaluate `m: 0` + `payload_m: 16` HNSW tuning if *all* queries are strictly tenant-scoped **[Primary Doc P9]**; (4) retrieval results are re-validated against SQL (`CompanyId`, ACL, `!IsDeleted`) before entering a prompt; (5) deletion propagation (document, collection, tenant) is covered by `QdrantVectorLifecycleTests.cs` (currently skipped in Phase 8.1 — promoted to required CI gate once authenticated Qdrant test config is wired).
- Scale decision (gated, **not** pre-committed): shared collection with `is_tenant: true` payload partitioning (default) → **Tiered Multitenancy** (fallback shard + transparent promotion to dedicated shard; **requires upgrading Qdrant from `v1.13.4` to `>= v1.16.0`** **[Primary Doc P9]**) or dedicated collection/cluster for regulated enterprise tenants **[AEKB E17]**. Avoid collection-per-tenant at high tenant counts (Qdrant Cloud caps clusters at 1,000 collections by default **[Primary Doc P9]**). Note: if sparse/BM25 IDF scoring is enabled, payload-partitioned collections do not isolate IDF statistics across tenants unless custom sharding is used **[Primary Doc P9]**.
- Prompt hygiene: retrieved text is delimited and marked untrusted (already in `nodes.py`); prompts never include another tenant's data because retrieval is tenant-scoped *before* generation.
- Embedding/conversation ownership: every conversation, message, embedding and citation row carries `CompanyId`; export/delete are tenant-scoped.

### 3.4 Python agents (ADR-005)

- **Today [Repo]:** one shared `X-TaskTune-Service-Key`; agents are stateless w.r.t. tenants and receive pre-scoped data.
- **Target:** keep API as the *only* authorization point, and add (a) **per-agent keys** and key rotation; (b) a short-lived **signed request envelope** (`HMAC` or JWT, 60 s expiry, `aud=agentN`, claims `companyId`, `userId`, `requestId`, `nonce`) generated by the API and verified by agents — agents reject unsigned/expired/replayed envelopes and **never accept `companyId` from the JSON body as authority**; (c) agents pass the envelope's `companyId` into logs/traces and refuse to call the API/Qdrant themselves (no direct datastore access); (d) per-request context in `contextvars` (no module globals) so concurrent async executions cannot mix tenants; (e) network policy: only the API reaches agents.
- Tests: spoofed `companyId` in body ignored; replayed envelope rejected; concurrent two-tenant requests never cross (property test with interleaving).

### 3.5 Other data paths

| Path | Control | Test |
|---|---|---|
| Object storage / uploads | Key `t/{companyId}/{uuid}`; downloads resolved through SQL row (`CompanyId`) then signed short-lived URL or streamed by API; never accept a client-supplied path; ClamAV before store (exists); per-tenant bucket/prefix lifecycle + quota (exists as `TenantStorageCapacityService`). | IDOR on file id; path traversal; presigned-URL tenant check |
| Generated reports / exports | Job row carries `CompanyId`; output stored under tenant prefix; download requires owner/role check; auto-expiry. | export enumeration, expired link |
| Search indexes | Only Qdrant + SQL (no separate search cluster today). Any future index must carry tenant shard key. | — |
| Queues (future) | Message envelope carries `companyId`; consumers set tenant context from the *message*, validated against the job row; per-tenant concurrency caps. | cross-tenant message injection |
| Logs / traces | `companyId` is allowed as a *label in logs/traces* (needed for support) but **never** as a metric label with unbounded cardinality; PII/body redaction; per-tenant log queries are RBAC-restricted; no prompt/email bodies. | log scan for secrets/PII |
| Webhooks | Inbound: signature verification (exists), resolve tenant from signed payload→DB, never from URL/headers. Outbound (if added): per-tenant secrets, SSRF-safe client (DNS-pinning client exists for AI egress). | forged-tenant webhook |
| Notifications / email outbox | Row-level `CompanyId`; recipient-domain allow-list (exists); templates tenant-scoped. | cross-tenant recipient |
| Temp files | Per-request temp dir under `tmpfs`, deleted in `finally`; no tenant data in shared `/tmp` names. | leftover scan |
| Backups | Encrypted; access restricted to DR role; tenant-restore procedure uses staging copy, never overwrites live others. | restore drill |

## 4. Tenant data-flow and threat model

```mermaid
flowchart LR
  U1[User A1 Company A] & U2[User B1 Company B] --> API
  API -->|RLS ctx A / B| SQL[(SQL pool)]
  API -->|tt:env:A:* / tt:env:B:*| RD[(Redis)]
  API -->|filter companyId| QD[(Qdrant)]
  API -->|t/A/ , t/B/| ST[(Object store)]
  API -->|signed envelope A/B| AG[Agents]
  AG --> LLM[(Provider)]
  API -->|outbox rows CompanyId| WK[Workers] --> EXT[SMTP / billing]
  API --> OBS[Logs & traces]
```

STRIDE-style catalogue (each → required negative test, §5):

| ID | Threat | Entry | Mitigation layer(s) |
|---|---|---|---|
| T1 | **BOLA/IDOR**: user in A requests `/tasks/{id}` of B | any `{id}` route | EF filter, per-object authz, RLS |
| T2 | **Enumeration**: sequential INT ids reveal existence/counts across tenants | list/detail, 404 vs 403 | uniform 404, tenant-scoped counts; consider opaque ids for public links |
| T3 | **Tenant-context manipulation**: forged `companyId` in body/header/query/JWT | all | claim-only source; JWT signature; body `companyId` ignored/validated equal |
| T4 | **Privilege escalation**: tenant admin acting as platform admin | platform routes | separate policy + SQL principal + MFA assurance (migration 022) |
| T5 | **Filter bypass**: `IgnoreQueryFilters`, raw SQL, `AsNoTracking` joins, `Include` of a foreign entity | code | allow-list analyzer, RLS, composite FKs |
| T6 | **Cross-tenant write / FK smuggling**: child row pointing at B's parent | create/update | write guard, composite FK, BLOCK predicate |
| T7 | **Cache poisoning/collision** | Redis | `TenantKey` factory, value asserts `companyId`, namespaced env |
| T8 | **RAG leakage**: retrieval/prompt includes B's chunks; prompt injection from a poisoned document | chat | pre-filter, SQL re-validation, untrusted-text delimiters, no tools with cross-tenant reach |
| T9 | **Agent spoofing**: attacker with network access calls agent with forged tenant | agents | network policy, per-agent key, signed envelope |
| T10 | **Async leakage**: worker uses stale/ambient tenant context | jobs | context from row, `contextvars` |
| T11 | **Export / report leakage**: guessable file path or signed URL reuse | exports | tenant prefix, authz, short TTL |
| T12 | **Observability leakage**: logs/traces/metrics showing another tenant | ops | redaction, RBAC on dashboards, label policy |
| T13 | **Noisy neighbour DoS** (availability isolation) | all | quotas, bulkheads |
| T14 | **Backup/restore leakage**: restoring over a live pool or exposing a full dump | DR | restore-to-staging, access control, encryption |
| T15 | **Insider/support access** | platform tools | audited impersonation, time-boxed, tenant-visible log |

## 5. Mandatory negative tests — 17 release-blocking Sev-0 families

> [!CAUTION]
> **Every single failure in TI-01 through TI-17 is a release-blocking Sev-0 security defect.** No waiver may be granted by an engineering agent. All 17 families execute against real SQL Server + Redis + Qdrant service containers (and agent services where applicable) with **at least two populated tenants (A, B) plus one empty tenant (C)**.
> Paths marked **`[EXISTING]`** already exist in the repository (`TaskTune.Tests/` or `tasktune-agents/tests/`) and are extended; paths marked **`[NEW]`** are planned additions in ES-1/ES-2/ES-4/ES-5/ES-9.

| ID | Family (Threats) | Explicit test scenario(s) | Test location (`[EXISTING]` / `[NEW]`) | Expected result | CI job / trigger |
|---|---|---|---|---|---|
| **TI-01** | Route-wide IDOR / BOLA matrix (T1) | Auto-generated harness over **all 235 API actions**: authenticate as Tenant A user, invoke every parameterized route using Tenant B's entity IDs (GET/PUT/PATCH/DELETE). | `[EXISTING]` `HighRiskRouteAuthzMatrixTests.cs`, `ProductWorkflowsAndAuthzMatrixTests.cs`, `Remaining27RouteAuthzTests.cs`, `RemainingHighRiskRouteAuthzTests.cs`; `[NEW]` `TenantIsolation/AllRoutesCrossTenantMatrixTests.cs` | 404 or 403; **0 bytes** of Tenant B data in response; **DB diff = 0** mutations on B rows. | Required PR check `tenant-isolation-suite` |
| **TI-02** | List / search / enumeration (T2) | Pagination, filters, sorting, search queries, dashboard totals, and counts executed by Tenant A and empty Tenant C when Tenant B holds seeded records with distinctive canary strings. | `[EXISTING]` `TenantIsolationTests.cs`, `CrossTenantAdversarialTests.cs`; `[NEW]` `TenantIsolation/EnumerationAndCountsIsolationTests.cs` | Counts exclude B; canary strings absent from payloads/headers; uniform 404 vs 403 prevents ID existence oracle. | Required PR check `tenant-isolation-suite` |
| **TI-03** | Write smuggling / FK injection (T6) | POST/PUT/PATCH as Tenant A supplying Tenant B's `ProjectId`, `UserId`, `DepartmentId`, `TaskId`, `CollectionId`, `DocumentId`; also test EF Core `SaveChanges` interceptor rejecting mutated `CompanyId`. | `[EXISTING]` `SqlServerTenantIsolationTests.cs`; `[NEW]` `TenantIsolation/WriteGuardAndCompositeFkTests.cs` | Rejected (400/403/404 or SQL FK/RLS error); zero cross-tenant rows or FK edges created. | Required PR check `tenant-isolation-suite` |
| **TI-04** | Tenant-context spoofing (T3) | Send `companyId=B` in JSON body, query string, custom `X-Company-Id` header, malformed/expired/tampered-claim JWT, and missing `companyId` claim. | `[EXISTING]` `TenantMembershipMiddlewareTests.cs`, `AuthServiceTests.cs`; `[NEW]` `TenantIsolation/ContextSpoofingTests.cs` | Body/header/query ignored or rejected; tampered/unsigned JWT = 401; missing claim fails closed (0 rows / 401). | Required PR check `tenant-isolation-suite` |
| **TI-05** | Privilege escalation & immediate role revoke (T4) | Tenant A Admin calls every `/platform/*` endpoint; downgrade Tenant A user role/permissions and immediately replay cached-era JWT against privileged endpoint. | `[EXISTING]` `PlatformTenantsControllerTests.cs`, `AdversarialAuthorizationSqlTests.cs`, `MfaLifecycleAndStepUpTests.cs`; `[NEW]` `TenantIsolation/PrivilegeEscalationAndRevokeTests.cs` | `/platform/*` returns 403; downgraded user immediately denied (permission-version bump invalidates cache). | Required PR check `tenant-isolation-suite` |
| **TI-06** | SQL Server RLS & `dbo` separation (T5, T6) | Execute raw SQL `SELECT * FROM <Table>` (no `WHERE` clause) as `tasktune_app` under Tenant A context, Tenant B context, and **NULL** context; attempt `INSERT`/`UPDATE` of wrong `CompanyId`; attempt `ALTER SECURITY POLICY`. | `[NEW]` `TenantIsolation/SqlServerRlsPolicyTests.cs` (ES-2 prototype P-1..P-6) | Tenant A sees only A; NULL sees **0 rows**; cross-tenant writes throw RLS block error; DDL throws permission denied. | Required PR check `tenant-isolation-sql` (ES-2+) |
| **TI-07** | Pooled connection reset & MARS/TF-11042 safety (T5, T10) | `Max Pool Size=1` reuse of exact `@@SPID` asserting `SESSION_CONTEXT IS NULL` before setting Tenant B; `@read_only=1` overwrite blocked; 50-thread × 10,000-iteration interleaving (`Max Pool Size=5`); parallel plan (`MAXDOP 4`) post-reset; `MARS=True` rejected. | `[NEW]` `TenantIsolation/SqlConnectionPoolIsolationTests.cs` | Zero leaked context across pool checkouts; overwrite throws; 0 cross-tenant rows; 0 AVs; `MARS=True` fails startup check. | Required PR check `tenant-isolation-sql` (ES-2+) |
| **TI-08** | EF Core named filters, `IgnoreQueryFilters` & raw-SQL allow-list (T5) | Static/metadata scan over all `.cs` files flagging any `IgnoreQueryFilters()` (disabling `"TenantFilter"`) or raw SQL outside reviewed allow-list; verify `IgnoreQueryFilters(["SoftDeleteFilter"])` still filters by tenant. | `[EXISTING]` `TenantQueryFilterMetadataTests.cs`; `[NEW]` `TenantIsolation/FilterAndRawSqlAllowListTests.cs` | Unlisted bypass or raw SQL fails build; soft-delete bypass still returns **only** current tenant rows; required-navigation `INNER JOIN` audit green. | Required PR check `quality` + `tenant-isolation-suite` |
| **TI-09** | Redis key isolation, cache poisoning & independent limits (T7, T13) | Same entity ID in Tenants A & B cached simultaneously; attempt reading/writing key outside `TenantKey` factory (lint); deserialized DTO with mismatched `companyId` rejected; exhaust Tenant A rate limit and confirm Tenant B unaffected. | `[EXISTING]` `RedisDistributedRateLimitIntegrationTests.cs` *(currently skipped locally — promoted to required)*, `DistributedRateLimitMiddlewareTests.cs`; `[NEW]` `TenantIsolation/RedisTenantIsolationTests.cs` | Zero key collisions; mismatched DTO rejected + alerted; Tenant B receives 200 while Tenant A receives 429. | Required PR check `tenant-isolation-infra` (Redis container) |
| **TI-10** | Qdrant vector pre-filtering, ACL & deletion propagation (T8) | Tenant A queries text semantically identical to Tenant B's private chunk; revoke Tenant A user's collection ACL and re-query; delete doc/collection/tenant and re-query; verify `TenantScopedVectorClient` rejects missing tenant filter; test authenticated Qdrant (`QdrantApiKey`). | `[EXISTING]` `QdrantVectorLifecycleTests.cs` *(currently skipped locally; add `QdrantApiKey` config!)*, `FileAndRagLifecycleTests.cs`, `Wave3RagAndSecurityTests.cs` | Zero B chunks retrieved; revoked ACL immediately returns 0 hits; deleted vectors absent; missing filter throws before HTTP call. | Required PR check `tenant-isolation-infra` (Qdrant container) |
| **TI-11** | RAG prompt hygiene & AI agent signed-envelope trust (T8, T9) | Inject prompt-injection document in Tenant A attempting to exfiltrate other context; call Python agents with unsigned, expired, replayed, wrong-`aud`, or spoofed body `companyId`; run concurrent interleaved A/B async agent calls checking `contextvars`. | `[EXISTING]` `tasktune-agents/tests/test_agent_security.py`, `test_agents_endpoints_and_grounding.py`, `test_multi_provider_and_rag.py`, `test_provider_egress.py`; `[NEW]` `tasktune-agents/tests/test_tenant_envelope_isolation.py` | Agents reject invalid/replayed envelopes (401/403); body `companyId` ignored; 0 cross-tenant crossover under async interleaving; prompt delimiters enforced. | Required PR check `agents` + `tenant-isolation-suite` |
| **TI-12** | Object storage, uploads, reports & exports (T11) | Tenant A requests Tenant B's file ID, raw object key, path-traversal (`../t/B/...`), expired/forged signed URL, and Tenant B's report/export job ID; verify ClamAV quarantine blocks malicious file for both tenants without bypassing storage prefix. | `[EXISTING]` `FileAndRagLifecycleTests.cs`, `ClamAvMalwareScannerTests.cs` *(skipped locally — required in CI)*, `TenantStorageCapacityServiceTests.cs`; `[NEW]` `TenantIsolation/StorageAndExportIsolationTests.cs` | 404/403 on all cross-tenant/traversal/expired accesses; keys strictly match `t/{companyId}/{uuid}`; EICAR quarantined. | Required PR check `tenant-isolation-infra` (ClamAV container) |
| **TI-13** | Async jobs, SQL outbox & usage metering (T10) | Enqueue jobs/email outbox rows for A & B interleaved; kill worker mid-lease and reclaim; insert poisoned job row with mismatched `CompanyId`/entity owner; verify AI quota reserve/settle/refund stays strictly scoped to owning tenant. | `[EXISTING]` `CommunicationOutboxDeliveryWorkflowTests.cs`, `SystemEmailOutboxSqlAndSmtpTests.cs`, `AiQuotaReservationAdversarialTests.cs`, `TenantUsageMeterServiceTests.cs`; `[NEW]` `TenantIsolation/AsyncJobTenantContextTests.cs` | Each item executes solely under its row's `CompanyId`; poisoned row dead-lettered (no cross-tenant send); zero quota cross-debit. | Required PR check `tenant-isolation-suite` |
| **TI-14** | Inbound/outbound webhooks (T3, T14) | Send forged HMAC/signature webhook, replay expired Stripe/Paymob event, send signed event referencing Tenant B ID under Tenant A URL/header, and test SSRF-blocked outbound provider URL. | `[EXISTING]` `BillingWebhookVerificationTests.cs`, `BillingGatewaySqlAndSandboxCardTests.cs`, `test_provider_egress.py`; `[NEW]` `TenantIsolation/WebhookTenantResolutionTests.cs` | Rejected (400/401); tenant resolved solely from verified payload→DB mapping; zero cross-tenant state changes. | Required PR check `tenant-isolation-suite` |
| **TI-15** | Logs, traces, metrics & observability redaction (T12) | Seed unique canary strings in Tenant A documents/prompts/JWTs/API keys; emit requests through API→collector→sink; query logs/traces/metrics as Tenant-B-scoped or unprivileged ops role; assert no unbounded `companyId` Prometheus label. | `[NEW]` `Observability/TelemetryRedactionAndCanaryTests.cs` (ES-6) + PromQL cardinality test | Canaries/secrets/prompts absent from logs/traces/metrics; `companyId` absent from Prometheus labels; RBAC blocks unauthorized log views. | Required PR check `observability-gates` (ES-6+) |
| **TI-16** | Backups & single-tenant restore isolation (T14) | Execute single-tenant logical restore drill of Tenant A into isolated staging DB; query restored DB for Tenant B rows/canaries; verify backup credentials cannot write to production pool; verify encrypted backup metadata. | `[EXISTING]` `scripts/backup-and-restore-drill.ps1` *(extended in ES-9)*; `[NEW]` `scripts/tests/test_tenant_restore_isolation.py` | Tenant A integrity verified (`DBCC CHECKDB` + checksums); **0** Tenant B rows in single-tenant restore; production untouched. | Scheduled pre-release DR drill gate (ES-9+) |
| **TI-17** | Noisy-neighbour availability isolation (T13) | Drive Tenant A at 10–50× its plan quota/rate while Tenants B and C execute normal S2 workload in k6 (scenario S12). | `[NEW]` `load/scenarios/s12-noisy-tenant.js` (ES-8) | Tenant A throttled (`429` + `Retry-After`); Tenants B & C stay within provisional p95 delta (≤ +20 %) and error budget. | Pre-release perf gate (ES-8+) + nightly reduced run |

**CI enforcement policy:**
- `tenant-isolation-suite`, `tenant-isolation-sql`, `tenant-isolation-infra`, and `agents` become **required branch-protection status checks** on `main` (changing GitHub branch protection requires **explicit owner approval**, tracked in Phase 8.2 / D-14).
- **Mutation check (ES-1):** intentionally remove one tenant filter in a throwaway test branch and confirm TI-01/TI-06 fails — proving the suite catches real bugs.
- **Evidence bundle:** TRX / JUnit XML, `route-x-tenant-matrix.csv`, RLS probe transcripts (P-1..P-6), Redis/Qdrant/ClamAV live container logs, redaction canary scan, restore transcript, k6 S12 summary, run ID + exact commit SHA. **No claim "isolation verified" without these artifacts.**
