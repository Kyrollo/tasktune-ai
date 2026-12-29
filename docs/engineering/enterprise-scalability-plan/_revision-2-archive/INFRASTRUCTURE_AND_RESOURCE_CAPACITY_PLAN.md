# Infrastructure and Resource Capacity Plan

**Status:** PLANNING ONLY · Parent: [Master Plan](TASKTUNE_ENTERPRISE_SCALABILITY_MASTER_PLAN.md)

> [!IMPORTANT]
> **No capacity number in this document is measured.** The only numbers taken from the repository are the current compose limits (marked **[Repo]**). Everything else is a **PROVISIONAL hypothesis** that exists only to give ES-8 something to falsify. Provisional values must never be quoted as capacity, SLA or price.

## 1. Orchestration decision (ADR-003) — Kubernetes or simpler?

| Option | Fits TaskTune today? | Pros | Cons / cost |
|---|---|---|---|
| A. Single host Docker Compose (**current**) | Dev/staging, tiny production | simplest; already hardened | host = SPOF; `api_appdata` volume pins to one host; no rolling/zero-downtime; no autoscale |
| B. **Compose/Swarm-less multi-host via managed container platform** (e.g. Azure Container Apps / AWS ECS-Fargate / Google Cloud Run + managed SQL/Redis) | **Best fit for first production** **[Own]** | rolling revisions, health-gated traffic, autoscale on HTTP/CPU/queue, no cluster admin; keeps containers as-is | cloud lock-in at the edges; per-service cost model; some features (private networking, sidecars) vary by vendor |
| C. Managed Kubernetes (AKS/EKS/GKE) | Only if triggers below are met | namespaces/quotas for cells, HPA/KEDA, mature ecosystem | needs platform skills, upgrade/CVE burden, networking/policy ownership; high fixed cost for a small team |
| D. Self-managed multi-host VMs + Compose/Nomad | Fallback if cloud budget impossible | cheap | you build rollout/health/failover yourself |

**Recommendation:** **B** (managed container platform — e.g. Azure Container Apps as reference, which supports stateless 3-AZ zone redundancy and separate Startup/Liveness/Readiness probes **[Primary Doc P11, P12]**) for the first production topology, with images and config kept orchestrator-neutral (12-factor env, health endpoints, no host paths) so **C** remains a mechanical migration. **Do not adopt Kubernetes now.** Revisit when **at least two** hold: (1) ≥ ~10 independently scaled services/workers needing fine-grained scheduling; (2) silo tier with per-tenant namespaces/quotas needed for ≥ several tenants; (3) need for custom operators/service mesh; (4) a staffed platform owner exists; (5) cost of B exceeds C at measured steady-state. AEKB returned only generic Kubernetes concept text, **no decision rule [Gap]**; this is **[Assumption / Own]** and is also an **owner decision (D-02)** because the staging/orchestrator owner is still unnamed in `DECISIONS_REQUIRED.md` **[Repo]**.

## 2. Target topology (production, pool tier)

```mermaid
flowchart TB
  CDN[CDN / WAF<br/>static assets, DDoS, TLS] --> LB[Load balancer<br/>health-gated, multi-zone]
  LB --> API1[API pool<br/>stateless, min 2-3, autoscaled]
  API1 --> SQL[(SQL Server<br/>HA primary + secondary, PITR)]
  API1 --> RC[(Redis cache<br/>LRU)]
  API1 --> RS[(Redis state<br/>noeviction/AOF, replica)]
  API1 --> QD[(Qdrant<br/>replicated or snapshot-restorable)]
  API1 --> OBJ[(Object storage<br/>R2/S3, versioned)]
  API1 --> JQ[[Job queue<br/>SQL outbox -> broker later]]
  JQ --> WK[Worker pool<br/>outbox, reports, ingestion, metering]
  JQ --> AGW[AI worker pool<br/>per-agent autoscale]
  AGW --> LLM[(LLM providers)]
  API1 & WK & AGW --> OTEL[OTel collector] --> MON[(Metrics / logs / traces)]
```

Design rules: API stateless (no local volume), **separate deployables** for API / outbox+jobs workers / each agent, **object storage mandatory** in production (closes F-12), CDN for the SPA (Caddy keeps TLS/static only in dev/small), multi-zone only where justified (§6).

## 3. Resource model — what must be measured per service

| Service | Metrics (exact) | Source | Scale signal (provisional rule) | Hard limit to protect |
|---|---|---|---|---|
| API | CPU avg/p95/sat, working set, GC pause %, threadpool queue length, req/s, in-flight requests, 4xx/5xx, p50/95/99, per-endpoint | .NET runtime metrics + OTel | scale out at CPU p95 > ~60–65 % **or** in-flight > threshold **or** p95 breach (tuned in ES-8) | memory limit 2 GB **[Repo]**; max in-flight (concurrency limiter) |
| SQL Server | CPU, batch req/s, waits (THREADPOOL, LCK_*, PAGEIOLATCH, WRITELOG), user connections, buffer cache hit/page life, IOPS/latency, tempdb, log %, DB size growth, blocked processes | DMVs / platform metrics | vertical step-up before threshold; alert at 70 % sustained CPU | connection ceiling vs `max worker threads` |
| Redis (cache) | used_memory, hit ratio, evictions, ops/s, latency p99, connected clients | `INFO` (note `CONFIG`/`KEYS` disabled **[Repo]**; use metrics exporter) | memory > 70 % | maxmemory |
| Redis (state) | memory, AOF rewrite, replication lag, key count by prefix | same | memory > 60 % | **noeviction** write errors |
| Qdrant | RAM resident, disk, segments/indexing, search p95/p99, points/collection | Qdrant metrics endpoint | RAM > 70 %, p95 breach | RAM = vector+payload index footprint |
| Agents | in-flight, semaphore wait time, queue depth (future), exec time per agent, provider latency/error, tokens | OTel + provider headers | queue-depth/age, not CPU, drives autoscale | provider rate limits, cost budget |
| AI providers | tokens in/out, req/min, 429 rate, cost USD, per tenant | gateway metrics | 429 > 1 % | provider quota |
| Network | throughput, retransmits, egress per service, LB 5xx/target errors | platform | — | egress allow-list |
| Storage | DB size, object bytes per tenant, backup size/duration, log volume/day | platform + usage meter | 80 % capacity | quota |
| Application | req/s per tenant, active users, error budget burn | OTel | burn-rate alerts | SLO |

**Memory-leak detection:** soak test (ES-8) records working set at 15-min intervals; slope > 0 after warm-up for ≥ 4 h without matching load ⇒ defect. GC counts/heap-size trends exported.

## 4. Current repository resource settings vs. proposed profiles

### 4.1 Current repository settings (**verbatim [Repo]** — `docker-compose.prod.yml` & `Program.cs`)

*(Kept strictly separate from proposed profiles below. Unspecified values are **unbounded in Compose today**.)*

| Service | Replicas | CPU limit | Memory limit | PIDs limit | Notes / app-level limits |
|---|---|---|---|---|---|
| `caddy` | 1 | *unset* | *unset* | 256 | single TLS/proxy container |
| `api` | 4 | `2.0` | `2G` | 512 | `MaxPoolSize` forced ≥ 200/proc (→ 800 total), `CommandTimeout(30)`, `TenantAiConcurrencyGate` 12/tenant/proc (→ 48), rate limiters: auth 8/5 m/IP, ai 30/m/user, upload 12/m/user |
| `agent-chatbot` (8001) | 1 | *unset* | *unset* | 256 | `uvicorn --workers 2`, `AGENT_MAX_CONCURRENCY=24` |
| `agent-guidance` (5050) | 1 | *unset* | *unset* | 256 | `uvicorn --workers 2`, `AGENT_MAX_CONCURRENCY=24` |
| `agent-progress` (8003) | 1 | *unset* | *unset* | 256 | `uvicorn --workers 2`, `AGENT_MAX_CONCURRENCY=24` |
| `agent-report` (8004) | 1 | *unset* | *unset* | 256 | `uvicorn --workers 2`, `AGENT_MAX_CONCURRENCY=16` |
| `agent-email` (8005) | 1 | *unset* | *unset* | 256 | `uvicorn --workers 2`, `AGENT_MAX_CONCURRENCY=16` |
| `qdrant` (`v1.13.4`) | 1 | *unset* | *unset* | 256 | local `qdrant_data` volume, API key env |
| `redis` (`7.4-alpine`) | 1 | *unset* | *unset* | 128 | `--maxmemory 512mb --maxmemory-policy noeviction`, AOF on |
| `clamav` (`stable`) | 1 | *unset* | *unset* | 256 | local `clamav_db` volume |
| SQL Server | external | *undefined* | *undefined* | — | local tests: SQLEXPRESS 2025 / SQL 2022 container |

### 4.2 Proposed resource profiles (**ALL PROVISIONAL — ASSUMPTIONS, NOT TESTED**)

Every numeric assumption below is a **planning hypothesis** pending owner confirmation (**D-01**) and ES-8 benchmark validation.

| Dimension | Development | Small (Pilot) | Medium (Growth) | Large (Scale) | Enterprise (Tiered/Silo) |
|---|---|---|---|---|---|
| **Assumption: tenants** | 2–3 seeded | 5–20 | 20–150 | 150–1,000 | 1,000+ (plus silo tenants) |
| **Assumption: active users (MAU)** | 1–5 | 50–300 | 300–3,000 | 3,000–25,000 | 25,000+ |
| **Assumption: peak concurrent users** | ≤ 5 | 25–50 | 50–250 | 250–1,000 | 1,000+ (tested staged) |
| **Assumption: avg / peak req/s** | < 5 | 5 / 25 | 25 / 150 | 150 / 600 | 600+ |
| **Assumption: AI calls/day** | < 50 | 500–2k | 2k–25k | 25k–200k | 200k+ |
| **Assumption: DB / object storage** | < 1 GB | 5–25 GB / 20 GB | 25–200 GB / 200 GB | 200 GB–1 TB / 2 TB | > 1 TB (tiered/silo) |
| **Proposed API** | 1 inst | 2 inst (rolling) | 3–4 inst | autoscale 4–N | shared pool + optional cell |
| **Proposed Workers** | in-API | 1 dedicated | 2 dedicated | autoscale 2–N | dedicated per cell |
| **Proposed Agents (each)** | 1 | 1–2 (interactive ≥ 2) | 2 (queue-autoscaled) | autoscale per agent | dedicated per cell |
| **Proposed SQL Server** | Express/container | Managed single + PITR (NOT Express **[P7]**) | Managed HA / Standard Basic AG+ **[P7/P8]** | Managed HA + read replica (Enterprise/Azure SQL) | Pool HA + silo DB per contract |
| **Proposed Redis** | 1 small | 1 combined (AOF) | Cache (LRU) + State (replicated) | Managed clustered | + dedicated silo keyspace/inst |
| **Proposed Qdrant** | 1 small | 1 (snapshot+rebuild) | 1–2 replicated (`is_tenant: true` **[P9]**) | Replicated cluster (consider ≥ v1.16 tiered **[P9]**) | + dedicated shard/collection |
| **Proposed Storage** | local | Object store (versioned) | Object store (versioned + lifecycle) | Object store + cross-region copy | + dedicated bucket/prefix |

### 4.3 How each profile is validated before being recommended

A profile moves from `PROVISIONAL` → `RECOMMENDED` **only** after all four conditions hold:
1. Run the matching ES-8 scenario suite (S2, S3, S4, S6 ≥ 8 h, S11, S12) on that exact topology (IaC parity).
2. Extract: *Minimum* (smallest config meeting SLO at 25 % stage load), *Recommended* (meets SLO at 100 % stage load with ≥ 30 % headroom), *Peak* (spike ceiling), *Max safe operating range* (~70 % of knee point), and *Scaling threshold* (signal restoring headroom before knee).
3. Verify memory slope ≈ 0 over soak, DB connection budget ≤ 60 % of safe limit, and 0 isolation-canary failures.
4. Store outputs under `docs/engineering/artifacts/es-8/capacity-results/<run-id>/` and regenerate the table from artifacts — never edit numbers by hand.

## 5. Cost allocation model (formula, keys & reporting — no invented prices)

\[
\text{cost per active user} = \frac{C_{\text{fixed}} + C_{\text{compute}}(\text{load}) + C_{\text{db}} + C_{\text{storage}} + C_{\text{egress}} + C_{\text{AI}}}{\text{monthly active users}}
\]

| Cost pool | Attribution key | Measurement source | Output granularity |
|---|---|---|---|
| **AI provider spend (`C_AI`)** | Direct per `companyId` (tokens in/out × provider price list) | Existing `TenantUsageMeterService` / `MonthlyAiTokenLimit` **[Repo]** | per company, per agent, per active user |
| **Object storage (`C_storage`)** | Direct per `companyId` (stored bytes + egress) | `TenantStorageCapacityService` + bucket prefix `t/{companyId}/` | per company, per GB-month |
| **Compute (`C_compute`: API, workers, agents)** | Proportional by tenant request-seconds & agent job-seconds | OTel traces / job ledger (sampled or aggregated off-Prometheus) | per company, per workload class |
| **Database (`C_db`)** | Proportional by tenant logical reads / DB CPU time | Query Store / app-logged DB duration by `companyId` | per company, per workload class (OLTP vs reports) |
| **Fixed / shared (`C_fixed`: LB, WAF, Redis, Qdrant, observability, backups)** | Even split *or* weighted by active seats/tier (owner choice) | Cloud billing tags (`env`, `service`, `tier`) | per tier, per active user |

- **No invented dollar figures:** provider/cloud price lists are supplied by the owner (D-02). Report **ranges** until ≥ 3 months of real production telemetry exist.
- **Cost guards:** billing budget alerts per environment; per-tenant AI spend hard-stop (exists) + global kill switch; **no external spend or provisioning without explicit owner approval**.

## 6. Single points of failure and HA decisions

| Component | Today [Repo] | Target | Justified when |
|---|---|---|---|
| Edge/LB | Caddy ×1 | managed LB + CDN, ≥ 2 zones | production launch |
| API | 4 replicas, 1 host | ≥ 2 instances across 2 zones, rolling | production launch |
| SQL Server | undefined | HA (Always On AG / managed zone-redundant) + PITR | production launch; this is the largest single risk |
| Redis | ×1 | replicated + persistence for state; cache can be rebuilt | before relying on distributed limits for abuse protection |
| Qdrant | ×1 | snapshot-based restore tested; replicate when RAG is business-critical | decision D-07 (RAG criticality); AEKB gap |
| Agents | ×1 each | ≥ 2 per agent for chat/guidance; queue-backed for report/email | before high AI traffic |
| ClamAV | ×1 | ×2, uploads degrade gracefully (see HA plan) | before upload SLO |
| Object storage | optional R2 | mandatory, versioned, cross-region copy for DR | production launch |
| Multi-zone | none | yes for API/DB/LB; multi-region **not** justified until RTO/RPO or residency demands it | owner decision |

## 7. Vertical vs horizontal

Horizontal: API, workers, agents (stateless). Vertical first: SQL Server primary (until D10/D16 triggers), Qdrant RAM. Redis: vertical + replica. Rule: never scale a stateless tier horizontally if the bottleneck is SQL — it only increases connection pressure (F-10); scale-out thresholds are paired with a connection budget (`replicas × MaxPoolSize ≤ ~60 % of safe DB connections`, safe value measured in ES-3).

## 8. Environment/resource acceptance

- Resource limits declared for **every** container/task (no unbounded).
- Dashboards show §3 metrics for all services, per environment.
- ES-8 report fills Minimum/Recommended/Peak/Max-safe/Threshold for each profile or marks it `NOT MEASURED`.
