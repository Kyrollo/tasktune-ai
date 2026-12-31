# TaskTune AI — Capacity Plan & Architecture Options (200+ Active Companies)

- **Date:** `2026-12-31`
- **Active Staging Plan:** Cloudflare Workers Free (`$0.00/mo`, account `776f0b633de4beac53f0148f457c14ec`)
- **Critical Honesty Boundary:** All 200-tenant / 1,000–2,000-VU / 60-minute load benchmarks ran against **local real `workerd` + disposable SQLite D1**. They do **NOT** prove 200-company capacity on remote Cloudflare Workers Free.

## 1. Why Workers Free CANNOT Host 200 Simultaneously Active Companies

| Resource / Constraint | Workers Free Cap | Measured / Projected 200-Company Load | Status |
|---|---|---|---|
| **CPU Time per Invocation** | `10 ms` nominal | `PBKDF2-SHA256-100000` login measured **`15–22 ms`** CPU (`p50=16 ms`) on live staging `9cf9363f` | **EXCEEDS FREE** (Never weaken PBKDF2!) |
| **Daily Worker Requests** | `100,000 / day` | `200 companies × 5 users × 300 req/day = 300,000 req/day` (`3×` cap) | **EXCEEDS FREE** |
| **Daily D1 Writes** | `100,000 / day` | Depends on write ratio (e.g. `20%` of `300k` = `60k/day`; spikes breach cap) | **AT RISK** |
| **Daily D1 Reads** | `5,000,000 / day` | `~240k–1.5M/day` (index-backed queries keep row reads low) | Within Free (moderate load) |
| **D1 Storage** | `5 GB` | `3.19 MB` at 200 tenants (`~32 MB` at 2,000 tenants baseline) | Within Free |
| **Sustained Single-DB Throughput** | Single-threaded SQLite query processor | Local real `workerd` saturated at **`~120–134 req/s`** (`0%` 5xx, queueing latency rises sharply above ~150 VUs with `0.1s` think time) | **Requires Sharding / Paid Tier at Peak** |

## 2. Architecture Options Evaluated

| Option | Design | Measured / Expected Capacity | Estimated Monthly Cost (USD) | Verdict |
|---|---|---|---|---|
| **A. Optimized Single D1 + Workers Paid** | `0027` composite indexes + triggers + keyset pagination + D1 Sessions API read replication; Workers Paid (`30s` CPU) | Up to `~100–130` sustained req/s per primary DB; comfortable for `200` companies with normal human think time (`~20–60` req/s average); **queues under 1,000–2,000 zero-think-time VUs** | **`$5/mo`** Workers Paid base (+ D1 overages if `> 25B` reads / `50M` writes/mo) | **Recommended immediate Production baseline** (lowest complexity, zero rewrite) |
| **B. Horizontal Tenant-Sharded D1** | Control-plane registry (`db_router.mjs`) routing `company_id` across `N` regional EU D1 shards (`4`–`8` shards) + sharded `AbuseLimiterDO` (`16` shards already built) | Scales linearly (`N × ~120` req/s); isolates noisy neighbors at DB level | **`$5/mo` + D1 usage + Queues (`$5/mo` tier) + R2 if uploads enabled** (`~$15–$40/mo` typical) | **Recommended scale-out path** once sustained single-DB write p95 exceeds `500 ms` |
| **C. Managed PostgreSQL via Cloudflare Hyperdrive** | Hyperdrive connection pooling + tenant-scoped RLS / composite FKs (`db_router.mjs` abstraction preserves repos) | High concurrent write throughput (`1,000+` req/s) + complex joins/reporting | **`$5/mo` Workers Paid + managed PostgreSQL instance (`~$25–$100+/mo`)** | **Deferred** — only justified if payroll/analytics write contention outgrows sharded D1 |

## 3. Additional Paid Services Required for Full Commercial Launch (Approval Pending)

- **Workers Paid Plan:** `$5/mo` minimum (`30s` CPU for `PBKDF2-100k`, `10M` req/mo included, `30`-day D1 Time Travel).
- **Cloudflare Queues:** Included in Workers Paid usage allowances (async email, AI jobs, PDF exports, Paddle webhooks).
- **Cloudflare R2:** Usage-based (`$0.015/GB-mo`, zero egress) for tenant file attachments & malware quarantine.
- **Transactional Email (Resend):** Free tier `100/day, 3,000/mo`; paid plans from `$20/mo` for production volume.
- **Billing (Paddle):** Merchant-of-Record transaction fees (`~5% + $0.50` per transaction; no monthly fee).
- **Security Gate:** Independent external penetration test (one-time vendor engagement) prior to paying customer launch.

> **Decision:** No paid plans or billable bindings were activated during this transformation (`$0.00` spent). All sharding/routing abstractions (`db_router.mjs`, `cache_guard.mjs`, `abuse_limiter_do.mjs` 16-shard router) are implemented and tested locally behind feature flags.
