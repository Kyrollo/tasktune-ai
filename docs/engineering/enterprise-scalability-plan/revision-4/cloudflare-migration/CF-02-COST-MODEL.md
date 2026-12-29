# CF-02 — Cost Model, Plan Dependencies & Capacity Formulas

- **Prepared:** 2026-12-29 | **Current CF-02 spend:** **`$0.00`**
- **Note:** Usage volumes are **explicit labelled assumptions**, not measured production traffic. External AI, email, payment, domain, and scanning costs are separated from Cloudflare spend.

## 1. Cloudflare plan dependencies

| Service | Free tier available? | Paid-only dependency? | Primary cost driver |
|---|---|---|---|
| Workers & Static Assets | Yes (100k req/day, **10 ms CPU/req**) | Paid (`$5/mo`) for >10 ms CPU (e.g., BCrypt 11) | Requests + CPU-ms |
| Artifacts (`tasktune/tasktune-ai`) | Yes (32 MB/repo, 100 MB/acct, 1k ops/day) | No (currently on Free, `$0`) | GB-month + git ops |
| D1 | Yes (500 MB/DB, 5M reads/day, 100k writes/day) | Paid for 10 GB/DB & higher volume | Rows read/written + GB |
| R2 | Yes (10 GB, 1M Class A, 10M Class B/mo) | No | GB-month + Class A/B ops |
| Durable Objects (SQLite) | Yes (limited free quota) | Paid for high throughput | Requests + duration |
| Vectorize | Yes (free starter quota) | Paid for large indexes | Stored dims + queried dims |
| Queues / Workflows | Free starter / Paid | Paid for high volume | Operations + step state |
| **Containers (e.g. ClamAV / Python)** | **NO** | **YES — Workers Paid (`$5/mo`) + compute** | vCPU-sec + GiB-sec + disk |

## 2. Monthly cost formulas

- `CF_Workers = $5.00 + max(0, R_M - 10) * $0.30 + max(0, CPU_M - 30) * $0.02` (where `R_M` = millions req, `CPU_M` = millions CPU-ms)
- `CF_D1 = max(0, D1_Reads_B - 25) * $0.001/M + max(0, D1_Writes_M - 50) * $1.00 + max(0, D1_GB - 5) * $0.75`
- `CF_R2 = max(0, R2_GB - 10) * $0.015 + max(0, ClassA_M - 1) * $4.50 + max(0, ClassB_M - 10) * $0.36`
- `CF_Vectorize = max(0, StoredDims_M - 5) * $0.01 + max(0, QueriedDims_M - 30) * $0.01`
- `Ext_AI = (InTokens_M * P_in) + (OutTokens_M * P_out) * (1 + RetryRate)` (varies by provider/model + BYOK ratio)
- `Ext_Other = EmailProvider + PaymentFees + DomainRenewal + OptionalMalwareScanAPI`

## 3. Three planning scenarios (illustrative assumptions)

| Scenario | Assumptions | Est. Cloudflare / mo | Est. External / mo | Notes |
|---|---|---:|---:|---|
| **1. Free / Local-first PoC** | `<=100k req/day`, `<10 ms CPU`, no Containers, local D1/R2 spikes | **`$0.00`** | `$0.00` (mocked) | Matches current `...14ec` account (`[]` paid subs). BCrypt 11 exceeds 10 ms Free CPU. |
| **2. Minimal Paid Staging** | Workers Paid base, `<=2M req/mo`, `<=1 GB D1`, `<=5 GB R2`, no Containers (HTTPS scan or disabled) | **`~$5.00`** | `$0–$20` (capped AI tests) | Avoids Containers until ClamAV/Python-only requirement is proven. |
| **3. Early SaaS Production** | 500 active users, `15M req/mo`, `3 GB D1`, `25 GB R2`, 200k 384-dim vectors, optional 1 small ClamAV Container | **`~$10–$35`** *(+ Container compute if enabled)* | Variable (`Ext_AI` dominates + email/payments/domain) | Recalculate against real telemetry before G3/G5 approval. |

> **Cost guardrail:** Never enable Workers Paid, R2 checkout, Containers, or live AI keys under CF-02. All three scenarios require separate owner approval at G3 (staging) and G5 (production).
