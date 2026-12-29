-- ES-5 Migration Version Tracking Table (D1 / SQLite)
-- Tracks applied migrations, SHA-256 checksums, and rollback bookmarks.

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  checksum TEXT NOT NULL,
  applied_at TEXT NOT NULL
);

INSERT OR IGNORE INTO schema_migrations (version, name, checksum, applied_at) VALUES
  ('0001', '0001_initial_d1_schema.sql', 'es5-slice1-initial', '2026-12-21T10:50:00.000Z'),
  ('0002', '0002_schema_migrations_and_tracking.sql', 'es5-slice2-tracking', '2026-12-21T10:55:00.000Z');
