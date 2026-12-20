# Dependency Management, Lockfiles & License Policy

## 1. Lockfile & Reproducibility Policy
- **.NET (`tasktune-backend/TaskTuneAPI/`)**:
  - `Directory.Build.props` enables `<RestorePackagesWithLockFile>true</RestorePackagesWithLockFile>`.
  - Every project commits `packages.lock.json` (`TaskTune.API`, `TaskTune.Application`, `TaskTune.Infrastructure`, `TaskTune.AttachmentMigration`, `TaskTune.Tests`).
  - CI workflows (`quality.yml`, `dependency-scan.yml`, `license-policy.yml`) and `TaskTune.API/Dockerfile` restore with `--locked-mode` (`NU1004` fails any unpinned drift).
  - **Refreshing NuGet lockfiles:**
    ```bash
    dotnet restore tasktune-backend/TaskTuneAPI/TaskTune.slnx --force-evaluate
    dotnet restore tasktune-backend/TaskTuneAPI/TaskTune.slnx --locked-mode
    ```
- **Frontend (`tasktune-frontend/`)**:
  - `package-lock.json` is committed and installed via `npm ci --ignore-scripts` in security/license gates.
- **Python Agents (`tasktune-agents/`)**:
  - `requirements.txt` defines floor versions; `constraints.txt` pins exact transitive versions (`pip install -r requirements.txt -c constraints.txt`).
  - **Refreshing Python constraints:**
    ```bash
    python -m venv .venv-pin && .venv-pin/bin/pip install -r tasktune-agents/requirements.txt
    .venv-pin/bin/pip freeze --exclude-editable > tasktune-agents/constraints.txt
    ```

## 2. License Enforcement
- Policy rules live in `scripts/license-policy.json` (denying `AGPL`, `GPL-2.0`, `GPL-3.0`, `SSPL`, `WTFPL` unless dual-licensed under `MIT`, `Apache-2.0`, `BSD`, or `MS-PL`).
- `python scripts/check-licenses.py --strict` inspects NuGet `project.assets.json` + `.nuspec`, npm `package-lock.json`, and installed Python distribution metadata inside an isolated venv.
- `scripts/generate-sboms.py` emits CycloneDX SBOMs (`docs/engineering/sbom-dotnet.cdx.json`, `sbom-frontend.cdx.json`, `sbom-python.cdx.json`).

## 3. Vulnerability Scanning & Waivers
- **NuGet**: `dotnet list ... package --vulnerable --include-transitive` fails CI on any vulnerable package (`Microsoft.Bcl.Cryptography` pinned to `10.0.16` to remediate `GHSA-jhxf-6qff-p2jg`).
- **npm**: `npm audit --audit-level=high` (`0` vulnerabilities).
- **Python**: `python scripts/check-python-vulns.py` wraps `pip-audit -f json` with `scripts/vulnerability-waivers.json`. Waivers are strictly time-bounded and **fail closed automatically** the instant an upstream `fix_versions` release is published on PyPI.
