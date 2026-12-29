# Data Retention & Deletion Policy (DRAFT)

> **Status:** `DRAFT — REQUIRES QUALIFIED LEGAL REVIEW (NOT LEGAL ADVICE, NOT COMPLIANCE CERTIFICATION)`
> **Dependencies:** Owner Decisions O6 (legal retention mandates), O7 (backup retention & RPO/RTO).

## 1. Retention Matrix by Data Category

| Data Category | Storage Table / Store | Retention / Profile | Deletion Trigger |
|---|---|---|---|
| Workspace Core Data (projects, tasks, comments, KB) | D1 (`company_id`-scoped) | Active while tenant in `trialing`/`active`/`past_due`/`suspended` | Hard purge after `deletion_pending` grace window |
| Uploaded Attachments | R2 (`quarantine/company-{id}/...`) + `task_attachments` | Active while task/tenant retained; `Infected` bytes purged immediately | Deleted on user delete or tenant purge |
| Tenant Audit Logs | `audit_logs` | Placeholder policy (`COST-INVENTORY.md`): `minimal` 30d / `default` 90d / `max` 365d | Automated prune job (Phase G/H) + tenant purge |
| Platform Audit Logs | `platform_audit_logs` | `TBD (recommend >= 365d for security/non-repudiation)` | Pseudonymized subject ref where legally required |
| Tenant Exports | `tenant_exports` | Configurable `expires_at` (`TBD — e.g., 7 days`) | Expired export payload cleared automatically |
| Billing Invoices & Refunds | `billing_invoices`, `billing_refunds`, `billing_webhook_events` | Statutory accounting retention (`TBD — e.g., 5–10 years per jurisdiction, O6`) | Retained minimally in pseudonymized/archived form |
| Sessions & Refresh Tokens | `user_sessions`, `refresh_tokens` | Revoked immediately on logout/suspend; expired rows pruned (`TBD — 30d`) | Hard delete after expiry window |
| Encrypted Backups | Off-site / Cloudflare D1 Time Travel | `TBD (e.g., 30 days rolling, O7)` | Ages out on rolling backup expiry |

## 2. Lifecycle-Mapped Deletion Workflow
1. **Export Opportunity:** During `cancellation_pending` and `deletion_pending`, CEO/Admin retains access to `POST /api/tenant-export/download` and `GET /api/tenant-export/history`.
2. **Grace Window:** Entering `deletion_pending` records `deletion_requested_at` and `deletion_due_at` (`TBD — e.g., 30 days`). Reversing to `active` is permitted only within the grace window.
3. **Hard Purge (`deleted`):** Deletes tenant rows via composite `company_id` cascade, deletes R2 prefix `quarantine/company-{id}/`, deletes tenant Vectorize IDs, revokes all sessions, and locks lifecycle state permanently (`deleted` has **zero** outbound transitions in `tenant_lifecycle.mjs`).
4. **Backup Transparency:** Backups are immutable snapshots; deleted tenant records remain inaccessible to the app and age out automatically at backup expiration.
