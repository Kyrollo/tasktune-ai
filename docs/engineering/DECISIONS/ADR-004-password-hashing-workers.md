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

## Phase H Staging Benchmark Plan (Gated)
Before enabling production login in Phase H/J on canonical account `776f0b633de4beac53f0148f457c14ec`:
1. Measure actual deployed Workers CPU ms (`p50`/`p95`/`p99`) for `hashPassword(pw, 100000)` and `verifyPassword` under cold start and 100 RPS burst.
2. Confirm whether Cloudflare Workers runtime permits higher PBKDF2 iterations or `scrypt`/`Argon2` WebAssembly within the contracted CPU plan (`Workers Paid` vs `Unbound` CPU limit).
3. Test optional Worker-secret pepper (`PASSWORD_PEPPER`) rotation contract (`v1`→`v2` progressive rehash).
4. Record signed benchmark output in `docs/engineering/TEST-RUN-INDEX.md` and update `RSK-02` before removing the `productionLoginEnabled: false` default policy flag.

## Consequences
- Zero unverified cryptographic claims; gap against OWASP `PBKDF2-600k` / `Argon2id` stays explicitly visible in `RISK-REGISTER.md` (`RSK-02`).
- Existing `cf05_password_policy.test.mjs` and legacy BCrypt fixtures stay intact.
