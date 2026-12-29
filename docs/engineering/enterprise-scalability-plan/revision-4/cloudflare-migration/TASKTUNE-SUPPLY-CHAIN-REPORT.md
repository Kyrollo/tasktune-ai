# TASKTUNE AI — SUPPLY-CHAIN AUDIT REPORT (PROJECT-SCOPED)

- **Date:** 2026-12-29
- **Isolated Audit Venv:** `E:\TaskTune\backups\audit-venv-20261229` (installed strictly from `tasktune-agents/requirements.txt` + `tasktune-agents/constraints.txt` + `pip-audit` + `pip>=26.3.1`)

## Audit Results
| Audit | Scope | Result | Exit Code |
|---|---|---|---|
| **License Audit (`scripts/check-licenses.py`)** | NuGet (`90`), npm (`396`), isolated project Python (`85`) | **0 violations** (`nuget=90, npm=396, python=85`) | `0` |
| **Python Vuln Audit (`scripts/check-python-vulns.py`)** | Isolated project Python (`85` packages via `pip-audit`) | **0 blocking**, `8` waived (`orjson==3.13.0` `PYSEC-2026-4403..4406`) | `0` |
| **npm Audit (`npm.cmd audit --json`)** | `tasktune-frontend` (`package-lock.json`) | **0 vulnerabilities** (`critical=0, high=0, moderate=0, low=0`) | `0` |
| **SBOM Generation (`scripts/generate-sboms.py`)** | Full repository (`616` source files) | `dotnet=112, frontend=396, python=84`, `source_snapshot_sha256=a009dd9c0df047c7...` | `0` |

## Resolution of Prior Host-Global AGPL Findings
- Prior global Python scan reported 3 `ultralytics` (`AGPL-3.0`) packages from the developer's host Python installation.
- Verified via grep across all repo manifests (`requirements*.txt`, `pyproject.toml`) AND isolated project venv installation: **`ultralytics` is NOT a project dependency** and is absent from all runtime artifacts (`python=85`, `violations=0`, `EXIT=0`).

## Active Formal Vulnerability Waivers (`scripts/vulnerability-waivers.json`)
- **Package:** `orjson==3.13.0` · **Advisories:** `PYSEC-2026-4403`, `PYSEC-2026-4404`, `PYSEC-2026-4405`, `PYSEC-2026-4406` · **Reason:** No upstream fix available (`require_no_upstream_fix=true`, auto-fails if fix ships) · **Scope:** Python agents only (not Cloudflare Workers) · **Expires / Review Date:** `2027-03-31`.
