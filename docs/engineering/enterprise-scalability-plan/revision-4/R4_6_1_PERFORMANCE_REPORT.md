# R4-6.1 — Cloudflare Preview & Remote D1 Performance Report

**Date:** `2026-12-21` · **Worker:** `tasktune-r4-2-gateway` (`v aba1a8d3`) · **Bundle:** **`98.83 KiB` / `20.86 KiB` gzip** · **Startup:** **`1 ms`**

| Metric | R4-6 Baseline (`n=26`) | R4-6.1 Hardened (`n=22`) | Free Limit |
|---|---:|---:|---:|
| **Exceptions** | `0` | **`0`** | `0` |
| **`cpuTime` min / p50 / max** | `0 / 1.5 / 7 ms` | **`0 / 2.0 / 12 ms`** | `10 ms` |
| **`cpuTime <= 10 ms`** | `26/26` (`100.0%`) | **`21/22` (`95.5%`)** *(1 sample hit `12 ms` via Free soft burst)* | `10 ms` |
| **`wallTime` min / p50 / max** | `0 / 23.0 / 144 ms` | **`0 / 36.5 / 188 ms`** | — |
| **Cleanup Verify D1 (`4` queries)** | — | **`0.40 ms`** (`leftover_companies = 0`, `FK = []`) | `5M` read/day |

**Honest Interpretation:** Hardened Wave 1 runs at **`~2 ms` median CPU** inside the `10 ms` Free limit, with one `12 ms` tail outlier (succeeded with `0` exceptions). This establishes **small-pilot feasibility**, NOT 12m/24m production scalability (`50–150 req/s`).
