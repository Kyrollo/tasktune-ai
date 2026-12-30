# ADR-004 — Password Hashing on Cloudflare Workers Runtime

- **Status:** `ACCEPTED (Local Policy) / STAGING BENCHMARK GATED (Phase H)`
- **Date:** `2026-12-30`
- **Related Risk:** `RSK-02`
- **Source Implementation:** [password_policy.mjs](../../../workers/r4-2-gateway/src/core/password_policy.mjs)

## Context
Cloudflare Workers enforces strict CPU-time limits per request and caps native Web Crypto `PBKDF2` derivation at `100,000` iterations (`CURRENT_PBKDF2_ITERATIONS = 100000` in `password_policy.mjs`). Meanwhile, OWASP Password Storage Cheat Sheet guidance (2025/2026) recommends:
- **Argon2id** (preferred): `m=19 MiB`–`46 MiB`, `t=1`–`2`, `p=1`, OR
- **PBKDF2-HMAC-SHA256**: `600,000` iterations, OR
- **scrypt**: `N=2^17`, `r=8`, `p=1`.

Pure-JS Argon2id/scrypt or 600k-iteration JS PBKDF2 cannot safely run inside typical Workers CPU budgets without risking isolate CPU termination, denial-of-service on `/api/auth/login`, or severe p99 tail latency.

## Decision
1. **Do NOT silently weaken OWASP parameters** or advertise `PBKDF2-100k` as equivalent to `PBKDF2-600k` / `Argon2id`.
2. Retain `workers/r4-2-gateway/src/core/password_policy.mjs` using native Web Crypto `PBKDF2-HMAC-SHA256` (`100,000` iterations, 16-byte random salt, 256-bit output, NFC normalization, constant-time comparison, `MAX_PASSWORD_LENGTH = 1024` DoS cap).
3. Retain **legacy BCrypt (`$2a$`/`$2b$`/`$2y$`) verification with progressive rehash-on-login** (`needsRehash: true`) so existing migrated users never lose access and transparently upgrade on first valid login.
4. Pair `PBKDF2-100k` with mandatory compensating controls in both local and deployed environments:
   - Per-account + IP progressive login lockout (`cf05_auth_service.mjs`).
   - Minimum 12-character password policy (`WorkspaceOnboarding`, `AcceptInvitation`, `createUser`).
   - Mandatory TOTP MFA + 15-minute step-up re-verification for `PlatformAdmin` and privileged tenant roles (`Admin`, `CEO`, `HR`), enforced server-side and in SPA routing (`mfaVerified`/`mfaVerifiedAt`).
   - Session revocation & refresh-token family reuse detection.
   - Server-side pepper option (HMAC-SHA256 pre-hash via Worker secret `PASSWORD_PEPPER` held outside D1) evaluated during Phase H so an offline D1 dump alone cannot be brute-forced.

## Alternatives Considered
| Option | Why Not Chosen Now |
|---|---|
| Pure-JS Argon2id inside Worker | Exceeds Workers CPU/memory limits; vulnerable to login DoS without external service |
| Lowering PBKDF2 below `100,000` | Prohibited — weakens brute-force resistance |
| Dedicated external Auth / hashing sidecar (Argon2id on isolated service or Auth vendor) | Viable production upgrade path if Phase H benchmark or enterprise compliance demands Argon2id; requires owner approval & cost review (`O4`/`O6`) |

## Phase R10 Blocking Auth Benchmark Plan (Revision 4 — Actual CPU Time vs. Wall-Clock Separation)
An earlier live ES-2 probe on Cloudflare Free (`docs/engineering/artifacts/es-2/20261221T083204Z-12a7bd5/COMPLETION_REPORT.md`) recorded `39 ms` for `PBKDF2-HMAC-SHA256` (`100k`) hash+verify (`outcome=ok`). **Important Technical Correction (Revision 4):** That prior `39 ms` observation MUST **NOT** be treated as proof that Workers Free's `10 ms` CPU limit is exceeded — wall-clock duration and actual platform CPU time must be measured separately under the exact deployed runtime (`RSK-13`).

**Revision 4 Binding Rules (Blocking Benchmark & Instrumentation):**
1. **Never weaken password hashing:** `PBKDF2-100k` and legacy BCrypt progressive-rehash security requirements are non-negotiable and will never be reduced to fit a CPU cap.
2. **No premature Free-tier claims before R10:** Do NOT claim Workers Free authentication compatibility or incompatibility prior to R10, and do NOT activate public login based solely on local measurements.
3. **Required Benchmark Instrumentation (Validated Locally in R7/R8; Executed Live Only in R10):**
   The auth benchmark harness MUST separately record:
   - `performance.now()` **wall-clock duration** (`ms`),
   - **Actual Cloudflare Worker CPU time** from platform execution metrics where available (e.g., Workers Trace/Tail `cpuTime`, Analytics Engine / Workers Logs platform CPU fields),
   - **Cold-start vs. warm** execution separately,
   - **Hash creation (`hashPassword`) vs. password verification (`verifyPassword`)** separately,
   - **`p50`, `p95`, `p99`** latency distributions for both wall-clock and platform CPU time,
   - **CPU time distribution and Cloudflare HTTP `1102` error behavior**,
   - **Concurrent login attempts** and **burst behavior**,
   - **Memory usage** where available from the runtime,
   - Exact deployed runtime configuration and Free-tier limits (when R9/R10 is authorized).
4. **Local Evidence Honesty:** Local runs MUST be explicitly labeled **`Local`** (never equated to Cloudflare platform CPU accounting) and are used strictly to validate benchmark instrumentation and JSON report schema before R10.
5. **R10 Escalation Gate:** If the real R10 staging benchmark under exact deployed Free limits demonstrates that secure password hashing cannot operate reliably without unacceptable `1102` errors:
   - Keep public registration/login **disabled**.
   - Evaluate a secure alternative authentication architecture (e.g., WebAuthn/Passkeys, OIDC/SSO, or funded Workers Paid `30s`–`5m` CPU).
   - Document the exact trade-off and owner approval needed rather than weakening parameters.
6. Test optional Worker-secret pepper (`PASSWORD_PEPPER`) rotation contract (`v1`→`v2` progressive rehash), and record signed benchmark output in `docs/engineering/TEST-RUN-INDEX.md` before enabling any real-user login.

## Consequences
- Zero unverified cryptographic claims; gap against OWASP `PBKDF2-600k` / `Argon2id` stays explicitly visible in `RISK-REGISTER.md` (`RSK-02`).
- Existing `cf05_password_policy.test.mjs` and legacy BCrypt fixtures stay intact.
