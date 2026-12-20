# TaskTune Secret Scanner Evidence & Redacted Disposition

**Scan date:** 2026-12-02 (UTC+02:00)  
**Target:** `E:\TaskTune\tasktune-ai-remediation` (`feat/production-remediation`, base `16613e4e17142dca3f0cd365e523c4f8e8ddaed6` + local remediation files)  
**Tool:** Gitleaks `v8.30.1`, official `ghcr.io/gitleaks/gitleaks` image pinned to `sha256:b109bc5f8f76a38196a3e413704fc5b9e3c32360bce4e4b603bd6f45b3721dbb`  
**Redaction:** `--redact` enabled; no secret values are recorded or transmitted.

## Scope and Results
- `gitleaks git` (`--log-opts=feat/production-remediation`, 260 commits, 16.44 MB): **12 matches** (historical + test fixtures).
- `gitleaks dir` (clean copy of tracked/non-ignored candidate files, 18.98 MB): **4 matches** (all 4 are synthetic test fixtures).
- Redacted JSON reports retained locally at `%TEMP%\tasktune-gitleaks-20261202\` (`current-clean.json` and `history-clean.json`).

---

## Finding-by-Finding Redacted Disposition

### A. Current Candidate Tree (`dir` scan — 4 / 4 matches)
| # | Rule | File | Line | Disposition | Rationale |
|---|---|---|---|---|---|
| 1 | `generic-api-key` | `tasktune-agents/tests/test_agents_endpoints_and_grounding.py` | 203 | `Synthetic test fixture (non-production)` | Test-only dummy provider key string used in mocked unit test; not a live credential. |
| 2 | `generic-api-key` | `tasktune-backend/TaskTuneAPI/TaskTune.Tests/AIConfigurationStoreTests.cs` | 147 | `Synthetic test fixture (non-production)` | Synthetic BYOK test string for encryption/masking regression; never used externally. |
| 3 | `generic-api-key` | `tasktune-backend/TaskTuneAPI/TaskTune.Tests/AIConfigurationStoreTests.cs` | 168 | `Synthetic test fixture (non-production)` | Synthetic BYOK test string for key rotation regression; never used externally. |
| 4 | `generic-api-key` | `tasktune-backend/TaskTuneAPI/TaskTune.Tests/BillingWebhookVerificationTests.cs` | 20 | `Synthetic test fixture (non-production)` | Synthetic HMAC test secret for webhook signature verification unit test. |

### B. Git History (`git` scan — 12 / 12 matches across 260 commits)
| # | Rule | File | Line | Commit | Date (UTC) | Disposition |
|---|---|---|---|---|---|---|
| 1 | `generic-api-key` | `tasktune-backend/TaskTuneAPI/TaskTune.Tests/BillingWebhookVerificationTests.cs` | 16 | `6079fce3e2e0` | 2026-11-30T10:10:59Z | `Synthetic test fixture` (same fixture as Current #4). |
| 2 | `generic-api-key` | `tasktune-agents/tests/test_agents_endpoints_and_grounding.py` | 203 | `e69605d7ed8b` | 2026-11-29T21:36:18Z | `Synthetic test fixture` (same fixture as Current #1). |
| 3 | `generic-api-key` | `tasktune-backend/TaskTuneAPI/TaskTune.Tests/AIConfigurationStoreTests.cs` | 147 | `2e2768c24cbc` | 2026-11-29T21:36:18Z | `Synthetic test fixture` (same fixture as Current #2). |
| 4 | `generic-api-key` | `tasktune-backend/TaskTuneAPI/TaskTune.Tests/AIConfigurationStoreTests.cs` | 168 | `2e2768c24cbc` | 2026-11-29T21:36:18Z | `Synthetic test fixture` (same fixture as Current #3). |
| 5 | `generic-api-key` | `tasktune-backend/TaskTuneAPI/TaskTune.API/appsettings.Development.json` | 6 | `3ad47d2f4908` | 2026-10-17T16:26:35Z | **`Open — Blocked by owner provenance`** (`JwtSettings:SecretKey` removed from current config; owner must confirm if ever deployed/reused before any approved rotation). |
| 6 | `generic-api-key` | `tasktune-backend/TaskTuneAPI/TaskTune.API/appsettings.json` | 6 | `3ad47d2f4908` | 2026-10-17T16:26:35Z | **`Open — Blocked by owner provenance`** (same historical `JwtSettings:SecretKey` removed from current config; awaiting owner determination). |
| 7 | `generic-api-key` | `tasktune-backend/TaskTuneAPI/index.html` | 630 | `3ad47d2f4908` | 2026-10-17T16:26:35Z | `Removed historical file (assess with owner)` — legacy demo HTML removed from current tree; confirm non-operational demo data. |
| 8 | `generic-api-key` | `tasktune-backend/TaskTuneAPI/index.html` | 631 | `3ad47d2f4908` | 2026-10-17T16:26:35Z | `Removed historical file (assess with owner)` — legacy demo HTML removed from current tree. |
| 9 | `generic-api-key` | `tasktune-backend/TaskTuneAPI/index.html` | 676 | `3ad47d2f4908` | 2026-10-17T16:26:35Z | `Removed historical file (assess with owner)` — legacy demo HTML removed from current tree. |
| 10 | `generic-api-key` | `tasktune-backend/TaskTuneAPI/index.html` | 681 | `3ad47d2f4908` | 2026-10-17T16:26:35Z | `Removed historical file (assess with owner)` — legacy demo HTML removed from current tree. |
| 11 | `generic-api-key` | `tasktune-backend/TaskTuneAPI/index.html` | 682 | `3ad47d2f4908` | 2026-10-17T16:26:35Z | `Removed historical file (assess with owner)` — legacy demo HTML removed from current tree. |
| 12 | `generic-api-key` | `tasktune-backend/TaskTuneAPI/index.html` | 704 | `3ad47d2f4908` | 2026-10-17T16:26:35Z | `Removed historical file (assess with owner)` — legacy demo HTML removed from current tree. |

## Policy & Next Actions
- No real credentials were printed, rotated, or invalidated during this audit.
- Historical `JwtSettings:SecretKey` provenance (`3ad47d2f4908`) remains **open** until the credential owner confirms whether it was synthetic/never deployed or authorizes a coordinated rotation and session invalidation.
