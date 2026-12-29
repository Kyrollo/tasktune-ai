# Load, Stress, Fairness & Quota-Exhaustion Testing Strategy (Revision 3)

**Status:** REVISION 3 — QUOTA-AWARE CLOUDFLARE FREE TESTING · **Date:** 2026-12-21
**Parent:** [Master Plan](TASKTUNE_ENTERPRISE_SCALABILITY_MASTER_PLAN.md)
*Revision 2 50→1,000+ VU managed-container strategy is archived in `_revision-2-archive/LOAD_AND_STRESS_TESTING_STRATEGY.md`.*

> [!WARNING]
> **Daily Quota Protection:** On Cloudflare Free, preview/staging and production share the **100,000 req/day** Workers, **100,000** DO req/day, **100,000** D1 writes/day, and **10,000** Queue ops/day caps `[P13, P18, P24b, P25]`. Unbounded 500-VU ramps are **meaningless and self-destructive** on Free (50 req/s burns 100k requests in ~33 minutes!). All tests use calibrated **arrival-rate and concurrency budgets** with hard request caps.

## 1. Test Tooling

- **k6** (arrival-rate executors for API/burst/fairness; hard `--iterations` or short durations capping total requests per run).
- **Playwright** (real browser E2E against deployed `*.pages.dev` preview).
- **Deterministic Wire Stub / Provider Mock** for capacity runs (real external LLM live tests run separately at tiny volumes with owner/tenant keys to avoid burning BYOK spend).
- **Dataset:** Synthetic multi-tenant dataset (Tenant A small, Tenant B medium, Tenant C empty, Tenant D "whale"/noisy — **never** real customer data).

## 2. Six Workload Classes (Pilot-Calibrated Assumptions)

| Class | Operations | Share (Assumption) | Dominant Free Resource |
|---|---|---|---|
| **1. Interactive Reads** | Dashboard, paged task/project lists (keyset), notifications | ~60 % | D1 rows read (5M/day), Workers CPU (10 ms) |
| **2. Interactive Writes** | Create/update task, comments, attendance, leave | ~20 % | D1 rows written (100k/day), `db.batch()`, DO limiter |
| **3. AI Interactive (BYOK)** | Chatbot, task guidance, progress tracking | ~8 % | Python Worker memory/CPU, external LLM `fetch` wait (0 ms CPU), 6 outbound conns |
| **4. Reports (Async)** | `agent4_Report_Agent` via Queue/Workflow | ~3 % | Queue ops (10k/day), Workflow steps (3k/day), D1 writes |
| **5. Direct-Text Knowledge / RAG** | Paste text → chunk → embed → Vectorize upsert/search *(binary uploads deferred!)* | ~2 % | Vectorize stored/queried dims (5M / 30M mo) |
| **6. Background / Admin** | Outbox sweep, quota rollup, admin provisioning/recovery | ~7 % | Cron Triggers (≤ 5/acct), D1 batch writes |

## 3. Quota-Safe Scenario Catalogue (Total Request Budget Per Run ≤ 15,000 reqs)

| ID | Scenario | Shape / Cap | Metrics Collected | Pass Gate (Provisional — NOT Verified) |
|---|---|---|---|---|
| **L1** | Baseline smoke | 1–2 req/s, 2 min (~200 reqs) | p50/p95/p99, CPU ms, `meta.rows_read` | 0 % 5xx; CPU p95 < 10 ms |
| **L2** | Normal pilot load | 5 concurrent users, 5 min (~1,000 reqs) | p50/p95/p99, D1 reads/writes, DO latency | Read p95 ≤ 400 ms; write p95 ≤ 600 ms; 0 % 5xx |
| **L3** | Peak pilot burst (12m snapshot) | Arrival rate **10 → 25 → 50 req/s**, 20 s each (~1,700 reqs) | CPU exceptions, DO throttling, D1 contention | Clean `429`/`503` shedding if saturated; 0 data corruption |
| **L4** | Concurrent tenants & fairness (**TI-17**) | 4 tenants; D runs at 10× quota while A/B/C run L2 (~2,500 reqs) | Per-tenant p95, 429 ratio, **Jain fairness index** | D throttled (`429`); A/B/C p95 shift ≤ +20 %; Jain ≥ 0.90 |
| **L5** | AI-heavy (stubbed 2–30 s latency) | 10 concurrent AI calls + L2 reads (~500 reqs) | Workers CPU ms (confirm wait = 0 ms), non-AI p95 | Non-AI p95 shift ≤ +10 %; 0 fake-200 fallbacks |
| **L6** | D1 contention & `db.batch()` | 20 concurrent quota reservations (`W1`), seat invites (`W2`), payroll approvals (`W3`), outbox claims (`W4`) | Over-reservations, stale-version conflicts, rollback integrity | **0** over-allocations; **0** partial writes |
| **L7** | Vectorize search & EN/AR recall | 100 mixed EN+AR queries across Tenants A & B | Search p95, recall@K, dims consumed, cross-tenant leaks | **0** cross-tenant hits; p95 recorded |
| **L8** | Queue burst & DLQ | Enqueue 200 messages incl. 10 poisoned + 20 duplicates | Queue lag, retries, DLQ count, idempotency | 0 lost valid msgs; 10 poisoned → DLQ; 0 duplicate side effects |
| **L9** | Quota exhaustion (70/85/95 %) | Synthetic DO quota ledger set to 70 %, 85 %, 95 %, 100 % | Alert log, shed behavior, `503 Retry-After` | Non-critical shed @ 85 %; clean `503` @ 95 %; no corruption @ 100 % |
| **L10** | Sustained pilot soak | 2 req/s for 60 min (~7,200 reqs; ~7 % of daily Free cap) | Memory/latency slope, D1 growth, DO GB-s | Flat latency/error slope; DB growth projected |

## 4. What We Explicitly Refuse to Claim

- We do **not** claim 500 or 1,000 concurrent users work on Cloudflare Free.
- We do **not** run destructive stress tests against production or unisolated accounts.
- Every report must record: exact commit SHA, Worker version IDs, dataset seed, total Free quota consumed during the test, `PASS` / `FAIL` / `BLOCKED` / `NOT RUN`, and raw JSON summary.
