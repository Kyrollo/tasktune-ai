# TaskTune AI — Data Flow & Request Lifecycle

## 1. Standard Authenticated Multi-Tenant API Request

```mermaid
sequenceDiagram
  participant C as Browser SPA
  participant R as Worker Router (src/router.mjs)
  participant RL as AbuseLimiterDO / RateLimiter
  participant PM as Permission Matrix
  participant Repo as Tenant-Scoped Repository
  participant DB as D1 (EU SQLite)

  C->>R: GET/POST/PATCH /api/* (Bearer JWT, X-Correlation-Id, traceparent)
  R->>R: Validate env bindings + security headers + PLATFORM_READ_ONLY guard
  R->>R: Verify HS256 JWT (iss/aud/exp/sub/companyId/role/sid)
  R->>DB: Check user_sessions (revoked_at IS NULL, expires_at > now)
  R->>DB: Check tenant_lifecycle (state, ai_enabled) + active user membership
  R->>PM: enforceTenantRoutePermission(method, path, tenant)
  R->>RL: Check rate limit & optional daily quota guard
  R->>Repo: Execute domain operation (company_id from verified JWT ONLY)
  Repo->>DB: Parameterized SQL / atomic db.batch() + optimistic version check
  DB-->>Repo: Scoped rows (never cross-tenant)
  Repo-->>R: Mapped DTO (zero secret columns)
  R-->>C: JSON response + CSP/HSTS/XCTO + X-Correlation-Id + traceparent
```

## 2. Authentication, Multi-Company Login & MFA Flow

1. Client submits `POST /api/auth/login` with email/password (+ optional `companyId`, `totpCode`/`recoveryCode`, `turnstileToken`).
2. `AbuseLimiterDO` enforces IP rate limit and login-risk threshold (`3` failures triggers Turnstile).
3. D1 `auth_lockout_state` enforces durable 5-failure / 15-minute lockout before running password verification.
4. `PBKDF2-SHA256-100000` verifies credentials (never weakened). Multi-company identities receive an explicit workspace list unless `companyId` is provided.
5. Refresh token is issued inside an `HttpOnly; Secure; SameSite=Strict; Path=/api/auth` cookie; token rotation tracks `refresh_family_id` to detect replay/reuse and revoke the entire family.
6. Platform admins authenticate strictly via `/api/platform/auth/login` (separate `platform_admins` + `platform_admin_sessions` tables, mandatory TOTP MFA with atomic replay protection, isolated `platform_audit_logs`).

## 3. Asynchronous Outbox, Email & Scheduled Cron Lifecycle

```mermaid
flowchart LR
  Action["User Action (Reset / Verify / Invite / Contact / Expiry)"] --> Outbox[("D1 transactional_email_outbox")]
  Action2["Long-Running Task"] --> Jobs[("D1 async_jobs")]
  Cron["Cloudflare Cron (*/15 * * * *)"] --> Drain["drainBoundedAsyncJobsCron + drainTransactionalEmailOutbox + runSubscriptionLifecycleSweep"]
  Drain -->|"Priority 10 Reset -> 30 Verify -> 40 Invite -> 50 Contact"| Resend["Resend HTTP Adapter (when enabled)"]
  Drain -->|"Max retries exceeded"| DLQ["dead_letter / Failed status"]
```

- When `EMAIL_PROVIDER="disabled"`, messages stay honestly in `Queued` status (never marked `Sent`).
- Resend Free quotas (`3,000/mo`, `100/day`) trigger an operator alert at `80%` utilization.

## 4. Paddle Billing Webhook Data Flow

1. Paddle posts signed event to `POST /api/billing/webhooks/paddle` with `Paddle-Signature: ts=...;h1=...`.
2. Raw body bytes are bounded (`256 KiB`), HMAC-SHA256 verified in constant time within `300s` timestamp tolerance, and scrubbed of any sensitive fields (`card`, `pan`, `cvc`, `iban`).
3. Event ID is deduplicated via unique key; monotonic event timestamp ordering prevents out-of-order regressions.
4. Authoritative `company_id` is resolved strictly from server-side DB records (`billing_checkout_sessions` / `billing_customers` / `tenant_subscriptions`), never from unverified client payloads.
5. Browser redirects never activate a subscription.

## 5. Governed BYOK AI Agent Data Flow

1. Defense-in-depth kill switches check: global env flag -> tenant `tenant_lifecycle.ai_enabled` -> per-agent `ai_agent_controls.is_enabled` -> plan entitlement `ai.agents`.
2. `src/modules/agents/guardrails.mjs` runs EN/AR prompt-injection, payroll/salary block, and single-job out-of-scope checks **before** any external LLM call.
3. Tenant/user BYOK key is decrypted from `enc:v2` vault (`BYOK_MASTER_KEY`) inside the isolate, never logged or returned.
4. Atomic AI token quota reservation runs **before** egress; SSRF-guarded fetch enforces HTTPS and host policies.
5. Outputs that mutate data (suggested subtasks, reports, email communications) are persisted into `ai_agent_drafts` for human edit/approval — never auto-applied or auto-sent.

## 6. Tenant Data Export Flow (v2.0)

1. `POST /api/tenant-export/download` (`Admin` or `CEO` only; remains open during `suspended` state).
2. `src/modules/platform/export_service.mjs` extracts all tenant-scoped tables sequentially in bounded keyset chunks (`id > ? ORDER BY id ASC LIMIT 500`, max `10,000` rows/table).
3. `Admin` receives unredacted payroll records; `CEO` receives `{ redacted: true }` per RBAC least-privilege rules.
4. Export payload SHA-256 digest and metadata are committed atomically to `tenant_exports` and `audit_logs`.
