# SQL Migration Registry

All scripts live in `tasktune-backend/Script Database/Migrations/` and MUST be idempotent (`IF OBJECT_ID(...) IS NULL`, `COL_LENGTH(...) IS NULL`, `sys.indexes`, etc.) and recorded in `dbo.SchemaMigrations`.

> [!WARNING]
> **Never run `setup_database.sql` against an existing or production database.** It executes `DROP DATABASE [TaskTuneAIDatabase]` and recreates the database from scratch. Use `setup_database.sql` only for fresh disposable development/rehearsal initialization, followed by all numbered migrations in order.

## Authoritative Migration Sequence (`000`, `002`–`021`)

*Note: Sequence `001` is represented by `000` (`setup_database.sql`) and sequence `005` is an intentional historical gap.*

| Sequence | Filename | Purpose | Preconditions | Idempotency & Tx Safety | `SchemaMigrations` Tracked | SHA-256 Checksum |
|---|---|---|---|---|---|---|
| `000` (Base) | `tasktune-backend/Script Database/setup_database.sql` | Initial TaskTune 23-table schema | Fresh empty instance (`DROP DATABASE` if `TaskTuneAIDatabase` exists) | **Destructive** (not idempotent) | No (creates base schema) | `CF162461171597B10AA6B7C9B26A79D8FDB2A6771D15ED84D4AC67779345265C` |
| `002` | `20261117_002_account_security.sql` | Refresh tokens, password reset tokens, auth lockout fields, `CompanyId` hardening | `000` | `IF OBJECT_ID` / `COL_LENGTH` guards | No (pre-registry) | `BCF8AA4409609C0E46B082B02C9620D525681A51896D24119EE00930C28E7431` |
| `003` | `20261117_003_communication_approval_outbox.sql` | `CommunicationApprovals`, `CommunicationOutbox`, dead-letter columns | `002` | `IF OBJECT_ID` / `COL_LENGTH` guards | No | `54FD75B7980E2AF7324332D7959C69C1753EE8BBF7ACF107204D278208A99B30` |
| `004` | `20261117_004_communication_outbox_leases.sql` | Outbox lease columns & retry locking support | `003` | `COL_LENGTH` / `sys.indexes` guards | No | `0F3F90047D874E5F18972F5BDFF22BBE32BD665F33E44FE13537B4229D15B05A` |
| `005` | *(Intentional historical gap)* | Skipped in repository history | — | — | — | — |
| `006` | `20261118_006_tenant_lifecycle.sql` | Company lifecycle (`Status`, `SuspendedAt`, `SuspensionReason`), `TenantLifecycleEvents` | `002` | `COL_LENGTH` / `IF OBJECT_ID` guards | No | `31E58ACE029A9922C1B3583E00F0593D86060E6CE4E4AA7682701E54BDD43922` |
| `007` | `20261118_007_subscription_entitlements.sql` | `SubscriptionPlans`, `SubscriptionPlanFeatures`, `TenantSubscriptions`, `TenantSubscriptionEvents` | `006` | `IF OBJECT_ID` + `NOT EXISTS` seed guards | No | `9C334BDE4CFE72E3908970A88A8A6C0F6064583A3BCA99B66AF20E1FD527B501` |
| `008` | `20261118_008_usage_metering.sql` | `TenantUsageEvents` with unique tenant idempotency key & token/usage rollup support | `007` | `IF OBJECT_ID` / `sys.indexes` guards | No | `05596AA2DD1FEA3AB700A82FE4BA152F8BB5E551DDDA4A0345372CA9B8DBE133` |
| `009` | `20261128_009_schema_reconciliation_and_platform_audit.sql` | Reconcile `Bugs.ResolvedAt`, `Evaluations` `DECIMAL(5,2)`, `TaskAttachments.FileSize` `BIGINT`, `Positions.DepartmentId` nullable, `PlatformAuditLogs` | `008` | `COL_LENGTH` / `IF OBJECT_ID` guards | No | `7C880AB796906254963B55F8B68A383BAC1CCC7E7B71C8A05EBB77415D398705` |
| `010` | `20261128_010_ai_quotas_billing_onboarding.sql` | `Companies.AiSuspended`, plan prices, `TenantAiUsageReservations`, `AiProviderCostLedger`, `Billing*`, `TenantOnboardingStates`, `TenantDataExportRequests` | `009` | `COL_LENGTH` / `IF OBJECT_ID` guards | No (introduces `SchemaMigrations` usage in `011+`) | `6271C6D9019560ED0CD8EBFACB1282237582F5AAB5E905986B0432FC01707267` |
| `011` | `20261128_011_byok_plans_and_platform_owner.sql` | `Companies.IsPlatformHost`, BYOK plan normalization (`MonthlyAiTokenLimit = NULL`), canonical `ai.email_recommendations` feature | `010` | `COL_LENGTH` / `NOT EXISTS` guards | Yes (self-recorded) | `9B6D9291FCCF7B1CE9313D49490EB82FF1E913528E47F89C841CEE4DFC6E097E` |
| `012` | `20261128_012_api_key_consumption_tracking.sql` | `AiProviderCostLedger` (`ApiKeyId`, `ApiKeyLabel`, `ApiKeyMasked`) + `IX_AiProviderCostLedger_Company_ApiKeyId` | `010` | `COL_LENGTH` / `sys.indexes` guards | Yes (self-recorded) | `494FA28F3822A6F1F40FF67AD1AE040055B336A6C73EEF13C74910B4BBCE04DB` |
| `013` | `20261128_013_knowledge_base_rag.sql` | `KnowledgeCollections`, `KnowledgeDocuments`, `KnowledgeChunks`, `KnowledgeCollectionAccess` + indexes | `010` | `IF OBJECT_ID` / `sys.indexes` guards | Yes (self-recorded) | `BA930E916C3545B3983A53BC1A6B96BDF0E0097D6E053D34E46849A38F3130C9` |
| `014` | `20261128_014_security_threatguard_and_mfa.sql` | `UserMfaSettings`, `SecurityEvents`, `SecurityBlockedTargets` + performance indexes on `Tasks` & `Notifications` | `010` | `IF OBJECT_ID` / `sys.indexes` guards | Yes (self-recorded) | `0BDAA028718860C8174C007A9FC064C04C0BB69E4A28315C2372083D1565898C` |
| `015` | `20261129_015_employee_access_and_reporting.sql` | `UserPermissionOverrides`, `EmployeeReportingLines` + unique/active indexes | `010` | `IF OBJECT_ID` + `SET XACT_ABORT ON; BEGIN TRAN` | Yes (recorded by `021`) | `AB4A96405B2843A696D243F4913AA19749A630204A185708C74D4D98AA5962B5` |
| `016` | `20261129_016_leave_management.sql` | `LeaveTypes`, `LeaveBalances`, `LeaveRequests`, `CompanyHolidays` | `015` | `IF OBJECT_ID` + `SET XACT_ABORT ON; BEGIN TRAN` | Yes (recorded by `021`) | `30C0127FBB5097D08218F15BDA369701ACC87664E8B34F87AC8B7ACF37615D9C` |
| `017` | `20261129_017_attendance_and_shifts.sql` | `WorkShifts`, `EmployeeShiftAssignments`, `AttendanceRecords` | `015` | `IF OBJECT_ID` + `SET XACT_ABORT ON; BEGIN TRAN` | Yes (recorded by `021`) | `18D7B5A5AE3EEEF5AC92D59539BDB884CB3BDE262F9FC414F739CAC54834212C` |
| `018` | `20261129_018_attendance_system_capture_source.sql` | Updates `CK_AttendanceRecords_Source` check constraint to include `N'system'` | `017` | `sys.check_constraints` + `SET XACT_ABORT ON; BEGIN TRAN` | Yes (recorded by `021`) | `FD1A46680475268A4E05AF80FCA85874136D8CDCF143CC1603A9BE1C23CAB052` |
| `019` | `20261129_019_hr_workforce_lifecycle.sql` | `JobApplicants`, `OnboardingTasks`, `PerformanceGoals`, `ExpenseClaims`, `CompanyAssets`, `BenefitPlans`, `EmployeeBenefits` | `015` | `IF OBJECT_ID` + `SET XACT_ABORT ON; BEGIN TRAN` | Yes (recorded by `021`) | `A426C0C84BCC9EF556191B32BE82A6FE3167F4418092E49206E56330E09A77BF` |
| `020` | `20261129_020_payroll_foundation.sql` | `PayrollPeriods`, `Payslips` (country-neutral; statutory deductions entered by HR) | `015` | `IF OBJECT_ID` + `SET XACT_ABORT ON; BEGIN TRAN` | Yes (recorded by `021`) | `F54249C60DA2D073C3981CB44839A2EDF43DFFC2E62D41050123F5EE38C2E472` |
| `021` | `20261129_021_hr_module_feature_entitlements.sql` | Seeds `hr.core_hr`, `hr.leave`, `hr.attendance`, `hr.workforce`, `hr.payroll` on commercial plans; batch-records `015`–`021` in `SchemaMigrations` | `007`, `015`–`020` | `NOT EXISTS` guards | Yes (records `015`–`021`) | `DABDE7179EF89FECDE690CD6F11DE3032D7906651FD0F6128794A8BA713AA1E4` |

## Rerun, Failure & Rollback Policy

- **Idempotency:** Verified on 2026-11-30 against `MSSQL$SQLEXPRESS` — all 19 scripts (`002`–`021`) ran twice sequentially with `exit=0`, preserving all 69 tables and 11 `SchemaMigrations` rows.
- **Mid-migration failure recovery:** Scripts `015`–`020` wrap all DDL in `SET XACT_ABORT ON; BEGIN TRANSACTION; ... COMMIT TRANSACTION;` and roll back automatically on error. Scripts `002`–`014` and `021` use `GO`-separated batches with `IF OBJECT_ID` / `COL_LENGTH` / `NOT EXISTS` guards; if a batch fails, fix the underlying condition and re-run the script, or restore from the pre-migration backup.
- **Rollback:** Never blindly drop tables in production. Prefer a reviewed forward-fix script or restore from the verified pre-migration SQL Server backup.
