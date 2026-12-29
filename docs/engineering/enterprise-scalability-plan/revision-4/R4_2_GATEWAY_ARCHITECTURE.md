# R4-2 — Isolated TypeScript Gateway Architecture

**Date:** `2026-12-21` · **Workspace:** `workers/r4-2-gateway/` · **Preview URL:** `https://tasktune-r4-2-gateway.es2-feasibility.workers.dev` (`v 3fe1c5a2`, **`62.59 KiB` / `15.37 KiB` gzip**)
**Cost:** **`$0.00/month`** (Cloudflare Workers Free only; zero R2, zero Vectorize, zero Containers, zero external servers).

---

## 1. Request Lifecycle (Single Centralized Authorization Path)

```mermaid
flowchart TD
  REQ["Incoming HTTPS Request"] --> CID["Correlation ID + Structured Error Boundary<br/>(core/errors.mjs)"]
  CID --> ENV["Env & Secret Binding Validation<br/>(core/env.mjs)"]
  ENV --> PUB{"Public / Deferred / HMAC Probe?"}
  PUB -->|"/api/health/live|ready"| HEALTH["200 OK (no secrets leaked)"]
  PUB -->|"/api/auth/login|register"| BLOCKED["503 AUTH_PASSWORD_POLICY_PENDING"]
  PUB -->|"/api/attachments, /api/auth/forgot-password"| DEF["501 Deferred $0 Pilot"]
  PUB -->|"/api/security/hmac-verify"| HMAC["Hardened HMAC V4 (agentKey + nonce)<br/>(core/hmac.mjs)"]
  PUB -->|"Protected Domain Route"| AUTH["Bearer JWT + Session Active Check<br/>(core/rbac.mjs + core/auth_boundary.mjs)"]
  AUTH --> RL["Rate Limiter (429 Retry-After)<br/>(core/rate_limit.mjs)"]
  RL --> REPO["TenantScopedRepository (company_id bound)<br/>(core/d1_repo.mjs)"]
  REPO --> HANDLER["Route Handler (zero duplicated auth!)"]
  HANDLER --> AUDIT["AuditLogger (secret-redacted)<br/>(core/audit.mjs)"]
```

---

## 2. Module Inventory (`workers/r4-2-gateway/src/`)

| Module | Responsibility | Production vs. Test-Double |
|---|---|---|
| `core/errors.mjs` | `GatewayError`, correlation ID, `nosniff`/`no-store`, `256 KiB` body cap (`413`), strict UTF-8 JSON (`400`) | **Production primitive** |
| `core/env.mjs` | Validates `DB`, `JWT_SECRET` (`≥32B`), `HMAC_KEYRING_JSON`, `HMAC_ACTIVE_KEY_ID` (fail-closed) | **Production primitive** |
| `core/auth_boundary.mjs` | `BlockedPasswordHasher`, `WebCryptoJwtService`, `InMemorySessionManager`, `InMemoryRefreshTokenRotator`, `InMemoryLoginLockout`, `UnconfiguredMfaVerifier`, `SessionRevoker` | Mixed — see [`R4_2_AUTHENTICATION_BOUNDARY.md`](R4_2_AUTHENTICATION_BOUNDARY.md) |
| `core/rbac.mjs` | Frozen `TenantContext`, role rank (`Employee < Manager < Admin < SuperAdmin`), `requireRole()`, `assertBodyTenantMatches()` | **Production primitive** |
| `core/hmac.mjs` | Hardened V4 canonical string `"{tenantId}:{agentKey}:{timestampSec}:{nonce}:{rawBody}"`, fixed-time compare, `k1→k2`, `±300s` + `nonce` replay guard | **Primitive ready** (`ReplayGuard` needs DO backing for prod) |
| `core/rate_limit.mjs` | Sliding-window rate limiter (`429 Retry-After`) | **In-memory test double** (DO in `R4-8`) |
| `core/audit.mjs` | Tenant-scoped audit logger with automatic `redactSecrets()` | **In-memory test double** (D1 table in `R4-6`) |
| `core/provider_egress.mjs` | Centralized **11 BYOK providers**, SSRF guard, secret redaction, timeout + retry (`max_retries=2`) | **Production primitive** |
| `core/d1_repo.mjs` | `TenantScopedRepository` binding every read/write/delete to `tenantContext.companyId` + optimistic concurrency | **In-memory adapter** (D1 SQL bound in `R4-6`) |
| `agents/agents_2_to_5_ts.mjs` | Isolated TS ports for Agents 2–5 (reuses `r4-1-bench/src/agent1_ts.mjs` for Agent 1) | **Deterministic port** (`dryRun` tested) |
| `router.mjs` / `index.mjs` | Central router + Workers fetch entrypoint | **Isolated preview only** |

Zero duplicated authorization checks exist inside domain handlers; every protected route passes through `resolveTenantContextFromBearer()`.
