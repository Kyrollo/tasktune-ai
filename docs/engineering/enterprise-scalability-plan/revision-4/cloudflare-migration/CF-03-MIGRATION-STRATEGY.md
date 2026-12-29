# CF-03 — Migration Strategy

## Rules enforced

1. **Frozen migrations `0001`–`0009`:** Byte-for-byte unchanged (`16/16` frozen hashes match, `drift=0`).
2. **Additive only:** Schema additions live in `workers/r4-2-gateway/migrations/0010_core_domain_parity.sql` using `CREATE TABLE IF NOT EXISTS` and `CREATE INDEX IF NOT EXISTS` (idempotent on repeat apply).
3. **Tracking table convention:** `schema_migrations` has columns `(version, name, checksum, applied_at)`. Migrations `0005`–`0010` do **not** insert tracking rows inside SQL; the migration runner writes SHA-256 checksums transactionally.
4. **Canonical location note:** `0001`–`0004` remain in `workers/api/migrations/`; `0005`–`0010` live in `workers/r4-2-gateway/migrations/`. Unifying into one canonical directory is deferred until the promotion commit so historical hashes remain untouched.
5. **Known pytest gate drift:** `scripts/tests/test_r4_migrations.py:19-20` strictly asserts `range(1, 10)` and exact equality against `workers/*/migrations/*.sql`, so adding `0010` causes `test_frozen_assets` to flag the new file until the manifest/test is intentionally promoted at merge time.
6. **Zero manual transaction control:** No `BEGIN`, `COMMIT`, `ROLLBACK`, or `SAVEPOINT` in `0010_core_domain_parity.sql` or Worker bindings.
7. **Local-only execution:** Every Wrangler D1 call used `--local --persist-to <fresh-temp-dir>`, and temp dirs were deleted immediately after verification. Zero `--remote` calls.
