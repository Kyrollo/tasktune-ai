# Data Retention & Deletion Policy (DRAFT — Revision 4: EU-27 First, Zero-Budget Aligned)

> **Status:** `DRAFT — REQUIRES QUALIFIED LEGAL REVIEW (NOT LEGAL ADVICE, NOT COMPLIANCE CERTIFICATION)`
> **Dependencies:** `O6` (GDPR statutory retention & operating entity), `O7` (backup cadence & RPO/RTO).

## 1. Retention Matrix by Data Category

| Data Category | Storage Table / Store | Retention / Profile | Deletion Trigger |
|---|---|---|---|
| Workspace Core Data (projects, tasks, comments, KB + FTS5 index) | EU D1 (`--jurisdiction=eu`, `company_id`-scoped) | Active while tenant in `trialing`/`active`/`past_due`/`suspended` | Hard purge after `deletion_pending` grace window |
| Uploaded Attachments *(disabled at `$0`)* | Future EU Object Storage (R12) + `task_attachments` | Active while task/tenant retained; `Infected` bytes purged immediately | Deleted on user delete or tenant purge |
| BYOK AI Credentials (Workspace & Personal) | EU D1 (`ai_provider_connections`, AES-256-GCM) | While active; revoked ciphertext wiped after rotation grace window | Immediate wipe on revoke, user DSAR erasure, or tenant purge |
| Tenant Audit Logs | EU D1 (`audit_logs`) | Profile policy: `minimal` 30d / `default` 90d / `max` 365d | Bounded cron prune (R4) + tenant purge |
| Platform Audit Logs | EU D1 (`platform_audit_logs`) | `TBD (recommend >= 365d for security/non-repudiation)` | Pseudonymized subject ref where legally required |
| Tenant Exports | EU D1 (`tenant_exports`) | Short expiry (`TBD — e.g., 7 days`) | Expired export payload cleared automatically |
| Billing Invoices & Refunds *(inactive at `$0`)* | EU D1 (`billing_invoices`, `billing_refunds`, `billing_webhook_events`) | Statutory EU/national accounting retention (`TBD — typically 6–10 years, O6`) | Retained minimally in pseudonymized/archived form |
| Sessions, Refresh Tokens & Turnstile Replay Hashes | EU D1 (`user_sessions`, `refresh_tokens`) / EU DO | Sessions revoked on logout/suspend; expired rows pruned (`30d`); Turnstile hashes expire after `5m` | Hard delete after expiry window |
| Sampled Workers Logs (Redacted) | Cloudflare Workers Logs Free | Up to **`7 days`** (verified Cloudflare Free max, `2026-12-30`) | Automatic Cloudflare expiry; zero PII/secrets/prompts logged |
| Backups / D1 Time Travel | Cloudflare D1 Time Travel (**`7 days`** Free / `30 days` Paid, verified `2026-12-30`) + region-matched exports | `TBD (O7)` | Ages out automatically on rolling expiry |

## 2. Lifecycle-Mapped Deletion, GDPR DSAR & FTS5 Recovery Notes
1. **Export Always Available:** During `cancellation_pending`, `deletion_pending`, and even Free-tier quota degradation (`PLATFORM_READ_ONLY`), Workspace Admin/Owner retains access to `POST /api/tenant-export/download` and `GET /api/tenant-export/history`.
2. **User-Level DSAR Erasure (Planned R4):** Erases/pseudonymizes an individual user's PII and wipes their personal BYOK credentials (GDPR Art. 17) while preserving tenant referential integrity (`ON DELETE RESTRICT` audit/task attribution replaced with deterministic anonymous reference).
3. **Tenant Grace Window & Hard Purge (`deleted`):** `deletion_pending` records `deletion_due_at` (`TBD — e.g., 30 days`). Hard purge cascades all tenant D1 rows, wipes encrypted Workspace & personal credentials, deletes any future vector/object prefixes, revokes all sessions, and locks lifecycle permanently (`deleted` has zero outbound transitions).
4. **Backup Transparency & FTS5 Rebuild:** Immutable snapshots age out automatically at rolling backup expiration; database restores rebuild D1 FTS5 virtual tables cleanly from restored `knowledge_chunks` base rows (`RSK-25`).
