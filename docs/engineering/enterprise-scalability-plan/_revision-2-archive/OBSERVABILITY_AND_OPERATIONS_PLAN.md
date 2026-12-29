# Observability and Operations Plan

**Status:** PLANNING ONLY · Parent: [Master Plan](TASKTUNE_ENTERPRISE_SCALABILITY_MASTER_PLAN.md) · Extends Phase 8.9 (**not authorized / not started**; it does not replace it).

## 1. Starting point [Repo]

- Serilog console + local file only; no OpenTelemetry/Prometheus/`/metrics`/`Meter`/`ActivitySource` in the API project; no correlation-ID middleware found; `deploy/monitoring/alerts.yml` has 6 rules whose metrics are **not emitted** (finding F-05); `docs/operations/observability.md` documents intended fields (`correlationId`, `companyId`, `userId`, `route`, `statusCode`, `elapsedMs`) and redaction rules that are not yet implemented.
- Therefore the first goal is **make the already-written alerts real**, then add SLO-based alerting.

## 2. Decision: OpenTelemetry-first (ADR-008)

| Layer | Choice | Rationale |
|---|---|---|
| Instrumentation | **OpenTelemetry SDK** (.NET: ASP.NET Core, HttpClient, SqlClient/EF, Redis, runtime; Python: FastAPI, httpx, logging) | vendor-neutral; OTLP spec in AEKB [E18, spec only]; one correlation model across API→agents |
| Transport | OTLP → **OTel Collector** (batching, redaction processor, tail sampling) | central place to scrub tenant data |
| Metrics | Prometheus-compatible store (self-hosted Prometheus/Mimir or managed) | existing `alerts.yml` is PromQL |
| Logs | JSON structured logs → collector → Loki/ELK/managed | replace local file sink |
| Traces | Tempo/Jaeger/managed | |
| Dashboards | Grafana | |
| Errors | Sentry or equivalent (optional, scrubbed) | |
| Hosted vs self-hosted | **owner decision (D-09)**: managed observability reduces ops load; self-hosted lowers cost but adds another system to run | |

AEKB gave the OTel specification only and no operational guidance for tool selection **[Gap]**; tool choices are **[Own analysis]**.

## 3. Telemetry contract

**Correlation:** `traceparent` (W3C) + `X-Correlation-ID` accepted/generated at the edge, propagated API → agents → providers (outbound to providers only as a hashed id). Returned to clients in responses for support.

**Log fields (JSON):** `ts, level, service, version, env, traceId, spanId, correlationId, companyId, userId(hash/ID), route(template), method, status, durationMs, errorCode`. **Never**: passwords, JWT/refresh tokens, service keys, API keys, prompt/email bodies, document text, raw SQL parameters, full IPs in long-retention stores.

**Tenant-safe observability rules:**

1. `companyId` allowed in **logs and traces** (support needs it); **forbidden as a Prometheus label** on high-cardinality series (cardinality + leakage). Per-tenant metrics come from **bounded top-K** series (e.g. top 50 tenants) or from the usage meter/SQL, plus exemplars linking to traces.
2. Dashboard/log access RBAC: engineers see *aggregate* by default; tenant-scoped views require a ticket reference and are audited. Customers never access shared dashboards.
3. Collector **redaction processor** drops forbidden keys and regex-matches secrets/emails in attributes; a CI test sends canary secrets/PII and asserts absence downstream.
4. Retention: logs 30 d hot / 90 d cold, traces 7–14 d, metrics 13 months aggregates — **provisional, align with privacy policy (D-10)**.
5. Support impersonation events logged to the **tenant-visible audit** trail.

## 4. Metrics catalogue (emit and dashboard)

| Area | Metrics |
|---|---|
| HTTP | `http.server.request.duration` (route template, status class), in-flight requests, request size; rate-limit rejections (reason) |
| Runtime | CPU, working set, GC pause/count, threadpool queue length/threads, exceptions/s |
| SQL | EF command duration histogram (by operation class), ADO pool in-use/idle/wait, timeouts, retries, deadlock victims, `CACHESTORE_SESSION_CONTEXT` memory (**[Primary Doc P1]**), RLS `sys.security_policies.is_enabled` check; DB-side waits via exporter |
| Fairness | Per-tenant normalized goodput & Jain fairness index, noisy-tenant 429 ratio (exported off-Prometheus via bounded top-K / job ledger, never unbounded `companyId` label) |
| Redis | command latency, errors, memory/evictions/hit ratio, rate-limiter allow/deny |
| Qdrant | search latency, error rate, memory, segments |
| Agents | requests, in-flight, semaphore wait, execution time per agent, provider latency/error/429, tokens in/out, cost |
| Queues/jobs | depth, oldest age, attempts, dead-letters (**existing names kept: `tasktune_outbox_dead_letter_count`, `tasktune_system_email_*`**), lease reclaim count |
| Quotas | AI quota reservations/settlements/refunds, seat/storage utilisation (bounded cardinality) |
| Security | ThreatGuard blocks, auth failures, MFA events, **isolation canary result** (synthetic tenant-A-vs-B probe every minute in prod: must always be "denied") |
| Business | active tenants/users, jobs/day (aggregate) |
| Cost | tokens × price, storage bytes, egress |
| Synthetic | external probes for login, create-task, chat (stub) — from outside the platform |

## 5. SLOs and burn-rate alerts (ADR-008, [AEKB E8])

SLIs derived from §4: availability (good = non-5xx within latency threshold), latency, job freshness, AI acceptance success, backup freshness.

Alert design: **multi-window, multi-burn-rate** — a fast-burn page (short + long window must both exceed the burn factor), a slower-burn page, and a long-window ticket. The AEKB passages (`chunk_136602`, `BOOK-OPS-003::chunk_335084`) support the *principle* (naive thresholds page on blips and miss slow burns). The **specific burn factors and windows are not taken from AEKB in this plan** (I did not verify them in the retrieved text); they are to be set from the SRE Workbook primary text and the owner-approved SLO in ES-6 **[Gap]**.

| Alert | Type | Action |
|---|---|---|
| Availability/latency SLO burn (fast/slow) | page / ticket | runbook RB-01 |
| CPU saturation sustained (per service, e.g. > 85 % for 10 m, provisional) | ticket → page if SLO burning | scale/investigate |
| Memory > 85 % or slope up for 2 h | ticket | leak triage |
| DB: pool > 80 %, THREADPOOL waits, blocked > 5 s, deadlocks > 0, log > 80 % | page when SLO impact | RB-DB |
| p95/p99 regression vs baseline | ticket | |
| 5xx / error spike (per route class) | page on burn | |
| Queue backlog: oldest age > bound, dead-letter > 0 | ticket (existing alerts retained) | RB-QUEUE |
| Redis down / memory > 80 % / evictions > 0 on state | page | RB-REDIS |
| Qdrant down / p95 breach / RAM > 80 % | page/ticket | RB-QDRANT |
| AI provider error ratio or 429 > threshold; breaker open > N min | page if > X % of tenants affected | RB-AI |
| Tenant-specific abnormal usage (z-score vs own history; > quota ×N) | ticket + auto-throttle | abuse runbook |
| Storage > 80 % (DB, object, logs, backups) | ticket | |
| **Isolation canary fail / RLS policy disabled / `IgnoreQueryFilters` allow-list violation in prod** | **Sev-0 page** | RB-SECURITY |
| Backup/log-backup missed; restore drill overdue | ticket | |
| Certificate expiry < 21 d; dependency CVE critical | ticket | |

Each alert has: owner, severity, runbook link, dashboard link, tested trigger (alert-rule unit tests with `promtool test rules`, plus a staging fire-drill).

## 6. Dashboards

1. Executive/SLO (availability, latency, error budget remaining).  2. Request lifecycle (edge → API → DB).  3. DB health.  4. Redis/Qdrant.  5. AI (per provider, per agent, cost).  6. Queues/jobs.  7. Tenant fairness (top-K tenants by usage, quota proximity).  8. Security/isolation.  9. Deploy/canary.  10. Capacity & cost.

## 7. Incident management

Severity: Sev-0 (suspected cross-tenant exposure, data loss), Sev-1 (platform outage / SLO fast burn), Sev-2 (degradation), Sev-3. Roles, 24×7 vs business-hours decision (D-08), paging tool, comms, evidence preservation (log snapshot, hash), legal/DPO notification checklist for Sev-0, blameless review. Runbooks stored in `docs/operations/runbooks/` (RB-01…); each rehearsed at least once.

## 8. Request lifecycle trace (target)

```mermaid
sequenceDiagram
  participant B as Browser
  participant E as Edge/LB
  participant A as API
  participant S as SQL
  participant R as Redis
  participant Q as Job queue
  participant G as Agent
  B->>E: HTTPS (traceparent?)
  E->>A: + X-Correlation-ID
  A->>A: AuthN, tenant ctx, per-tenant limiter
  A->>R: bucket check (companyId key)
  A->>S: query under RLS ctx
  alt AI request
    A->>S: reserve quota (atomic)
    A->>Q: enqueue job (202 Accepted + job id)
    Q->>G: signed envelope (traceparent)
    G-->>Q: result / error
    Q->>S: settle/refund quota, store result
    B->>A: poll / SSE job status
  else normal
    A-->>B: response + correlation id
  end
```

## 9. Acceptance (ES-6)

All §4 metrics visible for every service in staging; existing 6 alert rules proven to fire via synthetic data; burn-rate alerts rule-tested; redaction canary test green; per-tenant series cardinality bounded and measured; isolation-canary probe running; on-call drill completed once with a recorded timeline.
