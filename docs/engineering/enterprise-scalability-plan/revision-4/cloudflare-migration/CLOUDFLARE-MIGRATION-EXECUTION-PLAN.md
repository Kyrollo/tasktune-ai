# TaskTune AI — Cloudflare Migration Execution Plan

- **Plan ID:** CF-MIGRATION-001
- **Baseline:** R4-6.5.11
- **Owner decisions:** Cloudflare-first hosting; Cloudflare Artifacts source repository; external AI providers
- **Prepared:** 2026-12-29
- **Execution mode:** Autonomous staged engineering with evidence-based handoffs
- **Release state:** Not production-ready; Remote D1 and production deployment remain blocked

## 1. Mission and completion definition

Migrate TaskTune AI from the current mixed local architecture to a Cloudflare-hosted SaaS architecture without losing existing behavior, data integrity, security boundaries, or recovery capability.

The project is complete only when:

1. Every feature included in the approved SaaS release scope is implemented and contract-compatible.
2. Authentication, authorization, tenant isolation, billing/entitlements, and core customer workflows pass authenticated tests.
3. The Cloudflare runtime and data services pass local and authorized staging verification.
4. External AI, retrieval, file scanning, and background jobs pass real integration tests.
5. Security, reliability, cost, recovery, observability, and legal/commercial readiness are accepted.
6. A separate owner approval authorizes production database operations and a separate approval authorizes production deployment.

Do not present a local Worker build, successful Miniflare test, or preview deployment as production acceptance.

## 2. Starting checkpoint — R4-6.5.11

Expected workspace: `E:/TaskTune/tasktune-ai-remediation`

Reported branch: `feat/production-remediation`

Reported commit: `12a7bd59d23bb4cd0776c7b1bc08ade47f60fd53`

The first action must be to re-verify these values; do not assume the worktree has not changed since the report.

### Known implementation and evidence

- 222-file recovery backup was verified; private backup: `E:/TaskTune/backups/r46511-20261229-160901`.
- 20 API routes were added across departments, positions, notifications, bugs, and personal settings.
- Local migrations 0007–0009 were added; migrations 0001–0006 were not rewritten.
- 13 frozen hashes matched at the checkpoint: seven protected assets plus six original migrations.
- 235 API actions across 44 controllers: 49 dispatch matches, 169 unmatched, 11 authentication-blocked, 6 deferred.
- Existing R4-6.5.11 evidence: original SQLite 79/79; migration regression 11/11; Python 129 passed; .NET 256 passed, 3 skipped; Workers 34 passed; frontend 21 passed; Playwright 3 passed; frontend lint/build passed; nine migration batches loaded locally in Miniflare.
- Test totals overlap; do not sum them.
- Three .NET tests were skipped for Redis/Qdrant/ClamAV availability. Those integrations remain unverified.
- Python pip-audit reported four unique orjson advisories. npm and NuGet scans were clean in the reported run. License inventory discrepancy (90 NuGet license records vs 112 inventory entries) remains to reconcile.
- Frozen retrieval evaluation is limited: the report includes 14 monolingual V3.1 holdout queries, 16 OOD cases, and two cross-language queries with no hits. No paid/live LLM evaluation ran.
- Git worktree is dirty and uncommitted. No push, Remote D1, deployment, or billing change occurred.

### Mandatory protected items

Preserve all seven protected assets and migrations 0001–0006 byte-for-byte. Recalculate their SHA-256 at the beginning and after every stage. Also preserve the full 13-hash baseline manifest. Do not restore from HEAD or overwrite working files wholesale. Preserve untracked gateway implementation and all user changes.

Protected assets:

1. `endpoint-authorization-matrix.csv`
2. `nodes.py`
3. `rag_engine_v2_baseline.mjs`
4. `rag_engine_v3_baseline.mjs`
5. `rag_engine.mjs`
6. `es8_rag_holdout_eval.test.mjs`
7. `es8_rag_holdout_v2_eval.test.mjs`

## 3. Non-negotiable authorization boundaries

### Prohibited until separate explicit approval

- Any Remote D1 read, write, migration, restore, or deletion.
- Any use of `--remote` or remote D1 REST/API operations.
- Any production Worker deployment, production environment binding change, DNS cutover, or customer traffic migration.
- Any production secrets mutation or billing change.
- Any destructive operation on Cloudflare resources.
- Any Git force-push, deletion of branches/repos, overwrite of existing Artifact repositories, or publication of private backups/logs.

### Separate approval gates

1. **Artifacts import approval:** Before creating/importing/pushing the source repository, present the sanitized source manifest, repository size, secret-scan result, target namespace/repository name, and expected cost. The owner has approved Artifacts as the target but has not approved overwriting an existing repository or publishing unreviewed files.
2. **Staging approval:** Before creating billable staging resources or deploying a staging Worker, present the resource list, expected monthly and one-time costs, test-data plan, and cleanup/rollback procedure.
3. **Remote D1 approval:** Before touching any remote D1, present exact account/database identity, current schema/tracking inventory, data reconciliation, backup/restore evidence, migration plan, command, and rollback/recovery plan. Wait for a separate explicit approval.
4. **Production approval:** Before production, present final acceptance, exact release commit, migration approval status, secrets/config checklist, DNS plan, rollback plan, monitoring plan, cost envelope, and customer communication plan. Wait for separate explicit go-live approval.

An approval for one gate does not approve another.

## 4. Target logical architecture

- **Source:** Cloudflare Artifacts private repository.
- **Build:** Workers Builds, first connected only to a dedicated staging Worker when staging is authorized. Do not connect to an existing production Worker.
- **Frontend:** React/Vite built and served as Worker Static Assets.
- **Public API:** Cloudflare Workers.
- **Relational data:** D1, subject to local D1 runtime compatibility and measured workload design.
- **Files:** R2 with D1 metadata and quarantine status.
- **Vector retrieval:** Vectorize, with an external embedding provider and external model inference.
- **Async work:** Queues and Workflows; make handlers idempotent and provide retries/DLQ/recovery.
- **Coordination:** Durable Objects only where serialized consistency, per-tenant coordination, or persistent connections are required.
- **Cache/config:** KV only for data whose consistency model allows eventual consistency; do not use KV for locks or authoritative session revocation.
- **Native/full Linux workloads:** Cloudflare Containers only when proven necessary (for example, selected Python services, ClamAV, or a carefully justified transitional runtime).
- **AI:** External providers through a provider abstraction. Store provider secrets only in Cloudflare secret bindings. Preserve tenant-level BYOK, budget/quota, audit, and privacy boundaries.
- **Email/payment:** Provider adapters; vendors must be chosen and approved separately. Do not invent payment or email providers.

## 5. Phased execution

### CF-00 — Re-establish and freeze R4-6.5.11 baseline

**Actions**
- Verify repository path, branch, HEAD, status, untracked files, ignored files, and current local changes.
- Verify backup archive, baseline manifest, candidate source manifest, recovery evidence, and all 13 frozen hashes.
- Capture file inventory, repo size (`git count-objects -vH`, working-tree file-size report), dependency lockfiles, current build/test commands, and configuration inventory.
- Identify secrets and private data without copying secret values into reports.
- Preserve the original worktree; use a separate candidate directory/worktree for Cloudflare adaptation.

**Tests / evidence**
- Hash verification 13/13.
- Backup archive integrity verification.
- Re-run the existing R4-6.5.11 test suites from the supplied environment where still available; report environment drift and exact command/output.
- `git diff --check`, tracked/untracked diff review, secret scan, and source-file inventory.

**Exit:** Baseline restored and reproducible; no protected hash changes; current source snapshot and deviations documented.

### CF-01 — Source preparation and Cloudflare Artifacts import

**Actions**
- Classify files: source, tests, documentation, manifests, generated files, local state, secrets, private diagnostics, backup data.
- Preserve necessary untracked source files and the gateway implementation; do not blindly stage the whole worktree.
- Exclude `.env*`, credentials, certificates/private keys, local DB files, customer data, `.venv*`, `node_modules`, build output, generated Wrangler artifacts, private recovery archives, and raw diagnostic logs.
- Check Artifacts repo and account storage limits against the measured Git repository size. Cloudflare Artifacts is GA as of 2026-12-10; verify live account entitlements, limits, and pricing again at execution time.
- Produce an import-ready sanitized repository snapshot and manifest.
- Present namespace, repository name, repo size, storage estimate, operation estimate, and secret-scan results for owner approval.
- After approval, create a new repo or import into an explicitly confirmed empty target. Never overwrite or delete an existing repository.
- Verify clone/fetch/push integrity and commit/tree hashes. Keep an independent offline recovery copy.

**Tests / evidence**
- Secret scan and banned-file scan.
- Git object and LFS inventory.
- Repository tree comparison against approved source manifest.
- Clone from Artifacts into a separate temporary directory and compare commit/tree hashes.

**Exit:** Source is stored in the approved Artifacts repository and can be cloned reproducibly; no Worker deployment is triggered.

### CF-02 — Cloudflare compatibility spikes (local only)

Create short, isolated vertical slices before large-scale porting:

1. React/Vite static build served by a Worker locally.
2. One representative API endpoint through Worker routing.
3. Local D1 binding and representative data access.
4. R2 object upload/download using local development support or an isolated local substitute, clearly distinguished from remote R2 verification.
5. Vectorize API adapter contract and a test index strategy; do not provision remote indexes without the staging resource gate.
6. External AI provider adapter with fake/local HTTP test server plus a separately documented real-provider verification plan. Never claim the fake server proves provider integration.
7. Queue/Workflow idempotent job prototype.
8. Durable Object coordination prototype only for a concrete requirement.
9. Container proof of concept for any service that cannot run as a Worker; measure startup, resource needs, health checks, and persistence assumptions.

**D1 compatibility checks**
- Run the actual local D1/Miniflare/Wrangler runtime, not only generic SQLite tests.
- Check every migration 0001–0009, D1 SQL syntax, PRAGMA use, foreign-key behavior, batch semantics, transaction controls, binding limits, row/blob limits, and migration tracking.
- D1 Worker binding calls reject manual transaction control statements; use D1-supported batch semantics where atomic multi-statement writes are required.
- Audit SQL Server-specific T-SQL, stored procedures, identity semantics, date/time handling, collation, JSON functions, locking, and query pagination.
- Do not run any remote D1 command.

**Exit:** Compatibility matrix, working local vertical slices, known gaps and go/no-go recommendations per service.

### CF-03 — Persistence and data-access migration

**Actions**
- Map the SQL Server reference schema and every D1 table/index/constraint.
- Reconcile tenant/company identifiers, roles, owner/legacy mappings, creator IDs, timestamps, audit rows, quotas, and personal-vs-company settings.
- Build a D1 repository/data-access layer behind explicit interfaces.
- Port queries incrementally. Preserve transaction boundaries and race protection.
- Decide D1 database topology only after synthetic workload and tenant-size modelling; do not assume one DB per tenant.
- Implement local seed data, deterministic fixtures, backup/export and restore rehearsal tooling.
- Preserve migration history 0001–0009; any new change must be a new migration and must pass compatibility and rollback/interruption tests.

**Tests / evidence**
- CRUD and contract tests against local D1.
- Referential integrity, uniqueness, tenant isolation, concurrent child-write/race tests.
- Fresh install, upgrade, repeat, partial failure, interrupted migration and recovery tests.
- Query parity against the .NET reference fixtures.

**Exit:** All data paths in the initial SaaS scope use local D1 correctly; reconciliation and restore playbooks are reproducible. Remote migration remains blocked.

### CF-04 — API and business-logic parity

**Actions**
- Treat `routes.csv` and reflection output as the action inventory; refresh from the current repository and do not rely on frozen counts if source changed.
- Triage all 235 actions by product scope, dependency graph, auth requirement, risk, and customer journey.
- Complete the 169 unmatched actions or explicitly defer/exclude each action through a documented product-owner scope decision. Do not quietly omit them.
- Resolve six deferred 501 actions and 11 auth-blocked actions as their prerequisites close.
- Start with foundational dependencies: identity, organization/company, membership, roles/permissions, user profiles, project/task dependencies, settings, and audit.
- Implement endpoint DTOs, validation, statuses, error responses, authorization, tenant filters, transaction semantics, audit, and pagination to match the reference.
- Keep .NET reference tests as an oracle until each action has contract parity evidence.

**Tests / evidence**
- Per-action contract tests (success, validation, unauthenticated, unauthorized, wrong tenant, not found, conflict, error).
- Role matrix and tenant matrix.
- Cross-tenant negative tests, suspended/inactive membership, role overrides, legacy owners, task scope, comment/subtask races.
- Coverage report comparing source-controller actions with Worker routes and test IDs.

**Exit:** 100% of actions in the approved SaaS release scope have tested parity or a formal, owner-approved defer/exclude decision; no unexplained high-risk gaps.

### CF-05 — Authentication and security foundations

**Owner decisions required:** password policy and account recovery/MFA policy. The agent must propose options with trade-offs but must not invent or silently select product security policy.

**Actions**
- Implement registration/login/logout, password hashing, account verification, password recovery, refresh rotation, access-token expiry, persistent sessions, revocation, MFA lifecycle, rate limits, lockout/abuse controls, and replay protection.
- Move authoritative session/revocation/replay state out of process memory to a Cloudflare primitive selected by tested semantics (for example, D1 plus Durable Objects where serialized coordination is required).
- Enforce RBAC and tenant membership on every data-access path.
- Define secret rotation and provider-key/BYOK isolation.

**Tests / evidence**
- Full authenticated browser lifecycle.
- Refresh token replay, concurrent refresh, revocation propagation across simulated instances, MFA recovery, lockout, rate-limit and tenant-boundary tests.
- Security regression and threat-model review.

**Exit:** Authentication lifecycle is persistent, multi-instance-safe, and passes browser, API, and negative authorization tests.

### CF-06 — Files, retrieval, external AI, and background processing

**R2 / file workflow**
- Introduce upload intents, authorization, size/type validation, tenant-bound object keys, quarantine state, scan status, signed access, deletion, and retention.
- Integrate ClamAV in a Container only after a local proof of concept validates signature updates, memory/CPU, timeouts, large-file behavior, and failure paths.
- Ensure failed/unavailable scanning leaves files quarantined, not accessible.

**Vectorize / RAG**
- Audit Qdrant collections, vector dimensions, distance metric, metadata schema, filter semantics, namespaces, deletes/updates, and current embeddings.
- Keep external embeddings and inference per owner decision; record provider/model/version/dimensions.
- Migrate a controlled corpus sample to Vectorize and compare recall@k, precision@k, MRR, nDCG, OOD false positives, Arabic/English and cross-language queries.
- Do not claim RAG parity from the existing small holdout alone.

**External AI provider**
- Add provider adapters, BYOK, per-tenant secrets, quotas, reservations, settlement/refunds, timeouts, bounded retries, cost accounting, structured outputs, redaction, and audit.
- Verify real providers only in an authorized nonproduction environment with test credentials and approved data.

**Queues / Workflows**
- Port long-running ingestion, scanning, email, notifications and other asynchronous jobs.
- Make jobs idempotent; define retry caps, DLQ, observability, replay protection and manual recovery.

**Exit:** Each integration has real service-level tests and failure/recovery tests; test doubles are clearly labelled and never reported as live integration evidence.

### CF-07 — Frontend and end-to-end SaaS journeys

**Actions**
- Keep React/Vite but replace only the API base/routing/configuration needed for Cloudflare.
- Verify SPA fallback, static asset caching, CSP/security headers, CORS, cookie/session behavior, error handling and environment separation.
- Complete Arabic/English and RTL/LTR journeys.
- Verify accessibility, responsive layouts, loading/empty/error states and notices.
- Implement complete customer journeys: registration, organization setup, invitation, roles, projects/tasks, notifications, knowledge base, AI use, quota/entitlement behavior, account recovery and user settings.
- Billing/subscription/payment journey must use an owner-selected processor and approved test environment; do not invent a vendor.

**Tests / evidence**
- Authenticated Playwright tests with seeded tenant A and tenant B.
- Full happy paths plus permission failures, expired sessions, quotas, failed provider calls, failed file scans and retry/recovery cases.
- No browser test should rely only on anonymous rendering or a health endpoint.

**Exit:** All release-scope journeys pass against the integrated local Cloudflare runtime; no cross-tenant leakage.

### CF-08 — Supply chain, security, reliability, and cost

**Actions**
- Resolve or formally assess the four unique Python/orjson advisories; rerun pip-audit with evidence. Do not suppress findings to get a green result.
- Reconcile NuGet license inventory discrepancy (90 license records vs 112 inventory entries).
- Regenerate SBOMs from the exact release candidate source snapshot.
- Scan secrets, dependencies, containers, IaC/config, and repository history where feasible.
- Verify WAF/rate-limits, CORS, CSRF where relevant, XSS, SSRF, injection, file upload, logging, secrets, authz, data isolation and audit.
- Test concurrent Worker/API and database traffic, queue backlogs, container cold starts, multi-instance behavior, provider timeouts, rate limits and recovery.
- Test backup/restore and document RPO/RTO targets.
- Build a usage-based cost model for Workers, D1, R2, Vectorize, Queues, Containers, Artifacts, email, payment, and external AI. Include realistic tenant count, active users, requests, storage, vector dimensions, tokens, files and retention. Set alerts/spending limits where supported and monitor for account-wide impact.

**Exit:** No unresolved Critical findings; High findings are fixed or explicitly accepted by the owner; cost envelope and recovery objectives are accepted.

### CF-09 — Documentation and release candidate packaging

**Actions**
- Update architecture, runbooks, local setup, environment variables, secrets inventory (names only), migration procedure, backup/restore, incident response, monitoring, billing/usage, privacy/data flows, and onboarding.
- Create a reproducible release candidate from a clean source tree in Artifacts.
- Ensure builds are deterministic and test commands are documented.
- Run the complete test matrix on the exact candidate commit.

**Exit:** Candidate has a unique commit identifier, SBOM, test evidence, release notes, rollback plan, known-risk register, and no unaccounted working-tree changes.

### CF-10 — Staging deployment (separate approval)

Blocked until a staging approval explicitly authorizes the exact Cloudflare resources and cost envelope.

**Actions after approval**
- Provision separate staging Worker, D1, R2, Vectorize, Queues, Durable Objects, Container resources and secrets as needed.
- Use synthetic or approved de-identified test data only.
- Connect Artifacts/Workers Builds to the dedicated staging Worker, never to the current production Worker.
- Confirm branch/build settings and ensure no route from this workflow targets production.
- Run authenticated E2E, tenant isolation, real external AI test, file scanning, queue/workflow, quota, backup/restore, load and failure tests.

**Exit:** Staging Acceptance Report is signed and all staging blockers are closed. Staging approval does not imply Remote D1 or production approval.

### CF-11 — Remote D1 migration and live verification (separate approval)

Blocked until separate explicit Remote D1 approval for the exact operation.

Before asking for approval, prepare:
- exact Cloudflare account and database identifiers (no guessing),
- current remote schema and migration/tracking state using owner-authorized read-only inspection,
- drift report vs 0001–0009,
- legacy roles/creators/tenant reconciliation,
- verified backup and tested restore procedure,
- migration command and expected effects,
- stop/rollback/recovery procedure,
- staging evidence and owner-visible risk assessment.

Do not apply or inspect a remote database before that separate approval. Do not replay raw 0005 or 0006. Do not assume empty or fresh database state.

**Exit:** Exact remote D1 migration is verified against the authorized plan, with integrity and application smoke-test evidence.

### CF-12 — Production go-live (separate approval)

Blocked until the owner issues a separate explicit production go-live approval.

**Required before asking**
- signed Staging Acceptance;
- approved release commit and exact build artifacts;
- Remote D1 approval and successful migration evidence, if production data is required;
- final security, supply-chain, performance, backup/restore and cost sign-off;
- selected domain, DNS/TLS, email and payment providers;
- production secret/rotation plan;
- monitoring, alerting, incident ownership, rollback and customer support plans;
- privacy policy, terms, data-processing disclosures and applicable compliance review.

**Actions after approval only**
- deploy the approved candidate to the production Worker;
- perform approved production data migration;
- apply DNS/custom-domain cutover;
- run post-deploy smoke and authenticated customer-journey tests;
- monitor errors, latency, database load, quota enforcement, AI spend and cost.

**Exit:** Production Acceptance and Go-Live report with the exact deployed commit, migration version, test evidence, monitoring links, rollback readiness and unresolved-risk disclosure.

## 6. Stage handoff requirements

Every stage must produce a report under:

`docs/engineering/enterprise-scalability-plan/revision-4/cloudflare-migration/handoffs/`

Required file naming: `CF-XX-HANDOFF.md`.

Every report must record:

- stage ID and status (`PASS`, `PARTIAL`, `BLOCKED`);
- objectives and completed work;
- files created/modified/deleted;
- exact commands, versions, exit codes and actual test counts;
- failed/skipped tests and reasons;
- security/database/tenant-isolation impact;
- hash verification for protected assets and migrations;
- Cloudflare resource mutations and estimated/actual costs (or explicitly `none`);
- known issues, owner decisions, and next-stage prerequisites;
- artifacts/evidence paths and exact candidate commit/tree hashes.

The central ledger must be updated after each meaningful step. Do not mark a task `VERIFIED` without evidence.

## 7. Global acceptance gates

- No protected-file or migration checksum drift without an approved and reviewed change.
- No unexplained API action in the approved release scope.
- No Critical security issue.
- No unaccepted High security/data-integrity issue.
- Authenticated end-to-end tests pass.
- Cross-tenant negative tests pass under concurrency.
- Actual D1 compatibility passes locally before any remote D1 approval request.
- External provider, R2 scanning, Vectorize, Queues and Workflow failure paths tested.
- CI is evidenced on the exact release candidate.
- SBOM, dependency scan, license audit, performance results, cost model and recovery tests accepted.
- Staging and production approvals are separate and explicit.

## 8. Current Cloudflare constraints to verify at execution time

- Artifacts is GA as of 2026-12-10. The free tier lists 32 MB per repository and 100 MB account storage; the paid pricing page lists 1 GB included storage and usage charges beyond included allowances. Check current account plan and measured repository size before import.
- Workers Paid has a $5/month account minimum according to the current pricing documentation; Containers require Workers Paid. This is not a total SaaS cost estimate.
- D1 currently documents a 10 GB maximum per paid database and single-threaded query processing per database. Measure before committing to topology.
- Python Workers run on Pyodide; `threading` and `multiprocessing` are not functional there. Use Containers for incompatible workloads only after proof of concept.
- Queue delivery can retry; design idempotent consumers and DLQ/recovery paths.
- Durable Objects are for stateful coordination/strong consistency, not a general replacement for stateless Worker APIs.

The agent must re-check live official documentation and account entitlements before provisioning; these constraints can change.

## 9. Official documentation

- Artifacts: https://developers.cloudflare.com/artifacts/
- Artifacts pricing: https://developers.cloudflare.com/artifacts/platform/pricing/
- Artifacts/Workers Builds: https://developers.cloudflare.com/workers/ci-cd/builds/git-integration/artifacts-integration/
- Workers Builds: https://developers.cloudflare.com/workers/ci-cd/builds/
- Workers pricing: https://developers.cloudflare.com/workers/platform/pricing/
- D1 limits/pricing: https://developers.cloudflare.com/d1/platform/limits/ and https://developers.cloudflare.com/d1/platform/pricing/
- D1 SQL statements: https://developers.cloudflare.com/d1/sql-api/sql-statements/
- R2 pricing: https://developers.cloudflare.com/r2/pricing/
- Vectorize pricing: https://developers.cloudflare.com/vectorize/platform/pricing/
- Containers: https://developers.cloudflare.com/containers/
- Python Workers constraints: https://developers.cloudflare.com/workers/languages/python/stdlib/
- Queues retries: https://developers.cloudflare.com/queues/configuration/batching-retries/
- Durable Objects guidance: https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/
- Workflows: https://developers.cloudflare.com/workflows/

---

**Current next action:** Start CF-00 only. Do not deploy, access Remote D1, push to Artifacts, change billing, or modify production resources until the applicable gate is approved.
