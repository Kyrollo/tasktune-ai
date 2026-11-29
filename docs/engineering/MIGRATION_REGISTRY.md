# SQL Migration Registry

All scripts live in `tasktune-backend/Script Database/Migrations/` and MUST be idempotent (`IF OBJECT_ID(...) IS NULL`, `COL_LENGTH(...) IS NULL`, `sys.indexes`, etc.) and recorded in `dbo.SchemaMigrations`.

| Sequence | Filename | Purpose | Notes |
|---|---|---|---|
| `000` (Base) | `tasktune-backend/Script Database/setup_database.sql` | Initial TaskTune 23-table schema | Never drop live databases when upgrading |
| `002` | `20261117_002_account_security.sql` | Refresh tokens, password reset tokens, auth lockout fields, company `CompanyId` hardening | Account security baseline |
| `003` | `20261117_003_communication_approval_outbox.sql` | `CommunicationApprovals`, `CommunicationOutbox`, dead-letter columns | Human-in-the-loop Agent 5 outbox |
| `004` | `20261117_004_communication_outbox_leases.sql` | Outbox lease columns & retry locking support | Multi-worker outbox safety |
| `006` | `20261118_006_tenant_lifecycle.sql` | Company lifecycle (`Status`, `SuspendedAt`, `SuspensionReason`), `TenantLifecycleEvents` | `005` skipped in history; starts tenant lifecycle |
| `007` | `20261118_007_subscription_entitlements.sql` | `SubscriptionPlans`, `PlanFeatures`, `TenantSubscriptions`, `TenantSubscriptionEvents` | Plan & feature-gate entitlements |
| `008` | `20261118_008_usage_metering.sql` | `TenantUsageEvents` with unique tenant idempotency key & token/usage rollup support | Usage metering baseline |
| `009` | `20261128_009_schema_reconciliation_and_platform_audit.sql` | Reconcile `Bugs.ResolvedAt`, `Evaluations` `DECIMAL(5,2)` scores, `TaskAttachments.FileSize` `BIGINT NOT NULL`, `Positions.DepartmentId` nullable, `PlatformAuditLogs` | Live SQL Server <-> EF parity |
| `010` | `20261128_010_ai_quotas_billing_onboarding.sql` | `Companies.AiSuspended`, plan prices, `TenantAiUsageReservations`, `AiProviderCostLedger`, `BillingCustomers`, `BillingCheckoutSessions`, `BillingWebhookEvents`, `BillingInvoices`, `TenantOnboardingStates`, `TenantDataExportRequests` | Atomic AI quota reservation, billing, onboarding & export |
