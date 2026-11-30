# TaskTune Production Remediation — All Remaining Work

**Evidence date:** 2026-11-30 (UTC+02:00)  
**Worktree:** `E:\TaskTune\tasktune-ai-remediation`, branch `feat/production-remediation`  
**Base SHA:** `8dcf1be8c6c7a68df04eed0a052c3711a92e3d1f`  
**Release verdict:** **NO-GO** until every applicable task below has current evidence and named sign-off.

**Status note (2026-11-30):** This checklist was reconciled against the historical remediation plan and local master execution instructions. The original `main-reindex` target and audit SHA are historical; this worktree is based on the current `main` default branch tip. Existing checks count as complete only where current evidence and limitations are recorded. Newly found agent security issues are tracked below.

This is the authoritative checklist of unfinished work. Completed local checks and current evidence are recorded in [IMPLEMENTATION_STATE.md](IMPLEMENTATION_STATE.md) and [RELEASE_EVIDENCE.md](RELEASE_EVIDENCE.md). A check marked blocked by an external decision must not be represented as complete. The full-source scan `fbb44474-5bc2-4db5-a913-12c5cd9126e8` remains partial (8/489 inventory rows closed); prior diff scan `d770a15f-215a-4927-a894-81ef83e68191` remains partial (22/75 changed-file rows closed); scan `8ac9d6c1-b6e6-4537-ab78-e98ec0f4a5b4` is superseded. Diff scan `e9a1ade7-1086-4079-bcd5-b4f9b37fac70` reviewed 8/83 rows on an older snapshot and is stale. Fresh diff scan `9c2c0371-5462-479b-8291-8a1161350b6b` targets digest `codex-security-snapshot/v1:sha256:5491293e73261a5bfd5cc114ddba7951c4786eced2f49eaacdfc4c6c9d186881` (83 rows; threat model drafted, 0/83 file review receipts closed). No scan is a clean-scan certificate; full review remains open.

## Remaining work ownership

Names and due dates have not been supplied, so this table assigns accountable roles only. The release owner must replace each role with a named person and due date before sign-off.

| Workstream | Accountable role | Required inputs or approval |
|---|---|---|
| GitHub CI and `main` protection | Repository owner / CI maintainer | Exact required checks, existing ruleset evidence, approval to apply changes |
| Migration and combined restore | Database owner / operations owner | SQL Server 2022 target, restore target, approved RTO/RPO |
| Authorization and security scan | Engineering owner / independent security reviewer | Complete route and data-path evidence; review of current scan and residual findings |
| Historical secret provenance and key operations | Credential owner / security owner | Deployment/provenance assessment, secret-manager recovery procedure; separate approval for any real rotation |
| Billing processor | Business/legal owner / billing engineer | Seller country, legal entity, tax/currency obligations, eligible processor and sandbox |
| Email canary and outbox operations | Communications owner / operations owner | Approved staging mailbox/provider and controlled synthetic-recipient window |
| AI agents, quotas, files/RAG, payroll | Product owner / engineering owner | Feature acceptance, synthetic test data, and payroll scope decisions |
| Ingress, deploy/rollback, monitoring, DR, load/ZAP | Operations owner / security owner | Staging topology, domain, orchestrator, alert/on-call ownership, test window |
| Commercial readiness sign-off | Named engineering, security, operations, product, and business/compliance approvers | Final SHA evidence package and explicit accepted-risk record |

## 1. P0 — Release blockers

### Immediate execution queue

Complete these items in order and update the evidence documents as work finishes.

- [x] **A. Finish agent request-boundary verification.** Pure ASGI middleware bounds and buffers chunked bodies before application dispatch, so an early endpoint response cannot bypass the 413. It also enforces a total request-body read deadline (60 seconds by default, operator-configurable), returns 408, and releases the concurrency slot. Declared-length, chunked, early-response, health-route, authorization, slow-body timeout, line-ending-independent migration checksum, and full Python tests pass (47); `compileall` passes. Buffering is bounded by request size, concurrency, and time; memory settings still need tuning to the container budget.
- [x] **B. Fix provider URL SSRF/DNS rebinding in agent and API paths.** Agent Anthropic/OpenAI-compatible calls plus API model discovery and Knowledge Base embeddings validate DNS at connection time and connect directly to the validated IP while TLS retains the original hostname. Private/reserved answers are rejected unless an operator configures exact host-to-IP pairs. Redirects, ambient proxies, outbound cookies, and response cookie persistence are disabled on shared outbound clients. Python regressions cover loopback/private/link-local rebind, mixed DNS results, public IP pinning, exact private allowlisting, sync/async wiring, cookie isolation, and well-known NAT64 rejection. .NET tests cover reserved/private/mixed answers, exact allowlisting, embedding client selection, Teredo/6to4 blocking, and handler policy including disabled cookies. Approved live-provider connectivity and staging egress policy remain open; the deferred NAT64 finding requires deployed network-topology evidence.
- [x] Wire private-provider exact allowlists and bounded agent request/concurrency settings into the production Compose environment, empty/closed by default; review actual orchestrator behavior remains a P2 task.
- [ ] **C. Complete security review.** Finish reviewing the active full-source scan and new agent findings; record severity, reachability, remediation/defer decision and evidence for each. Run a diff scan after source fixes. List unreviewed surfaces if scan coverage remains partial.
- [ ] **D. Close P0 database and identity evidence.** Fresh install, upgrade from `010`, synthetic tenant/session invariants, rerun, injected tracking failure recovery, checksummed backup, `RESTORE VERIFYONLY`, and restore to a second disposable database now pass locally. Remaining: production SQL Server 2022 rehearsal/DB-owner review; combined and off-host restore; complete route/resource/field plus all data-path authorization matrix and adversarial tests; isolated SQL authorization cost measurement; owner review of secret findings/storage access; and the operational secret-manager backup/restore/rotation recovery drill. Route metadata inventory covers 233 actions but is not the complete authorization matrix.
- [ ] **E. Close P1 product evidence.** Complete E2E, billing, email outbox, AI quota/agents, privileged MFA recovery, distributed rate limits/proxy, payroll, file/RAG lifecycle, and SBOM/license/CI reviews below. Keep live services disabled until their gates pass.
- [ ] **F. Close P2 operations after owner inputs.** Validate topology, deploy/rollback, alert ownership, off-host combined restore and approved staging load/ZAP; retain artifacts and residual risks.
- [ ] **G. Release evidence and sign-off.** Tie evidence to one immutable commit, obtain required GitHub CI and owner-approved branch protection, assign residual-risk owners, and obtain named sign-offs. Keep NO-GO until each applicable gate is accepted.

### Newly confirmed agent security findings (2026-11-30)

- [x] **Request body limit bypass:** prior HTTP middleware only rejected oversized numeric `Content-Length`; chunked requests without it were accepted. A regression reproduced HTTP 200. The ASGI middleware now returns 413 before the app runs, including endpoints that otherwise return without reading the body. Full Python suite passes.
- [x] **Provider URL SSRF / DNS rebinding:** save-time validation alone was insufficient in agent provider requests, API model discovery, and Knowledge Base embedding calls. Safe sync/async Python clients and the shared .NET `AIProviderEgress` client now validate each connection and pin the checked IP; private/reserved destinations require an exact operator allowlist; proxy routing, redirects, and shared cookie state are disabled. Regression tests pass; approved live-provider connectivity and staging egress policy remain separate release evidence gates.

### P0.1 Current GitHub CI

- [x] Parse all three GitHub workflow YAML files locally with the repository's existing `js-yaml` dependency; all contain valid workflow documents with jobs. All third-party actions use verified immutable commit SHAs.
- [x] Reconcile declared CI runtimes and isolation: .NET 10 SDK/`net10.0` target, Python 3.12, Node 22, disposable SQL Server service databases, and 14-day E2E report retention.
- [ ] Commit the reviewed remediation changes and open a PR only when authorized by the repository owner.
- [ ] Obtain successful required GitHub checks on the exact final remediation SHA, including backend, frontend, Python, E2E, and dependency jobs where configured.
- [ ] Attach the final SHA, run URLs, job results, and retained E2E artifacts to [RELEASE_EVIDENCE.md](RELEASE_EVIDENCE.md).

### P0.2 `main` branch protections

- [ ] Have a repository owner inspect existing `main` rules and compare them with [BRANCH_PROTECTION_PROPOSAL.md](BRANCH_PROTECTION_PROPOSAL.md).
- [ ] Owner approves required reviews, stale-review dismissal, conversation resolution, required CI checks, force-push/deletion restrictions, and administrator bypass policy.
- [ ] Owner applies approved rules and supplies evidence (ruleset link/export or screenshots).
- [ ] Verify the effective rules after application. Do not change GitHub settings without explicit owner approval.

### P0.3 Migration recovery and restore

- [x] Create uniquely named disposable SQL Server databases; migration tests never write to `TaskTuneAIDatabase`.
- [x] Rehearse fresh base-schema installation through migration `022`, rerun/idempotency, and an upgrade from `010` through `022` with synthetic tenant, user, and pre-existing session rows. The `022` tracking-write failure was injected; the partial schema/no history-row state was observed and a rerun succeeded after removing the synthetic failure trigger.
- [x] Back up migrated disposable databases with checksums, run `RESTORE VERIFYONLY`, restore to second unique disposable databases, and verify schema, migration history, tenant/user preservation, and existing-session MFA default `false`. Both temporary databases and backup files are cleaned up. A local SQL Server 2025 rehearsal measured 1,122 ms for database creation, upgrade, invariants, backup, and restore checks, excluding build and teardown; this is not a production RTO. Off-host/combined dependency restore, production SQL Server 2022 rehearsal, approved RTO/RPO, and database-owner review remain open.
- [x] Reconcile the registry/checksums and historical rehearsal report against the final migration set, including migration `022`; the registry distinguishes the historical rehearsal through `021` from the current disposable `022` evidence.
- [x] Document script prerequisites, transaction/batch boundaries, backup recovery point, rerun/restore procedure, and observed local rehearsal duration in the migration registry and production runbook.
- [ ] Obtain database-owner review; rehearse against the intended SQL Server 2022 production image and verify the complete operator procedure on an isolated restore target.
- [ ] Decide whether to add a migration runner that records/verifies actual SQL file digests. Current `SchemaMigrations.Sha256Hex` stores SHA-256 of migration names, while [MIGRATION_REGISTRY.md](MIGRATION_REGISTRY.md) stores verified full-file checksums; require artifact-to-registry verification before applying scripts until the owner approves a runner design.

### P0.4 Tenant authorization and data paths

- [x] Generate and retain the compiled route/method/authorization metadata inventory for all 233 routed API actions in [endpoint-authorization-matrix.csv](../security/endpoint-authorization-matrix.csv). This covers route and authorization metadata only.
- [ ] Complete a route × role × tenant × resource × field authorization matrix for every API controller and endpoint.
- [ ] Trace data access paths through EF/global-filter bypasses, raw SQL, background workers, scheduled tasks, webhooks, exports, attachments/blob storage, caches, search/vector retrieval, and Python agent calls.
- [ ] For each path record tenant source, caller identity propagation, authorization point, object ownership check, and negative test.
- [ ] Add SQL Server adversarial tests for any confirmed gaps: cross-tenant object IDs, role escalation, query-filter bypass, worker context, webhook object binding, export/file retrieval, and RAG/agent context isolation.
- [ ] Re-run all relevant tests against disposable SQL Server and record the completed matrix and uncovered paths.
- [x] Reproduce and fix stale session/tenant authorization across API replicas by removing the process-local validation cache from middleware decisions; every authenticated request now checks current user, session and tenant status from SQL. Regression reproduced stale 200 before the fix and now returns 401; full .NET suite passes with disposable SQL Server and Redis.
- [x] Add an explicit tenant check through the Knowledge Collection Access -> Collection relationship, in addition to the access-row tenant filter and EF global filters. A synthetic mismatched-tenant grant regression confirms it cannot grant the foreign collection; the complete collection/resource authorization matrix remains open.
- [ ] Measure the per-request SQL authorization-check cost under approved isolated load testing; retain authoritative SQL checks unless a shared, revocation-consistent cache is designed and tested.

### P0.5 Secrets and key lifecycle

- [x] Run Gitleaks v8.30.1 against the 263-commit reachable history and 491 current tracked/non-ignored files, with redaction enabled; retain the sanitized evidence and scanner/image digest in [secret-scan-report.md](secret-scan-report.md). It reported 12 historical and 4 current-file matches.
- [ ] Have the credential owner assess the historical high-entropy JWT `SecretKey` found in public history and confirm whether it was ever deployed; assess fixture provenance without printing/copying values. Record whether each is active, exposed, revoked, or false positive. Any real credential rotation and token invalidation require explicit approval.
- [ ] Review secret storage, least privilege, rotation, access logging, and key versioning for application/provider/database/storage/backup credentials.
- [x] Add a synthetic rotation regression: encrypt with the legacy key, re-save under the new active key while both keys are available, remove the old key, then decrypt with only the new key; plaintext persistence is rejected. Full backend suite passed 205/205 on 2026-11-30; see [RELEASE_EVIDENCE.md](RELEASE_EVIDENCE.md).
- [ ] Complete the operational synthetic backup/restore/rotation/recovery drill with the actual isolated secret-manager and backup procedure; review access, retention, and recovery authorization.
- [ ] Rotate a real credential only if exposure is confirmed and an owner explicitly authorizes the exact rotation and dependent-service updates.

## 2. P1 — Product and security assurance

### P1.1 Billing

- [x] Add the internal provider-neutral checkout contract and explicit sandbox adapter; unknown/unconfigured processors fail closed. Production provider registration, sandbox-activation gates, webhook replay/retry paths, and adapter regressions passed the 205-test backend suite. This local interface does not constitute a real processor integration.
- [ ] Establish seller country/legal entity, supported currencies, tax/merchant obligations, and processor eligibility.
- [ ] After eligibility is established, select an approved processor and implement its adapter, signature verification, checkout, subscription lifecycle, cancellation/refund/dispute behavior, reconciliation, and idempotency semantics.
- [ ] With approved sandbox credentials and synthetic data, test success, decline, duplicate/out-of-order event, invalid signature, timeout, retry, cancellation, refund, and reconciliation paths.
- [ ] Verify production configuration fails closed and sandbox routes/events cannot activate paid entitlements in Production.
- [ ] Record provider sandbox evidence. No live payment or production credential use without separate approval.

### P1.2 Email and communications

- [ ] Keep delivery disabled until a named owner approves an isolated staging canary and mailbox/provider.
- [ ] Validate approval/outbox authorization, deduplication, retry/backoff, bounce handling, dead-letter inspection/replay, provider timeout/ambiguous result reconciliation, and audit trail.
- [ ] Run a controlled canary with synthetic recipients; retain evidence and confirm suppression/disable procedure.

### P1.3 AI quota, agents, and provider boundaries

- [ ] Inventory every AI call in API, background work, and all five agents. For each, prove caller authentication, tenant/user scoping, quota reservation before provider call, settlement, and cleanup.
- [ ] Test success, missing usage metadata, partial usage, provider failure, timeout, cancellation, process crash, reservation expiry, duplicate settlement, suspended tenant, and quota exhaustion.
- [ ] Preserve “not reported” where provider usage is absent; reconcile conservative reservation, provider invoices, and internal cost records.
- [ ] Verify every agent’s authenticated caller context, prompt/data grounding, request/response contract, tenant isolation, bounded output/failure, timeout/retry policy, and usage reporting.
- [ ] Run external-provider checks only with approved sandbox credentials and synthetic data; document provider outage and secret-rotation behavior.

### P1.4 MFA and account recovery

- [ ] Validate privileged enrollment, step-up challenges, session refresh, device loss, TOTP recovery, backup codes, administrator recovery, lockout, and audit events in isolated staging.
- [ ] Obtain an owner-approved recovery policy with identity proofing, dual control where appropriate, rate limits, notification, and emergency access rules.
- [ ] Verify user-facing recovery and sign-in-again UX with browser E2E and accessibility checks.

### P1.5 Rate limits and proxy trust

- [ ] In isolated staging, run multiple API replicas against shared Redis and verify shared counters for every marked route and partition.
- [ ] Test Redis unavailable/slow/reconnect behavior, fail-closed semantics, expiry, key cardinality, and protection from caller-controlled partition keys.
- [ ] Validate forwarded headers only from configured trusted proxies; test spoofed headers from untrusted clients and real ingress behavior.
- [ ] Record capacity limits and alert thresholds.

### P1.6 Payroll and HR

- [ ] Verify country-neutral arithmetic, rounding, snapshots, correction/version behavior, maker-checker separation, authorization, and audit history using synthetic cases.
- [ ] Obtain product/accounting owner sign-off on the neutral behavior and explicit exclusions.
- [ ] Do not implement statutory tax, payroll, or employment rules until a jurisdiction and approved primary sources are named.

### P1.7 Browser and API end-to-end coverage

- [ ] Build a clean isolated test stack with synthetic data and no production/provider credentials.
- [ ] Expand Playwright beyond the current 2/2 liveness smoke: anonymous/authenticated flows, MFA, role boundaries, tenant isolation, file access, billing sandbox, and agent/provider failures.
- [ ] Exercise the core product paths end to end: organization/permissions, employee lifecycle, project/task lifecycle, progress, search, reports/dashboards, attachments, and audit trail. Verify frontend/API contract alignment and failure states.
- [ ] Exercise SaaS onboarding, trial/upgrade/cancellation, seat/storage/AI entitlement enforcement, tenant data export, and tenant closure/deletion with synthetic tenants.
- [ ] Exercise HR access overrides/reporting lines, leave balances/requests/approvals, shifts, attendance corrections, and timesheets. Recruitment, goals, expenses, assets, and benefits remain scope decisions; record an owner decision for each.
- [ ] Retain trace, screenshots, test report, environment description, and cleanup evidence. Ensure tests do not use the existing application database.

### P1.8 Files, RAG, and privacy lifecycle

- [ ] Test malicious Office/PDF/archive corpus, decompression limits, parser failures, content-type spoofing, malware/quarantine behavior, and safe error handling.
- [ ] Verify private storage ACLs and object ownership for upload, download, deletion, exports, embeddings, search, and agent retrieval across tenants and roles.
- [ ] Verify retention, deletion propagation to blob/vector stores, backup expiry, and audit evidence.
- [ ] Verify data export and tenant closure remove or retain SQL rows, blobs, vector entries, caches, derived files, and backup copies according to documented retention rules.
- [ ] Add file and RAG permission tests to browser/API E2E and combined restore validation.

### P1.9 Supply chain and CI

- [ ] Run current dependency scans on the final remediation SHA and retain results.
- [ ] Complete license ownership and compatibility review for direct/transitive .NET, npm, and Python dependencies.
- [ ] Validate immutable GitHub Action commit pins and workflow syntax/execution on GitHub; retain source refs and successful run IDs.
- [ ] Review CI permissions, fork/PR behavior, artifact exposure, dependency cache boundaries, and secret availability. Keep permissions minimal.
- [ ] Update SBOMs from the exact release candidate SHA and verify package versions match lockfiles/resolved graphs.

## 3. P2 — Production operations

### P2.1 Ingress, deployment, and rollback

- [ ] Obtain the target topology: ingress/TLS termination, trusted proxy hops, DNS/domain ownership, API/frontend/agent placement, SQL/Redis/Qdrant/storage services, and secret manager.
- [ ] In approved isolated staging, validate TLS certificates/protocols, redirects, security headers, health/readiness/liveness probes, and dependency failure behavior.
- [ ] Verify deploy ordering, configuration validation, migration coordination, rolling/blue-green semantics, rollback triggers, and tested rollback procedure.
- [ ] Confirm whether the target uses Docker Swarm, Kubernetes, or ordinary Compose; verify actual replica behavior rather than assuming `deploy.replicas` is honored by the selected orchestrator.
- [ ] Validate liveness/readiness probes and dependency failure behavior in the built production images, including startup and shutdown ordering.
- [ ] Record service owners, capacity limits, and deployment runbook.

### P2.2 Monitoring and incident response

- [ ] Name alert owners and on-call escalation route for each production alert.
- [ ] Exercise alerts using synthetic test traffic and controlled dependency failures; verify delivery, deduplication, severity, and runbook links.
- [ ] Define incident response for tenant data exposure, provider credential compromise, billing webhook abuse, AI quota exhaustion, and backup failure.
- [ ] Define support, maintenance, incident communication, and access-review processes.
- [ ] Verify logs, metrics, alerting, on-call ownership, support contact, status communication, and escalation are ready before launch.

### P2.3 Backup and disaster recovery

- [ ] Configure encrypted off-host backups with access separation, retention, integrity checking, and restore permissions.
- [ ] Run a combined restore of SQL Server, attachments/blob data, Qdrant/vector data, and Redis or its documented rebuild state in isolation.
- [ ] Verify cross-system consistency and application behavior after restore; record elapsed time and measured RPO/RTO against owner-approved targets.
- [ ] Test backup failure alerts and document recovery roles, credentials/key recovery, and periodic drill schedule.
- [ ] Verify retention, export, deletion, and backup expiry procedures are consistent with approved data policy.

### P2.4 Performance and security testing

- [ ] Obtain approval for a dedicated isolated staging target and test window.
- [ ] Run representative load tests; capture resource saturation, latency/error percentiles, autoscaling/limits, and database/Redis behavior.
- [ ] Run ZAP/baseline and targeted authenticated scans only against that approved target; triage findings, fix blockers, and retain artifacts.
- [ ] Repeat material tests after fixes and obtain independent security review.

## 4. Release sign-off and approval gates

- [ ] Publish a final evidence package tied to one immutable remediation commit: SHA, CI links, test reports, migration/restore reports, authorization matrix, secret scan, SBOM/dependency/license review, provider/outbox evidence, E2E artifacts, operations tests, and residual risks.
- [ ] Assign an owner and due date to every residual risk; document accepted risks explicitly.
- [ ] Obtain named engineering, security, operations, product, and business/compliance sign-offs as applicable.
- [ ] Verify all required GitHub checks and `main` protection rules on the final PR/commit.
- [ ] Keep the release NO-GO until the evidence is reviewed and signed. Approval for readiness does not by itself authorize production deployment, customer data use, payment activity, or email delivery.

## External approvals and decisions still needed

See [DECISIONS_REQUIRED.md](DECISIONS_REQUIRED.md) for owners. The work that depends on these inputs cannot be truthfully marked complete before the relevant input or approval exists: GitHub rule changes; seller-country/provider selection; sandbox credentials; email canary; staging host/domain and service owners; secret manager; RTO/RPO; authorized load/ZAP window; credential rotation if needed; and named release/security sign-off.

## Safety boundaries

- Do not write to the existing `TaskTuneAIDatabase`; use only uniquely named disposable SQL Server databases with synthetic data.
- Do not push, merge, change GitHub settings, deploy, send email, charge payments, use production data, or rotate real credentials without the required separate approval.
- Keep billing provider-neutral and payroll country-neutral until the required business/legal decisions are approved.
