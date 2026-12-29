# TaskTune AI — Test Run Index

Records exact executed commands, tool versions, environment, mocked dependencies, pass/fail counts, exit codes, and Charter §0.1 evidence levels.

## Run 1 — Phase 0 Pass 1 Isolated Restore Verification (`2026-12-29T21:51Z`)
- **Environment:** Isolated restore `E:\TaskTune-restore-verify-20261229\` (fresh `npm ci` + fresh `.venv`, OS Playwright Chromium cache)
- **Result:** All 13 git/build/test steps `exit=0` (Workers `56/56`, Migrations `17/17`, Wave-2 `PASS`, Tenant isolation `PASS`, ES governance `PASS`, Python `135 passed, 1 skipped` [`.venv-remediation` absent], ESLint `0`, Vitest `21/21`, Vite build `PASS`, Playwright `10/10`). RC manifest check `276/279` exact bytes (3 unmodified tracked files CRLF↔LF only, `content_identical_ignoring_eol=true`).
- **Evidence Path:** `E:\TaskTune\backups\TaskTune-LATEST\reports\restore-report.md`

## Run 2 — Phase 0 Pass 2 Post-Cleanup Baseline (`2026-12-29T22:10Z`)
- **Repo:** `E:\TaskTune\tasktune-ai-remediation` (standalone Git, HEAD `12a7bd5` + RC overlay)
- **Tool Versions:** Python `3.12.10` (`.venv-remediation`), Node `v24.19.0`, npm `11.17.0`, Git `2.55.0.windows.3`
- **Mocked Dependencies:** Local D1 SQLite adapter (`LocalD1ContractAdapter`), mocked AI/R2/scanner/email adapters; zero live external calls.
- **Evidence Path:** `E:\TaskTune\backups\TaskTune-LATEST\reports\post-cleanup-suite.json`

| Suite | Evidence Level | Exit | Result | Duration |
|---|---|---:|---|---:|
| `TaskTune-LATEST` manifest SHA-256 | Static | `0` | `362/362` verified | 0.2s |
| `node --test` (20 explicit `.test.mjs` files) | Local integration | `0` | `56/56 PASS` | 1.25s |
| `pytest scripts/tests/test_r4_migrations.py -q` | Local integration | `0` | `17/17 PASS` | 2.41s |
| `python scripts/verify_r4_wave2.py` | Local integration | `0` | `PASS` (`fk=[]`, `integrity=ok`) | 0.62s |
| `python scripts/verify_d1_tenant_isolation.py` | Static | `0` | `PASS` (11 files, `0` errors) | 0.06s |
| `python scripts/verify_es_governance.py` | Static | `0` | `PASS` (`0` broken links, `0` errors) | 0.17s |
| `pytest scripts/tests tasktune-agents/tests -q --tb=short` | Unit / Local integration | `0` | `136/136 PASS` | 9.52s |
| `npm.cmd run lint` | Static | `0` | `PASS` (`0` errors) | 1.55s |
| `npm.cmd test -- --run` | Unit | `0` | `21/21 PASS` (8/8 files) | 4.64s |
| `npm.cmd run build` | Static | `0` | `PASS` | 6.27s |
| `npx.cmd playwright test e2e/cloudflare-rc-journeys.spec.js --reporter=list` | Browser E2E (local mocked Worker + Chromium) | `0` | `10/10 PASS` | 4.08s |

## Run 3 — Wave 2 (Track X1 + Phase C) Full Local Regression (`2026-12-29T22:39Z`)
- **Repo:** `E:\TaskTune\tasktune-ai-remediation` (`feat/saas-v1`, base `7c2dcc5` + X1/Phase C changes)
- **Mocked Dependencies:** `LocalD1ContractAdapter` (SQLite), deterministic mocked AI/R2/scanner/email adapters; zero live external calls.
- **Evidence Path:** `E:\TaskTune\backups\TaskTune-LATEST\reports\phase-c-suite.json`

| Suite | Evidence Level | Exit | Result | Duration |
|---|---|---:|---|---:|
| `node --test` (23 `.test.mjs` files) | Unit / Local integration | `0` | `69/69 PASS` | 1.30s |
| `pytest scripts/tests/test_r4_migrations.py -q` | Local integration | `0` | `19/19 PASS` (`0001`–`0014`) | 1.23s |
| `python scripts/verify_r4_wave2.py` | Local integration | `0` | `PASS` | 0.62s |
| `python scripts/verify_d1_tenant_isolation.py` | Static | `0` | `PASS` (`42/42` files: 11 api + 31 gateway, `0` errors) | 0.08s |
| `python scripts/verify_es_governance.py` | Static | `0` | `PASS` | 0.19s |
| `python scripts/verify_api_parity_inventory.py` | Static | `0` | `PASS` (`155` verified / `0` partial / `16` ext / `5` post-RC / `59` N/A) | 0.12s |
| `pytest scripts/tests tasktune-agents/tests -q --tb=short` | Unit / Local integration | `0` | `142/142 PASS` | 9.34s |
| `npm.cmd run lint` | Static | `0` | `PASS` (`0` errors) | 1.36s |
| `npm.cmd test -- --run` | Unit | `0` | `21/21 PASS` | 4.67s |
| `npm.cmd run build` | Static | `0` | `PASS` | 6.44s |
| `npx.cmd playwright test e2e/cloudflare-rc-journeys.spec.js --reporter=list` | Browser E2E (local mocked Worker + Chromium) | `0` | `10/10 PASS` | 4.08s |

## Run 4 — Wave 3 (Phases C, D, E + Tracks X2, X3) Full Local Regression (`2026-12-29T22:57Z`)
- **Repo:** `E:\TaskTune\tasktune-ai-remediation` (`feat/saas-v1`, commits `d4d839e`, `8b97614`, `d190ed4` + X2/X3)
- **Mocked Dependencies:** `LocalD1ContractAdapter` (SQLite), deterministic Stripe test-mode, R2, EICAR scanner, AI fetch, email, and Vectorize test adapters; zero live external calls.
- **Evidence Path:** `E:\TaskTune\backups\TaskTune-LATEST\reports\wave3-suite.json`

| Suite | Evidence Level | Exit | Result | Duration |
|---|---|---:|---|---:|
| `node --test` (all worker tests) | Unit / Local integration | `0` | `76/76 PASS` | 1.39s |
| `pytest scripts/tests/test_r4_migrations.py -q` | Local integration | `0` | `21/21 PASS` (`0001`–`0015`) | 1.25s |
| `python scripts/verify_r4_wave2.py` | Local integration | `0` | `PASS` | 0.64s |
| `python scripts/verify_d1_tenant_isolation.py` | Static | `0` | `PASS` (`44/44` files, `0` errors) | 0.06s |
| `python scripts/verify_es_governance.py` | Static | `0` | `PASS` | 0.22s |
| `python scripts/verify_api_parity_inventory.py` | Static | `0` | `PASS` (`155` verified / `0` partial / `16` ext / `5` post-RC / `59` N/A) | 0.11s |
| `pytest scripts/tests tasktune-agents/tests -q --tb=short` | Unit / Local integration | `0` | `144/144 PASS` | 9.08s |
| `npm.cmd run lint` | Static | `0` | `PASS` (`0` errors) | 1.39s |
| `npm.cmd test -- --run` | Unit | `0` | `21/21 PASS` | 4.44s |
| `npm.cmd run build` | Static | `0` | `PASS` | 6.66s |
| `npx.cmd playwright test e2e/cloudflare-rc-journeys.spec.js --reporter=list` | Browser E2E (local mocked Worker + Chromium) | `0` | `10/10 PASS` | 4.12s |

## Run 5 — Wave 4 (Phase F) Full Local Regression + 3-Tenant 20-Journey E2E (`2026-12-29T23:25Z`)
- **Repo:** `E:\TaskTune\tasktune-ai-remediation` (`feat/saas-v1`, base `b3e81d3` + Phase F UI/E2E + MFA contract fixes)
- **Tool Versions:** Python `3.12.10`, Node `v24.19.0`, npm `11.17.0`, Git `2.55.0.windows.3`
- **Mocked Dependencies:** `LocalD1ContractAdapter` (SQLite `0001`–`0015`), deterministic Stripe test-mode, R2, EICAR scanner, AI fetch, email, and Vectorize test adapters; zero live external calls.
- **Evidence Path:** `E:\TaskTune\backups\TaskTune-LATEST\reports\phase-f-suite.json`, screenshots in `E:\TaskTune\backups\TaskTune-LATEST\reports\e2e-screenshots\` (visually inspected `billing-stripe-test-mode.png`, `landing-rtl.png`, `landing-mobile-390.png`).

| Suite | Evidence Level | Exit | Result | Duration |
|---|---|---:|---|---:|
| `node --test` (25 `.test.mjs` files) | Unit / Local integration | `0` | `76/76 PASS` | 1.34s |
| `pytest scripts/tests/test_r4_migrations.py -q` | Local integration | `0` | `21/21 PASS` (`0001`–`0015`) | 1.26s |
| `python scripts/verify_r4_wave2.py` | Local integration | `0` | `PASS` | 0.69s |
| `python scripts/verify_d1_tenant_isolation.py` | Static | `0` | `PASS` (`44/44` files, `0` errors) | 0.08s |
| `python scripts/verify_es_governance.py` | Static | `0` | `PASS` | 0.20s |
| `python scripts/verify_api_parity_inventory.py` | Static | `0` | `PASS` (`155/0/16/5/59`) | 0.11s |
| `pytest scripts/tests tasktune-agents/tests -q --tb=short` | Unit / Local integration | `0` | `144/144 PASS` | 9.20s |
| `npm.cmd run lint` | Static | `0` | `PASS` (`0` errors) | 1.56s |
| `npm.cmd test -- --run` | Unit | `0` | `26/26 PASS` (9/9 files) | 4.72s |
| `npm.cmd run build` | Static | `0` | `PASS` | 6.42s |
| `npx.cmd playwright test e2e/cloudflare-rc-journeys.spec.js e2e/saas-20-journeys.spec.js --reporter=list` | Browser E2E (local Chromium + built Vite dist + local Worker Gateway + SQLite D1 `0001`–`0015` + deterministic adapters) | `0` | `30/30 PASS` (`10/10` RC + `20/20` J1–J20) | 9.06s |

## Run 6 — Wave 5 (Phase G) Security Hardening, 17-Family Isolation, Recovery Drill & Supply Chain (`2026-12-29T23:35Z`)
- **Repo:** `E:\TaskTune\tasktune-ai-remediation` (`feat/saas-v1`, base `1db505f` + Phase G changes)
- **Tool Versions:** Python `3.12.10`, Node `v24.19.0`, npm `11.17.0`, Git `2.55.0.windows.3`
- **Mocked Dependencies:** `LocalD1ContractAdapter` (SQLite `0001`–`0015`), deterministic Stripe test-mode, R2, EICAR scanner, AI fetch, email, and Vectorize adapters; zero live external calls.
- **Evidence Paths:** `E:\TaskTune\backups\TaskTune-LATEST\reports\wave5-suite.json`, `phase-g-supply-chain.json`, `phase-g-npm-audit.json`.

| Suite | Evidence Level | Exit | Result | Duration |
|---|---|---:|---|---:|
| `node --test` (27 `.test.mjs` files, incl. `tests/isolation/` & `phase_g_recovery_faults.test.mjs`) | Unit / Local integration / Local SQLite drill | `0` | `82/82 PASS` | 2.28s |
| `pytest scripts/tests/test_r4_migrations.py -q` | Local integration | `0` | `21/21 PASS` (`0001`–`0015`) | 1.25s |
| `python scripts/verify_r4_wave2.py` | Local integration | `0` | `PASS` | 0.66s |
| `python scripts/verify_d1_tenant_isolation.py` | Static | `0` | `PASS` (`45/45` files, `0` errors) | 0.08s |
| `python scripts/verify_es_governance.py` | Static | `0` | `PASS` | 0.24s |
| `python scripts/verify_api_parity_inventory.py` | Static | `0` | `PASS` (`155/0/16/5/59`) | 0.11s |
| `pytest scripts/tests tasktune-agents/tests -q --tb=short` | Unit / Local integration | `0` | `144/144 PASS` | 9.42s |
| `npm.cmd run lint` | Static | `0` | `PASS` (`0` errors) | 1.56s |
| `npm.cmd test -- --run` | Unit | `0` | `26/26 PASS` (9/9 files) | 4.42s |
| `npm.cmd run build` | Static | `0` | `PASS` | 6.59s |
| `npx.cmd playwright test e2e/cloudflare-rc-journeys.spec.js e2e/saas-20-journeys.spec.js --reporter=list` | Browser E2E (local Chromium + built Vite dist + local Worker Gateway + SQLite D1 `0001`–`0015` + deterministic adapters) | `0` | `30/30 PASS` | 8.97s |
| `check-python-vulns.py` / `check-licenses.py` / `generate-sboms.py` / `npm audit --audit-level=high` / secret scan / `k6` syntax | Static | `0` | `85` Py (`8` waived `orjson`, `0` blocking); `0` license violations; `0` High/Crit npm; `0` secret hits; `k6` syntax OK | — |
