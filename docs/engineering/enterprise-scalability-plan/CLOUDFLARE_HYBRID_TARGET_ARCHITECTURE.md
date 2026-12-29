# Cloudflare-Only Hybrid Target Architecture (Revision 3)

**Status:** REVISION 3 — AUTHORIZED PLANNING BASELINE · **Date:** 2026-12-21
**Parent:** [Master Plan](TASKTUNE_ENTERPRISE_SCALABILITY_MASTER_PLAN.md)
**Decisions Implemented:** `D-01` (pilot + 12/24-month scenarios), `D-02` (Cloudflare-only, strict `$0/month`), `D-03` (shared D1, app-enforced isolation), `D-06` (pilot RTO/RPO 24 h), `D-14` (Git/Phase 8 preserved)
**Evidence Tags:** `[Repo]` · `[Primary Doc P#]` · `[AEKB E#]` · `[Estimate/Assumption]` · `[Runtime Status: PASS/FAIL/BLOCKED/NOT RUN]`

> [!IMPORTANT]
> **Strict Architectural Scope:** Cloudflare hosts 100 % of TaskTune application infrastructure at **$0/month recurring cost**. **External LLM provider APIs and tenant-configurable BYOK keys are explicitly preserved** — outbound `fetch()` calls to tenant-chosen LLM endpoints (Groq, OpenAI, Anthropic, Gemini, Mistral, OpenRouter, Together AI, DeepSeek, Azure OpenAI, Ollama, and custom OpenAI-compatible URLs) are tenant-billed API calls, **not** TaskTune infrastructure hosting. See [EXTERNAL_LLM_AND_BYOK_PRESERVATION_PLAN.md](EXTERNAL_LLM_AND_BYOK_PRESERVATION_PLAN.md).

## 1. Why a Hybrid Runtime Architecture?

Direct inspection of `E:\TaskTune\tasktune-ai-remediation` at `12a7bd5` `[Repo]` confirms:

- The existing **core API backend is ASP.NET Core 10 (C#)** — 45 `*Controller.cs` files (44 route-bearing controllers + `BaseApiController`), **235 controller actions**, 226 `.cs` files (~39,700 lines including 60 test files). `.NET 10` **cannot** execute on Cloudflare Workers without paid containers (which are unavailable on Workers Free `[Primary Doc P28]`).
- The existing **Python codebase consists solely of the 5 AI agent services** — 54 `.py` files (~4,100 lines), built with FastAPI `0.165.0`, LangGraph `1.2.24`, LangChain `1.5.2`, Pydantic `2.14.4`, HTTPX `0.29.0`, and `pypdf` `7.2.0`.
- The existing **frontend is React 19.1 + Vite 6.3** (86 source files, built `dist` ≈ 2.1 MB, 30 lazy-loaded splits).

Therefore, the technically sound Cloudflare-only hybrid architecture is:

| Layer | Target Cloudflare Service | Language / Runtime | Role | Gate / Status |
|---|---|---|---|---|
| **Frontend SPA** | Cloudflare Pages (`*.pages.dev`) | React 19 + Vite 6 (unchanged) | Static assets, preview deployments, SPA fallback, HTTPS | Unchanged codebase; deployed in ES-9 |
| **Core API** | Cloudflare Workers | **TypeScript + Hono** | Migrated 235 API actions, auth/JWT/MFA, tenant context, authorization, D1 repository, BYOK AES-GCM keyring, API gateway | **Gated by ES-2 Feasibility** |
| **AI Agents (5)** | Cloudflare Python Workers | **Python** (Pyodide/PyEmscripten via `pywrangler`) | Preserve existing 5 agents (`agent1_chatbot`, `agent2_task_guidance`, `agent3_progress_tracking`, `agent4_Report_Agent`, `agent5_email`) via internal Service Bindings | **Gated by ES-2 Feasibility** (fallback: TS orchestration if Pyodide wheels/limits fail) |
| **Relational DB** | Cloudflare D1 (SQLite) | SQL / D1 Binding (`env.DB`) | Shared database, explicit `company_id` on every tenant table, `db.batch()` atomic transactions, 7-day Time Travel | App-enforced isolation (no RLS) |
| **Atomic Counters / Fairness** | Durable Objects (**SQLite-backed Free**) | TypeScript | Per-tenant rate-limit token buckets, ThreatGuard counters, concurrency leases, daily quota guardrails | Replaces Redis counters |
| **Read-Mostly Config Cache** | Cloudflare KV | Binding (`env.CONFIG_KV`) | Global/non-hot read-mostly config, feature flags, revoked-key lists (never atomic counters — 1,000 writes/day cap) | Optional; D1 fallback |
| **Vector Search / RAG** | Cloudflare Vectorize | Binding (`env.VECTOR_INDEX`) | Cosine similarity search with mandatory `companyId` metadata pre-filter (`≤ 1,536` dims) | Subject to 5M stored-dim Free cap (ES-8) |
| **Async Jobs & Multi-Step** | Cloudflare Queues + Workflows | TypeScript / Python consumer | Background jobs (outbox, usage aggregation, RAG ingestion, long-running reports/agents) with HMAC tenant envelopes | Subject to 10k Queue ops/day, 3k Workflow steps/day |
| **External LLM Inference** | Outbound `fetch()` (HTTPS) | **All 11 existing BYOK providers** | Groq, OpenAI, Anthropic, Gemini, Mistral, OpenRouter, Together, DeepSeek, Azure OpenAI, Ollama (tunnel caveats), custom OpenAI-compatible | Preserved without replacing with Workers AI |
| **File Storage (R2)** | **EXCLUDED from `$0` pilot** | — | R2 requires subscription checkout & bills overage with no hard `$0` stop `[Primary Doc P21, P22]`. Direct text-input workflows used instead. | Deferred until owner approves billing model |
| **Email & Malware Scan** | **Deferred on `$0` pilot** | — | Free Email Sending (Beta) sends only to verified addresses `[Primary Doc P26]`; Containers/ClamAV unavailable on Free `[P28]`. Admin-managed provisioning & recovery used. | Deferred |
| **Auxiliary AI (optional)** | Workers AI (non-LLM only) | Binding (`env.AI`) | Optional only if ever needed for non-LLM tasks; **never** replaces tenant-configured external LLM providers | Optional; not required |

## 2. Target System Topology

```mermaid
flowchart TB
  subgraph Client["Users & Admins (Multi-Tenant)"]
    U["Browser SPA<br/>(Tenant A / Tenant B)"]
  end

  subgraph Edge["Cloudflare Edge (Strict $0 Free Tier)"]
    P["Cloudflare Pages<br/>tasktune.pages.dev<br/>(React 19 + Vite 6)"]
    API["Core API Worker<br/>TypeScript + Hono<br/>(*.workers.dev)"]
    DO["Durable Objects (SQLite)<br/>idFromName('tenant:' + companyId)<br/>Rate limits, ThreatGuard, quota guard"]
    KV["Workers KV<br/>Read-mostly config/flags<br/>(1,000 writes/day cap)"]
    D1[("Cloudflare D1 (SQLite)<br/>Shared DB, company_id scoped<br/>500 MB/DB, db.batch() tx, 7d Time Travel")]
    VEC[("Cloudflare Vectorize<br/>companyId pre-filter<br/>5M stored dims cap")]
    Q[["Cloudflare Queues<br/>10k ops/day, 24h retention"]]
    WF["Cloudflare Workflows<br/>3k steps/day, 10ms CPU/step"]
    AG["Python Agent Workers (1-5)<br/>Service Binding + signed envelope<br/>(Subject to ES-2 Pyodide Gate)"]
    CRON["Cron Trigger (max 5/acct)<br/>Lease reclaim, quota rollup, backup trigger"]
  end

  subgraph External["Tenant-Owned External LLM APIs (BYOK)"]
    LLM["11 Supported Providers<br/>Groq, OpenAI, Anthropic, Gemini,<br/>Mistral, OpenRouter, Together, DeepSeek,<br/>Azure OpenAI, Custom OpenAI-compat, Ollama*"]
  end

  U -->|HTTPS SPA| P
  U -->|HTTPS /api/* + JWT| API
  API -->|Atomic check/decrement| DO
  API -->|Tenant-scoped DAL| D1
  API -->|Config reads| KV
  API -->|Pre-filtered query| VEC
  API -->|Enqueue signed job| Q
  API -->|Start durable workflow| WF
  API -->|Internal Service Binding<br/>+ HMAC tenant envelope| AG
  Q --> AG
  WF --> AG
  Q --> API
  CRON --> D1
  AG -->|Outbound HTTPS fetch<br/>I/O wait free of 10ms CPU| LLM
```

*\*Ollama private LAN (`http://localhost:11434/v1` / RFC1918) is unreachable from Cloudflare's edge unless exposed via a tenant-operated HTTPS endpoint/tunnel that passes egress validation. See [EXTERNAL_LLM_AND_BYOK_PRESERVATION_PLAN.md](EXTERNAL_LLM_AND_BYOK_PRESERVATION_PLAN.md).*

## 3. Request Lifecycle (Synchronous Interactive & External LLM Proxy)

```mermaid
sequenceDiagram
  participant B as Browser (Pages SPA)
  participant W as Core API Worker (TS/Hono)
  participant DO as Tenant DO (SQLite)
  participant D1 as D1 Database
  participant AG as Python Agent Worker
  participant LLM as External BYOK LLM API

  B->>W: HTTPS Request + Bearer JWT + X-Correlation-ID
  W->>W: Verify JWT (WebCrypto HS256, iss/aud/exp)
  W->>W: Resolve immutable TenantContext (claim ONLY)
  W->>DO: Check token bucket & daily Free-quota guardrail
  alt Limit exceeded or quota >= 95%
    DO-->>W: Deny (429 / 503 + Retry-After)
    W-->>B: 429 / 503 JSON error (structured, no leakage)
  else Allowed
    DO-->>W: Permit
    alt Standard CRUD request
      W->>D1: TenantScopedD1Repository (company_id bound)
      D1-->>W: Scoped rows
      W-->>B: 200 JSON + X-Correlation-ID
    else AI Agent request
      W->>D1: db.batch() atomic quota reservation + decrypt BYOK key (WebCrypto AES-GCM)
      W->>AG: Service Binding call + HMAC envelope (companyId, userId, exp, nonce)
      AG->>AG: Verify envelope + egress policy (no cookies, no redirects)
      AG->>LLM: Async HTTPS fetch() (wait time excluded from 10ms CPU!)
      LLM-->>AG: Completion + token usage (or 4xx/429/5xx)
      AG-->>W: Result (NO fake 200 fallback on error)
      W->>D1: db.batch() settle/refund quota + persist log
      W-->>B: 200 JSON (or explicit error status)
    end
  end
```

## 4. Asynchronous Execution Flow (Queues + Workflows)

```mermaid
sequenceDiagram
  participant W as Core API Worker
  participant D1 as D1 Database
  participant Q as Cloudflare Queue
  participant C as Consumer Worker
  participant WF as Cloudflare Workflow
  participant V as Vectorize / LLM

  W->>D1: db.batch() insert job row (Status=Pending, IdempotencyKey, company_id)
  W->>Q: send({ jobId, companyId, type, ts, hmacSig })
  W-->>W: Return 202 Accepted + jobId
  Q->>C: Deliver message batch (at-least-once)
  C->>C: Verify HMAC signature + schema
  C->>D1: Atomic conditional claim (Status='Pending' -> 'Processing')
  alt Multi-step durable job (e.g., report / RAG ingest)
    C->>WF: Create workflow instance (<= 10ms CPU/step)
    WF->>V: Step 1..N (idempotent checkpoints)
    WF->>D1: Finalize status + settle usage
  else Single-step job
    C->>V: Execute idempotently
    C->>D1: Mark Completed / Failed
  end
  alt Poison / exhausted retries
    Q->>Q: Route to Dead-Letter Queue (DLQ)
    C->>D1: Record DeadLetter status for operator review
  end
```

## 5. Why Not Containers, External Postgres, or External Redis?

- **Cloudflare Containers:** Official pricing documentation confirms Containers are **N/A on Workers Free** (requires `$5/month` Workers Paid plan) `[Primary Doc P28]`.
- **Managed Postgres/SQL Server/Redis/Qdrant (AWS, Azure, GCP, Oracle, Supabase, Neon, Render, Railway, Fly.io):** Explicitly **forbidden by D-02** (Cloudflare-only, strict `$0/month`).
- **Cloudflare Workers AI as default LLM:** Explicitly **rejected by owner decision** — TaskTune must preserve all 11 existing external BYOK LLM providers. Workers AI remains optional solely for non-LLM auxiliary experiments if ever approved.

## 6. Known Architectural Constraints & Explicit Trade-Offs

| Constraint | Impact | Mitigation / Honest Limitation |
|---|---|---|
| **10 ms CPU/invocation on Free** | Applies to HTTP Workers, Queue consumers, Cron, and each Workflow step `[P13, P24]` | I/O wait (`fetch()`, D1, Vectorize) does **not** count toward CPU. **Critical ES-2 gate** tests BCrypt vs WebCrypto PBKDF2 and Python cold-start/execution CPU. |
| **128 MB RAM & 1 s startup** | Python/Pyodide + FastAPI + LangGraph may approach memory/startup limits `[P13, P17]` | ES-2 tests **actual 5 agents**; fallback is lightweight Python state machine or TS orchestration keeping exact prompts/BYOK logic. |
| **No D1 RLS / `SESSION_CONTEXT`** | Single DB-layer defense replaced by app-enforced isolation `[P18]` | Compensated by `TenantScopedD1Repository`, static lint CI gate, composite `(company_id, id)` FKs, DO routing, and 23 Sev-0 negative tests (`TI-01..TI-17` + `TI-CF-01..06`). |
| **D1 500 MB DB & 50 queries/req** | Free cap across all shared tenants `[P18]` | `db.batch()` counts as 1 query; tenant-leading indexes limit rows scanned; hard cap monitors at 70 %/85 %/95 %. |
| **No R2 in `$0` pilot** | R2 requires checkout subscription with unpreventable overage billing `[P21, P22]` | File uploads/downloads deferred; direct text-input knowledge/task flows only. |
| **No ClamAV / no arbitrary email** | Free has no containers `[P28]`; Email Sending (Beta) sends only to verified addresses `[P26]` | Admin-managed provisioning & admin-assisted account recovery; browser parsing is **never** called malware scanning. |
| **No automatic HA/multi-region DB** | Cloudflare edge is global, but D1 is single-primary SQLite `[AEKB E19]` | Honest pilot RTO 24 h / RPO 24 h via 7-day Time Travel + logical exports. |

## 7. Related Documents

- [CLOUDFLARE_COMPATIBILITY_MATRIX.md](CLOUDFLARE_COMPATIBILITY_MATRIX.md) — Every controller, package, and service mapped
- [CLOUDFLARE_FREE_TIER_COST_AND_QUOTA_MODEL.md](CLOUDFLARE_FREE_TIER_COST_AND_QUOTA_MODEL.md) — Exact Free limits, scenarios, `$0` guardrails
- [EXTERNAL_LLM_AND_BYOK_PRESERVATION_PLAN.md](EXTERNAL_LLM_AND_BYOK_PRESERVATION_PLAN.md) — All 11 providers, AES-GCM keyring, SSRF egress
- [CLOUDFLARE_REAL_TESTING_AND_RELEASE_GATES.md](CLOUDFLARE_REAL_TESTING_AND_RELEASE_GATES.md) — Real test gates A–G & final E2E criteria
- [IMPLEMENTATION_PHASES_AND_ACCEPTANCE_CRITERIA.md](IMPLEMENTATION_PHASES_AND_ACCEPTANCE_CRITERIA.md) — ES-0 through ES-12 roadmap
