# High Availability and Disaster Recovery Plan

**Status:** PLANNING ONLY · Parent: [Master Plan](TASKTUNE_ENTERPRISE_SCALABILITY_MASTER_PLAN.md)
RTO/RPO values are **proposals for owner decision (D-06)**; none has been achieved or measured. The repository states RTO/RPO as an unmade owner decision **[Repo: DECISIONS_REQUIRED.md]**.

## 1. Principles

1. **A backup job succeeding is not a recovery capability.** Only a *completed, timed, data-verified restore* counts [AEKB E9 — backup recovery testing practice; Own analysis for the acceptance wording].
2. Fail in a **controlled, per-feature** way: a dependency outage disables its feature, not the platform ([AEKB E10]: keep traffic-gating checks shallow; a Redis blip must not take every instance out).
3. Blast-radius containment: breakers, bulkheads and quotas are per tenant and per dependency [AEKB E5, E7].
4. Every recovery path is rehearsed in a drill with evidence.

## 2. Health model (fix for F-07)

| Probe | Checks | Used for |
|---|---|---|
| **Liveness** `/api/health/live` | process only (unchanged — correct today) | restart |
| **Readiness (traffic gate)** `/api/health/ready` | *can this instance serve core traffic*: SQL connectivity (cheap `SELECT 1`, short timeout), config loaded, not draining | remove from LB |
| **Dependency status** `/api/health/dependencies` (internal, authenticated) | Redis, Qdrant, ClamAV, agents, provider breakers | dashboards, alerts, feature flags — **not** traffic gating |
| **Startup** | migrations compatible (schema version ≥ min), keys loaded | delay readiness |

Dependency failures flip **feature degradation flags** (e.g. `uploads=degraded`), not readiness.

## 3. Single points of failure (SPOF) inventory & failure-behaviour matrix

### 3.1 Complete SPOF inventory **[Repo + Own]**

| Component | Current state in repo (`docker-compose.prod.yml` / code) | SPOF? | Target mitigation | Owner / dependency gate |
|---|---|---|---|---|
| **Docker host / VM** | Single host (unspecified) | **YES — total outage** | Multi-zone managed container platform (**[Primary Doc P11]**) | D-02, ES-7 |
| **Caddy reverse proxy / TLS** | ×1 replica, single `caddy_data` volume | **YES — total outage** | Managed LB + CDN/WAF across ≥ 2 AZs | ES-7 |
| **SQL Server** | External to Compose; edition/HA undefined (`SQLEXPRESS` used locally) | **YES — total outage & data loss** | Managed HA (zone-redundant) or SQL Server Standard Basic AG **[P8]** / Enterprise AG **[P7]** + PITR off-host backups | D-02, D-06, ES-7 |
| **Redis (combined state/counters)** | ×1 `redis:7.4-alpine`, 512 MB `noeviction`, local `redis_data` volume | **YES — auth/rate-limit/quota degradation** | Split cache (LRU, rebuildable) from state (replicated, AOF + replica failover) | ES-4, ES-7 |
| **Qdrant** | ×1 `qdrant/qdrant:v1.13.4`, local `qdrant_data` volume | **YES — RAG vector search outage** | Automated snapshots + tested rebuild-from-SQL/object-store path; replicated cluster when D-07 requires | D-07, ES-4, ES-7 |
| **ClamAV** | ×1 `clamav:stable`, local `clamav_db` volume | **YES — upload outage** | ×2 replicas + decouple from `/api/health/ready` (F-07) so only uploads degrade | ES-4, ES-5 |
| **Python agents (all 5)** | ×1 replica each (`--workers 2`), single shared service key | **YES — per-agent outage** | ≥ 2 replicas for interactive agents; async queue + retry for report/email; per-agent keys | ES-5, ES-7 |
| **Local file volume (`api_appdata`)** | Shared local Docker volume (when R2 unset) | **YES — single disk & pins to 1 host** | Make versioned object storage (R2/S3) mandatory in production | ES-5, ES-7 |
| **Background outbox worker** | Runs in-API (4× replicas sharing CPU, SQL lease) | No (leased), but shares API fate | Dedicated worker pool (≥ 2 replicas) | ES-5, ES-7 |
| **Secrets delivery** | Env vars in Compose; `AddKeyPerFile` present but unmounted **[Repo]** | **YES — operational/rotation risk** | Managed secret manager with redundant access + tested break-glass recovery | Phase 8.3, ES-7 |
| **DNS / Container registry / CI** | GitHub + external DNS (no registry pipeline yet) | **Partial — blocks recovery/deploys** | Immutable digest-pinned registry + IaC rebuild path | Phase 8.2, ES-10 |

### 3.2 Multi-zone failure behavior, failover, data durability & recovery dependencies

| Failure domain | Stateful dependency behavior | Automatic failover? | Data durability guarantee | Recovery dependency order |
|---|---|---|---|---|
| **Single availability zone (AZ) outage** | **API / workers / agents** on managed container platform (**[Primary Doc P11]** reference: stateless replicas spread across 3 AZs; ephemeral storage lost on shutdown). **SQL Server**: sync-commit HA pair fails over automatically (Enterprise AG **[P7]** or Standard Basic AG **[P8]** — note Basic AG has no readable secondary; Express has **no HA**). **Redis state**: managed replica promoted. **Qdrant**: survives only if replicated across AZs; otherwise unavailable until rebuilt/restored on surviving AZ. **Object storage (R2/S3)**: inherently multi-AZ/durable (verify provider SLA). | **Yes** for stateless compute + HA SQL/Redis; **No** for single-node Qdrant/ClamAV | Sync-commit SQL = RPO ≈ 0 on clean AZ failover (*if configured*); async = non-zero loss; **must be verified in ES-9** | 1. Cloud LB routes around dead AZ → 2. SQL primary available → 3. Redis state available → 4. API readiness green → 5. Workers reclaim expired SQL leases → 6. Qdrant/ClamAV catch up |
| **Full region outage** | Everything in primary region offline; requires off-host/cross-region backup & IaC rebuild. | **No** (manual DR activation — unless multi-region purchased; not justified now) | Async cross-region log shipping / geo-redundant backup (proposed RPO ≤ 15 min) | 1. Secret manager / DNS → 2. Network & IAM (IaC) → 3. Restore SQL PITR + `CHECKDB` → 4. Restore object storage access → 5. Redis state starts fresh/warm → 6. Start API/workers → 7. Rebuild Qdrant from SQL+objects (parallel after API up) → 8. Smoke + isolation suite → 9. Cut DNS |
| **Single-tenant logical corruption (admin delete)** | Live pool DB healthy for all other tenants. | N/A | PITR log chain (proposed RPO ≤ 15 min) | Restore pool DB to **isolated staging** → extract/diff Tenant A rows → operator review → selective replay → verify **TI-16** |

> [!WARNING]
> **Platform monitoring note [Primary Doc P11]:** Managed platforms (e.g., Azure Container Apps) do **not** automatically send application-level alerts on a zone outage; rely on external synthetic probes + cloud Service Health alerts.

### 3.3 Failure-behaviour matrix (required behaviour → required test)

| Failure | Required behaviour | Detection | Recovery | Test (S13) |
|---|---|---|---|---|
| **One API instance crashes** | LB removes within ≤ health interval; in-flight requests retried by client only if idempotent; no tenant data loss (stateless); autoscaler replaces | LB/target health, restart count | auto | kill instance under S2: error spike ≤ budget, auto-recovers |
| **Redis (cache) down** | fail **open** to SQL; latency up, bounded by concurrency limiter; alert | Redis health, hit ratio→0 | restart/failover | no 5xx beyond budget |
| **Redis (state) down** | rate limits/quotas: sensitive endpoints fail **closed** (auth throttling uses local conservative limiter), AI requests rejected with 503 + `Retry-After` while SQL-based quota is authoritative; reads continue | counter errors | replica promotion | auth abuse test still limited; reads OK |
| **SQL Server overloaded** | request concurrency limiter + queue timeout shed load (429/503), long-running tenants throttled first (per-tenant limit), reports paused, pool saturation never reaches server collapse | DB waits, pool util, p95 | scale-up/optimise; failover if needed | S5 stress: controlled shedding |
| **SQL primary failure** | HA failover; EF retry/connection retry; RTO target (proposal below) | AG/platform events | automatic failover | failover under load |
| **Qdrant down** | chat/RAG falls back to **no-retrieval mode with explicit user notice** or SQL lexical fallback (exists, **[Repo]**) only if isolation-equivalent; uploads still accepted, ingestion queued | health, error rate | restart/restore snapshot | RAG endpoint returns degraded, not 500/fake data (AGENTS.md: never fake 200 fallback) |
| **AI provider down / rate limited** | per-tenant+provider breaker opens; return explicit error `ai_unavailable` (no fake data); optional **tenant-approved fallback provider** (only with BYOK/consent); queue retries with full-jitter and bounded budget [AEKB E7]; quota refunded | provider error ratio | breaker half-open | provider-stub outage |
| **Agent crash / overload** | ≥ 2 replicas; in-flight job retried only if idempotent; queue depth autoscale | agent health, queue age | auto | kill agent under S8 |
| **Background worker crash** | SQL lease expiry (180 s default **[Repo]**) lets another worker reclaim; at-least-once with idempotency keys | oldest-pending age | auto | kill worker mid-batch: no duplicate send, none lost |
| **Traffic spike** | autoscale + limiter + queue; non-critical work deferred; static assets from CDN | in-flight ratio, queue age | auto | S4 |
| **One tenant floods** | tenant bucket rejects (429) before DB; tenant bulkheads; others unaffected | per-tenant rate dashboards | auto + support | S12 |
| **ClamAV down** | uploads rejected/queued with clear message; all other routes unaffected | scanner health | restart | upload attempt ⇒ controlled 503 for that route only |
| **Object storage outage** | file ops 503; metadata reads OK | storage errors | provider | |
| **Bad deployment** | canary SLI gate halts; automatic rollback; N-1 schema compat | canary SLI | rollback | S14 |
| **Region/zone loss** | zone-redundant tiers continue; region loss ⇒ DR procedure | platform | DR runbook | annual game day |

## 4. Backup and restore design

| Data | Backup | Restore proof | Notes |
|---|---|---|---|
| SQL Server (pool) | full + differential + **log backups** (PITR) off-host, encrypted, immutability/retention policy | **timed restore to point-in-time**, then `DBCC CHECKDB`, row-count + checksum spot checks, app smoke + isolation suite on restored DB | local drill exists (`backup-restore-report.md`, SQLEXPRESS/2022) — **not off-host, not PITR, not timed to a target** (Phase 8.5 closes part) |
| SQL silo DBs | same, per DB | per-tenant restore drill | |
| **Single-tenant logical restore (pool)** | scheduled tenant export (BCP/SQL scripts keyed by `CompanyId`) + PITR-restore-to-staging-then-copy procedure | restore tenant A into staging; verify B absent; replay into prod behind approval | never restore over the shared pool |
| Qdrant | snapshots (script exists, snapshot only) + **rebuild-from-source** path (SQL chunks + object store) | restore a snapshot **and** rebuild; compare counts and sampled search results | rebuild path is the real safety net [Own] |
| Redis | state instance: AOF/replica; cache: none (rebuild) | failover drill; counters acceptable to lose within defined window | |
| Object storage | versioning + cross-region/replica copy + lifecycle | restore deleted object by version | |
| Secrets/keys | secret manager backups, **key-recovery runbook** (tests exist for AI key recovery **[Repo]**) | rotation + recovery drill | |
| IaC / config | in Git | rebuild env from scratch drill | |

**Evidence for "restore verified":** restore log with start/end timestamps, source backup ID + timestamp, `CHECKDB` output, checksums, smoke/isolation results, achieved RTO/RPO vs target, operator and reviewer sign-off. A backup without such a drill is recorded as **UNVERIFIED**.

## 5. Proposed RTO / RPO targets vs. currently verified recovery capabilities

> [!IMPORTANT]
> **Verified recovery capabilities today = LOCAL SQL RESTORE ONLY.** Neither off-host backup, PITR log-chain restore, Qdrant restore/rebuild, Redis failover, single-tenant restore, nor timed RTO/RPO drills have been verified. **No RTO or RPO below may be promised to customers until measured in ES-9.**

| Tier / Scenario | Proposed RPO (target — D-06) | Proposed RTO (target — D-06) | Mechanism | **Currently verified?** |
|---|---|---|---|---|
| Pool (default), zone failure | ≤ 5 min (sync-commit targets ≈ 0) | ≤ 30 min | zone-redundant DB + auto failover (**[P7/P8/P11]**) | **NO — unverified** (no HA topology provisioned) |
| Pool, region loss / catastrophic corruption | ≤ 15 min | ≤ 4 h | cross-region log shipping/geo-restore + IaC rebuild | **NO — unverified** (local drill only in `backup-restore-report.md`) |
| Single-tenant logical corruption (user error) | ≤ 15 min (PITR) | ≤ 2 h | tenant PITR restore to staging → selective copy (TI-16) | **NO — unverified** |
| Silo (enterprise) | per contract | per contract | dedicated HA/DR | **NO — tier not built** |
| Qdrant vector index | rebuildable from SQL/objects | ≤ 8 h rebuild (hypothesis) | snapshot + full rebuild from source chunks | **NO — unverified** (script only *downloads* snapshot; does not restore **[Repo]**) |
| Redis state | counters volatile within window | ≤ 15 min | replica promotion / AOF | **NO — unverified** |

## 6. Disaster scenarios and acceptance

| Scenario | Acceptance |
|---|---|
| Accidental mass delete by a tenant admin | tenant PITR restore into staging, verified diff, selective restore, within RTO; audit entries |
| Ransomware / DB corruption | restore from immutable off-host backup, new credentials, integrity checks |
| Loss of primary zone | automatic failover; SLO-measured impact; no manual DNS surgery |
| Loss of secrets manager access | break-glass procedure tested |
| Loss of the Git/CI host | image registry + IaC rebuild path |

## 7. Business continuity

Status page, customer comms templates, on-call rota (D-08), incident roles (commander, comms, scribe), severity matrix (Sev-0 = suspected cross-tenant exposure → immediate, legal/DPO notification path), post-incident review within 5 business days, game day twice a year.

## 8. Acceptance criteria (ES-9)

- Off-host encrypted backups running; alert if no successful backup/log-backup within window.
- ≥ 1 successful timed PITR restore, ≥ 1 single-tenant restore, ≥ 1 Qdrant rebuild, ≥ 1 object-version restore, ≥ 1 full-environment rebuild — each with evidence bundle.
- Achieved RTO/RPO documented vs targets; gaps ticketed.
- Failure matrix (§3) executed with passing results or accepted risks signed by the owner.

## 9. External dependencies

Off-host/cross-region storage account, HA-capable SQL offering and license, secret manager, on-call tooling, named incident commander roster.
