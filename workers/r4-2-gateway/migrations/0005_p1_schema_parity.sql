-- TaskTune R4-6.3 Migration 0005: P1 Schema Parity (additive, lossless)
-- Scope ONLY: companies(settings_json, ai_suspended),
--             projects(description, manager_id, start_date, end_date),
--             subtasks(status 0/1/2, description) keeping is_completed synchronized.
-- Zero modifications to migrations 0001-0004. Zero Wave 2 tables.

ALTER TABLE companies ADD COLUMN settings_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE companies ADD COLUMN ai_suspended INTEGER NOT NULL DEFAULT 0 CHECK (ai_suspended IN (0, 1));

ALTER TABLE projects ADD COLUMN description TEXT;
ALTER TABLE projects ADD COLUMN manager_id INTEGER;
ALTER TABLE projects ADD COLUMN start_date TEXT;
ALTER TABLE projects ADD COLUMN end_date TEXT;

ALTER TABLE subtasks ADD COLUMN status INTEGER NOT NULL DEFAULT 0 CHECK (status IN (0, 1, 2));
ALTER TABLE subtasks ADD COLUMN description TEXT;
UPDATE subtasks SET status = CASE WHEN is_completed = 1 THEN 2 ELSE 0 END WHERE status = 0;
