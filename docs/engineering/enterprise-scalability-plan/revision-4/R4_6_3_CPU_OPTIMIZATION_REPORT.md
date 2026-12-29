# R4-6.3 — Behavior-Preserving CPU Optimization Report

**Date:** `2026-12-21` · **Worker:** `tasktune-r4-2-gateway` (`v 6296b01b`, **`104.31 KiB` / `22.16 KiB` gzip**)

## 1. Optimizations Applied
1. **`UPSERT ... RETURNING next_value`** in `allocateId()` (2 sequential D1 calls → **1**).
2. **`INSERT ... RETURNING *`** inside `db.batch()` for `createProject()` & `createTask()` (eliminates redundant follow-up `SELECT`).
3. **Skip `redactSecrets()` regexes ONLY when `metadata` is provably empty (`Object.keys(metadata).length === 0`)** in `D1AuditLogger.prepareInsert()`.
4. **Isolate-cached `CryptoKey`** in `WebCryptoJwtService` with safe invalidation on secret change.

## 2. Measured Before vs. After (`wrangler tail --format json`)

| Metric | R4-6.1 (Before, `n=22`) | R4-6.3 (After, `n=21`) | Change |
|---|---:|---:|---|
| **`POST /api/projects` max (cold)** | **`12 ms`** | **`8 ms`** | **`-33%`** |
| **`POST /api/projects` warm** | `9 ms` | **`2–4 ms`** | **`-55% to -78%`** |
| **`POST /api/tasks`** | `7 ms` | **`2–3 ms`** | **`-57% to -71%`** |
| **Overall `cpu_min / p50 / max`** | `0 / 2.0 / 12 ms` | **`0 / 2.0 / 9 ms`** | **Max `-25%`** |
| **`cpuTime <= 10 ms` Free Cap** | `21/22` (`95.5%`) | **`21/21` (`100.0%`)** | **+4.5% (100%!)** |
| **Overall `wall_max`** | `188 ms` | **`118 ms`** | **`-37%`** |
| **Exceptions** | `0` | **`0`** | Clean |

*Caveat:* Measured on small-pilot isolated workloads (`n=21`, `0` exceptions). Not a guarantee of 12m/24m production scale (`50–150 req/s`).
