# Current Architecture and Bottleneck Assessment (Revision 3)

**Status:** REVISION 3 — VERIFIED READ-ONLY BASELINE (`2026-12-21`) · **Parent:** [Master Plan](TASKTUNE_ENTERPRISE_SCALABILITY_MASTER_PLAN.md)
*Revision 2 assessment (focused on scaling the legacy .NET/Docker stack) is preserved in `_revision-2-archive/CURRENT_ARCHITECTURE_AND_BOTTLENECK_ASSESSMENT.md`.*

## 1. Verified Repository State (`2026-12-21`) `[Repo]`

| Item | Observed State | Matches Prior Report? |
|---|---|---|
| Reference worktree / branch | `E:\TaskTune\tasktune-ai-remediation` · `feat/production-remediation` | Yes |
| HEAD | `12a7bd59d23bb4cd0776c7b1bc08ade47f60fd53` (`12a7bd5`: *"test: add Phase 8.1 verification evidence"*) | Yes |
| Ahead/behind | **21** commits ahead of `origin/feat/production-remediation` | Yes |
| Pre-existing working tree | `M docs/security/endpoint-authorization-matrix.csv`, `M tasktune-agents/agent1_chatbot/nodes.py`, `?? docs/engineering/PHASE-8-PRODUCTION-READINESS-PLAN.md`, `?? docs/engineering/enterprise-scalability-plan/` | Yes (protected files untouched) |
| Divergent worktree | `E:\TaskTune\tasktune-ai` · `feat/p2-ops-load-zap` @ `8dcf1be` (0 ahead) | Yes (untouched) |
| Protected SHA-256 #1 | `endpoint-authorization-matrix.csv` = `A01DF428A953B17490BD2D2714C536951409F5890BB6F10FA481C55B5B290119` | **Unchanged** |
| Protected SHA-256 #2 | `tasktune-agents/agent1_chatbot/nodes.py` = `35B82D5876C4B466CF7E617B11849FD05B456CF67061FF304DB38EAC63DB85ED` | **Unchanged** |
| Phase 8.1 status | Scoped local verification passed; **owner review pending** | Yes |
| Phases 8.2–8.13 status | **Not authorized; not started** (`FINAL_RELEASE_GATE_MATRIX.md`) | Yes |
| Local toolchain | Node `v24.19.0`, npm `11.17.0`, Python `3.12.10`, `uv 0.12.15`, .NET `11.0.100-rc.1.26425.128` (`net10.0` target). **`wrangler` and `pywrangler` are NOT installed.** | Confirmed |

## 2. Actual Codebase Inventory (Ground Truth for Cloudflare Migration) `[Repo]`

| Subsystem | Verified Size & Technology | Key Migration Facts |
|---|---|---|
| **Core Backend** (`tasktune-backend/TaskTuneAPI/`) | ASP.NET Core 10 (`net10.0`), 226 `.cs` files (~39,700 LOC incl. 60 test files), **45 `*Controller.cs` files** (**44 route-bearing + `BaseApiController`**), **235 actions** | C# cannot run on Workers Free → rewrite core API to TypeScript + Hono (`CFADR-002`). |
| **ORM & Database** (`TaskTuneDbContext.cs`, `Script Database/Migrations/`) | EF Core 10 SqlServer, **43 `DbSet<T>` entities**, **22 numbered migrations** (1,938 lines) | **0** stored procedures, **0** triggers, **0** views, **0** SQL functions, **0** JSON functions. Contains: 44 `IDENTITY`, 103 `DATETIME2`, 6 `UNIQUEIDENTIFIER`, 1 `SEQUENCE` (`dbo.BillingInvoiceNumberSeq`), `ROWVERSION` in 7 migrations (002, 003, 007, 010, 016, 017, 023), 52 `CHECK`, 24 `DECIMAL`, 8 `BEGIN TRAN`, 13 `NVARCHAR(MAX)`, 1 `VARBINARY(MAX)`. |
| **Raw-SQL Transactional Services** | `TenantAiQuotaReservationService.cs`, `TenantSeatCapacityService.cs`, `TenantStorageCapacityService.cs`, `CommunicationOutboxWorker.cs` | Use `BeginTransaction(Serializable/ReadCommitted)` and `UPDLOCK/HOLDLOCK/READPAST` → **must redesign** for D1 `db.batch()` (`[P19]`). |
| **Auth & Crypto** | `BCrypt.Net` (default cost 11; 5 `HashPassword` call sites + `AuthService.cs:65` verify), HS256 JWT (`sub`, `email`, `jti`, `companyId`), RFC 6238 `TotpMfaService`, `AIConfigurationStore.cs` `AesGcm` (`enc:v1:`, `enc:v2:<keyId>:`, `[12B nonce][16B tag][ct]`) | **BCrypt** risks exceeding 10 ms Free CPU cap (`CFADR-005`). `AesGcm` maps cleanly to WebCrypto with tag-byte reordering. |
| **Tenant Isolation Today** | Single unnamed combined EF filter (`!IsDeleted && CompanyId == TenantIdOrDefault`); **145 `IgnoreQueryFilters()`** hits in 31 files; 35 raw-SQL hits in 10 files | Moving to D1 removes EF filters and never had DB RLS → requires strict `TenantScopedD1Repository` + static CI lint + 23 Sev-0 negative tests. |
| **Redis** | `StackExchange.Redis`: used **only** for `RedisDistributedRateLimitStore` and `RedisThreatGuardCounterStore` (no data cache) | Cleanly maps to **SQLite Durable Objects** (`CFADR-006`). |
| **Qdrant & RAG** | `qdrant/qdrant:v1.13.4` single collection, cosine, `companyId`/`collectionId` payload `must` pre-filter, `topK` 1–20; `KnowledgeEmbeddingService` uses BYOK remote embeddings or **384-d EN+AR deterministic feature-hash fallback** | Maps to **Vectorize** (5M stored-dim Free cap!) + preserved BYOK embeddings + ported 384-d fallback. |
| **Python AI Agents (5)** | 54 `.py` files (~4,100 LOC): `agent1_chatbot`, `agent2_task_guidance`, `agent3_progress_tracking`, `agent4_Report_Agent`, `agent5_email` | Uses `fastapi==0.165.0`, `langgraph==1.2.24`, `langchain==1.5.2`, `pydantic==2.14.4`, `openai==3.60.0`, `groq==1.7.0`, `httpx==0.29.0`, `httpcore==1.0.9`, `pypdf==7.2.0` (`imap-tools==1.16.0` unused!). **23 `.pyd` native extensions** exist in `.venv-remediation`. |
| **External LLM & BYOK** | `tasktune_shared/llm_factory.py` supports **11 providers**: `groq`, `openai`, `anthropic`, `gemini`, `mistral`, `openrouter`, `together`, `deepseek`, `azure_openai`, `ollama`, `custom` | Preserved intact (`CFADR-003`). `provider_egress.py` raw TCP DNS-pinning & `loop.run_in_executor` must be dual-moded for Workers. |
| **Background Worker** | `CommunicationOutboxWorker` polls SQL every **2 s** (`43,200` polls/day) | **Must replace** with Queues + Workflows + 5–15 min Cron sweep so idle polling doesn't exhaust 100k Free req/day! |
| **Frontend** | React 19.1, Vite 6.3, 86 source files, 30 `lazy(` splits, built `dist` ≈ 2.1 MB | Fits **Cloudflare Pages** directly with zero rewrite. |
| **Files / ClamAV / Email / Billing** | `KnowledgeBlobStorageService` (25 MB cap, local or optional R2), `ClamAvMalwareScanner`, SMTP sender, Stripe/Paymob HMAC webhooks | Files/ClamAV/arbitrary email/billing **deferred** for `$0` pilot (R2 checkout overage risk, Containers N/A on Free, Email verified-only on Free). |
| **Streaming / WebSockets** | None in production controllers/agents (`demo.py` only) | Simplifies Workers migration. |

## 3. Specific Code-Level Blockers Discovered for Cloudflare Workers `[Repo]`

| ID | Sev | Finding | Exact Location | ES-2 Action |
|---|---|---|---|---|
| **CB-01** | **Critical** | `BCrypt.Net` cost 11 verification (~150–300 ms CPU typical) likely exceeds Workers Free **10 ms CPU/req** | `AuthService.cs:65` (+ 5 `HashPassword` sites) | Build dual BCrypt/WebCrypto-PBKDF2 verifier + benchmark on **real Free Worker** in ES-2 (`CFADR-005`). |
| **CB-02** | **Critical** | `ThreadPoolExecutor` + `loop.run_in_executor` inside async route (threads non-functional in Pyodide `[P17]`) | `agent4_Report_Agent/server.py:182` | Refactor to `await build_progress_agent().ainvoke()` in ES-2. |
| **CB-03** | **Critical** | `provider_egress.py` uses `socket.getaddrinfo`, `loop.run_in_executor`, and `httpcore` raw TCP IP pinning | `tasktune_shared/provider_egress.py` | Add Workers-runtime URL/IP-literal/hostname guard while keeping CPython pinning intact (ES-2). |
| **CB-04** | **High** | `agent1/2/3/5` invoke sync `.invoke()`; `AnthropicMessagesChatModel` lacks `_agenerate`; `usage_metadata.py` lacks `ainvoke_structured_with_usage` | `llm_factory.py`, `usage_metadata.py`, `agent1..3,5` | Add async methods in ES-2; redact `sk-ant-*`, `sk-or-*`, `Bearer` tokens. |
| **CB-05** | **High** | 23 transitive native `.pyd` extensions in `.venv-remediation` (`ormsgpack`, `xxhash`, `uuid_utils`, `jiter`, `tiktoken`, `orjson`, `zstandard`, `pydantic_core`, `regex`, etc.) | `.venv-remediation/Lib/site-packages` | Requires **real `pywrangler`** wheel resolution & 128 MB / 1 s startup test on Cloudflare Free (ES-2). |
| **CB-06** | **High** | `ollama` default `http://localhost:11434/v1` unreachable from Cloudflare edge | `llm_factory.py:27` | Preserve provider; fail with clear message on Workers if loopback/LAN URL supplied; test separately. |
| **CB-07** | **High** | 4 SQL services use `BeginTransaction` + `UPDLOCK/HOLDLOCK/READPAST` (unsupported in D1 `[P19]`) | Quota, Seat, Storage, Outbox services | Redesign as atomic `db.batch([...])` + conditional SQL; prove `W1–W5` in ES-2/ES-5. |
| **CB-08** | **Med** | `pypdf.PdfReader` imported at top-level of `agent1_chatbot/server.py:15` | `agent1_chatbot/server.py` | Lazy-import so `/api/chat` pays zero startup penalty; PDF upload deferred in `$0` pilot. |
| **CB-09** | **Med** | `CommunicationOutboxWorker` 2 s poll loop wastes ~43.2k req/day on Free | `CommunicationOutboxWorker.cs` | Replace with Queue push + 5–15 min Cron sweep. |
| **CB-10** | **Med** | `deploy/monitoring/alerts.yml` references unemitted Prometheus metrics; no correlation-ID middleware in API | `TaskTune.API.csproj`, `alerts.yml` | Replaced by Workers Logs + Analytics + D1 quota ledger (`CFADR-010`). |

## 4. Revision 2 Findings Reclassification

| Rev 2 Finding | Status in Revision 3 |
|---|---|
| F-01 (No SQL Server RLS) | **Superseded by `D-03`:** D1 has no RLS; replaced by app-enforced isolation + 23 Sev-0 tests |
| F-02..F-04 (`IgnoreQueryFilters`, write guard, raw SQL) | **Carried forward** into D1 `TenantScopedD1Repository` + CI lint allow-list |
| F-05 (Unwired observability) | **Carried forward** as `CB-10` → Workers Logs + quota ledger |
| F-06 (Per-process limits) | **Resolved by design** via per-tenant SQLite Durable Objects (`CFADR-006`) |
| F-07 (ClamAV coupled to `/ready`) | **Resolved by design** (ClamAV deferred in `$0` pilot; split health routes retained) |
| F-08 (Sync AI blocking threads) | **Mitigated on Workers** (network wait = 0 ms CPU) + Queues/Workflows for reports |
| F-09 (Single replica / shared service key) | **Resolved by design** (serverless auto-scaling + internal Service Bindings + HMAC envelope) |
| F-10 (SQL pool 4×200) | **Superseded** (D1 has no ADO.NET connection pool; governed by 50 queries/req & 5M reads/day) |
| F-11 (Redis `noeviction` SPOF) | **Superseded** by SQLite Durable Objects |
| F-12..F-13 (Local volume / Docker SPOFs) | **Superseded** by Cloudflare Pages/Workers/D1; R2 deferred |
| F-16 (Qdrant single node, skipped test) | **Superseded** by Vectorize (`ES-8`); 5M stored-dim cap is new constraint |
| F-17 (No deploy automation / missing limits) | **Resolved by design** via Wrangler/Pages Git deploys + platform caps |

## 5. Strengths Preserved from Legacy Repo

- 235-action route-authorization matrix (`docs/security/endpoint-authorization-matrix.csv`, protected).
- Fail-closed tenant design, atomic quota reserve/settle/refund semantics, payroll maker-checker.
- Byte-exact `enc:v1/v2` AES-GCM BYOK keyring design + 11-provider factory + DNS-pinning guard (for CPython).
- Hardened prompt untrusted-data delimiters (`agent1_chatbot/nodes.py`, protected) and zero fake-200 error policy.
- 384-d deterministic EN+AR fallback embedding algorithm.
- Receipt/manifest-based verification culture established in Phase 8.1.
