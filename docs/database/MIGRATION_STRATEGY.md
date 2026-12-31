# TaskTune AI — Database Migration Strategy

- **Immutable History:** Migrations `0001`–`0026` are **SHA-256 frozen** and enforced by `scripts/tests/test_r4_migrations.py` and `workers/r4-2-gateway/migrations/manifest.json`. Never edit an already-applied migration file.
- **Additive Numbered Ordering:** Every schema change lands as a new numbered idempotent SQL file (`0027_...sql`, `0028_...sql`, ...) using `CREATE INDEX IF NOT EXISTS`, `CREATE TABLE IF NOT EXISTS`, `CREATE TRIGGER IF NOT EXISTS`, and `INSERT OR IGNORE`.

## 1. Change Lifecycle

1. **Author SQL migration** under `workers/r4-2-gateway/migrations/NNNN_descriptive_name.sql`.
2. **Register checksum** (raw-bytes SHA-256) in:
   - `scripts/tests/test_r4_migrations.py`
   - `workers/r4-2-gateway/migrations/manifest.json`
3. **Rehearse locally on disposable SQLite DB** (`0001` -> latest) via `pytest scripts/tests/test_r4_migrations.py` and `tests/query_plan_and_integrity.test.mjs`. Verify idempotency (re-running latest migration succeeds with zero side effects), `PRAGMA integrity_check === "ok"`, `PRAGMA foreign_key_check === []`, and `EXPLAIN QUERY PLAN`.
4. **Update `schema_migrations` row** at the end of every new migration so `GET /api/health/ready` reports the exact active version (`"0027"`).
5. **Remote Staging Deployment Gate:**
   - Verify active account via `npx.cmd wrangler whoami` (`776f0b633de4beac53f0148f457c14ec` ONLY).
   - Capture pre-migration D1 Time Travel bookmark (`wrangler d1 time-travel info tasktune-d1-eu-staging`).
   - Record baseline table row counts to gitignored `artifacts/`.
   - Execute `wrangler d1 execute tasktune-d1-eu-staging --remote --file <migration>.sql`.
   - Verify `schema_migrations`, indexes, triggers, and `PRAGMA integrity_check`.
6. **Rollback Procedure:** Restore D1 Time Travel bookmark (`wrangler d1 time-travel restore`) — never run destructive `DROP`/`DELETE` scripts on shared environments. See `docs/operations/BACKUP_AND_RECOVERY.md`.

## 2. Legacy SQL Server Safety Guard

- `tasktune-backend/Script Database/setup_database.sql` drops/recreates `TaskTuneAIDatabase` if executed. It is now guarded at line 1 with `RAISERROR(...)` + `SET NOEXEC ON; GO` and MUST NEVER be executed against developer or persistent databases.
- Automated `.NET` verification uses `--filter "FullyQualifiedName!~SqlServer"` whenever isolated SQL Server test containers are not configured.
