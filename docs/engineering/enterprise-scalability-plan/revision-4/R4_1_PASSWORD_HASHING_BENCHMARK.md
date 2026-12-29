# R4-1 — Password Hashing Live Benchmark Report (`Options A, C, D`)

**Date:** `2026-12-21` · **Worker:** `https://tasktune-r4-1-bench.es2-feasibility.workers.dev` (`v 4391368c`, `26.26 KiB` / `7.80 KiB` gzip)
**Status:** **NO PRODUCTION HASHING ALGORITHM SELECTED — AWAITING OWNER DECISION. ZERO USER HASHES MODIFIED.**

---

## 1. Live Cloudflare Free `cpuTime` & `wallTime` (`wrangler tail`)

*Note: `performance.now()` inside Workers is intentionally frozen at `0` for Spectre mitigation; all CPU figures below come directly from Cloudflare edge `wrangler tail --format json`.*

| Option | Tail Samples (`n`) | `cpu_min` | `cpu_p50` | `cpu_max` | `cpu_avg` | `<= 10 ms` Free Cap | `wall_min–max` | Client `CONC_5` Wall Range | HTTP / Exceptions |
|---|---:|---:|---:|---:|---:|---|---|---|
| **A. `BCrypt $2a$11$`** *(sync pure-JS)* | `6` | `141 ms` | **`193.5 ms`** | **`467 ms`** | `249.5 ms` | **`0/6` (`0%`)** | `141–831 ms` | `222.9–1,058.0 ms` | `8/8` HTTP `200`, `0` exceptions |
| **C. `PBKDF2-100k + HMAC pepper`** *(async WebCrypto)* | `8` | `14 ms` | **`28.0 ms`** | **`48 ms`** | `29.62 ms` | **`0/8` (`0%`)** | `14–48 ms` | `98.2–141.9 ms` | `8/8` HTTP `200`, `0` exceptions |
| **D. `6 × 100k PBKDF2 + HMAC pepper`** *(async WebCrypto)* | `6` | `96 ms` | **`215.0 ms`** | **`286 ms`** | `207.33 ms` | **`0/6` (`0%`)** | `96–287 ms` | `173.1–389.4 ms` | `8/8` HTTP `200`, `0` exceptions |
| **Cap Check (`100,001` iter)** | `1` | `1 ms` | `1 ms` | `1 ms` | `1 ms` | `1/1` | `1 ms` | — | **`NotSupportedError`** |

**Raw `cpuTime` arrays (ms):**
- Option A: `[355, 147, 141, 467, 178, 209]`
- Option C: `[28, 19, 14, 17, 48, 28, 41, 42]`
- Option D: `[195, 96, 179, 253, 235, 286]`

**Local Node 24 reference wall timings (`r4_1_local_parity.test.mjs`):**
- Option A: hash `135.71 ms`, verify `108.55 ms`
- Option C: hash `20.12 ms`, verify `14.83 ms`
- Option D: hash `87.83 ms`, verify `87.83 ms`

---

## 2. Critical Technical Findings

1. **Async WebCrypto `PBKDF2` DOES bill full `cpuTime`:** Unlike outbound `fetch()` network wait (`0–1 ms` CPU), `crypto.subtle.deriveBits` consumed CPU 1:1 with wall time on Options C (`14–48 ms`) and D (`96–286 ms`). **Switching from sync JS BCrypt to async WebCrypto does NOT make hashing "free" under the `10 ms` cap.**
2. **`workerd` hard cap proven live:** Requesting `100,001` iterations threw `NotSupportedError: Pbkdf2 failed: iteration counts above 100000 are not supported`.
3. **Zero options fit inside `10 ms`:** Even Option C (`PBKDF2-100k + pepper`) scored **`0/8` ≤ `10 ms`** (`p50 = 28 ms`). All three passed `8/8` HTTP `200` via Cloudflare Free soft burst allowance — **NOT a guaranteed SLA**. High login bursts risk `Error 1102` (`exceededCpu`).
4. **Concurrency impact:** Under `5` simultaneous logins, Option A spiked to `1,058 ms` client wall time (tail `wallTime = 831 ms`), Option D stayed at `389 ms`, and Option C stayed at **`141.9 ms`**.

---

## 3. Security & Compatibility Comparison

| Dimension | Option A: `BCrypt $2a$11$` | Option C: `PBKDF2-100k + Pepper` | Option D: `6 × 100k PBKDF2 + Pepper` |
|---|---|---|---|
| **OWASP Compliance** | **Meets OWASP** (`cost 11 ≥ 10`) | **Requires documented OWASP exception** (`6×` below `600k` iterations; compensated by secret `PASSWORD_PEPPER` + DO lockout + MFA) | **Meets OWASP** (`600k` effective iter + secret `PASSWORD_PEPPER`) |
| **Offline D1-Dump Defense** | Strong (salted Eksblowfish) | Very strong **if** `PASSWORD_PEPPER` stays separate in Worker Secrets | Strongest |
| **Existing Hash Migration** | **Zero migration** (native `$2a$11$`) | Progressive login rehash (`pbkdf2p1$`) | Progressive login rehash (`pbkdf2p6$`) |
| **Rate-Limit / Lockout Needed** | Mandatory (SQLite DO per IP+email) | **Mandatory** (SQLite DO per IP+email + TOTP MFA) | Mandatory (SQLite DO per IP+email) |
| **`.NET 10` Rollback Compat** | **100% native** | Requires matching `HMAC-SHA256` + `Rfc2898DeriveBytes.Pbkdf2` | Requires matching 6-round helper |

**Decision Deferred to Owner:** Do **NOT** weaken security or migrate any real user password hashes until the owner selects Option A, C, or D (or approves Workers Paid `30 s` CPU if `Error 1102` becomes unacceptable).
