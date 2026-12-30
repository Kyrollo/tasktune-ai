-- Revision 4 Phase R1 Additive Migration 0016:
-- Provider-Agnostic AI Registry, 9 Independent Capabilities, Tenant Policy,
-- Workspace + Personal BYOK Credential Vault, Explicit User Preferences & Capability Bindings.
-- Strictly additive. Zero edits to frozen migrations 0001-0015.
-- Zero manual BEGIN/COMMIT/ROLLBACK statements (D1 Worker binding safe).

CREATE TABLE IF NOT EXISTS ai_provider_catalog (
  provider_id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  protocol TEXT NOT NULL CHECK (protocol IN ('openai_compat', 'anthropic_native', 'gemini_native', 'cohere_native', 'local_fake')),
  default_base_url TEXT,
  default_region TEXT NOT NULL DEFAULT 'global',
  supports_custom_base_url INTEGER NOT NULL DEFAULT 0 CHECK (supports_custom_base_url IN (0, 1)),
  is_platform_enabled INTEGER NOT NULL DEFAULT 1 CHECK (is_platform_enabled IN (0, 1)),
  capabilities_json TEXT NOT NULL DEFAULT '["chat"]',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_model_catalog (
  provider_id TEXT NOT NULL,
  model_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  capabilities_json TEXT NOT NULL DEFAULT '["chat"]',
  context_window INTEGER NOT NULL DEFAULT 32768 CHECK (context_window > 0),
  default_dimensions INTEGER CHECK (default_dimensions IS NULL OR default_dimensions > 0),
  region_tag TEXT NOT NULL DEFAULT 'global',
  is_enabled INTEGER NOT NULL DEFAULT 1 CHECK (is_enabled IN (0, 1)),
  PRIMARY KEY (provider_id, model_id),
  FOREIGN KEY (provider_id) REFERENCES ai_provider_catalog (provider_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS ai_tenant_policy (
  company_id INTEGER PRIMARY KEY,
  allow_personal_keys INTEGER NOT NULL DEFAULT 0 CHECK (allow_personal_keys IN (0, 1)),
  credential_selection_policy TEXT NOT NULL DEFAULT 'workspace_only'
    CHECK (credential_selection_policy IN ('workspace_only', 'workspace_preferred', 'personal_preferred', 'personal_only', 'user_choice_explicit')),
  allow_custom_base_url INTEGER NOT NULL DEFAULT 0 CHECK (allow_custom_base_url IN (0, 1)),
  custom_host_allowlist_json TEXT NOT NULL DEFAULT '[]',
  allowed_providers_json TEXT NOT NULL DEFAULT '[]',
  allowed_capabilities_json TEXT NOT NULL DEFAULT '["chat","tools","json_schema"]',
  allowed_regions_json TEXT NOT NULL DEFAULT '["eu"]',
  explicit_fallback_json TEXT NOT NULL DEFAULT '[]',
  monthly_budget_microusd INTEGER NOT NULL DEFAULT 0 CHECK (monthly_budget_microusd >= 0),
  updated_by_user_id INTEGER,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS ai_provider_connections (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  owner_type TEXT NOT NULL CHECK (owner_type IN ('workspace', 'user')),
  owner_user_id INTEGER,
  provider_id TEXT NOT NULL,
  display_label TEXT NOT NULL,
  base_url TEXT,
  endpoint_config_json TEXT NOT NULL DEFAULT '{}',
  region_tag TEXT NOT NULL DEFAULT 'eu',
  encrypted_api_key TEXT NOT NULL,
  key_fingerprint TEXT NOT NULL,
  key_version INTEGER NOT NULL DEFAULT 1 CHECK (key_version >= 1),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'rotating', 'revoked')),
  last_validated_at TEXT,
  created_by_user_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  revoked_at TEXT,
  PRIMARY KEY (company_id, id),
  CHECK (
    (owner_type = 'workspace' AND owner_user_id IS NULL) OR
    (owner_type = 'user' AND owner_user_id IS NOT NULL)
  ),
  FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE,
  FOREIGN KEY (provider_id) REFERENCES ai_provider_catalog (provider_id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, created_by_user_id) REFERENCES users (company_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_ai_provider_connections_scope
  ON ai_provider_connections (company_id, owner_type, owner_user_id, provider_id, status);

CREATE TABLE IF NOT EXISTS ai_user_preferences (
  company_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  preferred_credential_source TEXT CHECK (preferred_credential_source IS NULL OR preferred_credential_source IN ('workspace', 'user')),
  preferred_provider_id TEXT,
  preferred_model_id TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, user_id),
  FOREIGN KEY (company_id, user_id) REFERENCES users (company_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS ai_capability_bindings (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  capability TEXT NOT NULL CHECK (capability IN ('chat', 'tools', 'json_schema', 'embeddings', 'rerank', 'vision', 'stt', 'tts', 'image_generation')),
  connection_id INTEGER NOT NULL,
  provider_id TEXT NOT NULL,
  model_id TEXT NOT NULL,
  explicit_credential_source TEXT NOT NULL CHECK (explicit_credential_source IN ('workspace', 'user')),
  explicit_fallback_connection_id INTEGER,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_by_user_id INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, connection_id) REFERENCES ai_provider_connections (company_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_ai_capability_bindings_lookup
  ON ai_capability_bindings (company_id, capability, is_active);

CREATE TABLE IF NOT EXISTS ai_capability_probe_results (
  company_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  connection_id INTEGER NOT NULL,
  provider_id TEXT NOT NULL,
  model_id TEXT NOT NULL,
  capability TEXT NOT NULL CHECK (capability IN ('chat', 'tools', 'json_schema', 'embeddings', 'rerank', 'vision', 'stt', 'tts', 'image_generation')),
  status TEXT NOT NULL CHECK (status IN ('verified', 'unsupported', 'failed')),
  latency_ms INTEGER NOT NULL DEFAULT 0 CHECK (latency_ms >= 0),
  error_code TEXT,
  probed_at TEXT NOT NULL,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, connection_id) REFERENCES ai_provider_connections (company_id, id) ON DELETE CASCADE
);

-- Seed canonical provider catalog (idempotent)
INSERT OR IGNORE INTO ai_provider_catalog
  (provider_id, display_name, protocol, default_base_url, default_region, supports_custom_base_url, is_platform_enabled, capabilities_json, created_at)
VALUES
  ('mistral', 'Mistral AI (EU)', 'openai_compat', 'https://api.mistral.ai/v1', 'eu', 0, 1, '["chat","tools","json_schema","embeddings","vision"]', '2026-12-30T00:00:00.000Z'),
  ('openai', 'OpenAI', 'openai_compat', 'https://api.openai.com/v1', 'us', 0, 1, '["chat","tools","json_schema","embeddings","vision","stt","tts","image_generation"]', '2026-12-30T00:00:00.000Z'),
  ('anthropic', 'Anthropic', 'anthropic_native', 'https://api.anthropic.com/v1', 'us', 0, 1, '["chat","tools","json_schema","vision"]', '2026-12-30T00:00:00.000Z'),
  ('gemini', 'Google Gemini', 'gemini_native', 'https://generativelanguage.googleapis.com/v1beta', 'global', 0, 1, '["chat","tools","json_schema","embeddings","vision"]', '2026-12-30T00:00:00.000Z'),
  ('groq', 'Groq', 'openai_compat', 'https://api.groq.com/openai/v1', 'us', 0, 1, '["chat","tools","json_schema","stt"]', '2026-12-30T00:00:00.000Z'),
  ('openrouter', 'OpenRouter', 'openai_compat', 'https://openrouter.ai/api/v1', 'global', 0, 1, '["chat","tools","json_schema","vision"]', '2026-12-30T00:00:00.000Z'),
  ('together', 'Together AI', 'openai_compat', 'https://api.together.xyz/v1', 'us', 0, 1, '["chat","tools","json_schema","embeddings","image_generation"]', '2026-12-30T00:00:00.000Z'),
  ('deepseek', 'DeepSeek', 'openai_compat', 'https://api.deepseek.com/v1', 'global', 0, 1, '["chat","tools","json_schema"]', '2026-12-30T00:00:00.000Z'),
  ('cohere', 'Cohere', 'cohere_native', 'https://api.cohere.com/v1', 'global', 0, 1, '["chat","embeddings","rerank"]', '2026-12-30T00:00:00.000Z'),
  ('azure_openai', 'Azure OpenAI (Regional)', 'openai_compat', NULL, 'eu', 1, 1, '["chat","tools","json_schema","embeddings","vision"]', '2026-12-30T00:00:00.000Z'),
  ('custom_openai_compat', 'Custom OpenAI-Compatible Endpoint', 'openai_compat', NULL, 'eu', 1, 1, '["chat","tools","json_schema","embeddings","rerank","vision","stt","tts","image_generation"]', '2026-12-30T00:00:00.000Z'),
  ('local_fake', 'Local Deterministic Test Provider', 'local_fake', 'https://fake-ai.tasktune.invalid/v1', 'eu', 0, 1, '["chat","tools","json_schema","embeddings","rerank","vision","stt","tts","image_generation"]', '2026-12-30T00:00:00.000Z');

-- Seed canonical model capability matrix (independent per-model capability declarations)
INSERT OR IGNORE INTO ai_model_catalog
  (provider_id, model_id, display_name, capabilities_json, context_window, default_dimensions, region_tag, is_enabled)
VALUES
  ('mistral', 'mistral-small-latest', 'Mistral Small', '["chat","tools","json_schema"]', 32768, NULL, 'eu', 1),
  ('mistral', 'mistral-large-latest', 'Mistral Large', '["chat","tools","json_schema","vision"]', 131072, NULL, 'eu', 1),
  ('mistral', 'mistral-embed', 'Mistral Embed', '["embeddings"]', 8192, 1024, 'eu', 1),
  ('openai', 'gpt-4o-mini', 'GPT-4o Mini', '["chat","tools","json_schema","vision"]', 128000, NULL, 'us', 1),
  ('openai', 'gpt-4o', 'GPT-4o', '["chat","tools","json_schema","vision"]', 128000, NULL, 'us', 1),
  ('openai', 'text-embedding-3-small', 'Text Embedding 3 Small', '["embeddings"]', 8192, 1536, 'us', 1),
  ('openai', 'whisper-1', 'Whisper STT', '["stt"]', 4096, NULL, 'us', 1),
  ('openai', 'tts-1', 'OpenAI TTS', '["tts"]', 4096, NULL, 'us', 1),
  ('openai', 'gpt-image-1', 'GPT Image 1', '["image_generation"]', 4096, NULL, 'us', 1),
  ('anthropic', 'claude-3-5-haiku-latest', 'Claude 3.5 Haiku', '["chat","tools","json_schema","vision"]', 200000, NULL, 'us', 1),
  ('anthropic', 'claude-3-7-sonnet-latest', 'Claude 3.7 Sonnet', '["chat","tools","json_schema","vision"]', 200000, NULL, 'us', 1),
  ('gemini', 'gemini-2.5-flash', 'Gemini 2.5 Flash', '["chat","tools","json_schema","vision"]', 1048576, NULL, 'global', 1),
  ('gemini', 'text-embedding-004', 'Gemini Text Embedding 004', '["embeddings"]', 2048, 768, 'global', 1),
  ('groq', 'llama-3.3-70b-versatile', 'Llama 3.3 70B', '["chat","tools","json_schema"]', 131072, NULL, 'us', 1),
  ('groq', 'whisper-large-v3', 'Whisper Large v3', '["stt"]', 4096, NULL, 'us', 1),
  ('cohere', 'rerank-v3.5', 'Cohere Rerank v3.5', '["rerank"]', 4096, NULL, 'global', 1),
  ('cohere', 'embed-multilingual-v3.0', 'Cohere Embed Multilingual v3', '["embeddings"]', 512, 1024, 'global', 1),
  ('openrouter', 'mistralai/mistral-small', 'Mistral Small (OpenRouter)', '["chat","tools","json_schema"]', 32768, NULL, 'global', 1),
  ('together', 'meta-llama/Meta-Llama-3.1-70B-Instruct-Turbo', 'Llama 3.1 70B Turbo', '["chat","tools","json_schema"]', 131072, NULL, 'us', 1),
  ('deepseek', 'deepseek-chat', 'DeepSeek Chat', '["chat","tools","json_schema"]', 65536, NULL, 'global', 1),
  ('azure_openai', 'gpt-4o-mini-eu', 'Azure GPT-4o Mini (EU)', '["chat","tools","json_schema","vision"]', 128000, NULL, 'eu', 1),
  ('custom_openai_compat', 'custom-chat-model', 'Custom OpenAI-Compatible Chat', '["chat","tools","json_schema"]', 32768, NULL, 'eu', 1),
  ('local_fake', 'fake-chat-eu-v1', 'Local Fake Chat/Tools/JSON', '["chat","tools","json_schema","vision"]', 32768, NULL, 'eu', 1),
  ('local_fake', 'fake-embed-eu-384', 'Local Fake Embeddings 384d', '["embeddings"]', 8192, 384, 'eu', 1),
  ('local_fake', 'fake-rerank-eu-v1', 'Local Fake Reranker', '["rerank"]', 4096, NULL, 'eu', 1),
  ('local_fake', 'fake-audio-image-v1', 'Local Fake Audio/Image', '["stt","tts","image_generation"]', 4096, NULL, 'eu', 1);
