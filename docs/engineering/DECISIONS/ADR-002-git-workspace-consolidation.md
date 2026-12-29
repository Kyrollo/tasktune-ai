# ADR-002 — Standalone Git Repository & Single-Backup Workspace Consolidation

- **Status:** `ACCEPTED & EXECUTED` (2026-12-30, Decision D1)
- **Context:** `E:\TaskTune\tasktune-ai-remediation` was previously a linked Git worktree pointing to `E:\TaskTune\tasktune-ai\.git\worktrees\tasktune-ai-remediation`. The workspace also accumulated 18 historical backup folders, duplicate root planning directories, and a root-level copy of the Master Charter outside `docs/`. Deleting `tasktune-ai` directly would have destroyed the canonical repository's Git store.
- **Decision:**
  1. Preserve all 4 unique ignored paths from `tasktune-ai` (`tasktune-agents/.env`, `App_Data/*`, `Properties/launchSettings.json`, `.serena/*`) inside `tasktune-ai-remediation` (confirmed gitignored; zero secret values logged).
  2. Create a single complete backup (`E:\TaskTune\backups\TaskTune-LATEST\`) containing `git bundle --all`, working-tree overlay (356 files), external charter, SHA-256 manifest (362 entries), and metadata, and verify it via isolated clone + fresh `npm ci` + fresh Python venv + all local test suites.
  3. Convert `tasktune-ai-remediation` into a standalone Git repository by cloning a bare Git store from the verified bundle, configuring `core.bare=false`, restoring all 12 local branches + tag `v1.0.0` + `origin` remote + `info/exclude`, swapping `.git`, and rebuilding the index via `git read-tree HEAD` (zero working-tree overwrites).
  4. Verify `git fsck --full`, single worktree entry, RC `279/279` byte match, and post-cleanup test suites before deleting `tasktune-ai` and 17 redundant backup folders plus regenerable caches and superseded root docs (32 explicit paths total, `1,052.62 MB` freed).
  5. Keep `feat/production-remediation` untouched at `12a7bd59d23bb4cd0776c7b1bc08ade47f60fd53` and execute SaaS v1 work on `feat/saas-v1` (with local baseline tag `rc-freeze-20261229-local`).
- **Consequences:** Single maintainable repository, single restorable backup, zero lost commits/branches/user files, and clean separation between RC freeze history and SaaS v1 implementation.
