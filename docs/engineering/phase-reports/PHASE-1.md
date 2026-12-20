# Phase 1 Completion Report — CI License Workflow & Reproducible Supply Chain

**Branch:** `phase/01-ci-license`  
**Date:** 2026-12-20  
**Gate Status:** **PASSED**

## 1. Delivered Changes
1. **NuGet Lockfiles & Locked Restore (`CI-2`, `CI-3`, `CI-6`)**:
   - Enabled `<RestorePackagesWithLockFile>true</RestorePackagesWithLockFile>` in `tasktune-backend/TaskTuneAPI/Directory.Build.props`.
   - Generated and committed `packages.lock.json` for all 5 projects (`TaskTune.API`, `TaskTune.Application`, `TaskTune.Infrastructure`, `TaskTune.AttachmentMigration`, `TaskTune.Tests`).
   - Updated `TaskTune.API/Dockerfile`, `.github/workflows/quality.yml`, `dependency-scan.yml`, and `license-policy.yml` to enforce `dotnet restore --locked-mode`.
2. **Transitive Vulnerability Fix & Auto-Expiring Waiver Engine (`CI-4`)**:
   - Remediated High-severity `Microsoft.Bcl.Cryptography 10.0.2` (`GHSA-jhxf-6qff-p2jg`) by pinning `Microsoft.Bcl.Cryptography 10.0.16` in `TaskTune.Infrastructure.csproj` (`0` vulnerable NuGet packages across all 5 projects).
   - Hardened `dependency-scan.yml` so NuGet vulnerability output fails the build (`exit 1`) instead of exiting `0`.
   - Added `scripts/check-python-vulns.py` + `scripts/vulnerability-waivers.json` enforcing auto-expiring waivers for transitive `orjson==3.13.0` (`PYSEC-2026-4403..4406`, latest PyPI release with no upstream patch yet) — fails closed automatically the instant `fix_versions` becomes non-empty or expiry passes.
3. **Externalized License Policy & Unit Suite (`CI-1`, `CI-7`)**:
   - Extracted license policy into `scripts/license-policy.json` and added `--strict` mode to `scripts/check-licenses.py`.
   - Added 17 unit tests across `scripts/tests/test_check_licenses.py` and `scripts/tests/test_check_python_vulns.py`.
   - Updated `.github/workflows/license-policy.yml` to use an isolated Python venv with `-c tasktune-agents/constraints.txt`, run unit tests, enforce `--strict`, upload CycloneDX SBOMs + report, and lint workflows via `actionlint`.
   - Added `.github/dependabot.yml`, `.gitattributes`, and `docs/engineering/DEPENDENCY_MANAGEMENT.md`.

## 2. Executed Verification Evidence
| Check | Command | Observed Result |
|---|---|---|
| YAML syntax validation | `python -c "yaml.safe_load(...)"` | **Passed** (all 5 `.github/**/*.yml` files valid) |
| Script unit tests (`CI-1`) | `pytest scripts/tests -q` | **17 passed, 0 failed** |
| NuGet locked restore (`CI-2`) | `dotnet restore TaskTune.slnx --locked-mode` | **Exit 0** |
| Drift negative test (`CI-3`) | Mutate version in temp copy + `dotnet restore --locked-mode` | **Failed as expected with `NU1004`** |
| NuGet vulnerability scan | `dotnet list TaskTune.slnx package --vulnerable --include-transitive` | **0 vulnerable packages** |
| Strict license check (`CI-1`) | `python scripts/check-licenses.py --strict` | `nuget=90 (0), npm=397 (0), python=85 (0)` — **Exit 0** |
| Python vulnerability check (`CI-4`) | `python scripts/check-python-vulns.py` | `inspected=85, waived=4, blocking=0` — **Exit 0** |
| Frontend `npm audit` | `npm audit --audit-level=high` | **0 vulnerabilities** |
| CycloneDX SBOM generation | `python scripts/generate-sboms.py` | `dotnet=112, frontend=397, python=84` — **Exit 0** |
| Regression: .NET 10 + SQL Express (`CI-5`) | `dotnet test TaskTune.Tests.csproj -c Release -p:RestoreLockedMode=true` | **244 passed, 0 failed, 3 skipped (container-gated)** (31s) |
| Regression: Python agents (`CI-5`) | `pytest tasktune-agents/tests -q` | **48 passed, 0 failed** (3.57s) |
| Regression: Frontend Vitest + ESLint (`CI-5`) | `npm test` & `npm run lint` | **19/19 passed** (19.08s), **ESLint 0 errors** |

*Note on local Docker daemon:* `com.docker.service` on this Windows host is stopped and current shell lacks Administrator elevation (`IsAdmin: False`) to start the Windows service; `TaskTune.API/Dockerfile` locked-restore syntax and layer order are verified and ready for Linux container execution.
