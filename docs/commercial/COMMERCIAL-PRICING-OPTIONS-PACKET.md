# Commercial Pricing Options Packet (DRAFT — Revision 4: Non-Commercial Placeholders, EU-27 First)

> **Status:** `DRAFT — OWNER INPUT REQUIRED (O3, O6) — NO FINAL COMMERCIAL PRICES ADVERTISED`
> **Policy (`D4` / `D5` / `O2` / `O4a`):** Zero commercial prices are invented or published. Checkout is **disabled** (`BILLING_PROVIDER=disabled`). **BYOK** is confirmed as the initial AI model (zero TaskTune-funded inference). All quotas below are internal engineering profiles from [COST-INVENTORY.md](../engineering/COST-INVENTORY.md).

## 1. Internal Configurable Engineering Profiles (Seeded in Migration `0014`)
| Dimension | `minimal` (ID `101`) | `default` (ID `102`) | `max` (ID `103`) | Enforcement |
|---|---:|---:|---:|---|
| Active members / seats (`seats.active`) | 5 | 25 | 250 | Hard cap (`402`) |
| Projects (`projects.max`) | 5 | 50 | 500 | Hard cap (`402`) |
| File storage *(disabled at `$0`)* | 100 MB | 5 GB | 100 GB | Hard cap (`402`) |
| Max single upload *(disabled at `$0`)* | 5 MB | 25 MB | 100 MB | Per file (`400`) |
| KB collections / documents | 3 / 50 | 20 / 500 | 200 / 5,000 | Hard cap (`402`) |
| AI requests / mo *(BYOK — billed by provider)* | 100 | 2,500 | 50,000 | Partitioned UTC month (`402`) |
| AI tokens / mo *(BYOK — billed by provider)* | 50,000 | 2,000,000 | 50,000,000 | Atomic reserve/settle/refund (`402`) |
| Data exports / month | 2 | 10 | 100 | Partitioned UTC month (`402`) |
| Custom AI providers (`ai.byok`) | Disabled | Enabled | Enabled | Feature flag (`403`) |
| Advanced RBAC overrides (`rbac.overrides`) | Disabled | Enabled | Enabled | Feature flag (`403`) |
| Commercial Price (`monthly_price_cents`) | **`0` (TBD)** | **`0` (TBD)** | **`0` (TBD)** | Checkout disabled until `O3`/R12 |

## 2. Unit-Economics Worksheet (Populate After Real Phase R10 & R12 Measurements)
Before finalizing commercial pricing (`O3`), measure real unit costs:
1. **Infrastructure COGS:** Free tier (`$0`) for synthetic staging & capped invite-only beta; funded phase = Workers Paid CPU/reqs, EU D1 (or EU PostgreSQL), EU R2 + ops, EU semantic vector DB (`pgvector`/Qdrant).
2. **AI & Embeddings COGS:** **`$0` direct inference COGS under confirmed BYOK initial mode (`O4a`)**; only applies later if Hybrid platform-managed credits are separately approved in Phase R12.
3. **Email & Private Malware Scanner COGS:** Measured once funded providers are selected in R11/R12.
4. **Payment Provider / MoR Fees (`O3` + `O6`):** Compare EU MoR (~5% + fixed including EU VAT handling `[S]`) vs EU Gateway (lower tx fee + EU VAT filing overhead) vs Egypt local gateway fees in Market #2 (R14). *No vendor is assumed approved.*

## 3. Packaging Options for Future Owner Decision (`O3`)
- **Option A — Invite-Only Free EU-27 Beta (`$0`, Phase R11):** Manual profile assignment via Platform Control Plane; checkout disabled; customer BYOK.
- **Option B — Flat Tiered EUR SaaS + BYOK (Future R12 Candidate):** Fixed monthly/annual EUR subscription per tier (`minimal`/`default`/`max` commercially named); customers connect their own AI providers directly; predictable infrastructure margin.
- **Option C — Base Tier + Optional Managed AI Credits (Future Hybrid Gate R12):** Lower base fee + prepaid credit packs tracked via `ai_managed_credit_ledger` only after separate funding & commercial approval.
