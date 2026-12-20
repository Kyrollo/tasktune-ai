# TaskTune AI — Legal, Privacy & Compliance Preparation Package

> [!WARNING]
> **For Qualified Legal, Tax & Accounting Review Only.** Nothing in this document constitutes legal advice or statutory compliance certification. A qualified lawyer, accountant, and business owner must review and approve all terms for the target seller and customer jurisdictions before commercial launch.

## 1. Required Legal & Privacy Artifacts (Pre-Launch Checklist)
- [ ] **Terms of Service (ToS):** Governing subscription terms, acceptable use, AI output disclaimers, SLA/availability, limitation of liability, and governing law.
- [ ] **Privacy Notice:** Controller/processor disclosures, categories of personal/HR data processed, retention periods, and data-subject rights.
- [ ] **Data Processing Agreement (DPA):** Standard contractual terms for B2B tenants, including subprocessor list and cross-border transfer mechanisms.
- [ ] **Subprocessor & AI Provider Disclosure:** List infrastructure hosts (SQL Server, Redis, Qdrant, object storage, SMTP) and tenant-configured BYOK AI providers.
- [ ] **Data Retention & Deletion Policy:** Alignment between SQL soft/hard deletion, private attachment/knowledge blob deletion, Qdrant vector removal, and encrypted backup expiry.
- [ ] **Security Incident & Breach Notification Process:** Severity classification, containment, forensic evidence preservation, and statutory notification timelines.

## 2. Explicit Payroll & HR Scope Exclusions
- **Country-Neutral Payroll Only:** `PayrollController`, `PayrollPeriods`, and `Payslips` implement country-neutral gross/net arithmetic, immutable approved snapshots, maker-checker approval, and audit trails.
- **Excluded Until Jurisdiction Sign-Off:** Statutory income tax brackets, social insurance contributions, labor-law overtime/leave mandates, government payroll filings, and bank transfer file formats are **explicitly excluded** and must not be marketed as active until a target jurisdiction and qualified legal/accounting owner approve exact rules and test vectors.

## 3. Billing & Tax Obligations (Owner-Gated)
- Seller country, legal entity, settlement/display currencies, VAT/sales tax invoicing rules, and eligible payment processor must be confirmed in [DECISIONS_REQUIRED.md](../engineering/DECISIONS_REQUIRED.md) before enabling live payment collection.
