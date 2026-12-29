# Data Processing Addendum & Subprocessor Register (DRAFT)

> **Status:** `DRAFT — REQUIRES QUALIFIED LEGAL REVIEW (NOT LEGAL ADVICE, NOT COMPLIANCE CERTIFICATION)`
> **Dependencies:** Owner Decisions O4 (vendor selection), O5 (AI data policy/no-training DPA), O6 (target geography & PDPL/GDPR review).

## 1. Processing Instructions & Confidentiality
TaskTune AI processes tenant personal data only on documented instructions from the Customer (via API/UI actions and workspace settings), ensures authorized personnel are bound by confidentiality, and maintains isolated platform audit trails (`platform_audit_logs`) separate from tenant `audit_logs`.

## 2. Proposed Subprocessor Register (Not Yet Contractually Finalized)

| Subprocessor | Purpose | Data Categories | Region / Residency | DPA / Training Opt-Out Status |
|---|---|---|---|---|
| **Cloudflare, Inc.** | Workers compute, D1 database, R2 object storage, Vectorize index, Queues/DO (target platform — staging not yet provisioned) | Workspace data, metadata, files, embeddings, logs | Global edge + jurisdiction hints (see O6) | `TBD — Verify executed Cloudflare DPA before Phase H` |
| **Stripe, Inc.** (D4) | Test-mode billing design now; live subscription billing only after approval | Billing email, legal name, invoice metadata (no raw card PAN/CVC stored by TaskTune) | US / EU (TBD) | `TBD — Test mode only; live approval gated` |
| **AI / LLM Provider** (D6) | Optional AI task guidance, chatbot, reports, comms drafts | Prompts, bounded workspace context | `TBD (O4)` | `TBD — Verify zero-retention / no-training DPA (O5)` |
| **Embedding Provider** (D6) | Multilingual EN/AR vector embeddings for KB RAG | KB chunks & queries | `TBD (O4)` | `TBD — Verify DPA & opt-out (O5)` |
| **Transactional Email Provider** (D6) | Invitations, password reset, billing dunning | Recipient email, subject, body | `TBD (O4)` | `TBD` |
| **Malware Scanner** (D6) | Asynchronous/synchronous attachment scanning | Uploaded file bytes / hashes | `TBD (O4)` | `TBD` |

## 3. Security Measures (Technical Summary — Local Implementation)
- Logical tenant partitioning (`company_id` composite PKs/FKs) + static verifier (`scripts/verify_d1_tenant_isolation.py`).
- AES-256-GCM encryption for tenant BYOK keys (`byok_crypto.mjs`).
- Fail-closed quarantine on unscanned/infected attachments (`cf06_integrations.mjs`).
- HMAC-SHA256 webhook & queue envelope verification with timestamp tolerance.
- Prompt-injection boundary delimiters (`<untrusted_data_*>`) and D1 ACL re-check on RAG results.

## 4. Incident Notification & Deletion Assistance
- Incident response process: [SECURITY-DISCLOSURE-AND-INCIDENT-POLICY.md](SECURITY-DISCLOSURE-AND-INCIDENT-POLICY.md).
- Export & deletion procedures: [DATA-RETENTION-DELETION-POLICY.md](DATA-RETENTION-DELETION-POLICY.md).
