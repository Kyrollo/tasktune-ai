# R4-2 — Tenant Isolation, RBAC & Hardened HMAC V4 Test Evidence

**Date:** `2026-12-21` · **Suite:** `workers/r4-2-gateway/tests/r4_2_gateway.test.mjs` · **Result:** **`LOCAL PASS (4/4)`** (`117.43 ms`) + **Preview fail-closed checks `CLOUDFLARE PREVIEW PASS`**.

---

## 1. Test Cases & Verified Results

| Test Case | Expected | Actual | Label |
|---|---|---|---|
| Unauthenticated `GET /api/tasks` | `401 MISSING_BEARER_TOKEN` | **`401`** (local + live preview) | **`CLOUDFLARE PREVIEW PASS`** |
| `POST /api/auth/login` & `/register` | `503 AUTH_PASSWORD_POLICY_PENDING` | **`503`** (local + live preview) | **`CLOUDFLARE PREVIEW PASS`** |
| `POST /api/security/hmac-verify` w/o secret binding | `503 HMAC_KEYRING_NOT_CONFIGURED` | **`503`** (live preview) | **`CLOUDFLARE PREVIEW PASS`** |
| Employee creates project (`POST /api/projects`) | `403 FORBIDDEN` | **`403`** | **`LOCAL PASS`** |
| Employee reads `/api/audit-logs` or `/api/users` | `403 FORBIDDEN` | **`403`** | **`LOCAL PASS`** |
| Tenant 1 Manager spoofs `company_id: 200` on `POST /api/tasks` | `403 TENANT_MISMATCH` | **`403`** | **`LOCAL PASS`** |
| Oversized payload (`270 KB > 256 KiB`) | `413 PAYLOAD_TOO_LARGE` | **`413`** | **`LOCAL PASS`** |
| Optimistic concurrency stale `expectedVersion` | `409 VERSION_CONFLICT` | **`409`** | **`LOCAL PASS`** |
| Tenant 2 Admin reads Tenant 1 project/task/comments | `404 NOT_FOUND` | **`404` (all 3)** | **`LOCAL PASS`** |
| Tenant 2 Admin reads `/api/audit-logs` | `items: []` (0 leaks) | **`items: []`** | **`LOCAL PASS`** |
| Tenant 1 Admin reads `/api/audit-logs` | `>= 3` tenant-scoped events | **`>= 3` events** | **`LOCAL PASS`** |
| Revoked session accesses `/api/security/roles` | `401 SESSION_REVOKED` | **`401`** | **`LOCAL PASS`** |
| Refresh token reuse (`rt1` reused after rotation) | `401 REFRESH_REUSE_DETECTED` + family revoked | **`401` (both `rt1` & `rt2` revoked)** | **`LOCAL PASS`** |
| Login lockout after 5 failures | `429 ACCOUNT_LOCKED` | **`429`** | **`LOCAL PASS`** |
| **Hardened HMAC V4:** same body/second to `agent3` & `agent4` | Both `200 OK` (no collision!) | **`200` & `200`** (`k1` & `k2` rotation) | **`LOCAL PASS`** |
| **Hardened HMAC V4:** duplicate `nonce` on `agent4` | `403 REPLAY_DETECTED` | **`403`** | **`LOCAL PASS`** |

> **Fix Verified (`R4-RISK-09`):** Scoping the canonical HMAC string to `"{tenantId}:{agentKey}:{timestampSec}:{nonce}:{rawBody}"` eliminated the cross-agent replay collision discovered during `ES-4` while strictly blocking true replays.
