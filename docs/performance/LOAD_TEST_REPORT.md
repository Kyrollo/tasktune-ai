# TaskTune AI — 200-Tenant Load & Soak Test Report

- **Date:** `2026-12-31`
- **Status:** **COMPLETE** — All **6** Docker `grafana/k6` profiles executed (`818,746` total HTTP requests across `200` companies × `5` users = `1,000` seeded users), including the full approved **60-minute continuous local soak (`soak-60m`)**.
- **Environment:** Local real Cloudflare `workerd` (`wrangler dev --local`, port `8787`) + disposable local SQLite D1 (`0001`–`0027`, `CANARY_CO_<id>` isolation markers). Ephemeral JWTs and SQLite state were deleted immediately after completion.
- **Critical Boundary:** All measurements below are **local runtime evidence only** — NEVER run against live Cloudflare Free Staging (`tasktune-saas-staging`). They do NOT prove 200-company capacity on live Cloudflare Workers Free.

## 1. Completed Local Profiles (Docker `grafana/k6`)

| Profile | Peak VUs | Total Requests | RPS | `5xx` (Count / %) | `cross_tenant_leaks` | Read `p50` / `p95` / `p99` | Write `p50` / `p95` / `p99` | HTTP Non-2xx % | Checks / Notes |
|---|---:|---:|---:|---:|---:|---|---|---:|---|
| `ramp-1000` | `1,000` | `12,880` | `120.1` | `0` (`0.00%`) | **`0`** | `5,855` / `11,526` / `13,669 ms` | `9,752` / `16,017` / `16,642 ms` | `0.00%` | `100.00%` (`11,835/11,835`) |
| `stress-2000` | `2,000` | `12,912` | `124.5` | `0` (`0.00%`) | **`0`** | `12,354` / `15,606` / `15,704 ms` | `16,653` / `20,886` / `21,058 ms` | `0.00%` | `100.00%` (`10,912/10,912`) |
| `burst` | `1,200` | `7,143` | `129.3` | `0` (`0.00%`) | **`0`** | `7,352` / `8,656` / `8,853 ms` | `11,201` / `12,014` / `12,134 ms` | `0.10%` | `99.88%` (`7` dial i/o timeouts at spike) |
| `noisy-neighbor` | `300` | `17,780` | `295.3` | `0` (`0.00%`) | **`0`** | `141` / `8,011` / `9,541 ms` | `148` / `1,159` / `12,253 ms` | `87.26%` | `100.00%`; `15,514` expected HTTP `429` shedding |
| `fault-recovery` | `250` | `6,948` | `134.0` | `0` (`0.00%`) | **`0`** | `1,353` / `1,968` / `2,112 ms` | `1,826` / `2,682` / `2,802 ms` | `8.89%` | `100.00%` (`618` expected `404` probes + `/api/health/ready` `200`) |
| **`soak-60m`** | **`200`** | **`761,083`** | **`211.4`** | **`6` (`0.00079%`)** | **`0`** | **`182` / `2,870` / `3,807 ms`** | **`127` / `406` / `3,215 ms`** | `72.13%` | **`99.999%` (`732,094/732,100`)**; `585 MB` rx / `291 MB` tx |
| **Total** | — | **`818,746`** | — | **`6` (`0.00073%`)** | **`0`** | — | — | — | **Zero HTTP `500` crashes** |

## 2. Root-Cause Note on `soak-60m` `5xx` Responses

- All `6` out of `761,083` (`0.00079%`) `5xx` responses were graceful fail-closed **`POST /api/tasks 503 Service Unavailable`** (`1,720 ms`–`4,385 ms`) under transient single-SQLite write contention.
- **Zero `500 Internal Server Error` crashes, zero unhandled exceptions, zero memory failures, zero lost isolation checks.**
- Raw `workerd` non-queued steady-state latency remained fast throughout the end of the 60-minute soak (`GET /api/projects` `14–31 ms`, `GET /api/tasks` `14–32 ms`, `POST /api/tasks` `21–22 ms`).

## 3. Provisional SLO Gate Assessment

| SLO Gate | Target | Measured Evidence | Status |
|---|---|---|---|
| Zero cross-tenant data leaks | `0` | **`0` across `818,746` requests** | **`PASS`** |
| Steady-state unexpected `5xx` | `< 0.1%` | **`0.00073%` overall / `0.00079%` soak** (`0` HTTP `500`s) | **`PASS`** |
| Write latency `p95` (`soak-60m`) | `<= 800 ms` | **`406.2 ms`** (`soak-60m`) | **`PASS` (soak)** / `NOT MET` (`ramp-1000`/`stress-2000`) |
| Read latency `p95` | `<= 500 ms` | `2,869.6 ms` (`soak-60m`) / `11,526 ms` (`ramp-1000`) | **`NOT MET` on single local D1** |
| Latency `p99` | `<= 1,500 ms` | `3,807 ms` read / `3,215 ms` write (`soak-60m`) | **`NOT MET` on single local D1** |
| Noisy-neighbor protection | Shed excess safely | `15,514` `429`s, `0` 5xx, `0` leaks | **`PASS`** |

> **Architectural Conclusion:** Single-instance local SQLite D1 guarantees rock-solid tenant isolation and near-zero error rate across `818,746` requests, but saturates at `~120–134` un-throttled RPS. Meeting `< 500 ms` read `p95` and `< 1,500 ms` `p99` at `1,000–2,000` concurrent active sessions requires **Workers Paid (`$5/mo`) + horizontal tenant-sharded D1 (`Option B`) or managed PostgreSQL via Cloudflare Hyperdrive (`Option C`)** — documented with cost estimates in `docs/performance/CAPACITY_PLAN.md`.
