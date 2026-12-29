-- CF-04 P0 Additive Migration 0011: Task Progress & AI Artifact Storage
-- Strictly additive. Zero edits to frozen migrations 0001-0009 or CF-03 migration 0010.
-- Zero manual BEGIN/COMMIT/ROLLBACK statements (D1 Worker binding safe).

-- 1. Task progress submissions (TasksController.cs GetProgress / SubmitProgress)
CREATE TABLE IF NOT EXISTS task_progress_updates (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  task_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  completion_percentage INTEGER NOT NULL CHECK (completion_percentage BETWEEN 0 AND 100),
  notes TEXT NOT NULL DEFAULT '',
  blockers TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, task_id) REFERENCES tasks (company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, user_id) REFERENCES users (company_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_task_progress_lookup
  ON task_progress_updates (company_id, task_id, created_at DESC, id DESC);

-- 2. Task AI artifacts (guidance: type=1, progress analysis: type=2; matches AIActionsLogs)
CREATE TABLE IF NOT EXISTS task_ai_artifacts (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  task_id INTEGER NOT NULL,
  artifact_type INTEGER NOT NULL CHECK (artifact_type IN (1, 2)),
  payload_json TEXT NOT NULL,
  model_version TEXT NOT NULL DEFAULT 'user_edited',
  created_by_user_id INTEGER,
  created_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, task_id) REFERENCES tasks (company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, created_by_user_id) REFERENCES users (company_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_task_ai_artifacts_latest
  ON task_ai_artifacts (company_id, task_id, artifact_type, created_at DESC, id DESC);
