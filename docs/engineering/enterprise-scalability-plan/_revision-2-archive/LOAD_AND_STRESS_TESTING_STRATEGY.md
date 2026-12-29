# Load and Stress Testing Strategy

**Status:** PLANNING ONLY · Parent: [Master Plan](TASKTUNE_ENTERPRISE_SCALABILITY_MASTER_PLAN.md)

> [!IMPORTANT]
> The user levels (50 … 1,000+ concurrent users) are **test targets, not capacity claims.** No run has been executed for this plan. Existing `load/k6-ramp-5000.js` is a single-tenant, single-credential ramp with p95 < 300 ms; it is a starting point, not evidence.

## 1. Tool choice

| Tool | Verdict |
|---|---|
| **k6** (recommended) | scripting in JS (team already uses JS), scenarios/executors (arrival-rate = open model), thresholds as pass/fail, Prometheus/OTel output, runs in CI; already present in repo. AEKB gave only generic load-test planning guidance [E15], no k6 specifics **[Gap]** → re-verify executor semantics against k6 docs in ES-8. |
| Locust / Gatling / JMeter | acceptable alternatives; no reason to switch. |
| Browser-level (Playwright) | only for a handful of end-to-end user journeys; not for volume. |

Use **open-model (constant/ramping arrival rate)** for capacity and spike tests (closed-model VU ramps hide saturation because slow responses reduce offered load), and VU-based closed model only for session realism.

## 2. Preconditions (without these, results are invalid)

1. Dedicated isolated **perf environment** with production-like topology/edition; never production; never shared with other tests.
2. **Synthetic multi-tenant dataset** generator (deterministic seed): *N* tenants with a distribution — many small, some medium, a few large, one "whale" — realistic users/projects/tasks/documents/vectors. Data volume at least the 12-month forecast.
3. Load generators on separate hosts; clock-synchronised; generator CPU < 70 %.
4. Telemetry (ES-6) live: without per-service metrics a run is not accepted.
5. **AI provider stub** (deterministic latency/error profile, token counts) for capacity runs; a small, budget-capped run against the *real* provider to validate behaviour (owner approval + spend cap).
6. Email/payment providers stubbed; no real external sends.
7. Auth: per-tenant users with pre-generated tokens + realistic refresh; login storms tested separately (rate-limit behaviour).

## 3. Workload model (6 explicit classes) — all proportions are **ASSUMPTIONS** to replace with production telemetry

| Class | Operations & endpoints | Share (assumption) | Think time | Payload / cost profile | Dominant resource |
|---|---|---|---|---|---|
| **1. Interactive reads** | dashboard summaries, paged task/project lists, notifications, attendance/leave views | ~60 % | 3–15 s | JSON 5–50 KB | SQL read IOPS, API CPU, Redis cache |
| **2. Interactive writes** | create/update task, comment, attendance check-in, leave request, role edit | ~20 % | 10–30 s | JSON 1–10 KB | SQL writes/locks, RLS write guard, cache invalidation |
| **3. AI interactive** | chatbot (RAG + LLM), task guidance, progress tracking | ~8 % | 20–60 s | 1–4 KB prompt, 500–2k tokens out (stubbed latency 2–30 s) | Agent concurrency, provider rate/cost, Qdrant search |
| **4. Reports & exports** | agent-4 report generation, CSV/PDF export download | ~3 % | minutes | large aggregate SQL + file output 0.5–10 MB | SQL CPU/memory/tempdb, object storage egress |
| **5. Uploads & ingestion** | file upload → ClamAV scan → R2/S3 write → text extract → chunk/embed → Qdrant upsert | ~2 % | minutes | 100 KB–25 MB (mix: PDF/DOCX/image) | ClamAV CPU, network ingress, Qdrant writes, embedding API |
| **6. Background jobs** | email outbox lease/send (stub SMTP), AI quota settlement, usage metering, webhook ingestion | ~7 % (async events) | continuous | small DB transactions | SQL outbox polling/locks, worker pool |

Each scenario asserts **functional correctness** (status, payload invariants, ownership) not just latency, and includes an *isolation canary* check (never see another tenant's marker).

## 4. Scenario catalogue

| ID | Scenario | Load shape | Purpose | Key checks |
|---|---|---|---|---|
| S1 | **Baseline smoke** | 5 users, 5 min | script sanity, zero errors | error 0 |
| S2 | **Normal load** | steady at stage level for 30 min | SLO verification | p50/p95/p99, errors, CPU/RAM/DB |
| S3 | **Staged ramp (step)** | 50 → 100 → 250 → 500 → 1,000 → (higher only if previous stage met SLO with headroom); 10–15 min plateau each | find the knee | first violated SLO; saturation signal ordering |
| S4 | **Spike** | baseline → 5–10× in 30 s → hold 5 min → back | autoscale, backpressure, recovery | time-to-recover; no cascading failure; 429/503 are controlled, not timeouts |
| S5 | **Stress to failure** | ramp until SLO breached 3 stages | failure mode + graceful degradation | no data loss/corruption; recovery without restart |
| S6 | **Soak / endurance** | 70 % of max-safe for 8–24 h (+ 72 h pre-launch) | leaks, fragmentation, connection leaks, log/disk growth | memory slope ≈ 0, p95 stable, pool stable |
| S7 | **DB-heavy** | report/aggregate queries + bulk writes | lock contention, deadlocks, RCSI decisions | deadlocks 0, blocked > 5 s 0 |
| S8 | **AI-heavy** | provider stub with 2 s–30 s latency, 5 % errors, 429 bursts | thread exhaustion, breaker, queueing, quota | no API thread starvation; breaker opens/closes; cost cap holds |
| S9 | **Files** | upload/download mix with ClamAV, size distribution | scanner capacity, storage path | upload p95, scanner queue |
| S10 | **Reports/exports** | many concurrent report requests | async job queue, DB interference | OLTP p95 unaffected beyond budget |
| S11 | **Multi-tenant concurrency** | 20–200 tenants active simultaneously | tenant-key/cache/RLS overhead, pool churn | per-tenant fairness (Jain index) |
| S12 | **Noisy tenant** | one tenant at 10–50× its quota while others run S2 | **fair-usage proof** | other tenants' p95 within budget (≤ +20 % provisional); noisy tenant receives 429, not others |
| S13 | **Dependency failure injection** | kill API instance, Redis down, Qdrant down, SQL failover, provider outage, worker crash | verify the matrix in the HA plan | defined degraded behaviour; RTO met |
| S14 | **Deploy under load** | rolling/blue-green/canary during S2 | zero-downtime claim | 0 failed requests beyond budget during rollout; rollback test |
| S15 | **Login/auth storm** | credential-stuffing-like + legitimate logins | rate-limit & lockout without locking out tenants sharing an IP | per-IP vs per-tenant correctness |

## 5. Measurements, per-tenant fairness & measurable performance budgets

Collected for every run — **both platform-wide and per-tenant**:
- **Platform-wide:** p50/p95/p99 per endpoint class, req/s, error rate (5xx vs 429 vs 4xx), timeouts, saturation (CPU, RAM, GC pause %, threadpool queue, in-flight), DB (CPU, waits, pool %, locks, deadlocks, `CACHESTORE_SESSION_CONTEXT`), Redis (latency, memory, evictions, hit ratio), Qdrant (search p95, RAM, indexing lag), queue depth/oldest age, AI exec time/tokens/cost, run cost estimate.
- **Per-tenant fairness (mandatory in S11, S12, S6):**
  - Per-tenant p95 latency, 429 rate, 5xx rate, and throughput share (recorded for small, medium, large, and "whale"/noisy cohorts).
  - **Jain's fairness index** across equal-tier tenants: $J = (\sum x_i)^2 / (n \sum x_i^2)$ on normalized goodput (provisional target **≥ 0.90** for equal-tier tenants under contention).
  - **Noisy-tenant impact ratio:** $\text{p95}_{\text{victim, during S12}} / \text{p95}_{\text{victim, baseline}}$ (provisional limit **≤ 1.20×**).
  - **Throttle precision:** noisy tenant receives ≥ 95 % of excess `429` responses; well-behaved tenants receive **0 %** spurious `429`s.

### Measurable performance budgets — **ALL PROVISIONAL (NOT verified capacities)**

| Layer | Budget metric | Provisional limit | Validated in |
|---|---|---|---|
| **API** | Interactive read p95 / p99 | ≤ 400 ms / ≤ 1,000 ms | ES-8 (S2, S3) |
| **API** | Interactive write p95 / p99 | ≤ 600 ms / ≤ 1,500 ms | ES-8 (S2, S3) |
| **API** | Non-AI availability / 5xx rate (excl. 429) | ≥ 99.9 % / ≤ 0.1 % | ES-8 + 30 d prod |
| **API** | Spike recovery back to SLO | ≤ 5 min | ES-8 (S4) |
| **Database** | Interactive DB time per request (p95) | ≤ 50 ms | ES-3, ES-8 |
| **Database** | Single-statement OLTP p99 | ≤ 250 ms | ES-3 |
| **Database** | ADO.NET pool util (alert / hard limit) | 70 % / < 95 % | ES-8 |
| **Database** | Deadlocks / blocked > 5 s | 0 per 1M reqs / 0 | ES-8 (S6, S7) |
| **Database** | RLS + TF 11042 p95 delta vs baseline | ≤ +10 % | ES-2 (P-5) |
| **Queue / jobs** | Interactive AI job accept latency (`HTTP 202`) | ≤ 1,000 ms p95 | ES-5, ES-8 (S8) |
| **Queue / jobs** | Email outbox dispatch lag (p95 / alert) | ≤ 30 s / > 300 s | ES-8 |
| **Queue / jobs** | Dead-letter rate (normal ops) | 0 (alert on ≥ 1) | ES-6, ES-8 |
| **AI / RAG** | Qdrant vector search p95 (per-tenant filtered) | ≤ 100 ms | ES-4, ES-8 |
| **AI / RAG** | API non-AI p95 shift during 30 s provider stall | ≤ +10 % | ES-5, ES-8 (S8) |
| **AI / RAG** | Report generation async completion | ≥ 95 % within published bound (set from S10) | ES-8 (S10) |
| **Fairness** | Victim tenant p95 shift during 10–50× noisy flood | ≤ +20 % (1.20×); Jain ≥ 0.90 | ES-8 (S11, S12) |

Existing `load/k6-ramp-5000.js` thresholds (p95 < 300 ms, errors < 0.5 %) remain a smoke reference only; they are **not** capacity claims.

**Pass/fail rule:** a stage passes only if **every** budget above holds, **no** saturation signal enters its red zone (provisional: CPU > 85 %, pool > 90 %, queue age rising monotonically, memory slope > 0 after warm-up), and **0** isolation canary failures occur. The **tested capacity** is the highest passing stage; **recommended operating limit = 70 % of tested capacity**. Anything higher is labeled **`UNTESTED`**.

## 6. Detecting approaching saturation (must be demonstrated)

The platform must show, during S3/S4, an **early signal before failure**: e.g. queue age, in-flight request ratio, DB pool ≥ 70 %, GC pause %, p95 trend. Autoscaling or load shedding must engage on that signal; S5 evidences **controlled 429/503 with `Retry-After`** rather than timeouts and cascading failure.

## 7. Automation and cadence

- **PR:** S1 smoke + query-count budget tests (cheap).
- **Nightly (perf env):** S2 at "recommended" load + isolation canary + S12 reduced.
- **Weekly:** S3/S7/S11. **Pre-release candidate:** S2, S4, S12, S14. **Monthly / pre-launch:** S6 soak, S13 failure injection.
- Results stored as artifacts (`k6` JSON summary + Prometheus snapshot + run manifest with commit SHA, topology, dataset seed). Regression > 10 % p95 vs last green baseline = ticket; > 20 % blocks release (provisional).

## 8. Reporting

Each run emits `LOAD_RUN_<id>.md`: configuration, dataset, stage table, SLO verdict per stage, saturation timeline chart, per-tenant fairness, resource & cost table, defects. Reports state **"tested capacity = X users on topology T"** only when backed by a passing run ID.

## 9. Risks

Synthetic ≠ real workloads (mitigate by re-fitting the model from production telemetry); provider stubs hide real behaviour (small real-provider run); perf env drift from prod (IaC parity check); test data leakage of real data (forbidden — synthetic only).
