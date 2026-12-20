# Phase 8.1 ? Baseline reconciliation and local verification

**Date:** 2026-12-20 (UTC timestamps in individual receipts; Africa/Cairo UTC+02:00)  
**Outcome:** Scoped Phase 8.1 verification passed; ready for owner review. **Production remains NO-GO.**  
**Branch / base HEAD:** `feat/production-remediation` / `1e718db91199ff5eecfdd74badb06b85156482af`  
**Candidate identity:** Uncommitted HEAD plus the approved test change and preserved pre-existing working-tree bytes; not a new commit.  
**Source snapshot:** `c8599eb24ceb36150f7c4b9f88e9c07ead19690ec61371e22d8bee3d742a3b9e` over 496 files using the existing raw-byte manifest algorithm.  
**Run ID:** `20261220T181037Z-1e718db`  
**Verified backup:** `E:\TaskTune\backups\phase8-1-20261220T181037Z`

## 1. Scope and actual changes

Only Phase 8.1 was executed. No commit, push, deployment, GitHub mutation, package installation/upgrade, application feature change, production credential access, real email or real payment occurred. No Phase 8.2 or later work was executed. The existing SQL-backed migration/restore tests were run as part of the approved local suite; these do not constitute the separate production-version/off-host DR phase.

The sole test-code change replaces a successful early return in `TaskTune.Tests/WorkforceSqlMigrationIntegrationTests.cs` with an explicit prerequisite assertion. If both supported SQL connection variables are absent, the test now fails before constructing/opening a SQL connection. The existing fallback variable and migration assertions remain intact. See [source-change.diff](source-change.diff).

Updated current evidence pointers in `FINAL_RELEASE_EVIDENCE.md`, `FINAL_TEST_RESULTS.md`, `FINAL_RELEASE_GATE_MATRIX.md`, `candidate-source-manifest.json` and `artifacts/candidate-test-evidence.json`. Historical report bodies and raw artifacts remain intact; the previous sidecar is preserved [here](historical-candidate-test-evidence.json) and in the verified backup. The approved roadmap was not edited.

## 2. Preservation and backup

Nine existing files were backed up byte-for-byte before editing. The baseline includes tracked-file hashes, original staged/unstaged diffs and tracked/untracked inventories. No existing work was staged or discarded.

| Protected file | Before and after SHA-256 |
|---|---|
| `docs/security/endpoint-authorization-matrix.csv` | `a01df428a953b17490bd2d2714c536951409f5890bb6f10fa481c55b5b290119` |
| `tasktune-agents/agent1_chatbot/nodes.py` | `35b82d5876c4b466cf7e617b11849fd05b456cf67061ff304db38eac63db85ed` |

Hashes were checked around command stages and during final verification. The first file retains the user's BOM removal; the second retains its original CRLF bytes. Neither was regenerated or normalized. The source fingerprint before and after tests is identical. See [baseline-inventory.json](baseline-inventory.json), [validation-summary.json](validation-summary.json) and [final-integrity.json](final-integrity.json).

## 3. Manifest discrepancy: resolved as line-ending drift

The old manifest recorded `1c7ab6971650f19e46f5841555387874c13edf565529ca70df2f6cbd3fcb7b7b` for `Wave2SaaSAndSecurityTests.cs`. That hash exactly matches the current HEAD content converted to CRLF. Current HEAD/worktree LF bytes hash to `f7aa052975fb17c171552c56a992f21afe42012b089c19d8f0495cf926e18b17`.

Therefore the discrepancy is **raw-byte line-ending drift, not stale functional test logic**. History confirms the Phase 7 assertion update to 14 tracked migrations/upgrade through 024, but the manifest hash already corresponds to that updated content under CRLF. The time/mechanism of normalization cannot be established from the manifest alone. No change was made to this test file. This finding refines R02 in the approved roadmap; the roadmap is retained as the original assessment.

The regenerated manifest records actual working-tree bytes, including the approved Workforce test change. No SBOM generation or dependency scan was performed. See [manifest-reconciliation.json](manifest-reconciliation.json) and [source-manifest-before-tests.json](source-manifest-before-tests.json). A future Git normalization/commit must receive a new fingerprint and applicable validation; this raw-byte snapshot is not an attestation of a future commit.

## 4. Executed results

| Check | Result | Evidence |
|---|---|---|
| Locked restore from existing package cache | Exit 0; no network package source, lockfile changes or package upgrade | [Receipt](dotnet-restore.receipt.json), [log](dotnet-restore.log) |
| Release build targeting net10.0 | Exit 0; 0 errors, 1 CS0618 warning in unchanged `TenantQueryFilterMetadataTests.cs:86` | [Receipt](dotnet-build.receipt.json), [log](dotnet-build.log) |
| Missing-SQL prerequisite | Exactly 1 test failed with the expected assertion; exit 1 expected | [TRX](workforce-missing-sql.trx), [receipt](workforce-missing-sql.receipt.json) |
| Workforce test with disposable SQL | 1 passed, exit 0 | [TRX](workforce-positive.trx), [receipt](workforce-positive.receipt.json) |
| Full backend | 259 total: **256 passed, 0 failed, 3 skipped**, exit 0 | [TRX](backend.trx), [receipt](backend.receipt.json) |
| Python syntax | Exit 0 | [Receipt](python-compile.receipt.json) |
| Agent pytest | **48 passed, 0 failures/errors/skips**, exit 0 | [JUnit](agents.xml), [receipt](agents.receipt.json) |
| Script pytest, initial attempt | 25 assertions passed in XML, but **process exited 1** during pytest temporary-directory cleanup; not accepted as a passing run | [Log](scripts.log), [receipt](scripts.receipt.json) |
| Script pytest, isolated-temp retry | **25 passed, 0 failures/errors/skips**, exit 0 | [JUnit](scripts-retry.xml), [receipt](scripts-retry.receipt.json) |
| Frontend ESLint | Exit 0 | [Log](eslint.log), [receipt](eslint.receipt.json) |
| Frontend Vitest | **20 passed, 0 failed/pending**, exit 0 | [JSON](vitest.json), [receipt](vitest.receipt.json) |
| Frontend Vite production build | Exit 0 | [Log](vite-build.log), [receipt](vite-build.receipt.json) |
| Route metadata reconciliation | **235 current API actions exactly match protected endpoint CSV and runtime-inventory keys** | [Reconciliation](route-reconciliation.json) |
| SQL fixture cleanup | Database-name inventories identical before tests, after negative test, and after full suite | [Before](sql-before.log), [after negative](sql-after-negative.log), [after full](sql-after.log) |

Focused prerequisite tests are additional diagnostic executions; do not add them to the full-suite total. The intentional negative-test failure is separate from the zero-failure full suite.

The initial script run encountered `PermissionError: [WinError 5] Access is denied` on the shared `pytest-current` temporary path. The retry used a verified new directory inside the phase backup root via `--basetemp`; no application/configuration change or shared-directory deletion was needed. Both attempts remain recorded. XML alone was not used to override the failing process exit status.

### Explicitly deferred backend cases

- `ClamAvMalwareScannerTests.RealClamAvContainer_DetectsAndQuarantinesEicar_AndPassesCleanFile`
- `RedisDistributedRateLimitIntegrationTests.SeparateStoreInstancesShareCounterAndLimitStateThroughRedis`
- `QdrantVectorLifecycleTests.Qdrant_EnforcesTenantFiltering_AclChanges_AndDeletionPropagation`

Their enabling environment variables were intentionally absent. These are not passing tests and remain assigned to Phase 8.4. No Docker daemon startup or container deployment occurred. Script tests render Compose with synthetic settings; they do not establish running-container behavior. TRX individual `NotExecuted` outcomes, rather than its misleading zero `notExecuted` counter, supply the skip count.

### Route coverage limits

The runtime CSV contains 53 positive-and-negative rows, 172 positive-only rows and 10 negative-only rows: 225 positive links and 63 negative links. Metadata reconciliation establishes inventory consistency, not complete role/tenant testing. Some mappings reference historical Playwright or deferred container tests. Neither CSV was rewritten.

## 5. Actual toolchain and test isolation

| Component | Observed version / configuration |
|---|---|
| .NET SDK | `11.0.100-rc.1.26425.128`; only installed SDK listed |
| Backend target/test runtime | `net10.0`; installed Microsoft.NETCore.App `10.0.12`; TRX run targets .NETCoreApp v10.0 |
| Python | `3.12.10`, existing `.venv-remediation` |
| pytest | `9.2.0` |
| Node / npm | `v24.19.0` / `11.17.0` |
| Compose CLI | `v5.8.1`; configuration rendering only |
| SQL | Local `WarMachine\SQLEXPRESS`, Express Edition, `17.0.1000.7` (SQL Server 2025) |

These local results are not CI toolchain parity evidence: CI requests SDK 10.0.x, Node 22 and SQL Server 2022. No SDK, Node or SQL installation/configuration was changed to match CI. Exact local versions are retained in version logs and receipts. The existing compiler-obsolescence warning was not fixed outside this phase's scope.

Child processes received an OS/tool-path environment allowlist, not inherited application/provider credentials. `PYTHON_DOTENV_DISABLED=1` prevents agent `.env` loading; root/frontend active `.env` variants were checked for presence and absent. Tracing was disabled. SQL variables were supplied only to positive database runs, using local Windows integrated authentication and test connections to `master`; fixtures switch to generated database names. No production credential values were read or copied.

SQL Express is a shared local development instance, not a newly provisioned disposable server. Inspection established that SQL fixture writes, migrations, restores and cleanup target uniquely named disposable test databases; existing application databases were not targeted. Database-name inventory equality confirms no leftover test database, not a full data-integrity audit of existing databases. The negative prerequisite assertion precedes connection construction; unchanged inventory independently confirms no new fixture database.

Restore used `--locked-mode --source <empty-local-feed> -p:NuGetAudit=false`, resolving existing cached packages. This avoids package downloads and intentionally does not renew vulnerability evidence. Test runs used `--no-build --no-restore` after the successful build.

## 6. Evidence lineage and remaining gates

- Historical backend artifact: 247/247; Phase 7 artifact: 256 passed/3 skipped. Both remain unchanged and retain their original scope.
- Historical Python XML is dated 2026-12-02. The new XML supplies current 48-test evidence.
- Historical Vitest JSON remains 19 tests. The new JSON supplies actual 20-test evidence.
- Historical Playwright JSON records six successes, but the old sidecar's hashes for Playwright JSON and journey evidence no longer matched their files. The previous sidecar is preserved, and current hashes/classification are recorded in [historical-evidence-reconciliation.json](historical-evidence-reconciliation.json).
- Playwright was **not rerun**. No current-candidate E2E pass is claimed. Prior 6/6 results remain historical.
- Dependency/license scans, SBOM regeneration, official payment sandboxes, external SMTP, live providers, container runtime, ZAP, load tests and production/off-host recovery were **not run** in Phase 8.1.
- Old final-gate documents use a different 0?12 phase taxonomy. Their old Phase 8 means payroll; it is not this remediation Phase 8.1.

## 7. Acceptance and rollback

The scoped gate is satisfied: expected missing-SQL failure, positive SQL pass, all required non-container local checks pass, actual counts and exits are retained, source bytes are stable across testing, inventory mappings agree, protected files are unchanged, and every remaining external/deferred result is labeled. Human acceptance of this completion report remains pending; production is still NO-GO.

Rollback can restore only the approved Workforce test and five evidence/documentation files from verified backups after checking for intervening user edits. Do not use broad reset/clean/checkout commands. Keep raw failed/successful run evidence. The two protected files and approved roadmap must remain untouched. No test databases remain according to the post-run inventory; do not delete existing databases or shared temporary directories.

[Artifact index](artifact-index.json) hashes the retained evidence and current report/manifest/sidecar files, excluding itself. [Final integrity verification](final-integrity.json) records the allowed file delta and preservation checks.

**Stop:** Phase 8.1 executed only. No Phase 8.2 or later action is authorized or started.
