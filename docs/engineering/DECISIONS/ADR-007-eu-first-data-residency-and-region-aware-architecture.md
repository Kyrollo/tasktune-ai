# ADR-007 — EU-27 First Data Residency, Region-Aware Architecture & Database Lifecycle (Revision 4)

- **Status:** `CONFIRMED` (Market sequence Europe first → Egypt second; dev/test-only DB) / `SELECTED DEFAULT` (**EU-27 first**, EU data-at-rest via `--jurisdiction=eu`, honest global-edge disclosure, portable DB seam)
- **Date:** `2026-12-30` (Revision 4 finalized)
- **Supersedes:** Revision 3's open `O6a`/`O6b`/`O6d` defaults (notably replaces `EU/EEA + UK + CH` recommendation with **`EU-27 first`**).
- **Official Cloudflare references verified (`2026-12-30`):**
  - D1 Data Location: <https://developers.cloudflare.com/d1/configuration/data-location/>
  - R2 Data Location: <https://developers.cloudflare.com/r2/reference/data-location/>
  - Durable Objects Data Location: <https://developers.cloudflare.com/durable-objects/reference/data-location/>
  - Data Localization Suite: <https://developers.cloudflare.com/data-localization/>

## 1. Initial Market Policy: EU-27 First (`SELECTED DEFAULT`)
- **Primary Target Market:** **EU-27 member states** first, with GDPR as a foundational design requirement.
- **Deferred Regional Expansions:** UK, Switzerland, non-EU EEA, and **Egypt** are explicitly separate later market expansion decisions (`O6`, Phase R14).
- **EU Data-at-Rest Goal:** Prefer Cloudflare `eu` jurisdiction for every eligible staging/production storage resource, verified at creation time (irreversible!).
- **Honest Global-Edge Disclosure:** Workers compute, Turnstile (`challenges.cloudflare.com`), account metadata, `DurableObjectId` debug/billing logs, and Workers Logs Free execute or are ingested globally on Cloudflare Free. **TaskTune MUST NEVER claim "EU-only compute" or "EU-only processing" unless technically and contractually verified (e.g., Cloudflare Enterprise Data Localization Suite, unavailable at `$0`).**

## 2. Verified Cloudflare EU Jurisdiction Matrix (`2026-12-30`)

| Service | EU Jurisdiction Flag | Irreversible? | `$0` Status | Honest Residency Reality |
|---|---|---|---|---|
| **D1** | `--jurisdiction=eu` | **Yes** (creation only) | **Active in R9** | Storage & DB execution pinned to EU; global Workers may still query it. |
| **Durable Objects** | `.jurisdiction("eu")` | Per subnamespace | **Active in R9 (minimal)** | DO execution & SQLite state pinned to EU; **`DurableObjectId` logged outside jurisdiction** per CF docs. |
| **R2** | `--jurisdiction eu` | **Yes** (creation only) | **Excluded at `$0`** | Use `--jurisdiction eu` only when funded in R12. |
| **Queues** | `--jurisdiction eu` **[S]** | **Yes** | **Excluded at `$0`** | Replaced by bounded D1 `async_jobs` (inherits EU D1 residency). |
| **Vectorize** | **NOT supported [S]** | N/A | **Excluded** | Never claim Vectorize is EU-compatible unless officially confirmed. |
| **Workers / Turnstile / Logs** | **None on Free** | N/A | **Active in R9** | Globally processed; protect via log redaction, low sampling, query-string redaction, and Cloudflare DPA/SCCs. |

## 3. Real EU Customer Data Restriction (Hard Blocker Before Beta)
Staging (R9–R10) runs **strictly with synthetic test data**. **Real EU customer data remains BLOCKED** until ALL seven prerequisites are complete:
1. Actual end-to-end processing flow is documented accurately (including global edge components & BYOK transfers).
2. Data Controller (Tenant) vs Data Processor (TaskTune) responsibilities are legally confirmed.
3. Cloudflare DPA and relevant subprocessors' DPAs are reviewed and executed.
4. International transfer mechanisms (SCCs / adequacy) are legally reviewed where needed (`O5`, `O6`).
5. Data retention, deletion, and GDPR DSAR export/erasure policies are legally reviewed.
6. Operating legal entity, registration country, business address, tax registration, and applicable EU Art. 27 / DPO obligations are established (`O6`).
7. The owner explicitly approves the **EU Beta Gate (Phase R11)**.

## 4. Region-Aware Architecture & Portable Database Lifecycle (`CONFIRMED` `D8`)

### Database Lifecycle
| Environment | Database | Data Allowed | Strict Rule |
|---|---|---|---|
| **Development / Regression** | Existing repo DB / local SQLite / `tasktune-es2-test` | Dev & test fixtures only | **Preserved as dev/test ONLY.** Never classified as prod; never migrated or copied to staging/prod. |
| **EU Staging (Phase R9)** | **Brand-new** `tasktune-d1-eu-staging` (`--jurisdiction=eu`) | **Fresh synthetic data only** (3+ tenants) | Created empty under Gate 1; migrations `0001`–`0019` applied cleanly. |
| **Production (Phase R13)** | **Brand-new** clean-room EU database (D1 Paid EU or EU PostgreSQL) | Clean empty schema for approved launch | **Separate approval gate (`O9`).** Zero rows copied from dev/test DB. |

### Portability & Tenant Region Metadata (Planned R4 — Migration `0019`)
- Add `data_region` (`eu`), `db_shard_key`, `residency_mode` (`eu_storage_global_edge`), and `allowed_ai_regions_json` (`["eu"]` default; tenant opt-in to global providers with explicit notice & audit).
- Maintain clean `TenantRepository` & `ObjectStorageAdapter` interfaces so future migration to **EU-hosted PostgreSQL** (if D1's `500 MB` Free / `10 GB` Paid / single-writer constraints bind) or a dedicated **Egypt regional cell** requires swapping only the adapter layer.
- Include GDPR Art. 15–20 user-level DSAR export & pseudonymized erasure preserving tenant audit/task FK integrity.

## 5. Egypt Expansion Workstream (Market #2 — Separate Phase R14)
> **Hard Boundary:** **No Egyptian production data is to be handled merely because the owner is currently located in Egypt.**

Egypt expansion is sequenced **after** EU-27 readiness as an independent workstream covering:
1. **Egypt Privacy & Legal Assessment:** Egyptian PDPL (Law No. 151 of 2020), consent, DPO, and cross-border transfer licensing requirements reviewed by Egyptian counsel.
2. **Arabic Product Readiness:** Finalized Arabic landing copy, full RTL UX polish, Arabic regional formatting, and owner-reviewed EN/AR RAG ground-truth evaluation (`O10`).
3. **Egypt Payment Options:** Local gateway adapter (`Paymob` / `Kashier` / optional B2B `Fawry` via `BillingProvider`) supporting EGP, Meeza, and mobile wallets (Stripe is not natively supported from Egypt).
4. **Regional Hosting Assessment:** **Cloudflare D1 does NOT provide Egyptian data residency.** If legal counsel or enterprise contracts require in-country hosting, deploy a dedicated Egypt PostgreSQL + object-storage cell via the portable repository seam.
5. **Provider Availability & Transfer Restrictions:** Verify AI, email, and scanner availability and transfer legality for Egyptian tenants.
6. **Egypt-Specific Customer Support & Terms:** Localized Terms of Service, Privacy Notice, Arabic support workflow, and statutory invoicing/tax compliance.

## 6. Owner-Dependent Geography Facts Remaining Open (`O6`)
Only genuinely owner-provided legal facts remain open under `O6` (never invented):
- Operating legal entity name & registration country.
- Business address & tax/VAT registration.
- Whether later expansion includes UK, Switzerland, or non-EU EEA.
- Whether strict EU-only compute is contractually required (which would require Enterprise funding beyond `$0`).
