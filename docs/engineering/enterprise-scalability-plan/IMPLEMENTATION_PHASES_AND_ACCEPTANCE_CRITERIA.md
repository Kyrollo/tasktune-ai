# Implementation Phases and Acceptance Criteria — Cloudflare-Only `$0` (Revision 3)

**Status:** REVISION 3 — `ES-0`..`ES-12` RESTRUCTURED ROADMAP · **Date:** 2026-12-21
**Parent:** [Master Plan](TASKTUNE_ENTERPRISE_SCALABILITY_MASTER_PLAN.md) · **Testing Policy:** [CLOUDFLARE_REAL_TESTING_AND_RELEASE_GATES.md](CLOUDFLARE_REAL_TESTING_AND_RELEASE_GATES.md)
*Revision 2 SQL Server/Azure roadmap is archived in `_revision-2-archive/IMPLEMENTATION_PHASES_AND_ACCEPTANCE_CRITERIA.md`.*

## 0. Execution & Gate Rules

1. **Sequential component validation:** No phase advances until its mandatory tests are `PASS` in the target runtime (`PASS (Local only)` **cannot** clear a live Cloudflare gate). Any `FAIL` or `BLOCKED` gate halts downstream phases.
2. **ES-2 is a hard Go/No-Go feasibility gate:** Do **not** begin large-scale backend rewrite (`ES-3+`) until real Cloudflare Free runtime verification passes for TS/Hono, **actual 5 Python agents & dependencies**, **BCrypt vs WebCrypto PBKDF2**, **all 11 external LLM providers**, **AES-GCM keyring**, and **D1 `db.batch()` workloads**.
3. **Incremental vertical-slice coupling note (`ES-3..ES-6`):** Phase IDs follow the approved logical breakdown (`ES-3` Core API, `ES-4` Auth/AuthZ, `ES-5` D1 DB, `ES-6` Tenant Isolation). During implementation, routes are built as **tested vertical slices** pairing `ES-5` D1 tables + `ES-6` `TenantScopedD1Repository` + `ES-4` AuthZ middleware with each `ES-3` route group — never accumulating untested mocks!
4. **Phase 8.x baseline preserved:** Phase 8.1 = scoped local verification passed / owner review pending (`12a7bd5`, 21 unpushed commits). Phases 8.2–8.13 = **NOT authorized; NOT started**.
5. **Authorization boundaries:** Git commits/pushes, Cloudflare account changes, provisioning, `wrangler`/`pywrangler` deployments, billing, domain purchases, and protected-file edits require **separate explicit approval**.

## 1. Phase Dependency Diagram

```mermaid
flowchart LR
  ES0["ES-0: Governance, baseline & protection"] --> ES1["ES-1: Architecture & dependency inventory"]
  ES1 --> ES2{"ES-2: STRICT Cloudflare Free<br/>Feasibility Gate (PASS/COND/FAIL)"}
  ES2 -->|PASS / COND PASS| ES5["ES-5: D1 schema, migrations & db.batch()"]
  ES2 -->|FAIL / BLOCKED| STOP["STOP & Escalate to Owner"]
  ES5 --> ES6["ES-6: Tenant isolation DAL & lint"]
  ES6 --> ES4["ES-4: Auth, JWT, MFA, BCrypt->PBKDF2"]
  ES4 --> ES3["ES-3: Core API migration (235 actions)"]
  ES3 --> ES7["ES-7: 5 Python Agents & 11 BYOK LLMs"]
  ES5 --> ES8["ES-8: Vectorize & RAG (EN/AR)"]
  ES7 --> ES8
  ES6 --> ES9["ES-9: DO, KV, Queues, Workflows & Cron"]
  ES7 --> ES9
  ES3 --> ES10["ES-10: Cloudflare Obs & Quota Ledger"]
  ES9 --> ES10
  ES8 --> ES11["ES-11: Load, Security & Recovery Drills"]
  ES10 --> ES11
  ES11 --> ES12["ES-12: Pages SPA, Full E2E & Prod Go/No-Go"]
```

---

## 2. Phase Specifications (`ES-0` – `ES-12`, All Required Gate Fields)

### `ES-0` — Governance, Repository Baseline & Protection
- **Entry criteria:** Revision 3 approved; protected file hashes & Git state captured.
- **Scope:** Archive Rev 2 byte-for-byte; complete 18-doc Rev 3 package; create automated governance verifier (`scripts/verify_es_governance.py`); run full legacy baseline verification (.NET, Python, scripts, frontend).
- **Deliverables:** `_revision-2-archive/` + `ARCHIVE_MANIFEST.json`; 18 Rev 3 docs; `verify_es_governance.py` + pytest; receipt bundle under `docs/engineering/artifacts/es-0/`.
- **Dependencies:** None.
- **Real test requirements:** Governance/link/mojibake/stale-term check; full `.NET` build & `SQLEXPRESS` test run (0 leaked DBs); Python compile & pytest; scripts pytest; frontend lint/test/build.
- **Acceptance criteria:** 13/13 archived SHA-256 match; 18/18 docs valid UTF-8, 0 broken links; protected hashes unchanged; baseline tests green (3 container .NET tests explicitly recorded `SKIPPED/DEFERRED`).
- **Evidence requirements:** `ARCHIVE_MANIFEST.json`, TRX, JUnit XML, Vitest JSON, ESLint/build logs, SQL before/after DB list, `COMPLETION_REPORT.md`.
- **Exit criteria / Go/No-Go:** All local baseline checks `PASS` + governance exit 0 → **Go to ES-1**.

### `ES-1` — Architecture & Dependency Inventory
- **Entry criteria:** ES-0 `PASS`.
- **Scope:** Machine-generated deterministic inventories of the entire migration surface (zero application changes).
- **Deliverables:** `scripts/build_cloudflare_migration_inventory.py` + tests; `controllers-235-inventory.json` (45 files / 44 route-bearing / 235 actions), `d1-schema-43-entities-inventory.json` (43 `DbSet`s, 22 migrations, SQL constructs, 4 raw-SQL services), `python-agents-and-11-providers-inventory.json` (5 agents, 11 LLM providers, `enc:v1/v2` layout, 23 `.pyd` native extensions).
- **Dependencies:** ES-0.
- **Real test requirements:** Double-run SHA-256 determinism test; exact reconciliation against `endpoint-authorization-matrix.csv` (read-only), `TaskTuneDbContext.cs`, `llm_factory.py`, and `.venv-remediation`.
- **Acceptance criteria:** Counts match exactly (`235` actions, `43` DbSets, `22` migrations, `5` agents, `11` providers); 0 protected-file drift.
- **Evidence requirements:** JSON manifests + pytest JUnit + `COMPLETION_REPORT.md`.
- **Exit criteria / Go/No-Go:** `PASS` → **Go to ES-2**.

### `ES-2` — Strict Cloudflare Free Feasibility Gate *(HARD STOP BEFORE REWRITE)*
- **Entry criteria:** ES-1 `PASS`.
- **Scope:** Build & validate isolated feasibility probes covering **all 16 required ES-2 tests** + the 4 mandatory owner requirements: (1) TS/Hono Worker, (2) **actual 5 Python agents** & real deps (`LangGraph`, `FastAPI`, `Pydantic`, `provider_egress.py`, `pypdf`, native `.pyd` audit), (3) D1 `db.batch()` workloads `W1–W5`, (4) **BCrypt vs WebCrypto PBKDF2 (`100k`)** progressive migration & CPU benchmark, (5) HS256 JWT, (6) tenant isolation DAL, (7) **all 11 external LLM providers** (plus separate `ollama` test), (8) byte-compatible `enc:v1/v2` AES-GCM keyring, (9–16) agent exec, timeouts, CPU, RAM, cold start, error handling, rate limit, realistic payloads.
- **Deliverables:** Thread-free Workers egress & async agent fixes (`provider_egress.py`, `llm_factory.py`, `usage_metadata.py`, `agent4_Report_Agent/server.py`, non-breaking async helpers); `workers/es2-feasibility/` harness + `wrangler.toml.template` + `python-agent-probe/`; cross-runtime test outputs; ES-2 `COMPLETION_REPORT.md`.
- **Dependencies:** ES-1. *(Live Cloudflare tests additionally require separate owner approval for `wrangler`/`pywrangler` install + isolated Free test account + test D1 DB + preview `*.workers.dev` deploy.)*
- **Real test requirements:** Local wire/cross-runtime/D1-contract suites (`PASS (Local only)`) **AND** live Cloudflare Free runtime executions (`PASS` required before ES-3!).
- **Acceptance criteria:** All 16 probes pass on **real Cloudflare Free** within `10 ms` CPU, `128 MB` RAM, `1 s` startup, `64 MiB` bundle; BCrypt/PBKDF2 strategy verified without weakening hashing; `pywrangler` resolves required Python wheels; all 11 providers verified.
- **Evidence requirements:** Local logs + real Cloudflare deploy URLs, CPU/RAM telemetry, BCrypt/PBKDF2 ms table, `pywrangler` lock output, `d1` live run logs.
- **Exit criteria / Go/No-Go:** **`PASS`**, **`CONDITIONAL PASS`** (owner-accepted limits), **`FAIL`**, or **`BLOCKED`** (missing Cloudflare account/CLI/deploy approval). **Do NOT proceed to ES-3 while `FAIL` or `BLOCKED`.**

### `ES-3` — Core Runtime & API Migration (TypeScript + Hono, 235 Actions)
- **Entry criteria:** ES-2 `PASS` / owner-approved `CONDITIONAL PASS`.
- **Scope:** Port 44 route-bearing controllers (235 actions) to modular TS/Hono Workers in domain slices (Work Mgmt, HR/Leave/Attendance/Payroll, AI Config/Chat/Reports, Platform/Comms/Health). Deferred routes (`AttachmentsController` uploads, `BillingController` payments if deferred) return explicit `501` feature-disabled responses.
- **Deliverables:** `workers/api/` domain modules, Zod DTO validators, error boundary, `X-Correlation-ID`, `/api/health/live|ready|deps`.
- **Dependencies:** ES-2, paired vertically with ES-5/ES-6/ES-4.
- **Real test requirements:** Deployed preview tests per domain slice against real D1; parity check vs `endpoint-authorization-matrix.csv`.
- **Acceptance criteria:** 100 % active routes pass contract + error-state tests; CPU p95 < 10 ms; 0 fake-200 fallbacks.
- **Evidence requirements:** `route-parity.csv`, Vitest + live preview transcripts, correlation-ID traces.
- **Exit criteria / Go/No-Go:** Every domain slice `PASS` before starting next slice.

### `ES-4` — Authentication & Authorization
- **Entry criteria:** ES-2 password security decision finalized + ES-5 identity tables live.
- **Scope:** Login/logout, HS256 JWT issuance/verification, refresh-token rotation + reuse detection, RFC 6238 TOTP MFA + step-up, dual BCrypt/PBKDF2 progressive migration, admin-managed provisioning, **secure admin-assisted account recovery** (zero arbitrary outbound email), RBAC & object-level ownership middleware.
- **Deliverables:** Auth/AuthZ Hono modules + admin recovery endpoints + audit logs.
- **Dependencies:** ES-2, ES-5 (identity tables), ES-6 (tenant context).
- **Real test requirements:** Real D1 + deployed preview login/refresh/reuse-revoke/MFA/admin-reset/role-revoke tests; TI-04, TI-05; CPU benchmark on login route.
- **Acceptance criteria:** Zero auth bypasses; zero hash weakening; refresh reuse revokes family immediately; 100 % protected routes enforce policy.
- **Evidence requirements:** Auth test matrix, CPU ms histogram, MFA replay transcript.
- **Exit criteria / Go/No-Go:** `PASS` → enables remaining ES-3 slices.

### `ES-5` — Database Migration (SQL Server → Cloudflare D1)
- **Entry criteria:** ES-2 `PASS`.
- **Scope:** Convert all 22 SQL Server migrations / 43 entities to ordered D1 SQLite migrations (`INTEGER` minor units for `DECIMAL`, ISO-8601 UTC `TEXT` for `DATETIME2`, `version` int for `ROWVERSION`, `sequences` table for `SEQUENCE`, composite `(company_id, id)` FKs, tenant-leading indexes). Implement **W1–W5** `db.batch()` workloads.
- **Deliverables:** `workers/api/migrations/0001..sql`, `TenantScopedD1Repository` schema types, optional legacy-data export/import validator.
- **Dependencies:** ES-2.
- **Real test requirements:** Apply migrations to real Free staging D1; `PRAGMA foreign_key_check`; `EXPLAIN QUERY PLAN` (0 full scans on hot tenant queries); **real D1 `W1–W5` concurrency & partial-failure rollback tests**; Time Travel restore drill.
- **Acceptance criteria:** 43 tables + constraints created; 0 unindexed hot queries; 0 partial writes under fault injection; 0 over-allocations under concurrent burst.
- **Evidence requirements:** Migration output, `EXPLAIN` dump, `W1–W5` live JSON, Time Travel bookmark restore log.
- **Exit criteria / Go/No-Go:** `PASS` on real D1.

### `ES-6` — Multi-Tenant Isolation Hardening (`TI-01..TI-17` + `TI-CF-01..TI-CF-06`)
- **Entry criteria:** ES-5 & ES-4 vertical slices ready.
- **Scope:** Enforce `TenantScopedD1Repository` everywhere, separate audited `PlatformD1Repository`, CI static lint banning raw `env.DB.prepare` outside allow-list, isolate-reuse tests, HMAC envelope middleware, full 23-family negative suite.
- **Deliverables:** Static lint rule, allow-list manifest, automated cross-tenant suite covering all 235 actions.
- **Dependencies:** ES-3, ES-4, ES-5.
- **Real test requirements:** Deployed preview tests with Tenants A, B (canaries), C (empty); mutation test (temporarily omit `company_id` filter in scratch test → suite MUST fail!).
- **Acceptance criteria:** **23/23 families (where applicable) = 0 cross-tenant leaks**; **0 Sev-0 failures**.
- **Evidence requirements:** Route×tenant CSV, lint output, mutation-test proof.
- **Exit criteria / Go/No-Go:** **Zero Sev-0 defects** (any failure freezes all work).

### `ES-7` — Python AI Agents & All 11 External LLM / BYOK Integrations
- **Entry criteria:** ES-2 Python feasibility `PASS` (or approved fallback path selected) + ES-3/ES-4 AI routes.
- **Scope:** Deploy all 5 Python Agent Workers on staging behind **private Service Bindings** + HMAC tenant envelopes (`contextvars`); integrate byte-compatible `enc:v1/v2` AES-GCM BYOK keyring; wire **all 11 external providers** (`groq`..`custom` + separate `ollama` handling); atomic quota reserve → settle/refund; zero fake-200 fallbacks.
- **Deliverables:** Staging agent Workers, BYOK crypto module, 11-provider test matrix report.
- **Dependencies:** ES-2, ES-3, ES-5.
- **Real test requirements:** All 5 real agents deployed + called via Service Binding; wire tests for **all 11/11 providers** + opt-in live tests with owner/tenant keys; SSRF & key-redaction tests; invalid/replayed HMAC rejection (`TI-11`, `TI-CF-06`).
- **Acceptance criteria:** All 5 agents pass within 128 MB RAM / 1 s startup / 10 ms CPU; **11/11 providers pass protocol matrix**; `ollama` private-LAN limit explicitly verified & documented.
- **Evidence requirements:** `providers-11-matrix.json`, bundle sizes, live Service Binding transcripts.
- **Exit criteria / Go/No-Go:** `PASS` (do not pass with only 1 provider tested!).

### `ES-8` — RAG & Vectorize Search
- **Entry criteria:** ES-5 (`knowledge_*` D1 tables) + ES-7 (embeddings/BYOK).
- **Scope:** Direct-text knowledge ingestion (no R2/binary upload), preserve BYOK remote embeddings + port 384-d deterministic EN+AR fallback, Cloudflare Vectorize index with `companyId`/`collectionId` metadata pre-filter, D1 ownership re-check, per-tenant chunk cap protecting 5M stored-dim Free ceiling, D1 lexical fallback on Vectorize outage.
- **Deliverables:** Ingestion & retrieval modules, Vectorize index config, EN+AR recall evaluation report.
- **Dependencies:** ES-5, ES-7.
- **Real test requirements:** Real Vectorize insert/search/delete/ACL-revoke; **Arabic + English retrieval comparison vs legacy fallback**; corpus size & metadata measurement; `TI-10`, `TI-CF-04`; Vectorize-down degradation test.
- **Acceptance criteria:** 0 cross-tenant hits; deletion propagation verified; stored dims within per-tenant cap & 5M total; explicit degraded message if Vectorize down.
- **Evidence requirements:** `vectorize-eval.json`, dim-consumption calculation, TI-10 logs.
- **Exit criteria / Go/No-Go:** `PASS`.

### `ES-9` — Background Processing (Durable Objects, KV, Queues, Workflows & Cron)
- **Entry criteria:** ES-6, ES-7.
- **Scope:** SQLite Durable Objects for per-tenant rate limits, ThreatGuard, concurrency, and daily quota ledger; KV for read-mostly config only; Queues (`10k ops/day`, 24 h retention, DLQ) + Workflows (`3k steps/day`) for async reports/RAG ingest/outbox; 1 low-frequency Cron Trigger (5–15 min) for lease reclaim & rollup (replacing 2 s poll loop!).
- **Deliverables:** DO class, Queue producer/consumer + DLQ handler, Workflow definitions, Cron Worker, HMAC message signer.
- **Dependencies:** ES-5, ES-6, ES-7.
- **Real test requirements:** Real Queue enqueue/consume/retry/DLQ/duplicate-idempotency tests; poisoned HMAC message (`TI-CF-05`); DO atomic burst & isolation (`TI-CF-03`); Workflow checkpoint/retry within 10 ms CPU/step.
- **Acceptance criteria:** 0 lost valid jobs; 0 duplicate side effects; poisoned → DLQ; daily consumption fits Free budgets.
- **Evidence requirements:** Queue/DLQ logs, DO burst CSV, Workflow run IDs.
- **Exit criteria / Go/No-Go:** `PASS`.

### `ES-10` — Observability, Cost Guardrails & Operations
- **Entry criteria:** ES-3, ES-9.
- **Scope:** Structured redacted JSON Workers Logs, `X-Correlation-ID` propagation API → Agents → Queues, GraphQL Analytics snapshot script, in-app DO/D1 daily quota ledger (`70 %` warn / `85 %` shed / `95 %` `503 Retry-After`), operational runbooks `RB-01..RB-07`, admin dashboard quota banner.
- **Deliverables:** Logging middleware, redaction tests (`TI-15`), quota-shedding logic, runbooks.
- **Dependencies:** ES-3, ES-9.
- **Real test requirements:** Live `wrangler tail` inspection with seeded secret canaries; simulated 70/85/95 % quota transitions; admin health endpoint checks.
- **Acceptance criteria:** 0 secret/PII/prompt leakage; graceful shedding verified; Free-plan alerting limitations documented.
- **Evidence requirements:** `obs-canary.json`, quota-shed transcript, runbooks.
- **Exit criteria / Go/No-Go:** `PASS`.

### `ES-11` — Load, Security & Resilience Validation
- **Entry criteria:** ES-8, ES-9, ES-10.
- **Scope:** Execute quota-safe `L1–L10` load/fairness/soak/quota-exhaustion suite on staging; full `TI-01..TI-17` + `TI-CF-01..TI-CF-06` regression; ZAP/security scan (authorized staging target); recovery drills (D1 Time Travel restore + `PRAGMA foreign_key_check`, **single-tenant isolated restore `TI-16`**, Vectorize rebuild from D1, Worker & Pages rollback, LLM outage drill).
- **Deliverables:** `LOAD_RUN_<id>.md`, security report, DR drill transcripts with actual achieved RTO/RPO vs 24 h pilot target.
- **Dependencies:** ES-8, ES-9, ES-10.
- **Real test requirements:** Real Cloudflare staging execution of `L1–L10`, full 23-family isolation suite, timed restore & rollback drills.
- **Acceptance criteria:** 0 Sev-0/Sev-1 defects; Jain fairness ≥ 0.90; victim p95 ≤ +20 %; restore achieves integrity & `≤ 24 h` pilot RTO/RPO; tested capacity published honestly (no 500-VU exaggeration!).
- **Evidence requirements:** k6 JSONs, security logs, restore drill evidence bundle.
- **Exit criteria / Go/No-Go:** `PASS`.

### `ES-12` — Frontend on Cloudflare Pages, Full E2E Verification & Production Readiness Gate
- **Entry criteria:** ES-11 `PASS`.
- **Scope:** Deploy `tasktune-frontend` (React 19/Vite 6) to `*.pages.dev` preview wired to staging API; CSP/HSTS/`_redirects`; run **complete browser E2E suite (Playwright)** covering every Section 15 core/security/reliability/quota flow; verify `$0` Cloudflare account lock (no R2, no Paid plan, no custom domain purchase); assemble final Go/No-Go dossier.
- **Deliverables:** Pages preview deployment, Playwright report + traces, `FINAL_CF_READINESS_REPORT.md` + release artifact index.
- **Dependencies:** ES-11.
- **Real test requirements:** Full E2E on deployed `pages.dev` preview + full regression of `TI-01..17` & `TI-CF-01..06` + rollback rehearsal.
- **Acceptance criteria:** 100 % critical E2E `PASS`; 0 unresolved Sev-0/Sev-1; Free `$0` lock verified; backups/rollback rehearsed; **explicit owner production deployment approval**.
- **Exit criteria / Go/No-Go:** **`NO-GO` until owner signs final approval.** Production deploy happens **only** after sign-off.
