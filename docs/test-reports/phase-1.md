# Phase 1 Report — Updated 2026-12-30

## Status Summary
- **Implementation status:** **Complete** (including `orjson` removal & frozen export-only suspended workspace)
- **Local acceptance status:** **COMPLETE — all local gates passed with 0 failures and 0 skips**
- **Staging acceptance status:** **COMPLETE (`aaa6b0af-599b-434b-a57a-b25724744e69`, Migration `0020` applied, synthetic Platform Admin `9003` provisioned via Option D2, Access verified anonymous 5/5 `HTTP 302` + authenticated CDP `200`, API `47/47`, Staging Playwright UI `12/12`, OWASP ZAP `0` Critical/High — `FAIL-NEW: 0`).** *Important Free-tier note logged honestly:* real PBKDF2-100k login CPU on Workers Free (`ZRH`) measured **`27–39 ms` (`p50 = 30 ms`) vs `10 ms` nominal limit** (all `11/11` returned `200 OK` / `outcome: "ok"`, zero exceptions).

## Repository & Security Invariants Preserved
- Branch: `feat/plan-v2-phases` (from `development` `351043d`). Zero pushes, zero remote deploys, zero Phase 2 work started.
- **PBKDF2 hashing unchanged:** `CURRENT_PBKDF2_ITERATIONS = 100000` (`pbkdf2_sha256$100000$...`).
- **Free Tier max-10-users rule unchanged:** `subscription_plans.max_users` and `entitlement_engine.mjs` untouched.
- **Auth membership lookup cap:** `MAX_AMBIGUOUS_LOGIN_COMPANIES = 10` applies only when `companyId` is omitted; explicit `companyId` filters directly by `u.company_id = ? LIMIT 1` (supports `>10` memberships with `<=1` PBKDF2 check).
- **Cloudflare account locked & verified:** `npx.cmd wrangler whoami` confirms OAuth login exclusively to **`776f0b633de4beac53f0148f457c14ec`**; forbidden account `3aad91176119269f60c7bde41c66045d` is absent and was never accessed. Zero remote writes performed.

## Phase 1 Changes Implemented (Incl. 2026-12-30 Remediation Pass)
1. **Additive D1 migration (`workers/r4-2-gateway/migrations/0020_phase1_identity_platform_mfa.sql`)**:
   - Adds `password_hash`, `password_algo`, `totp_secret_encrypted`, `recovery_codes_json`, and `mfa_last_used_step` to `platform_admins` + creates `platform_admin_sessions`.
   - Registered SHA-256 (`6836657cc67f4c61b40171ef66894f11827ef06c00633e8cdb71f591c4ee2add`) in `scripts/tests/test_r4_migrations.py` (`PHASE1_ADDITIONS`); migrations `0001`–`0019` untouched.
2. **Email verification, multi-company login, reset sync, durable sessions, `HttpOnly` cookie/CSRF, DO rate limiting, Platform Admin MFA** (implemented and preserved from prior Phase 1 pass — `cf05_auth_service.mjs`, `control_plane_repo.mjs`, `platform_auth.mjs`, `rbac.mjs`, `abuse_limiter_do.mjs`, `router.mjs`, `Login.jsx`, `PlatformLogin.jsx`, `VerifyEmail.jsx`, `PlatformConsole.jsx`).
3. **Complete `orjson` removal (zero waivers)**:
   - Emptied `scripts/vulnerability-waivers.json` (`{"waivers": []}`); raised floors in Python requirement files; regenerated `tasktune-agents/constraints.txt` (`langsmith==0.18.4`, `langgraph-sdk==0.4.17`, `meteorjson==3.13.0`, zero `orjson`); rebuilt `.venv-remediation`; regenerated `scripts/data/sbom-python.cdx.json`. See `docs/test-reports/phase-0.md` for full audit output and `meteorjson` May 31, 2027 migration plan.
4. **Suspended Company Frozen Workspace — Export-Only Policy (Backend + UI)**:
   - **`workers/r4-2-gateway/src/core/tenant_lifecycle.mjs`**:
     - Updated `STATE_ACTION_POLICY.suspended` to default-deny all operational actions except `login`, `export`, and platform `reactivate` (`read: false, write: false, ai: false, upload: false, billing_pay: false, jobs: false`).
     - Added `classifySuspensionCategory()` (normalizes `_`/`-` to spaces so snake_case reasons like `subscription_deleted` classify accurately; classifies security/abuse -> `"security"`, billing/subscription/cancel/expired -> `"subscription"`, everything else -> `"administrative"` so non-billing suspensions are never misrepresented as unpaid subscriptions).
     - Classified `/api/jobs*` as `"jobs"` in `classifyDataPlaneAction()`.
   - **`workers/r4-2-gateway/src/core/cf05_auth_service.mjs`**:
     - Added `loadTenantLifecycleSummary()` returning `companyName`, `lifecycleState`, `lifecycleReason`, `suspensionCategory`, `subscriptionStatus`, `suspendedAt`, `canExport` on `POST /api/auth/login`, `POST /api/auth/refresh-token`, and new minimal `GET /api/auth/session-status`.
     - `POST /api/auth/refresh-token` enforces active user, `c.status IN ('Active', 'Suspended')`, `tl.state <> 'deleted'`, active membership, and active identity (preserving `HttpOnly` cookie, CSRF `X-TaskTune-CSRF: 1`, CAS rotation, reuse detection, `mfaVerified`).
     - Frozen non-minimal `/api/auth/*` endpoints (`/api/auth/sessions*`, `/api/auth/mfa/*`) return `403 TENANT_SUSPENDED` for suspended companies while keeping `GET /api/auth/session-status`, `GET /api/auth/verification-status`, and `POST /api/auth/logout` open.
   - **`workers/r4-2-gateway/src/core/control_plane_repo.mjs`**:
     - `acceptUserInvitation` checks target company lifecycle BEFORE consuming the invitation token (`403 TENANT_SUSPENDED` / `403 TENANT_DELETED`).
     - `downloadTenantExport` returns `expiresAt` alongside `exportId`, `companyId`, `recordCount`, `payloadSha256`, `exportedAt`, `data`.
     - `switchUserWorkspace` includes `lifecycleReason`, `suspensionCategory`, `canExport`.
   - **`workers/r4-2-gateway/src/p1_routes.mjs`**:
     - `POST /api/tenant-export/download` parses optional JSON body and enforces `assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id)` (`403 TENANT_MISMATCH` on cross-tenant spoofing), keeping `requireCompanyAdmin(tenant)` (`Admin`/`CEO` only) unchanged.
   - **Frontend (`FrozenWorkspace.jsx`, `App.jsx`, `AuthContext.jsx`, `Login.jsx`, `AppLayout.jsx`, `authService.js`, `translations.js`)**:
     - Dedicated full-screen `FrozenWorkspace` component (`/workspace-suspended`) with no sidebar, dashboard, projects, tasks, AI, chatbot, or billing links/forms.
     - Displays exact renewal message (`"Your workspace is currently suspended. Your subscription needs to be renewed."` / `"تم إيقاف مساحة العمل حاليًا. يلزم تجديد الاشتراك."`) **only** when `suspensionCategory === "subscription"`, and accurate non-billing messages for `"security"` and `"administrative"`.
     - Shows Export Workspace Data + export history strictly for `Admin`/`CEO` (`canExport === true`); Employees see restricted notice with no export button. Logout always available.
     - `AuthContext` defaults `isWorkspaceSuspended` to `false` when `lifecycleState` is omitted (preserving full `.NET` API compatibility) and skips `fetchPermissions`/`refreshEntitlements` for suspended sessions; `ProtectedRoute` redirects all non-`/workspace-suspended` routes back to `/workspace-suspended` while suspended.
     - Updated `AppLayout.jsx` to remove `'suspended'` from in-layout banner state.
5. **Test Updates & New Evidence**:
   - Updated `x1_identity_isolation.test.mjs`, `phase_c_control_plane.test.mjs`, and `phase_d_billing_entitlements.test.mjs` to enforce the new export-only policy (`billing_pay` and `read` denied `403 TENANT_SUSPENDED` when suspended).
   - Expanded `phase1_identity_mfa_ratelimit.test.mjs` (Admin/Employee login, CSRF refresh cookie, `session-status`, 16 default-deny routes, unconsumed invitation accept on suspended tenant, Admin export scoped + `expiresAt`, Employee export `403`, cross-tenant spoof `403 TENANT_MISMATCH`, `subscription`/`security`/`administrative` classification, inactive user `401`, deleted tenant login & refresh `401`, active tenant unaffected).
   - Added 2 Vitest unit tests for `FrozenWorkspace` in `src/test/Phase1AuthUi.test.jsx`.
   - Expanded `real-workerd-harness.mjs` (synthetic Companies 3 `Suspended`/`subscription_deleted`, 4 `Suspended`/`Security abuse investigation`, 5 `Archived`/`deleted`) and `phase1-real-app.spec.js` (test #6: full frozen workspace UI/API flow EN desktop + AR RTL mobile + Admin export + Employee restricted + security-suspension wording + deleted blocked).
   - **Real bug caught & fixed during testing:** `classifySuspensionCategory` word-boundary regex failed on snake_case `subscription_deleted` because `_` is a word char; fixed by normalizing `[_-]+` to spaces before matching.
   - **Real browser navigation timing caught:** rapid back-to-back full-page `page.goto()` reloads without waiting for `networkidle` can abort in-flight `tt_refresh` cookie rotation after the server commits rotation, triggering legitimate `REFRESH_TOKEN_REUSE_DETECTED` logout on the next reload; updated test #6 route-bounce loop to `waitUntil: "networkidle"`.

## Verification Results (Exact Observed Outputs)

| Check | Command | Result |
|---|---|---|
| Worker gateway tests (incl. Phase 1 + frozen workspace + isolation) | `node --test workers/r4-2-gateway/tests/*.test.mjs workers/r4-2-gateway/tests/isolation/*.test.mjs` | **90 passed, 0 failed, 0 skipped** |
| Worker `api` / `es2-feasibility` / `r4-1-bench` | `node --test ...` | **12/12**, **5/5**, **4/4** (**111/111 total Worker tests**) |
| Script tests (incl. migration `0020` hash lock) | `.venv-remediation\Scripts\python.exe -m pytest scripts/tests -q` | **63 passed, 0 failed, 0 skipped** (`2.28s`) |
| Governance verifier | `python scripts/verify_es_governance.py` | **PASS** (`error_count: 0`) |
| D1 tenant isolation static lint | `python scripts/verify_d1_tenant_isolation.py` | **PASS** (`files_checked: 55`, `error_count: 0`) |
| Free-tier template verifier | `python scripts/verify_rev4_free_template.py` | **PASS** (`errorCount: 0`) |
| Python vulnerability audit (isolated venv, **0 waivers**) | `.venv-remediation\Scripts\python.exe scripts/check-python-vulns.py` | **PASS** (`inspected=85, waived=0, blocking=0`; raw `pip_audit`: `0` vulns) |
| License check (isolated venv) | `.venv-remediation\Scripts\python.exe scripts/check-licenses.py` | **PASS** (`nuget=90, npm=396, python=85, violations=0`) |
| Python agent compile & pytest (`.venv-remediation` / global) | `compileall` + `pytest tasktune-agents/tests -v` | **PASS** (`86/86`, 0 warnings in venv; `86/86`, 1 warning global) |
| .NET Release build | `dotnet build tasktune-backend/TaskTuneAPI/TaskTune.slnx --configuration Release` | **PASS** (`0 errors, 0 warnings`) |
| .NET Release tests (real `.\SQLEXPRESS` + Docker Qdrant/Redis/ClamAV) | `dotnet test ... --configuration Release --no-build` | **PASS**: **259 passed, 0 failed, 0 skipped (34.72s)** |
| Frontend ESLint | `npm.cmd run lint` | **PASS** (`0 errors, 0 warnings`) |
| Frontend unit tests (incl. `FrozenWorkspace`) | `npm.cmd test` | **PASS** (`11 files, 34/34 passed`) |
| Frontend production build | `npm.cmd run build` | **PASS** (`5.62s`) |
| Frontend prod dependency audit | `npm.cmd audit --omit=dev` | **PASS** (`found 0 vulnerabilities`) |
| Playwright Phase 1 real local `workerd` (final `dist`) | `npx.cmd playwright test e2e/phase1-real-app.spec.js --reporter=list` | **PASS**: **6/6 passed, 0 failed, 0 skipped** (`20.0s`) |
| Playwright RC + SaaS (final `dist`) | `npx.cmd playwright test e2e/cloudflare-rc-journeys.spec.js e2e/saas-20-journeys.spec.js --reporter=list` | **PASS**: **33/33 passed, 0 failed, 0 skipped** (`10/10` + `23/23`) |
| Playwright legacy `:4173` (real `.NET` API + CSP preview) | `npx.cmd playwright test e2e/smoke.spec.js e2e/frontend-security.spec.js e2e/commercial-journeys.spec.js --reporter=list` | **PASS**: **6/6 passed, 0 failed, 0 skipped** (`1.4m`) |
| Hard-coded `E:\` / `E:/` scan | `Select-String` in `tasktune-frontend/e2e/` & `playwright.config.js` | **PASS** (`0` matches) |

## Phase 1 Screenshots (`tasktune-frontend/test-results/screenshots/phase1/`)
- `login-en-desktop.png`, `login-ar-desktop.png`, `login-ar-mobile.png`
- `verify-expired-desktop.png`, `verify-ar-mobile.png`
- `platform-login-en-desktop.png`, `platform-login-ar-mobile.png`
- `platform-console-desktop.png`, `platform-console-mobile.png`
- `employee-dashboard-desktop.png`, `employee-dashboard-mobile.png`
- `frozen-subscription-en-desktop.png` (48,812 B)
- `frozen-subscription-ar-mobile.png` (47,573 B)
- `frozen-security-en-desktop.png` (51,951 B)

## Local CPU Benchmark (`Local` Only — NOT Cloudflare Platform CPU)
- Unchanged from prior pass (`auth_cpu_benchmark.mjs`): PBKDF2-100k verify p50 `14.338 ms` wall (`16 ms` CPU) on local Node. **NOT acceptable as Cloudflare Free 10 ms CPU proof** — live Workers Free measurement remains pending staging authentication & approved deploy.

## Non-Blocking Notes Logged for Later Phases
- **Phase 5 (`PlatformConsole.jsx`)**: Align remaining plan/usage/audit DTO fields.
- **Phase 9 (UI/RTL/Mobile)**: Auto-collapse sidebar on mobile viewport (`390x844`), add `dir="auto"` on English server error messages inside RTL pages, and consider graceful handling if a user triggers a browser reload while an earlier `tt_refresh` cookie rotation is mid-flight.
- **Dependency Maintenance (before 2027-05-31)**: Track upstream `langsmith`/`langgraph-sdk` migration off `meteorjson==3.13.0`.

## Cloudflare Staging Pre-Deployment Gates (Sections A–D Read-Only Findings — 2026-12-30)

### Gate A — Cloudflare Access (Anonymous Blocking VERIFIED; Owner Access Self-Confirmed)
- **WebSocket check:** **0** occurrences of `WebSocket`, `WebSocketPair`, `101`, or `Upgrade` in `workers/r4-2-gateway/src/`. Worker-level Cloudflare Access (**All traffic**) is appropriate and protects `tasktune-saas-staging.es2-feasibility.workers.dev` and its preview/version URLs without affecting unrelated Workers.
- **Anonymous CLI verification (`curl.exe`, 6/6 endpoints blocked — `HTTP 302` to `long-mountain-279f.cloudflareaccess.com`):**
  - `GET /` -> `HTTP 302` -> `.../cdn-cgi/access/login/tasktune-saas-staging.es2-feasibility.workers.dev` (`bytes=0`)
  - `GET /api/health` -> `HTTP 302` -> `.../cdn-cgi/access/login/tasktune-saas-staging.es2-feasibility.workers.dev` (`bytes=0`)
  - `GET /api/projects` -> `HTTP 302` -> `.../cdn-cgi/access/login/tasktune-saas-staging.es2-feasibility.workers.dev` (`bytes=0`)
  - `POST /api/auth/login` -> `HTTP 302` -> `.../cdn-cgi/access/login/tasktune-saas-staging.es2-feasibility.workers.dev` (`bytes=143`)
  - `GET https://f51838ad-tasktune-saas-staging.es2-feasibility.workers.dev/api/health` -> `HTTP 302` -> `.../cdn-cgi/access/login/f51838ad-tasktune-saas-staging.es2-feasibility.workers.dev` (`bytes=0`)
  - `GET https://9e477285-tasktune-saas-staging.es2-feasibility.workers.dev/api/health` -> `HTTP 302` -> `.../cdn-cgi/access/login/9e477285-tasktune-saas-staging.es2-feasibility.workers.dev` (`bytes=0`)
- **Single-Worker scoping confirmed** from redirect `meta` payload: `worker_id = 15a2d343738346a08c947dbbc799e1d8`, `auth_status = "NONE"`, `service_token_status = false` (not account-wide).
- **Owner authenticated access:** Owner reported authenticating under the owner-only email policy and receiving `{"status":"Healthy"}` on `/api/health`. **Independent agent-side authenticated verification could NOT run** because `chrome_devtools` MCP is unavailable in this session and CLI intentionally holds no `CF_Authorization` cookie (options: staging-only Cloudflare Access Service Token scoped to this Worker app, or owner signing into a headed `agent-browser` window / refreshing during `wrangler tail`).

### Pre-Deployment Preparation Verified (Read-Only)
- **`wrangler deploy --dry-run --config workers/r4-2-gateway/wrangler.staging.toml`:** **PASS** — `60` asset files from `tasktune-frontend/dist`, Total Upload `689.73 KiB` / gzip **`138.00 KiB`** (below Workers Free `3 MiB` compressed limit), all bindings resolved (`ABUSE_LIMITER_DO`, `DB -> tasktune-d1-eu-staging`, all 14 `[vars]`), zero production routes/domains.
- **Frontend `dist/` freshness:** `dist/index.html` built `2026-12-30T15:06:06+02:00`, `newer_src_count = 0`.
- **Turnstile staging behavior:** `ENVIRONMENT="staging"` enforces Turnstile fail-closed (`TURNSTILE_SITE_KEY = 0x4AAAAAAHJJrudsTE2BMk3Q`). Standard synthetic-user login (`<3` failed attempts) and Platform Admin MFA login do not require Turnstile; register/onboarding/invite-accept/forgot-password enforce Turnstile fail-closed and will be verified in Gate E for fail-closed `403` without solving or bypassing Turnstile.
- **Local Gate E tooling ready:** `ghcr.io/zaproxy/zaproxy:stable` (`d0fa70b1d435`, `3.49GB`) cached locally; `agent-browser` CLI installed.

### Gate B — Remote Identity Audit (Read-Only, Zero PII Printed)
- **Data classification:** **100% synthetic** — `62` total `users` rows, all on `@example.invalid` (`0` non-synthetic domains), `12` companies (`9001..9012`), `0` rows in `user_mfa_settings`. Zero remote records modified, deleted, merged, or repaired.
- **`60` users without `tenant_memberships`:** Expected synthetic fixtures created by `scripts/seed_eu_staging_12_tenants.mjs` (`12 × 5 = 60`: `48` active + `12` intentionally inactive `is_active = 0`). **Not** data corruption.
- **`1` duplicate email across `users` + `1` multi-company identity:** Exact same synthetic pair (`company_id = 9001, user_id = 6, role = Admin` and `company_id = 9002, user_id = 6, role = Member`), both linked to verified `identities.id = 9001` (`status = 'Active'`, `email_verified = 1`, `@example.invalid`). **Expected & healthy** (D2 multi-workspace switching fixture; `0` unverified multi-company identities).
- **`2` `platform_admins` records:** `id = 9001` (`PlatformSuperAdmin`, `@example.invalid`) and `id = 9002` (`PlatformSupportReadOnly`, `@example.invalid`), seeded `2026-12-30T00:00:00.000Z` before migration `0020`. Untouched.
- **Recorded audit risks (no remote mutations performed):**
  1. **Legacy unlinked-user proof gap:** `assertIdentityProof()` (`workers/r4-2-gateway/src/core/control_plane_repo.mjs:62-72`) checks `identities` only, not legacy `users` rows lacking an `identities` link. `POST /api/auth/register` already blocks existing `users` (`409 EMAIL_EXISTS`), whereas `POST /api/onboarding/workspaces` could create an `identities` row for an unlinked legacy user's email without proving that legacy password. Low impact on synthetic staging; harden in code before onboarding real legacy tenants.
  2. **Suspended fixture reason mismatch:** Company `9009` (`tt-eu-test-09-suspended`) currently has `state = 'suspended'`, `state_reason = NULL`, `subscriptions.status = 'Active'`, so `classifySuspensionCategory()` truthfully classifies it as `"administrative"` (not `"subscription"`). In Gate E, subscription-renewal wording will be verified using an explicit synthetic subscription-suspended test fixture.

### Legacy Identity Proof Gap Fix (`Part A §4` — Implemented & Verified Before Deploy)
- **`workers/r4-2-gateway/src/core/control_plane_repo.mjs` (`assertIdentityProof()`):**
  - Now rejects inactive/suspended linked `identities` rows (`403 IDENTITY_INACTIVE`).
  - Now checks up to `10` unlinked legacy `users` rows (`ORDER BY company_id ASC, id ASC LIMIT 10`) requiring an active matching PBKDF2-100k password hash before onboarding (`/api/onboarding/workspaces`), invitation acceptance (`/api/users/invitations/accept`), or platform provisioning (`/api/platform/tenants`) can claim that email (`409 IDENTITY_PROOF_REQUIRED`). `POST /api/auth/register` already blocks existing `users` (`409 EMAIL_EXISTS`) and `identities` (`409 IDENTITY_PROOF_REQUIRED`).
- **Regression tests added (`workers/r4-2-gateway/tests/identity_session_regression.test.mjs`, 3 new tests):**
  - Unlinked active legacy user blocked on onboarding (`409`), register (`409 EMAIL_EXISTS`), and invitation accept (`409`, invitation left unconsumed), while real password succeeds (`201`).
  - Unlinked inactive legacy user blocked (`409`) even with matching password.
  - Suspended linked identity blocked (`403 IDENTITY_INACTIVE`) while active multi-company identity continues working (`409` wrong pw, `201` right pw + workspace switch `200`).
- **Post-fix verification:** gateway tests **`93/93` passed, `0` failed, `0` skipped** (`6.08s`); `verify_d1_tenant_isolation.py` PASS (`55` files, `0` errors); `verify_es_governance.py` PASS (`0` errors); `verify_rev4_free_template.py` PASS (`0` errors); `scripts/tests` **`63/63` passed** (`3.61s`).

### Gate C — D1 Migration `0020` (`APPLIED & VERIFIED` — `2026-12-30`)
- **Target database:** `tasktune-d1-eu-staging` (UUID `f689dc34-5b7f-4692-a01e-c17ae0508de9`, EU jurisdiction `EEUR`/`ARN`, storage **`v3-prod`**, `read_replication: disabled`).
- **Time Travel bookmarks:**
  - Pre-0020 capture (immediately before apply): `00000020-00000000-00005151-d96b2f725ac4d90d114bc3f1cb8f9f73`
  - Post-0020 bookmark: `00000020-00000006-00005151-a449b3987f236689d3c8a5c5d57abda4`
  - Executed `7` queries in `14.56ms` (`size_after: 1089536`, `num_tables: 92`, `rows_read: 1193`, `rows_written: 9`).
- **Recovery path (primary full-DB rollback):** `npx.cmd wrangler d1 time-travel restore tasktune-d1-eu-staging --bookmark 00000020-00000000-00005151-d96b2f725ac4d90d114bc3f1cb8f9f73 --config workers/r4-2-gateway/wrangler.staging.toml`.
- **`wrangler d1 export --remote` limitation:** Blocked on D1 by FTS5 virtual table `knowledge_chunks_fts` (`D1 Export error: cannot export databases with virtual tables (like FTS5)`).
- **Protected local pre-migration snapshot (read-only replacement, gitignored under `.gitignore:57:backups/`, user-only NTFS ACL, `changed_db=False`):**
  - File: `backups/staging-pre-0020-schema-snapshot-20261230.json` (`110457` bytes; `150` `sqlite_master` entries, `8` `platform_admins` columns, `2` `platform_admins` rows)
  - SHA-256: `f230eb2ce0aae5200098197e39947f09ba082f0e34230372641d1b364eb54246`
- **Migration file:** `workers/r4-2-gateway/migrations/0020_phase1_identity_platform_mfa.sql` (SHA-256 `6836657cc67f4c61b40171ef66894f11827ef06c00633e8cdb71f591c4ee2add`).
- **Post-migration schema verified:** `platform_admins` has `13` columns (`id,email,display_name,role,mfa_enabled,is_active,created_at,updated_at,password_hash,password_algo,totp_secret_encrypted,recovery_codes_json,mfa_last_used_step`); `platform_admin_sessions` table and `idx_platform_admin_sessions_admin` index exist; existing `9001`/`9002` untouched (`pw_null=1, totp_null=1`).

### Gate D — Synthetic Staging Platform Admin (`id = 9003`, `PROVISIONED & VERIFIED — Option D2`)
- Audited all `MFA_ENC_KEY` usages across the repo (strictly `resolveMfaKeyring()` in `cf05_auth_service.mjs` for `user_mfa_settings` and `platform_admins`; AI BYOK keys use `BYOK_MASTER_KEY`). Confirmed `user_mfa_rows=0` and `admin_mfa_rows=0` on `tasktune-d1-eu-staging` prior to rotation.
- Generated fresh 32-byte hex staging-only `MFA_ENC_KEY`, strong password (PBKDF2-100k), TOTP secret encrypted with AES-256-GCM/AAD (`enc:v1:mfa1:...`), and 8 recovery codes (SHA-256 hashes stored in DB). Local crypto round-trip verified. Plaintext credentials stored exclusively in user-ACL-locked gitignored `.local-staging-secrets/` (never echoed/committed; `git status --short .local-staging-secrets/` empty).
- Uploaded `MFA_ENC_KEY` via stdin (`wrangler secret put`, exit `0`; secret version `7ff7f43a-7bbd-4de9-a8cc-611f8e6c6165`, `2026-12-30T14:50:27.090Z`).
- Inserted separate row `id = 9003` (`platform.mfa.staging@example.invalid`, `PlatformSuperAdmin`, `mfa_enabled=1`, `is_active=1`, `bookmark: 00000020-0000000e-00005151-4abdd3aa719c55000658b8186f6cc9f0`).
- Read-only verification confirmed `9001`/`9002` untouched (`pw_prefix: null`, `totp_prefix: null`, `rec_count: 0`) and `9003` populated (`password_algo: "pbkdf2"`, `pw_prefix: "pbkdf2_sha256$100000$"`, `totp_prefix: "enc:v1:mfa1:"`, `rec_count: 8`).

### Staging Deployment (`2026-12-30T14:51:17.727Z`)
- Deployed `tasktune-saas-staging` + `tasktune-frontend/dist` (`newer_src_count=0`) using `workers/r4-2-gateway/wrangler.staging.toml` only.
- **Version ID:** **`aaa6b0af-599b-434b-a57a-b25724744e69`** (`https://tasktune-saas-staging.es2-feasibility.workers.dev`).
- All 5 secret names present (`BYOK_MASTER_KEY`, `HMAC_KEYRING_JSON`, `JWT_SECRET`, `MFA_ENC_KEY`, `TURNSTILE_SECRET_KEY`).
- Post-deploy anonymous Access blocking verified (5/5 `HTTP 302` to `long-mountain-279f.cloudflareaccess.com`): `/`, `/api/health`, `/api/projects`, `POST /api/auth/login`, and `https://aaa6b0af-tasktune-saas-staging.es2-feasibility.workers.dev/api/health`.

### Live Staging Acceptance (`Part A §6`, `2026-12-30` — Version `aaa6b0af-599b-434b-a57a-b25724744e69`)

#### 1. API, Security, MFA, Isolation, Rate-Limit & Frozen Workspace Matrix — **`47/47` PASS, `0` FAIL**
Saved JSON: `tasktune-frontend/test-results/staging-phase1-api-results.json`
- **Health & capabilities:** `GET /api/health` (`200`, `Healthy`); `GET /api/runtime/capabilities` (`200`, `emailProvider: "disabled"`, `billingProvider: "disabled"`, `turnstileMode: "enforce"`).
- **Tenant auth, `HttpOnly` cookie, CSRF, logout, multi-company & Turnstile:** `9001` Owner login `200`; `tt_refresh` cookie flags `httpOnly=true; secure=true; sameSite=Strict; path=/api/auth`; `session-status` & `verification-status` `200`; refresh without `X-TaskTune-CSRF: 1` -> `403 CSRF_REQUIRED`, with header -> `200`; logout `200` -> revoked Bearer `401 SESSION_REVOKED`; global multi-company identity login `9001` -> `switch-workspace` `9002` `200`, wrong company `9003` `401`; inactive user `401`; Turnstile fail-closed (`403 TURNSTILE_TOKEN_MISSING`) on `/api/auth/register`, `/api/onboarding/workspaces`, `/api/public/contact`.
- **Tenant A/B isolation (`9001` vs `9002`):** `9001` created temporary project `id=52` (`201`), read own (`200`); `9002` blocked (`404`); spoofed `X-Company-Id: 9001` and `?companyId=9001` leaked nothing (`200`, probe absent); `9001` deleted probe (`204`).
- **Platform Admin `9003` MFA & isolation:** password-only `202 mfaRequired`; invalid TOTP `401 INVALID_MFA_CODE`; live TOTP `200` (`mfaVerified: true`); replayed TOTP `401 INVALID_MFA_CODE`; `GET /api/platform/auth/me` `200` (`id=9003`); `GET /api/platform/tenants` `200` (`12` tenants); tenant token blocked from platform (`403 PLATFORM_ADMIN_REQUIRED`); platform token blocked from tenant (`401 PLATFORM_TOKEN_FORBIDDEN`); recovery code `[0]` & `[1]` single-use verified (`200` once, `401 INVALID_RECOVERY_CODE` on reuse); platform logout revoked session (`401 SESSION_REVOKED`); existing `9001` remains unprovisioned/untouched (`401 INVALID_CREDENTIALS`).
- **Shared Durable Object rate limiting (`AbuseLimiterDO`):** `6` rapid `POST /api/auth/resend-verification` returned `202,202,202,202,202,429` (`retryAfter=60`).
- **Frozen suspended workspace (export-only) & all 3 categories:**
  - `9009` (`administrative`): Admin login `lifecycleState="suspended"`, `suspensionCategory="administrative"`, `canExport=true`; all 7 operational routes (`GET/POST /api/projects`, `GET /api/tasks`, `GET /api/users`, `GET /api/billing/subscription`, `GET /api/auth/sessions`, `POST /api/auth/mfa/setup`) returned **`403 TENANT_SUSPENDED`**; Admin export `200` (`companyId=9009`, `expiresAt` present); cross-tenant export spoof `{ companyId: 9001 }` -> `403 TENANT_MISMATCH`; Member login `canExport=false`, export -> `403`.
  - Canary `9004` (`subscription` & `security`): suspended with renewal reason -> `suspensionCategory="subscription"`, `GET /api/projects` `403`, export `200`; suspended with security reason -> `suspensionCategory="security"`, `GET /api/projects` `403`; **restored `active` in `finally`** (`state=active`, `GET /api/projects` `200`, confirmed via D1 query).
  - Deleted `9012`: denied (`401 INVALID_CREDENTIALS` on run 1, `403 TURNSTILE_REQUIRED` on run 2 risk challenge).
  - Active `9001`: `/api/projects`, `/api/tasks`, `/api/users`, `/api/auth/sessions` all `200`.

#### 2. Live Staging Playwright UI (`EN` Desktop `1280x800` + `AR RTL` Mobile `390x844`) — **`12/12` PASS, `0` FAIL**
Saved JSON: `tasktune-frontend/test-results/staging-phase1-ui-results.json` (`0` pageerrors, `0` HTTP 5xx).
- Screenshots under `tasktune-frontend/test-results/screenshots/staging-phase1/`:
  - `staging-login-en-desktop.png` (27,901 B), `staging-login-ar-mobile.png` (23,691 B, `dir="rtl"`)
  - `staging-dashboard-en-desktop.png` (144,162 B, reload persistence verified)
  - `staging-frozen-admin-en-desktop.png` (54,516 B, administrative wording — no billing text, export button present)
  - `staging-platform-console-desktop.png` (202,943 B), `staging-platform-console-mobile.png` (182,831 B, live TOTP login, JWT strictly in JS memory)
  - `staging-frozen-subscription-en-desktop.png` (54,074 B, exact renewal message), `staging-frozen-subscription-ar-mobile.png` (43,281 B, exact Arabic renewal message + `dir="rtl"`, Member export button hidden `0`)

#### 3. Live Cloudflare Workers Free PBKDF2-100k CPU Telemetry (`wrangler tail`, `ZRH`)
- **67/67 captured Worker invocations: `outcome: "ok"`, `0` exceptions.**
- **`POST /api/auth/login` (PBKDF2-100k, `11` samples):**
  - `cpuTime`: **min `27 ms`, p50 `30 ms`, max `39 ms`** (raw: `[27,28,28,28,30,30,30,32,32,33,39]`)
  - `wallTime`: min `339 ms`, p50 `368 ms`, max `480 ms` (`10` sequential client wall-clock: min `425.4 ms`, p50 `461.1 ms`, p95 `490.2 ms`, max `494.5 ms`)
  - **Honest Free-tier verdict:** Cloudflare burst allowance allowed `11/11` `HTTP 200` (`outcome: "ok"`), **but every single login exceeds the documented Workers Free `10 ms` nominal CPU limit by `2.7×–3.9×`**. PBKDF2-100k parameters are **NOT** weakened. Sustained production traffic requires **Workers Paid (`$5/mo`)** or a dedicated external auth verifier.
- `POST /api/tenant-export/download`: `cpuTime = 7 ms` (`2/2` `200 OK`); `POST /api/auth/resend-verification`: `cpuTime = 1 ms` (`202`).

#### 4. OWASP ZAP Baseline Scans (`ghcr.io/zaproxy/zaproxy:stable`)
- **Anonymous edge (`zap-anon.json`):** `FAIL-NEW: 0`, `WARN-NEW: 9`, `PASS: 59` (all 3 anonymous URLs returned `302 Found` to Cloudflare Access).
- **Authenticated behind Access (`zap-auth.json`, temp `auth.prop` wiped in `finally`, `cookieLeakedBeforeScrub: false`):** **`FAIL-NEW: 0`**, `WARN-NEW: 6`, `PASS: 62` — **`0` Critical, `0` High**, `3` Medium (`10055` CSP fallback/wildcard/`style-src unsafe-inline` in hash-protected `public/_headers`), `4` Low (`90004` COEP/COOP/CORP, `10035` static-asset HSTS), `3` Informational (`10109`, `10015`, `10049`).

## Remaining Items & Next Phase
1. **No open Critical or High findings** — Phase 0 and Phase 1 passed local and live EU staging acceptance!
2. **Production capacity decision (before real customer traffic):** Upgrade login compute to **Workers Paid (`$5/mo`)** or dedicated auth verifier; keep PBKDF2-100k intact.
3. **Header hardening backlog (Phase 9/11):** Tighten `tasktune-frontend/public/_headers` (hash-protected template) for Medium/Low ZAP advisories.
4. **Proceeding immediately to Part B — Phase 2** (email, invitations, password reset, contact form, sender & domain settings; live delivery kept disabled until Resend API key & verified sender exist).
