# Cloudflare Real Testing Strategy & Component Release Gates (Revision 3)

**Status:** REVISION 3 — MANDATORY SEQUENTIAL VALIDATION POLICY · **Date:** 2026-12-21
**Parent:** [Master Plan](TASKTUNE_ENTERPRISE_SCALABILITY_MASTER_PLAN.md)

> [!CAUTION]
> **A component is NOT complete because code compiles, mocks pass, unit tests pass, a local dev server starts, or a deploy command succeeds.** Every component must pass its real target-runtime tests before proceeding to the next component. Any tenant-isolation failure is a **Severity-0 release blocker**.

## 1. Strict Result Status Taxonomy

Every test item in every phase report must carry **exactly one** status:

| Status | Meaning | Counts toward gate exit? |
|---|---|---|
| **`PASS`** | Executed successfully in the **actual target environment** with saved command output/receipt | **Yes** |
| **`PASS (Local only)`** | Executed locally (CPython / Node 24 / SQLEXPRESS) — **explicitly NOT proof of Cloudflare runtime behavior** | Only for local-scope gates; **never** satisfies live Cloudflare gates |
| **`FAIL`** | Executed and failed acceptance criteria | **NO — blocks progression** |
| **`BLOCKED`** | Could not run due to missing account access, CLI, resource provisioning, or owner approval | **NO — blocks progression until unblocked or explicitly deferred by owner** |
| **`NOT RUN`** | Not yet executed | **NO** |

## 2. Seven Testing Levels (A–G)

- **Level A — Local Unit & Logic:** Pure business logic, Zod/Pydantic validation, crypto vectors, SQL translation logic, error handling, repository query-builder lint.
- **Level B — Target Runtime Compatibility:** Execute actual TS/Hono Workers and actual **5 Python agents** (with real `langgraph`, `fastapi`, `pydantic`, `provider_egress.py`, `pypdf`) on `workerd`/Miniflare locally and **real Cloudflare Free Workers** in ES-2 (`wrangler`/`pywrangler`). Measure CPU ms, RAM MB, bundle MiB, startup ms.
- **Level C — Real Cloudflare Service Integration:** Isolated free-tier test resources (test D1 DB, test DO, test Vectorize index, test Queue, test Workflow, test Pages preview). Test real `db.batch()` atomicity, partial failures, concurrency, Time Travel bookmark restore, Queue DLQ, Vectorize pre-filters.
- **Level D — Browser E2E (Playwright):** Against actual deployed `*.pages.dev` preview wired to `*.workers.dev` test API. Happy paths + error paths + auth expiry + refresh + concurrency.
- **Level E — Security & Multi-Tenant Isolation:** Full `TI-01..TI-17` + Cloudflare-specific `TI-CF-01..TI-CF-06` across auth, D1, DO, KV, Vectorize, Queues, Workflows, Service Bindings, external LLM egress/SSRF, secret redaction.
- **Level F — Quota-Aware Performance:** Arrival-rate and concurrency tests sized so daily Free limits are observed without uncontrolled burnout. Measure p50/p95/p99, CPU ms, D1 row reads/writes, queue lag, external LLM latency, Jain per-tenant fairness, quota-exhaustion graceful 503.
- **Level G — Failure & Recovery:** Simulate Worker errors, D1 errors, Queue retries/DLQ, duplicate messages, invalid HMAC envelopes, external LLM 401/429/500/timeouts, Vectorize failure fallback, quota exhaustion, Worker version rollback, Pages rollback, and D1 Time Travel restore + data consistency check.

## 3. Mandatory Per-Component Gate Template (All 11 Fields)

No component may proceed until all 11 fields are evidenced:

| Component | Scope & Dependencies | Unit (A) | Runtime/Integration (B–C) | Security (E) | Perf (F) | Failure/Recovery (G) | Acceptance Criteria | Evidence Artifact | Rollback | Go/No-Go |
|---|---|---|---|---|---|---|---|---|---|---|
| **C1. Password Security (`BCrypt` → `PBKDF2`)** | Dual verifier + progressive migration; depends on ES-1 | Cross-vectors vs `.NET BCrypt.Net` & WebCrypto PBKDF2 `100k` | **Real Cloudflare Free CPU bench** (`$2b$11` vs PBKDF2 `100k`) | Timing-safe compare, reject tampered/weak params, brute-force DO limit | CPU ms p95/p99 ≤ 10 ms Free cap | Reject corrupted hash fail-closed; preserve existing BCrypt hashes | Zero password lockouts; no hash weakening | `es-2/password-bench.json` + TRX | Keep BCrypt-only / ES-2 `BLOCKER` | **ES-2 Gate** |
| **C2. BYOK Keyring & All 11 LLM Providers** | `enc:v1/v2` AES-GCM + `llm_factory` + `provider_egress`; depends on C1 | Byte-exact `.NET AesGcm` ↔ WebCrypto decrypt/encrypt | Wire harness + live test **all 11 providers** (`groq`..`custom`, Ollama separately) | SSRF block private IPs, cookie strip, key redaction (`gsk_*`, `sk-*`, `sk-ant-*`) | Wait time = 0 ms CPU; timeout handling | 401/429/500/timeout ⇒ explicit error, **no fake 200** | **11/11 providers tested**; Ollama LAN limit documented | `es-7/providers-11-matrix.json` | Revert provider adapter / feature flag | **ES-2 / ES-7 Gate** |
| **C3. Python Agents (Actual 5)** | `agent1..5`, `LangGraph`, `FastAPI`, `Pydantic`, `pypdf`; depends on C2 | Existing 48 pytest + ES-2 async tests | Real `pywrangler` bundle & deployed Free Python Worker | `X-TaskTune-Service-Key` + HMAC envelope replay/expiry | Startup < 1 s, RAM < 128 MB, bundle < 64 MiB | Provider outage, invalid schema, malformed PDF | All 5 real agents run without `ThreadPoolExecutor`/sockets | `es-2/python-bundle-report.json` | Pure-Python state runner or TS port | **ES-2 / ES-7 Gate** |
| **C4. D1 Schema, DAL & `db.batch()` Reliability** | 43 entities, 22 migrations, `W1–W5` workloads; depends on ES-2 | Migration SQL lint + schema diff | Real D1 `db.batch()` partial-failure rollback, concurrency, `W1–W5` | Composite FK `(company_id, id)`, static lint blocking raw SQL, TI-06..08 | Row reads/req vs 5M/day cap; ≤50 queries/req | Reject `BEGIN/COMMIT`; Time Travel restore + checksum | Zero partial writes; zero cross-tenant reads/writes | `es-5/d1-workloads.json` + restore log | Time Travel bookmark | **ES-5 Gate** |
| **C5. Core API Worker (TS/Hono, 235 actions)** | Domain-by-domain migration (vertical slices); depends on C4 | Route/DTO validation tests | Real deployed Hono Worker + real D1 | TI-01..05, RBAC, IDOR, XSS, SQLi | p95/p99 per endpoint class, CPU ≤ 10 ms | Error boundary JSON, correlation ID | 100 % active routes covered (uploads/billing deferred marked 501) | `es-3/route-parity.csv` | `wrangler rollback` | **ES-3 / ES-4 Gate** |
| **C6. Auth, JWT, MFA & Admin Recovery** | Login, refresh rotation, reuse detection, TOTP, admin reset; depends on C1, C5 | Token/TOTP/reuse unit tests | Deployed preview login/refresh/revoke | Expired/tampered JWT, reuse revoke, admin-reset audit, TI-04/05 | Login CPU ≤ 10 ms | Lockout, DO counter reset, session revocation | Zero auth bypass; zero arbitrary outbound email | `es-4/auth-e2e.json` | Revoke signing key / rollback | **ES-4 Gate** |
| **C7. Durable Objects & KV** | Per-tenant rate limit, ThreatGuard, quota guard, config cache; depends on C5 | Sliding/token-bucket logic | Real SQLite DO concurrency + KV read-mostly | `idFromName` tenant isolation, DTO `companyId` assert, TI-09 / TI-CF-03 | Latency + 100k DO req/day & 1k KV writes/day checks | DO error fail-closed for auth; KV fail-open to D1 | Noisy tenant 429; victim unaffected | `es-9/do-fairness.json` | Disable KV cache / local fail-closed | **ES-6 / ES-9 Gate** |
| **C8. Vectorize & RAG** | Corpus, embeddings, `companyId` pre-filter, EN+AR recall; depends on C4, C2 | 384-d fallback parity vs C# | Real Vectorize upsert/search/delete + D1 re-check | TI-10 + zero B chunk leakage on identical queries | Stored dims ≤ 5M; search p95 | Vectorize down ⇒ explicit no-retrieval notice (no fake data) | EN+AR retrieval benchmark recorded; caps enforced | `es-8/vectorize-eval.json` | Rebuild from D1 `KnowledgeChunks` | **ES-8 Gate** |
| **C9. Queues, Workflows & Cron** | Outbox, RAG ingest, long reports, quota rollup; depends on C4, C7 | Message schema + HMAC tests | Real Queue enqueue/consume/retry/DLQ + Workflow checkpoints | HMAC envelope tampering TI-CF-05, duplicate delivery | Ops/day ≤ 10k, steps/day ≤ 3k, CPU ≤ 10 ms/step | Poison message → DLQ; duplicate → idempotent no-op | Zero lost jobs; zero cross-tenant execution | `es-9/queues-wf.json` | Pause consumer / Cron | **ES-9 Gate** |
| **C10. Observability & Cost Guardrails** | Workers Logs, Analytics, quota ledger (70/85/95 %); depends on C5 | Redaction regex unit tests | Real Workers Logs query + simulated 70/85/95 % quota | TI-15 canary secret/PII absence | Logging CPU overhead | Quota ≥ 95 % returns 503 + `Retry-After` | Zero secrets in logs; quota shed verified | `es-10/obs-canary.json` | Disable non-essential logs | **ES-10 Gate** |
| **C11. Frontend on Pages (`*.pages.dev`)** | React 19/Vite 6, CSP, `_redirects`, API base URL; depends on C5–C10 | ESLint + Vitest (20+ tests) + Vite build | Deployed Pages preview + Playwright E2E | CSP/XSS, cookie/CSRF, session expiry | Bundle size + Web Vitals smoke | API 503/429/quota-exhausted UX, refresh recovery | All critical browser flows pass on preview | `es-12/playwright.json` | Instant Pages rollback | **ES-12 Gate** |

## 4. Final Pre-Production E2E Checklist & Go/No-Go Gate (ES-12)

Production deployment remains **`NO-GO`** until **every single item below is `PASS` on the exact release candidate** and the **owner explicitly approves deployment**:

- **Core functionality:** admin provisioning, login/logout, JWT refresh + reuse revocation, MFA/TOTP, admin-assisted recovery, tenant/user/role management, core CRUD (tasks, projects, subtasks, bugs, comments, HR, leave, attendance, payroll maker-checker), all 5 AI agents, all 11 external LLM providers + BYOK key handling, provider failures/timeouts, conversations, direct-text RAG ingestion & EN+AR retrieval, Vectorize filtering, Queues/Workflows processing, rate limiting, and explicit `501` disabled response for deferred file uploads/arbitrary email.
- **Security:** auth bypass, authz bypass, **all `TI-01..TI-17` + `TI-CF-01..TI-CF-06` cross-tenant tests**, IDOR, API key/secret leakage, SQLi, XSS, CSRF, rate-limit bypass, SSRF on custom LLM URLs, session handling.
- **Reliability:** D1 errors, `db.batch()` rollback, external LLM outages, Worker errors, Queue retries/DLQ, duplicate jobs, timeouts, quota exhaustion (70/85/95 %), D1 Time Travel restore drill + integrity checksums, Worker & Pages rollback rehearsal.
- **Performance:** baseline, normal, peak, burst, concurrent tenants, AI-heavy, job bursts, D1 contention, Vectorize search, quota consumption vs Free limits (`p50/p95/p99`, CPU ms, D1 row reads/writes).
- **Hard Zero-Cost Gate:** verified Free-only Cloudflare account configuration; **no R2 subscription**, **no Workers Paid plan**, **no automatic overage possible**, **no custom domain purchase**, **zero unresolved Sev-0 or Sev-1 defects**.
