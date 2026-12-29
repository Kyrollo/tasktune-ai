# Commercial Pricing Options Packet (DRAFT — Non-Commercial Placeholders)

> **Status:** `DRAFT — OWNER DECISION O3 REQUIRED (NO FINAL COMMERCIAL PRICES ADVERTISED)`
> **Policy (D5):** Zero commercial prices are invented or published. All quotas below come directly from [COST-INVENTORY.md](../engineering/COST-INVENTORY.md) engineering test profiles (`minimal`, `default`, `max`).

## 1. Existing Configurable Engineering Profiles (Seeded in Migration `0014`)

| Dimension | `minimal` (ID `101`) | `default` (ID `102`) | `max` (ID `103`) | Enforcement |
|---|---:|---:|---:|---|
| Active members / seats (`seats.active`) | 5 | 25 | 250 | Hard cap (`402`) |
| Projects (`projects.max`) | 5 | 50 | 500 | Hard cap (`402`) |
| File storage (`storage.bytes`) | 100 MB | 5 GB | 100 GB | Hard cap (`402`) |
| Max single upload (`upload.max_bytes`) | 5 MB | 25 MB | 100 MB | Per file (`400`) |
| KB collections (`kb.collections`) | 3 | 20 | 200 | Hard cap (`402`) |
| KB documents (`kb.documents`) | 50 | 500 | 5,000 | Hard cap (`402`) |
| AI requests / mo (`ai.requests_monthly`) | 100 | 2,500 | 50,000 | Partitioned UTC month (`402`) |
| AI tokens / mo (`ai.tokens_monthly`) | 50,000 | 2,000,000 | 50,000,000 | Atomic reserve/settle/refund (`402`) |
| Data exports / mo (`exports.monthly`) | 2 | 10 | 100 | Partitioned UTC month (`402`) |
| BYOK custom providers (`ai.byok`) | Disabled | Enabled | Enabled | Feature flag (`403`) |
| Advanced RBAC overrides (`rbac.overrides`) | Disabled | Enabled | Enabled | Feature flag (`403`) |
| Commercial Price (`monthly_price_cents`) | **`0` (TBD)** | **`0` (TBD)** | **`0` (TBD)** | Configured via Platform Control Plane |

## 2. Unit-Economics Worksheet (Populate with Live Staging Measurements in Phase H)
Before setting commercial prices (O3), measure real per-tenant unit costs during Phase H staging benchmarks:
1. **Cloudflare Base + Usage:** Worker CPU ms/req, D1 rows read/written per 1k actions, R2 GB-month + Class A/B ops, Vectorize stored/queried dimensions, Queues ops, DO duration.
2. **External AI & Embedding COGS:** Blended input/output token cost per 1M tokens for selected vendor (O4); keep hard monthly cap or BYOK separation so gross margin stays predictable.
3. **Email & Malware Scanner COGS:** Cost per 1,000 emails and per scanned attachment.
4. **Payment Processing & Support:** Stripe percentage + fixed fee per invoice + expected refund/chargeback allowance + support cost per workspace.

## 3. Packaging Options for Owner Selection (O3)
- **Option A — Flat Tiered SaaS:** Fixed monthly/annual fee per workspace tier (`minimal`/`default`/`max` renamed commercially) with hard AI/storage caps; BYOK unlocks unlimited vendor tokens billed directly to customer.
- **Option B — Base Tier + AI Credit Packs:** Lower base seat/workspace fee + prepaid token packs recorded via `tenant_entitlement_overrides`.
- **Option C — Per-Seat + Enterprise Custom:** Per-active-member fee with annual contracts, regional residency, and SSO/SCIM add-ons (post-v1 roadmap).
