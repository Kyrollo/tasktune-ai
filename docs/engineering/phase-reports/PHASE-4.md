# Phase 4 Completion Report — Transactional Email System, Outbox & SMTP Security

**Branch:** `phase/04-email-system`  
**Date:** 2026-12-20  
**Gate Status:** **PASSED**

## 1. Delivered Changes
1. **Migration `023` & `SystemEmailOutbox` (`EM-2`, `EM-3`, `EM-4`)**:
   - Added `20261220_023_system_email_outbox.sql` (`dbo.SystemEmailOutbox`, unique `UX_SystemEmailOutbox_IdempotencyKey`, tenant & lease indexes, self-recorded in `dbo.SchemaMigrations`) and registered its LF-normalized SHA-256 (`1F39C17B30A58E8EA6137803C7E7E720C995B855FF838A81BA3709D6DF352385`) in `docs/engineering/MIGRATION_REGISTRY.md`.
   - Added `SystemEmailOutbox` EF entity + `HasQueryFilter` tenant isolation + `TenantQueryFilterMetadataTests` registration.
   - Implemented `SystemEmailOutboxService` (`CreateEnqueuedRow`, atomic `UPDLOCK, READPAST, ROWLOCK` lease claiming under explicit `ReadCommitted` transaction — also fixing a pooled-connection `READPAST` isolation-level bug after `Serializable` transactions in `CommunicationOutboxWorker`! — deterministic exponential backoff, dead-lettering, `ReplayDeadLetterAsync`, and `GetMetricsAsync`).
   - Wired `CommunicationOutboxWorker` to drain both `SystemEmailOutbox` and `CommunicationOutbox` with PII-free SHA-256 recipient log hashing (`EM-7`).
2. **Atomic Transactional Invitation & Password-Reset Enqueue (`EM-2`, `EM-5`)**:
   - Updated `AccountSecurityWorkflowService.CreateInvitationAsync` and `RequestPasswordResetAsync` so when `Email:Outbox:Enabled=true`, the `AccountSecurityToken` and `SystemEmailOutbox` rows commit in **one single SQL transaction** with zero synchronous SMTP network calls on the HTTP request thread.
3. **Fail-Closed `Email:Mode` (`Disabled` | `Sink` | `Live`), Header-Injection & Domain Allow-List (`EM-1`, `EM-6`)**:
   - Hardened `SmtpTransactionalEmailSender` + `EmailInputGuard` to reject `\r` / `\n` / `\0` header injection in recipient, CC, sender, or subject; enforce `Email:AllowedRecipientDomains`; capture emails in-memory with zero sockets in `Sink` mode; fail closed in `Disabled` mode; and forbid `AllowLoopbackPlaintextForTesting` in Production (`ProductionSecurityConfigValidator`).
   - Added `docker-compose.test.yml` (internal-only `mailpit` profile), `Email__*` variables in `docker-compose.prod.yml`, and `TaskTuneSystemEmailDeadLetterPresent` alert in `deploy/monitoring/alerts.yml`.

## 2. Executed Verification Evidence
| Check | Command | Observed Result |
|---|---|---|
| Migration registry SHA-256 & compose checks | `pytest tasktune-agents/tests/test_migration_registry.py scripts/tests -q` & `docker compose -f docker-compose.test.yml config -q` | **29 passed, 0 failed**; compose valid (`exit 0`) |
| Real SQL Server + Real TCP RFC-5321 SMTP Wire Lifecycle (`EM-1`..`EM-8`) | `dotnet test --filter "SystemEmailOutboxSqlAndSmtpTests\|SqlServerTenantIsolationTests\|MigrationPreflightTests\|TenantQueryFilterMetadataTests\|AccountSecurityWorkflowTests\|CommunicationApprovalWorkflowTests\|CommunicationOutbox"` | **25 passed, 0 failed**: verified CRLF rejection, domain allowlist, Sink mode, SQL rollback = 0 rows, concurrent `UPDLOCK/READPAST` single-winner lease, live TCP SMTP `451` retry -> `DeadLetter` -> replay -> `250 OK` with `Message-ID` wire verification, and full invite + password-reset token redemption on SQL Server |
