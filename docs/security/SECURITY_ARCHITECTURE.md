# TaskTune AI — Security Architecture

- **Verification Reference:** OWASP ASVS `5.0.0` (Level 2 baseline; additional privileged and payment controls) and OWASP Multi-Tenant Security Cheat Sheet
- **Runtime:** Cloudflare Workers (`tasktune-saas-staging`), EU D1 (`tasktune-d1-eu-staging`, `0001`–`0027`), SQLite-backed `AbuseLimiterDO`, static SPA (`tasktune-frontend/dist`)
- **Last Updated:** `2026-12-31`

## 1. Trust Boundaries & Defense-in-Depth

```mermaid
flowchart LR
  User["Customer Browser / Mobile"] --> Edge["Cloudflare Edge (TLS + Turnstile)"]
  Admin["Platform Operator"] --> Access["Cloudflare Access (Zero Trust JWT)"]
  Edge --> SPA["Static SPA (_headers CSP/HSTS/COOP)"]
  Edge --> GW["r4-2-gateway Worker"]
  Access --> GW
  GW --> DO["AbuseLimiterDO (16 FNV-1a shards / tenant shard)"]
  GW --> D1["EU D1 Database (company_id + triggers + indexes)"]
  GW --> Ext["External Providers (Resend / Paddle / BYOK LLM)"]
```

1. **Edge & Administrative Isolation:**
   - Public customer traffic accesses the SPA and `/api/*` endpoints authenticated via application JWTs / `HttpOnly` cookies.
   - Platform administration endpoints (`/api/platform/auth/*`, `/api/platform/*`) require Cloudflare Access at the edge **plus** application-layer RS256 JWKS JWT verification (`verifyCloudflareAccessAssertion` in `workers/r4-2-gateway/src/core/platform_auth.mjs`) when `REQUIRE_CF_ACCESS_FOR_PLATFORM === "true"`.
   - Public login screen (`tasktune-frontend/src/pages/auth/Login.jsx`) no longer advertises an `Operator Console Login` link.
2. **Authentication & Session Security (Never Weakened for Free CPU):**
   - Passwords hashed with `PBKDF2-SHA256-100000` (100,000 iterations, per-user random salt, constant-time compare).
   - Platform accounts and privileged flows enforce TOTP MFA (`TOTP-RFC6238-AES256GCM`), AES-256-GCM secret encryption (`MFA_ENC_KEY`), hashed one-time recovery codes, and replay/lockout guards.
   - Refresh token rotation with reuse detection, server-side revocation (`token_version` / session records), account lockout, anti-enumeration responses, and CSRF protection on cookie-authenticated mutations.
   - Turnstile enforcement cannot be downgraded in `staging` or `production` (`resolveTurnstileMode` forces `"enforce"` -> `403`).
3. **Tenant Context & Deny-by-Default Authorization:**
   - `company_id` is derived strictly from the verified session/token or authenticated platform context — never from request bodies, URL paths, query strings, or unverified headers.
   - Every protected API route is governed by `permission_matrix.mjs` (`verify_api_parity_inventory.py` enforces `235/235` coverage).
   - All `103` tenant-scoped tables include `company_id` and indexed queries; `0027_enterprise_indexes_and_integrity.sql` adds `18` `BEFORE INSERT/UPDATE` tenant FK triggers covering the `9` HR/Payroll tables from `0024`/`0025` lacking declarative FKs.
   - Static gate `scripts/verify_d1_tenant_isolation.py` enforces `0` `SELECT *`, `0` dynamic table interpolation, and `0` unbounded `.all()` queries across gateway source files.
4. **Fail-Closed Environment & Provider Safety:**
   - `assertSafeEnvironmentConfig(env)` in `workers/r4-2-gateway/src/core/env.mjs` rejects `sandbox`, `stripe_test`, `ALLOW_SANDBOX_CHECKOUT=true`, `local_fake`, `local_eicar`, and `in_memory` in `staging`/`production` with `503 UNSAFE_ENVIRONMENT_CONFIG`.
   - `validateEnvBindings(env)` rejects placeholder/weak `JWT_SECRET`, `BYOK_MASTER_KEY`, and `MFA_ENC_KEY` values (`< 32` chars or obvious placeholder prefixes) in `staging`/`production`.
   - AI BYOK keys are encrypted with AES-256-GCM envelopes (`enc:v1:`/`enc:v2:`) using `BYOK_MASTER_KEY`; outbound tenant-configured LLM URLs enforce DNS/SSRF protections.
5. **Security Headers & CSP:**
   - **API responses** (`DEFAULT_SECURITY_HEADERS` in `src/core/observability.mjs`): `x-content-type-options: nosniff`, `x-frame-options: DENY`, `referrer-policy: no-referrer`, `permissions-policy: camera=(), microphone=(), geolocation=()`, `strict-transport-security: max-age=31536000; includeSubDomains`, `content-security-policy: default-src 'none'; frame-ancestors 'none'`, `cache-control: no-store`.
   - **SPA responses** (`tasktune-frontend/public/_headers`): `style-src 'self'; style-src-elem 'self'; style-src-attr 'unsafe-inline'` blocks injected `<style>` elements while permitting React dynamic width attributes and Recharts SVG inline styles; `script-src 'self' https://challenges.cloudflare.com`; `frame-src https://challenges.cloudflare.com`; `object-src 'none'`; `base-uri 'self'`; `frame-ancestors 'none'`; HSTS; COOP `same-origin`; CORP `same-site`. `COEP` is intentionally omitted to avoid breaking the Cloudflare Turnstile embedded iframe.
6. **Observability & Redaction:**
   - `redactSensitiveData` strips JWTs, `Bearer` headers, `cf-access-jwt-assertion`, `cookie`/`set-cookie`, passwords, TOTP secrets/codes, MFA recovery codes (`XXXX-XXXX`), `sk-*`, `sk-ant-*`, `gsk_*`, `AIza*`, `xai-*`, `whsec_*`, Paddle keys/webhook secrets (`pdl_*`), Resend keys (`re_*`), Cloudflare tokens (`cf*_*`), BYOK ciphertext envelopes, and bcrypt/PBKDF2 hashes before emitting structured JSON logs.
   - Zero PII, prompt contents, or raw document bodies are written to structured logs.

## 2. Secrets Management & Rotation Policy

- Secrets live exclusively in Cloudflare encrypted Worker Secrets (`wrangler secret put`) for `staging`/`production`, `dotnet user-secrets` for legacy local `.NET` development, and gitignored `.env` files for local Python agent tests.
- Full Git history scan (`gitleaks`, `293` commits) found **zero active real credentials in `HEAD`**. Two historical legacy `.NET` files (`tasktune-backend/TaskTuneAPI/TaskTune.API/appsettings.json` and `appsettings.Development.json`) contained a `SecretKey` in commit `3ad47d2` that was subsequently removed in commit `0874d70`; Cloudflare Staging uses independent `wrangler secret put` secrets and does not share that legacy key.
- Rotation cadence: `JWT_SECRET` (dual-key grace window / forced sign-out on compromise), `BYOK_MASTER_KEY` (envelope re-encryption by key version `enc:vN:`), `MFA_ENC_KEY` (dual-decrypt re-wrap migration), Paddle webhook secret, and Resend API key on personnel departure or suspected exposure.

## 3. Caching & Storage Security

- `workers/r4-2-gateway/src/core/cache_guard.mjs` enforces tenant-prefixed cache keys (`t:<companyId>:<ns>:<key>`) and denies caching of sensitive namespaces (`auth`, `session`, `token`, `mfa`, `secret`, `byok`, `billing`, `payroll`, `audit`, `export`).
- `workers/r4-2-gateway/src/core/vendor_adapters.mjs` enforces `buildTenantObjectKey(companyId, ...)` (rejecting path traversal `..` and non-positive `companyId`), magic-byte upload validation, and blocks `in_memory`/`local_eicar` in `staging`/`production`.
