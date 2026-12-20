# TaskTune AI — IMPLEMENTATION_PLAN.md (PLANNING ONLY — NOT APPROVED)

Working dir: `E:\TaskTune\tasktune-ai-remediation` · Branch `feat/production-remediation` @ `16613e4` + 31 modified / 43 untracked local files (all preserved).
Status: **DRAFT awaiting user approval. No project file has been modified.** These 5 docs live in the artifact dir; none of the same names exist in the repo (checked). On approval they can be copied to `docs/engineering/plan/` (proposed, not done).
All hour figures are **estimates**, not measurements. Items tagged **[V]** were verified by reading code in this session; **[A]** are assumptions to confirm.

## 0. Verified baseline facts used by this plan
- **[V]** `license-policy.yml` runs `dotnet restore … --locked-mode`; no `packages.lock.json` exists; `Directory.Build.props` only sets `RollForward=LatestMajor` (no `RestorePackagesWithLockFile`). Its pip step omits `-c constraints.txt` (constraints.txt = 73 lines, pip-freeze pinned). `quality.yml`/`dependency-scan.yml` restore without lock mode; `dependency-scan.yml` triggers on `push: [main, dev]` only; `quality.yml` runs on every push/PR; `e2e.yml` PRs to main only.
- **[V]** `docker-compose.prod.yml`: networks `edge` (bridge) and `internal` (`internal: true`). `api` on both; 5 agents, qdrant, redis, clamav on `internal` only. No caddy, no frontend, no SQL Server service, no `depends_on`, agents/qdrant/redis have no healthchecks. Redis: `allkeys-lru`, no password. Qdrant: no API key, image tag not digest-pinned. `api` tmpfs `/app/App_Data`, `/app/logs`, `/tmp`. `Redis__ConnectionString: redis:6379` (no password). No `Email__*`, `Billing__*`, `Security__TrustedProxies` env.
- **[V]** `Caddyfile` serves `/srv/frontend` but nothing builds/mounts it; no CSP on SPA; HSTS sent; `header_up X-Forwarded-For {remote_host}`.
- **[V]** Email: `ITransactionalEmailSender` + `SmtpTransactionalEmailSender` (SMTP only, TLS required, `System.Net.Mail.SmtpClient`). Outbox path (`CommunicationOutboxWorker` → `CommunicationOutboxDeliveryProcessor`) is leased/retry/dead-letter; `Email:Outbox:Enabled` default false. **Invitation & password-reset mails call `_email.SendAsync` directly from `AccountSecurityWorkflowService.cs:116,249` — NOT through the outbox** (no retry, no persistence, no idempotency).
- **[V]** Billing: `BillingCheckoutAdapter` interface is synchronous `CreateCheckout(sessionToken)` returning `(ExternalSessionId, CheckoutUrl)`; only `SandboxBillingCheckoutAdapter` registered (`Program.cs:131`). Webhook controller already has: raw-body HMAC verification (sandbox + **Stripe `Stripe-Signature` verifier with 300 s tolerance**), event idempotency table (`BillingWebhookEvent`), Serializable tx, handles only 3 events (`checkout.session.completed`, `invoice.payment_failed`, `customer.subscription.deleted`) using a **TaskTune-shaped payload (`EventId, EventType, Provider, CompanyId, SessionToken`) — not a real Stripe/Paymob payload**. Single global `Billing:WebhookSecret`. Invoice number uses `Random.Shared`. No refund handling, no renewal (`invoice.paid`) handling, no dispute handling.
- **[V]** Frontend: access **and refresh** tokens held in `localStorage`/`sessionStorage` via `utils/authStorage`; refresh posts `{refreshToken}` in body (`api.js`); no `withCredentials`; `index.html` has an inline `<script>` (blocks strict CSP without nonce/hash); `AuthContext.jsx:273-277` reads both stores. Backend CORS has `AllowCredentials()` with explicit origins (OK). `dangerouslySetInnerHTML`: 0 matches.
- **[A]** Seller country/legal entity and target market not stated anywhere I inspected (`OUTSTANDING_OWNER_DECISIONS.md` lists them as open). Machine timezone suggests Egypt/UTC+2, **not proof**.

## 1. Proposed phase sequence (summary)

| # | Phase | Single responsibility | Est. effort | Complexity | Risk |
|---|---|---|---|---|---|
| 1 | CI License Workflow | Reproducible, green, enforced dependency/licence CI | 10–16 h | Low–Med | Low |
| 2 | Docker Production Networking | Correct network topology, ingress, healthchecks, startup order | 14–24 h | Med | Med |
| 3 | Infrastructure Security | Auth, secrets, persistence, backup for Redis/Qdrant/files/compose | 16–26 h | Med–High | Med |
| 4 | Email System | Route *all* mail through outbox, provider abstraction, observability, safe test sink | 20–32 h | Med | Med |
| 5 | Frontend Security | CSP, HttpOnly-cookie refresh, token strategy, headers, auth regression | 24–40 h | High | High |
| 6 | Billing System | Real gateway adapter, subscriptions, webhooks, refunds/failures, sandbox E2E | 40–70 h (provider-dependent) | High | High |
| 7 | Final Integration & Production Validation | Full-stack validation on staging, evidence, go/no-go | 16–28 h | Med | Med |

Total ≈ 140–236 engineering hours (estimate; ≈ 4–7 weeks for 1 engineer, less external waiting). Excludes owner-gated items (legal, DNS, provider KYC) which add calendar time, not engineering time.

Rules for all phases: one phase = one branch off `feat/production-remediation` (e.g. `phase/01-ci-license`) and one reviewable PR/commit group; no unrelated edits; local work first snapshotted (see §GitHub safety in Phase 0); never touch the sibling worktree `E:\TaskTune\tasktune-ai`.

---

## Phase 0 (precondition, not a feature phase): Preserve local work
- **Why:** 74 uncommitted files exist; all phases branch from them.
- **Tasks:** (a) read-only backup: `git diff > ..\backups\pre-plan.patch` + zip of untracked list; (b) **user-authorised** commit of the current candidate on `feat/production-remediation` (split: code/infra, tests, CI/scripts, docs/evidence); (c) no push until user says so.
- **Gate:** `git status` clean on candidate; patch hash recorded. *Requires explicit user approval (commit is a repo-state change).*

---

## PHASE 1 — CI License Workflow
**Entry:** Phase 0 done. **Independent:** yes. **Output:** green, reproducible CI + lock files consumed by Phases 2–7 builds.

### A. Current state
- **[V]** `license-policy.yml` fails by construction: `--locked-mode` with no lock files (NU1004). Also triggers only for `push` on `main, feat/production-remediation` and PRs to `main,dev,develop`.
- **[V]** `scripts/check-licenses.py`, `generate-sboms.py` exist (untracked); evidence claims 0 violations (NuGet 90, npm 397, Python 85) — **not re-run in this session [A]**.
- **[V]** Python: constraints.txt pinned; only `dependency-scan.yml` and Dockerfile use it consistently; `license-policy.yml` doesn't.
- **[V]** Docker `dotnet restore` in `TaskTune.API/Dockerfile` copies only csproj files — lock files would need copying alongside to be honoured.
- **[V]** Hard-coded SA password `TaskTune_Test#2026_SQL` in `quality.yml` (CI-only service container; low risk but flag).

### B. Target
Every workflow restores deterministically (NuGet `packages.lock.json` + `--locked-mode`, npm `npm ci`, pip `-c constraints.txt`), licence policy enforced as a **required check** with allow/deny list in a versioned policy file, SBOM + licence report uploaded as CI artifacts, SHA-pinned actions retained, Dependabot/Renovate for lock refresh.

### C. Tasks
1. Reproduce failure locally read-only in a temp copy (`git worktree`-free: copy to `%TEMP%`) — confirm NU1004. *Files:* none. 
2. Add `<RestorePackagesWithLockFile>true</RestorePackagesWithLockFile>` (+ `RestoreLockedMode` for CI via env `ContinuousIntegrationBuild`) to `tasktune-backend/TaskTuneAPI/Directory.Build.props`; generate `packages.lock.json` for the 5 projects; commit. *Risk:* RollForward=LatestMajor + lock on Windows/Linux RID differences → generate on Linux (CI) or via Docker to avoid platform-specific entries.
3. Update `TaskTune.API/Dockerfile` (and `.dockerignore` check) to copy `packages.lock.json` before restore and use `--locked-mode`.
4. Fix `license-policy.yml`: add `-c tasktune-agents/constraints.txt`; use venv; run `check-licenses.py`; upload report+SBOM artifacts; trigger on `pull_request` (all branches) and `push` for main/dev/develop/feat/**.
5. Externalise licence allow/deny list to `scripts/license-policy.json` (verify what `check-licenses.py` currently hard-codes first) + unit tests for the script (`tasktune-agents/tests` or `scripts/tests`).
6. Add `--locked-mode` to `quality.yml` and `dependency-scan.yml` restore; align `dependency-scan.yml` push triggers.
7. Add workflow-lint (`actionlint`) job; add `concurrency` groups; add `dependabot.yml` (nuget, npm, pip, docker, github-actions).
8. Document lock-refresh procedure in `docs/engineering/` (new file `DEPENDENCY_MANAGEMENT.md`).
*Deliverables:* lock files, 3 workflow edits, policy JSON, tests, doc, CI evidence file.

### D. Testing (defined first)
- Unit: `check-licenses.py` — allowed/denied/unknown/dual-license/missing-metadata fixtures.
- Integration: clean-clone local run of restore→build→test in Docker (`mcr.microsoft.com/dotnet/sdk:10.0`) with `--locked-mode`; deliberate lock drift → expect failure (negative test).
- Regression: `dotnet test` 247/247, `pytest` 48/48, `npm test` 19/19, `npm run lint` unchanged.
- Docker/build: `docker build` API image with locked restore.
- Pass = all workflows green on pushed SHA (requires user push authorisation) **or** equivalent local `act`/Docker run with logs; negative drift test fails as expected; 0 denied licences.

### E. Gate
Tasks done; all above pass; `quality.yml` unchanged-behaviour; no new High vulns (`dotnet list --vulnerable`, `npm audit`, `pip-audit` = 0); completion report `docs/engineering/phase-reports/PHASE-1.md`.
**Estimate:** 10–16 h · Complexity Low–Med · Risk Low · Blockers: needs Linux-generated lock files; GitHub push for true CI evidence · Rollback: revert commit (lock files are additive; remove `RestorePackagesWithLockFile`) · External: GitHub Actions.

---

## PHASE 2 — Docker Production Networking
**Entry:** Phase 1 exit (locked Dockerfile builds). **Independent:** yes (compose/Caddy only). **Outputs:** network names, Caddy service, healthchecks → Phases 3–7.

### A. Current state (all **[V]**)
- Agents + ClamAV are on `internal: true` → cannot reach LLM APIs or ClamAV mirrors. API reaches agents (shared `internal`) and the internet (`edge`).
- `provider_egress.py` already blocks private/reserved IPs for tenant-supplied provider URLs; allowlist env `TASKTUNE_AGENT_ALLOWED_PRIVATE_PROVIDER_DESTINATIONS`.
- No caddy/frontend/SQL service; the Caddyfile root `/srv/frontend` has no source. `api` healthcheck uses `/api/health/live`; agents have `/health` endpoints (agent servers expose `/health`, `/api/health`) but no compose healthchecks (python:slim has no curl; would use python one-liner). No `depends_on`.
- `Caddyfile` `header_up X-Forwarded-For {remote_host}` — must align with `Security:TrustedProxies` (Caddy container IP / subnet) or client IP detection and ThreatGuard/rate-limit keyed on IP will be wrong **[V: Program.cs only adds KnownProxies from config; compose sets none]**.

### B. Target
Three networks: `edge` (caddy+api published), `internal` (internal:true: api↔agents↔redis↔qdrant), `egress` (bridge, outbound-only: agents, api, clamav). Only Caddy publishes 80/443. Healthchecks + `depends_on: condition: service_healthy`. Frontend static build served by Caddy via a build stage/volume. SQL Server remains external (documented) with TCP reachability check.

### C. Tasks
1. Network design decision (see Decisions D1): **(rec.)** attach agents/clamav to `egress` + host firewall/DNS egress allowlist; alternative: forward proxy (squid/Envoy) with domain allowlist (stronger, +8–12 h).
2. Edit `docker-compose.prod.yml`: add `egress` network; agents → `internal`+`egress`; `clamav` → `internal`+`egress` (freshclam) or mirror variant; qdrant/redis stay `internal` only.
3. Add `caddy` service (pinned image digest), publish 80/443, mount `deploy/Caddyfile`, `caddy_data`/`caddy_config` volumes, networks `edge`+(reach api over `edge`).
4. Add frontend build: new `tasktune-frontend/Dockerfile` (node 22 build → copy `dist` to Caddy image or shared volume). *New file — verified none exists.*
5. Healthchecks: agents (python `urllib` to `/health`), qdrant (`/readyz` via bash tcp or built-in curl — verify image tools [A]), redis (`redis-cli ping`), caddy; API healthcheck switch to `/api/health/ready`? (decision: keep `live` for container restart, `ready` for LB).
6. `depends_on` with `service_healthy` for api→redis/qdrant/clamav, agents→none; `start_period`s.
7. Set `Security__TrustedProxies` to Caddy's fixed IP via `ipam` subnet (compose `networks.edge.ipam`) and `header_up` correct.
8. Add `docker-compose.override` guidance/`.env.production.example` (no secrets) listing required vars.
9. Compose validation script `scripts/validate-compose.ps1/.sh` (config -q, network assertions via `docker compose config --format json`).
*Risks:* egress widening increases SSRF blast radius → keep app-level egress guard; `replicas: 4` with published ports not allowed (only caddy publishes); `read_only: true` agents need `tmpfs /tmp` (uvicorn/pip caches) — test.

### D. Testing
- Static: `docker compose -f … config -q`; JSON assertion: no service other than caddy has `ports`; qdrant/redis only on `internal`; agents on `egress`.
- Integration (disposable local stack with fake env): all services reach `healthy`; api→agent call succeeds; agent→`https://api.openai.com` TCP/TLS reachable (no key, expect 401, **no real call with keys**); agent→private IP blocked; qdrant/redis not reachable from host or `egress`; `freshclam` updates signature DB (clamd `--ping`, `clamdscan` EICAR test file).
- Failure: stop redis → api `/ready` degraded and recovers; kill agent → compose restarts; clamav down → upload 503 (existing behaviour) + alert.
- Regression: 247 backend tests unaffected (no code change); smoke E2E through Caddy.
- Pass = every assertion above green; `docker compose up` from cold reaches all-healthy ≤ N min (N set after baseline).

### E. Gate
Standard + `PHASE-2.md` with network diagram. **Estimate** 14–24 h · Med · Med · Blockers: Docker daemon availability on dev host (audit showed Docker may be unavailable locally [A]); real VPS for egress test · Rollback: compose file revert; keep prior file as `.bak` in git history · External: Docker, registry, domain/TLS (staging).

---

## PHASE 3 — Infrastructure Security
**Entry:** Phase 2 exit. **Independent:** after P2. **Outputs:** secret handling pattern, auth’d Redis/Qdrant, backup tooling → P4–P7.

### A. Current state
- **[V]** Redis no `requirepass`/ACL, `allkeys-lru` (can evict rate-limit & ThreatGuard keys). Qdrant no `QDRANT__SERVICE__API_KEY`. API config key `Redis:ConnectionString`; need to check Qdrant URL/key config names in `KnowledgeVectorStore` **[A: verify `VectorStore:QdrantApiKey` exists before coding]**.
- **[V]** Secrets passed via env vars from `.env` (`${VAR:?}`); `/app/App_Data` tmpfs → quarantine/local files lost on restart and not shared across 4 replicas. R2 optional.
- **[V]** Backup script supports SQL + private files + checks Docker volumes only by listing; **no Qdrant snapshot / Redis RDB backup**.
- **[V]** `api` runs `read_only`, non-root `app`; agents non-root; qdrant/redis/clamav run default users.

### B. Target
Redis with ACL users (api: limited command set; admin separate), `noeviction` for security keys (or separate Redis DB/instance for cache vs counters), Qdrant API key (+ read-only key if supported [A]), Docker secrets or `_FILE` pattern for sensitive values, persistent named volumes (quarantine → volume or R2), scheduled backups (SQL `.bak` w/ checksum, Qdrant snapshot, Redis RDB if needed, blob volume) with restore drill, image digests pinned, least-privilege (cap_drop ALL, no-new-privileges on all, non-root).

### C. Tasks
1. Redis: `redis.conf`/command flags: `--requirepass` or ACL file via secret; `maxmemory-policy noeviction` for counters instance (or `volatile-lru` + TTLs verified in `RedisThreatGuardCounterStore`/`RedisDistributedRateLimitStore` — read code first); `rename-command`/ACL deny `FLUSHALL,CONFIG,KEYS,DEBUG`. Update `Redis__ConnectionString` to `redis:6379,password=…` via secret.
2. Qdrant: set `QDRANT__SERVICE__API_KEY`; make `KnowledgeVectorStore` send `api-key` header (**code change** — verify current client first); pin digest.
3. Secrets: introduce Docker secrets (`secrets:` + `*_FILE` env) **or** keep `.env` with 600 perms + documented rotation — **Decision D2**. ASP.NET support for `*_FILE` requires small config-provider addition (`AddKeyPerFile` for `/run/secrets`) — minimal code.
4. Persistence: named volume for `App_Data/quarantine` & private uploads (single-writer issue with 4 replicas → prefer R2/S3 for blobs, volume only for quarantine; verify `KnowledgeBlobStorageService`/`AttachmentsController.GetPrivateUploadRoot` behaviour [A]).
5. Backup/restore: extend `scripts/backup-and-restore-drill.ps1` or add `scripts/backup-stack.sh` (Linux VPS): Qdrant snapshot API, Redis `BGSAVE`, volume tar, encryption at rest (age/gpg), retention, off-host copy target (owner decision).
6. Hardening: `cap_drop: [ALL]`, `read_only` where feasible, resource limits for qdrant/redis/clamav, `pids_limit`; add `trivy`/`grype` image scan CI step.
7. Production config validation: startup assertions already exist for JWT/AI key/service key/Cors/Redis; add Qdrant key and `Security:TrustedProxies` requirement outside Development.
8. Secret-scan: re-run Gitleaks in CI (`.gitleaks.toml` allowlist for 4 synthetic fixtures).

### D. Testing
- Security: unauthenticated `redis-cli`/Qdrant HTTP from a sibling container → **denied**; wrong key → denied; correct key works; ACL user cannot `FLUSHALL`.
- Integration: existing `RedisDistributedRateLimitIntegrationTests`, `QdrantVectorLifecycleTests` updated to authenticated endpoints and pass.
- Failure/recovery: restart Redis/Qdrant → data persisted (AOF/volume); fill Redis memory → no eviction of counters (noeviction returns OOM errors → verify API fails safe, not open); backup→wipe→restore drill: SQL canary, Qdrant collection point-count, blob checksum equal.
- Regression: full .NET/py suites; ThreatGuard multi-replica test.
- Pass = all negative tests deny, all drills restore with matching checksums, RTO measured and recorded.

### E. Gate: standard + `PHASE-3.md`. **Estimate** 16–26 h · Med–High · Med · Blockers: decision D2, off-host backup target, `KnowledgeVectorStore` change · Rollback: revert compose + config; data volumes untouched · External: backup storage, secret store.

---

## PHASE 4 — Email System
**Entry:** P2 (SMTP egress), P3 (secrets pattern). **Independent of P5/P6.** **Outputs:** outbox-backed `IEmailService`, test sink, metrics → P6 (billing receipts/dunning), P7.

### A. Current state
- **[V]** Two disjoint paths: (1) approval→outbox→worker (robust, leased, retries, dead-letter, deterministic backoff, stable `Message-ID`; disabled by default); (2) invitations/password reset via direct `SendAsync` (synchronous in request; failure behaviour inside `AccountSecurityWorkflowService` must be read before design [A]).
- **[V]** Only SMTP adapter, TLS-forced (`enableSsl` must be true; port 587 STARTTLS vs 465 implicit — `SmtpClient` handles 587 STARTTLS only [A, known .NET limitation]); `System.Net.Mail.SmtpClient` is documented as "not recommended" — consider MailKit (licence MIT, check P1 policy).
- **[V]** Outbox is at-least-once; safe error text; metrics service `CommunicationOutboxMetricsService`, ops service for dead-letter replay, runbook `docs/operations/communication-dead-letter-replay.md`, alert `TaskTuneDeadLetterOutboxPresent`.
- **[V]** No provider webhooks (bounces/complaints), no suppression list, no per-environment sink guard.

### B. Target
All system mail (invite, reset, MFA/security notices, billing) enqueued into the outbox in the same transaction as the business change; worker sends via a provider adapter (SMTP first; HTTP API adapter optional); environments: `Disabled` / `Sink` (writes to DB/log or local Mailpit, never external) / `Live`; bounce/complaint webhook (if API provider) updating status; metrics + alerts; recipient allow-list in staging.

### C. Tasks
1. Read `AccountSecurityWorkflowService.cs` L100–130, L240–260 and tests; design `EmailKind` + templates (text only; escape).
2. Add `Email:Mode` (Disabled|Sink|Live) enforced at sender factory; **fail-closed** outside Development when `Live` lacks host/from; `Sink` default in Staging, plus `Email:AllowedRecipientDomains` guard.
3. Extend `CommunicationOutbox` or add `SystemEmailOutbox` (decision D3: reuse table vs new; reuse needs nullable approval linkage — check migration 003/004 schema **before** deciding) → new migration `023_*.sql` + registry entry + checksum + `MIGRATION_REGISTRY.md` update (mirrors process in registry doc).
4. Refactor `AccountSecurityWorkflowService` to enqueue; keep API response generic (no user enumeration — verify current).
5. Provider adapter: `IEmailProvider` (SMTP via MailKit, implicit/explicit TLS); idempotency = stable `Message-ID` + `IdempotencyKey` unique index (already); document at-least-once.
6. Observability: metrics (queue depth, age, sent/failed/dead), structured logs w/o recipient PII (hash), alert rules for queue age & dead-letter, `/api/health` unaffected.
7. Local test infra: Mailpit container in a **test-only** compose profile (`docker-compose.test.yml`); never external SMTP in CI.
8. Optional bounce webhook endpoint (only if API provider chosen — Decision D4).
9. Enable procedure: `Email:Outbox:Enabled=true` only in staging with canary mailbox after owner decision.

### D. Testing
- Unit: template rendering/escaping, `Email:Mode` guard, recipient allow-list, retry/backoff (existing), idempotency-key duplicates.
- Integration (SQL 2022 container): enqueue-in-transaction rollback ⇒ no mail; two workers one row (existing lease test); crash-after-send ⇒ duplicate prevented by Message-ID at Mailpit.
- E2E: Playwright invite + reset flows reading Mailpit API; reset token single-use; expired token.
- Security: no secrets/PII in logs; header-injection in subject/recipient rejected; CRLF test; no enumeration timing difference (basic check).
- Failure: Mailpit down → retry → dead-letter after N; replay after fix.
- Pass = all green, **zero packets to non-test SMTP hosts** (assert network egress none in CI).

### E. Gate: standard + `PHASE-4.md`. **Estimate** 20–32 h · Med · Med · Blockers: D3/D4, provider+DNS (SPF/DKIM/DMARC) for live canary · Rollback: feature flag `Email:Mode=Disabled`; migration additive (no destructive down) · External: SMTP/API provider, DNS.

---

## PHASE 5 — Frontend Security
**Entry:** P2 (Caddy serves SPA), P4 not required. **Outputs:** CSP/headers, cookie-based refresh contract → P6 (checkout redirect/iframe allowances), P7.

### A. Current state
- **[V]** Access + refresh token in Web Storage (JS-readable); refresh in request body; rotation + reuse detection backend (good). `authStorage` has "remember me" local vs session semantic **[A: read `utils/authStorage.js` before design]**.
- **[V]** No SPA CSP; inline script in `index.html`; API-only CSP `default-src 'none'`. Caddy sets HSTS, nosniff, XFO, Referrer-Policy; lacks CSP, Permissions-Policy, COOP/CORP for SPA.
- **[V]** CORS explicit origins + credentials; `ForwardedHeaders` limited by KnownProxies.
- **[V]** Zero `dangerouslySetInnerHTML`; jsPDF/html2canvas used (check generated HTML input [A]); CSRF: bearer-header API currently not CSRF-prone; **moving refresh token to cookie introduces CSRF surface on `/auth/refresh-token` and logout**.

### B. Target
Strict CSP (no `unsafe-inline` scripts; hashed/externalised theme bootstrap script), SPA headers via Caddy, short-lived access token **in memory only**, refresh token in `HttpOnly; Secure; SameSite=Strict; Path=/api/auth` cookie (same-site via Caddy single origin), CSRF defence (custom header + Origin check), refresh/logout/session-revocation regression suite; Trusted Types report-only (optional).

### C. Tasks
1. Decision D5: cookie-refresh (recommended) vs keep storage + CSP only. Plan below assumes recommended; fallback = tasks 2,3,7 only.
2. Externalise inline script in `tasktune-frontend/index.html` to a module file (or compute sha256 hash) — verify theme/font behaviour unchanged.
3. CSP in `deploy/Caddyfile` (initial `Content-Security-Policy-Report-Only`, then enforce): `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'`(Tailwind runtime? verify; aim to drop) `; img-src 'self' data: blob:; connect-src 'self' <payment gateway>; frame-src <gateway>; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'`. Add Permissions-Policy, COOP, CORP.
4. Backend: `AuthController` login/refresh set cookie & omit refresh token from body when `Auth:RefreshCookie=true`; `RefreshToken` reads cookie; logout clears; CSRF: require `X-Requested-With`/custom header + validate `Origin`/`Sec-Fetch-Site`; cookie `Secure` forced outside Development; CORS unchanged (same-origin through Caddy → can tighten).
5. Frontend: `api.js` `withCredentials` for `/auth/*`, hold access token in memory (module variable) + silent refresh on load (`AuthContext`), remove `refreshToken` from storage; migrate: on first load clear legacy storage keys.
6. Multi-tab: BroadcastChannel for logout/refresh single-flight.
7. Security headers on API remain; add `Cross-Origin-*`; verify `UseHsts`.
8. XSS review: grep & test rendering of user-controlled fields (task titles, comments, chat markdown) with payload corpus.
9. Tests listed below; update `docs/security`.

### D. Testing
- Unit (Vitest): authStorage migration, in-memory token, refresh single-flight, 401 handling, logout clearing.
- Backend unit/integration: cookie attributes (HttpOnly/Secure/SameSite/Path), refresh with cookie, missing CSRF header → 403, reuse-detection still revokes family, session revocation, MFA step-up with cookie flow (existing `MfaLifecycleAndStepUpTests`, `AuthControllerWorkflowTests` adapted).
- E2E (Playwright via Caddy origin): login, reload persistence, expiry→silent refresh, logout all, revoked session → 401 → login redirect, remember-me semantics, two-tab logout; CSP: zero violations in console for core journeys; deliberate inline-script injection blocked.
- Security: ZAP baseline against staging; header scan (securityheaders-style assertions); XSS payload corpus (no execution).
- Pass = all above green, existing `commercial-journeys.spec.js` 4/4 still pass, no CSP violations.

### E. Gate: standard + `PHASE-5.md`. **Estimate** 24–40 h · High · High (auth regressions) · Blockers: D5; single-origin deployment (Caddy) must exist (P2); third-party scripts none expected · Rollback: `Auth:RefreshCookie=false` flag restores body-token flow; CSP back to Report-Only · External: none.

---

## PHASE 6 — Billing System (payment gateway)
**Entry:** P1–P3 done; P2 (webhook ingress through Caddy), P5 (CSP allowances), P4 optional (receipts). **Provider decision pending user (D6).** **Outputs:** live-capable adapter behind sandbox → P7.

### A. Current state (see §0)
Strong skeleton (idempotent webhook table, tx, HMAC/Stripe verifier, plan/entitlement services, invoices, cancel/reactivate endpoints, UI `UsageAndBilling.jsx`) but: sync adapter interface; one global secret; payload is TaskTune-shaped; no real recurring renewal events; no refunds/disputes; `Random` invoice numbers; sandbox completion endpoint gated by env (good); `Billing:Provider` unconfigured ⇒ 503 in prod (fail-closed, good).

### B. Target
Provider-neutral async adapter (`CreateCheckoutAsync`, `CancelAsync`, `RefundAsync`, `ParseAndVerifyWebhook`), a **normalised event model** mapped from provider payloads, subscription lifecycle (create, renew, past-due/dunning, cancel, resume), refunds & failure handling, per-provider secrets, full sandbox E2E using only official test cards, no PAN/CVV ever touching TaskTune (hosted checkout/redirect or provider-hosted iframe ⇒ SAQ-A).

### C. Tasks
1. Provider selection workshop → D6 (comparison below). Gate: user approves provider; verify account eligibility for seller country **before** coding.
2. Refactor interface: async + `ProviderEventParser`; keep `SandboxBillingCheckoutAdapter` for dev; update `BillingCheckoutAdapterRegistry`, `BillingController` (L224–235, L457–476) and tests `BillingCheckoutAdapterTests`.
3. Implement chosen adapter(s) with `HttpClient` (named client, timeouts, retries with idempotency keys, no SDK unless licence/size OK; Stripe.net is MIT [A verify]).
4. Webhook controller: provider-specific verify (Stripe existing / Paymob HMAC-SHA512 differs), per-provider secret keys (`Billing:Providers:{code}:WebhookSecret`), map to normalised events; keep idempotency table; add events: renewal success (`invoice.paid`/provider equivalent), `payment_failed` retry state, `charge.refunded`, `charge.dispute.*`, subscription updated; **stop trusting `CompanyId` from payload**—resolve by stored external customer/session id.
5. Dunning: grace period config → `PastDue` → entitlement downgrade job (hosted worker or on-read check) — use existing `TenantEntitlementService`.
6. Invoice numbering via DB sequence (migration `024_*.sql`), store provider ids, refunds table/columns; update `MIGRATION_REGISTRY.md`.
7. Frontend: redirect to hosted checkout; success/cancel return pages; failure states; CSP `connect-src/frame-src` entries (coordinated with P5).
8. Secrets: provider keys only via secrets (P3); `sk_live_*` rejected when `ASPNETCORE_ENVIRONMENT != Production`; log scrubbing test (no PAN/CVV/keys).
9. Webhook ops: replay tool for `Failed` events; alerts on webhook failure rate.
10. Sandbox E2E harness (official test cards only), CLI forwarder (Stripe CLI) or provider tunnel (ngrok/cloudflared) **to staging only, test mode keys**.

### D. Testing
- Unit: signature verification (valid/invalid/tampered/replayed/old timestamp), event mapping, money rounding/currency minor units, invoice sequence, state machine transitions.
- Integration (SQL): duplicate event ⇒ one invoice; out-of-order events; webhook failure → 503 → provider retry → success; cross-tenant: forged `CompanyId` ignored; session token of tenant A cannot activate tenant B.
- Provider sandbox E2E (test mode only): success card; decline; insufficient funds; 3-DS required; expired card; renewal via **test clock / provider simulation**; cancel; refund; dispute (if supported); webhook-delivery failure & retry.
- Security: no PAN/CVV in DB/logs/HAR (automated grep on logs + DB dump of test run); `sk_live` refused; webhook endpoint rejects unsigned in prod mode; rate limit on webhook (provider IPs optional).
- Regression: entitlements, seat/storage limits, UsageAndBilling Vitest, existing 247.
- Pass = every scenario deterministic and asserted; official test card numbers taken from the chosen provider's docs at implementation time (not hard-coded here).

### E. Gate: standard + `PHASE-6.md`, + **legal/tax sign-off still required before Live**. **Estimate** 40–70 h (Stripe lower end; Paymob/regional higher) · High · High · Blockers: D6, seller entity/KYC, tax rules · Rollback: `Billing:Provider=sandbox|unconfigured` fail-closed; migrations additive · External: payment provider.

### Provider comparison (researched in this session; **facts to be re-verified against official docs and your seller entity before final choice**)
| Criterion | Stripe | Paymob (MENA, incl. Egypt) | Paddle / Lemon Squeezy (Merchant of Record) | Other regional (e.g. Tap, HyperPay, 2Checkout/Verifone) |
|---|---|---|---|---|
| Eligibility | Search results state **Egypt not supported natively**; workaround = foreign (e.g. US) entity **[needs official check]** | Egyptian/MENA merchants (Egypt-based) **[verify KYC]** | Sells globally; MoR handles tax; seller-country eligibility must be checked | Varies |
| Currencies | 135+ (claimed); EGP only via supported entity | EGP primary (+ others limited) **[verify]** | Multi-currency, MoR settles | Varies |
| Sandbox / test Visa | Yes — `4242 4242 4242 4242`, decline/3DS cards, **Test Clocks** for renewals | Yes — Paymob test cards; subscription needs specific integration IDs (MOTO) **[verify]** | Sandbox exists (Paddle) | Varies |
| Subscriptions/recurring | Mature (Billing, dunning, proration) | Subscription plans API with frequency (7/15/30/60/90/180/360 days); card tokens, MIT | Full | Varies |
| Webhook verification | `Stripe-Signature` t/v1 HMAC-SHA256 — **already implemented in repo** | HMAC-SHA512; subscription webhooks carry `hmac` in JSON body, transaction callbacks in query string — needs new verifier | Provider-specific | Varies |
| Refund/failure | Full API + events | Refund/void API; fewer lifecycle events | Provider handles | Varies |
| Fit with repo | Best (verifier, `checkout.session.completed`/`invoice.payment_failed`/`customer.subscription.deleted` names already mirror Stripe) | Medium (new adapter + verifier) | Medium; MoR changes invoice/tax model | Low–Med |
**Recommendation (not a decision):** If seller can legally operate a Stripe-eligible entity → **Stripe** (lowest effort, best sandbox tooling). If seller is Egypt-based without foreign entity and customers pay in EGP → **Paymob**. If you want tax/VAT handled for global B2B → evaluate a **Merchant of Record**. Final choice = **user**.

---

## PHASE 7 — Final Integration & Production Validation
**Entry:** P1–P6 gates passed. **Output:** release candidate evidence; go/no-go.

### A. Current: prior evidence (247 .NET, 48 py, 19 vitest, 4 PW) pre-dates these phases **[V]**.
### B. Target: frozen SHA, all workflows green on GitHub, staging deployment of full compose stack, evidence pack refreshed.
### C. Tasks
1. Freeze SHA; regenerate SBOM, licence report, candidate manifest/fingerprint; update `FINAL_*` docs.
2. Full suites: .NET (SQL 2022+Redis+Qdrant+ClamAV+Mailpit containers), pytest, Vitest, lint, build, Playwright (via Caddy, cookie auth, CSP enforced).
3. Staging deploy (clean VPS, cold start), migrations `002–024` on disposable DB first then staging; backup→restore drill; k6 ramp (`load/k6-ramp-5000.js`), authenticated ZAP; sandbox billing journey; email canary (owner-approved).
4. Chaos/failure: redis/qdrant/clamav/agent/SMTP/gateway down, webhook storm.
5. Reconcile docs (README, SETUP_GUIDE, runbooks, SAAS_IMPLEMENTATION_STATUS) with reality; close TODO list; residual-risk register; go/no-go review (security reviewer, legal, ops).
### D. Testing/acceptance: see matrix. Pass = zero Critical/High open; all gates met; evidence hashes recorded.
### E. Gate: completion report `FINAL_PRODUCTION_VALIDATION.md`. **Estimate** 16–28 h · Med · Med · Blockers: staging host, owner sign-offs · Rollback: do not release; previous tag · External: VPS, GitHub, provider sandbox.

---

## Decisions needed (summary — see APPROVAL_CHECKLIST.md)
D1 egress model · D2 secrets mechanism · D3 outbox table reuse vs new · D4 email provider type (SMTP vs API+bounce webhooks) · D5 cookie-refresh vs storage-hardening · D6 payment provider & seller entity · D7 target hosting (single VPS compose vs orchestrator) · D8 Phase 0 commit/push authorisation · D9 who is independent security reviewer.
