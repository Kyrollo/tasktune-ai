-- Preserve creator access without inventing ownership for pre-existing tasks.
CREATE TABLE IF NOT EXISTS task_creators (
  company_id INTEGER NOT NULL,
  task_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  PRIMARY KEY (company_id, task_id),
  FOREIGN KEY (company_id, task_id) REFERENCES tasks(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, user_id) REFERENCES users(company_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_task_creators_user ON task_creators(company_id, user_id);
