# ADR-009 — Vendor-Neutral Service Abstractions & Billing-Disabled Commercial Architecture (Revision 4)

- **Status:** `SELECTED DEFAULT` (vendor-neutral interfaces, `BILLING_PROVIDER=disabled`, `ENABLE_ATTACHMENTS=false`, `EMAIL_PROVIDER=disabled` at `$0`) / `DEFERRED` (future funded vendor selections gated under `O3` / R12 / R14)
- **Date:** `2026-12-30` (Revision 4 finalized)
- **Core Rule:** Zero mandatory vendor assumptions. Do NOT assume Stripe, Paddle, Lemon Squeezy, Mollie, Paymob, Kashier, Brevo, Resend, or any scanner/vector/analytics vendor is approved or available to the owner. Local development and CI run 100% offline with deterministic fake adapters.

> **Verification Disclaimer:** Third-party non-Cloudflare limits noted for comparison (`2026-12-30`, marked **`[S]`**) are point-in-time research snapshots only — no third-party free tier is guaranteed to remain free, and NO vendor below is activated in Revision 4.

## 1. Ten-Category Vendor-Neutral Abstraction Matrix

| # | Category | Interface | Local Dev & CI (`$0`, offline) | Zero-Budget Staging (R9, `$0`) | Future Funded Options (Unapproved Research Only) | Honesty & Security Guardrails |
|---|---|---|---|---|---|---|
| 1 | **LLM** | `AiProviderAdapter` via Registry (`ADR-006`) | `LocalFakeAiAdapter` | Customer BYOK only (`O4a` `CONFIRMED`) | Any OpenAI-compatible API or native adapter chosen by Workspace/user | Never tie TaskTune to one vendor; zero TaskTune-funded inference |
| 2 | **Embeddings** | `EmbeddingProvider` (`ADR-006`) | `LocalDeterministicEmbedder` | **Disabled** (D1 FTS5 lexical default) | Customer-selected provider when EU vector store exists | Profile-pinned `(provider, model, dims, version, chunking, index_version)` |
| 3 | **Reranking** | `RerankAdapter` | `LocalLexicalReranker` | Built-in lexical ranking | Optional external rerank adapter later | Graceful no-op when unset |
| 4 | **Email** | `EmailProvider` (`send`, `verifyWebhook`) | `LocalFakeEmailAdapter` | **Disabled (`EMAIL_PROVIDER=disabled`)** | Unapproved candidates to evaluate after `O1` domain: Brevo (EU HQ, 300/day free w/ branding `[S]`), Resend (100/day, 3k/mo `[S]`), SMTP/HTTP relay | **Never claim live email verification works while sender is disabled.** Domain SPF/DKIM/DMARC is a separate R11 gate. |
| 5 | **Malware Scanning** | `MalwareScannerAdapter` | `DeterministicEicarScanner` | **Disabled (`ENABLE_ATTACHMENTS=false`)** | Future private ClamAV sidecar or private zero-retention DPA scanner (R12) | **NEVER send private customer files to public free scanners (e.g., VirusTotal Free).** Never claim file security while scanner is disabled; require verified Clean scan before any future download. |
| 6 | **Payments / Billing** | `BillingProvider` | `DeterministicBillingTestAdapter` (+ optional Stripe test plugin) | **`BILLING_PROVIDER=disabled`** (checkout disabled, zero prices) | See §2 research comparison (unapproved until `O3`/`O6`/R12) | Stripe is **NOT** a mandatory dependency; billing provider never hardcoded into tenant lifecycle or entitlements. |
| 7 | **Analytics** | `AnalyticsAdapter` | `NoopAnalyticsAdapter` | `NoopAnalyticsAdapter` | Privacy-first EU/self-hosted option later | Zero mandatory third-party JS trackers or marketing cookies |
| 8 | **Monitoring** | `ObservabilitySink` | In-memory capture (`deps.onLog`) | Workers Logs Free (`<=10%` sampled, redacted JSON, `7d`) | Funded OpenTelemetry / EU SIEM later | Zero prompts, keys, documents, or PII in logs |
| 9 | **Object Storage** | `ObjectStorageAdapter` | `InMemoryObjectStore` | **Disabled** (R2 excluded at `$0`) | EU R2 (`--jurisdiction eu`) or EU S3-compatible store when funded (R12) | Region-aware adapter; never store large attachments as D1 BLOBs |
| 10 | **Search / Vector DB** | `VectorStoreAdapter` | `D1Fts5LexicalStore` + `LocalVectorizeMockIndex` | **`D1Fts5LexicalStore`** (lexical only; semantic disabled) | Future EU-compatible `pgvector` / Qdrant (R12) | Never pretend lexical FTS5 = semantic vector retrieval; live D1 ACL check always precedes prompts |

## 2. Billing-Disabled Commercial Architecture & Payment Research (EU-27 First → Egypt Second)

### Active Revision 4 Posture (`SELECTED DEFAULT`)
- `BILLING_PROVIDER=disabled` · Checkout **disabled** · Live payment collection **disabled** · Zero published prices.
- Internal entitlement profiles **`minimal` (101)**, **`default` (102)**, **`max` (103)** (`monthly_price_cents = 0`) remain enforced server-side (`entitlement_engine.mjs`).
- Existing Stripe test-mode adapter (`billing_service.mjs`) is preserved strictly as an **optional local test plugin**, not a mandatory dependency.

### Payment Options Research Comparison (Unapproved — For Future Owner Decision `O3` + `O6`)
Selection depends directly on the owner's future operating legal entity (`O6`) and target market:

| Option | Type | EU-27 Entity / VAT Fit | Egypt Eligibility | Recurring SaaS & Refunds | Key Trade-Offs (Research Only — Not Approved) |
|---|---|---|---|---|---|
| **Paddle / Lemon Squeezy** | Merchant of Record (MoR) | Offloads EU VAT registration, B2B reverse-charge invoices, and chargebacks | Payout/KYC availability to Egypt must be verified directly with vendor **[S]** | Native subscriptions, dunning, refunds | Higher % fee (~5% + fixed **[S]**), drastically lower EU VAT overhead for lean teams |
| **Stripe Billing** | Payment Gateway + Billing | Native across EU-27 **[S]**; seller handles EU VAT (Stripe Tax is paid add-on) | **NOT natively supported directly from Egypt [S]** (requires eligible EU/US/UK entity) | Rich recurring/metering APIs; seller manages disputes | Lower tx fees for EU entities, higher tax/accounting overhead |
| **Mollie** | EU Regional Gateway | Native EU-27; SEPA, iDEAL, Bancontact, cards | **No** (EU entity & bank required **[S]**) | Recurring supported; simpler than Stripe/Paddle | Strong EU local methods; requires EU entity + own VAT filing |
| **Paymob / Kashier** *(Egypt — R14)* | Local Egypt Gateway | N/A | Native Egyptian entity, EGP/USD, Meeza, wallets **[S]** | Tokenization/recurring requires custom SaaS orchestration **[S]** | Needed for domestic Egypt EGP billing in Market #2 |
| **Fawry** *(Egypt — R14)* | Egypt Bill/Reference Network | N/A | Native Egypt kiosks/app/B2B invoices **[S]** | Poor fit for self-serve recurring SaaS | Optional B2B Egypt add-on only |

**No payment provider is assumed approved or available to the owner.** Selection occurs only at Phase R12 (EU commercial launch) and Phase R14 (Egypt expansion) once legal entity (`O6`) and commercial terms (`O3`) are finalized.
