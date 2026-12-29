# ADR-001: Cloudflare-Native Hosting, Cloudflare Artifacts Source, External AI Providers

- **Project:** TaskTune AI
- **Decision ID:** ADR-001
- **Status:** Accepted by project owner
- **Decision date:** 2026-12-29
- **Starting checkpoint:** R4-6.5.11 — Local Recovery and Implementation
- **Scope:** Target architecture and migration direction. This ADR does **not** authorize Remote D1 operations, production deployment, GitHub changes, billing changes, or destructive repository actions.

## 1. Context

TaskTune AI is currently a local, uncommitted remediation worktree. The R4-6.5.11 evidence reports 20 newly implemented gateway routes, migrations 0007–0009, local test coverage, and partial parity with the .NET reference API. The application is not production-ready.

Known starting conditions from the R4-6.5.11 reports:

- Worktree: `E:/TaskTune/tasktune-ai-remediation`
- Branch: `feat/production-remediation`
- Reported commit: `12a7bd59d23bb4cd0776c7b1bc08ade47f60fd53`
- Changes are local and uncommitted; no Git push or release was performed.
- The gateway inventory contains 235 API actions from 44 controllers: 49 dispatch matches, 169 unmatched, 11 authentication-blocked, and 6 deferred.
- Authentication, full API parity, Redis/Qdrant/ClamAV integrations, external AI verification, security closure, load testing, and final acceptance remain open.
- Migrations 0001–0009 have local verification evidence. No Remote D1 migration has been performed.
- Seven protected assets and six original migrations (0001–0006) must remain byte-identical unless a future, separately reviewed change is approved.

The owner has selected:

1. **Hosting:** Cloudflare-first / all application infrastructure on Cloudflare where technically suitable.
2. **Source repository:** Cloudflare Artifacts.
3. **AI:** External AI providers, not Cloudflare Workers AI as the default inference provider.

## 2. Decision

### 2.1 Cloudflare is the target application hosting platform

Use Cloudflare as the primary host for the web application and application infrastructure. Prefer Workers-native services for request handling and managed platform services for data, files, asynchronous jobs, and coordination.

Cloudflare is the target host, not a requirement to force every workload into a Worker. Use Cloudflare Containers for workloads that demonstrably require a full Linux runtime, native dependencies, parallel CPU, or a complete filesystem. Container use must have a cost, lifecycle, resource, and operational justification.

### 2.2 Cloudflare Artifacts is the source repository of record

Use a private Cloudflare Artifacts repository as the primary Git-compatible source repository. Import a reviewed, sanitized snapshot of the R4-6.5.11 working tree, including approved untracked source files, while preserving a separate recovery backup and a complete source manifest.

Artifacts stores and versions source; it does not itself execute the application. Use Workers Builds to build and deploy the Worker from the Artifacts repository when deployment is separately authorized.

**Deployment safety:** Do not connect this repository to an existing production Worker. Do not configure a production deploy path or allow a `main` push to deploy customer-facing production. Use a dedicated staging Worker and preview branches when staging is authorized. Keep source import, preview deployment, staging deployment, Remote D1, and production deployment as distinct operations and approvals.

Before import, inspect the repository size and ensure secrets, `.env*`, private keys, access tokens, local databases, personal diagnostic logs, backups, `.venv`, `node_modules`, generated Wrangler files, build outputs, and customer data are excluded. Do not publish the private recovery archive.

### 2.3 Target application and API runtime

- React/Vite remains the frontend. Build and serve it using Cloudflare Workers Static Assets, subject to compatibility tests against the current Worker routing configuration.
- Cloudflare Workers is the preferred public API and application edge runtime.
- Migrate business capabilities from the .NET reference implementation incrementally, preserving contracts and behavior. The .NET codebase remains the reference oracle until route-by-route parity is demonstrated.
- Do not attempt a blind .NET-to-Workers rewrite. For each route, preserve DTOs, status codes, validation, authorization, tenant scoping, transaction behavior, error semantics, and audit behavior.
- A .NET Container is a conditional compatibility option only. It must not be treated as a drop-in replacement for the existing SQL Server-backed API: D1 is SQLite-based and is not a SQL Server network endpoint. If a .NET Container is retained, its data-access path must be explicitly designed and tested (for example, through an internal Worker service interface) without inventing a direct D1 SQL Server driver.

### 2.4 Data and storage target

| Current capability / dependency | Target | Decision and migration constraint |
|---|---|---|
| Transactional application data | Cloudflare D1 | Target primary relational store, conditional on schema/query/transaction/load compatibility. Audit every SQL Server-specific query and SQLite/D1 semantic difference. |
| User uploads and attachments | Cloudflare R2 | Store file objects in R2; store metadata, tenant ownership, scan status, and object keys in D1. Use quarantine-before-release for uploads. |
| Vector retrieval store (Qdrant) | Cloudflare Vectorize | Target vector index, conditional on dimension, metadata filter, delete/update, top-K, namespace, and retrieval-quality parity. |
| Embedding generation | External AI provider | Keep model execution external; record exact model/version/dimensions and preserve reproducibility. Do not silently change the current embedding model. |
| Redis cache / coordination | Cloudflare primitives by semantics | Use KV only for eventually consistent cache/configuration use cases; Durable Objects for serialized coordination, locks, per-entity state, or live connections; Queues/Workflows for asynchronous jobs. Do not treat KV as a Redis drop-in. |
| Background work | Cloudflare Queues and Workflows | Use Queues for message-driven processing and Workflows for durable multi-step processes with retries. Make handlers idempotent and use dead-letter/recovery paths. |
| Full Linux / native workloads | Cloudflare Containers | Use only where Workers/Python Workers are incompatible or resource constrained. Validate startup, scale-to-zero, CPU/memory/disk, timeout, and cost. |
| Malware scanning | ClamAV in a Cloudflare Container, if viable | Scan quarantined R2 objects via an asynchronous job. Verify signature updates, file-size limits, timeout, memory, failure handling, and false-negative risk. Never release unscanned files. |

**D1 topology is not yet fixed.** Do not assume one global D1 database or one database per tenant. First measure tenant size, write contention, query patterns, data residency, operational complexity, and cost. D1 currently documents a 10 GB maximum size per paid database and single-threaded processing per database; a sharding/routing strategy must be designed before scale claims are made.

### 2.5 External AI provider architecture

All generative inference and model execution remains external by owner decision. Implement a provider abstraction rather than binding domain code to a single vendor.

- Inspect the actual providers and models already referenced in the repository before selecting defaults.
- Store API keys as Cloudflare secrets in the target environment; never commit credentials or expose them to the browser.
- Add provider timeouts, retry policy, bounded concurrency, idempotency where applicable, token/cost accounting, request correlation IDs, and safe fallbacks.
- Preserve BYOK separation and prevent one tenant's keys, prompts, retrieval content, or usage from leaking to another tenant.
- Review what customer data leaves Cloudflare, provider retention/training settings, data-processing terms, regional processing, and disclosure/consent requirements before enabling customer traffic.
- Keep embeddings external too unless a future ADR explicitly changes that decision. Vectorize is the target vector store, not the model provider.

### 2.6 Environments and release controls

Maintain separate `local`, `staging`, and `production` configurations with separate bindings, databases, buckets, secrets, queues, vector indexes, and service names wherever applicable.

- Local: full automated verification with isolated local D1/Miniflare, local R2-compatible test strategy, and disposable service containers.
- Staging: only after separate staging provisioning/deployment authorization and cost review.
- Production: blocked until a separate written go-live approval.
- **Remote D1:** blocked until separate explicit owner approval for the exact account, database, migration plan, backup/reconciliation evidence, and command.
- No `--remote`, remote database API, live migration, production deployment, DNS cutover, customer data import, billing change, or destructive Cloudflare operation under this ADR alone.

## 3. Consequences

### Positive

- Source control and application hosting can be centralized within Cloudflare.
- Workers, D1, R2, Vectorize, Queues, Workflows, and Durable Objects reduce the number of separately operated infrastructure services.
- External AI preserves provider choice and avoids coupling TaskTune model execution to a single Cloudflare model catalog.
- Containers provide an escape hatch for native dependencies and full Linux workloads.

### Trade-offs and risks

- The migration is an architectural port, not a simple deploy. SQL Server-to-D1 compatibility, 235-action API parity, authentication, session persistence, tenant isolation, and integrations remain substantial work.
- D1 limits and single-threaded per-database execution require workload profiling and a considered partition strategy.
- External AI introduces provider availability, latency, cost, privacy, and data-residency dependencies.
- Cloudflare Containers are on Workers Paid and need workload-specific verification; using Containers indiscriminately can increase cost and complexity.
- Durable Objects, KV, Queues, and Workflows have different consistency/delivery semantics and cannot be substituted mechanically for Redis.
- Artifacts pricing and repository limits depend on plan and usage; measure actual Git repository size and operation/storage expectations before import.
- Payment processing, transactional email, identity verification, and some compliance functions may still require external providers even though application hosting is Cloudflare-first.

## 4. Rejected alternatives

- **Keep GitHub as primary source:** rejected because the owner selected Cloudflare Artifacts. A separate offline recovery copy remains mandatory.
- **Use Workers AI as the primary inference provider:** rejected by owner choice; external AI is the default.
- **Move every service into a Worker:** rejected because native libraries, full OS requirements, Python package compatibility, and resource-intensive jobs may need Containers.
- **Keep SQL Server as the permanent transactional store while claiming Cloudflare-only hosting:** rejected as inconsistent with the hosting decision. Any temporary coexistence must be explicitly documented and time-bounded.
- **Rewrite the entire .NET API in one pass:** rejected due to parity and regression risk. Use route-by-route migration with contract evidence.

## 5. Decision gates

| Gate | Required evidence | Approval |
|---|---|---|
| G0 — Baseline accepted | R4-6.5.11 integrity, source manifest, protected checksums, local test reproduction | Engineering checkpoint |
| G1 — Artifacts import | Sanitized snapshot, repository size/cost check, secret scan, backup verification, target namespace/repository identity | Owner authorization for source import |
| G2 — Architecture spikes | D1 compatibility, Worker API vertical slice, R2, Vectorize, external AI and Container feasibility reports | Architecture review |
| G3 — Staging resources/deploy | Cost envelope, isolated staging resource plan, test data only, rollback | Separate staging approval |
| G4 — Remote D1 | Exact DB, drift/reconciliation, backup/restore, migration dry-run, command review | Separate explicit Remote D1 approval |
| G5 — Production | Full release acceptance, security and operational sign-off, rollback, cost and legal review | Separate explicit Production Go-Live approval |

## 6. Revisit conditions

Revisit this ADR if D1 workload tests fail, a required workload cannot run safely on Workers/Containers, provider privacy or availability requirements cannot be met, Cloudflare pricing materially changes, data residency requires another platform, or the owner changes the external-AI decision.

## 7. Official Cloudflare references checked on 2026-12-29

- Artifacts overview and pricing: https://developers.cloudflare.com/artifacts/ and https://developers.cloudflare.com/artifacts/platform/pricing/
- Artifacts + Workers Builds integration: https://developers.cloudflare.com/workers/ci-cd/builds/git-integration/artifacts-integration/
- D1 limits and pricing: https://developers.cloudflare.com/d1/platform/limits/ and https://developers.cloudflare.com/d1/platform/pricing/
- Containers: https://developers.cloudflare.com/containers/
- Python Workers runtime limitations: https://developers.cloudflare.com/workers/languages/python/stdlib/
- Durable Objects design guidance: https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/
- Queues retry and delivery behavior: https://developers.cloudflare.com/queues/configuration/batching-retries/
- Vectorize pricing and dimensions: https://developers.cloudflare.com/vectorize/platform/pricing/
- Workers pricing and spending limits: https://developers.cloudflare.com/workers/platform/pricing/

---

**Approval recorded:** The owner approved the architecture choices Cloudflare-first hosting, Cloudflare Artifacts source repository, and external AI providers on 2026-12-29. This approval is not approval for Remote D1, staging deployment, production deployment, DNS cutover, billing modifications, or data migration.
