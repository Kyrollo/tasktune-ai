# TaskTune AI — Revision 4 Master Plan: Full Cloudflare Workers Free Migration

**Date:** `2026-12-21` · **Branch:** `feat/production-remediation` (`12a7bd5`) · **Status:** **AUDIT ONLY — AWAITING OWNER REVIEW BEFORE IMPLEMENTATION**
**Rollback Reference:** Revision 3 (`docs/engineering/enterprise-scalability-plan/*.md`) remains **completely intact and unmodified**.
**Recurring Infrastructure Target:** **Strict `$0.00/month`** (Cloudflare Free only; no billing, no domain purchase, no R2, no Vectorize, no Containers, no external VMs/PaaS, no `.NET` runtime, no persistent CPython/Uvicorn, no Cloudflare Tunnel).

> [!CAUTION]
> **Hard Feasibility Warning (Evidence-Based):** Running the **unmodified** `.NET` BCrypt `$2a$11$` algorithm and the **current** Python Workers (`Pyodide`) stack inside Cloudflare Workers Free's **`10 ms` CPU/request** hard limit is **NOT guaranteed reliable**. Our live `wrangler tail` measurements on Cloudflare Free recorded:
> - Pure-JS `BCrypt` cost `11` (hash+verify pair): **`433 ms` CPU** (~`200–216 ms` single verify — **~20× over `10 ms`**).
> - WebCrypto `PBKDF2-HMAC-SHA256` (`100,000` iter — `workerd` hard cap, **6× below OWASP `600,000`**): **`39 ms` pair** (~`19.5 ms` single verify — **~2× over `10 ms`**).
> - Slim zero-`langgraph` Python Worker (`12.0 MiB`, `17` pkgs, `n=30` tail): **`p50 = 14 ms`**, **`p95 = 78 ms`**, **`max = 124 ms`**, **`avg = 24.27 ms`**, **`43.3 %` ≤ `10 ms`**.
> - `langgraph.graph.StateGraph.ainvoke()`: **`1,957 ms` CPU deadlock / HTTP `1101`**.
> - Lazy `import pypdf`: **`1,038 ms` CPU**.
>
> All six Revision 4 documents separate **measured live evidence**, **verified repo facts**, and **unresolved architectural blockers** requiring owner decision before `R4-1` begins.

---

## 1. Strategic Architecture Target (Revision 4)

```mermaid
flowchart LR
  SPA["Cloudflare Workers Static Assets<br/>(React 19 / Vite 6 SPA, *.workers.dev)"] --> API["TypeScript Cloudflare Worker<br/>(Auth, BCrypt*, JWT, RBAC, Tenant Isolation,<br/>HMAC + Nonce Replay, Quota, RAG V3.1)"]
  API --> D1["Cloudflare D1 (SQLite)<br/>Composite (company_id, id) FKs<br/>20+ tables, NO Vectorize"]
  API --> DO["SQLite Durable Objects<br/>Rate Limit, Nonce Cache, Quota Ledger"]
  API -->|"Signed internal dispatch<br/>(or local TS module)"| AGT["Agent Runtime:<br/>Python Workers (Pyodide)* OR<br/>TS Workers (after parity gate)"]
  AGT --> LLM["All 11 External BYOK LLM APIs<br/>(Tenant-billed HTTPS egress;<br/>Ollama requires public HTTPS tunnel)"]
```

*\*Subject to explicit owner sign-off on the two `10 ms` CPU blockers in [`R4_RISK_REGISTER.md`](R4_RISK_REGISTER.md) (`R4-RISK-01` BCrypt / OWASP password policy, `R4-RISK-02` Pyodide Python CPU spikes).*

### Explicit Exclusions (`$0.00/mo` Hard Constraint)
- **NO** Containers, VMs, or persistent external servers.
- **NO** `.NET` Gateway runtime or ASP.NET Core host.
- **NO** Uvicorn or persistent CPython server.
- **NO** Cloudflare Tunnel (`cloudflared`) infrastructure dependency *(note: tenants self-hosting `ollama` must still expose their own public HTTPS endpoint)*.
- **NO** Vectorize *(excluded per Revision 4 mandate; RAG V3.1 uses D1 + deterministic JS BM25 + 384-d feature-hash vectors)*.
- **NO** R2 Object Storage *(requires checkout flow with auto-billed overage; binary uploads return explicit `501`)*.
- **NO** custom domain purchases (`*.workers.dev` only) or paid Cloudflare Workers plans.

---

## 2. Preserved Assets & Immutable Baselines

| Asset | Current State | R4 Handling |
|---|---|---|
| **Revision 3 docs & archive** | `docs/engineering/enterprise-scalability-plan/` (18+ docs + `_revision-2-archive/`) | **Untouched rollback reference** |
| **RAG V2 baseline** | `workers/api/src/services/rag_engine_v2_baseline.mjs` (`5C80877A...`) | **Frozen / immutable** |
| **RAG V3 baseline** | `workers/api/src/services/rag_engine_v3_baseline.mjs` (`EF7F00DF...`) | **Frozen / immutable** |
| **RAG V3.1 active pilot** | `workers/api/src/services/rag_engine.mjs` (`89CB1264...`) | **Frozen / immutable** |
| **Holdout V1** | `workers/api/tests/es8_rag_holdout_eval.test.mjs` (`5E68A2C3...`) | **Frozen / immutable** |
| **Holdout V2** | `workers/api/tests/es8_rag_holdout_v2_eval.test.mjs` (`9228F535...`) | **Frozen / immutable** |
| **Protected files** | `docs/security/endpoint-authorization-matrix.csv` (`A01DF428...`)<br/>`tasktune-agents/agent1_chatbot/nodes.py` (`35B82D58...`) | **Read-only / verified unchanged** |
| **D1 Migrations `0001`–`0004`** | `tasktune-es2-test` (`56aa4dbe-...`, `0.21 MB`, `20` tables, `PRAGMA foreign_key_check=[]`) | **Preserved & extended incrementally** |
| **All 5 Agents + 11 LLM Providers** | `tasktune-agents/` + `PureAsyncStateRunner` + `direct_llm_http.py` | **Parity-preserved** (no silent removals) |

---

## 3. Repository Ground-Truth Summary (`R4-0` Audit)

- **Legacy `.NET 10` API:** `45` controller files, **`235` `[Http*]` actions** (`BaseApiController.cs` has `0`). Already migrated/stubbed in `workers/api/src/app.mjs`: ~**19** core slice routes (Health, Projects, Tasks, Subtasks, Comments, Conversations, Knowledge RAG, Agent Proxy, Users read, AI Configs, Audit/Outbox reads, explicit `501` deferred endpoints). Remaining to map/implement: **~216** actions across HR, Leave, Payroll, Attendance, Shifts, Billing, Platform Admin, Reports, Onboarding, Evaluations, Communications, OrgChart, SecurityCenter, etc. (detailed in [`R4_COMPATIBILITY_MATRIX.md`](R4_COMPATIBILITY_MATRIX.md)).
- **Python Agents:** `5` agents (`agent1_chatbot`, `agent2_task_guidance`, `agent3_progress_tracking`, `agent4_Report_Agent`, `agent5_email`), **`23` native `.pyd` extensions** in the desktop venv, `3` remaining `langgraph` imports in backward-compat `graph.py`/`progress_agent.py` paths, `6` `langchain` imports across node/prompt/factory files, `1` `pypdf` import in `agent1_chatbot/server.py`. All 5 agents already have working `PureAsyncStateRunner` entrypoints (`86/86` pytest `PASS`).
- **D1 Schema (`0001`–`0004`):** `17` declared tables in SQL migrations (`companies`, `users`, `refresh_tokens`, `projects`, `tasks`, `task_comments`, `ai_configurations`, `outbox_events`, `audit_logs`, `sequences`, `schema_migrations`, `subtasks`, `ai_conversations`, `ai_messages`, `knowledge_collections`, `knowledge_chunks`, `tenant_quotas`) plus Cloudflare/SQLite internal tables (`20` total remotely).
- **No paid services required:** Confirmed for `$0.00/mo` **only** within Free daily quotas and **subject to** owner decisions on `BCrypt` CPU risk, `Pyodide` CPU risk, `ollama` public HTTPS requirement, and deferred binary PDF/email/R2 capabilities.

---

## 4. Phased Migration Roadmap (`R4-0` → `R4-9`)

| Phase | Scope | Explicit Entry Gate | Explicit Acceptance Criteria |
|---|---|---|---|
| **`R4-0`** *(Current)* | Repository, dependency, endpoint, provider, CPU, and risk audit (6 docs) | Owner request | All 6 R4 docs delivered; zero code/Git/billing mutations; protected SHA-256s unchanged. |
| **`R4-1`** | Cloudflare Free PoC: live concurrency burst tests for (a) password hashing decision (Option A/C/D), (b) TS vs Pyodide CPU for Agent 1, (c) Workers Static Assets serving, (d) nonce-based replay DO | Owner approves R4 audit + password policy direction | Measured `wrangler tail` `cpuTime` (`n>=30`, concurrency `1/2/5/10`) documented for login, Agent 1, and static asset routes; **zero** unmeasured claims. |
| **`R4-2`** | TypeScript Gateway migration: move HMAC + `agentKey` + nonce replay protection, `PasswordHasherPort`, JWT, RBAC, tenant context, `BYOK enc:v2:`, and quota guard into single TS Worker | `R4-1` PASS + owner approves password strategy | All `401`/`403`/`413`/`400`/replay/`k1→k2` tests PASS live; constant-time HMAC includes `agentKey` + unique nonce; zero `.NET` dependency on auth/API path. |
| **`R4-3`** | Python Worker compatibility & **Agent 1** port (`Pyodide` slim worker vs TS module equivalence decision) | `R4-1` runtime selection + `R4-2` PASS | Agent 1 parity dataset PASS (input norm, state, prompt, provider payload, output, EN/AR, error handling); `cpuTime` profile recorded live. |
| **`R4-4`** | **Agents 2–5** migration (`task_guidance`, `progress_tracking`, `Report_Agent`, `email`) + all 11 LLM providers verified | `R4-3` PASS | Independent parity datasets PASS for Agents 2–5; all 11 providers format/auth/SSE/retry/redaction PASS; `ollama` LAN limitation enforced cleanly. |
| **`R4-5`** | **RAG V3.1** migration & parity verification (NO Vectorize; D1 + JS BM25 + 384-d hash vectors; CPU bound check on max 500 chunks/tenant) | `R4-2` PASS | Exact match against frozen V3.1 checksums & Holdout V1/V2/Dev metrics; `0` cross-tenant leaks; `cpuTime` measured on max-chunk search; PDF upload stays explicit `501` unless safe JS text parser approved. |
| **`R4-6`** | D1 schema expansion & complete API migration (phased batches covering remaining ~216 `.NET` actions; composite `(company_id, id)` FKs + static tenant lint) | `R4-2` + `R4-5` PASS | Every legacy endpoint classified `IMPLEMENTED`, `DEFERRED_501`, or `REMOVED_BY_OWNER`; 100 % D1 tenant-isolation lint `PASS`; zero cross-tenant mutation test failures. |
| **`R4-7`** | Frontend integration on **Cloudflare Workers Static Assets** (`*.workers.dev`) replacing legacy API base URL, handling `501` deferred features & quota banners | `R4-6` core slices PASS | React 19/Vite 6 build served via Workers Static Assets (`wrangler.toml` `[assets]`); Playwright E2E core flows PASS; zero provider secrets in frontend bundle. |
| **`R4-8`** | Quota, load, and security verification (`70%`/`85%`/`95%` live quota pipeline, `TI-01..17` + `TI-CF-01..06`, D1 Time Travel restore drill, secret redaction audit) | `R4-4` + `R4-5` + `R4-7` PASS | Live `70/85/95%` quota test PASS with health endpoints `200 OK`; `0` Sev-0 tenant-isolation failures; D1 restore drill verified with `PRAGMA foreign_key_check=[]`. |
| **`R4-9`** | Full Cloudflare Free deployment (`*.workers.dev`) & operational verification | `R4-8` PASS + **explicit owner Go-Live sign-off** | All E2E flows verified live; billing confirmed **`$0.00/mo`** (no Paid plan, no R2, no domain purchase); runbook & rollback to Rev 3 documented. |

---

## 5. Immediate Owner Decisions Required Before `R4-1`

1. **Password Hashing (`R4-RISK-01`):** Pure-JS `BCrypt $2a$11$` (~`200–216 ms` CPU) and `PBKDF2-100k` (~`19.5 ms` CPU, 6× below OWASP `600k`) both exceed the Free **`10 ms`** cap. Approve which path to test in `R4-1`:
   - **Option A:** Retain `BCrypt $2a$11$` in TS Worker (meets OWASP, relies on Free soft burst, `Error 1102` risk under concurrent logins).
   - **Option C:** Peppered `PBKDF2-100k` (`PASSWORD_PEPPER` Worker Secret + DO lockout + MFA, requires documented OWASP exception).
   - **Option D:** Chained `6 × 100k` WebCrypto `PBKDF2` + pepper (meets OWASP `600k`, ~`117 ms` CPU — relies on Free soft burst).
2. **Agent Runtime Strategy (`R4-RISK-02`):** Approve testing **TypeScript Workers LLM orchestrators** (proven `0–2 ms` CPU) side-by-side against **Pyodide Python Workers** (measured `p50=14 ms, p95=78 ms`) in `R4-1`, selecting per-agent strictly via parity + CPU evidence.
3. **Scope of the ~216 Remaining `.NET` Actions (`R4-RISK-05`):** Confirm priority waves (Core SaaS first vs HR/Payroll/Leave/Billing parity) and explicitly approve which non-Free capabilities stay **`501 DEFERRED`** (binary PDF uploads, ClamAV, arbitrary outbound email, Stripe live webhooks if external keys absent).
