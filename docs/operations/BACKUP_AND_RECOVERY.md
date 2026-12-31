# TaskTune AI — Backup, Restore & Disaster Recovery

- **Authoritative Staging Database:** Cloudflare EU D1 `tasktune-d1-eu-staging` (`f689dc34-5b7f-4692-a01e-c17ae0508de9`, migrations `0001`–`0027`)
- **Legacy Local Database Warning:** `localhost\SQLEXPRESS` `TaskTuneAIDatabase` was previously overwritten by a legacy script (`2026-12-31 14:13:29`). An unverified backup exists from `2026-10-17`. **Never run `setup_database.sql` (now guarded with `RAISERROR` + `SET NOEXEC ON`) and never perform a blind restore.**

## 1. Recovery Objectives & Backup Layers

| Layer | Mechanism | Retention | Known Constraints |
|---|---|---|---|
| **Primary (Remote D1)** | Cloudflare D1 Time Travel (point-in-time bookmark) | `30` days (Paid) / `7` days (Free) | Fast rollback to pre-migration bookmark (`wrangler d1 time-travel restore`) |
| **Secondary (Logical)** | `wrangler d1 export --remote` | Stored offline (encrypted, gitignored) | **Skips FTS5 virtual table `knowledge_chunks_fts`** — must run FTS5 rebuild after restore! |
| **Local SQLite Drill** | Automated `0001`–`0027` snapshot/restore test | Every CI/release verification | Verified via `phase8_ops_dlq_backup.test.mjs` & `phase10_ops_load_restore.test.mjs` |

## 2. Pre-Migration Recovery Point Procedure (Mandatory Before Any Remote Migration)

1. Verify active Cloudflare account (`npx.cmd wrangler whoami` -> MUST be `776f0b633de4beac53f0148f457c14ec`).
2. Record current D1 Time Travel bookmark:
   ```powershell
   npx.cmd wrangler d1 time-travel info tasktune-d1-eu-staging --config workers/r4-2-gateway/wrangler.staging.toml
   ```
3. Capture baseline table row counts (`companies`, `users`, `projects`, `tasks`, `audit_logs`, `schema_migrations`) to gitignored `artifacts/staging-deploy-<date>/`.
4. Test migration SQL against a disposable local SQLite copy seeded with `0001`–`0026` first.
5. Apply additive migration SQL (`0027_enterprise_indexes_and_integrity.sql`).
6. Confirm `schema_migrations` contains `'0027'`, `PRAGMA integrity_check` returns `ok`, and all `18` triggers / `113` indexes exist.

## 3. Rollback & FTS5 Rebuild Procedure

If a remote migration or corruption event requires rollback:
1. Set `PLATFORM_READ_ONLY="true"` to halt mutations.
2. Restore D1 to the saved Time Travel bookmark:
   ```powershell
   npx.cmd wrangler d1 time-travel restore tasktune-d1-eu-staging --bookmark=<SAVED_BOOKMARK> --config workers/r4-2-gateway/wrangler.staging.toml
   ```
3. If restoring from a logical SQL export (`wrangler d1 export`), rebuild the FTS5 virtual index immediately after import:
   ```sql
   INSERT INTO knowledge_chunks_fts(knowledge_chunks_fts) VALUES('rebuild');
   ```
4. Verify:
   - `PRAGMA integrity_check;` -> `ok`
   - `PRAGMA foreign_key_check;` -> `0` rows
   - `SELECT COUNT(*) FROM companies;` matches pre-incident snapshot
   - `GET /api/health/ready` returns `200 ready`
5. Re-enable normal traffic (`PLATFORM_READ_ONLY="false"`).

## 4. Verified Local Restore Drill Evidence

- `workers/r4-2-gateway/tests/phase8_ops_dlq_backup.test.mjs` creates a disposable `0001`–`0027` database seeded across multiple tenants, exports/snapshots the SQLite bytes, restores into a brand-new database, drops and rebuilds `knowledge_chunks_fts`, runs `PRAGMA integrity_check` (`ok`), and verifies exact SHA-256 / tenant-row parity.
- Prior drills (`phase10_ops_load_restore.test.mjs`, R7 `0001`–`0019` drill) continue passing (`133/133` -> `135/135` after Phase 8).
