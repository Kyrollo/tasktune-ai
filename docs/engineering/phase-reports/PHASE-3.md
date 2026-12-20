# Phase 3 Completion Report — Infrastructure Security, Secrets & Backup/Restore

**Branch:** `phase/03-infra-security`  
**Date:** 2026-12-20  
**Gate Status:** **PASSED**

## 1. Delivered Changes
1. **Redis & Qdrant Authentication & Memory Safety (`SEC-1`, `SEC-2`, `SEC-4`)**:
   - Hardened `redis` in `docker-compose.prod.yml` with `--requirepass`, `--maxmemory-policy noeviction` (preventing silent LRU eviction of ThreatGuard and distributed rate-limit counters; `RedisDistributedRateLimitStore` verified to set atomic `PEXPIRE` and fail closed on error), and disabled `FLUSHALL`, `FLUSHDB`, `CONFIG`, `DEBUG`, and `KEYS`.
   - Enabled `QDRANT__SERVICE__API_KEY` on `qdrant` and wired `VectorStore__QdrantApiKey` on `api` (`KnowledgeVectorStore` verified via unit test to attach `api-key` header on upsert/search/delete).
2. **Docker `/run/secrets` & Fail-Closed Production Config Validator (`SEC-7`)**:
   - Added `builder.Configuration.AddKeyPerFile("/run/secrets", optional: true)` and `ProductionSecurityConfigValidator.Validate(...)` in `Program.cs` — refusing startup outside Development if `Redis:ConnectionString` lacks `password=`, `VectorStore:QdrantApiKey` is <32 bytes when Qdrant is active, or `Security:TrustedProxies` has no valid proxy IP.
3. **Persistent Shared `App_Data` Storage & Least-Privilege Hardening (`R10`)**:
   - Replaced ephemeral `tmpfs: /app/App_Data` on `api` with persistent named volume `api_appdata:/app/App_Data` so malware quarantine files and local private uploads survive container restarts and share storage on single-host deployments.
   - Added `cap_drop: [ALL]`, `no-new-privileges:true`, and `pids_limit` / `deploy.resources.limits.pids` across services.
4. **Backup & Restore Drill (`SEC-5`)**:
   - Extended `scripts/backup-and-restore-drill.ps1` with Qdrant snapshot HTTP API support (`api-key` authenticated) and `InstanceDefaultBackupPath` resolution so SQL Server service ACLs never block `-DisposableSelfTest`.

## 2. Executed Verification Evidence
| Check | Command | Observed Result |
|---|---|---|
| Infra security & compose topology (`SEC-1`, `SEC-2`) | `pytest scripts/tests/test_infra_security.py scripts/tests/test_compose_topology.py -v` | **8 passed, 0 failed** |
| Startup validator, `AddKeyPerFile`, Qdrant `api-key` (`SEC-3`, `SEC-7`) | `dotnet test --filter "InfrastructureSecurityStartupTests\|DistributedRateLimitMiddlewareTests\|FileAndRagLifecycleTests\|ClamAvMalwareScannerTests"` | **19 passed, 0 failed** (1 Docker-only ClamAV test skipped) |
| Live SQL Server + private blob DR drill (`SEC-5`) | `powershell -File scripts/backup-and-restore-drill.ps1 -SqlServer "localhost\SQLEXPRESS" -DisposableSelfTest ...` | **Passed in 1,629 ms**: `BACKUP WITH CHECKSUM` (`FC4FF793...`), `RESTORE VERIFYONLY`, isolated `RESTORE DATABASE`, canary `drill-ok-20261220_183934` verified, blob zip (`03110E4F...`) |
