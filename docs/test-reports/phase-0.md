# Phase 0 Report — Updated 2026-12-30

## Status Summary
- **Implementation status:** **Complete**
- **Local acceptance status:** **COMPLETE — all local gates passed with 0 failures and 0 skips**
- **Staging acceptance status:** **COMPLETE (`aaa6b0af-599b-434b-a57a-b25724744e69`, Migration `0020` applied, synthetic Platform Admin `9003` provisioned via Option D2, Access verified anonymous 5/5 `HTTP 302` + authenticated CDP `200`, API `47/47`, Staging Playwright UI `12/12`, OWASP ZAP `0` Critical/High — `FAIL-NEW: 0`).** *Important Free-tier note logged honestly:* real PBKDF2-100k login CPU on Workers Free (`ZRH`) measured **`27–39 ms` (`p50 = 30 ms`) vs `10 ms` nominal limit** (all `11/11` returned `200 OK` / `outcome: "ok"`, zero exceptions).

## Repository & Policy Invariants Preserved
- Branch: `feat/plan-v2-phases` (from `development` `351043d`; `main` is `304075a`). Zero pushes, zero remote deploys, zero Phase 2 work started.
- Patch applied: `phase0-and-phase1.patch` (all pre-existing untracked files preserved untouched).
- Hard-coded `E:\` / `E:/` screenshot path scan in `tasktune-frontend/e2e/*.js`, `*.mjs`, and `playwright.config.js`: **0 matches**.
- PBKDF2-100k password hashing unchanged; Free Tier `max_users = 10` rule unchanged.
- Global Python packages untouched (all Python remediation & audit executed inside isolated `.venv-remediation\`).
- Protected governance-hashed files untouched (`scripts/data/endpoint-authorization-matrix.csv`, `tasktune-agents/agent1_chatbot/nodes.py`, migrations `0001`–`0019`, `wrangler.saas.template.toml`, `wrangler.staging.toml`, `wrangler.toml`, `tasktune-frontend/public/_headers`).

## Security Remediation — `orjson` Completely Removed (Zero Waivers)
- **Root cause:** TaskTune source code (`tasktune-agents/`, `scripts/`) has zero direct `orjson` imports. Vulnerable `orjson==3.13.0` (`PYSEC-2026-4403..4406`, December 10, 2026 Trail of Bits disclosure) entered strictly transitively through older pins `langsmith==0.16.3` (`orjson>=3.9.14`) and `langgraph-sdk==0.4.14` (`orjson>=3.11.5`).
- **Action taken:**
  1. Emptied `scripts/vulnerability-waivers.json` to `{"waivers": []}` (all 4 rejected waivers removed).
  2. Raised dependency floors in `tasktune-agents/requirements.txt`, `tasktune-agents/agent3_progress_tracking/requirements.txt`, `tasktune-agents/agent5_email/requirements.txt`, and `workers/es2-feasibility/python-agent-probe/pyproject.toml` (`langgraph>=1.3.6`, `langchain-core>=1.9.8`, `langchain>=1.7.1`).
  3. Cleanly resolved inside a disposable venv, froze exact versions into `tasktune-agents/constraints.txt`, deleted the temp venv, rebuilt `.venv-remediation` strictly from `requirements.txt` + `constraints.txt`, and regenerated `scripts/data/sbom-python.cdx.json` via `scripts/generate-sboms.py`.
- **Resolved runtime versions (`.venv-remediation`, 85 distributions total incl. `pip-audit`):**
  - `langsmith==0.18.4` (depends on `meteorjson>=3.13.0`, no `orjson`)
  - `langgraph-sdk==0.4.17` (depends on `meteorjson>=3.13.0`, no `orjson`)
  - `langgraph==1.3.6`, `langchain-core==1.9.8`, `langchain==1.7.1`, `langchain-groq==1.2.1`, `langchain-openai==1.8.11`
  - `meteorjson==3.13.0` (`MPL-2.0 AND (Apache-2.0 OR MIT)` — Trail of Bits patched drop-in fork)
- **Verification of `orjson` absence:**
  - `pip show orjson`: `WARNING: Package(s) not found: orjson`
  - `importlib.metadata` scan across all 85 installed packages: `orjson_present: False`, zero `Requires-Dist` entries requiring `orjson` (only `meteorjson`'s own opt-in compatibility extra `meteorjson-orjson~=0.1.0 ; extra == 'orjson'`).
  - `Select-String` on `scripts/vulnerability-waivers.json` and `scripts/data/sbom-python.cdx.json`: **0 matches** for `orjson` (`sbom-python.cdx.json` lists `pkg:pypi/meteorjson@3.13.0`).
- **Temporary maintenance window & migration plan for `meteorjson`:**
  - Trail of Bits' maintenance window for `meteorjson` ends **May 31, 2027**.
  - Before **2027-05-31**, track upstream `langsmith` and `langgraph-sdk` migration off `meteorjson` to stdlib `json` / `pydantic_core` / `jiter`, update `tasktune-agents/constraints.txt`, and re-run `pip-audit`, license check, and `pytest` gates. Documented in `tasktune-agents/constraints.txt` header.
- **Fresh audit output:**
  - `.venv-remediation\Scripts\python.exe -m pip_audit -f json --progress-spinner off`: `No known vulnerabilities found` (exit `0`, `raw_pip_audit_inspected: 85, packages_with_vulns: 0`).
  - `.venv-remediation\Scripts\python.exe scripts/check-python-vulns.py`: `Python vulnerability check: inspected=85, waived=0, blocking=0`.
  - `.venv-remediation\Scripts\python.exe scripts/check-licenses.py`: `License check: nuget=90 (violations=0), npm=396 (violations=0), python=85 (violations=0)`.

## Isolated Docker Services Evidence (`.NET` Integration Tests — Zero Skips)
- Disposable network: `tt-p0-test-net-d3260da9`
- Isolated containers created (loopback-only high ports, no pre-existing containers touched):
  - **Qdrant:** `tt-p0-qdrant-d3260da9` (`910ef872f026...`), image `qdrant/qdrant:v1.13.4`, `127.0.0.1:16333->6333` — `GET /readyz` -> `200`.
  - **Redis:** `tt-p0-redis-d3260da9` (`02b74d9fddc2...`), image `redis:7.4-alpine` (`--save "" --appendonly no`), `127.0.0.1:16379->6379` — `redis-cli ping` -> `PONG`.
  - **ClamAV:** `tt-p0-clamav-d3260da9` (`98ffcb867abe...`), image `clamav/clamav:stable`, `127.0.0.1:13310->3310` — container `healthy` + TCP `zPING\0` -> `PONG`.
- Newly executed real-service tests (all **Passed**):
  - `TaskTune.Tests.RedisDistributedRateLimitIntegrationTests.SeparateStoreInstancesShareCounterAndLimitStateThroughRedis` (`367 ms`)
  - `TaskTune.Tests.ClamAvMalwareScannerTests.RealClamAvContainer_DetectsAndQuarantinesEicar_AndPassesCleanFile` (`46 ms`)
  - `TaskTune.Tests.QdrantVectorLifecycleTests.Qdrant_EnforcesTenantFiltering_AclChanges_AndDeletionPropagation` (`2 s`)
- Cleanup verified in `finally`: `docker rm -f -v` removed all 3 test containers and `docker network rm` removed `tt-p0-test-net-d3260da9`. `docker ps -a` confirmed the exact 6 pre-existing stopped containers remain untouched (`mystifying_lewin`, `aekb-verify-qdrant`, `antigravity-grobid`, `antigravity-postgres`, `antigravity-redis`, `tasktune-mailpit`). `sqlcmd` confirmed only `AgentDataDB`, `TaskTuneAIDatabase`, and system DBs remain.

## Legacy `:4173` Playwright Stack Evidence (Zero Skips)
- Disposable SQL Server DB: `TaskTuneE2E_8c6a5d0fd2b6` on `localhost\SQLEXPRESS` (`setup_database.sql` + 22 ordered SQL migrations in `tasktune-backend/Script Database/Migrations/`).
- Real `.NET` Release `TaskTune.API` on `http://127.0.0.1:5199` (logs: `tasktune-frontend/test-results/legacy-api.out.log` / `legacy-api.err.log`, 0 bytes stderr).
- Built frontend (`VITE_API_BASE_URL=/api`, `VITE_API_URL=/api`) served via `npx.cmd vite preview --host 127.0.0.1 --port 4173 --strictPort` with strict CSP security headers from `vite.config.js` (logs: `tasktune-frontend/test-results/legacy-preview.out.log` / `legacy-preview.err.log`, 0 bytes stderr).
- Command: `npx.cmd playwright test e2e/smoke.spec.js e2e/frontend-security.spec.js e2e/commercial-journeys.spec.js --reporter=list`
  - `commercial-journeys.spec.js`: **2/2 passed** (`716ms`, `5.0s`)
  - `frontend-security.spec.js`: **2/2 passed** (`337ms`, `2.8s`)
  - `smoke.spec.js`: **2/2 passed** (`244ms`, `7ms`)
  - Total: **6 passed, 0 failed, 0 skipped (1.4m)**.
- Cleanup verified: both preview and `.NET` API processes terminated; `TaskTuneE2E_8c6a5d0fd2b6` dropped; `TaskTuneAIDatabase` and `AgentDataDB` intact.

## Complete Local Verification Gate Results

| Check | Command | Result |
|---|---|---|
| Worker gateway tests (incl. isolation, Phase 1 & frozen workspace) | `node --test workers/r4-2-gateway/tests/*.test.mjs workers/r4-2-gateway/tests/isolation/*.test.mjs` | **90 passed, 0 failed, 0 skipped** |
| Worker `api` / `es2-feasibility` / `r4-1-bench` | `node --test ...` | **12/12**, **5/5**, **4/4** (**111/111 total Worker tests**) |
| Script migration & audit tests (incl. additive `0020` SHA-256) | `.venv-remediation\Scripts\python.exe -m pytest scripts/tests -q` | **63 passed, 0 failed, 0 skipped** (`2.28s`) |
| Governance verifier | `python scripts/verify_es_governance.py` | **PASS** (`error_count: 0`, `broken_links: 0`, `mojibake_hits: 0`, `stale_infra_hits: 0`) |
| D1 tenant isolation static lint | `python scripts/verify_d1_tenant_isolation.py` | **PASS** (`files_checked: 55`, `api: 11`, `gateway: 44`, `error_count: 0`) |
| Free-tier template verifier | `python scripts/verify_rev4_free_template.py` | **PASS** (`errorCount: 0`) |
| Python vulnerability audit (isolated venv, **0 waivers**) | `.venv-remediation\Scripts\python.exe scripts/check-python-vulns.py` & raw `pip_audit -f json` | **PASS** (`inspected=85, waived=0, blocking=0`; `packages_with_vulns: 0`) |
| License check (isolated venv) | `.venv-remediation\Scripts\python.exe scripts/check-licenses.py` | **PASS** (`nuget=90, npm=396, python=85, violations=0`) |
| Python agent syntax & pytest (`.venv-remediation`) | `.venv-remediation\Scripts\python.exe -m compileall -q tasktune-agents && .venv-remediation\Scripts\python.exe -m pytest tasktune-agents/tests -v` | **PASS** (`86 passed, 0 failed, 0 warnings`, `5.23s`) |
| Python agent syntax & pytest (global Python, unmodified) | `python -m compileall -q tasktune-agents && python -m pytest tasktune-agents/tests -v` | **PASS** (`86 passed, 0 failed, 1 warning`, `7.75s`) |
| .NET Release build | `dotnet build tasktune-backend/TaskTuneAPI/TaskTune.slnx --configuration Release` | **PASS** (`0 errors, 0 warnings`, `3.27s`) |
| .NET Release tests (real `.\SQLEXPRESS` + Qdrant + Redis + ClamAV) | `dotnet test tasktune-backend/TaskTuneAPI/TaskTune.Tests/TaskTune.Tests.csproj --configuration Release --no-build --logger "console;verbosity=normal"` | **PASS**: **259 passed, 0 failed, 0 skipped (34.72s)** |
| Frontend ESLint | `npm.cmd run lint` | **PASS** (`0 errors, 0 warnings`) |
| Frontend unit tests (incl. `FrozenWorkspace`) | `npm.cmd test` | **PASS** (`11 files, 34/34 passed`, `4.13s`) |
| Frontend production build | `npm.cmd run build` | **PASS** (`5.62s`) |
| Frontend prod dependency audit | `npm.cmd audit --omit=dev` | **PASS** (`found 0 vulnerabilities`) |
| Playwright RC + SaaS (final `dist`) | `npx.cmd playwright test e2e/cloudflare-rc-journeys.spec.js e2e/saas-20-journeys.spec.js --reporter=list` | **PASS**: **33/33 passed, 0 failed, 0 skipped** (`10/10` RC + `23/23` SaaS) |
| Playwright Phase 1 real local `workerd` (final `dist`) | `npx.cmd playwright test e2e/phase1-real-app.spec.js --reporter=list` | **PASS**: **6/6 passed, 0 failed, 0 skipped** (`20.0s`) |
| Playwright legacy `:4173` (real `.NET` API + CSP preview) | `npx.cmd playwright test e2e/smoke.spec.js e2e/frontend-security.spec.js e2e/commercial-journeys.spec.js --reporter=list` | **PASS**: **6/6 passed, 0 failed, 0 skipped** (`1.4m`) |

## Cloudflare Staging Pre-Deployment Gates (Read-Only Audit — 2026-12-30)
- **Cloudflare account verification (read-only):** `npx.cmd wrangler whoami` verified OAuth authentication exclusively to **`776f0b633de4beac53f0148f457c14ec`** (owner's account, subdomain `es2-feasibility.workers.dev`). Forbidden account `3aad91176119269f60c7bde41c66045d` is **not** present.
- **Staging configuration verified (`workers/r4-2-gateway/wrangler.staging.toml`, read-only):**
  - Worker: `tasktune-saas-staging` (`main = "src/index.mjs"`, `compatibility_date = "2026-04-01"`, `workers_dev = true`, `crons = ["*/15 * * * *"]`).
  - D1 binding: `tasktune-d1-eu-staging` (UUID `f689dc34-5b7f-4692-a01e-c17ae0508de9`, EU jurisdiction `EEUR`/`ARN`, storage `v3-prod`).
  - Static assets: `[assets]` -> `../../tasktune-frontend/dist`, `run_worker_first = ["/api/*"]`.
  - Secrets present (names only, no values inspected): `BYOK_MASTER_KEY`, `HMAC_KEYRING_JSON`, `JWT_SECRET`, `MFA_ENC_KEY`, `TURNSTILE_SECRET_KEY`.
  - Active version: `f51838ad-37ac-49f0-aada-cfe57140c34b` (`has_preview: false`); rollback upload version: `9e477285-97a2-4dba-8d53-15be35b72758`.
- **Gate A — Cloudflare Access (Anonymous Blocking VERIFIED; Owner Access Self-Confirmed):**
  - WebSocket scan across `workers/r4-2-gateway/src/`: **0** matches (`WebSocket`, `WebSocketPair`, `101`, `Upgrade`). Worker-level Cloudflare Access (**All traffic**) is appropriate and scopes strictly to `tasktune-saas-staging` (`workers.dev` and preview/version URLs) without affecting unrelated Workers.
  - Anonymous CLI verification (`curl.exe`, 6/6 endpoints blocked with `HTTP 302` to `long-mountain-279f.cloudflareaccess.com`):
    - `GET /` -> `HTTP 302` -> `https://long-mountain-279f.cloudflareaccess.com/cdn-cgi/access/login/tasktune-saas-staging.es2-feasibility.workers.dev` (`bytes=0`)
    - `GET /api/health` -> `HTTP 302` -> `https://long-mountain-279f.cloudflareaccess.com/cdn-cgi/access/login/tasktune-saas-staging.es2-feasibility.workers.dev` (`bytes=0`)
    - `GET /api/projects` -> `HTTP 302` -> `https://long-mountain-279f.cloudflareaccess.com/cdn-cgi/access/login/tasktune-saas-staging.es2-feasibility.workers.dev` (`bytes=0`)
    - `POST /api/auth/login` -> `HTTP 302` -> `https://long-mountain-279f.cloudflareaccess.com/cdn-cgi/access/login/tasktune-saas-staging.es2-feasibility.workers.dev` (`bytes=143`)
    - `GET https://f51838ad-tasktune-saas-staging.es2-feasibility.workers.dev/api/health` -> `HTTP 302` -> `https://long-mountain-279f.cloudflareaccess.com/cdn-cgi/access/login/f51838ad-tasktune-saas-staging.es2-feasibility.workers.dev` (`bytes=0`)
    - `GET https://9e477285-tasktune-saas-staging.es2-feasibility.workers.dev/api/health` -> `HTTP 302` -> `https://long-mountain-279f.cloudflareaccess.com/cdn-cgi/access/login/9e477285-tasktune-saas-staging.es2-feasibility.workers.dev` (`bytes=0`)
  - Worker-scoped policy confirmed from redirect `meta` payload: `worker_id = 15a2d343738346a08c947dbbc799e1d8`, `auth_status = "NONE"`, `service_token_status = false` (scoped to `tasktune-saas-staging`, not account-wide).
  - **Owner authenticated access:** Owner reported authenticating under the owner-only email policy and receiving `{"status":"Healthy"}` on `/api/health`. **Independent agent-side authenticated verification could NOT run** because `chrome_devtools` MCP is unavailable in this session and CLI intentionally holds no `CF_Authorization` cookie (options: staging-only Cloudflare Access Service Token scoped to this Worker app, or owner signing into a headed `agent-browser` window / refreshing during `wrangler tail`).
- **Pre-Deployment Preparation Verified (Read-Only):**
  - `npx.cmd wrangler deploy --dry-run --config workers/r4-2-gateway/wrangler.staging.toml`: **PASS** — `60` asset files from `tasktune-frontend/dist`, Total Upload `689.73 KiB` / gzip **`138.00 KiB`** (well below Cloudflare Workers Free `3 MiB` compressed cap); bindings resolved (`ABUSE_LIMITER_DO`, `DB -> tasktune-d1-eu-staging`, all 14 `[vars]`); zero production routes/domains.
  - Frontend `dist/` freshness: `dist/index.html` built `2026-12-30T15:06:06+02:00`, `newer_src_count = 0`.
  - Gate E local tooling ready: OWASP ZAP image cached (`ghcr.io/zaproxy/zaproxy:stable`, `d0fa70b1d435`, `3.49GB`); `agent-browser` CLI installed.
- **Gate C — D1 Migration `0020` (`APPLIED & VERIFIED` — `2026-12-30`):**
  - `wrangler d1 info tasktune-d1-eu-staging`: storage **`v3-prod`** (Time Travel supported), `running_in_region: "EEUR"`, `jurisdiction: "eu"`, `read_replication: disabled`.
  - Pre-0020 Time Travel bookmark captured immediately before execution: `00000020-00000000-00005151-d96b2f725ac4d90d114bc3f1cb8f9f73`.
  - Post-0020 bookmark: `00000020-00000006-00005151-a449b3987f236689d3c8a5c5d57abda4`.
  - Executed `7` queries in `14.56ms` (`size_after: 1089536`, `num_tables: 92`, `rows_read: 1193`, `rows_written: 9`).
  - Recovery path (primary full-DB rollback):
    `npx.cmd wrangler d1 time-travel restore tasktune-d1-eu-staging --bookmark 00000020-00000000-00005151-d96b2f725ac4d90d114bc3f1cb8f9f73 --config workers/r4-2-gateway/wrangler.staging.toml`
  - `wrangler d1 export DB --remote` limitation documented: fails with `D1 Export error: cannot export databases with virtual tables (like FTS5)` because `tasktune-d1-eu-staging` contains FTS5 virtual table `knowledge_chunks_fts`.
  - Protected local read-only schema + affected-table snapshot saved (gitignored under `.gitignore:57:backups/`, user-only NTFS ACL, `changed_db=False` on all 3 queries):
    - Path: `backups/staging-pre-0020-schema-snapshot-20261230.json` (`110457` bytes, `150` `sqlite_master` entries, `8` `platform_admins` columns, `2` `platform_admins` rows)
    - SHA-256: `f230eb2ce0aae5200098197e39947f09ba082f0e34230372641d1b364eb54246`
  - Post-migration verification: `platform_admins` has `13` columns (`id,email,display_name,role,mfa_enabled,is_active,created_at,updated_at,password_hash,password_algo,totp_secret_encrypted,recovery_codes_json,mfa_last_used_step`); `platform_admin_sessions` table and `idx_platform_admin_sessions_admin` index exist; existing `9001` & `9002` untouched (`pw_null=1, totp_null=1`).
  - Target migration: `workers/r4-2-gateway/migrations/0020_phase1_identity_platform_mfa.sql` (SHA-256 `6836657cc67f4c61b40171ef66894f11827ef06c00633e8cdb71f591c4ee2add`).
- **Staging Deployment (`2026-12-30T14:51:17.727Z`):**
  - Account verified: `776f0b633de4beac53f0148f457c14ec` (forbidden `3aad91176119269f60c7bde41c66045d` absent).
  - Pre-deploy legacy identity proof fix included (`93/93` gateway tests PASS, `63/63` scripts pytest PASS, D1 isolation/governance/free-template verifiers PASS).
  - Secret rotation version (`MFA_ENC_KEY`, Option D2): `7ff7f43a-7bbd-4de9-a8cc-611f8e6c6165` (`2026-12-30T14:50:27.090Z`).
  - Deployed Worker + `tasktune-frontend/dist` Version ID: **`aaa6b0af-599b-434b-a57a-b25724744e69`** (`2026-12-30T14:51:17.727Z`), URL `https://tasktune-saas-staging.es2-feasibility.workers.dev`, all 5 secret names present (`BYOK_MASTER_KEY`, `HMAC_KEYRING_JSON`, `JWT_SECRET`, `MFA_ENC_KEY`, `TURNSTILE_SECRET_KEY`).
  - Post-deploy anonymous Access blocking verified (5/5 `HTTP 302` to `long-mountain-279f.cloudflareaccess.com`): `/`, `/api/health`, `/api/projects`, `POST /api/auth/login`, and `https://aaa6b0af-tasktune-saas-staging.es2-feasibility.workers.dev/api/health`.

## Live Staging Acceptance Results (`2026-12-30`, Version `aaa6b0af-599b-434b-a57a-b25724744e69`)
- **Authenticated Access verified:** `GET /api/health` -> `200 OK` (`{"status":"Healthy",...}`) via owner-authenticated CDP session; `GET /api/runtime/capabilities` -> `200 OK` (`environment: "staging"`, `dataRegion: "eu"`, `emailProvider: "disabled"`, `billingProvider: "disabled"`, `turnstileMode: "enforce"`).
- **Live API / Security / MFA / Isolation / DO Rate Limit / Frozen Workspace / CPU suite:** **`47/47` passed, `0` failed** (`tasktune-frontend/test-results/staging-phase1-api-results.json`). See `docs/test-reports/phase-1.md` for full matrix.
- **Live Staging Playwright UI (EN desktop `1280x800` + AR RTL mobile `390x844`):** **`12/12` passed, `0` failed**, `0` pageerrors, `0` HTTP 5xx (`tasktune-frontend/test-results/staging-phase1-ui-results.json`, 8 screenshots under `tasktune-frontend/test-results/screenshots/staging-phase1/`).
- **Live Cloudflare Workers Free CPU telemetry (`wrangler tail`, `ZRH`, `67/67` events `outcome: "ok"`, `0` exceptions):**
  - `POST /api/auth/login` (PBKDF2-100k, `11` samples): `cpuTime` **min `27 ms`, p50 `30 ms`, max `39 ms`** (`wallTime` `339–480 ms`) — **all `11/11` returned `200 OK`**, but every login exceeds the documented Workers Free `10 ms` nominal CPU cap by `2.7×–3.9×`. **PBKDF2 parameters were NOT weakened**; sustained production traffic should budget for Workers Paid (`$5/mo`) or an external auth verifier.
  - `POST /api/tenant-export/download` (`2` samples): `cpuTime = 7 ms` (`2/2` `200 OK`).
  - `POST /api/auth/resend-verification`: `cpuTime = 1 ms` (`202`).
- **OWASP ZAP (`ghcr.io/zaproxy/zaproxy:stable`, `zap-baseline.py`):**
  - **Anonymous edge (`zap-anon.json`):** `FAIL-NEW: 0`, `WARN-NEW: 9`, `PASS: 59` (all 3 anonymous URLs returned `302 Found` to Cloudflare Access).
  - **Authenticated behind Access (`zap-auth.json`, temp `auth.prop` wiped in `finally`, `cookieLeakedBeforeScrub: false`):** **`FAIL-NEW: 0`**, `WARN-NEW: 6`, `PASS: 62` — **`0` Critical, `0` High**, `3` Medium CSP advisories (`10055`: missing fallback directive e.g. `form-action`, `img-src` wildcard `https:`, `style-src 'unsafe-inline'` in hash-protected `public/_headers`), `4` Low (`90004` COEP/COOP/CORP, `10035` HSTS on static assets served by `[assets]`), `3` Informational (`10109`, `10015`, `10049`).

## Remaining Blockers & Owner Actions
1. **No local or staging acceptance blockers remain** for Phase 0 (`0` open Critical/High findings).
2. **Capacity / Cost Decision (before real production traffic):** Live PBKDF2-100k login consumes `27–39 ms` CPU on Cloudflare Workers Free (`10 ms` nominal cap). Keep PBKDF2-100k strong; evaluate Workers Paid (`$5/mo`) or dedicated auth verifier before production launch.
3. **Header hardening backlog (Medium/Low ZAP findings, Phase 9/11):** Tighten `tasktune-frontend/public/_headers` (hash-protected template) for `form-action`, `img-src`, `style-src`, COEP/COOP/CORP, and static-asset HSTS.
4. **Long-term dependency tracking (non-blocking until 2027-05-31):** Migrate `langsmith`/`langgraph-sdk` off `meteorjson` before May 31, 2027.
