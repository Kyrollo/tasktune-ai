# Security Diff Review Receipts (`main..feat/production-remediation`)

- **Review date:** 2026-12-02 (UTC+02:00)
- **Historical 90-file diff snapshot scope:** `main` (`304075a32ba6d8b2d874cd7f96d6804aa6a5a081`) .. `feat/production-remediation` (`16613e4e17142dca3f0cd365e523c4f8e8ddaed6`) (`90` files, snapshot digest `tasktune-diff-snapshot/v1:sha256:54df8eb6dd199cac56ddc3d4454304e267d28081335020eb447762d85facd9cb`)
- **Post-snapshot working tree additions/modifications:** Independently reviewed in **Section 5** below (all uncommitted changes in `e:\TaskTune\tasktune-ai-remediation` relative to `16613e4e17142dca3f0cd365e523c4f8e8ddaed6`).
- **Reviewer notice:** Automated and internal engineering review only. **Does NOT constitute independent human security sign-off**, which remains a mandatory commercial release gate in [OUTSTANDING_OWNER_DECISIONS.md](../engineering/OUTSTANDING_OWNER_DECISIONS.md).
- **Receipts closed:** **90 / 90** (`100%` of `304075a..16613e4` snapshot) + **100% of post-`16613e4` working-tree delta** (see Section 5).

---

## Findings Identified & Fixed During This Review

| ID | File | Severity | Finding | Disposition & Regression Test |
|---|---|---|---|---|
| `SEC-DIFF-001` | `tasktune-agents/tasktune_shared/llm_factory.py` | Medium | `AnthropicMessagesChatModel._generate` coerced missing provider `usage` into `0` tokens instead of `None` ("not reported"), which would bypass conservative quota reservation retention in `TenantAiQuotaReservationService`. | `fixed-and-regression-tested` — updated `llm_factory.py` to leave `usage_metadata=None` when provider omits `input_tokens`/`output_tokens`; added `test_anthropic_missing_usage_stays_unreported` in `test_usage_metadata.py` (5/5 passing). |
| `SEC-DIFF-002` | `tasktune-backend/TaskTuneAPI/TaskTune.API/Controllers/UserPermissionsController.cs` & `ReportingLinesController.cs` | Low | Nullable dereference compiler warnings (`CS8602`) on `item.Resource`, `item.Action`, and `request.RelationshipType`. | `fixed-and-regression-tested` — added null-coalescing guards; 0 warnings in `TaskTune.API`. |
| `SEC-DIFF-003` | `tasktune-backend/TaskTuneAPI/TaskTune.API/Controllers/AttachmentsController.cs` & `KnowledgeBaseController.cs` | High | `IMalwareScanner` (`ClamAvMalwareScanner`) was registered in DI (`Program.cs`) and wired into `/api/health/ready`, but was not yet invoked during attachment or knowledge-base document uploads. | `fixed-and-regression-tested` — injected optional `IMalwareScanner` into both upload controllers to scan bytes before disk persistence, parsing, or storage, rejecting infected files (`422`) and failing closed (`503`) when `clamd` is unavailable. Verified by `UploadControllers_And_HealthReady_EnforceMalwareGateAndReadiness`. |

---

## Complete 90-File Review Receipts

### 1. .NET API Controllers, Middleware & Program (11 files)
| File | Risk | Verdict | Evidence / Tests |
|---|---|---|---|
| `tasktune-backend/TaskTuneAPI/TaskTune.API/Program.cs` | High | `reviewed-no-finding` | Validates `JwtSettings:SecretKey` (>=32 bytes), `AISecrets:EncryptionKey` (32B outside Dev), `Redis:ConnectionString` (required outside Dev), `AgentServices:ServiceApiKey` (>=32B), explicit `Cors:AllowedOrigins`, `KnownProxies` from `Security:TrustedProxies`, and middleware ordering (`ForwardedHeaders` -> `Auth` -> `DistributedRateLimit` -> `MfaStepUp` -> `TenantMembership` -> `Authorization`). Tested by `AdversarialAuthorizationSqlTests.UntrustedForwardedHeaders_AreIgnored_WhenProxyIsNotInKnownProxies`. |
| `tasktune-backend/TaskTuneAPI/TaskTune.API/Middleware/TenantMembershipMiddleware.cs` | Critical | `reviewed-no-finding` | Queries SQL directly for active user, active unrevoked/unconsumed/unexpired `UserSession`, and active `Company` (`IgnoreQueryFilters()` explicitly predicated on `CompanyId == companyId && Status == "Active"`). Tested by `TenantMembershipMiddlewareTests`. |
| `tasktune-backend/TaskTuneAPI/TaskTune.API/Middleware/MfaStepUpMiddleware.cs` | High | `reviewed-no-finding` | Enforces `mfa == "true"` on `HR`, `CEO`, `Admin`, and `platform_admin` across all routes except `GET /api/auth/mfa/status`, `POST /api/auth/mfa/setup`, `POST /api/auth/mfa/enable`, `POST /api/auth/refresh-token`, `POST /api/auth/logout`. Tested by `MfaStepUpMiddlewareTests`. |
| `tasktune-backend/TaskTuneAPI/TaskTune.API/Middleware/DistributedRateLimitMiddleware.cs` | High | `reviewed-no-finding` | Enforces `auth` (IP), `ai` (subject), `upload` (subject) limits; fails closed (`503`) if counter store is unavailable. Tested by `DistributedRateLimitMiddlewareTests`. |
| `tasktune-backend/TaskTuneAPI/TaskTune.API/Controllers/AuthController.cs` | Critical | `reviewed-no-finding` | MFA setup blocks overwrite when `IsEnabled == true` (`409`); `DisableMfa` requires current password + valid TOTP or recovery code; `GetSessions`/`RevokeSession` scoped to `CurrentUserId`. Tested by `MfaLifecycleAndStepUpTests`. |
| `tasktune-backend/TaskTuneAPI/TaskTune.API/Controllers/AIConfigController.cs` | High | `reviewed-no-finding` | Scoped to `CurrentCompanyId`; uses DNS-pinned `AIProviderEgress` client for model discovery; encrypts BYOK keys; never returns plaintext keys. Tested by `AIConfigurationStoreTests`. |
| `tasktune-backend/TaskTuneAPI/TaskTune.API/Controllers/BillingController.cs` | High | `reviewed-no-finding` | Uses `BillingCheckoutAdapterRegistry`; fails closed outside Development when provider unconfigured; sandbox routes gated off in Production. Tested by `BillingCheckoutAdapterTests`. |
| `tasktune-backend/TaskTuneAPI/TaskTune.API/Controllers/BillingWebhooksController.cs` | Critical | `reviewed-no-finding` | 256 KiB cap, constant-time HMAC/Stripe signature check, provider-mismatch rejection (`403`), `IsolationLevel.Serializable` idempotent event deduplication, `503` on transient failure. Tested by `BillingWebhookVerificationTests`. |
| `tasktune-backend/TaskTuneAPI/TaskTune.API/Controllers/SecurityCenterController.cs` | High | `reviewed-no-finding` | Requires `IsSecurityAdmin()`; `IgnoreQueryFilters()` on `UserSessions` is explicitly predicated by `s.User.CompanyId == companyId.Value`; revokes full session family on `RevokeTenantSession`. |
| `tasktune-backend/TaskTuneAPI/TaskTune.API/Controllers/UsersController.cs` | High | `reviewed-no-finding` | Scoped to `CurrentCompanyId`; uses `TenantSeatCapacityService` (`SERIALIZABLE` lock) for user creation/invites; excludes password hashes. Tested by `UsersControllerSeatCapacityTests` & `AdversarialAuthorizationSqlTests`. |
| `tasktune-backend/TaskTuneAPI/TaskTune.API/Support/TenantLifecycleService.cs` | High | `reviewed-no-finding` | Validates reason length, active actor, and `IsolationLevel.Serializable` state transition with audit `TenantLifecycleEvent`. Tested by `TenantLifecycleServiceTests`. |

### 2. .NET Support & Infrastructure Services (14 files)
| File | Risk | Verdict | Evidence / Tests |
|---|---|---|---|
| `tasktune-backend/TaskTuneAPI/TaskTune.API/Support/AIProviderHttpHandlerFactory.cs` | Critical | `reviewed-no-finding` | Validates DNS at socket connect, pins resolved IP while preserving TLS SNI, blocks loopback/private/reserved/Teredo/6to4 unless exact operator host-to-IP allowlist, disables proxies/cookies/redirects. Tested in `Wave3RagAndSecurityTests`. |
| `tasktune-backend/TaskTuneAPI/TaskTune.API/Support/AIProviderRegistry.cs` | High | `reviewed-no-finding` | Blocks disallowed IP ranges (including IPv4-mapped IPv6, Teredo, 6to4) and validates provider endpoints. |
| `tasktune-backend/TaskTuneAPI/TaskTune.API/Support/AccountSecurityWorkflowService.cs` | High | `reviewed-no-finding` | Single-use hashed invite/reset tokens (`SHA256`), email-bound, 48h expiry, `SERIALIZABLE` seat lock, revokes sessions on password reset. Tested by `AccountSecurityWorkflowTests`. |
| `tasktune-backend/TaskTuneAPI/TaskTune.API/Support/Billing/BillingCheckoutAdapter.cs` | High | `reviewed-no-finding` | Provider-neutral interface + `SandboxBillingCheckoutAdapter` only; unknown providers fail closed. Tested by `BillingCheckoutAdapterTests`. |
| `tasktune-backend/TaskTuneAPI/TaskTune.API/Support/Knowledge/DocumentTextExtractor.cs` | High | `reviewed-no-finding` | Enforces `ValidateOfficeArchiveExpansion` before `ZipArchive` / `XDocument.Load` (default DTD prohibited). Tested by `Wave3RagAndSecurityTests`. |
| `tasktune-backend/TaskTuneAPI/TaskTune.API/Support/Knowledge/KnowledgeAccessService.cs` | Critical | `reviewed-no-finding` | Explicitly filters both `a.CompanyId == user.CompanyId` AND `a.Collection.CompanyId == user.CompanyId && a.Collection.IsActive`. Tested by `AdversarialAuthorizationSqlTests`. |
| `tasktune-backend/TaskTuneAPI/TaskTune.API/Support/Knowledge/KnowledgeBlobStorageService.cs` | Critical | `reviewed-no-finding` | Magic-byte validation, opaque storage keys, ZIP entry count (`2048`), expanded size (`100 MiB`), and XML entry size (`16 MiB`) limits. Tested by `Wave3RagAndSecurityTests`. |
| `tasktune-backend/TaskTuneAPI/TaskTune.API/Support/Knowledge/KnowledgeEmbeddingService.cs` | High | `reviewed-no-finding` | Reserves AI quota via `TenantAiQuotaReservationService` before embedding calls and uses named DNS-pinned `AIProviderEgress` client. Tested by `Wave3RagAndSecurityTests`. |
| `tasktune-backend/TaskTuneAPI/TaskTune.API/Support/Security/DistributedRateLimitStore.cs` | High | `reviewed-no-finding` | Redis atomic increment + expiry; fails closed when Redis errors occur. Tested by `RedisDistributedRateLimitIntegrationTests`. |
| `tasktune-backend/TaskTuneAPI/TaskTune.API/Support/TenantAiQuotaReservationService.cs` | Critical | `reviewed-no-finding` | `SERIALIZABLE` lock on `TenantSubscriptions`, idempotency key deduplication, conservative retention of `SettledTokens == null` against monthly cap. Tested by `AiQuotaReservationAdversarialTests`. |
| `tasktune-backend/TaskTuneAPI/TaskTune.Infrastructure/Models/TaskTuneDbContext.cs` | Critical | `reviewed-no-finding` | Global tenant query filters on all tenant-owned entities; verified by `TenantQueryFilterMetadataTests` & `AdversarialAuthorizationSqlTests`. |
| `tasktune-backend/TaskTuneAPI/TaskTune.Infrastructure/Models/UserSession.cs` | Medium | `reviewed-no-finding` | Persists `MfaAuthenticated` bit (`false` default) across refresh tokens. Tested by `WorkforceSqlMigrationIntegrationTests`. |
| `tasktune-backend/TaskTuneAPI/TaskTune.Infrastructure/Services/AuthService.cs` | Critical | `reviewed-no-finding` | Validates BCrypt password, active user & active tenant, MFA TOTP/recovery code, propagates `MfaAuthenticated` across refresh rotation, revokes session family on reuse. Tested by `AuthServiceTests` & `MfaLifecycleAndStepUpTests`. |
| `tasktune-backend/TaskTuneAPI/TaskTune.Infrastructure/Services/MembershipValidationCache.cs` | High | `reviewed-no-finding` | Process-local validation cache removed from middleware auth decisions; stale-session cross-replica fix verified. |

### 3. Python Agents, Shared Guards & Tests (8 files)
| File | Risk | Verdict | Evidence / Tests |
|---|---|---|---|
| `tasktune-agents/agent_security.py` | Critical | `reviewed-no-finding` | Pure ASGI middleware: constant-time `X-TaskTune-Service-Key`, bounded concurrency semaphore, bounded chunked/declared body buffering (`413`), total read deadline (`408`) releasing semaphore, `nosniff` + `no-store`. Tested by `test_agent_security.py`. |
| `tasktune-agents/tasktune_shared/provider_egress.py` | Critical | `reviewed-no-finding` | DNS validation at connect time, direct IP dialing with original TLS SNI, blocks non-global & well-known NAT64 `64:ff9b::/96`, exact operator allowlist, strips `cookie`/`set-cookie`, disables ambient proxies/redirects. Tested by `test_provider_egress.py`. |
| `tasktune-agents/tasktune_shared/llm_factory.py` | High | `fixed-and-regression-tested` | Fixed missing-usage coercion in `AnthropicMessagesChatModel` (`SEC-DIFF-001`); all OpenAI-compatible & Anthropic paths use DNS-pinned clients. |
| `tasktune-agents/requirements.txt` | Medium | `reviewed-no-finding` | Pinned dependencies including `pypdf`; `pip-audit` clean. |
| `tasktune-agents/.env.example` | Low | `reviewed-no-finding` | Placeholder-only environment template; no real secrets. |
| `tasktune-agents/tests/test_migration_registry.py` | Low | `reviewed-no-finding` | Verifies LF-normalized SHA-256 checksums of all SQL migrations against `MIGRATION_REGISTRY.md`. |
| `tasktune-agents/tests/test_multi_provider_and_rag.py` | Low | `reviewed-no-finding` | Provider & RAG boundary tests. |
| `tasktune-agents/tests/test_provider_egress.py` | Low | `reviewed-no-finding` | DNS rebinding, NAT64, cookie isolation, and allowlist tests. |

### 4. SQL Migrations, Frontend, CI/Ops, Tests & Documentation (57 files)
| Group | Count | Verdict | Notes |
|---|---|---|---|
| SQL Migration (`20261130_022_privileged_session_mfa_assurance.sql`) | 1 | `reviewed-no-finding` | Idempotent `COL_LENGTH` guard, `MfaAuthenticated BIT NOT NULL DEFAULT (0)`, self-recorded in `SchemaMigrations`. |
| Frontend (`App.jsx`, `AuthContext.jsx`, `Settings.jsx`, `mfaStepUp.test.js`) | 4 | `reviewed-no-finding` | Enforces privileged MFA route guard and sign-in-again UX; verified by `mfaStepUp.test.js` (6/6 passing). |
| .NET Test Suites (`tasktune-backend/TaskTuneAPI/TaskTune.Tests/*.cs`) | 12 | `reviewed-no-finding` | Regression & adversarial suites using synthetic data and disposable GUID databases only. |
| CI Workflows (`.github/workflows/dependency-scan.yml`, `e2e.yml`, `quality.yml`) | 3 | `reviewed-no-finding` | Read-only `contents` permissions; third-party actions pinned to immutable release commit SHAs. |
| Ops / Deploy (`deploy/Caddyfile`, `deploy/monitoring/alerts.yml`, `docker-compose.prod.yml`, `scripts/backup-and-restore-drill.ps1`) | 4 | `reviewed-no-finding` | Safe defaults (`TASKTUNE_AGENT_ALLOWED_PRIVATE_PROVIDER_DESTINATIONS` empty); staging/topology verification tracked in Phase 9. |
| Documentation, SBOMs & Test Artifacts (`AGENTS.md`, `docs/**`, `findings.md`, `progress.md`, `task_plan.md`, `tasktune-agents/project_run_guide.md`) | 33 | `not-applicable-with-reason` | Documentation, SBOM JSON inventories, and TRX test artifacts; no executable runtime surface; reconciled in Phase 0. |

---

## 5. Post-Snapshot Working-Tree Delta Review (Added & Modified Since `16613e4e17142dca3f0cd365e523c4f8e8ddaed6`)

All files modified or added after the 90-file `304075a..16613e4` snapshot were reviewed directly on disk and via `git diff 16613e4`. **Note:** This engineering review does not replace independent human security sign-off.

### 5.1 Runtime Backend, Python & Frontend Modifications/Additions
| File | Change | Risk | Verdict | Review Basis & Verification |
|---|---|---|---|---|
| `TaskTune.API/Support/Knowledge/ClamAvMalwareScanner.cs` | Added | Critical | `reviewed-no-finding` | Streams bytes over TCP `zINSTREAM\0`, clamps `TimeoutMs` (`500..30000`), fails closed as `Unavailable`, quarantines infected payloads outside `wwwroot` under `App_Data/quarantine/{companyId}/`, adds `PingAsync` (`zPING\0` -> `PONG`) and `PurgeExpiredQuarantineFiles()` (`1..365` days, default `30`). Verified by `ClamAvMalwareScannerTests` (incl. real `ClamAV 1.5.5/28196`). |
| `TaskTune.API/Controllers/AttachmentsController.cs` | Modified | Critical | `fixed-and-verified` (`SEC-DIFF-003`) | Scans upload stream before staging to disk or allocating quota; returns `422` (`Infected`) or `503` (`Unavailable`) while preserving optional ctor default `null` for compatibility and keeping disabled dev flows working. |
| `TaskTune.API/Controllers/KnowledgeBaseController.cs` | Modified | Critical | `fixed-and-verified` (`SEC-DIFF-003`) | Scans `rawBytes` after magic-byte check and before `ExtractPagesAsync`/storage/vector indexing; returns `422` (`Infected`) or `503` (`Unavailable`). |
| `TaskTune.API/Controllers/HealthCheckController.cs` | Modified | High | `reviewed-no-finding` | `Ready` calls `IMalwareScanner.PingAsync` when registered; returns `503 Degraded` if `MalwareScan:Enabled=true` and `clamd` is unreachable without leaking host/port. |
| `TaskTune.API/Controllers/CommentsController.cs` | Modified | High | `reviewed-no-finding` | Adds `DELETE {commentId:int}`; enforces `GetCurrentUserId`, `_taskService.CanAccessTaskAsync`, and `comment.UserId == userId.Value || canModerate` (`403 Forbid`). |
| `TaskTune.API/Controllers/PayrollController.cs` | Modified | High | `reviewed-no-finding` | Enforces maker-checker separation in `ApprovePeriod` (`period.CreatedBy == actorId.Value` -> `409 Conflict`). Verified by `PayrollSqlWorkflowTests` & `RemainingHighRiskRouteAuthzTests`. |
| `TaskTune.API/Controllers/ReportingLinesController.cs` & `UserPermissionsController.cs` | Modified | Low | `fixed-and-verified` (`SEC-DIFF-002`) | Null-coalescing guards eliminating `CS8602` warnings. |
| `TaskTune.API/Program.cs` | Modified | Medium | `reviewed-no-finding` | Registers `IMalwareScanner` -> `ClamAvMalwareScanner` scoped service. |
| `TaskTune.API/Support/CommunicationOutboxDeliveryProcessor.cs` & `CommunicationOutboxWorker.cs` | Added / Modified | High | `reviewed-no-finding` | Extracts lease-verified outbox delivery, deterministic backoff, dead-lettering, and `Email:Outbox:Enabled=false` default; suppresses raw SMTP errors (`safeError`). Verified by `CommunicationOutboxDeliveryWorkflowTests` (5/5). |
| `TaskTune.Infrastructure/Models/TaskTuneDbContext.cs` | Modified | High | `reviewed-no-finding` | Adds `.ValueGeneratedNever()` on `Users.IsActive` so EF Core always persists explicit boolean values on `setup_database.sql` SQL Server inserts (fixes SQL 515 onboarding failure). Verified by `OnboardingPersistenceSqlTests` & Playwright E2E. |
| `tasktune-agents/tasktune_shared/llm_factory.py` & `tests/test_usage_metadata.py` | Modified | Medium | `fixed-and-verified` (`SEC-DIFF-001`) | Preserves `usage_metadata=None` when Anthropic omits token counts (`test_anthropic_missing_usage_stays_unreported`). |
| `tasktune-frontend/package-lock.json` | Modified | Medium | `reviewed-no-finding` | `cross-spawn` advisory resolution; `npm audit --audit-level=moderate` reports `0` vulnerabilities. |

### 5.2 Ops, CI Workflows, Scripts & Verification Suites Added After `16613e4`
| Group | Verdict | Review Basis |
|---|---|---|
| `.github/workflows/license-policy.yml` | `reviewed-no-finding` | `permissions: contents: read`; third-party GitHub Actions pinned to full commit SHAs; `npm ci --ignore-scripts`; runs `scripts/check-licenses.py`. |
| `docker-compose.prod.yml` & `deploy/monitoring/alerts.yml` | `reviewed-no-finding` | Pins `clamav` to immutable digest `clamav/clamav:stable@sha256:cc5dfc094ba3afcec914ce00a860e9263d24ac6625131fc69c943cdd2bae5f56` on `internal` network with `CLAMAV_NO_FRESHCLAMD=false`, `FRESHCLAM_CHECKS=24`, persistent `clamav_db`, healthcheck, and `TaskTuneMalwareScannerUnavailable` alert; offline `docker compose config -q` passed. |
| `scripts/backup-and-restore-drill.ps1` | `reviewed-no-finding` | Refuses defaulting to `TaskTuneAIDatabase`; requires explicit `-DatabaseName` or `-DisposableSelfTest`; runs checksummed backup, `RESTORE VERIFYONLY`, and isolated restore verification. |
| `scripts/check-licenses.py`, `generate-sboms.py`, `build-route-authorization-coverage.py`, `run-isolated-e2e.ps1` | `reviewed-no-finding` | Read-only/local verification utilities using disposable GUID SQL databases (`TaskTuneE2E_*`) and synthetic data only. |
| `TaskTune.Tests/*.cs` (14 new/updated files) & `e2e/commercial-journeys.spec.js` | `reviewed-no-finding` | Use uniquely named disposable databases (`EnsureDeletedAsync` cleanup), synthetic credentials, and local HTTP mocks only. |
| `docs/commercial/*`, `docs/engineering/*`, `docs/security/*` | `not-applicable-with-reason` | Release documentation, SBOMs, coverage CSVs, and TRX artifacts; zero executable surface. |
