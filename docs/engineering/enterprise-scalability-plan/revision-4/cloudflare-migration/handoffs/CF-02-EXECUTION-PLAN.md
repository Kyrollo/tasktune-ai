# TaskTune AI — CF-02 Execution Plan
## Cloudflare Compatibility Assessment

**Baseline:** CF-01 PASS — exact private source snapshot imported and independently verified.  
**Mode:** local-only assessment, emulation and isolated spikes.  
**Remote Cloudflare resources:** no create/update/delete/deploy operations.  
**Database:** local isolated D1/SQLite only; never Remote D1.  
**AI:** external providers retained; mocked contract tests only.

## Purpose

Determine whether each TaskTune service can run on Cloudflare Workers or another Cloudflare runtime, what needs an adapter or rewrite, which components need Containers or a non-Cloudflare runtime, and what the migration will cost under realistic usage assumptions.

CF-02 produces an evidence-backed architecture and a CF-03 backlog. It does not implement a production migration or authorize deployment.

## Workstreams and gates

| Workstream | Scope | Evidence required | Gate |
|---|---|---|---|
| CF-02.0 Baseline | Verify CF-01 clone, manifest, isolated working copy, no remote target | Hash report, versions, git state | Exact 569-file snapshot verified |
| CF-02.1 Inventory | Frontend, Workers, .NET, Python, SQL, Redis, Qdrant, ClamAV, AI, jobs, files | Component map, dependency inventory | Every deployable component mapped |
| CF-02.2 Workers runtime | Node APIs, modules, bindings, static assets, build | Local Workers runtime tests | Actual used APIs work or have remediation |
| CF-02.3 D1/SQL parity | SQL Server dialect, EF Core, migrations, transactions, query budget | SQL inventory, local D1 migration/query tests | Every material incompatibility classified |
| CF-02.4 Python/.NET placement | Locked packages, Pyodide/WASM, native deps, containers | Per-package matrix, local prototypes | Runtime per service justified |
| CF-02.5 Redis/Qdrant/ClamAV | State semantics, retrieval quality, scanning architecture | Mapping matrix, local contract tests | No false drop-in replacement claims |
| CF-02.6 Data/jobs | R2, Queues, Workflows, Durable Objects | Workflow map, local fake-binding tests | Primitive selected based on workload semantics |
| CF-02.7 External AI | Provider adapters, streaming, BYOK, quota, retries | Mocked provider contract suite | No live credentials/credits used |
| CF-02.8 SaaS cross-cutting | Tenant isolation, auth, billing, audit, observability, backup | Threat/risk review, acceptance tests | Critical design gaps identified |
| CF-02.9 Cost/capacity | Free, minimal paid staging, early SaaS scenarios | Formula-based cost model | Paid-only services and cost drivers explicit |
| CF-02.10 Architecture gate | Decision matrix and CF-03 backlog | Final report and handoff | Assessment complete; CF-03 ready for review |

## Target architecture under assessment

| Existing capability | Candidate Cloudflare service | Key qualification |
|---|---|---|
| React/Vite frontend | Workers Static Assets | Verify SPA fallback, caching, headers, routing and build output |
| JS/TS API gateway | Workers | Test actual Node API usage and bindings; do not assume full Node.js support |
| Relational app data | D1 | SQLite semantics differ from SQL Server; verify transactions, T-SQL, query budgets and concurrency |
| Files/documents | R2 | Object storage, not a POSIX filesystem; validate streaming, access controls, lifecycle and scanning |
| Redis use cases | KV / Durable Objects / D1 / Queues | Select per use case; none is a universal Redis replacement |
| Qdrant | Vectorize | Compare vector dimensions, metric, filter behavior, payload metadata, topK and RAG evaluation results |
| Async jobs | Queues | Idempotency, retries, DLQ, retention and message-size constraints |
| Durable multi-step jobs | Workflows | Verify CPU/payload/state/concurrency limits and orchestration fit |
| Coordination/serialized state | Durable Objects | Model per-tenant/per-entity coordination, hot keys and storage/CPU bounds |
| Python agents | Python Workers or Containers | Pyodide compatibility must be tested per locked package; Containers require Workers Paid |
| .NET services | Refactor to Workers or Containers/retain elsewhere | Do not assume direct Worker compatibility; map SQL Server dependencies first |
| ClamAV | Container candidate or specialist scanning service | Verify daemon/OS/signature/filesystem requirements and paid-plan implications |
| AI inference | External provider APIs | Worker `fetch()` adapter, streaming, retries, BYOK and quota accounting; no Workers AI substitution by default |

## Recommended test matrix

### Source integrity

- Verify CF-01 tree hash and root commit.
- Verify 569 paths and per-file SHA-256.
- Preserve the original source ZIP and manifest hashes.
- Run all analysis in a separate isolated copy.

### Workers and frontend

- Build frontend in the isolated copy.
- Run lint, unit tests and production build.
- Run Worker tests under the repository's existing local toolchain.
- Inspect each Node built-in import and invoke used methods in a local runtime test.
- Validate static asset paths, SPA fallback, API routing, CORS, CSP and security headers.

### D1

- Reapply migrations 0001–0009 to a fresh local D1/Miniflare database.
- Test populated upgrades, interrupted upgrades and repeat behavior.
- Compare schema, indexes, constraints, FK actions, generated IDs and date handling.
- Detect explicit transaction control statements used through a Worker binding.
- Test `db.batch()` semantics where atomic multi-statement work is required.
- Inventory all SQL Server-only syntax and EF Core provider assumptions.
- Measure per-request query/subrequest counts and test realistic hot paths.

### Python and .NET

- Parse locked requirements and package manifests.
- Test package imports and minimal functional paths in the actual target runtime, not CPython alone.
- Identify native extensions, multiprocessing, threading, subprocess, filesystem and socket assumptions.
- Produce a placement decision per service and dependency.
- Do not create/deploy a Container during assessment.

### Redis, Qdrant and ClamAV

- Trace each Redis command to its business use and consistency requirement.
- Compare Qdrant schema/query features to Vectorize constraints.
- Run saved RAG datasets against current baselines; do not mutate frozen baseline engines.
- Design ClamAV scanning and quarantine flows; test only harmless synthetic files.

### External AI

- Replace provider transport with mocked HTTP fixtures in isolated contract tests.
- Verify request shape, streaming, errors, timeouts, 429s, retry/idempotency, token usage and quota settlement.
- Ensure provider secrets are not read or emitted.

## Cost model requirements

Produce formulas, not invented usage. Obtain explicit assumptions or label scenarios. Include:

- Workers requests and CPU.
- D1 storage, reads, writes, database count and query budget.
- R2 storage, Class A/B operations and egress assumptions.
- Vectorize indexes, vector count, dimensions and query volume.
- Queue/Workflow invocations and retention.
- Durable Object request and storage usage.
- Containers CPU, memory and disk; explicitly note paid-plan requirement.
- External AI model input/output tokens, retries and provider pricing.
- Email/payment/virus-scanning and domain costs outside Cloudflare.

Zero new spend is required during CF-02. Do not create cloud resources just to estimate costs.

## Deliverables

- `CF-02-COMPATIBILITY-REPORT.md`
- `CF-02-COMPATIBILITY-MATRIX.csv`
- `CF-02-SPIKE-RESULTS.md`
- `CF-02-DATABASE-COMPATIBILITY.md`
- `CF-02-RUNTIME-PLACEMENT.md`
- `CF-02-RAG-VECTOR-ANALYSIS.md`
- `CF-02-EXTERNAL-AI-ADAPTER.md`
- `CF-02-COST-MODEL.md`
- `CF-02-ARCHITECTURE-DECISIONS.md`
- `handoffs/CF-02-HANDOFF.md`
- Updated `EXECUTION_LEDGER.md`

## Exit criteria

CF-02 PASS requires complete component inventory, reproducible local evidence, all material compatibility blockers classified, cost model with explicit assumptions, ordered CF-03 backlog, and documented boundaries. A report alone is not sufficient. A PASS is not deployment approval.

## Official technical references (checked 2026-12-29)

- Workers Node.js compatibility: https://developers.cloudflare.com/workers/runtime-apis/nodejs/
- Workers compatibility dates: https://developers.cloudflare.com/workers/configuration/compatibility-dates/
- Python Workers model: https://developers.cloudflare.com/workers/languages/python/how-python-workers-work/
- Python Workers standard library: https://developers.cloudflare.com/workers/languages/python/stdlib/
- D1 SQL statements and transactions: https://developers.cloudflare.com/d1/sql-api/sql-statements/
- D1 limits: https://developers.cloudflare.com/d1/platform/limits/
- Containers overview (Workers Paid): https://developers.cloudflare.com/containers/
- Containers pricing: https://developers.cloudflare.com/containers/platform/pricing/
- Vectorize limits: https://developers.cloudflare.com/vectorize/platform/limits/
- Queues limits: https://developers.cloudflare.com/queues/platform/limits/
- Workflows limits: https://developers.cloudflare.com/workflows/reference/limits/
- R2 Workers API: https://developers.cloudflare.com/r2/api/workers/workers-api-usage/
- R2 limits: https://developers.cloudflare.com/r2/platform/limits/
- Durable Objects limits: https://developers.cloudflare.com/durable-objects/platform/limits/
