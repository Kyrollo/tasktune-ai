-- SettingsController persists personal preferences. The 0006 settings table is tenant-wide.
CREATE TABLE IF NOT EXISTS user_settings (
  company_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  settings_json TEXT NOT NULL CHECK (json_valid(settings_json) AND json_type(settings_json) = 'object'),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, user_id),
  FOREIGN KEY (company_id, user_id) REFERENCES users(company_id, id) ON DELETE CASCADE
);
