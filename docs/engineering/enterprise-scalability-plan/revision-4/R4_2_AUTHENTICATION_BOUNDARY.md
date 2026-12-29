# R4-2 — Authentication Boundary Status Report

**Date:** `2026-12-21` · **Production Auth Ready:** **`NO` (FALSE)** · **Selected Password Algorithm:** **`NONE` (BLOCKED pending owner decision)**

> [!IMPORTANT]
> Per owner mandate, **no password hashing algorithm (Option A, C, or D) was selected or enabled**, no real user password hashes were read or rewritten, and **`POST /api/auth/login` & `POST /api/auth/register` fail closed with `HTTP 503 AUTH_PASSWORD_POLICY_PENDING`**.

---

## 1. Component Classification Matrix

| Component | File | Classification | Current Behavior | Production Blocker / Next Step |
|---|---|---|---|---|
| **`PasswordHasher`** | `src/core/auth_boundary.mjs` (`BlockedPasswordHasher`) | **BLOCKED (Fail-Closed)** | Always throws `503 AUTH_PASSWORD_POLICY_PENDING` | Owner must pick **Option A**, **Option C** (OWASP exception), or **Option D** |
| **`JwtService`** | `src/core/auth_boundary.mjs` (`WebCryptoJwtService`) | **Implemented Primitive** *(HS256 WebCrypto)* | Signs/verifies `HS256`, enforces `exp`, rejects missing `<32B` secret (`503`) | Bind real Worker Secret `JWT_SECRET` in prod |
| **`SessionManager`** | `src/core/auth_boundary.mjs` (`InMemorySessionManager`) | **Interface + Local Test Double** | Tracks `sid`, `userId`, `companyId`, `revoked`, `expiresAt` | Back with D1 `refresh_tokens` / SQLite DO in `R4-6` |
| **`SessionRevoker`** | `src/core/auth_boundary.mjs` (`SessionRevoker`) | **Interface + Local Test Double** | Immediately invalidates active session (`401 SESSION_REVOKED`) | Back with D1 / DO in `R4-6` |
| **`RefreshTokenRotator`** | `src/core/auth_boundary.mjs` (`InMemoryRefreshTokenRotator`) | **Interface + Local Test Double** | Single-use rotation + **reuse detection revokes entire family** | Back with D1 atomic `db.batch()` in `R4-6` |
| **`LoginLockout`** | `src/core/auth_boundary.mjs` (`InMemoryLoginLockout`) | **Interface + Local Test Double** | Locks after `5` failed attempts (`429 Retry-After`) | Back with SQLite DO per `ip+email` in `R4-8` |
| **`MfaVerifier`** | `src/core/auth_boundary.mjs` (`UnconfiguredMfaVerifier`) | **Interface Only (Stub)** | Throws `503 MFA_NOT_CONFIGURED` | Implement TOTP enrollment & encrypted secret storage after password choice |
| **`POST /api/auth/forgot-password`** | `src/router.mjs` | **Deferred (`501`)** | Returns `501 ADMIN_ASSISTED_RECOVERY_ONLY` | Cloudflare Email Sending Free allows verified destination addresses only |
