# CF-00 • Baseline freeze • PASS

2026-12-29. Local recovery and reproducibility only. Release remains blocked. The ADR and staged plan govern subsequent work. No product edits, staging, remote D1, Cloudflare resource operations, Git pushes, billing or infrastructure costs. Historical remote activity cannot be proven from Git alone.

## Snapshot

E:/TaskTune/tasktune-ai-remediation, branch feat/production-remediation, HEAD 12a7bd59d23bb4cd0776c7b1bc08ade47f60fd53, 21 commits ahead of the local tracking ref. No staged changes. 22 modified and 242 untracked paths, including the gateway. Tracked diff reviewed by file and change counts. Untracked paths inventoried and compared by hash. This does not replace code or legal review.

The [current inventory](../evidence/CF-00-inventory.csv) includes 629 tracked and 242 untracked files totalling 32,200,254 bytes. 35,078 ignored files account for 563,993,344 more bytes. Git stores 307 loose objects (1.01 MiB), 3,942 packed objects (20.12 MiB) and reported a zero-byte worktree refs warning. No LFS entries. [Integrity report](../evidence/CF-00-integrity.md) covers 13 frozen hashes, three later SQL files, 589 source records and 222 archive entries. No drift. No files removed.

The R4 action reflection test and route generator reproduced routes.csv byte-for-byte across 235 actions. There are 49 dispatch matches including 20 additions, 169 unmatched, 11 blocked authentication actions and 6 deferred. No new parity claims.

## Evidence and risks

| Local evidence | Result |
|---|---|
| Python 3.12.10 | Wave 2 disposable SQLite 79/79, migration regression 11/11, compile exit 0, combined pytest 129 passed including migration tests |
| .NET SDK 11.0.100-rc.1.26425.128 targeting net10.0 | Build 0 warnings and errors. 256 passed, 3 skipped for Redis, Qdrant and ClamAV. Local shared-memory SQL Express with disposable databases. |
| Node 24.19.0 | 34 Worker tests passed. V3.1 holdout 14 monolingual queries with recall@1 1, 16 OOD with no false positives, 0/2 cross-language hits. |
| npm 11.17.0 | Lint and build exit 0. 21 Vitest tests passed. |
| Miniflare 5.20261217.1, esbuild 0.28.2 | All 9 batches loaded locally. 30 sequential notification reads p50 5.78 ms and p95 8.03 ms. Vite preview with Chromium 3/3 passed. No live or authenticated journey claim. |
| Supply chain | No reported npm or NuGet vulnerabilities. Strict policy 90 NuGet, 396 npm, 85 Python, zero denied. 112 .NET SBOM entries still need reconciliation. pip-audit 2.10.1 exited 1 with four unique orjson 3.13.0 advisories PYSEC-2026-4403 through 4406. |
| Secret screening | Gitleaks 8.30.1 directory scan exited 1 with 259 generic matches including 200 dependency index matches. 26 matches in the 589 source entries. No values included. Do not publish the worktree. |

The exit criterion was reproducing the checkpoint, including failures. Counts overlap. See [commands](../evidence/CF-00-commands.md) and [risks](../MIGRATION-RISKS.md). Private inventory, exit codes and logs are in E:/TaskTune/backups/cf00-20261229-165124. Checkpoint backup remains in E:/TaskTune/backups/r46511-20261229-160901. Created this handoff and linked evidence, updated the continuation ledger. Next stage CF-01 may prepare a separate local candidate only. G1 approval is required before any remote repository operation that creates or writes source.
