# Data Processing Addendum & Subprocessor Register (DRAFT — Revision 4)

> **Status:** `DRAFT — REQUIRES QUALIFIED LEGAL REVIEW (NOT LEGAL ADVICE, NOT COMPLIANCE CERTIFICATION)`
> **Dependencies:** `O4`/`O4a` (`CONFIRMED`: Provider-Agnostic BYOK), `O5` (AI legal review), `O6` (operating legal entity & EU-27 scope), `O3` (future commercial billing).

## 1. Processing Instructions & Confidentiality
TaskTune AI processes tenant personal data only on documented instructions from the Customer (Data Controller) via API/UI actions and workspace settings, binds authorized personnel to confidentiality, and maintains isolated platform audit trails (`platform_audit_logs`) separate from tenant `audit_logs`.

## 2. Subprocessor Register (Revision 4 — Zero-Budget, BYOK, Vendor-Neutral)

| Subprocessor | Purpose | Data Categories | Region / Residency | Active at `$0`? | DPA / Transfer Status |
|---|---|---|---|---|---|
| **Cloudflare, Inc.** | Workers Free compute, EU D1 (`--jurisdiction=eu`), EU SQLite DO, Turnstile Free, sampled redacted Workers Logs (`776f0b633de4beac53f0148f457c14ec`, not yet provisioned) | Workspace data (EU D1), auth/abuse counters (EU DO), global edge request/Turnstile telemetry, redacted logs | Primary DB/DO pinned `eu`; compute/Turnstile/logs global edge (`ADR-007`) | **Staging target (R9 — synthetic only)** | `OWNER INPUT REQUIRED — Execute Cloudflare DPA & SCCs before real EU customer data (R11)` |
| **Customer-Selected BYOK AI Providers** (`O4a` `CONFIRMED`) | Optional chat, tools, structured JSON, etc., via Provider Registry using customer/user API keys | Prompts & bounded ACL-verified workspace context (never logged by TaskTune) | Selected by Workspace/user (EU default policy; non-EU opt-in only) | **Customer BYOK only** (offline fake in dev/CI; platform keys OFF) | Under BYOK, credential owner contracts directly with chosen vendor; legal review of processor wording & transfer disclosures required (`O5`) |
| **Transactional Email Provider** | Invitations, password reset, security alerts | Recipient email, subject, body | `TBD (none assumed approved)` | **NO (`EMAIL_PROVIDER=disabled`)** | `TBD prior to R11 domain-verified activation` |
| **Object Storage & Private Malware Scanner** | Task attachment quarantine, scanning, and clean storage | Uploaded file bytes / hashes | `TBD (EU jurisdiction required)` | **NO (`ENABLE_ATTACHMENTS=false`)** | `TBD — Public sample-sharing scanners prohibited; private zero-retention DPA required (R12)` |
| **Payment Provider / Merchant of Record** | Subscription invoicing, EU VAT, refunds (EU-27 first; Egypt later) | Billing contact, legal name, VAT ID, invoice metadata (zero card PAN/CVC stored by TaskTune) | `TBD (depends on O3 & O6 legal entity)` | **NO (`BILLING_PROVIDER=disabled`)** | `TBD prior to R12 commercial launch` |

## 3. Technical & Organizational Security Measures (Local Verified + Planned R1–R7)
- Logical tenant partitioning (`company_id` composite PKs/FKs) + static linter (`45/45`) + 17-family isolation suite (18 families in R7).
- AES-256-GCM BYOK vault strictly separating Workspace and personal credentials (`company_id|connection_id|owner_type|owner_user_id|provider_id|key_version` AAD; personal credentials inaccessible to Workspace administrators), explicit credential-source selection with zero silent payer switching, usage/audit attribution without key exposure, write-only secrets, rotation & revocation (`ADR-006`).
- Hardened AI egress guard: HTTPS-only, private/metadata IP block, exact-host allow-list, DoH validation, `redirect: "manual"`, explicit-only fallback (`ADR-006`).
- Cloudflare Turnstile Managed mode + mandatory server Siteverify + 5-min SHA-256 replay guard + layered DO rate limits (`ADR-008`).
- Live D1 `knowledge_access_grants` ACL re-check before retrieved chunks enter AI prompts (`cf06_hybrid_rag.mjs`).
- Redacted JSON structured logs & security headers (`observability.mjs`) — zero keys, prompts, documents, or PII logged.

## 4. Incident Notification & Deletion Assistance
- Incident response & GDPR 72-hour breach workflow: [SECURITY-DISCLOSURE-AND-INCIDENT-POLICY.md](SECURITY-DISCLOSURE-AND-INCIDENT-POLICY.md).
- Export, DSAR & deletion procedures: [DATA-RETENTION-DELETION-POLICY.md](DATA-RETENTION-DELETION-POLICY.md).
