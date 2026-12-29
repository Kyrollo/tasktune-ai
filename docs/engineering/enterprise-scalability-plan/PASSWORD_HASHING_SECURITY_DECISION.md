# TaskTune AI — Password Hashing Technical Security Decision Report

**Date:** `2026-12-21` · **Status:** **PROPOSAL FOR OWNER DECISION — NO MIGRATION STARTED, BCRYPT NOT WEAKENED**
**Parent:** [Master Plan](TASKTUNE_ENTERPRISE_SCALABILITY_MASTER_PLAN.md) · [ES-2 Report](../artifacts/es-2/20261221T083204Z-12a7bd5/COMPLETION_REPORT.md)

> [!CAUTION]
> **Critical Finding:** Cloudflare Workers `workerd` WebCrypto **hard-caps `PBKDF2` at `100,000` iterations** (throwing `NotSupportedError` above `100,000`), which is **6× below** OWASP's Password Storage Cheat Sheet minimum of **`600,000` iterations** for `PBKDF2-HMAC-SHA256`. Adopting plain `PBKDF2-100k` without a documented compensating control (e.g., server-side `HMAC-SHA256` secret pepper, chained `6×100k` with CPU trade-off, or external auth) would weaken offline-cracking resistance relative to OWASP guidance.

---

## 1. Existing `.NET` BCrypt Hash Compatibility

- **Current repository format:** `.NET 10` `BCrypt.Net-Next` generates **`$2a$11$<22-char-salt><31-char-hash>`** (`cost = 11`, `2^11 = 2,048` Eksblowfish rounds, 128-bit salt, 184-bit output).
- **Verified cross-runtime compatibility (`ES-2`):** Pure-JS `workers/es2-feasibility/src/bcrypt_pure.mjs` verified real `.NET 10`-generated `$2a$11$` hashes (`cross-runtime-crypto.log`: **`CROSS_RUNTIME_PASS`**, wrong passwords rejected, constant-time byte comparison).
- **Supported prefixes:** `$2a$`, `$2b$`, `$2y$`. Existing user hashes require **zero forced password resets** to remain verifiable.

---

## 2. `PBKDF2-HMAC-SHA256` Parameters, OWASP Gap & Cloudflare Hard Cap

| Standard / Runtime | Algorithm & Parameter | Status / Gap |
|---|---|---|
| **OWASP Password Storage Cheat Sheet** | `Argon2id` (preferred) / `scrypt` / **`PBKDF2-HMAC-SHA256 ≥ 600,000` iterations** | Industry baseline |
| **Cloudflare Workers WebCrypto (`workerd`)** | `PBKDF2-HMAC-SHA256` **hard cap = `100,000` iterations** | Exceeding `100,000` throws `NotSupportedError` in production (local Node/older `wrangler dev` does **not** always enforce this!) |
| **TaskTune current `.NET` BCrypt** | `$2a$11$` (`cost = 11`, 2,048 rounds) | OWASP recommends BCrypt `cost ≥ 10` (≤ 72 bytes UTF-8 input) — **meets OWASP baseline today** |
| **Plain `PBKDF2-100k` (ES-2 prototype)** | `PBKDF2-HMAC-SHA256`, `100,000` iter, 16 B salt, 32 B key | **6× BELOW OWASP `600,000` minimum** |
| **Chained `PBKDF2` (`6 × 100k`) + Pepper** | 6 sequential `100k` derivations using secret `PASSWORD_PEPPER` (Worker Secret, never in D1) | Achieves `600,000` effective iterations + offline D1-dump defense, **~117 ms CPU** on Workers Free! |

---

## 3. Actual Measured Cloudflare Free `cpuTime` (`wrangler tail`)

All measurements below came from the live deployed Free Worker `https://tasktune-es2-api-probe.es2-feasibility.workers.dev` (`live-api-cputime-summary.json`, `2026-12-21`):

| Endpoint Operation *(note: `/bench/password` runs **both** hash + verify in 1 call)* | Measured `cpuTime` (pair) | Est. Single Verify `cpuTime` | Observed Outcome | vs. Free `10 ms` CPU Ceiling |
|---|---:|---:|---|---|
| `PBKDF2-HMAC-SHA256` (`100,000` iter) | **`39 ms`** | **~19.5 ms** | `outcome: ok` | **~2× over `10 ms` cap** (passed via Free burst) |
| Pure-JS `BCrypt` cost `10` (+ PBKDF2 upgrade) | **`241 ms`** | **~100–120 ms** | `outcome: ok` | **~10–12× over `10 ms` cap** (passed via Free burst) |
| Pure-JS `BCrypt` cost `11` (+ PBKDF2 upgrade) | **`433 ms`** | **~200–216 ms** | `outcome: ok` | **~20× over `10 ms` cap** (passed via Free burst) |
| `BYOK AES-GCM enc:v2:` / `HS256 JWT` | `2 ms` | `2 ms` | `outcome: ok` | Fits cleanly under `10 ms` |

### Can Login Reliably Work on Cloudflare Free (`$0.00/mo`)?
- **Live burst spot check (`2026-12-21`):** 3 consecutive `PBKDF2 100k` requests (`3/3 ok`) and 3 consecutive `BCrypt 11` requests (`3/3 ok`) succeeded without `Error 1102`.
- **Honest answer: STILL NOT guaranteed.** Cloudflare Free documents a **`10 ms` CPU time limit per invocation**. Our requests succeeded (`outcome: ok`) because Cloudflare applies soft burst allowance on low-traffic Free isolates, **not** because `20 ms`, `120 ms`, or `216 ms` is guaranteed SLA capacity.
- Under concurrent login bursts or tighter Cloudflare enforcement, **both `BCrypt` (`cost 10/11`) AND `PBKDF2` (`100k` or `600k`) risk `exceededCpu` (`Error 1102`)** on Workers Free.

---

## 4. Cross-Runtime Compatibility (`.NET 10` ↔ Cloudflare Workers)

- **Verified:** `.NET 10` `BCrypt.Net` (`$2a$11$`) → pure-JS `bcrypt_pure.mjs` (`CROSS_RUNTIME_PASS`).
- **Format for dual-compatible PBKDF2 (if approved):**
  `pbkdf2$sha256$<iterations>$<saltB64>$<hashB64>` (optional `+p1` tag if peppered with `HMAC-SHA256(pepper, password)` before PBKDF2).
  In `.NET 10`, `Rfc2898DeriveBytes.Pbkdf2(bytes, salt, iterations, HashAlgorithmName.SHA256, 32)` produces byte-identical output to WebCrypto `crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256)`.

---

## 5. Candidate Options & Recommendation

| Option | Security vs. OWASP | Cloudflare Free `$0` Fit | Verdict |
|---|---|---|---|
| **A. Keep `BCrypt` `$2a$11$` behind `PasswordHasherPort` (status quo during ES-3/ES-5)** | **Meets OWASP** | Relies on Free burst (~200 ms CPU/login); **risk of `1102` under burst** | **Safe interim choice — zero irreversible change** |
| **B. Plain `PBKDF2-100k` progressive migration** | **FAILS OWASP** (`6×` below 600k) | ~19.5 ms CPU/login (still ~2× over 10 ms) | **NOT recommended alone** |
| **C. Peppered `PBKDF2-100k` (`HMAC-SHA256(PASSWORD_PEPPER, pw)` + `100k` WebCrypto) + mandatory DO rate-limit + TOTP MFA** | **Compensated** — offline D1 dump uncrackable without Worker Secret `PASSWORD_PEPPER` (still requires documented OWASP exception for iteration count) | ~20 ms CPU/login (lowest viable native WebCrypto CPU) | **Best `$0` Free-tier compromise** *(requires explicit owner acceptance of OWASP exception)* |
| **D. Chained `6 × 100k` WebCrypto PBKDF2 + Pepper** | **Meets OWASP `600k`** + pepper | ~117 ms CPU/login (**high `1102` risk on Free**) | Better suited for Workers **Paid** (`30 s` CPU) |
| **E. External Auth provider (e.g., Auth0/Clerk/Cognito)** | Strong | **Violates `D-02` Cloudflare-only rule** | **Excluded unless owner overrides `D-02`** |

**Recommendation:** Keep **`BCrypt` (`$2a$11$`) strictly behind `PasswordHasherPort`** during `ES-3`/`ES-5` (zero irreversible migration!). Before `ES-4` auth cutover, run a **controlled live concurrency burst test** (`10` concurrent logins) on `tasktune-es2-api-probe`, then choose between **Option A** (keep BCrypt), **Option C** (peppered `PBKDF2-100k` with documented OWASP exception + DO rate limit + MFA), or **Option D** (if Paid CPU headroom is ever approved).

### Direct Comparison: Option A vs. Option D (Requested Priority 2)

| Dimension | Option A: Keep `.NET` `BCrypt` (`$2a$11$`) | Option D: Chained `6 × 100k` WebCrypto `PBKDF2` + Pepper |
|---|---|---|
| **Security vs. OWASP** | **Meets OWASP** (`cost = 11 ≥ 10`, salted Eksblowfish) | **Meets OWASP** (`600k` effective SHA-256 iterations + Worker Secret pepper defends offline D1 dumps) |
| **`.NET 10` Compatibility** | **100 % native today** (`BCrypt.Net-Next`, zero migration) | **Compatible** via `Rfc2898DeriveBytes.Pbkdf2` + matching pepper (requires dual-format code in `.NET` if shared DB ever used) |
| **Cloudflare Free CPU (`10 ms` cap)** | **~200–216 ms single verify** (~`20×` over `10 ms` cap; pair measured **`433 ms`**) — passed `3/3` burst spot check via Free soft burst, **high `Error 1102` risk under concurrent logins** | **~117 ms single verify** (`6 × ~19.5 ms`; ~`11.7×` over `10 ms` cap) — **still relies on Free soft bursts** |
| **Migration & Rollback** | **Zero migration needed** — simplest possible rollback | Progressive login rehash with per-row prefix (`pbkdf2p1$`); clean rollback as long as BCrypt verifier stays deployed |
| **Operational Reliability on Free** | Unpredictable under login spikes; **zero new secrets to rotate** | Slightly lower CPU than BCrypt (`~117 ms` vs `~216 ms`), **still not guaranteed on Free**; adds `PASSWORD_PEPPER` secret-rotation ops |

**Priority 2 Verdict:** **Keep Option A (`BCrypt` `$2a$11$`) behind `PasswordHasherPort` for now** — do **not** approve plain `PBKDF2-100k` as OWASP-compliant, and do **not** migrate to Option D on Free unless concurrent login burst testing proves Free reliably executes `117 ms` where `216 ms` fails (or Paid `30 s` CPU is later approved).

---

## 6. Existing-User Compatibility, Recovery & Rollback Strategy

- **No forced resets:** Dual verifier accepts `$2a$`, `$2b$`, `$2y$` indefinitely alongside any future `pbkdf2$` format.
- **Account recovery:** Admin-managed MFA/audit-logged recovery (`CFADR-009`) generates a temporary random password hashed with the **active** policy and forces change on first login.
- **Rollback strategy:** Progressive migration **only updates a single user's row after a valid login**. Rolling back the Worker version leaves both legacy `$2a$11$` and newly written `pbkdf2$` rows valid because the verifier reads the prefix tag per row. Never delete BCrypt verification code until 100 % of active accounts have rotated AND a rollback window has elapsed.
- **Pepper rotation (if Option C chosen):** Prefix `pbkdf2p1$sha256$...` with `PASSWORD_PEPPER_KEY_ID` so old peppers remain usable for verification during rotation.
