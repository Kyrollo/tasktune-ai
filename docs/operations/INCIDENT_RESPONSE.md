# TaskTune AI — Incident Response & Operational Runbooks

- **Target Environments:** Cloudflare Workers (`tasktune-saas-staging`), EU D1 (`tasktune-d1-eu-staging`), SQLite-backed `AbuseLimiterDO`
- **Escalation & Severity:** `SEV-1` (tenant isolation breach, secret compromise, complete outage, data corruption) · `SEV-2` (auth/DB/payment degradation, DLQ growth) · `SEV-3` (single-tenant AI provider outage, non-critical UI issue)
- **Golden Rule:** Never print secrets, JWTs, passwords, or tenant PII in incident tickets or logs. Never weaken PBKDF2-100k, MFA, Turnstile, or Cloudflare Access to mitigate an outage.

---

## 1. Authentication Outage (`SEV-1` / `SEV-2`)
- **Signals:** Spike in `401`/`403`/`500` on `/api/auth/login` or `/api/platform/auth/login`; `TaskTuneAuthFailureSpike`; `/api/health/ready` reports `jwtSecret: false` or `productionAuthReady: false`.
- **Triage:**
  1. Check `GET /api/health/live`, `GET /api/health/ready`, and `GET /api/auth/policy-status`.
  2. Stream redacted logs via `npx.cmd wrangler tail tasktune-saas-staging` (do not log raw tokens).
  3. Check Cloudflare status (Workers / Turnstile Siteverify / Access JWKS) and verify `AbuseLimiterDO` is not returning false-positive `429`.
- **Mitigation:**
  - If recent deploy regressed auth: roll back via `npx.cmd wrangler rollback` to previous verified version ID.
  - If `JWT_SECRET` or `MFA_ENC_KEY` mismatch: re-apply matching secret via `wrangler secret put` (never commit values).
  - If CPU limit exceeded on Workers Free (`15–22 ms` PBKDF2-100k): upgrade to Workers Paid (`$5/mo`) with owner approval — **never lower PBKDF2 iterations**.
- **Recovery Check:** Synthetic login + refresh rotation + logout succeed; `/api/auth/policy-status` reports `PBKDF2-SHA256-100000`.

## 2. Database (D1 / SQL) Outage (`SEV-1`)
- **Signals:** `/api/health/ready` returns `503` (`checks.db: false`); `TaskTuneD1LatencyOrOverload`; 5xx `> 0.1%`.
- **Triage:**
  1. Inspect `GET /api/platform/monitoring` (`dbLatencyMs`, `d1WritesToday`, `d1ReadsToday`, `tenantBreakdown`).
  2. Identify if a single tenant is causing write contention (noisy neighbor).
  3. Check Cloudflare D1 status dashboard and daily Free-tier limits (`100k` writes/day, `5M` reads/day).
- **Mitigation:**
  - If single tenant floods writes: suspend AI or throttle/suspend the offending workspace with a `>= 10` char audit reason via Platform Console.
  - Enable `PLATFORM_READ_ONLY="true"` briefly during severe write contention or migration recovery.
  - If schema migration caused error: follow `docs/operations/BACKUP_AND_RECOVERY.md` (D1 Time Travel bookmark restore).
- **Recovery Check:** `PRAGMA integrity_check` returns `ok`; `/api/health/ready` returns `200` with `schemaVersion: "0027"`; `dbLatencyMs < 100 ms`.

## 3. Queue / DLQ Backlog (`SEV-2`)
- **Signals:** `TaskTuneAsyncJobDeadLetterPresent`, `TaskTuneDeadLetterOutboxPresent`, `TaskTuneSystemEmailDeadLetterPresent`.
- **Triage:**
  1. Query `GET /api/platform/monitoring` (`asyncJobsPending`, `asyncJobsDeadLetter`, `pendingEmailOutbox`, `deadLetterEmailOutbox`).
  2. Query `GET /api/platform/jobs/dlq` (Platform Operator + MFA required). Group failures by `job_type`, `company_id`, and sanitized `last_error`.
- **Mitigation:**
  - Verify root cause is fixed (e.g., Resend quota restored, DB back online) BEFORE replaying DLQ items.
  - Replay individual jobs via `POST /api/platform/jobs/:id/retry` with `{ companyId, reason }` (`>= 10` chars; audited in `platform_audit_logs`).
  - For transactional email dead letters, use `POST /api/platform/email/drain` after verifying daily quota headroom.
- **Recovery Check:** `asyncJobsDeadLetter === 0` and oldest pending age `< 5 min`.

## 4. Payment Provider Outage (Paddle) (`SEV-2`)
- **Signals:** `TaskTunePaymentWebhookFailure`; checkout failures; billing reconciliation drift.
- **Triage:**
  1. Verify `BILLING_PROVIDER` mode (`disabled` in zero-budget staging; `paddle` once merchant credentials are approved).
  2. Inspect `GET /api/platform/billing/reconciliations` and failed webhook signature logs.
- **Mitigation:**
  - Never flip `BILLING_PROVIDER` to `sandbox` or enable `ALLOW_SANDBOX_CHECKOUT` (fail-closed `503 UNSAFE_ENVIRONMENT_CONFIG` blocks it).
  - Preserve failed webhook payloads for replay after Paddle recovers; rely on idempotency keys to prevent double-billing.
  - Run `POST /api/platform/billing/reconcile` with audit reason once provider resumes.
- **Recovery Check:** Zero webhook signature errors; subscription entitlements match Paddle state.

## 5. AI Provider Failure (`SEV-3`)
- **Signals:** `TaskTuneAiProviderFailureSpike`; elevated `failedAgentRuns24h` in `/api/platform/monitoring`.
- **Triage:**
  1. Check `tenantBreakdown` in `/api/platform/monitoring` to isolate whether one tenant's BYOK credential expired (`401`/`429`) or a provider has an outage.
  2. Confirm whether `PLATFORM_AI_KEYS_ENABLED` is `false` (expected `400 AI_BYOK_REQUIRED` when tenant has no BYOK key).
- **Mitigation:**
  - Ensure quota refunds execute cleanly on failed/timed-out calls (no overspend).
  - Notify affected tenant admin to rotate expired BYOK key via `/admin/ai` (never ask users to send keys in email/chat).
  - Use Platform Console tenant AI kill switch only for runaway/abusive traffic.
- **Recovery Check:** No stuck quota reservations; error rate returns to baseline.

## 6. Data Corruption (`SEV-1`)
- **Signals:** `PRAGMA integrity_check` != `ok`, trigger/FK violations, unexpected row-count drop.
- **Triage:**
  1. Immediately halt mutating traffic (`PLATFORM_READ_ONLY="true"`).
  2. Capture current D1 Time Travel bookmark and affected table row counts BEFORE taking any recovery action.
  3. **Do NOT run destructive setup scripts (`setup_database.sql` is guarded with `SET NOEXEC ON`) and do NOT perform blind overwrites.**
- **Mitigation:** Follow exact step-by-step recovery in `docs/operations/BACKUP_AND_RECOVERY.md` (restore to isolated clone first, diff affected records, validate tenant isolation, rebuild `knowledge_chunks_fts`).
- **Recovery Check:** `PRAGMA integrity_check === "ok"`, `foreign_key_check` returns `0` rows, counts match pre-incident snapshot.

## 7. Secret Compromise (`SEV-1`)
- **Signals:** Secret detected by `gitleaks`, unexpected token usage, unauthorized API/Access login.
- **Triage:**
  1. Identify exact secret type (`JWT_SECRET`, `BYOK_MASTER_KEY`, `MFA_ENC_KEY`, `RESEND_API_KEY`, Paddle webhook secret, Cloudflare API token) — never paste the secret value into logs/issues.
  2. Pull recent `platform_audit_logs` and `audit_logs` for unauthorized actions.
- **Mitigation:**
  1. Immediately rotate the secret at its upstream provider and update via `npx.cmd wrangler secret put <NAME>`.
  2. If `JWT_SECRET` compromised: revoke all active sessions (`user_sessions`, `platform_admin_sessions`).
  3. If `BYOK_MASTER_KEY` or `MFA_ENC_KEY` compromised: re-encrypt ciphertext envelopes with new key version (`enc:vN:`) and notify tenants to rotate personal/workspace BYOK keys.
  4. Document rotation timestamp in `platform_audit_logs` (metadata only, zero secret material).
- **Recovery Check:** Old secret fails authentication; new secret verified via `/api/health/ready` and smoke tests.

## 8. Tenant Isolation Incident (`SEV-1` — Launch Blocker)
- **Signals:** `TaskTuneTenantIsolationAnomaly`; customer report of seeing foreign data; any non-zero canary failure in automated tests.
- **Triage:**
  1. **Declare `SEV-1` immediately.** Freeze deployments and enable `PLATFORM_READ_ONLY="true"` if active write leakage is suspected.
  2. Preserve exact correlation IDs, endpoint path, `company_id` values, and worker version ID (redact PII).
  3. Verify `verify_d1_tenant_isolation.py` and reproduce against an **isolated** disposable D1 copy — never test cross-tenant exploits against real customer records.
- **Mitigation:**
  - Roll back to the last known-clean Worker version immediately.
  - Purge any affected caches (`TenantScopedMemoryCache` / edge cache if ever enabled).
  - Audit access logs to enumerate impacted tenants and prepare regulatory/customer breach notification within contractual/GDPR timelines (72h).
- **Recovery Check:** Zero cross-tenant leakage in `adversarial_cross_tenant.test.mjs`, live canary verification across two isolated QA tenants, and independent post-mortem sign-off.
