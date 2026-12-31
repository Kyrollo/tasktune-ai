-- TaskTune AI — Phase 4 Additive Migration 0022: Task Reviews, Evaluations & Task Metadata Parity
-- Pure additive migration; zero edits to 0001-0021.
-- Preserves existing tasks.status CHECK ('Open', 'InProgress', 'Blocked', 'Done'):
--   code 3 ('Blocked') maps to 'In Review' in the frontend alongside tasks.review_status.

ALTER TABLE tasks ADD COLUMN review_status TEXT NOT NULL DEFAULT 'None'
  CHECK (review_status IN ('None', 'PendingReview', 'Approved', 'ReworkRequested'));
ALTER TABLE tasks ADD COLUMN start_date TEXT;
ALTER TABLE tasks ADD COLUMN submit_method TEXT;
ALTER TABLE tasks ADD COLUMN definition_of_done TEXT;

CREATE TABLE IF NOT EXISTS task_evaluations (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  task_id INTEGER NOT NULL,
  evaluated_user_id INTEGER NOT NULL,
  evaluator_id INTEGER NOT NULL,
  overall_score REAL NOT NULL CHECK (overall_score >= 0 AND overall_score <= 100),
  quality_score REAL NOT NULL CHECK (quality_score >= 0 AND quality_score <= 100),
  timeliness_score REAL NOT NULL CHECK (timeliness_score >= 0 AND timeliness_score <= 100),
  collaboration_score REAL NOT NULL CHECK (collaboration_score >= 0 AND collaboration_score <= 100),
  risk_level INTEGER NOT NULL DEFAULT 0 CHECK (risk_level >= 0 AND risk_level <= 5),
  decision TEXT CHECK (decision IS NULL OR decision IN ('Approved', 'ReworkRequested')),
  manual_feedback TEXT,
  ai_generated_feedback TEXT,
  status INTEGER NOT NULL DEFAULT 1,
  version INTEGER NOT NULL DEFAULT 1,
  submitted_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, task_id) REFERENCES tasks (company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, evaluated_user_id) REFERENCES users (company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, evaluator_id) REFERENCES users (company_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_task_evaluations_task
  ON task_evaluations (company_id, task_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_task_evaluations_evaluated
  ON task_evaluations (company_id, evaluated_user_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_task_evaluations_evaluator
  ON task_evaluations (company_id, evaluator_id, created_at DESC, id DESC);
