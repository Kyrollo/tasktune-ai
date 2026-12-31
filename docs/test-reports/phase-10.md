# Phase 10 Test & Acceptance Report — Load, Fairness, Monitoring, Backup/Restore, Export v2.0 & Deletion

- **Date:** 2026-12-31
- **Branch:** `feat/plan-v2-phases` (base `development` `351043dccb30774ef59b930957bcd51297812d4c`)
- **Cloudflare Staging Target (NOT modified in Phase 10):** `tasktune-saas-staging` / `tasktune-d1-eu-staging` (EU), allowed account `776f0b633de4beac53f0148f457c14ec`

## Status Summary
| Dimension | Status | Notes |
|---|---|---|
| Implementation | **Complete** | Full Tenant Export `schemaVersion: "2.0"` across all 26 migrations (with strict Admin vs CEO payroll redaction, zero secrets, zero cross-tenant canaries), `GET /api/platform/monitoring` live D1 counters (zero PII/secrets), `plat.monitoring` registered in unified `permission_matrix.mjs` (`22` platform routes), timed backup/restore drill & load fairness test suite |
| Local Acceptance | **PASS (Closed Locally)** | Gateway `120/120` (incl. `phase10_ops_load_restore.test.mjs` `3/3` and `phase3_permission_matrix.test.mjs` updated for `22` platform routes), API `12/12`, 3 static verifiers `PASS` (`74` files), `pytest scripts/tests` `69/69`, Frontend lint/Vitest/build/audit `PASS`, 11-spec real-`workerd` Playwright `58/58` (`3.1m`, `0` failed, `0` skipped) |
| Edge / Remote D1 Load Acceptance | **Not Run (Local Node/SQLite Only)** | Local Node/SQLite load fairness & restore timings below explicitly do **not** substitute for live Cloudflare Workers edge / remote D1 load tests. |
| Staging Acceptance | **Blocked (Approval Required)** | Remote staging still runs Phase 1 (`0020`). Migrations `0021`–`0026` and staging redeploy require explicit owner approval. |
| Production Readiness | **Not Ready** | See Phase 11 final release report (`docs/test-reports/phase-11.md`). |

## Scope Implemented
- **`workers/r4-2-gateway/src/core/control_plane_repo.mjs`**:
  - Upgraded `downloadTenantExport` to `schemaVersion: "2.0"` covering all domain tables across migrations `0001`–`0026` while preserving backward-compatible top-level fields, SHA-256 payload digest, zero secret leakage, and strict `Admin` vs `CEO` payroll redaction (`CEO` receives `{ redacted: true, reason: "Payroll data is restricted to Company Admin and HR." }`).
  - Added `GET /api/platform/monitoring` returning live D1 counters (`totalCompanies`, `tenantsByLifecycleState`, `activeSessions`, `pendingEmailOutbox`, `deadLetterEmailOutbox`, `pendingAgentDrafts`, `failedAgentRuns24h`, `dailyRequestsToday`, `freeTierDailyCap: 100000`, `freeTierUtilizationPct`, `d1WritesToday`, `d1ReadsToday`, `backupPolicy`, `timestamp`) with zero PII or secrets.
- **`workers/r4-2-gateway/src/core/permission_matrix.mjs`**: Registered `plat.monitoring` (`GET /api/platform/monitoring`, `PLATFORM_READ_ROLES`).
- **`workers/r4-2-gateway/tests/phase10_ops_load_restore.test.mjs`**: Added 3 automated exit-proof tests (10.1 load & fairness, 10.2 timed backup/restore across all 26 migrations, 10.3 Export v2.0 + 90-day lifecycle + GDPR erasure + monitoring RBAC).
- **Test maintenance fixes (minimal, non-weakening)**:
  - Fixed seeded `ai_agent_runs.created_at` / `completed_at` in `phase10_ops_load_restore.test.mjs` to `new Date().toISOString()` so `failedAgentRuns24h` reflects the last 24h window.
  - Updated `phase3_permission_matrix.test.mjs` platform route count from `21` to `22` to include `plat.monitoring` (verifying unauth `401`, tenant Admin `403`, RO `200`, Super `200`).
  - Restored line-number alignment in `workers/r4-2-gateway/tests/notification.test.mjs:144` (moved Phase 8 comment inline) so `scripts/tests/test_api_parity_inventory.py` passes without altering the frozen parity CSV.

## Exact Measured Results (Local Node/SQLite — NOT Cloudflare Edge)

### 10.1 Load & Per-Company Fairness
```json
{"mode":"LOCAL_NODE_SQLITE_NOT_CLOUDFLARE_EDGE","totalRequests":300,"totalMs":1213,"rps":247.3,"p50Ms":2.85,"p95Ms":10.51,"p99Ms":18.84,"counts":{"a200":1,"aShed":99,"b200":100,"c200":100,"health200":2}}
```
- Noisy Company A capped cleanly (`1` allowed from remaining headroom + `99` shed with `429`/`503`).
- Neighboring Companies B (`100/100`) and C (`100/100`) experienced **zero starvation**.
- Health endpoints stayed available (`2/2` `200 OK`).
- **Honest disclaimer:** Measured on local Node.js + in-process SQLite; does NOT represent live Cloudflare Workers edge throughput, global latency, or remote D1 contention.

### 10.2 Timed Backup & Restore Drill (All 26 Migrations, `0001`–`0026`)
```json
{"migrationsCount":26,"tablesBackedUp":121,"backupBytes":42588,"backupMs":4.63,"restoreMs":89.5,"totalRtoMs":94.13,"sha256Match":true,"integrityCheck":"ok","fkViolations":0}
```
- All `121` non-FTS tables backed up and replayed with `PRAGMA foreign_keys = OFF` during load, `PRAGMA foreign_keys = ON` after load, `PRAGMA integrity_check = "ok"`, `PRAGMA foreign_key_check = []`, and exact SHA-256 fingerprint match (`true`).
- *Note on remote D1:* As documented in `docs/test-reports/phase-0.md`, `wrangler d1 export --remote` rejects FTS5 virtual tables (`knowledge_chunks_fts`), so Cloudflare D1 Time Travel (`v3-prod`, 30-day retention) is the primary remote recovery mechanism.

### 10.3 Export v2.0, 90-Day Lifecycle, GDPR Self-Erasure & Monitoring RBAC
- Admin export (`POST /api/tenant-export/download`): `200`, `schemaVersion: "2.0"`, valid `payloadSha256`, `payroll.redacted === false` (`1` payslip), zero `BETA_CANARY` foreign rows, zero `secret-hash-` password hashes.
- CEO export: `200`, `payroll.redacted === true`, `payroll.payslips === undefined`, zero salary leakage (`15000` absent from payroll payload).
- Suspended subscription Admin export: `200` allowed; Employee export: `403` denied.
- 90-day lifecycle guard: `suspended -> deleted` rejected with `INVALID_LIFECYCLE_TRANSITION` (`409`); `suspended -> deletion_pending -> deleted` permitted.
- GDPR self-erasure (`POST /api/gdpr/me/erase`): `200`, sets `is_active = 0` and pseudonymizes email identifier.
- Monitoring (`GET /api/platform/monitoring`): unauth `401`, tenant Admin `403`, `PlatformSuperAdmin` `200` (`totalCompanies: 4`, `pendingAgentDrafts: 1`, `failedAgentRuns24h: 1`, `backupPolicy.d1TimeTravelRetentionDays: 30`), `PlatformSupportReadOnly` `200`.

## Verification Evidence
| Command | Result |
|---|---|
| `node --test workers/r4-2-gateway/tests/*.test.mjs workers/r4-2-gateway/tests/isolation/*.test.mjs` | **120 passed, 0 failed, 0 skipped** (`7.68s`) |
| `node --test workers/api/tests/*.test.mjs` | **12 passed, 0 failed, 0 skipped** |
| `python scripts/verify_d1_tenant_isolation.py` | **PASS** (`74` files, `0` errors) |
| `python scripts/verify_es_governance.py` | **PASS** (`0` errors) |
| `python scripts/verify_rev4_free_template.py` | **PASS** (`0` errors) |
| `.venv-remediation\Scripts\python.exe -m pytest scripts/tests -q` | **69 passed** (`3.54s`) |
| Frontend ESLint / Vitest / Build / `npm audit --omit=dev` | **0/0**, **18 files / 53 passed**, **PASS (`6.49s`)**, **0 vulns** |
| 11-spec real-`workerd` Playwright | **58 passed, 0 failed, 0 skipped** (`3.1m`) |
