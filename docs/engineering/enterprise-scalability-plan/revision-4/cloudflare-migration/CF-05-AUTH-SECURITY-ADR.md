# CF-05 Authentication & Password Security ADR (Updated Closure Audit)

- **Status:** Accepted for Local RC — **Production Auth Cutover BLOCKED pending Staging Workers CPU Benchmark**
- **Date:** 2026-12-29
- **Workspace:** `E:\TaskTune\tasktune-ai-remediation` (`feat/production-remediation`)

## 1. OWASP Password Storage Comparison & Cloudflare Workers Runtime Constraints
Authoritative basis: **OWASP Password Storage Cheat Sheet** & **Cloudflare Workers (`workerd`) Web Crypto PBKDF2 limit**.

| Algorithm | OWASP Standing & Floor | Memory-Hard | Web Crypto Native | Local Host Benchmark (Node.js v24.19.0) | Cloudflare Workers Runtime Constraints |
|---|---|---|---|---|---|
| **Argon2id** | **1st Choice** (`19 MiB`, `t=2`, `p=1`) | Yes | No (WASM only) | N/A (not native) | 128 MiB isolate RAM cap causes OOM risk under concurrent logins (6×19 MiB = 114 MiB) + high JS/WASM CPU |
| **scrypt** | **2nd Choice** (`N=2^17` / 128 MiB, `r=8`, `p=1`) | Yes | No (WASM only) | N/A (not native) | Single login (`128 MiB`) equals entire Workers isolate memory cap — unsafe in Workers |
| **BCrypt (Legacy)** | **Legacy Only** (`cost >= 10`; TaskTune uses `cost 11`) | No (4 KiB) | No (pure JS/WASM) | `cost 11` pure JS verify: **median 107.71 ms, p95 109.03 ms** | Exceeds Free-tier 10 ms CPU cap (~10×); requires **Workers Paid** (30 s CPU) for legacy migration |
| **PBKDF2-HMAC-SHA256** | **FIPS / Fallback** (`>= 600,000` iterations) | No | Yes (`crypto.subtle`) | `100k`: **median 15.35 ms, p95 19.34 ms** (5× concurrent: `34.47 ms`); `600k`: **median 89.90 ms, p95 91.95 ms** | **`workerd` enforces a hard 100,000-iteration ceiling** (`NotSupportedError` > 100,000 in production Workers!) |

## 2. Verified Platform Finding (Local vs Production Trap)
- Cloudflare `workerd` throws `NotSupportedError` when `crypto.subtle.deriveBits("PBKDF2", ...)` receives `iterations > 100,000`, whereas local Node.js / some dev runtimes accept `600,000` without error.
- **Honest Gap:** `100,000` iterations of PBKDF2-HMAC-SHA256 is **below** the current OWASP floor (`600,000`) for standalone PBKDF2. We do **not** claim `100,000` alone equals OWASP `600,000` offline attack resistance, nor do we assume asynchronous Web Crypto calls bypass all Workers CPU accounting without staging telemetry.

## 3. Architectural Decision & DoS Controls
1. **Local RC Implementation (`password_policy.mjs`):**
   - Stores versioned `pbkdf2_sha256$<iters>$<saltB64>$<hashB64>` with 16-byte CSPRNG salt, NFC Unicode normalization, `MAX_PASSWORD_LENGTH = 1024` DoS cap, and constant-time comparison.
   - Preserves full legacy BCrypt (`$2a$`/`$2b$`/`$2y$`) verification without weakening cost, with progressive rehash on successful login and parameter-upgrade detection (`needsRehash`).
   - Protected by persistent lockout (`auth_lockout_state` / Durable Object compatible, 5 failures → 15 min `429`) to prevent login CPU DoS.
2. **Mandatory Staging Prerequisite Before Production Auth Cutover:**
   - Benchmark **Workers Paid** CPU accounting on staging for: (a) legacy BCrypt cost-11 verification, and (b) either chained Web Crypto PBKDF2 (`6 × 100,000` + secret HMAC pepper) or offloading password hashing to a dedicated Auth Container/IdP so production meets full OWASP offline-attack resistance.
   - **Production auth cutover remains BLOCKED** until this staging benchmark and plan selection are approved.
