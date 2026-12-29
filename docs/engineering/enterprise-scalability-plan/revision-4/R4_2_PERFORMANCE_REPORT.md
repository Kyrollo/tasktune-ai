# R4-2 — Gateway Performance & Cloudflare Preview Report

**Date:** `2026-12-21` · **Preview URL:** `https://tasktune-r4-2-gateway.es2-feasibility.workers.dev` (`v 3fe1c5a2-a030-4ec1-b31f-7b89ac4a8947`)

## Measured Cloudflare Free Metrics (`wrangler tail --format json`)

| Metric | Measured Value | Free Limit | Result | Label |
|---|---:|---:|---|---|
| **Uncompressed Bundle Size** | **`62.59 KiB`** | `64 MiB` (`65,536 KiB`) | `0.095%` of cap | **`CLOUDFLARE PREVIEW PASS`** |
| **Gzip Bundle Size** | **`15.37 KiB`** | — | Includes router + RBAC + HMAC V4 + **5 TS Agents** | **`CLOUDFLARE PREVIEW PASS`** |
| **Tail Samples (`n`)** | `11` | — | `0` exceptions | **`CLOUDFLARE PREVIEW PASS`** |
| **Worker `cpuTime` min / p50 / max** | **`0 / 1 / 3 ms`** | **`10 ms`** | **`11/11` (`100%`) ≤ `10 ms`** | **`CLOUDFLARE PREVIEW PASS`** |
| **Worker `wallTime` max** | **`3 ms`** | — | Edge execution | **`CLOUDFLARE PREVIEW PASS`** |
| **Client `CONC_5` Health Latency** | `96.6–238.2 ms` (`5/5` `200 OK`) | — | Network RTT included | **`CLOUDFLARE PREVIEW PASS`** |
| **Subrequests (foundation routes)** | `0` | `50` / req | Zero external calls on smoke | **`CLOUDFLARE PREVIEW PASS`** |
| **Error Rate (expected fail-closed)** | `0` unexpected `5xx`/exceptions | — | Expected `401`/`501`/`503` verified | **`CLOUDFLARE PREVIEW PASS`** |
| **D1 Queries & Latency** | `NOT RUN` (this isolated Worker uses in-memory adapter; remote D1 stays in `ES-3`/`ES-5`) | `50` queries / inv | Scheduled for `R4-6` binding | **`NOT RUN`** |
| **Live Password Hashing CPU** | See [`R4_1_PASSWORD_HASHING_BENCHMARK.md`](R4_1_PASSWORD_HASHING_BENCHMARK.md) | `10 ms` | **Blocked — `0%` ≤ `10 ms`** | **`BLOCKED`** |
