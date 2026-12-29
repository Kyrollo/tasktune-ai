# Data Residency & Cross-Border Assessment (DRAFT)

> **Status:** `DRAFT — REQUIRES QUALIFIED LEGAL REVIEW (NOT LEGAL ADVICE, NOT COMPLIANCE CERTIFICATION)`
> **Dependencies:** Owner Decision O6 (target customer geography, Egypt PDPL / GDPR / MENA compliance obligations).

## 1. Platform Storage Architecture (Cloudflare Target)
TaskTune AI targets Cloudflare Workers, D1, R2, Vectorize, and Queues/Durable Objects (`776f0b633de4beac53f0148f457c14ec`, **not yet provisioned**).
- **Workers Compute:** Executes globally on Cloudflare's edge network; Smart Placement can optimize database proximity, **not** hard geographic residency guarantees unless explicit jurisdiction features/regional services are configured.
- **D1 Database:** Supports location hints / EU/FedRAMP jurisdiction configurations depending on plan; exact production jurisdiction must be confirmed before provisioning D1 in Phase H.
- **R2 Object Storage:** Supports jurisdiction constraints (`eu`, `fedramp`) and location hints at bucket creation time; changing jurisdiction later requires bucket migration.
- **Vectorize & Queues:** Subject to Cloudflare regional availability; verify data-residency guarantees against target customer contracts before Phase H.

## 2. External Subprocessor Flows (Pending O4/O5)
- **Billing (Stripe):** Cardholder data stays at Stripe; metadata flows to Stripe's regions.
- **AI / Embeddings / Email / Malware Scanner:** Vendor selection (O4) determines whether prompts, files, or emails cross national borders. Require zero-retention / no-training DPA confirmation (O5) before enabling live customer traffic.

## 3. Jurisdiction Checkpoints (For Qualified Legal Counsel — O6)
- **Egypt PDPL (Law No. 151 of 2020):** Assess cross-border transfer licensing/consent requirements for Egyptian customers before launch.
- **EU/UK GDPR:** Assess SCCs / adequacy decisions, EU D1/R2 jurisdiction selection, and Art. 28 DPA execution.
- **GCC / Enterprise Tenants:** Note that dedicated regional sharding is a future enterprise architecture trigger (only if contractually required or D1 10 GB/DB limit approached).
