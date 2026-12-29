# CF-02 — Spike & Test Results

All tests executed locally on `2026-12-29` inside the isolated copy `E:\TaskTune\backups\cf02-workspace-20261229` (`tree=e0cd72b58daec4859f8333bddc35e24795bc6b32`, `remotes=0`). Zero remote Cloudflare resources, zero Remote D1 calls, zero live AI calls, zero secret values read.

## Tool versions recorded

- Node.js: `v24.19.0` | npm: `11.17.0`
- Git: `git version 2.55.0.windows.3`
- Python: `Python 3.12.10`
- .NET SDK: `11.0.100-rc.1.26425.128`
- Wrangler: `4.176.2` | `cf` CLI: `1.4.0`

## Executed test ledger

| Test ID | Command | Workdir | Exit | Result | Mode | What it proves / Limitation |
|---|---|---|---|---|---|---|
| `CF02-TEST-W34` | `node --test "workers/*/tests/*.test.mjs"` | `cf02-workspace-20261229` | `0` | **34 pass / 0 fail / 0 skip** (`1113.9 ms`) | Local Node 24 | Covers ES-3/5/7/8/10, RAG dev/holdout/v2, R4-1 password & Agent 1 mock, R4-2 gateway auth/HMAC V4/Agents 2-5, wave-2 departments/positions/notifications/user settings. **Does not prove** live Cloudflare edge CPU or remote D1. |
| `CF02-TEST-PY11` | `python -B -m pytest -p no:cacheprovider scripts/tests/test_r4_migrations.py -q` | `cf02-workspace-20261229` | `0` | **11 pass / 0 fail** (`0.20s`) | Local SQLite | Verifies migration tracking, hashes, 0001–0009 ordering, and interrupted upgrade behavior locally. **Does not prove** remote D1. |
| `CF02-TEST-W2` | `python -B scripts/verify_r4_wave2.py` | `cf02-workspace-20261229` | `0` | **PASS** (`FK violations=[]`, `integrity=[('ok',)]`) | Local SQLite | Verifies cross-tenant FK rejection, task dependency self-edge CHECK, security event chain CAS with 8 concurrent writers. **Does not prove** D1 single-threaded contention latency. |
| `CF02-SPK-01` | `node --test spikes/cf02_contract_spikes.test.mjs` | `cf02-workspace-20261229` | `0` | **PASS** | Local emulated D1 guard | Rejects `BEGIN`/`COMMIT`/`ROLLBACK`/`SAVEPOINT`; proves `db.batch()` rolls back atomically on mid-batch FK violation. |
| `CF02-SPK-02` | `node --test spikes/cf02_contract_spikes.test.mjs` | `cf02-workspace-20261229` | `0` | **PASS** | Mocked HTTP (no network) | Proves SSE chunk passthrough, 429 retry without duplication, `AbortController` timeout refund, and atomic quota reserve/settle/refund (`1000 → 880` after settling `120` of `200`, `80` refunded). **Not proof** of live provider behavior. |
| `CF02-SPK-03` | `node --test spikes/cf02_contract_spikes.test.mjs` | `cf02-workspace-20261229` | `0` | **PASS** | Fake bindings | Proves R2 quarantine blocks download before `scanStatus=clean`, Queue consumer deduplicates duplicate `msgId`, DO serialized counter hits `20/20` under concurrent calls, Vectorize 384-dim cosine returns only caller's `company_id`. |

> Note: Initial run of `CF02-SPK-02` failed on a typo in the test's expected `remaining` value (`920` instead of `1000 - 120 = 880`). Fixed and re-run cleanly (`3/3 PASS`, `86.8 ms`).

## Tests intentionally not executed

- **Frontend `npm run build` / `vitest`:** `node_modules` excluded from CF-01 snapshot; no `npm install` executed to keep baseline untouched. Previously passed in R4-6.5.11 baseline.
- **`.NET` full suite:** Previously 256 pass / 3 skipped (Redis, Qdrant, ClamAV unavailable). Not re-run here; static T-SQL/dependency scan covered all 259 `.cs`/`.sql` files.
- **Python Workers (`pywrangler` / Pyodide):** Not installed locally; locked `constraints.txt` (61 packages) classified statically in [CF-02-RUNTIME-PLACEMENT.md](CF-02-RUNTIME-PLACEMENT.md).
- **Live Cloudflare / Remote D1 / Live AI calls:** Strictly prohibited in CF-02.
