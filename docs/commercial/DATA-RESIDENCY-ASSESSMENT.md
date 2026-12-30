# Data Residency & Cross-Border Assessment (DRAFT — Revision 4: EU-27 First, Egypt Second)

> **Status:** `DRAFT — REQUIRES QUALIFIED LEGAL REVIEW (NOT LEGAL ADVICE, NOT COMPLIANCE CERTIFICATION)`
> **Dependencies:** `D9` (`CONFIRMED`: EU-27 first → Egypt second), `O5` (AI legal review), `O6` (operating legal entity, address/tax, optional later UK/CH/EEA expansion, strict EU-compute requirement), `O2` (`$0` Free tier).
> **Technical Reference:** [ADR-007](../engineering/DECISIONS/ADR-007-eu-first-data-residency-and-region-aware-architecture.md) · [FREE-TIER-FEASIBILITY-MATRIX.md](../engineering/FREE-TIER-FEASIBILITY-MATRIX.md)

## 1. Market Order & Verified Cloudflare Jurisdiction Reality (`2026-12-30`)
TaskTune AI targets **EU-27 first (GDPR)**, with UK, Switzerland, non-EU EEA, and **Egypt (PDPL)** as separate later expansions. **No Egyptian production data is to be handled merely because the owner is currently located in Egypt.**

Under the `$0` Cloudflare Free baseline (`776f0b633de4beac53f0148f457c14ec`, **not yet provisioned**):
- **D1 Database:** Supports `--jurisdiction=eu` **at creation time only (irreversible)**, with `7-day` Time Travel on Free. Primary workspace data at rest is pinned to the EU. *Workers may still query the DB globally.*
- **Durable Objects (`AbuseLimiterDO`):** Supports `.jurisdiction("eu")`. Per Cloudflare docs, **`DurableObjectId` is still logged outside the jurisdiction for billing and debugging.**
- **Workers Compute, Workers Logs & Turnstile:** Execute/ingest on Cloudflare's **global edge network** on Free. EU-only compute/metadata requires Cloudflare Enterprise Data Localization Suite (Regional Services + Customer Metadata Boundary) — **NOT available at `$0`**.
- **R2 Object Storage & Queues:** Both support EU jurisdiction at creation time, but are **excluded under `$0`** (`ENABLE_ATTACHMENTS=false`; bounded D1 `async_jobs` outbox inherits EU D1 residency).
- **Vectorize:** **No documented EU jurisdiction pinning [S]** — excluded; replaced by EU-resident D1 FTS5 lexical search (semantic vector search disabled at `$0`).

> **Mandatory Accuracy Statement:** Never claim "EU-only compute" or "EU-only processing" on Cloudflare Free. Accurate description: **"EU-jurisdiction primary database storage (`--jurisdiction=eu`), global Cloudflare edge compute/Turnstile/sampled redacted logs under Cloudflare DPA/SCCs, and customer-selected BYOK AI providers."**

## 2. Real EU Customer Data Restriction & External Transfers
Staging (R9–R10) runs **strictly on synthetic data**. Real EU customer data remains **blocked** until all 7 legal prerequisites in [ADR-007](../engineering/DECISIONS/ADR-007-eu-first-data-residency-and-region-aware-architecture.md) §3 (processing flows, Controller/Processor split, Cloudflare & subprocessor DPAs, SCCs/transfers, retention/DSAR review, operating legal entity `O6`, owner EU Beta Gate) are approved.
- **BYOK AI (`O4a` `CONFIRMED`):** Tenant policy defaults to EU-declared provider regions; enabling a non-EU provider requires explicit tenant-admin selection and transfer review (`O5`).
- **Payments, Email & Malware Scanning:** **Disabled at `$0`.** No vendor is assumed approved; each will undergo subprocessor/DPA review prior to activation in R11/R12.

## 3. Regional Legal Checkpoints (For Qualified Legal Counsel)
- **Phase 1 — EU-27 (Phase R11):** Executed Cloudflare DPA & SCCs, operating legal entity & Art. 27 representative (`O6`), GDPR Art. 28 processor terms, Art. 15–20 DSAR export/erasure, and AI DPIA.
- **Phase 2 — Egypt (Phase R14):** **Egyptian PDPL (Law No. 151 of 2020)** cross-border transfer, consent, and DPO obligations. **Cloudflare D1 does NOT provide Egyptian data residency**; if local hosting is legally or commercially required, deploy a dedicated Egypt PostgreSQL + object-storage cell via TaskTune's portable repository seam.
