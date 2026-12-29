-- One bounded counter per tenant. The gateway increments and resets it atomically.
CREATE TABLE IF NOT EXISTS daily_request_usage (
  company_id INTEGER PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  usage_day TEXT NOT NULL,
  requests INTEGER NOT NULL CHECK (requests >= 1)
);
