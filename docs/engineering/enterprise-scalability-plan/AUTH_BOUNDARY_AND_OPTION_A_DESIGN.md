# Authentication Boundary & Option A Design (`.NET` BCrypt `$2a$11$` Retained)

**Date:** `2026-12-21` · **Decision:** **Owner Approved — Option A**
**Parent:** [PASSWORD_HASHING_SECURITY_DECISION.md](PASSWORD_HASHING_SECURITY_DECISION.md) · [Master Plan](TASKTUNE_ENTERPRISE_SCALABILITY_MASTER_PLAN.md)

## 1. Approved Security Rules
- Retain existing **`.NET 10` `BCrypt.Net` `$2a$11$`** password hashing for the pilot.
- **Zero PBKDF2 migration** and **zero new password hashing** inside Cloudflare Workers without a separate owner security review.
- Keep **`PasswordHasherPort`** ([password_hasher.mjs](../../../workers/api/src/ports/password_hasher.mjs)) decoupled so all Core API domain slices remain storage/verifier-agnostic.
- `createLegacyBcryptOnlyAdapter.hash()` continues throwing `NEW_HASH_BLOCKED_PENDING_OWNER_DECISION`.

## 2. Authentication Boundary (Cloudflare API ↔ `.NET` Auth Runtime)

```mermaid
flowchart LR
  SPA["Cloudflare Pages SPA (*.pages.dev)"] -->|"POST /api/auth/login (HTTPS)"| NET[".NET 10 Auth Runtime (BCrypt $2a$11$)"]
  NET -->|"Issues HS256 JWT (iss=TaskTune, aud=TaskTuneClient, companyId, sub, role)"| SPA
  SPA -->|"Authorization: Bearer <JWT>"| CF["Cloudflare Workers Core API (TS/ESM)"]
  CF -->|"WebCrypto HS256 verify (2 ms CPU!) + TenantContext"| D1["Cloudflare D1 (composite company_id FKs)"]
  CF -->|"Rate limit / ThreatGuard (0-1 ms CPU)"| DO["SQLite Durable Object"]
```

- **Why this fits Workers Free CPU (`10 ms` cap):**
  - `.NET` handles **expensive password hashing & verification** (`BCrypt $2a$11$`, `~200 ms+` CPU), preserving 100 % existing hash compatibility and OWASP compliance.
  - Cloudflare Workers handles **every authenticated API request** using native WebCrypto `HS256` JWT verification (**measured live: `2 ms` CPU**), `AES-GCM` BYOK decrypt (**`2 ms` CPU**), D1 `db.batch()` (**`7 ms` CPU**), and SQLite DO rate limiting (**`0–1 ms` CPU**).
- **Important `D-02` Cost/Hosting Note:** Retaining a `.NET` auth runtime for live BCrypt login requires an owner-designated host for that narrow auth service (or future separate security review before moving password verification onto Cloudflare). **No external paid cloud hosting is provisioned or recommended here** — this document strictly preserves the boundary without violating the `$0.00/mo` rule.
- **Shared Contract Between `.NET` and Cloudflare API:**
  - Signing algorithm: `HS256` (symmetric ≥ 32-byte `JWT_SECRET_KEY`, synced as secret).
  - Required claims: `iss = "TaskTune"`, `aud = "TaskTuneClient"`, `sub` (positive integer user ID), `companyId` (positive integer tenant ID), `role` (`Viewer`/`Member`/`Manager`/`Admin`/`Owner`), `iat`, `exp`.
  - Fail-closed rule: Missing/invalid `companyId`, `sub`, `iss`, `aud`, or expired `exp` returns `401 Unauthorized` immediately before touching D1.
