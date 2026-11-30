# TaskTune Secret Scanner Evidence

**Scan date:** 2026-11-30 (UTC+02:00)  
**Target:** local `feat/production-remediation` worktree  
**Tool:** Gitleaks v8.30.1, official `ghcr.io/gitleaks/gitleaks` image pinned to `sha256:b109bc5f8f76a38196a3e413704fc5b9e3c32360bce4e4b603bd6f45b3721dbb`  
**Redaction:** enabled for scanner output and report generation; no secret values are recorded here.

## Scope and results

- `gitleaks git` scanned 258 commit patches across 263 commits reachable from the local remediation branch's base history: **12 matches**.
- `gitleaks dir` scanned **491 tracked or non-ignored files** from the current worktree, excluding ignored environments and build outputs: **4 matches**.
- The exact redacted scanner reports remain in the local temporary directory `%TEMP%\tasktune-gitleaks-20261130\` (`history.json` and `current.json`). The scanner command used the default Gitleaks rules, `--redact`, JSON reports, and `--exit-code=0` so review could assess every match without emitting secret values.

## Findings requiring owner review

1. **Possible exposed JWT signing key in public history.** Gitleaks matched `Jwt:SecretKey` in both `tasktune-backend/TaskTuneAPI/TaskTune.API/appsettings.json` and `appsettings.Development.json` at commit `3ad47d2f49087441d7a39f177b2c672b6248b01e` (2026-10-17). The value is a 64-character high-entropy string and does not have an obvious example/placeholder marker. It is absent from current appsettings. Static evidence cannot establish whether it was ever used to sign tokens in a deployed environment. Treat it as potentially exposed until the credential owner confirms it was synthetic and never deployed, or completes an explicitly approved rotation and invalidates affected tokens.
2. **Test-only key and token fixtures.** The four current-file matches are limited to agent and .NET test files; historical matches also include test fixtures. Some contain explicit test/example markers. Test-file location alone does not prove a value was never copied from a live credential, so the owner should confirm provenance without reproducing any values.
3. **Historical static token-like data.** Six additional generic matches are in the old `tasktune-backend/TaskTuneAPI/index.html` at the same historical commit. This file is not present in the current worktree. Review commit context and confirm these were demonstration data rather than credentials; scanner matches alone do not prove operational validity.

## Limits and next actions

- This is pattern-based secret detection, not provider-side credential validation. No secret values were printed, queried against providers, or sent to remote services.
- A repository owner must determine whether the historical JWT signing key or any fixture was ever deployed/reused. Do not mark credentials revoked or rotate them based on this scan alone.
- If the signing key was operational, obtain approval for rotation, token invalidation, and dependent-service updates; preserve the incident and revocation evidence.
- Review secret-manager access, least privilege, audit, key versioning, and synthetic backup/restore/rotation recovery separately. Those operational checks remain open.
