# Privacy Policy (DRAFT — Revision 4: EU-27 First GDPR, Egypt PDPL Planned)

> **Status:** `DRAFT — REQUIRES QUALIFIED LEGAL REVIEW (NOT LEGAL ADVICE, NOT COMPLIANCE CERTIFICATION)`
> **Effective Date:** `TBD (set prior to public/beta launch)`
> **Operator / Legal Entity:** `[LEGAL_ENTITY_NAME & COUNTRY — OWNER INPUT REQUIRED (O6)]` | **Business Address & Tax ID:** `[TBD (O6)]` | **EU Art. 27 Rep (if non-EU entity):** `[TBD (O6)]` | **Contact / DPO:** `[PRIVACY_CONTACT_EMAIL — TBD]`

## 1. Roles (Controller vs. Processor — GDPR Art. 4 & 28)
- **Customer Workspace Data:** Customer (Tenant organization) acts as **Data Controller**; TaskTune AI acts as **Data Processor** processing workspace data strictly on documented customer instructions.
- **Account, Billing & Security Telemetry:** TaskTune AI acts as **Data Controller** for global identity records (`identities`), billing contacts (`billing_customers`), anti-abuse Turnstile/rate-limit records, security events, and platform audit logs (`platform_audit_logs`).

## 2. Categories of Data Processed (Data Minimization — GDPR Art. 5)
- **Identity & Auth:** Email address, display name, salted password hash (never plaintext), MFA enrollment status, session metadata (IP address, user agent, timestamps).
- **Workspace Content:** Projects, tasks, subtasks, comments, bugs, departments, positions, reporting lines, knowledge collections/documents, communications, and reports. *(File attachments are disabled under the `$0` release until EU storage and private scanning are funded and approved.)*
- **Provider-Agnostic BYOK AI Interactions (`O4a` `CONFIRMED`):** Prompts and bounded ACL-verified context are sent **only** to the AI provider(s) explicitly configured by the Workspace or (where Workspace policy permits) the individual user — never silently routed to another vendor, never silently switching credential billing ownership, and never trained on by TaskTune. Workspace and personal API credentials are stored separately and encrypted with AES-256-GCM; **personal credentials are never accessible to Workspace administrators**; request audit and usage attribution record credential source/owner scope without exposing raw keys, prompts, or document contents in application logs.
- **Billing Metadata (Inactive While Checkout Disabled):** Legal name, billing email, VAT/tax ID, provider customer/subscription IDs, invoices, and refunds. Card numbers, PAN, CVC, and bank secrets are **never stored** by TaskTune AI.
- **Anti-Bot & Telemetry:** Cloudflare Turnstile verification tokens (short-lived SHA-256 replay hashes only, 5-min expiry) and sampled, redacted JSON request logs (`query strings` redacted). Zero mandatory third-party behavioral analytics trackers.

## 3. Multi-Tenant Isolation, Region & Subprocessors
All tenant-owned records are logically partitioned by `company_id` with composite foreign keys, authenticated `TenantContext`, and live D1 ACL re-checks on retrieval. Primary EU-27 workspace databases use Cloudflare EU jurisdiction (`--jurisdiction=eu`), while edge request routing, Turnstile, `DurableObjectId` metadata, and sampled redacted logs traverse Cloudflare's global edge under Cloudflare's DPA/SCCs. See [DPA-SUBPROCESSORS-DRAFT.md](DPA-SUBPROCESSORS-DRAFT.md) and [DATA-RESIDENCY-ASSESSMENT.md](DATA-RESIDENCY-ASSESSMENT.md).

## 4. Data Subject Rights & Export (GDPR Art. 15–20; Egypt PDPL Later)
Workspaces support self-service JSON export (`POST /api/tenant-export/download`), lifecycle deletion (`deletion_pending` → hard purge), and planned user-level DSAR export/pseudonymized erasure (Phase R4). **EU-27 GDPR** applies first; UK/Switzerland/non-EU EEA expansion (`O6`) and **Egypt PDPL (Law No. 151 of 2020)** disclosures (Phase R14) will be finalized prior to entering those markets.

## 5. Open Legal Review Placeholders (`O5`, `O6`)
- Operating legal entity, registration country, business address, tax registration, Art. 27 rep (if non-EU), DPO contact (`O6`).
- Final lawful basis table (GDPR Art. 6), AI processor terms (`O5`), and international transfer clauses (SCCs / adequacy).
- Final cookie / local storage notice (SPA uses in-memory access tokens and strictly necessary preference state; no marketing cookies).
