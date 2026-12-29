# Phase 8 — Production Readiness Plan

**Assessment date:** 2026-12-20 (Africa/Cairo)  
**Repository:** `Kyrollo/tasktune-ai`  
**Inspected worktree:** `E:\TaskTune\tasktune-ai-remediation`  
**Inspected HEAD:** `1e718db91199ff5eecfdd74badb06b85156482af`  
**Decision:** **NO-GO for production; planning complete, execution not authorized.**

## 1. Executive summary

Phases 1–7 contain substantial implemented controls and historical local test evidence. They do not establish production readiness. The current candidate has not reached GitHub, its evidence files describe multiple different snapshots, three infrastructure tests were skipped in the Phase 7 run, and neither official payment-provider sandbox nor external SMTP delivery has been demonstrated by the inspected evidence.

Read-only inspection confirmed the reported branch, HEAD, and 18 unpushed commits against the live remote branch. It also found two pre-existing working-tree modifications, branch protection requiring zero approvals rather than the documented one, incomplete production configuration delivery, missing Paymob subscription cancellation, and gaps in operational monitoring and disaster recovery. These require bounded implementation or external verification after approval.

The roadmap contains 13 sequential, independently testable phases. Each has a separate completion gate and rollback procedure. No phase may be declared complete because another phase's tests passed. A missing sandbox account, host, named owner, or acceptance decision leaves its gate blocked.

### Authorization and assessment boundaries

- This document is the only file created or edited for this task. Existing modifications were preserved.
- Inspection used Git history/diffs, source/configuration reads, artifact parsing and hash comparisons, read-only GitHub API calls, Docker client/service status, and public provider documentation.
- No application tests, builds, package installations, migrations, service startups, workflow dispatches, pushes, deployments, payments, or email deliveries were performed. No production service secrets were opened or used. GitHub inspection used the existing CLI authentication; only secret names/counts were requested.
- Test counts below are **verified contents of retained artifacts or explicitly labeled report claims**, not new executions. No coverage percentage is inferred from a test count.
- The EGM drift-review approach was applied to the seven remediation reports and their referenced implementation/evidence. Findings are incorporated here instead of creating a second EGM report, as only this planning document is authorized. This is not an independent human security assessment.
- All proposed mutations, commands with side effects, external canaries, and deployments below are future work requiring approval. Staging payment tests must use official test accounts and test instruments only. External email canaries require separate approval; sink/local SMTP tests cannot close delivery gates.

## 2. Verified repository baseline

### 2.1 Git and worktree

| Check | Observed evidence |
|---|---|
| Branch | `feat/production-remediation` |
| HEAD | `1e718db91199ff5eecfdd74badb06b85156482af` |
| Upstream | `origin/feat/production-remediation`, `16613e4e17142dca3f0cd365e523c4f8e8ddaed6` |
| Remote verification | `git ls-remote origin refs/heads/feat/production-remediation refs/heads/main` returned the same upstream SHA; remote `main` is `304075a32ba6d8b2d874cd7f96d6804aa6a5a081`. No fetch or push was needed. |
| Ahead/behind | 18 ahead, 0 behind the verified upstream branch |
| Existing modification 1 | `docs/security/endpoint-authorization-matrix.csv`: UTF-8 BOM removed from header; no other diff shown |
| Existing modification 2 | `tasktune-agents/agent1_chatbot/nodes.py`: raw bytes differ; content equals HEAD after CRLF-to-LF normalization |
| Current PR | [PR #3](https://github.com/Kyrollo/tasktune-ai/pull/3), `feat/production-remediation` to `main`; remote PR cannot include the 18 local commits yet |
| Production template | `.env.production.example` exists locally but is **not tracked**; `git check-ignore -v` identifies `.gitignore:2:.env*`. A clean checkout will not contain it. |

All 18 unpushed commits, oldest first:

| Commit | Recorded subject |
|---|---|
| `211229e` | feat: ClamAV upload gate, outbox delivery processor, comment delete, payroll maker-checker, IsActive mapping, anthropic usage fix |
| `b3d61d2` | test: add authz, SQL workflow, malware, RAG, outbox and e2e suites |
| `eaa2378` | ci: add license policy workflow and evidence/sbom/drill scripts |
| `3e2eed6` | docs: final release evidence, security matrices, commercial and compliance packages |
| `1e34b9c` | feat(phase-1): NuGet lockfiles, Bcl.Cryptography 10.0.16 fix, externalized license policy, auto-expiring python vuln gate, Dependabot |
| `3faed9e` | merge: complete Phase 1 (CI License Workflow & Supply Chain) |
| `5192fde` | feat(phase-2): 3-tier compose networking (edge/internal/egress), Caddy+SPA Dockerfile, healthchecks, trusted proxy |
| `3638bb8` | merge: complete Phase 2 (Docker Production Networking) |
| `a97cb96` | feat(phase-3): Redis auth+noeviction, Qdrant API key, /run/secrets, ProductionSecurityConfigValidator, persistent api_appdata, DR drill |
| `997aa8c` | merge: complete Phase 3 (Infrastructure Security) |
| `257dba0` | feat(phase-4): migration 023 SystemEmailOutbox, transactional invite/reset enqueue, Email:Mode (Disabled/Sink/Live), CRLF/domain guards, real SQL+SMTP suite |
| `98f6292` | merge: complete Phase 4 (Email System & Transactional Outbox) |
| `5bc5706` | feat(phase-5): strict SPA CSP, external theme-init.js, HttpOnly SameSite=Strict refresh cookie, in-memory JWT, CSRF origin/header guard, MFA ThreatGuard fix, 6/6 Chromium E2E |
| `814f96b` | merge: complete Phase 5 (Frontend Security, CSP & Cookie Auth) |
| `cf54306` | feat(phase-6): migration 024 invoice sequence & BillingRefunds, Stripe & Paymob hosted checkout/refund adapters, Paymob HMAC-SHA512 & Stripe native event normalization, live-key & PAN/CVV guards, SQL+wire sandbox suite |
| `fa0492e` | merge: complete Phase 6 (Multi-Gateway Billing System & Sandbox Wire Suite) |
| `da2bd5f` | feat(phase-7): eliminate Python deprecations, reconcile 010..024 upgrade rehearsal, archive planning package, record full-stack Phase 7 validation evidence |
| `1e718db` | merge: complete Phase 7 (Final Integration & Full-Stack Production Validation) |

### 2.2 GitHub configuration observed through authenticated read-only API calls

- Repository is public, active, with default branch `main`. Actions are enabled; allowed actions are `all`; repository-level mandatory action SHA pinning is false. Local workflows pin their `uses:` actions, but `actionlint` downloads a version-tagged remote shell script.
- `main` protection requires strict/up-to-date status checks for exactly three contexts: `Backend build and regression tests`, `Frontend lint, Vitest unit suite and build`, and `Python agent syntax validation and pytest suite`. Admin enforcement, stale-review dismissal, and conversation resolution are enabled. Force pushes and deletion are disabled.
- **`required_approving_review_count = 0`**, contrary to [AGENTS.md](../../AGENTS.md), line 6. Dependency, license, workflow-lint, and E2E checks are not required checks in the observed protection. Rulesets endpoint returned `[]`.
- Repository Actions secrets list returned `[]`; environments list returned `[]`. This establishes no repository secrets/environments through these APIs, not the absence of credentials in external vaults, host configuration, organization scope, or provider accounts. Workflows currently use disposable test configuration; no production secrets should be added merely to make CI run.
- GitHub check-runs lookup for current HEAD returned HTTP 422, `No commit found for SHA`. The current candidate has no remote CI evidence.
- Historical successful [quality run 46509909073](https://github.com/Kyrollo/tasktune-ai/actions/runs/46509909073), [E2E run 46509909200](https://github.com/Kyrollo/tasktune-ai/actions/runs/46509909200), and [dependency run 46509909388](https://github.com/Kyrollo/tasktune-ai/actions/runs/46509909388) refer to `16613e4`, not current HEAD.
- Latest inspected [dependency run 49337291208](https://github.com/Kyrollo/tasktune-ai/actions/runs/49337291208) failed on old `main` SHA `304075a`: Python pip-audit and frontend npm audit jobs failed, .NET scan passed. Root causes were not established from job summaries; do not transfer either failures or successes to the new candidate.

### 2.3 Runtime, networking, and infrastructure

`docker version` found client 29.10.2, context `desktop-linux`, but could not connect to `dockerDesktopLinuxEngine` because the named pipe does not exist. `Get-Service com.docker.service` returned `Stopped`. The service was not started. No `k6` or `zap-cli` executable was found through `Get-Command`; availability elsewhere was not established.

Static inspection of [docker-compose.prod.yml](../../docker-compose.prod.yml) confirms ten service definitions, three networks, four requested API replicas, health checks and healthy-start dependencies, Redis authentication/AOF/noeviction, Qdrant API-key configuration, digest-pinned ClamAV, and six named volumes. Only Caddy publishes host ports 80/443. Redis and Qdrant are internal-only; API, agents, and ClamAV have outbound connectivity. The egress bridge is **not an outbound destination firewall**. Caddy also needs outbound DNS/ACME connectivity through its edge network.

SQL Server is external to production Compose. Persistent volumes are `caddy_data`, `caddy_config`, `api_appdata`, `qdrant_data`, `redis_data`, and `clamav_db`. Named volumes are not backups, nor are they multi-host storage. Actual replica count, API-user write access to a newly created `api_appdata` volume, Caddy upstream distribution, network isolation, resource sizing, and startup behavior remain unverified.

## 3. Current test statistics and evidence limits

### 3.1 Retained artifacts versus report claims

| Suite | Latest report claim | Artifact inspected | Assessment |
|---|---|---|---|
| Backend Phase 7 | 256 passed, 0 failed, 3 skipped, 259 total | `artifacts/phase7-backend-final.trx`: 259 total, 256 executed/passed; three individual `NotExecuted` results; run 2026-12-20 19:31:22–19:31:54 +02:00 | Count corroborated. TRX counter `notExecuted` is misleadingly zero; individual results establish three skips. No new run. |
| Earlier backend | 247 passed, 0 skipped | `artifacts/remediation-backend-final.trx`: 247/247 | Historical evidence only; does not close current container gaps. |
| Agents | Phase 7: 48 passed, no warnings | `artifacts/python-tests.xml`: 48 tests, 0 failures/errors/skips, dated 2026-12-02 | Historical count corroborated; Phase 7 timing/warning claim not independently evidenced by this XML. |
| Script tests | Phase 7: 25 passed | Four test files under `scripts/tests/`; report only for final 25-test run | Not rerun; no dedicated final machine-readable result found in inspected artifact directory. |
| Frontend Vitest | Phases 5–7: 20/20 | `artifacts/vitest-results.json`: 19 tests passed, 0 failed/pending | Stale artifact; 20-test claim requires a new retained result. |
| Playwright | Phase 7: 6 passed | `artifacts/commercial-journeys.playwright.json`: expected 6, unexpected/skipped/flaky 0, 2026-12-20, 13.483 seconds | Count corroborated; old sidecar hashes no longer match this artifact. Vite-preview evidence does not prove Caddy-container behavior. |
| ESLint / Vite | Clean / successful | Existing text artifacts plus Phase 7 report | Historical logs; no fresh lint/build or exact-current-candidate attestation. |
| Route inventory | 235 covered, 225 positive, 63 negative | Parsed `docs/security/route-authorization-runtime-coverage.csv`: 235 rows, 225 positive links, 63 negative links | 53 both, 172 positive-only, 10 negative-only. Mapping coverage is not full role/tenant runtime coverage. |
| Supply chain | No NuGet/npm vulnerabilities; Python 4 waived, 0 blocking | Reports, lockfiles, policy and waiver files | Time-sensitive claims not rescanned. Four `orjson` waiver entries expire 2027-03-31 and require no upstream fix. |
| Load / ZAP | Historical short health smoke; external ZAP pending | `docs/security/pentest-report.md`: 10 VUs, 5 seconds against liveness; ZAP image pull stalled | No current authenticated load or completed ZAP evidence. |

The three skipped backend cases are:

1. `RedisDistributedRateLimitIntegrationTests.SeparateStoreInstancesShareCounterAndLimitStateThroughRedis`: requires `TASKTUNE_REDIS_TEST_CONNECTION`.
2. `QdrantVectorLifecycleTests.Qdrant_EnforcesTenantFiltering_AclChanges_AndDeletionPropagation`: requires `TASKTUNE_QDRANT_TEST_URL` and disposable SQL through `TASKTUNE_SQLSERVER_TEST_CONNECTION`.
3. `ClamAvMalwareScannerTests.RealClamAvContainer_DetectsAndQuarantinesEicar_AndPassesCleanFile`: requires `TASKTUNE_CLAMAV_TEST_HOST`, optionally `TASKTUNE_CLAMAV_TEST_PORT`.

These attributes check environment variables, not Docker itself. Accessible isolated services could satisfy them without local Docker. The Qdrant integration test currently supplies no `VectorStore:QdrantApiKey` in its configuration (`QdrantVectorLifecycleTests.cs:39`); it must be adapted or supplemented to test the authenticated production topology.

Additional blind spots: `WorkforceSqlMigrationIntegrationTests.cs:11` returns successfully when SQL configuration is absent, printing “skipped” rather than reporting a skipped test. Three Playwright tests call `test.skip` without `E2E_API_URL` (`smoke.spec.js:17`, `commercial-journeys.spec.js:60`, `frontend-security.spec.js:72`). Current `e2e.yml` starts only Vite preview and supplies neither API nor SQL nor that variable. A green smoke run can omit the authenticated journeys. No current line/branch coverage report was established.

### 3.2 Phase-report reconciliation

| Report | Recorded verification | What inspection establishes |
|---|---|---|
| [Phase 1](phase-reports/PHASE-1.md) | 17 script tests; locked restore; 244 backend passes/3 skips; 48 agents; 19 frontend | Lockfiles/policy/workflows exist. Historical scan results need renewal; no current remote license gate evidence. |
| [Phase 2](phase-reports/PHASE-2.md) | 4 topology tests; 29 agent tests; proxy checks | Compose design exists; topology rendering is not startup, isolation, or outbound reachability evidence. Env template is ignored/untracked. |
| [Phase 3](phase-reports/PHASE-3.md) | 8 infrastructure tests; 19 focused passes/1 skipped; SQL/blob drill | `AddKeyPerFile` exists, but Compose mounts no secrets. Backup helper snapshots Qdrant and lists Docker volumes; it does not demonstrate restoring Qdrant or Redis. |
| [Phase 4](phase-reports/PHASE-4.md) | 29 registry/script tests; 25 SQL/SMTP wire passes | Transactional outbox and SMTP implementation exist. Local TCP SMTP is not authenticated provider TLS, DNS authentication, or inbox delivery evidence. |
| [Phase 5](phase-reports/PHASE-5.md) | 20 frontend, 22 backend, 6 browser | Cookie/CSRF/CSP implementation exists; final Vitest artifact remains 19. Browser result covers Vite preview rather than production Caddy. |
| [Phase 6](phase-reports/PHASE-6.md) | SQL and local Stripe/Paymob wire lifecycle | `BillingGatewaySqlAndSandboxCardTests.cs:29–31,81` explicitly uses local Kestrel. Visa/decline token names do not make this an official provider sandbox test. Paymob cancellation lacks an implementation. |
| [Phase 7](phase-reports/PHASE-7.md) | Full local matrix and 496-file fingerprint | Backend/Playwright counts corroborated, but artifact lineage mismatches remain. Report line 49 incorrectly implies push alone triggers all four workflows. |

## 4. Prioritized risks, gaps, and discrepancies

Priority definitions: **P0** blocks the proposed production release; **P1** is high priority; **P2** is an important improvement; **P3** is optional. P0 applies to both providers because the requested release scope includes both. Removing a provider requires an explicit product scope decision and disabled/unadvertised unsupported features; it is not a test pass.

Status vocabulary: **Verified locally** means implementation plus the specifically cited historical local evidence; **Implemented / externally unverified** means source exists without target-environment proof; **Not implemented** means the scoped behavior/wiring is absent from inspected source; **Blocked** means missing or unestablished infrastructure, credentials, ownership, or authorization. Multiple statuses can apply to different parts of an item.

| ID | Priority / status | Finding, evidence, and release consequence | Closing phase |
|---|---|---|---|
| R01 | P0 — evidence incomplete | `FINAL_RELEASE_EVIDENCE.md:3–15` and `artifacts/candidate-test-evidence.json` describe the older 466-file snapshot/247 tests. Current manifest declares 496 files. Sidecar Playwright JSON and journey-evidence hashes both mismatch actual files. | 8.1, 8.13 |
| R02 | P0 — evidence incomplete | `phase-reports/PHASE-7.md:5` fingerprint `99006bec…` matches the manifest's recorded hashes, but one recorded hash differs from both worktree and HEAD: `TaskTune.Tests/Wave2SaaSAndSecurityTests.cs`. Recomputed raw manifest-file aggregate is `76e5a35d1682f43ccfc166c8606fd80c2e668123c294c5a6a87763a4db0d8daa`. This is not explained by the two pre-existing modifications. | 8.1 |
| R03 | P0 — blocked / governance incomplete | HEAD absent remotely; only three quality contexts required; zero required approvals contradict `AGENTS.md:6`. Current CI lacks real Redis/Qdrant/ClamAV services and full API-backed browser setup. | 8.2 |
| R04 | P0 — blocked | Docker daemon unavailable. Ten-service Compose startup, four replicas, writable persistent paths and production-network tests have not been demonstrated for this candidate. | 8.4 |
| R05 | P0 — not implemented in delivery configuration | Phase 3 reports `/run/secrets` support; `Program.cs:26` reads it, but `docker-compose.prod.yml` has no secrets definitions/mounts. Mandatory interpolation still requires environment values; Redis password also enters command arguments. A secret reader is not a complete provisioning/rotation solution. | 8.3 |
| R06 | P0 — configuration incomplete | `.env.production.example` is ignored by `.gitignore:2`, omits email/billing fields, and is not in HEAD. Compose does not set `Web__BaseUrl`; appsettings has no `Web:BaseUrl`. `AccountSecurityWorkflowService.cs:374–379` requires it for reset/invitation links. Billing adapters default links to `https://app.tasktune.ai`, which may differ from a staging domain. | 8.3 |
| R07 | P0 — implemented / externally unverified | Compose API probe (`docker-compose.prod.yml:114`) and Caddy upstream health use `/api/health/live`; dependency-aware `/ready` checks SQL and ClamAV, not every dependency. Unready replicas can appear healthy for routing. Qdrant probe is TCP-only. Actual readiness contract needs definition and failure testing. | 8.4 |
| R08 | P0 — blocked / incomplete recovery | SQL/blob drill exists. `backup-and-restore-drill.ps1:91–129` downloads Qdrant snapshots and lists volumes, without restoring Qdrant/Redis. No demonstrated off-host, full-stack recovery or approved RTO/RPO. Single-host volume loss remains material. | 8.5 |
| R09 | P0 — implemented / externally unverified; blocked | Stripe hosted checkout, cancellation, refunds and event handlers exist. No official sandbox IDs, dashboard reconciliation, or real provider callback evidence retained. | 8.6 |
| R10 | P0 — partial implementation; blocked | Paymob intention/refund adapter exists, but no `CancelSubscriptionAsync` override; interface default at `BillingCheckoutAdapter.cs:53` returns a completed task. Intention payload at line 280 has no explicit recurring-subscription creation contract. Provider recurring capability, cancellation, refund authentication/status semantics, and supported regional API must be established. | 8.7 |
| R11 | P0 — implementation requires lifecycle verification | `BillingController.cs:542–559` records refund totals/status immediately after a gateway result, even if its status is pending. Paymob adapter reports `Succeeded` on any successful HTTP response containing an ID. Validate pending/failed refunds, concurrent requests, retry after uncertain provider acceptance, callback races and cumulative partial-refund accounting against each provider. No successful reconciliation is claimed. | 8.6, 8.7 |
| R12 | P0 — locally verified / externally unverified | Webhook verification, Stripe 300-second timestamp tolerance, processed-event deduplication and DB tenant resolution exist. Validate functional interoperability with provider-delivered payloads, redelivery and event ordering using official test tools. Local generated callbacks do not prove this. Hosted checkout and payload scrubbing do not by themselves certify PCI scope or absence of card data in every log/store. | 8.6, 8.7, 8.11 |
| R13 | P0 — locally verified / blocked | SMTP/outbox implementation exists; Compose defaults to `Email:Mode=Disabled`, outbox false. No owner-confirmed sending domain/provider, SPF/DKIM/DMARC records or delivery canary evidence. Defaults intentionally prevent launch-ready invitation/reset delivery. | 8.8 |
| R14 | P1 — operational implementation incomplete | `SystemEmailOutboxService` has global metrics/replay helpers, but inspected references show test use and no production operator route/exporter for these helpers. Replay authorization, audit, queue-age visibility, bounce/complaint handling and ambiguous-delivery reconciliation need completion. Basic dead-letter visibility and a safe recovery path are release requirements. | 8.8, 8.9 |
| R15 | P0 — not implemented end to end / blocked | `deploy/monitoring/alerts.yml` has rules, including `tasktune_system_email_deadletter_total`; source search found no matching metric emission. Production Compose includes no monitoring stack. External collectors may exist but were not established. Alerts without scraping, metric mapping, receiver tests and owners are not operating controls. | 8.9 |
| R16 | P0 — blocked | Existing owner decisions require real sandbox LLM/embedding checks and positive verification of six AI proxy routes. Route CSV now has ten negative-only rows and 172 positive-only rows; do not equate 235 mapped actions with complete authorization coverage. | 8.10, 8.11 |
| R17 | P0 — blocked | No completed current OWASP ZAP assessment. Historical `pentest-report.md` records a stalled image pull, not a pass. Independent human review remains open. | 8.11 |
| R18 | P0 — blocked / workload incomplete | Existing k6 script shares one account/token, accepts 403 for knowledge access, has demo defaults and lacks a representative tenant/workflow mix. Historical five-second liveness test proves neither sustained capacity nor rate-limit fairness. | 8.12 |
| R19 | P0 — owner evidence missing | Historical JWT secret provenance and any necessary rotation remain unresolved in `OUTSTANDING_OWNER_DECISIONS.md`. No secret value was inspected. Current baseline requires a fresh redacted secret scan and owner disposition. | 8.3, 8.13 |
| R20 | P1 — implemented / verification stale | Locked NuGet restore, license policy, Dependabot and expiring waiver checks exist. Four Python waivers contradict the older “zero vulnerabilities” shorthand; current upstream fix status must be checked in approved scans. An expired/invalid waiver or unaccepted blocking finding becomes P0. | 8.2, 8.13 |
| R21 | P1 — documentation drift | Old `FINAL_RELEASE_GATE_MATRIX.md` uses phases 0–12, where “Phase 8” means payroll; this plan uses remediation Phase 8. Old migration/backup reports describe earlier schema versions, while Phase 7 reports upgrades through 024. Use explicit date/SHA/schema scope to prevent substitution. | 8.1, 8.5 |
| R22 | P1 — implemented / externally unverified | Edge/internal/egress segmentation and provider HTTP guards exist. Verify real egress/firewall policy, trusted proxy behavior, ClamAV updates, DB TLS and datastore isolation. A bridge named `egress` alone provides no destination allowlist. | 8.4, 8.11 |
| R23 | P2 — incomplete reproducibility | Pin remaining mutable service/base images by reviewed digest and remove or integrity-verify runtime tool-download scripts; maintain an image/SBOM refresh process. | 8.2, 8.4 |
| R24 | P2 — coverage improvement | Add maintainable line/branch reporting and prioritized browser coverage beyond six journeys, particularly high-risk positive-only/negative-only routes and the broader UI. Do not chase an arbitrary percentage. | 8.1, 8.11 |
| R25 | P3 — optional expansion | Additional browsers and multi-host/high-availability deployment may follow the verified single-host launch envelope. Do not advertise these capabilities before their own testing. | Future separate plan |
| R26 | P0 — owner decisions missing | Seller entity/currencies/tax scope, privacy/retention/deletion policy, statutory-payroll exclusions, incident ownership and engineering/security/legal/operations approvals remain open in existing owner-decision documents. | 8.13 |

Already implemented controls worth preserving include NuGet lockfiles and policy gates, tenant filters and route-linked tests, API/agent authentication, Redis/Qdrant authentication configuration, private upload/quarantine paths, transactional email enqueue and leases, cookie/CSRF/CSP controls, hosted-checkout adapters, webhook event deduplication, and SQL migrations 023/024. Their historical local verification is summarized above; none removes the external gates.

## 5. Execution model and phased roadmap

Execute **8.1 through 8.13 in order** after approval. Every phase also depends on the preceding phase being complete; domain-specific dependencies are listed separately. Each phase must produce its own test report and reviewer decision before the next begins. External account provisioning requests can be prepared early, but do not count as phase completion. P2 work must not obscure P0 failures; explicitly deferred P2 work receives an owner/date. P3 is outside this execution sequence.

Every phase evidence bundle must identify source SHA, any dirty diff, UTC timestamps, tool/image versions, redacted configuration names, fixture scope, commands, exit codes, pass/fail/skip counts, raw report locations and hashes, owner and reviewer. An unavailable test is **Blocked/Not run**, never Passed. A subsequent code/configuration change invalidates affected earlier evidence and requires a scoped rerun before final approval.

Path shorthand in the phase descriptions: **API** = `tasktune-backend/TaskTuneAPI/TaskTune.API`; **Tests** = `tasktune-backend/TaskTuneAPI/TaskTune.Tests`; **Migrations** = `tasktune-backend/Script Database/Migrations`. These are exact repository-relative roots. New files named below are proposals, not files created during this planning task.

### Phase 8.1 — Reconcile and freeze the engineering baseline

- **Objective / scope:** Establish one reproducible candidate and truthful evidence lineage; no feature work.
- **Potential files/components:** `docs/engineering/{FINAL_RELEASE_EVIDENCE.md,FINAL_TEST_RESULTS.md,FINAL_RELEASE_GATE_MATRIX.md,candidate-source-manifest.json}`, `docs/engineering/artifacts/*`, `docs/security/{endpoint-authorization-matrix.csv,route-authorization-runtime-coverage.csv}`, `Tests/Wave2SaaSAndSecurityTests.cs`, `Tests/WorkforceSqlMigrationIntegrationTests.cs`, `tasktune-agents/agent1_chatbot/nodes.py`.
- **Dependencies:** Approval to begin implementation; owner disposition of the two existing modifications. Do not silently discard or stage them.
- **Tasks, in order:** (1) Record worktree/HEAD and preserve existing edits. (2) Explain the manifest mismatch against committed test content and separate older 0–12 phase numbering from remediation 1–7. (3) Review silent-return/skip behavior so required tests cannot masquerade as successful execution. (4) Run the repository verification gate on an isolated environment with disposable SQL; retain frontend/agent/script outputs. Record infrastructure cases as blocked until 8.4. (5) Generate consistent artifact hashes/manifests, correct stale claims and select the candidate commit after authorized review.
- **Risks:** Misattributing old evidence, unintentionally replacing user work, tests mutating non-disposable data.
- **Required access:** Repository owner, existing toolchain or separately approved runner, disposable SQL; no production database or provider credentials.
- **Test strategy:** Locked restore; Release build and tests; Python compile/pytest; script tests; frontend lint/Vitest/build; artifact hash reconciliation and route inventory review. Use separate output directories labeled by SHA.
- **Acceptance criteria:** Every claimed count points to a retained run; manifest matches the selected snapshot; all failures/skips explained; no “20 passed” without a 20-test artifact; old results labeled historical. All non-infrastructure required local checks pass.
- **Required evidence:** Clean/explicitly bounded diff, manifest comparison, raw reports, updated lineage table and owner review. This phase does not close container or external gates.
- **Rollback:** Revert only this phase's reviewed documentation/test changes; retain raw evidence and original user modifications. Never rewrite shared history to hide failed runs.

### Phase 8.2 — Establish remote CI and GitHub release governance

- **Objective / scope:** Make remote checks enforce the intended engineering gate on the candidate.
- **Potential files/components:** `.github/workflows/{quality.yml,e2e.yml,dependency-scan.yml,license-policy.yml}`, `.github/dependabot.yml`, `scripts/{check-licenses.py,check-python-vulns.py,vulnerability-waivers.json}`, `scripts/run-isolated-e2e.ps1`, `tasktune-frontend/playwright.config.js`, GitHub branch protection/environments/PR #3.
- **Dependencies:** 8.1 candidate; explicit authorization for push, workflow execution and GitHub settings changes.
- **Tasks, in order:** (1) Capture current protection/settings. (2) Define required job names and at least one independent approval. (3) Provide isolated SQL and full browser/API prerequisites; add explicit container gates or a required separately scoped infrastructure job. (4) Ensure required suites fail on missing prerequisites and retain machine-readable artifacts. (5) Authorize push/PR update; trigger E2E through PR or manual dispatch, not assumed push behavior. (6) Run all four workflows, inspect jobs/skips, then enforce their actual contexts and review the PR.
- **Risks:** Incorrect check names blocking merges, green partial suites, fork-secret exposure, unrelated old-main audit failures, vulnerable dependencies or invalid waivers.
- **Required access:** GitHub repository admin/maintainer, Actions runners with Docker and disposable SQL. Only test secrets when required; environment-scoped access for later staging.
- **Test strategy:** Workflow lint, clean Linux locked restores/builds/tests, dependency/license scans, full E2E, deliberate missing-prerequisite failure checks in isolated jobs.
- **Acceptance criteria:** Candidate-SHA runs are green with expected suites executed; required checks include E2E, vulnerability/license/workflow validation as agreed; one approval enforced; no production credentials in CI. Container prerequisites must be real, not placeholder values. Any underlying Compose runtime issue is fixed and revalidated in 8.4 before release.
- **Required evidence:** Run URLs, job artifacts/counts, exact source versus PR merge SHA mapping, redacted settings export, required-check list, waiver disposition and PR review.
- **Rollback:** Revert workflow changes through review; restore previously captured settings only with authorization. Keep merge blocked if required evidence cannot be produced; do not weaken checks merely to pass.

### Phase 8.3 — Complete secrets and production configuration delivery

- **Objective / scope:** Provide reproducible, least-privileged configuration without exposing secrets; validate launch-critical settings.
- **Potential files/components:** `.gitignore`, `.env.production.example`, `docker-compose.prod.yml`, `API/Program.cs`, `API/Support/Security/ProductionSecurityConfigValidator.cs`, `API/Support/TransactionalEmailSender.cs`, `docs/security/secret-and-config-baseline.md`, deployment secret store/mounts.
- **Dependencies:** 8.2; target host/runtime decision and configuration owner.
- **Tasks, in order:** (1) Inventory required configuration names and consumers. (2) Select the secret delivery mechanism for API, agents, Redis and Qdrant; resolve Compose interpolation and permissions without putting production values in templates. (3) Track a complete safe template, including email, billing and `Web:BaseUrl`; document explicit env-file loading. (4) Validate HTTPS origins/link destinations, SQL TLS, service keys and disabled/live switches. (5) Resolve historical secret provenance with owner; separately authorize any rotation. (6) Test rotation/restart and rollback with disposable secrets.
- **Risks:** Credentials in rendered Compose, process arguments/logs, missing mount permissions, inconsistent keys between services, broken links, deployment outside Compose inheriting sender's default `Live` mode.
- **Required access:** Staging secret store/operator, test-only secret material, approved staging origin, security owner. Production secret provisioning is a later owner-controlled cutover action.
- **Test strategy:** Positive/negative startup validation; missing/invalid config failures; read-only mount access as runtime user; redacted secret scan; configuration precedence checks; reset/invitation URL construction in sink mode.
- **Acceptance criteria:** Clean checkout contains a usable secret-free template; actual mounted/injected values reach intended consumers; missing critical configuration fails safely; no secret values in evidence; explicit email mode and billing selection; all user links use the approved HTTPS origin.
- **Required evidence:** Configuration-name matrix, redacted rendered topology, secret-access/rotation receipts, startup failure/success results, owner provenance disposition.
- **Rollback:** Restore prior tested configuration and secret references, keeping old key versions only as approved. Disable billing/email while reconciling. Never roll back to a known exposed credential.

### Phase 8.4 — Validate production containers, networking and readiness

- **Objective / scope:** Prove actual production topology on a disposable host, including restart and dependency failure behavior.
- **Potential files/components:** `docker-compose.prod.yml`, `deploy/{Dockerfile.caddy,Caddyfile}`, `API/Dockerfile`, `tasktune-agents/Dockerfile`, `API/Controllers/HealthCheckController.cs`, `scripts/{validate-compose.py,tests/test_compose_topology.py,tests/test_infra_security.py}`, `Tests/{RedisDistributedRateLimitIntegrationTests.cs,QdrantVectorLifecycleTests.cs,ClamAvMalwareScannerTests.cs}`.
- **Dependencies:** 8.3 configuration contract; Linux Docker Engine/Compose host, capacity budget, disposable SQL and sandbox-only egress destinations.
- **Tasks, in order:** (1) Verify Engine/server and image/build availability. (2) Render Compose with synthetic configuration and inspect effective networks, capabilities, mounts and replicas. (3) Build/start the full production topology on staging using an explicitly selected env file; never run it with production credentials. (4) Verify fresh-volume permissions, four API replicas, Caddy distribution and all probes. (5) Exercise the three skipped tests with authenticated Redis/Qdrant and real ClamAV. (6) Test external isolation and outbound SQL/SMTP/provider/ACME/freshclam paths. (7) Stop/restart dependencies and host, verify readiness withdrawal/recovery and persisted data.
- **Risks:** Root-owned fresh volumes, read-only filesystem failures, cold ClamAV updates exceeding startup budget, fixed-subnet collision, insufficient RAM, stale DNS/upstream routing and unavailable dependencies marked live.
- **Required access:** Staging host admin, isolated test networks, registry access, staging TLS/DNS, disposable DB and keys. No unauthorized external scanning.
- **Test strategy:** Full container integration plus authenticated/unauthenticated datastore checks, EICAR in isolated fixtures, browser CSP/cookie tests through Caddy, network reachability matrix, fault/restart tests.
- **Acceptance criteria:** Ten services start and requested replicas actually run; Caddy alone publishes 80/443; private services inaccessible externally; required egress works; all three formerly skipped tests execute/pass; unready replicas stop receiving traffic; runtime users can persist required files; no degraded dependency silently grants protected actions.
- **Required evidence:** Image digests, redacted Compose, `ps`/health/replica output, network matrix, TRX with zero required skips, fresh-volume/restart logs and Caddy browser results.
- **Rollback:** Stop the isolated stack, restore prior image/configuration set, preserve test volumes/evidence for analysis. Do not use volume deletion as routine rollback; never target production volumes.

### Phase 8.5 — Prove schema upgrade and full-stack disaster recovery

- **Objective / scope:** Demonstrate recoverability across SQL, private files, vectors, Redis state and required deployment/key material.
- **Potential files/components:** `scripts/backup-and-restore-drill.ps1`, `Migrations/*` through `20261220_024_billing_invoices_refunds_sequences.sql`, `docs/engineering/{MIGRATION_REGISTRY.md,migration-rehearsal-report.md,backup-restore-report.md,production-readiness-runbook.md}`, six Compose volumes and optional R2 storage.
- **Dependencies:** 8.4 topology; DBA/SRE-approved RPO/RTO, retention, consistency strategy and isolated off-host restore target.
- **Tasks, in order:** (1) Agree numeric recovery objectives and data inventory. (2) Rehearse clean install and upgrade through 024 on the intended SQL version, with failure/retry and checksum validation. (3) Take consistent encrypted off-host backups of SQL, attachments/quarantine as policy requires, vectors and Redis persistence; include recoverable configuration/key references. (4) Restore into a fresh isolated host/account. (5) Reconcile tenant rows, invoice/refund state, outbox leases, blob hashes and vector ACL/deletion state. (6) Measure recovery time/data loss and document procedures.
- **Risks:** Inconsistent snapshots, restoring an outbox that redelivers messages, lost encryption keys, stale access-control state, backups sharing the same failure domain.
- **Required access:** Disposable SQL on the intended version, backup storage and test restore credentials, SRE/DBA/security owners. Restored workers remain disabled/sink-only until reconciliation.
- **Test strategy:** Actual restores, not only `RESTORE VERIFYONLY`; migration idempotency/failure recovery; two-tenant data checks; file/vector retrieval and authorization; measured failover rehearsal.
- **Acceptance criteria:** Complete restore meets approved numeric RPO/RTO; schema and critical records match; files/vectors are usable with correct ACLs; Redis behavior is correct after restore or documented safe rebuild; no accidental email/payment side effects.
- **Required evidence:** Backup inventory/hashes, encryption/access attestations, restore transcript, migration registry reconciliation, timings and signed DBA/SRE report.
- **Rollback:** Preserve original staging source; discard only confirmed disposable restore targets after review. For any future production migration failure, stop writes and use a reviewed forward fix or verified backup restore; never blindly drop schema objects.

### Phase 8.6 — Verify official Stripe sandbox lifecycle

- **Objective / scope:** Establish Stripe interoperability for the complete Visa subscription lifecycle and local financial-state reconciliation.
- **Potential files/components:** `API/Support/Billing/BillingCheckoutAdapter.cs`, `API/Support/BillingWebhookVerifier.cs`, `API/Controllers/{BillingController.cs,BillingWebhooksController.cs}`, `Tests/{BillingGatewaySqlAndSandboxCardTests.cs,BillingWebhookVerificationTests.cs}`, `tasktune-frontend/src/{pages/admin/UsageAndBilling.jsx,services/billingService.js}`, Stripe sandbox settings.
- **Dependencies:** 8.4 deployment and 8.5 recoverable fixtures; approved billing currency/product semantics, official Stripe sandbox account and reachable staging callback.
- **Tasks, in order:** (1) Confirm sandbox account and test-only keys, API version, products/prices and callback URL. (2) Exercise browser-hosted Visa success, decline, insufficient-funds, expired-card and 3DS success/failure/cancel flows using official test instruments. (3) Verify activation only after authoritative provider events. (4) Test duplicate/redelivered/out-of-order events, functional signature validation and timestamp handling using official tooling. (5) Exercise renewal, failure/dunning/recovery, immediate/period-end cancellation, partial/full/pending/failed refunds and dispute notification. (6) Reconcile provider objects with SQL invoices/subscriptions/refunds and scan controlled artifacts for sensitive card data.
- **Risks:** API-version event differences, duplicate invoices, pending refunds treated as completed, concurrent refund races, mismatched customer/tenant ownership, browser redirect misconfiguration.
- **Required access:** Stripe test account/dashboard and webhook secret, synthetic customers, staging HTTPS. No live keys, real cards or funds.
- **Test strategy:** Official sandbox end-to-end runs plus regression tests for any discovered defects; use provider-supported time simulation for renewal. Keep dunning email in sink mode until 8.8.
- **Acceptance criteria:** Provider and TaskTune agree on amounts, currency and lifecycle state; repeated events have no duplicate financial/entitlement effect; pending/failed states reconcile correctly; unauthenticated/badly formed callbacks are rejected per supported protocol; no PAN/CVV in TaskTune database, logs, traces or retained screenshots.
- **Required evidence:** Redacted sandbox account identity, provider event/session/invoice/refund IDs, dashboard receipts, callback outcomes, DB reconciliation and card-data scan report. Local Kestrel tests remain labeled local.
- **Rollback:** Disable Stripe checkout/callback processing as appropriate, preserve event records and reconcile uncertain payments/refunds before replay. Sandbox cleanup is separate; reverting application code does not reverse provider actions.

### Phase 8.7 — Complete and verify official Paymob sandbox lifecycle

- **Objective / scope:** Establish the regional Paymob contract, supported recurring lifecycle and accurate refunds/cancellation.
- **Potential files/components:** Same billing adapter/controller/parser/test paths as 8.6, Paymob merchant integration settings, `tasktune-frontend/src/services/billingService.js` and billing UI.
- **Dependencies:** 8.6 complete; official Paymob sandbox credentials, region/integration ID, enabled Visa/3DS and recurring capabilities confirmed by provider.
- **Tasks, in order:** (1) Obtain authoritative account-specific API/recurring/refund requirements and supported test cases. (2) Implement the missing cancellation/recurring contract or explicitly disable unsupported product capabilities with owner-approved scope; never retain a successful no-op. (3) Test intention creation and hosted Visa/3DS completion with real sandbox callbacks. (4) Exercise supported failure paths, expiry/abandonment, duplicate/redelivered/out-of-order callbacks and tenant reconciliation. (5) Verify renewal/failure/recovery/cancellation plus partial/full/pending/failed refunds and uncertain-outcome retries. (6) Compare provider ledger/dashboard to local records and scan artifacts for card data.
- **Risks:** Region-specific endpoints or authentication, test-card assumptions borrowed from Stripe, nonrecurring checkout advertised as subscription billing, successful HTTP response mistaken for settled refund.
- **Required access:** Paymob sandbox merchant, test secret/public keys, integration ID and callback secret, provider support for unavailable simulations, staging HTTPS. No real payment instruments.
- **Test strategy:** Official hosted checkout and callbacks, supported failure simulations, protocol fixture regression and reconciliation; locally generated HMAC fixtures alone cannot satisfy the external gate.
- **Acceptance criteria:** All advertised Paymob features demonstrably work in its sandbox; cancellation changes provider state; renewal is verified for enabled subscription products; refunds track actual provider outcomes; duplicate callbacks produce no duplicate effects; zero PAN/CVV retained. Unsupported required tests remain blocked pending provider evidence or an explicit scope change.
- **Required evidence:** Provider capability confirmation, sandbox IDs/dashboard receipts, redacted callback results, SQL reconciliation, cancellation/renewal/refund results and data-leakage scan.
- **Rollback:** Disable Paymob selection and preserve external references; reconcile any uncertain sandbox operations before retry. Restore prior code only after financial-state compatibility review.

### Phase 8.8 — Validate email provider, DNS and delivery operations

- **Objective / scope:** Make invitation/reset and transactional outbox delivery reliable and operable.
- **Potential files/components:** `API/Support/{TransactionalEmailSender.cs,AccountSecurityWorkflowService.cs,SystemEmailOutboxService.cs,CommunicationOutboxWorker.cs,CommunicationOutboxOperationsService.cs}`, `Tests/SystemEmailOutboxSqlAndSmtpTests.cs`, `docker-compose.test.yml`, `docker-compose.prod.yml`, provider/DNS configuration and email operations runbook.
- **Dependencies:** 8.3 configuration, 8.4 runtime, 8.5 recoverable queues; provider/domain owner and explicit authorization for controlled external canary emails.
- **Tasks, in order:** (1) Select provider, verified sender, TLS/authentication and staging recipient allowlist. (2) Verify actual SPF, DKIM selector and DMARC alignment/policy for the owner-confirmed domain. (3) Exercise sink/Mailpit tests without external delivery. (4) After separate canary authorization, send invitation/reset messages to controlled mailboxes; inspect headers and redeem one-time links. (5) Exercise transient/permanent failure, throttle, retry/dead-letter/replay, expired lease and crash-after-acceptance cases. (6) Establish authorized/audited SystemEmailOutbox replay, bounce/complaint handling and duplicate-delivery reconciliation.
- **Risks:** Domain reputation, wrong frontend URL, replaying an already accepted message, token exposure, repeated permanent failures, at-least-once SMTP duplicates.
- **Required access:** Staging SMTP account, DNS admin/read verification, controlled mailboxes and email operations owner. No production recipients; never infer permission from credentials being available.
- **Test strategy:** Local SQL/SMTP regression, authenticated provider TLS canary, DNS observations plus received `Authentication-Results`, invitation/reset redemption/expiry/reuse and two-tenant authorization checks.
- **Acceptance criteria:** SPF/DKIM/DMARC pass with alignment on actual controlled delivery; correct HTTPS links work once and expire; retries/DLQ and safe replay work across replicas; logs redact addresses/tokens/bodies appropriately; a named owner can investigate queue failures. Message-ID is not presented as exactly-once delivery.
- **Required evidence:** Redacted DNS/provider verification, received headers, flow results, outbox transition/audit records, delivery timings and operator procedure.
- **Rollback:** Set email Disabled and disable worker dispatch, preserving pending/dead-letter rows; reconcile provider acceptance before replay. Revert DNS/provider changes only through the domain owner with captured prior values.

### Phase 8.9 — Activate observability and incident response

- **Objective / scope:** Prove metrics, alerts and operational ownership rather than merely retaining rule definitions.
- **Potential files/components:** `deploy/monitoring/alerts.yml`, `API/Program.cs`, outbox/ThreatGuard instrumentation, external Prometheus/collector/Alertmanager configuration, `docs/engineering/production-readiness-runbook.md`.
- **Dependencies:** 8.4 service topology and 8.8 queue behavior; selected monitoring platform and on-call owner.
- **Tasks, in order:** (1) Map every rule to an emitted metric/probe and correct missing names/exporters. (2) Configure protected scraping, logs and dashboards. (3) Define queue-age, 5xx/latency, scanner freshness, datastore saturation, backup failure, certificate expiry and provider-cost alerts. (4) Inject controlled failures and confirm receipt/escalation. (5) Rehearse containment, recovery and evidence preservation.
- **Risks:** Empty metrics silently producing no alerts, excessive label cardinality/PII, unstaffed notifications, alert fatigue and volatile `/app/logs` losing incident evidence.
- **Required access:** Monitoring backend, staging collector credentials and explicitly approved notification destinations/on-call participants.
- **Test strategy:** Metric scrape assertions, rule validation, synthetic queue/availability/latency failures, collector outage and recovery, redacted log inspection.
- **Acceptance criteria:** Every release-critical rule has data and a tested receiver; alerts identify service/environment without sensitive payloads; logs survive restart through external collection; owners acknowledge incidents within agreed targets.
- **Required evidence:** Metric-to-rule mapping, dashboard/scrape samples, alert delivery receipts, incident drill record and ownership roster.
- **Rollback:** Restore previous monitored configuration; suppress only known test alerts with expiry. Keep critical observability or hold release if monitoring becomes blind.

### Phase 8.10 — Verify external AI and critical user journeys

- **Objective / scope:** Close live-provider functional gaps inherited from prior owner decisions without conflating mock success with provider success.
- **Potential files/components:** `tasktune-agents/agent{1_chatbot,2_task_guidance,3_progress_tracking,4_Report_Agent,5_email}/`, `tasktune-agents/tasktune_shared/`, API AI proxy/quota/knowledge services, `tasktune-frontend/e2e/`, `docs/security/{route-authorization-runtime-coverage.csv,remaining-27-routes-disposition.md}`.
- **Dependencies:** 8.4 topology, 8.9 monitoring, sandbox LLM/embedding credentials and a spend cap.
- **Tasks, in order:** (1) Identify enabled providers/models and all ten current negative-only route mappings. (2) Run positive smoke journeys through all five agents and RAG using synthetic tenant data. (3) Verify provider errors/timeouts, quota reserve/settle/refund, usage reporting and ACL/deletion propagation. (4) Reconcile route coverage and owner dispositions without expanding to unapproved providers.
- **Risks:** Unbounded model cost, test data leaving approved regions, wrong-tenant grounding, provider failure reported as success.
- **Required access:** Test-only LLM/embedding accounts, approved provider data policy and synthetic tenants; no real customer documents.
- **Test strategy:** Browser-to-API-to-agent provider smoke, failure injection in controlled fixtures and quota/tenant reconciliation.
- **Acceptance criteria:** Every enabled agent journey has positive external evidence and safe failure behavior; no cross-tenant result or unaccounted quota; outstanding route exceptions explicitly reviewed. Disabled providers remain disabled and are not advertised as verified.
- **Required evidence:** Redacted provider request IDs, journey outputs, usage/cost/quota records and updated route dispositions.
- **Rollback:** Disable affected provider/feature, restore previous tested configuration, preserve quota ledgers and reconcile reservations. Do not substitute fabricated success responses.

### Phase 8.11 — External application security validation

- **Objective / scope:** Validate deployed authentication, authorization, tenant boundaries and production configuration with independent review.
- **Potential files/components:** `docs/security/{pentest-report.md,endpoint-authorization-matrix.csv,route-authorization-runtime-coverage.csv,data-path-authorization-matrix.csv}`, proposed staging-only ZAP automation configuration, Caddy/security middleware and affected tests identified by findings.
- **Dependencies:** 8.4–8.10 stable staging; agreed test scope, synthetic tenant/role accounts, independent security reviewer.
- **Tasks, in order:** (1) Freeze staging SHA and define allowed targets/exclusions. (2) Run unauthenticated and authenticated ZAP discovery/scanning with session handling and multiple roles. (3) Verify login/MFA/refresh/logout/CSRF, access-control denial, ID ownership, file/RAG isolation, suspended tenants, exports, billing and email operations. (4) Exercise distributed rate limits, spoofed proxy headers and abuse quotas within staging. (5) Triage, fix approved findings, and retest affected gates; obtain independent sign-off.
- **Risks:** Scanner mutates data, reaches real third-party systems, or loses authentication and reports only public pages; broad scans miss business authorization rules.
- **Required access:** Isolated staging scope authorization, synthetic accounts for at least two tenants and relevant roles, ZAP runner and independent reviewer. No production target or provider load testing.
- **Test strategy:** Authenticated ZAP plus manual/automated role-by-resource matrix; production-mode configuration rejection and defensive functional checks. Verify signatures against established provider protocols for functional correctness and interoperability.
- **Acceptance criteria:** All critical/high findings fixed and retested; medium findings resolved or individually time-bounded with security-owner acceptance; no cross-tenant access; required authentication/authorization paths exercised; no missing-auth scanner run accepted as authenticated coverage.
- **Required evidence:** ZAP version/config/reports, authenticated crawl coverage, findings/retests, route/role matrix and signed independent assessment.
- **Rollback:** Stop scan, revoke synthetic sessions and restore staging fixtures if needed; revert a remediation only after security review and keep release blocked if the vulnerability returns.

### Phase 8.12 — Capacity, abuse fairness and resilience testing

- **Objective / scope:** Establish an honest supported-load envelope and failure/recovery behavior.
- **Potential files/components:** `load/k6-ramp-5000.js`, proposed workload fixtures, Compose resource limits, API distributed rate-limit stores/middleware, monitoring dashboards and capacity report.
- **Dependencies:** 8.9 observability and 8.11 security gate; approved load budget, numeric SLOs and staging capacity.
- **Tasks, in order:** (1) Agree workload mix, concurrent-user target, request rate, duration and thresholds before running. (2) Replace single shared-login/demo assumptions with multiple synthetic tenants/roles; fail setup on bad auth. (3) Run smoke, gradual ramp, steady state, spike and soak using local/provider stubs where calls would incur cost or provider rate limits. (4) Verify 429 behavior/fairness, Redis outage/noeviction behavior, SQL saturation, agent concurrency and queue drain. (5) Recover dependencies/replicas and measure recovery without data loss or duplicate business effects.
- **Risks:** Load generator saturation, expected throttles hiding real failures, liveness-only measurement, provider costs and an unachievable 5,000-VU claim.
- **Required access:** Isolated load generators/staging, synthetic datasets, monitoring, approved resource budget; no real email/payment/LLM traffic during load.
- **Test strategy:** Tagged business-operation latency/error metrics and tenant fairness; separate accepted throttling from successful-request SLOs. Existing script targets p95 <300 ms and failure rate <0.5%; confirm or explicitly revise before execution. Define p99, steady-state/soak duration and recovery targets as numeric prerequisites, not post hoc excuses.
- **Acceptance criteria:** Approved workload meets documented thresholds through steady state and soak; no auth bypass, cross-tenant leakage, duplicate financial/outbox effects or unexplained resource growth; dependency recovery meets target; published capacity does not exceed measured evidence. If 5,000 VUs is retained as a product claim, the full representative 5,000-VU test must pass.
- **Required evidence:** k6 raw/summary output, workload/fixture version, generator/server metrics, latency/error/429 breakdown, saturation graphs and recovery timeline.
- **Rollback:** Stop generators, restore prior resource/configuration limits and reset only synthetic fixtures; investigate before retry. Keep lower measured capacity as the limit until a higher target passes.

### Phase 8.13 — Final candidate attestation and production decision

- **Objective / scope:** Revalidate the final candidate and obtain a concrete go/no-go decision; deployment is a separate approval.
- **Potential files/components:** `docs/engineering/{FINAL_RELEASE_EVIDENCE.md,FINAL_TEST_RESULTS.md,FINAL_RELEASE_GATE_MATRIX.md,OUTSTANDING_OWNER_DECISIONS.md,candidate-source-manifest.json}`, artifact index, release/rollback runbooks, GitHub release candidate and owner sign-offs.
- **Dependencies:** Every earlier phase complete; all P0 items closed; P1 dispositions, legal/product scope and named owners recorded.
- **Tasks, in order:** (1) Freeze final SHA, image digests and configuration version. (2) Rerun full required CI, container/E2E/security regressions and time-sensitive dependency/secret scans; rerun external tests affected by changes. (3) Reconcile all reports/manifests and eliminate unexplained skips. (4) Confirm seller/currency/tax/retention/payroll scope and support/incident duties. (5) Review rollback and an owner-executed production credential/DNS cutover checklist without exposing credentials. (6) Present signed evidence and request explicit deployment approval.
- **Risks:** Evidence invalidated by last-minute changes, production/staging configuration drift, ambiguous legal/product claims, rollback incompatible with new schema.
- **Required access:** Engineering, security, operations/DBA and business/legal owners; read-only final CI/evidence. Production secrets are not needed to write or approve this plan.
- **Test strategy:** Full regression on the final source/image/configuration set; targeted revalidation of changed provider/runtime contracts; restore and rollback evidence review.
- **Acceptance criteria:** Every final checklist item below is satisfied with evidence and named approval; no unresolved P0, no unverified mandatory suite marked passed; deployment scope and rollback are explicit. Approval to implement Phase 8 is not approval to deploy.
- **Required evidence:** Final immutable evidence index, CI URLs, hashes/digests, external receipts, risk decisions, sign-offs and approved cutover/rollback procedure.
- **Rollback:** Withdraw the release candidate and preserve prior approved images/configuration. Any later production rollback must stop affected writes/workers and reconcile external payment/email outcomes; schema/data restoration requires DBA approval.

## 6. External dependencies and ownership

No unavailable credential is assumed to exist. Assign actual people and dates before starting the dependent phase.

| Dependency | Needed for | Required owner/evidence | Current status |
|---|---|---|---|
| GitHub push/settings authorization and CI capacity | 8.2 | Maintainer; authorized PR/settings change and run URLs | Read access verified; mutations not authorized |
| Linux Docker Engine/Compose host and registry access | 8.4 | SRE; host/version/capacity/network inventory | Local daemon unavailable; external host not established |
| Disposable SQL on intended production version | 8.1, 8.4, 8.5 | DBA; test-only connection and data isolation | Historical local SQL evidence only for this assessment |
| Staging DNS/TLS and frontend origin | 8.3–8.8 | Domain/SRE owner; confirmed hostname and certificate path | Owner-confirmed target not established |
| Secret storage, ACLs and historical-secret disposition | 8.3 | Security/SRE; redacted inventory/rotation receipts | Reader exists; deployment wiring incomplete |
| Off-host backup/restore target, keys and numeric RPO/RTO | 8.5 | DBA/SRE; approved objectives and restore report | Not demonstrated |
| Stripe sandbox and callback endpoint | 8.6 | Billing owner; test account and redacted provider IDs | Not verified; local simulator only |
| Paymob regional sandbox, recurring entitlement and support | 8.7 | Billing owner/provider; capability confirmation and test IDs | Not verified; subscription implementation incomplete |
| SMTP test provider, sender domain/DNS and controlled mailboxes | 8.8 | Email/domain owner; canary authorization and headers | Not verified; external sending not authorized |
| Metrics/log collector, alert receivers and on-call roster | 8.9 | SRE; tested routing/escalation receipts | Rule file exists; end-to-end operation unverified |
| LLM/embedding sandbox credentials and spend limit | 8.10 | AI/product/security owners; approved providers and usage evidence | Prior owner gate remains open |
| Independent security review and ZAP runner | 8.11 | Security owner; scoped assessment and sign-off | Not completed |
| Load infrastructure, workload model and numeric SLOs | 8.12 | Performance/SRE/product owners | Script exists; representative run not completed |
| Commercial/legal/privacy/payroll scope decisions | 8.13 | Named business/legal owners; approved launch scope | Existing owner-decision gate remains open |

## 7. Final production go/no-go checklist

All boxes remain unchecked by this planning task. A checkbox requires linked evidence, source/image/configuration identity and a named reviewer.

- [ ] Final branch/SHA and clean or explicitly approved worktree are recorded; manifests and artifact hashes agree.
- [ ] All intended commits are reviewed remotely; required CI checks pass for the final candidate; approval protection is enforced.
- [ ] Full backend, agent, script, frontend and API-backed browser suites execute; mandatory tests have zero unexplained skips or silent early returns.
- [ ] Production Compose starts successfully; four API replicas, writable persistent storage, readiness routing and Caddy browser security are verified.
- [ ] Redis, authenticated Qdrant and real ClamAV tests pass; scanner updates and fail-closed behavior are demonstrated.
- [ ] Private services are isolated; required outbound paths, TLS, proxy trust and configured origins are verified.
- [ ] Secrets are provisioned through the approved mechanism; historical-secret provenance/rotation is resolved; redacted scans have no unresolved findings.
- [ ] Intended SQL upgrade through 024 is rehearsed; complete off-host restore and key recovery meet approved RPO/RTO.
- [ ] Stripe official sandbox lifecycle, callbacks, renewals, failures, cancellation and refunds reconcile with local records.
- [ ] Paymob official sandbox lifecycle and advertised recurring/cancellation/refund capabilities are verified; no successful no-op remains.
- [ ] No sensitive card data is retained in TaskTune requests, SQL, logs, traces or artifacts; payment compliance scope has owner approval.
- [ ] SMTP provider TLS and SPF/DKIM/DMARC alignment pass; approved invitation/reset delivery and token redemption work.
- [ ] Queue retries, dead letters, safe audited replay and ambiguous SMTP outcomes have an operating procedure and owner.
- [ ] Metrics, durable logs, alert delivery and incident escalation work under injected failures.
- [ ] Enabled AI/embedding journeys have external positive evidence and correct quota/tenant behavior.
- [ ] Authenticated ZAP and independent security review are complete; critical/high findings are fixed/retested; remaining accepted risks have owners and expiry.
- [ ] Representative load, soak, throttling/fairness and resilience tests meet pre-agreed numeric targets.
- [ ] Dependency/license/waiver checks and SBOMs reflect the final candidate; no stale “zero vulnerabilities” claim substitutes for current scan results.
- [ ] Seller/currency/tax, privacy/retention/deletion and statutory-payroll scope are approved; unsupported claims/features are excluded.
- [ ] Engineering, security, operations/DBA and business/legal owners sign the evidence package.
- [ ] Cutover and rollback procedures are reviewed, and the owner separately authorizes deployment.

**Go/no-go rule:** Any unchecked mandatory item or unresolved P0 means NO-GO. A limited pilot requires its own explicitly reduced scope and risk decision; it must not be relabeled as full production readiness.

## 8. Reference and evidence notes

- Local source and report references in this document are relative to the inspected repository. Line references identify the inspected baseline and may shift after approved changes.
- [Stripe testing](https://docs.stripe.com/testing) describes test-only simulated payment scenarios, including declines/3DS/refunds, and warns against using provider test environments for load testing. [Stripe Billing testing](https://docs.stripe.com/billing/testing) documents renewal/failure and time-simulation verification. These references inform future tests; no Stripe sandbox was accessed here.
- [Paymob checkout overview](https://developers.paymob.com/paymob-docs/developers/checkout-experiences/overview) confirms the Intention API and hosted redirect flow. Account-specific recurring/refund and failure-simulation requirements must be confirmed before execution; the overview is not proof of TaskTune interoperability.
- [ZAP getting started](https://www.zaproxy.org/getting-started/) distinguishes passive/public exploration from authenticated coverage. A baseline scan alone cannot close the application authorization gate.
- The source manifest's own stored-hash aggregate was reproduced as `99006bec4a4123a6f88943b2c5dd1314b64bf2ab579dd6bfcbc1113349156620`; recomputing raw bytes for its 496 paths produced the different value recorded in R02. The mismatching test file's actual worktree and HEAD hash is `f7aa052975fb17c171552c56a992f21afe42012b089c19d8f0495cf926e18b17`, versus manifest `1c7ab6971650f19e46f5841555387874c13edf565529ca70df2f6cbd3fcb7b7b`. This is evidence-lineage drift, not a claim of application behavior change.

**Stop point:** Planning document delivered. Await explicit approval before implementing any Phase 8 phase.
