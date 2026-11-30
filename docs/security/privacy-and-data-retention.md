# TaskTune AI — Privacy, Data Retention & Erasure Policy

**Scope:** W9-F (P2) — Tenant data export, retention, legal hold, and customer deletion procedures.

## 1. Data Classification
- **Confidential HR & Payroll:** `PayrollPeriods`, `Payslips`, `LeaveRequests`, `AttendanceRecords`, `ExpenseClaims`, `JobApplicants`. Access restricted to HR/CEO/Admin and self-service employee views.
- **Tenant Workspace & AI Content:** `Projects`, `Tasks`, `TaskAttachments`, `KnowledgeDocuments`, `KnowledgeChunks`, `ChatThreads`, `ChatMessages`.
- **Security & Audit Ledgers:** `AuditLogs`, `SecurityEvents`, `PlatformAuditLogs`, `BillingInvoices`. Retained for compliance/integrity; never silently purged.

## 2. Customer Data Export (Right of Portability)
- Self-service tenant export via `POST /api/tenant-export/download` (`CEO,Admin`), logged in `TenantDataExportRequests` with SHA-256 checksum.
- Exports automatically exclude `PasswordHash`, `RefreshToken`, and decryptable `aiConfig` secrets.

## 3. Tenant Offboarding & Deletion
1. Suspend tenant workspace (`POST /api/platform/tenants/{id}/suspend`) and revoke all active `UserSessions`.
2. Generate final export archive if requested by the customer before retention window closes.
3. After the contractual retention / legal-hold window expires:
   - Delete private attachment files and knowledge-base files from local/R2 storage.
   - Delete tenant vector points from Qdrant (`CompanyId` filter).
   - Purge or anonymize tenant relational rows in dependency order under a reviewed maintenance script.
