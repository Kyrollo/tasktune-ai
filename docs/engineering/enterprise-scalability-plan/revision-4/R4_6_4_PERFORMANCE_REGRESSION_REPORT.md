# R4-6.4 — Performance Regression Report (`wrangler tail`)

**Date:** `2026-12-21` · **Worker:** `tasktune-r4-2-gateway` (`v 6296b01b`) · **Free Cap:** **`10 ms` CPU**

| Metric | R4-6.3 (`n=21`) | R4-6.4 (`n=18`) | Result |
|---|---:|---:|---|
| **Exceptions** | `0` | **`0`** | Clean |
| **`cpuTime` min / p50 / max** | `0 / 2.0 / 9 ms` | **`1 / 4.0 / 8 ms`** | **`18/18` (`100%`) ≤ `10 ms`!** |
| **`wallTime` p50 / max** | `87 / 118 ms` | **`75 / 317 ms`** | Network/D1 primary RTT |

### Top Samples (`R4-6.4`)
- `POST /api/projects`: **`8 ms`** (cold), `6 ms`, `4 ms`
- `POST /api/agents/agent4_Report_Agent/invoke` (`403 AI_SUSPENDED`): `8 ms`
- `POST /api/projects` (`400` cross-tenant manager check): `7 ms`
- `PATCH /api/tasks/1/subtasks/1/toggle` (concurrent): `7 ms`
- `PUT /api/projects/1`: `5 ms` (`wall=286 ms`)
- `PUT /api/tasks/1`: `5 ms` (`wall=317 ms`)
- `POST /api/agents/agent5_email/invoke` (`403 AI_SUSPENDED`): `5 ms`
- `POST /api/tasks/1/subtasks`: `4 ms`

**Zero requests exceeded `10 ms` CPU** across both R4-6.3 (`21/21`) and R4-6.4 (`18/18`) = **`39 / 39 (100.0%)` ≤ `10 ms`!** Small-pilot evidence only — not production load-test SLA.
