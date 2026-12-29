-- ES-8 Prep: Knowledge Collections, Chunks (with EN/AR lexical fallback), and Tenant Quotas
-- Composite (company_id, id) FKs enforce tenant ownership at schema level.

CREATE TABLE IF NOT EXISTS knowledge_collections (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  max_chunks INTEGER NOT NULL DEFAULT 500 CHECK (max_chunks > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS knowledge_chunks (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  collection_id INTEGER NOT NULL,
  source_title TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ar', 'mixed')),
  content TEXT NOT NULL,
  vector_synced INTEGER NOT NULL DEFAULT 0 CHECK (vector_synced IN (0, 1)),
  created_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, collection_id) REFERENCES knowledge_collections (company_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_kchunks_tenant_coll ON knowledge_chunks (company_id, collection_id, id);

CREATE TABLE IF NOT EXISTS tenant_quotas (
  company_id INTEGER PRIMARY KEY,
  max_chunks INTEGER NOT NULL DEFAULT 500,
  max_daily_ai_calls INTEGER NOT NULL DEFAULT 200,
  max_daily_requests INTEGER NOT NULL DEFAULT 5000,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE
);

INSERT OR IGNORE INTO schema_migrations (version, name, checksum, applied_at) VALUES
  ('0004', '0004_knowledge_rag_and_quotas.sql', 'es8-es10-rag-quotas', '2026-12-21T13:55:00.000Z');
