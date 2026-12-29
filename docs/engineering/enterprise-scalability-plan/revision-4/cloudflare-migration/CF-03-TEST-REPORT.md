# CF-03 — Test Report

- **Date:** 2026-12-29 | **Workspace:** `E:\TaskTune\backups\cf03-workspace-20261229`
- **Tool versions:** Node `v24.19.0`, Python `3.12.10`, Wrangler `4.176.2`, Git `2.55.0.windows.3`

## Executed suites

| Test ID | Command | Exit | Result | Layer / Limitation |
|---|---|---:|---|---|
| `CF03-WRK-36` | `node --test "workers/*/tests/*.test.mjs"` | `0` | **36 pass / 0 fail / 0 skip** (`1100.2 ms`) | Local Node 24 + `LocalD1ContractAdapter` (SQLite). Covers all 34 existing tests + 2 new CF-03 suites (`OrgChart`, `TaskDependencies`). Does not prove edge CPU limits. |
| `CF03-D1-LOCAL` | `wrangler d1 execute DB --local --persist-to <temp> --file <0001..0010>` | `0` | **ALL_10_APPLIED=True**, **`REAPPLY_0010_EXIT=0`**, **`PRAGMA foreign_key_check=[]`** | **Real local Wrangler D1 (Miniflare/workerd SQLite).** Verified `EXPLAIN QUERY PLAN` uses `idx_reporting_lines_active` & `idx_task_dep_ids_task`. Temp dir cleaned (`exists=False`). Zero `--remote` flags. |
| `CF03-PY-MIG` | `python -B -m pytest -p no:cacheprovider scripts/tests/test_r4_migrations.py -q` | `1` *(expected)* | **10 pass / 1 fail** (`test_frozen_assets` flags new `0010_core_domain_parity.sql` because test hardcodes `range(1, 10)`) | Expected drift from adding additive `0010` in isolated workspace; all 16 frozen hashes checked separately (`drift=0`). |
| `CF03-HASH-16` | PowerShell SHA-256 vs `baseline.json` + `additions.json` | `0` | **16/16 MATCH, `drift=0`** | Frozen 13 assets + `0007`–`0009` byte-identical. |
| `CF03-DIFF` | `git diff --check` | `0` | **PASS** (no whitespace errors) | `CF-01` clone confirmed `dirty=0`, `tree=e0cd72b58daec4859f8333bddc35e24795bc6b32`. |

## Bugs caught and fixed by real tests during CF-03

1. `0010_core_domain_parity.sql` initially attempted `INSERT INTO schema_migrations (version, description, ...)` — caught by both `node --test` and real local Wrangler D1 (`0002` defines `(version, name, checksum, applied_at)`). Fixed to leave tracking to the runner, matching `0005`–`0009`.
2. `router.mjs` `protectedPrefixes` omitted `"/api/org-chart"` — caught by `cf03_core_domain.test.mjs` (`404` before reaching `p1_routes.mjs`). Added `"/api/org-chart"`.
3. `users` schema uses `display_name` (not `full_name`) and integer `role_code` `0..5` (not string `'CEO'`) — caught by real SQLite CHECK constraint; updated `core_domain_repo.mjs` and test seed.
4. `assertActiveMembership()` rejected mismatched JWT role (`"Member"` vs DB `role_code=0` `"Employee"`) — confirmed fail-closed security check working as designed.

## Not executed in CF-03

- Frontend `npm run build` / `vitest` (`node_modules` excluded from CF-01 snapshot).
- `.NET` full suite (previously 256 pass / 3 skipped for Redis/Qdrant/ClamAV).
- Remote D1, staging deploy, live AI, or email/payment/malware-scan providers (prohibited).
