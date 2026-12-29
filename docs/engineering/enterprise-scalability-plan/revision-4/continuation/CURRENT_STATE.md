# R4-6.5.11 • Local continuation

**PARTIALLY COMPLETE — ENGINEERING WORK REMAINS.** No approval to ship. The source snapshot is a dirty working tree, not a GitHub release. Start with [the ledger](EXECUTION_LEDGER.md), [coverage](routes.csv) and [the plan](EXECUTION_PLAN.md).

## Architecture and contracts

The React/Vite SPA uses the Axios client in tasktune-frontend/src/services/api.js. Explicit VITE_API_BASE_URL and VITE_API_URL override the production same-origin /api default. The development default remains loopback port 5000. The Worker asset configuration routes /api/* to src/index.mjs and other URLs to the SPA. Build the frontend before bundling assets. The browser checks run against Vite preview, not Cloudflare.

The R4 gateway authenticates signed claims, binds supplied sessions to company and user, checks membership on D1 domain routes, applies the local limiter and optionally counts daily requests. Only the diagnostic role route bypasses the D1 membership lookup. Login and registration remain blocked. Session, limiter and replay state are process-local. The agent dispatch path permits dry runs and blocks live gateway invocations pending atomic AI reservation and settlement. Agent 1 uses the R4 benchmark implementation. Agents 2–5 use the gateway ports. The earlier workers/api RAG engine and its datasets remain independently tested. End-to-end RAG parity in this gateway is unverified.

The .NET API, tenant-filtered SQL Server model, Python services, outbox and background jobs remain the reference implementation. No production data transfer, migration application or worker replacement took place. Read routes.csv as a comparison of reflected methods and paths with reviewed dispatch cases. A route match does not establish matching payloads, authorization, business logic or browser behavior.

## Data integrity

Apply only to fresh local fixtures. Ordered files 0001–0004 live in workers/api/migrations. Files 0005–0009 live in workers/r4-2-gateway/migrations. The first four write tracking labels. The rehearsal runner records hashes for 0005 onward in the same transaction as each migration. No remote runner is supplied. Do not replay raw 0005 or 0006. Untracked existing D1 schemas require reconciliation before migration. Rollback during testing discards isolated state after checking preservation of prior schema and rows.

0006 supplies role_code and is_active, departments, positions, assignments, bugs and notifications. 0007 supplies one UTC request counter per company. Quota enforcement requires ENFORCE_DAILY_QUOTA=true and migration 0007. 0008 stores verified creator IDs alongside task creation in a batch. Existing tasks have no inferred creator. Reconcile those from authoritative source data before cutover. 0009 separates personal preferences from the company settings table. No existing SQL was rewritten.

The SQLite pytest runner alone checks migration registration, interrupted upgrades and rollback. Miniflare applies raw batches once to a fresh in-memory database. Its pass demonstrates local runtime compatibility only. The entry point creates the gateway without test dependencies. All gateway dispatch modes reject live AI requests. Eleven blocked authentication actions return 503, including the nine session, MFA and refresh actions formerly returning 404.

## Open release risks

- R4-AUTH (critical blocker). Owner password policy unresolved. Real login, refresh, MFA, persistent session revocation and distributed replay checks remain unavailable. Local fixtures use ephemeral signed credentials. No release until these workflows pass full browser and lifecycle tests.
- R4-COVERAGE (high). 169 controller actions have no route match. Eleven authentication actions are blocked and six free-tier actions return 501. Reconcile every remaining action with its reference controller and access rules. Add role, tenant, success and failure tests before changing coverage.
- R4-PARITY (high). Confirm effective role overrides, task DTOs, project visibility, comment and subtask write races, monthly usage filters, audit guarantees and tenant quotas against .NET. Validate owner/legacy role mapping before data transfer. User settings must never read tenant settings as personal defaults.
- R4-AI (high). No live provider calls. Reconcile quota reserve, settle and refund, provider and BYOK parity, retrieval integration and cross-language failures without changing frozen assets.
- R4-OPS (high). Verify CI, complete security review, address Python advisories, and rerun Redis, Qdrant and ClamAV tests on disposable services. Multi-replica load, remote D1 restore, live quota and free-tier cost evidence remain open.
- R4-RELEASE. Require owner approval for remote verification, GitHub settings changes, push and go-live separately. Production readiness remains blocked even if all local checks pass.
