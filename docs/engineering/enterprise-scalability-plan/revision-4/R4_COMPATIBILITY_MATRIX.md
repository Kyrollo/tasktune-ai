# TaskTune AI — Revision 4 Compatibility Matrix

**Date:** `2026-12-21` · **Basis:** Direct repository inspection + live Cloudflare Free `ES-2`/`ES-4`/`ES-8` evidence.

---

## 1. Python Agents & Native Dependencies Matrix

**Desktop venv native `.pyd` count:** **`23`** (`.venv-remediation/Lib/site-packages`). None of those C/Rust Windows binaries run directly on Workers; Pyodide requires `wasm32-emscripten` wheels.

| Component / Package | Where Used | Pyodide / Workers Free Status | Measured Evidence / Issue | R4 Alternative |
|---|---|---|---|---|
| `langgraph` (`StateGraph`) | Legacy `agent2/graph.py`, `agent3/graph.py`, `agent4/agents/progress_agent.py`, `test_es7_pure_state_runner_equiv.py` | **INCOMPATIBLE (FAIL)** | Deadlocks single-threaded Pyodide event loop → **`1,957 ms` CPU / HTTP `1101`** | **`PureAsyncStateRunner`** (`tasktune_shared/pure_state_runner.py`, 80 LOC, zero threads) — **already implemented** |
| `langchain` / `langchain-core` / `langchain-openai` / `langchain-groq` | `agent1/nodes.py` *(protected)*, `agent2/prompts.py`, `agent3/prompts.py`, `agent4/agents/nodes/analyze.py`, `agent5/nodes.py`, `llm_factory.py`, `usage_metadata.py` | **INCOMPATIBLE (BUNDLE/CPU)** | Full `5,265`-mod bundle = `47.4 MiB` → Cloudflare API **`code 10021`** multipart failure | Remove from Worker bundle; use **`direct_llm_http.py`** (or TS `fetch()`) |
| `openai` SDK | Transitive via `langchain-openai` | **BLOATED (EXCLUDED)** | Triggers bundle bloat (`code 10021`) | Direct HTTPS JSON/SSE via `httpx` (`direct_llm_http.py`) or TS `fetch()` |
| `sqlalchemy` | Desktop backend remnants | **EXCLUDED** | Unneeded on Workers; bloated bundle | Cloudflare D1 parameterized SQL via `TenantScopedD1Repository` |
| `pypdf` | `agent1_chatbot/server.py` | **INCOMPATIBLE (CPU/RAM)** | Lazy `import pypdf` = **`1,038 ms` CPU** (`~100×` Free `10 ms` cap); large PDFs risk `128 MB` OOM | **Defer binary PDF uploads (`501`)** in `$0` pilot; accept direct text ingestion (no server-side ClamAV on Free) |
| `pydantic` / `pydantic_core` | All 5 `models.py` / `schemas.py` + `agent4/config.py` | **WORKS w/ CPU OVERHEAD** | Available in slim `17`-pkg / `609`-mod (`12.0 MiB`) bundle; contributes to `p50=14 ms` / `p95=78 ms` | Keep lightweight validation (`dataclasses` / manual dicts in Python, or Zod/hand-written DTO validators in TS) |
| `pydantic-settings` | `agent4_Report_Agent/config.py` (reads `.env`) | **PARTIAL** | No filesystem `.env` in Workers; use Worker env/secrets | Read from Worker `env` binding dict |
| `fastapi` | `*/server.py`, `internal_service/app.py` | **WORKS w/ COLD START** | Heavy ASGI startup overhead inside `1 s` limit | Use minimal Workers ASGI handler (`entry.py`) or TS Worker router |
| `uvicorn` | `start_all_agents.py`, local servers | **INCOMPATIBLE (FORBIDDEN)** | Persistent TCP server not supported on Workers | Replaced by Workers runtime fetch handler |
| `httpx` / `httpcore` | `direct_llm_http.py`, `provider_egress.py` | **COMPATIBLE (HTTPS)** | Works asynchronously for outbound HTTPS; **raw TCP socket DNS pinning** (`SafeSyncNetworkBackend`) unavailable in Pyodide | Use `validate_workers_egress_url()` (thread-free, socket-free SSRF guard) + HTTPS-only egress |
| `socket.getaddrinfo` / threads | `provider_egress.py` (`SafeSyncNetworkBackend`) | **INCOMPATIBLE** | Pyodide has no raw sockets or OS threads | Thread-free URL/IP guard (`validate_workers_egress_url()`) rejecting RFC1918, loopback, link-local, CGNAT, NAT64, `.local` |
| `agent1_chatbot` (`generate_reply`) | Single-node (`nodes.py` **protected**) | **PORTED (`PureAsyncStateRunner`)** | Live slim Pyodide tail `n=30`: `p50=14 ms, p95=78 ms` (`43.3% <= 10 ms`) | Test TS parity port vs Pyodide in `R4-1`/`R4-3` (keep `nodes.py` untouched!) |
| `agent2_task_guidance` (6 nodes, conditional) | `analyze_task → quick|detailed → assess_risks → define_success_criteria → compile_output` | **PORTED (`PureAsyncStateRunner`)** | Local pytest `PASS`; live Pyodide CPU risk | Same `R4-4` gate |
| `agent3_progress_tracking` (5 nodes, linear) | `analyze_progress → predict_completion → assess_risk → generate_recommendations → compile_output` | **PORTED (`PureAsyncStateRunner`)** | Local pytest `PASS`; live Pyodide CPU risk | Same `R4-4` gate |
| `agent4_Report_Agent` (5 nodes, conditional) | `fetch_data → validate_data → analyze_with_ai|log_error → build_report` | **PORTED (`PureAsyncStateRunner`)** | Returned `200 OK` live through `.NET 10`→CPython tunnel | Same `R4-4` gate |
| `agent5_email` (1 node) | `generate_recommendation` | **PORTED (`PureAsyncStateRunner`)** | Local pytest `PASS`; live Pyodide CPU risk | Same `R4-4` gate |

---

## 2. All 11 External LLM Providers Matrix

Source of truth: `tasktune-agents/tasktune_shared/llm_factory.py` & `workers/es2-feasibility/python-agent-probe/src/direct_llm_http.py`.

| # | Provider | Auth Header / Mechanism | Default Base URL | Wire Format / Transport | Streaming (SSE) | Retries / Timeout | Secret Redaction | Pyodide / TS Worker Status |
|---|---|---|---|---|---|---|---|---|
| 1 | `groq` | `Authorization: Bearer <key>` | `https://api.groq.com/openai/v1` | OpenAI-compatible HTTPS JSON | Yes (SSE) | `max_retries=2`, `timeout=30s` | `gsk_*` redacted | **COMPATIBLE** (HTTPS) |
| 2 | `openai` | `Authorization: Bearer <key>` | `https://api.openai.com/v1` | OpenAI-compatible HTTPS JSON | Yes (SSE) | `max_retries=2`, `timeout=30s` | `sk-*` redacted | **COMPATIBLE** (HTTPS) |
| 3 | `anthropic` | `x-api-key: <key>` + `anthropic-version: 2023-06-01` | `https://api.anthropic.com/v1` | Anthropic `/messages` HTTPS JSON | Yes (SSE) | `max_retries=2`, `timeout=30s` | `sk-ant-*` redacted | **COMPATIBLE** (HTTPS) |
| 4 | `gemini` | `x-goog-api-key` or OpenAI-compat Bearer | `https://generativelanguage.googleapis.com/v1beta` | Gemini / OpenAI-compat HTTPS JSON | Yes (SSE) | `max_retries=2`, `timeout=30s` | `AIza*` redacted | **COMPATIBLE** (HTTPS) |
| 5 | `mistral` | `Authorization: Bearer <key>` | `https://api.mistral.ai/v1` | OpenAI-compatible HTTPS JSON | Yes (SSE) | `max_retries=2`, `timeout=30s` | Bearer redacted | **COMPATIBLE** (HTTPS) |
| 6 | `openrouter` | `Authorization: Bearer <key>` | `https://openrouter.ai/api/v1` | OpenAI-compatible HTTPS JSON | Yes (SSE) | `max_retries=2`, `timeout=30s` | `sk-or-*` redacted | **COMPATIBLE** (HTTPS) |
| 7 | `together` | `Authorization: Bearer <key>` | `https://api.together.xyz/v1` | OpenAI-compatible HTTPS JSON | Yes (SSE) | `max_retries=2`, `timeout=30s` | Bearer redacted | **COMPATIBLE** (HTTPS) |
| 8 | `deepseek` | `Authorization: Bearer <key>` | `https://api.deepseek.com/v1` | OpenAI-compatible HTTPS JSON | Yes (SSE) | `max_retries=2`, `timeout=30s` | `sk-*` redacted | **COMPATIBLE** (HTTPS) |
| 9 | `azure_openai` | `api-key: <key>` + `api-version=2024-10-21` | Tenant `https://<res>.openai.azure.com` | Azure OpenAI HTTPS JSON | Yes (SSE) | `max_retries=2`, `timeout=30s` | Explicit key redacted | **COMPATIBLE** (HTTPS; SSRF checked) |
| 10 | `ollama` | None / optional Bearer | `http://localhost:11434/v1` | OpenAI-compatible | Yes | `max_retries=2`, `timeout=30s` | Explicit key redacted | **BLOCKED ON EDGE FOR `localhost`/LAN** — requires tenant-provided **public HTTPS URL** (explicit fail-closed error preserved!) |
| 11 | `custom` | Bearer (or tenant-configured) | Tenant OpenAI-compat HTTPS URL | OpenAI-compatible HTTPS JSON | Yes (SSE) | `max_retries=2`, `timeout=30s` | Explicit key redacted | **COMPATIBLE** if public HTTPS (HTTP/RFC1918/loopback blocked by SSRF guard) |

---

## 3. PDF & RAG V3.1 Compatibility Matrix

| Pipeline Stage | Current Implementation | Vectorize Used? | Workers Free CPU Fit | R4 Decision |
|---|---|---|---|---|
| **PDF binary upload / parsing** | `pypdf` in `agent1_chatbot/server.py` | No | **FAIL** (`1,038 ms` import CPU) | **Explicit `501 FEATURE_DISABLED_ZERO_COST_PILOT`**; text ingestion supported |
| **Chunking** | `chunkDocument()` in `rag_engine.mjs` (`chunkSize=400, overlap=60`) | No | **PASS** (< `1–2 ms` bounded text) | **KEEP** in TS Worker |
| **Arabic normalization** | `rag_engine.mjs` V3.1 (alef, diacritics, tatweel, light morphology) | No | **PASS** (< `1 ms`) | **KEEP** (frozen V3.1) |
| **BM25 + hybrid scoring** | `rankChunksHybrid()` in `rag_engine.mjs` V3.1 (capped `500` chunks/tenant) | No | **PROVISIONAL PASS** — must benchmark live at `500` chunks in `R4-5` | **KEEP** (frozen V3.1; **NO Vectorize**) |
| **384-d feature-hash vectors** | Pure JS deterministic hash vectors in `rag_engine.mjs` | No | **PASS** (within bounded chunk count) | **KEEP** (`AR↔EN` cross-lingual = `0.00` documented limitation) |
| **Citations & tenant filtering** | `TenantScopedD1Repository.listTenantKnowledgeChunks()` (`WHERE company_id = ?`) | No | **PASS** (`0` cross-tenant leaks) | **KEEP** |
| **D1 persistence** | `knowledge_collections`, `knowledge_chunks` (`0004`) | No | **PASS** (bounded by 500 MB DB cap) | **KEEP** |

---

## 4. Complete Legacy `.NET 10` Backend Endpoint Inventory (`45` Controllers / `235` Actions)

| Controller | Actions | Domain / Auth Role | Current Worker Status (`workers/api/src/app.mjs`) | R4 Target Phase |
|---|---:|---|---|---|
| `HealthCheckController.cs` | 3 | Public liveness/readiness | **Partial (`2/3`)** (`/api/health/live`, `/api/health/ready`) | `R4-2` |
| `AuthController.cs` | 13 | Public login/register/refresh/reset/MFA | **Blocked (`BCrypt` CPU!)**; `forgot-password` = `501` | `R4-1` / `R4-2` |
| `ProjectsController.cs` | 5 | Tenant Member/Manager | **Partial (`3/5`)** (GET list, POST, GET by id) | `R4-6` |
| `TasksController.cs` | 13 | Tenant Member/Manager | **Partial (`4/13`)** (GET list, POST, GET, PATCH optimistic) | `R4-6` |
| `SubtasksController.cs` | 5 | Tenant Member | **Partial (`3/5`)** (GET list, POST, PATCH optimistic) | `R4-6` |
| `CommentsController.cs` | 3 | Tenant Member | **Partial (`2/3`)** (GET list, POST) | `R4-6` |
| `ChatbotController.cs` | 4 | Tenant Member (AI) | **Partial** (`/api/conversations*` + `/api/agents/*/invoke` stub) | `R4-3` / `R4-6` |
| `AIConfigController.cs` | 6 | Tenant Admin (`enc:v2:` BYOK) | **Partial (`2/6`)** (GET masked, PUT upsert) | `R4-4` / `R4-6` |
| `KnowledgeBaseController.cs` | 9 | Tenant Member/Admin (RAG) | **Partial (`3/9`)** (create col, text ingest, search V3.1) | `R4-5` / `R4-6` |
| `UsersController.cs` | 10 | Tenant Admin | **Partial (`1/10`)** (GET safe read) | `R4-6` |
| `AuditLogsController.cs` | 2 | Tenant Admin | **Partial (`1/2`)** (GET list) | `R4-6` |
| `AttachmentsController.cs` | 4 | Tenant Member (binary uploads) | **`501` Deferred** (R2/ClamAV excluded) | **Deferred `501`** |
| `HRWorkforceController.cs` | 22 | Tenant HR/Admin | Not migrated | `R4-6` (Wave 3) |
| `LeaveController.cs` | 15 | Tenant Member/HR | Not migrated | `R4-6` (Wave 3) |
| `CommunicationsController.cs` | 10 | Tenant Member | Not migrated | `R4-6` (Wave 2) |
| `AttendanceController.cs` | 8 | Tenant Member/HR | Not migrated | `R4-6` (Wave 3) |
| `BillingController.cs` | 8 | Tenant Admin | Not migrated (no paid infra; plan metadata only) | `R4-6` (Wave 4) |
| `PayrollController.cs` | 7 | Tenant HR/Admin | Not migrated | `R4-6` (Wave 3) |
| `PlatformTenantsController.cs` | 7 | Platform SuperAdmin | Not migrated | `R4-6` (Wave 2) |
| `SecurityCenterController.cs` | 7 | Tenant Admin | Not migrated | `R4-6` (Wave 2) |
| `WorkShiftsController.cs` | 7 | Tenant HR/Admin | Not migrated | `R4-6` (Wave 3) |
| `ReportsController.cs` | 6 | Tenant Manager/Admin | Not migrated | `R4-4` / `R4-6` |
| `DashboardsController.cs` | 5 | Tenant Member/Manager | Not migrated | `R4-6` (Wave 2) |
| `DepartmentsController.cs` | 5 | Tenant Admin | Not migrated | `R4-6` (Wave 2) |
| `EvaluationsController.cs` | 5 | Tenant Manager/HR | Not migrated | `R4-6` (Wave 3) |
| `PositionsController.cs` | 5 | Tenant Admin | Not migrated | `R4-6` (Wave 3) |
| `BugsController.cs` | 4 | Tenant Member | Not migrated | `R4-6` (Wave 2) |
| `NotificationsController.cs` | 4 | Tenant Member | Not migrated | `R4-6` (Wave 2) |
| `OnboardingController.cs` | 4 | Tenant HR | Not migrated | `R4-6` (Wave 3) |
| `ReportingLinesController.cs` | 4 | Tenant HR/Admin | Not migrated | `R4-6` (Wave 3) |
| `RolePermissionsController.cs` | 3 | Tenant Admin | Not migrated | `R4-6` (Wave 2) |
| `TaskDependenciesController.cs` | 3 | Tenant Member | Not migrated | `R4-6` (Wave 2) |
| `UserPermissionsController.cs` | 3 | Tenant Admin | Not migrated | `R4-6` (Wave 2) |
| `CompaniesController.cs` | 2 | Tenant Admin | Not migrated | `R4-6` (Wave 2) |
| `PlatformPlansController.cs` | 2 | Platform SuperAdmin | Not migrated | `R4-6` (Wave 4) |
| `PlatformSubscriptionsController.cs` | 2 | Platform SuperAdmin | Not migrated | `R4-6` (Wave 4) |
| `SettingsController.cs` | 2 | Tenant Admin | Not migrated | `R4-6` (Wave 2) |
| `TenantExportController.cs` | 2 | Tenant Admin | Not migrated (streaming JSON/CSV, no R2) | `R4-6` (Wave 4) |
| `BillingWebhooksController.cs` | 1 | External HMAC webhook | Not migrated | `R4-6` (Wave 4) |
| `OrgChartController.cs` | 1 | Tenant Member | Not migrated | `R4-6` (Wave 3) |
| `PlatformAuditLogsController.cs` | 1 | Platform SuperAdmin | Not migrated | `R4-6` (Wave 2) |
| `SearchController.cs` | 1 | Tenant Member | Not migrated (D1 bounded LIKE/FTS) | `R4-6` (Wave 2) |
| `TenantEntitlementsController.cs` | 1 | Tenant Admin | Not migrated | `R4-6` (Wave 4) |
| `TenantUsageController.cs` | 1 | Tenant Admin | Not migrated (maps to `tenant_quotas` DO) | `R4-6` (Wave 2) |
| `BaseApiController.cs` | 0 | Abstract base | N/A | N/A |
| **TOTAL** | **`235`** | — | **~19 routes live/partial + `501` stubs** | **All accounted for** |
