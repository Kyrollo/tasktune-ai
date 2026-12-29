# R4-6 — Live Remote D1 Performance Report

**Date:** `2026-12-21` · **Worker:** `tasktune-r4-2-gateway` (`v 8801537e`) · **DB:** `tasktune-es2-test` (`WEUR`/`LHR`, `0.22 MB`)

| Metric | Measured Live Value | Free Limit | Result |
|---|---:|---:|---|
| **Bundle Size** | **`96.30 KiB` / `20.35 KiB` gzip** | `64 MiB` (`65,536 KiB`) | `0.14%` of cap |
| **Tail Samples (`n`)** | **`26`** (real D1 reads/writes) | — | **`0` exceptions** |
| **Worker `cpuTime` min / p50 / max** | **`0 / 1.5 / 7 ms`** | **`10 ms`** | **`26/26` (`100.0%`) ≤ `10 ms`** |
| **Worker `wallTime` min / p50 / max** | **`0 / 23.0 / 144 ms`** | — | Includes remote D1 primary RTT |
| **Seed SQL (`2` queries)** | `2.93 ms` (`15` rows read, `14` written) | `5M` read / `100k` write/day | Tiny fraction |
| **Cleanup SQL (`2` queries)** | `2.98 ms` (`46` rows read, `5` written) | — | Clean cascade |
| **Concurrent Optimistic Race** | `226.6 ms` (`200`), `1,633 ms` (`409`) | — | Atomic serialization verified |
| **Subrequests per request** | `0` (D1 binding is native, not HTTP) | `50` / req | Well under cap |

*Caveat:* These measurements prove **small-pilot D1 correctness & CPU headroom** (`0–7 ms` CPU). They do **not** establish 12-month/24-month `D-01` production scalability (`50–150 req/s`).
