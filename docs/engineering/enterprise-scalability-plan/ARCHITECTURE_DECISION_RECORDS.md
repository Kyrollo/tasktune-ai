# Architecture Decision Records — Revision 3 (Cloudflare-Only Hybrid `$0`)

**Status:** REVISION 3 AUTHORIZED ARCHITECTURAL BASELINE · **Date:** 2026-12-21
**Parent:** [Master Plan](TASKTUNE_ENTERPRISE_SCALABILITY_MASTER_PLAN.md)
*Revision 2 SQL Server / Azure / Redis / Qdrant ADRs (`ESADR-001..012`) are preserved in `_revision-2-archive/ARCHITECTURE_DECISION_RECORDS.md` and summarized in §2 below as **SUPERSEDED BY REVISION 3**.*

---

## 1. Active Revision 3 ADRs (`CFADR-001` – `CFADR-010`)

### `CFADR-001` — Cloudflare-Only Hosting, Strict `$0/month` Budget & R2 Exclusion
- **Status:** Accepted (Owner Decision `D-02`)
- **Context:** TaskTune requires live pilot deployment at **$0.00/month recurring infrastructure cost** using **Cloudflare only**.
- **Decision:** Use only Cloudflare Free-plan services with safe `$0` hard stops (Pages, Workers, D1, SQLite Durable Objects, KV, Vectorize, Queues, Workflows, Cron Triggers). **Forbidden:** AWS, Azure hosting, GCP, Oracle Cloud, Render, Railway, Fly.io, Supabase, Neon, external Redis/Qdrant, paid Cloudflare plans, Cloudflare Containers (`[P28]` N/A on Free), and custom domain purchases (`*.pages.dev` / `*.workers.dev` only). **Exclude R2** from the initial `$0` pilot because official R2 docs `[P21, P22]` require completing a subscription checkout and bill overages automatically with no documented hard `$0` stop.
- **Consequences:** File uploads/downloads are deferred (direct text-input workflows used). Zero surprise billing risk. 12-month & 24-month `D-01` scenarios exceed several Free ceilings and must be escalated to the owner rather than silently upgrading.

### `CFADR-002` — Hybrid Runtime: TypeScript/Hono Core API + Python Agent Workers (Gated by ES-2)
- **Status:** Accepted (subject to **ES-2 Feasibility Gate**)
- **Context:** Repo inspection `[Repo]` proves the core backend is ASP.NET Core 10 C# (45 `*Controller.cs`, 235 actions), while only the 5 AI agents are Python (54 `.py` files, ~4.1k LOC). `.NET 10` cannot run on Workers Free.
- **Decision:** Migrate the 235 core API actions to **TypeScript + Hono** Workers (lowest cold start, native WebCrypto, native D1/DO bindings). Preserve the **5 existing Python AI agents** on **Cloudflare Python Workers** via internal Service Bindings + HMAC-signed envelopes, **only if ES-2 passes** real `pywrangler`/Free runtime testing (128 MB RAM, 1 s startup, 10 ms CPU, wheel resolution for `langgraph`, `pydantic`, `openai`, `groq`, etc.).
- **Fallback (if ES-2 Python fails):** Port agent node logic/prompts to a lightweight pure-Python async state runner (dropping heavy native `.pyd` packages) or, only if Python Workers itself fails limits, TypeScript orchestration calling the exact same 11 external LLM APIs.
- **Rollback:** Legacy `.NET 10` + CPython codebase remains intact until ES-12 passes.

### `CFADR-003` — Preserve All 11 External LLM Providers & Tenant BYOK Architecture
- **Status:** Accepted (Mandatory Owner Requirement)
- **Context:** `tasktune_shared/llm_factory.py` and `AIConfigurationStore.cs` `[Repo]` support 11 tenant-configurable BYOK providers (`groq`, `openai`, `anthropic`, `gemini`, `mistral`, `openrouter`, `together`, `deepseek`, `azure_openai`, `ollama`, `custom`) with `enc:v1:`/`enc:v2:` AES-GCM key encryption.
- **Decision:** **Do NOT replace external LLMs with Cloudflare Workers AI.** Outbound HTTPS `fetch()` calls to tenant-owned LLM APIs are explicitly permitted (tenant-billed, not TaskTune infra cost; network wait time excluded from Workers 10 ms CPU cap `[P13]`). Preserve byte-compatible `enc:v1:`/`enc:v2:<keyId>:` AES-GCM keyring via WebCrypto. Replace thread/socket DNS-pinning in `provider_egress.py` with a dual-runtime guard (retaining CPython socket pinning locally; HTTPS/IP-literal/hostname guard on Workers). Document `ollama` private-LAN unreachability on Cloudflare edge; test all 11 providers (never just 1).
- **Consequences:** Workers AI stays optional for non-LLM tasks only. Azure OpenAI remains allowed solely as a tenant-configured BYOK LLM endpoint, **not** as TaskTune hosting.

### `CFADR-004` — Shared D1 Database with Application-Enforced Tenant Isolation
- **Status:** Accepted (Owner Decision `D-03`)
- **Context:** D1 (SQLite) has **no** Row-Level Security (RLS) and **no** `SESSION_CONTEXT` `[P18]`.
- **Decision:** Single shared D1 database with `company_id INTEGER NOT NULL` on every tenant table, composite `(company_id, id)` UNIQUE/FK constraints, **mandatory `TenantScopedD1Repository`** (static CI lint bans raw `env.DB.prepare` outside an audited allow-list), JWT claim-only `TenantContext`, DO-per-tenant routing, Vectorize `companyId` pre-filters, KV tenant prefix + DTO assertion, and HMAC-signed Queue/Workflow envelopes. **Never claim DB-native RLS equivalence.** All `TI-01..TI-17` + `TI-CF-01..06` failures are **release-blocking Sev-0**.
- **Consequences:** Relies heavily on repository discipline, static analysis, and automated negative testing.

### `CFADR-005` — Password Security: Preserve BCrypt & Gate Progressive WebCrypto PBKDF2 Migration
- **Status:** Accepted (Mandatory Owner Requirement; **ES-2 Gate Blocker Candidate**)
- **Context:** Current backend uses `BCrypt.Net` (default cost 11), which can take ~150–300 ms CPU — exceeding Workers Free `10 ms` CPU cap `[P13]`.
- **Decision:** **Do NOT remove BCrypt or weaken hashing parameters.** Implement a dual-verifier supporting backward-compatible verification of existing `$2a$/$2b$/$2y$` hashes alongside WebCrypto native `PBKDF2-HMAC-SHA256` (`100,000` iterations, 16-byte CSPRNG salt, 32-byte output, constant-time compare). Upgrade legacy BCrypt hashes to PBKDF2 progressively **only after successful password login**. **Benchmark both in the real Cloudflare Free runtime during ES-2** — if legacy BCrypt verification fails the 10 ms CPU cap on deployed Free Workers, ES-2 records an explicit `BLOCKER` for owner decision rather than dropping BCrypt or weakening cost.

### `CFADR-006` — SQLite Durable Objects (Not KV) for Counters, Rate Limits & Fairness
- **Status:** Accepted (`[AEKB E20]`, `[Primary Doc P25, P25b]`)
- **Context:** Redis is currently used only for ThreatGuard and distributed rate-limit counters `[Repo]`. KV is eventually consistent and capped at **1,000 writes/day** on Free `[P25b]`.
- **Decision:** Replace Redis counters with **SQLite-backed Durable Objects** (`idFromName("tenant:" + companyId)`): strongly consistent, atomic, 100,000 req/day + 13,000 GB-s/day on Free `[P25]`. Use KV **solely** for read-mostly config/flags.

### `CFADR-007` — Vectorize for RAG Evaluation with Preserved Embedding Providers & Free-Cap Guardrail
- **Status:** Accepted (Conditional on ES-8 corpus evaluation)
- **Context:** Qdrant cannot run on Workers Free. Vectorize Free allows **5M stored dims** and **30M queried dims/mo** `[P23]` (~13,020 vectors at 384-d).
- **Decision:** Map Qdrant to Cloudflare Vectorize with mandatory `companyId` metadata pre-filter + D1 ownership re-check. Preserve tenant-configured remote embeddings and port the existing 384-d EN/AR deterministic fallback (zero forced Workers AI dependency). Enforce per-tenant chunk quotas in D1 so the shared 5M-dim ceiling is not exhausted by one tenant; degrade to D1 lexical search when Vectorize is unavailable or capped.

### `CFADR-008` — Queues, Workflows & Low-Frequency Cron (Replacing 2 s Polling Loop)
- **Status:** Accepted (`[Primary Doc P24, P24b]`)
- **Context:** Current `CommunicationOutboxWorker` polls every 2 s (`43,200` invocations/day — burning 43 % of the Free Workers cap at idle!).
- **Decision:** Replace tight polling with event-driven **Cloudflare Queues** (10k ops/day, 24 h fixed retention, DLQ), **Workflows** for durable multi-step tasks (3k steps/day, 10 ms CPU/step), and at most one 5–15 min **Cron Trigger** (max 5/acct) for expired-lease reclaim and quota rollups. Every async message carries an HMAC-signed tenant envelope.

### `CFADR-009` — Admin-Managed Email/Recovery & Deferred Binary Uploads (No Unscanned Files)
- **Status:** Accepted (`[Primary Doc P26, P28]`)
- **Context:** Free Email Sending (Beta) restricts outbound mail to verified account addresses `[P26]`. ClamAV/Containers require Workers Paid `[P28]`.
- **Decision:** Pilot uses **admin-managed provisioning** and **MFA/audit-logged admin-assisted account recovery**. Binary file uploads/downloads return explicit `501` / feature-disabled; knowledge workflows use direct text input. **Never** represent browser-side file parsing as server-side malware scanning.

### `CFADR-010` — Cloudflare-Native `$0` Observability & Quota Circuit Breakers
- **Status:** Accepted (`[Primary Doc P29]`)
- **Decision:** Use Workers Logs (structured redacted JSON with `X-Correlation-ID`), GraphQL Analytics API, and an in-app D1/DO daily quota ledger (`70 %` warn / `85 %` shed non-critical / `95 %` reject with `503 Retry-After`). Zero paid external observability SaaS.

---

## 2. Superseded Revision 2 ADRs (Retained for Audit Continuity Only)

| Rev 2 ADR | Rev 2 Subject | Status in Revision 3 | Replaced By |
|---|---|---|---|
| `ESADR-001` | SQL Server pool + optional silo tier | **SUPERSEDED** | `CFADR-004` (shared D1; silo out of scope for `$0`) |
| `ESADR-002` | SQL Server RLS + `SESSION_CONTEXT` + TF 11042 | **SUPERSEDED** | `CFADR-004` (app-enforced D1 isolation; no RLS exists) |
| `ESADR-003` | Azure Container Apps / managed container platform | **SUPERSEDED** | `CFADR-001`, `CFADR-002` (Cloudflare-only `$0`) |
| `ESADR-004` | Qdrant `is_tenant: true` / v1.16 tiered | **SUPERSEDED** | `CFADR-007` (Vectorize) |
| `ESADR-005` | Async AI on SQL outbox + container agents | **SUPERSEDED** | `CFADR-002`, `CFADR-008` (Python Workers + Queues/Workflows) |
| `ESADR-006` | Redis Lua token buckets | **SUPERSEDED** | `CFADR-006` (SQLite Durable Objects) |
| `ESADR-007` | Polly v8 / .NET Http.Resilience | **SUPERSEDED** | `CFADR-003` (Workers `fetch` + AbortSignal + jittered retry) |
| `ESADR-008` | OpenTelemetry Collector + Prometheus/Grafana | **SUPERSEDED** | `CFADR-010` (Workers Logs + Analytics + quota ledger) |
| `ESADR-009` | Digest-pinned container canary deploys | **SUPERSEDED** | Deployment Strategy (Pages/Workers versions + D1 Time Travel) |
| `ESADR-010` | Split Redis cache/state | **SUPERSEDED** | `CFADR-006` (DO + KV) |
| `ESADR-011` | Mandatory R2/S3 file storage | **SUPERSEDED** | `CFADR-001`, `CFADR-009` (R2 **excluded** from `$0` pilot) |
| `ESADR-012` | SQL Server 2022 edition scaling ladder | **SUPERSEDED** | D1 Scalability Plan + Cost/Quota Model |
