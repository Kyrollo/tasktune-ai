# Infrastructure and Resource Capacity Plan — Cloudflare Free Only (Revision 3)

**Status:** REVISION 3 — STRICT `$0.00/MONTH` CLOUDFLARE-ONLY · **Official Limits Verified:** `2026-12-21`
**Parent:** [Master Plan](TASKTUNE_ENTERPRISE_SCALABILITY_MASTER_PLAN.md) · **Cost Model:** [CLOUDFLARE_FREE_TIER_COST_AND_QUOTA_MODEL.md](CLOUDFLARE_FREE_TIER_COST_AND_QUOTA_MODEL.md)
*Revision 2 Azure/Docker/SQL Server profiles are archived in `_revision-2-archive/INFRASTRUCTURE_AND_RESOURCE_CAPACITY_PLAN.md`.*

> [!IMPORTANT]
> **No capacity figure below is measured.** Every scenario number is a planning assumption (`D-01`) or documented vendor ceiling (`[Primary Doc P13–P29]`). Actual pilot capacity is unknown until ES-2 / ES-11 benchmarks execute on the real Cloudflare Free runtime.

## 1. Environment Topology (Within Free Account Limits)

| Environment | Frontend URL | Core API Worker | Python Agent Workers | D1 Database | Durable Objects / KV / Vectorize / Queues | Purpose |
|---|---|---|---|---|---|---|
| **Local Dev** | Vite dev (`localhost`) | `wrangler dev` (local Miniflare) | CPython local / `pywrangler dev` | Local SQLite / Miniflare D1 | Local Miniflare stubs | Fast developer loop (never substitutes for live tests) |
| **Preview / Staging** | `preview.<proj>.pages.dev` | `tasktune-api-staging.<acct>.workers.dev` | `tasktune-agent*-staging` (Service Binding) | `tasktune-staging` (isolated Free D1 DB) | Isolated staging bindings + synthetic tenants A/B/C | **Mandatory real Cloudflare tests & Playwright E2E** |
| **Production (Pilot)** | `<proj>.pages.dev` *(no domain purchase)* | `tasktune-api.<acct>.workers.dev` | `tasktune-agent*` (private Service Binding only) | `tasktune-prod` (isolated Free D1 DB) | Production bindings | Live pilot — **blocked until ES-12 + owner approval** |

*Account resource headroom on Free:* 2–3 DBs used out of **10 D1 DBs**, ~12 Workers used out of **100 Workers**, 1–2 Cron Triggers used out of **5 Cron Triggers/account**, 2 Vectorize indexes used out of **100 indexes** `[P13, P18, P23]`. **Note:** Daily request/read/write/op quotas are **shared account-wide** — preview/staging tests consume the same daily allowance as production! Therefore heavy testing runs in scheduled low-traffic windows and stops at the 70 % daily guardrail.

## 2. Per-Service Resource Limits & Bottleneck Profile `[Primary Doc P13–P29]`

| Service | CPU Limit | Memory Limit | Size / Throughput Limit | Primary Scaling Bottleneck |
|---|---|---|---|---|
| **Core API Worker (TS/Hono)** | **10 ms/req** | 128 MB | 64 MiB script · 1 s startup · 50 subrequests/req · 6 concurrent outbound conns · 100k req/day | **BCrypt CPU**, 100k req/day cap, 50 subrequests |
| **Python Agent Workers (1–5)** | **10 ms/req** *(I/O wait free!)* | 128 MB | 64 MiB script · 1 s startup · no threads/raw sockets | **Pyodide cold start, RAM, native `.pyd` wheel size** |
| **D1 (SQLite)** | 30 s/query | Managed | **500 MB/DB** · 5M reads/day · 100k writes/day · 50 queries/req · 100 params/stmt · 2 MB/row | Full-table scans blowing 5M reads/day; 500 MB DB cap |
| **Durable Objects (SQLite)** | Shared | Managed | 100k req/day · 13,000 GB-s/day (Free) | Single-DO throughput for a single noisy tenant |
| **KV** | — | — | 100k reads/day · **1,000 writes/day** · 1 GB | Daily write ceiling (config-only!) |
| **Vectorize** | — | — | **5M stored dims** · **30M queried dims/mo** · ≤ 1,536 dims · 10 KiB metadata | Shared 5M-dim corpus (~13k @ 384d) |
| **Queues** | 10 ms/msg consumer | 128 MB | **10k ops/day** · 24 h fixed retention · 128 KB msg | ~3,333 msgs/day max |
| **Workflows** | **10 ms/step** | 128 MB | **3k steps/day** · 100 concurrent · 100 MB state · 3 d retention | Step cap + CPU per step |
| **Pages** | — | — | 500 builds/mo · 1 concurrent · 20 min timeout | Build concurrency |
| **External LLM APIs (BYOK)** | Tenant-side | Tenant-side | Provider rate limits (outside Cloudflare) | Provider 429/timeout (network wait = 0 ms Workers CPU) |

## 3. Pilot vs. 12-Month vs. 24-Month Feasibility Summary (`D-01`)

| Scenario | Tenants / MAU / Peak Concurrent | Peak req/s / AI calls/day | Cloudflare Free Feasibility | Key Limiting Factors |
|---|---|---|---|---|
| **Small Pilot** *(immediate target)* | ~5 tenants / 50 MAU / 10 peak | ~2k req/day / 150 AI/day (BYOK) | **FEASIBLE (with restrictions)** — *pending ES-2 CPU/Python gate* | No R2/uploads, no ClamAV, admin-only email, ES-2 BCrypt/Pyodide checks |
| **12-Month (`D-01`)** | 20 tenants / 500 MAU / 100 peak | 50 req/s peak / 2,000 AI/day (BYOK) | **PARTIAL — tight ceilings / restrictions** | 50 req/s sustained exhausts 100k req/day in **33 min**; 25k chunks @ 384d exceeds **5M stored dims** (cap ≈ 13,020 vectors) |
| **24-Month (`D-01`)** | 100 tenants / 3,000 MAU / 250 peak | 150 req/s peak / 25,000 AI/day (BYOK) | **NOT FEASIBLE within `$0` Free** | ~360k req/day (3.6×), ~9M D1 reads/day (1.8×), ~250k D1 writes/day (2.5×), >500 MB D1 DB, ~57.6M Vectorize dims (11.5×), ~75k Queue ops/day (7.5×) |

**Escalation Rule:** Do **not** silently recommend or activate paid plans when a growth scenario exceeds Free. Surface the exact bottleneck, zero-cost mitigations (per-tenant vector caps, aggressive retention, Cache API, shedding at 85 %/95 %), and ask the **owner** before any budget change.

## 4. Forbidden Infrastructure (Enforced by `scripts/verify_es_governance.py`)

AWS · Azure hosting · Google Cloud · Oracle Cloud · Render · Railway · Fly.io · Supabase · Neon · external managed Redis · external managed vector DBs · paid Cloudflare Workers plan · Cloudflare Containers · R2 subscription (excluded from `$0` pilot) · unapproved domain purchase. *(Note: `azure_openai` remains permitted strictly as a tenant-supplied BYOK LLM API endpoint, never TaskTune hosting.)*

## 5. Validation Rule Before Publishing Any Capacity Number

A capacity figure leaves `PROVISIONAL` status only when backed by: (1) an ES-11 run ID on deployed Cloudflare Free infrastructure, (2) recorded CPU ms, `meta.rows_read`, `meta.rows_written`, DO reqs, and error rates, (3) clean isolation-canary results, and (4) explicit note of the exact Free quota snapshot date.
