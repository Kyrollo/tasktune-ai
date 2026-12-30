# ADR-006 — Provider-Agnostic AI Platform & BYOK Security Architecture (Revision 4)

- **Status:** `CONFIRMED` (`O4` Provider-Agnostic AI + `O4a` **BYOK initial operating model**, future-ready Hybrid disabled) / `SELECTED DEFAULT` (technical hierarchy, protocol adapters, SSRF/egress, D1 FTS5 lexical default)
- **Date:** `2026-12-30` (Revision 4 finalized)
- **Supersedes:** Legacy 11-vendor hardcoded/per-agent model (`ai_configurations`) and Revision 3's open `O4a` status.

## 1. Confirmed Operating Model (`O4` & `O4a` — `CONFIRMED`)

### Initial Operating Model: BYOK (Bring Your Own Key) — Explicit Credential Selection & Billing Ownership
- **Workspace Shared Credentials:** Workspace administrators can configure shared Workspace provider credentials governed by tenant policy.
- **Personal User Credentials:** Individual users may configure personal API credentials **only where Workspace policy permits**, strictly separated from Workspace credentials. **Personal credentials MUST NEVER become accessible to Workspace administrators** (admins cannot view, decrypt, select, or run requests on a member's personal key).
- **Workspace Admin Policy Controls:** Workspace administrators can: (1) allow or prohibit personal keys (`allow_personal_keys`), (2) require Workspace-managed BYOK credentials (`credential_selection_policy = 'workspace_only'`), (3) restrict allowed providers and capabilities, (4) define explicit credential selection policy (`workspace_only` | `workspace_preferred` | `personal_preferred` | `personal_only` | `user_choice_explicit`), and (5) revoke Workspace connections immediately.
- **Explicit Credential-Source Precedence & Billing Ownership:**
  1. Workspace policy determines which credential sources are permitted (`workspace`, `user`, or both).
  2. The user chooses the provider and model (filtered by supported capabilities).
  3. The UI clearly displays the selected credential source (**Workspace credential** vs. **Personal user credential**) before execution.
  4. If both sources are available and permitted, TaskTune applies the user's explicitly configured preference (`explicit_credential_source`) or the Workspace's explicit policy — never an opaque default.
  5. TaskTune MUST **NEVER** silently select a credential that changes who pays for the API request.
  6. TaskTune MUST **NEVER** silently fall back from one credential source to another (e.g., never silently fail over from a Workspace key to a Personal key, from a Personal key to a Workspace key, or to a Platform key).
  7. Every AI request's audit metadata (`ai_usage_ledger` / `audit_logs`) MUST record `credential_source` (`workspace` | `user`), `credential_owner_id`, `connection_id`, `provider_id`, and `model_id` **without exposing any key material**.
  8. Usage attribution MUST associate token/cost/request metrics with the exact `company_id`, `user_id`, `provider_id`, `model_id`, and `credential_source`.
  9. The UI and Terms MUST explicitly disclose that the external AI provider bills the owner of the selected API credential directly — **TaskTune does NOT pay inference bills.**

### Future-Ready Mode: Hybrid (`DEFERRED` — `SEPARATE APPROVAL GATE`)
- Schema and usage accounting (`payer ∈ {workspace_key, user_key, platform_key}`) remain structurally ready for future centrally managed TaskTune credentials, **but platform-managed keys are strictly DISABLED now** (`PLATFORM_AI_KEYS_ENABLED=false`), with zero TaskTune-funded AI calls, zero central AI budget assumed, and zero central fallback. Activation requires a separate funding, commercial, and owner approval gate (Phase R12).

## 2. Existing Codebase Assets Preserved (Additive Evolution Only)
- Preserve `workers/r4-1-bench/src/agent1_ts.mjs`, `provider_egress.mjs`, `cf06_quota_and_ai.mjs`, `p3_ai_kb_core_repo.mjs`, `byok_crypto.mjs` (`enc:v2` AES-256-GCM), `cf06_hybrid_rag.mjs` (live D1 `knowledge_access_grants` ACL check), and `/api/ai/config` as a backwards-compatible facade.
- All new structures are additive (`0016`–`0018` migrations planned in R1–R2); existing `82/82` Worker tests and `30/30` Playwright journeys remain green.

## 3. AI Provider Hierarchy (`SELECTED DEFAULT`)
Resolution order (most restrictive policy always wins; **explicit credential selection & zero silent payer switching**):
1. **Platform Catalog (`ai_provider_catalog`, `ai_model_catalog`):** Defines which protocol adapters and providers are supported and platform-enabled.
2. **Tenant Policy (`ai_tenant_policy`):** Workspace admin defines allowed providers, allowed capabilities, allowed processing regions (`eu` default), whether personal user credentials are permitted (`allow_personal_keys`), explicit `credential_selection_policy` (`workspace_only` | `workspace_preferred` | `personal_preferred` | `personal_only` | `user_choice_explicit`), whether custom Base URLs are opt-in enabled, explicit fallback rules (default empty), and monthly budgets.
3. **Explicit Credential-Source Selection (Workspace vs. Personal User):**
   - Workspace credentials (`ai_provider_connections`, `owner_type='workspace'`) are managed by Workspace admins and available per tenant policy.
   - Personal user credentials (`ai_provider_connections`, `owner_type='user'`, `owner_user_id`) are private to that user (never accessible to Workspace admins or other users) and usable only when tenant policy permits.
   - When both sources exist and are permitted, resolution applies the user's explicit selection or the Workspace's explicit policy — **NEVER** silently changing payer/billing ownership and **NEVER** silently falling back from one credential source to another. If the selected credential is missing, revoked, disabled, or rejected, the request fails explicitly with a normalized error.
4. **Capability & Model Selection (`ai_capability_bindings`):** Binds a verified model and explicit credential source to an independent capability, emitting full audit metadata (`company_id`, `user_id`, `provider_id`, `model_id`, `credential_source`, `connection_id`) without key leakage.
5. **Platform-Managed Credentials (`owner_type='platform'`):** **DISABLED** (`PLATFORM_AI_KEYS_ENABLED=false`; zero central fallback, returns unavailable if no authorized BYOK credential exists).

**Explicit-Only Fallback:** If a binding has no explicitly configured fallback within tenant policy, upstream failure returns a normalized error (`AI_AUTH_FAILED`, `AI_RATE_LIMITED`, `AI_TIMEOUT`, `AI_UPSTREAM_ERROR`, `AI_CONTENT_BLOCKED`, `AI_CAPABILITY_NOT_SUPPORTED`, `AI_CIRCUIT_OPEN`, `AI_BUDGET_EXCEEDED`). **Never silently route user data to another provider or credential.**

## 4. Two-Level Protocol Strategy & Independent Capabilities (`SELECTED DEFAULT`)
1. **OpenAI-Compatible Provider Adapter:** Configurable Base URL, API key, model ID, endpoint path/header overrides, capability declaration, timeouts, and request/response size limits. Adding any OpenAI-compatible vendor requires **zero** business-logic code changes.
2. **Native Provider Adapters:** Dedicated protocol adapters (e.g., Anthropic Messages, Google Gemini, Cohere Rerank, local deterministic fake) normalizing requests, responses, token usage, and errors behind common interfaces.

**Independent Capability Declarations (Model-Scoped, Not Provider-Scoped):**
`chat` · `tools` · `json_schema` · `embeddings` · `rerank` · `vision` · `stt` · `tts` · `image_generation` (extensible).
- A model is selectable **only** for capabilities declared in its manifest and verified via bounded tenant-initiated capability probes (`ai_capability_probe_results`), which never send tenant documents.

## 5. BYOK Credential Vault & Security Controls (`CONFIRMED`)
- **Authenticated Encryption at Rest:** AES-256-GCM (`byok_crypto.mjs`) with strict bound AAD: `company_id | connection_id | owner_type | owner_user_id | provider_id | key_version`.
- **Strict Separation:** Personal user credentials (`owner_type='user'`) are strictly isolated from Workspace credentials (`owner_type='workspace'`) by composite key, AAD, and RBAC checks; cross-tenant credential access is impossible (`403` + Family 18 isolation test).
- **Write-Only Secret Management:** Full API keys are NEVER returned to the frontend after save; UI receives only key fingerprint (last 4 of SHA-256), status, owner scope, and timestamps.
- **Rotation, Revocation, Ownership & Deletion:** Versioned key rotation (`active` → `rotating` → `revoked` + ciphertext wipe), immediate revocation invalidating bound lookups, audit trail of create/rotate/revoke/delete (zero secret values), and hard wipe on user DSAR erasure or tenant deletion.
- **Master Key Backup & Rotation Procedure:** `BYOK_MASTER_KEY` uses versioned keyring (`enc:v1` / `enc:v2`), stored strictly as a Worker secret (never in D1 or Git), with documented offline encrypted recovery procedure and zero-downtime re-encryption batch script before retiring an old master key version.
- **Zero Sensitive Logging:** Never log API keys, prompts, raw documents, or provider request/response payloads (enforced by `observability.mjs` + canary tests).

## 6. Custom Base URL & Outbound Egress Hardening (`SELECTED DEFAULT`)
Custom OpenAI-compatible providers are supported **only via Workspace-admin opt-in** (platform default: **OFF**); TaskTune's Worker MUST NEVER act as an unrestricted HTTP proxy:
- **Transport:** `HTTPS` only; approved port (`443` default; explicit allow-list only).
- **Destination Blocking:** Reject IPv4/IPv6 literals (including decimal/hex/octal encodings), `localhost`, `*.local`, `*.internal`, `*.localdomain`, RFC1918, loopback, link-local (`169.254.169.254`), CGNAT, ULA (`fc00::/7`), `fe80::/10`, multicast, userinfo in URL, and cloud metadata endpoints.
- **Allow-List & DNS Rebinding Protection:** Require exact-host allow-list per Workspace + pre-flight DNS-over-HTTPS (DoH) A/AAAA validation checking every resolved IP is public (re-checked when cache >5 min; reject hosts changing IP class).
- **No Credential-Forwarding Redirects:** `redirect: "manual"`; redirects are blocked (or never followed with `Authorization`/`x-api-key` headers across hosts).
- **Bounds & Telemetry:** Strict `15–30s` timeout, max `2 MiB` streaming response cap, JSON content-type enforcement, per-connection circuit breaker, bounded retries (`<=2` on `429`/`5xx`, never on `4xx`), and egress audit events (`host_hash`, status, latency, error code — zero sensitive content).
- **Runtime Fail-Closed Rule:** **If any required egress/DNS-rebinding guarantee cannot be implemented reliably within the Workers runtime, disable the affected custom endpoint capability rather than weakening the security rule (`RSK-17`).**

## 7. RAG & Embeddings Architecture (`SELECTED DEFAULT`)
- **Zero-Budget Default:** **D1 FTS5 lexical search** inside EU-jurisdiction D1. TaskTune MUST **NOT** pretend lexical search equals semantic vector retrieval; UI and evaluation reports disclose lexical limitations honestly.
- **Semantic Vector Search Disabled at `$0`:** Keep `EmbeddingProvider` and `VectorStoreAdapter` independent and ready, but keep semantic vector search **disabled** until a suitable zero-cost or funded **EU-compatible** vector storage & query solution is independently verified (Cloudflare Vectorize lacks EU pinning and caps Free at `5M` stored dims).
- **Required Collection Metadata (`knowledge_collections` — migration `0018`):**
  `embedding_provider_id`, `embedding_model`, `embedding_dimensions`, `embedding_version`, `chunking_config_json`, `index_version`, `region_tag`, `reindexing_status` (`none`|`ready`|`reindexing`|`stale`), `vector_store`.
- **Invariants:**
  1. Never mix incompatible embedding dimensions or models (`409 EMBEDDING_PROFILE_MISMATCH`).
  2. Changing embedding profile triggers budgeted shadow re-indexing (admin-confirmed) with lexical FTS5 fallback until atomic version flip.
  3. Live D1 `knowledge_access_grants` ACL check ALWAYS filters retrieved chunks before any text enters an AI prompt.
  4. D1 FTS5 backup/restore MUST recreate virtual tables via migrations and rebuild from `knowledge_chunks` (per official D1 export/import limitations).
  5. Maintain `rag_en_ar_ground_truth.json` (`PENDING_OWNER_REVIEW_O10`) reporting honest lexical-baseline metrics alongside future semantic benchmarks.
