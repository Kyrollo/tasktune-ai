# Cloudflare Free-Tier Cost and Quota Model (Revision 3)

**Status:** REVISION 3 — HARD `$0.00/MONTH` CONSTRAINT · **Official Limits Verified:** `2026-12-21`
**Parent:** [Master Plan](TASKTUNE_ENTERPRISE_SCALABILITY_MASTER_PLAN.md)
**Policy (`D-02`):** Zero recurring infrastructure cost. **No paid plans, no automatic upgrades, no paid overage billing, no external hosting providers.** External BYOK LLM provider API charges belong solely to each tenant's own provider account and are **excluded** from TaskTune infrastructure cost.

> [!CAUTION]
> **Calculated scenarios below are planning estimates — NOT measured capacity.** Every numeric calculation shows its explicit assumptions. No scenario may be marketed as "supported" until benchmarked in ES-2 / ES-11 on the actual deployed Cloudflare Free runtime.

## 1. Official Cloudflare Free-Tier Limits & Billing Risk Audit (Verified `2026-12-21`)

| Service | Official Free Allowance | Key Runtime Caps | Checkout / Card Required? | Over-Limit Behavior | Safe `$0` Hard-Stop? | Initial `$0` Pilot Decision |
|---|---|---|---|---|---|---|
| **Pages** `[P27]` | 500 builds/mo · 100 custom domains · static bandwidth free | 1 concurrent build · 20 min build timeout · 100 retained deploys + 30 d | No (Free account) | Build queued / blocked | **Yes** | **INCLUDED** (`*.pages.dev`) |
| **Workers (TS & Python)** `[P13]` | 100,000 requests/day (shared across Workers & Pages Functions) | **10 ms CPU/req** · 128 MB RAM · 50 subrequests/req · 6 concurrent outbound conns · 1 s startup · 64 MiB script · 100 Workers · 5 Cron Triggers | No (Free account) | Further requests rejected until 00:00 UTC reset | **Yes** (no billing without Paid upgrade) | **INCLUDED** (gated by ES-2) |
| **D1** `[P18, P19]` | 5M rows read/day · 100k rows written/day · 5 GB total · 10 DBs | **500 MB/DB** · 50 queries/invocation (`db.batch()` = 1) · 100 params/stmt · 30 s/query · 7 d Time Travel | No (Free account) | Further operations fail until 00:00 UTC reset | **Yes** | **INCLUDED** |
| **Durable Objects (SQLite)** `[P25]` | 100,000 req/day · 13,000 GB-s/day | **SQLite-backed only on Free** (KV-backed requires Paid) | No (Free account) | Operations may fail with error; resets 00:00 UTC | **Yes** | **INCLUDED** (rate limits, ThreatGuard, locks) |
| **KV** `[P25b]` | 100k reads/day · **1,000 writes/day** · 1,000 deletes/day · 1,000 list/day · 1 GB | 512 B key · 25 MiB val · eventually consistent · 1 write/s/key | No (Free account) | Operations fail until 00:00 UTC reset | **Yes** | **INCLUDED** (read-mostly config only) |
| **Vectorize** `[P23]` | **5M stored dims** · **30M queried dims/mo** · 100 indexes · 1,000 namespaces | Max 1,536 dims · 10 KiB metadata/vector · `topK` ≤ 50 w/ metadata · 10 metadata indexes | No (Workers Free) | Exhaustion behavior **not explicitly detailed on pricing page — test in ES-8** | Verify in ES-1 before enabling | **INCLUDED (Conditional — test cap behavior)** |
| **Queues** `[P24b]` | 10,000 standard ops/day (write+read+delete = 3 ops/msg) | **24 h fixed retention** · 128 KB msg · 100 retries · 10,000 queues | No (Workers Free) | Operations fail past daily cap | **Yes** | **INCLUDED** (~3,333 msgs/day max) |
| **Workflows** `[P24]` | 100 concurrent instances · **3,000 steps/day** · 1 GB-mo state *(shared 100k req/day)* | **10 ms CPU/step** · 1 MiB step result · 100 MB instance state · 3 d retention | No (Workers Free) | Step/instance fails at cap *(note: billing changelog mentions future step billing — verify before prod)* | Verify billing status in ES-1 | **INCLUDED (Conditional)** |
| **Email Sending (Beta)** `[P26]` | Free only to **verified destination addresses** in account | Arbitrary recipients require Workers Paid | No (Free) | Non-verified recipients blocked | **Yes** | **DEFERRED** (admin-managed pilot) |
| **Workers AI** `[P25c]` | 10,000 Neurons/day (if enabled) | 300 req/min text gen · 3,000 req/min embeddings | No (Free) | Errors past 10k Neurons/day | **Yes** | **OPTIONAL ONLY** (never replaces external LLMs) |
| **R2** `[P21, P22]` | 10 GB-mo · 1M Class A/mo · 10M Class B/mo · free egress | Standard only (IA excluded from free tier) | **YES — checkout flow / R2 subscription required** | **Overages billed automatically ($0.0185/GB-mo starting Jan 1, 2027, $4.50/M Class A, $0.36/M Class B)** — **no documented hard `$0` stop** | **NO** | **EXCLUDED from `$0` pilot** |
| **Cloudflare Containers** `[P28]` | **N/A on Free** | Requires `$5/mo` Workers Paid | **YES** | Paid | **NO** | **FORBIDDEN** |

*Note on "permanently free":* Cloudflare documents these as current Free-plan allowances as of `2026-12-21`. Cloudflare can modify terms or pricing (e.g., R2 pricing change effective Jan 1, 2027 `[P21]`, Workflows billing changelog notice `[P24]`). **Re-verify before production launch.**

## 2. Three-Scenario Quantitative Assessment (`D-01` Planning Assumptions)

**Explicit Workload Assumptions** *(not measured data!)*:
- *Small Pilot (immediate):* 5 tenants, 50 MAU, 20 DAU, 10 peak concurrent, 100 API calls/DAU/day (2,000 req/day), 150 AI calls/day, 100 async msgs/day, 2,000 knowledge chunks @ 384-d.
- *12-Month Scenario (`D-01`):* 20 tenants, 500 MAU, 200 DAU, 100 peak concurrent, **50 req/s peak**, 300 API calls/DAU/day (60,000 req/day), 2,000 AI calls/day (BYOK), 2,000 async msgs/day, 25,000 chunks @ 384-d.
- *24-Month Scenario (`D-01`):* 100 tenants, 3,000 MAU, 1,200 DAU, 250 peak concurrent, **150 req/s peak**, 300 API calls/DAU/day (360,000 req/day), 25,000 AI calls/day (BYOK), 25,000 async msgs/day, 150,000 chunks @ 384-d.

| Service / Metric | Free Cap | Small Pilot (Est.) | 12-Month D-01 (Est.) | 24-Month D-01 (Est.) | Classification |
|---|---|---|---|---|---|
| **Workers Requests/day** | 100,000 | ~2,000 (**2 %**) | ~60,000 (**60 %**) — *burst 50 req/s exhausts 100k in **33 min*** | ~360,000 (**360 %**) | Pilot: **Free within quota** · 12m: **Free w/ restrictions** · 24m: **Not feasible within Free** |
| **Workers CPU/req** | 10 ms | Unknown (BCrypt risk!) | Unknown | Unknown | **Unknown until tested (ES-2)** |
| **D1 Rows Read/day** *(assume 25 indexed rows/req)* | 5,000,000 | ~50,000 (**1 %**) | ~1,500,000 (**30 %**) — *1 unindexed scan blows cap!* | ~9,000,000 (**180 %**) | Pilot: **Free within quota** · 12m: **Free w/ restrictions** · 24m: **Not feasible within Free** |
| **D1 Rows Written/day** *(assume 20 % writes × 3 rows + logs)* | 100,000 | ~2,000 (**2 %**) | ~45,000 (**45 %**) | ~250,000 (**250 %**) | Pilot: **Free within quota** · 12m: **Free w/ restrictions** · 24m: **Not feasible within Free** |
| **D1 DB Storage** | 500 MB/DB | ~5–20 MB (**< 4 %**) | ~100–250 MB (**20–50 %**) | ~600 MB–1.5 GB (**> 100 %**) | Pilot/12m: **Free w/ restrictions** (archive old logs!) · 24m: **Not feasible within Free** (single DB) |
| **Durable Objects Req/day** *(1 check/API req)* | 100,000 | ~2,000 (**2 %**) | ~60,000 (**60 %**) | ~360,000 (**360 %**) | Pilot: **Free within quota** · 12m: **Free w/ restrictions** · 24m: **Not feasible within Free** |
| **KV Writes/day** | 1,000 | < 50 (**< 5 %**) | < 200 (**< 20 %**) | < 500 (**< 50 %**) | **Free within quota** (only if config-only!) |
| **Vectorize Stored Dims** (`384-d` fallback) | 5,000,000 | 768k (**15 %** — ~2k vectors) | 9.6M (**192 %** — ~25k vectors; cap is **13,020 vectors**) | 57.6M (**1,152 %**) | Pilot: **Free w/ restrictions** · 12m & 24m: **Not feasible within Free** *(ceiling: ~13,020 @ 384d or ~3,255 @ 1536d)* |
| **Vectorize Queried Dims/mo** `(queries + stored) × 384` | 30,000,000 | ~2.5M (**8 %**) | > 25M–60M (**83–200 %**) | > 300M | Pilot: **Free within quota** · 12m/24m: **Not feasible within Free** |
| **Queues Ops/day** (`3 ops/msg`) | 10,000 | ~300 (**3 %**) | ~6,000 (**60 %**) | ~75,000 (**750 %**) | Pilot: **Free within quota** · 12m: **Free w/ restrictions** · 24m: **Not feasible within Free** |
| **Workflows Steps/day** *(avg 4 steps/report)* | 3,000 | ~100 (**3 %**) | ~1,000 (**33 %**) | ~8,000 (**267 %**) | Pilot/12m: **Free w/ restrictions** · 24m: **Not feasible within Free** |
| **Pages Builds/mo** | 500 | ~30–80 (**6–16 %**) | ~80–150 (**16–30 %**) | ~150–250 (**30–50 %**) | **Free within quota** |
| **External LLM APIs (BYOK)** | Tenant-billed | **\$0 TaskTune infra** | **\$0 TaskTune infra** | **\$0 TaskTune infra** | **Preserved** (owner/tenant pays provider directly) |
| **R2 Object Storage** | Excluded | N/A | N/A | N/A | **Excluded (overage billing risk)** |
| **Workers AI (optional reference only)** | 10,000 Neurons/day | ~420 calls/day max (`llama-3.1-8b`) | 4.7× over if used | 59× over if used | **Not used for LLM** (external BYOK preserved!) |

## 3. Zero-Cost Guardrail & Quota-Exhaustion Policy

1. **Account-Level Lock:** Never attach a paid Workers subscription, never complete R2 checkout, never enable Containers, never purchase a custom domain (`*.pages.dev` / `*.workers.dev` only).
2. **Application-Level Daily Quota Ledger (Durable Object + D1):** Track estimated daily consumption of Workers requests, D1 reads/writes, Queue ops, Workflow steps, and Vectorize dims.
   - **70 % warning:** Log structured `QUOTA_WARN` event + surface banner on Platform Admin dashboard.
   - **85 % shed non-critical:** Pause background reports, non-essential Cron sweeps, and verbose telemetry logs; preserve core interactive auth/CRUD.
   - **95 % graceful reject:** Return `HTTP 503` + `Retry-After` (seconds until 00:00 UTC) for non-essential routes before platform hard cutoff; never fail silently or corrupt in-flight state.
3. **Zero-Cost Options When Approaching 12-Month / 24-Month Ceilings** *(without silently recommending paid plans)*:
   - Reduce log/audit write amplification & enforce aggressive row retention (< 500 MB D1 DB).
   - Cap Vectorize chunks per tenant (e.g., max 500 chunks/tenant × 20 tenants = 10,000 chunks @ 384-d = 3.84M dims, inside 5M cap) and use D1 lexical fallback beyond the cap.
   - Split non-sensitive static/read payloads through Cloudflare Cache API where safe & strictly tenant-scoped.
   - If actual pilot traffic exceeds the `$0` ceiling, escalate explicitly to the **owner** — **never** enable billing automatically.
4. **External Provider Boundary:** Tenant-owned BYOK keys remain billed strictly to each tenant's own provider account. TaskTune's monthly token/cost reservation (`TenantAiQuotaReservationService`) protects tenants against runaway agent loops.
