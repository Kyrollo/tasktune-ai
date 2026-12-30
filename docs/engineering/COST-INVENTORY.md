# TaskTune AI — Cost, Quota & Free-Tier Resource Inventory (Revision 4)

- **Last Updated:** `2026-12-30` (verified against official Cloudflare Developer Docs — full URLs & failure policies in [FREE-TIER-FEASIBILITY-MATRIX.md](FREE-TIER-FEASIBILITY-MATRIX.md))
- **Budget Policy (`O2` — `CONFIRMED`):** **`$0.00` available budget now.** Cloudflare Free & genuinely free services only; zero Workers Paid, zero R2 card-on-file/overage exposure, zero paid external APIs, zero trial/credit assumptions, zero charges without separate explicit owner approval.
- **Commercial Profile Policy (`D5` — `CONFIRMED`):** `minimal` (101), `default` (102), `max` (103) remain internal engineering entitlement profiles (`monthly_price_cents = 0`). Checkout disabled (`BILLING_PROVIDER=disabled`); zero published prices.

## 1. Internal Engineering Entitlement Profiles (Placeholders — D5)
| Dimension | `minimal` (101) | `default` (102) | `max` (103) | Enforcement |
|---|---|---|---|---|
| Active members / seats | 5 | 25 | 250 | Hard cap (`402`) |
| Projects | 5 | 50 | 500 | Hard cap (`402`) |
| File storage *(disabled at `$0`)* | 100 MB | 5 GB | 100 GB | Hard cap (`402`) |
| Max single upload *(disabled at `$0`)* | 5 MB | 25 MB | 100 MB | Per file (`400`) |
| KB collections / docs | 3 / 50 | 20 / 500 | 200 / 5,000 | Hard cap (`402`) |
| AI requests / mo *(BYOK — customer pays vendor)* | 100 | 2,500 | 50,000 | Partitioned UTC month (`402`) |
| AI tokens / mo *(BYOK — customer pays vendor)* | 50,000 | 2,000,000 | 50,000,000 | Atomic reserve/settle/refund (`402`) |
| Data exports / month | 2 | 10 | 100 | Partitioned UTC month (`402`) |
| Audit retention (days) | 30 | 90 | 365 | Policy |
| Free-Tier Daily Tenant Request Cap *(R4, provisional)* | 500/day | 2,000/day | 5,000/day | App guardrail (re-calibrated after R10) |
| Free-Tier Daily Tenant Write Cap *(R4, provisional)* | 1,000/day | 4,000/day | 10,000/day | App guardrail (protects D1 `100k/day`) |

## 2. Zero-Budget EU-27 Staging Resource Inventory (Account `776f0b633de4beac53f0148f457c14ec` — NOT PROVISIONED)
| Resource | Proposed Staging Name | Verified Official Free Limit (`2026-12-30`) | EU Jurisdiction | Billing Risk | Status |
|---|---|---|---|---|---|
| **Worker + Static SPA Assets** | `tasktune-saas-staging` (`workers.dev`) | `100,000 req/day`, **`10 ms` CPU/req**, `50` subrequests, `128 MB`, `64 MiB` bundle; static assets unlimited free | Global edge (disclosed — `ADR-007`) | **None** (Error `1027`/`1102`) | Not provisioned (Gate R9) |
| **Fresh EU D1 (`DB`)** | `tasktune-d1-eu-staging` | `5M reads/day`, **`100k writes/day`**, `500 MB/DB`, `5 GB` total, `10 DBs`, **`7-day` Time Travel** | **`--jurisdiction=eu`** (**irreversible**) | **None** (queries error) | Not provisioned (Gate R9) |
| **EU SQLite DO (`ABUSE_LIMITER_DO`)** | `AbuseLimiterDO` (auth/abuse only) | SQLite-only Free: `100k req/day`, `13k GB-s/day`, `5 GB` SQLite | **`.jurisdiction("eu")`** (IDs logged globally) | **None** (errors) | Not provisioned (Gate R9) |
| **Cloudflare Turnstile** | `tasktune-staging-managed` | Unlimited challenges, `20` widgets, `10` hostnames/widget (`*.workers.dev` FQDN supported) | Global edge | **None** | Not provisioned (Gate R9) |
| **Bounded Cron Trigger (1 of 5)** | Maintenance & lightweight outbox | `5` crons/account, `10 ms` CPU (**NOT queue SLA**) | Trigger global → EU D1 | **None** | Not provisioned (Gate R9) |
| **Workers Logs (Sampled)** | Redacted JSON (`<=10%`) | `0.5 GB/day`, `7-day` max retention | Global ingestion (zero PII/secrets) | **None** | Not provisioned (Gate R9) |

## 3. Excluded / Deferred Resources Under `$0` (Do NOT Provision Until Separate Funding Gate — R12)
| Resource | Reason Excluded at `$0` | Zero-Budget Posture | Re-Entry Gate |
|---|---|---|---|
| **Workers Paid** | Monthly paid subscription (`$5+`/mo) | Workers Free + blocking R10 auth CPU benchmark (`RSK-13`) | Separate Funding Gate (R12) |
| **Cloudflare R2** | Payment method on file **[S]** + pay-as-you-go overage billing (`RSK-15`) | `ENABLE_ATTACHMENTS=false`; local in-memory store in CI | Separate Funding Gate (R12) |
| **Cloudflare Queues + DLQ** | Free `10k ops/day` (~3k msgs/day) inadequate for retries | Bounded D1 `async_jobs` + 1 cron for lightweight tasks only (heavy async deferred) | Separate Funding Gate (R12) |
| **Cloudflare Vectorize** | Free `5M` stored dims + **no EU jurisdiction pin [S]** | D1 FTS5 lexical search (semantic vector search disabled) | Separate Funding Gate (R12) |
| **Workflows / Paid Containers / External Paid DB / Paid Monitoring** | Shared caps or paid subscriptions | Excluded | Separate Funding Gate (R12/R15) |
| **Platform-Managed AI Keys / Paid Email / Private Malware Scanner / Live Payments** | External spend, DPA, or commercial/entity prerequisites | BYOK only (`PLATFORM_AI_KEYS_ENABLED=false`), `EMAIL_PROVIDER=disabled`, `ENABLE_ATTACHMENTS=false`, `BILLING_PROVIDER=disabled` | Separate Commercial/Funding Gates (`O3`, R12, R14) |

**Actual Remote Spend to Date:** **`$0.00`** (zero resources provisioned or modified).
