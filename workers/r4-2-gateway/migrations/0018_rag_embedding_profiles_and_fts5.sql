-- Revision 4 Phase R2 Additive Migration 0018:
-- Collection Embedding Profiles (provider, model, dimensions, version, chunking, index_version, region, reindexing_status)
-- + EU-Resident D1 FTS5 Lexical Search Virtual Table & Sync Triggers.
-- Note (RSK-25): On D1 export/restore, re-apply FTS5 DDL and run `INSERT INTO knowledge_chunks_fts(knowledge_chunks_fts) VALUES('rebuild')`.
-- Strictly additive. Zero manual BEGIN/COMMIT/ROLLBACK statements.

CREATE TABLE IF NOT EXISTS knowledge_collection_profiles (
  company_id INTEGER NOT NULL,
  collection_id INTEGER NOT NULL,
  embedding_provider_id TEXT,
  embedding_model TEXT,
  embedding_dimensions INTEGER CHECK (embedding_dimensions IS NULL OR embedding_dimensions > 0),
  embedding_version TEXT NOT NULL DEFAULT 'v1',
  chunking_config_json TEXT NOT NULL DEFAULT '{"strategy":"fixed_chars","chunkSize":800,"overlap":100}',
  index_version INTEGER NOT NULL DEFAULT 1 CHECK (index_version >= 1),
  region_tag TEXT NOT NULL DEFAULT 'eu',
  reindexing_status TEXT NOT NULL DEFAULT 'none' CHECK (reindexing_status IN ('none', 'ready', 'reindexing', 'stale')),
  vector_store TEXT NOT NULL DEFAULT 'disabled' CHECK (vector_store IN ('disabled', 'local_mock', 'eu_pgvector', 'eu_qdrant')),
  search_mode TEXT NOT NULL DEFAULT 'd1_fts5_lexical' CHECK (search_mode IN ('d1_fts5_lexical', 'hybrid_semantic_disabled')),
  last_reindexed_at TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, collection_id),
  FOREIGN KEY (company_id, collection_id) REFERENCES knowledge_collections (company_id, id) ON DELETE CASCADE
);

-- Backfill default lexical profile for any existing knowledge collections
INSERT OR IGNORE INTO knowledge_collection_profiles
  (company_id, collection_id, embedding_provider_id, embedding_model, embedding_dimensions, embedding_version, chunking_config_json, index_version, region_tag, reindexing_status, vector_store, search_mode, updated_at)
SELECT
  company_id,
  id,
  NULL,
  NULL,
  NULL,
  'v1',
  '{"strategy":"fixed_chars","chunkSize":800,"overlap":100}',
  1,
  'eu',
  'none',
  'disabled',
  'd1_fts5_lexical',
  updated_at
FROM knowledge_collections;

-- External-content FTS5 index over knowledge_chunks (avoids duplicating content bytes against 500MB D1 Free cap)
CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_chunks_fts USING fts5(
  source_title,
  content,
  company_id UNINDEXED,
  collection_id UNINDEXED,
  id UNINDEXED,
  content='knowledge_chunks',
  content_rowid='rowid',
  tokenize='unicode61 remove_diacritics 2'
);

CREATE TRIGGER IF NOT EXISTS trg_knowledge_chunks_fts_ai
AFTER INSERT ON knowledge_chunks BEGIN
  INSERT INTO knowledge_chunks_fts(rowid, source_title, content, company_id, collection_id, id)
  VALUES (new.rowid, new.source_title, new.content, new.company_id, new.collection_id, new.id);
END;

CREATE TRIGGER IF NOT EXISTS trg_knowledge_chunks_fts_ad
AFTER DELETE ON knowledge_chunks BEGIN
  INSERT INTO knowledge_chunks_fts(knowledge_chunks_fts, rowid, source_title, content, company_id, collection_id, id)
  VALUES ('delete', old.rowid, old.source_title, old.content, old.company_id, old.collection_id, old.id);
END;

CREATE TRIGGER IF NOT EXISTS trg_knowledge_chunks_fts_au
AFTER UPDATE ON knowledge_chunks BEGIN
  INSERT INTO knowledge_chunks_fts(knowledge_chunks_fts, rowid, source_title, content, company_id, collection_id, id)
  VALUES ('delete', old.rowid, old.source_title, old.content, old.company_id, old.collection_id, old.id);
  INSERT INTO knowledge_chunks_fts(rowid, source_title, content, company_id, collection_id, id)
  VALUES (new.rowid, new.source_title, new.content, new.company_id, new.collection_id, new.id);
END;

-- Initial idempotent FTS5 sync from any pre-existing knowledge_chunks rows
INSERT INTO knowledge_chunks_fts(knowledge_chunks_fts) VALUES ('rebuild');
