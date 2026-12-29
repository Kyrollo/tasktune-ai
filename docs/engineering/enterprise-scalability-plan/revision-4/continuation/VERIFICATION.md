# Local verification • R4-6.5.11

Run from tasktune-ai-remediation using Python 3.12.10, the existing .venv-remediation environment, Node 24.19.0 and the local .NET SDK 11.0.100-rc.1.26425.128 targeting net10.0. Package installs and remote releases were not used to establish runtime parity. Test totals overlap. Do not add them together.

| Command or check | Observed result |
|---|---|
| python -B scripts/verify_r4_wave2.py | 79/79 passed. The original Antigravity script separately passed 79/79. The portable copy reads the real 0006 file and fails on an unexpected total. Both temporary directories removed. |
| .venv-remediation/Scripts/python.exe -m pytest scripts/tests/test_r4_migrations.py -q | 11 passed. Includes 35 application tables and 33 explicit indexes at 0006, repeat, conflicting entry, partial upgrade, populated upgrades and simulated rollback. |
| .venv-remediation/Scripts/python.exe -m compileall -q tasktune-agents | Exit 0 |
| .venv-remediation/Scripts/python.exe -m pytest scripts/tests tasktune-agents/tests -q --tb=short | 129 passed including migration checks |
| dotnet build tasktune-backend/TaskTuneAPI/TaskTune.slnx -c Release --no-restore | Passed, 0 errors, 0 warnings on final build |
| dotnet test tasktune-backend/TaskTuneAPI/TaskTune.Tests/TaskTune.Tests.csproj -c Release --no-build | 256 passed, 0 failed, 3 skipped. SQL Express local shared memory and disposable GUID databases. |
| node --test "workers/*/tests/*.test.mjs" | 34 passed, 0 failed or skipped |
| npm.cmd run lint, npm.cmd test, npm.cmd run build from tasktune-frontend | Lint and build exit 0, 21 tests across eight files passed |
| node scripts/verify_r4_local.cjs --browser | Nine raw migration batches, FK check, notification lifecycle, stale role rejection, organization writes and three Chromium cases passed. |
| git diff --check | Exit 0 for tracked diff. Untracked paths require separate review. |

## Reproduction and interpretation

For the SQL Server suite first verify local SQLEXPRESS with sqlcmd using the lpc protocol and integrated authentication. Check that CONNECTIONPROPERTY('net_transport') returns Shared memory. Set TASKTUNE_SQLSERVER_TEST_CONNECTION in the test process only to this disposable local target with a fresh database name. The fixtures create their own isolated databases. Never use a shared application database. SQL unset produced 28 failures. The first isolated run exposed two leave fixtures whose balances used the wrong calendar year. Both passed after aligning the working dates and balance year. Three service tests skipped for Redis, Qdrant and ClamAV. Docker was unavailable.

Generate the coverage comparison with the same dotnet test command plus --filter FullyQualifiedName~EmitsRouteAndAuthorizationMetadataInventoryForEveryApiAction --logger "console;verbosity=detailed" and pipe its output to python scripts/r4_route_inventory.py. The test passed and the comparison verified the frozen CSV. Dispatch classifications come from a manually reviewed route map. Regenerate it after route changes.

For local runtime verification set NODE_PATH to the Wrangler toolchain node_modules containing miniflare 5.20261217.1 and esbuild 0.28.2. Build the frontend first. The script uses loopback, an ephemeral signing key, isolated D1 and blocked outbound Worker requests. Playwright checked SPA security headers in Vite, anonymous rendering, and gateway health. The n=30 sequential notification sample recorded p50 5.49 ms and p95 7.86 ms on this host. There is no pre-change comparison or production latency claim.

Frozen retrieval results show V1 recall@1 0.56 and OOD false-positive rate 25%. V3.1 holdout V2 scored recall@1 1.0 over 14 monolingual queries, zero false positives over 16 OOD cases, and zero hits over two cross-language queries. See rag-results.jsonl for outputs. No paid inference or live LLM evaluation ran.

## Supply chain and CI

- npm 11.17.0, npm.cmd audit --json. Initial one high and one moderate. npm.cmd update axios es-toolkit --ignore-scripts --no-fund updated axios 1.21.1 to 1.23.0 and es-toolkit 1.45.0 to 1.54.0. Rescan reported zero vulnerabilities.
- dotnet list tasktune-backend/TaskTuneAPI/TaskTune.slnx package --vulnerable --include-transitive --no-restore reported no vulnerable packages for all five projects against NuGet.org.
- Python pip-audit 2.10.1, python -m pip_audit --progress-spinner off, reported eight rows for four unique advisories on orjson 3.13.0 (PYSEC-2026-4403 through PYSEC-2026-4406). No fix version or severity in output. pip index versions orjson showed 3.13.0 as latest. Required by langsmith and langgraph-sdk. No risk acceptance or suppression. pip check passed.
- python scripts/check-licenses.py --strict with the remediation interpreter passed the configured policy for 90 NuGet, 396 npm and 85 Python entries. This is a policy scan. Resolve the difference between 90 NuGet license records and 112 inventory entries before sign-off.
- scripts/generate-sboms.py ran with OUTPUT redirected to this folder to preserve earlier release evidence. CycloneDX 1.5 inventories contain 112 .NET, 396 frontend and 84 Python entries. Python uses installed packages excluding pip. The source manifest excludes docs and ignored files. It describes the working tree, not a clean checkout.
- gh api read of main branch protection returned three required checks for backend, frontend and Python, with zero required approving reviews. The repo policy specifies one. gh run list --commit for local HEAD returned no runs. The new Worker workflow job has no remote execution evidence. No GitHub settings changed.

Retain the private local evidence logs with the recovery archive. Do not publish raw diagnostic logs or local environment state.
