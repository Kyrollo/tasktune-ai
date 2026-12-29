# Privacy Policy (DRAFT)

> **Status:** `DRAFT — REQUIRES QUALIFIED LEGAL REVIEW (NOT LEGAL ADVICE, NOT COMPLIANCE CERTIFICATION)`
> **Effective Date:** `TBD (set prior to public launch)`
> **Operator / Legal Entity:** `[LEGAL_ENTITY_NAME — TBD]` | **Contact:** `[PRIVACY_CONTACT_EMAIL — TBD]`

## 1. Roles (Controller vs. Processor)
- **Customer Workspace Data:** Customer (Tenant organization) acts as **Data Controller**; TaskTune AI acts as **Data Processor** processing workspace data strictly on documented customer instructions.
- **Account, Billing & Platform Telemetry:** TaskTune AI acts as **Data Controller** for global user identity records (`identities`), billing contacts (`billing_customers`), security events, and platform audit logs (`platform_audit_logs`).

## 2. Categories of Data Processed
- **Identity & Auth:** Email address, display name, salted password hash (never plaintext), MFA enrollment status, session metadata (IP address, user agent, timestamps).
- **Workspace Content:** Projects, tasks, subtasks, comments, bugs, departments, positions, reporting lines, knowledge base collections/documents, communications, reports, and uploaded task attachments.
- **AI & RAG Interactions:** Prompts, chat thread history, AI usage token/request counters (`tenant_usage_counters`, `ai_usage_ledger`). Tenant BYOK API keys are stored encrypted with AES-256-GCM; raw keys are never logged.
- **Billing Metadata:** Legal name, billing email, tax ID placeholder, provider customer/subscription IDs, invoices, and refunds. Card numbers, PAN, CVC, and bank secrets are **never stored** by TaskTune AI (`scrubBillingPayload`).

## 3. Multi-Tenant Isolation & Security Controls
All tenant-owned records are logically partitioned by `company_id` with composite foreign keys, authenticated `TenantContext` enforcement, tenant-prefixed object keys, and mandatory live D1 ACL re-checks on retrieval.

## 4. Subprocessors & Cross-Border Processing
See [DPA-SUBPROCESSORS-DRAFT.md](DPA-SUBPROCESSORS-DRAFT.md) and [DATA-RESIDENCY-ASSESSMENT.md](DATA-RESIDENCY-ASSESSMENT.md). External AI, embedding, email, and malware-scanner vendors remain **TBD** pending Owner Decisions O4/O5/O6.

## 5. Data Subject Rights & Export
Workspaces support self-service JSON export (`POST /api/tenant-export/download` for CEO/Admin) and deletion requests aligned with [DATA-RETENTION-DELETION-POLICY.md](DATA-RETENTION-DELETION-POLICY.md). Rights under **Egypt PDPL (Law No. 151 of 2020)**, **EU/UK GDPR**, and other target-market laws must be verified by qualified legal counsel before public launch (O6).

## 6. Open Legal Review Placeholders
- Final legal entity, registered address, DPO / privacy officer contact.
- Cookie / local storage notice for final production auth cookie attributes.
- Jurisdiction-specific lawful basis table and international transfer clauses.
