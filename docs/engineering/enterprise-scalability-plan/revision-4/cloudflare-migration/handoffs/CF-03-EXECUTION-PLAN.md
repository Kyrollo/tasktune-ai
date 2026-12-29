# TaskTune AI — CF-03 Execution Plan
## Core D1 Schema & Backend Domain Port

- **Stage:** CF-03
- **Starting checkpoint:** CF-01 PASS + CF-02 PASS
- **Mode:** Local-only implementation and verification
- **Canonical Cloudflare account (identity reference only):** `776f0b633de4beac53f0148f457c14ec`
- **Artifact source:** private `tasktune/tasktune-ai`
- **Approved source tree:** `e0cd72b58daec4859f8333bddc35e24795bc6b32`
- **Stage objective:** Establish a defensible D1 schema foundation and port the first core SaaS domain slices from the .NET reference API into the existing TypeScript R4 gateway, with real local D1 integration tests and controller-level parity evidence.

---

## 1. Why CF-03 exists

CF-02 found that the React/Vite frontend and R4 Worker gateway are directly compatible with Workers, but the .NET API and SQL Server data layer are not a configuration-only migration. The compatibility scan covered 259 `.cs`/`.sql` files and found SQL Server-specific constructs including `rowversion`, `UPDLOCK`, `HOLDLOCK`, `IDENTITY`, `DATETIME2`, `NVARCHAR`, `OUTPUT inserted`, `TOP`, `MERGE`, and EF Core `UseSqlServer` registrations.

CF-02 also established:

- 235 API actions across 44 controllers.
- Previous dispatch comparison: 49 matches, 169 unmatched, 11 authentication-blocked, 6 deferred. These counts must be regenerated and reconciled before relying on them.
- Known R4 backlog: task dependency graph, organization chart, progress mapping, stable dependency IDs, project visibility, profile visibility, and comment/subtask write races.
- D1 migrations 0001–0009 pass local checks; those existing files are frozen.
- Worker Binding transactions use `env.DB.batch([...])`; manual `BEGIN`/`COMMIT`/`ROLLBACK` statements are rejected through the D1 Worker Binding API.
- D1 batch executes statements in order in one SQLite transaction. An UPDATE matching zero rows does not itself fail the batch, so concurrency guards must check `changes`/CAS outcomes explicitly.

CF-03 converts these findings into source-backed schema mappings, additive migrations when needed, implementation slices, and test evidence.

## 2. Scope

### In scope

1. Re-establish the CF-01 source baseline in a new isolated local workspace.
2. Reconstruct the full SQL Server and D1 schema inventories.
3. Map all 22 SQL Server migration files and current D1 migrations 0001–0009, including tables, columns, constraints, indexes, defaults, triggers, and relationships where present.
4. Reconcile all 235 reflected API actions against the current Worker dispatch, including request/response DTOs, access rules, error paths, and side effects.
5. Build a D1-safe schema foundation for the first core SaaS domains.
6. Implement the initial core domain slices in the existing TypeScript R4 gateway:
   - Organization hierarchy / organization chart.
   - Departments and positions parity (verify prior 20 routes; do not duplicate).
   - Project visibility and tenant scoping.
   - Tasks, task dependency graph, stable dependency IDs, and progress mapping.
   - Comments and subtasks, including write-race and ownership checks.
   - Profile visibility / personal settings parity where these belong to the core domain.
7. Add only new, additive, locally tested D1 migration files if the schema mapping proves they are required.
8. Add real local D1 integration and API contract tests.
9. Produce a complete controller/action backlog mapped to future CF stages.

### Explicitly out of scope

- Real login, registration, refresh tokens, MFA, password reset, or password-hash algorithm changes. `R4-AUTH` remains blocked pending the owner's password-policy decision.
- Live AI provider calls, provider credentials, Vectorize creation, external email service calls, or AI quality claims.
- Redis replacement using deployed Durable Objects (reserved for a later stage; local design/test stubs only if useful).
- R2, Queue, Workflows, malware scanning, ClamAV, Containers, and production file migration.
- Remote D1, staging or production databases, Workers Builds, deployments, DNS, account/auth changes, secret writes, paid plan changes, or any billable resource creation.
- Full parity for every one of the 235 actions in one stage. CF-03 must complete its stated core slices and accurately assign every remaining action to the next stage/backlog. Never label the full API complete while actions remain unmatched.

## 3. Non-negotiable baseline and workspace rules

1. Read CF-01 and CF-02 reports, handoffs, matrix, database assessment, runtime placement, cost model, RAG analysis, AI adapter, and architecture decisions.
2. Use the CF-01 independently verified clone as the source. Expected source tree: `e0cd72b58daec4859f8333bddc35e24795bc6b32` (569 files).
3. Create a **new** workspace, e.g. `E:\TaskTune\backups\cf03-workspace-<timestamp>`. Do not modify the CF-01 verification clone, CF-02 workspace, original remediation checkout, or private recovery archive during implementation.
4. The CF-03 workspace must have **zero Git remotes**. Do not add a remote. Do not push, fetch, pull, or connect Workers Builds.
5. Verify the 569-file tree and source manifest before changes. Record Git status and checksums.
6. Freeze the 13 protected assets from CF-00/CF-01 and migrations 0001–0009. Hash before and after.
7. Keep the 26 Gitleaks findings and CF-01 source manifest unchanged. Never print credentials or inspect secret values.
8. Use a separate temporary D1 persistence directory for every local test run. Never reuse an unknown `.wrangler/state` directory.
9. Remove account credentials from the test process where possible: unset `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`; ensure no `--remote` or `dev --remote` flags are used.
10. Treat every database operation as unsafe unless its local target is positively identified. Use explicit `--local` and isolated `--persist-to` where supported. Do not run `cf d1 query` (remote API) or any command whose default target is remote.

## 4. Execution phases

### CF-03.0 — Baseline recovery and freeze

**Tasks**
- Locate CF-01 verification clone and CF-02 evidence.
- Verify source tree, 569 manifest entries, archive/manifest hashes, and protected checksums.
- Create new isolated workspace with zero remotes.
- Capture initial Git status and source inventory.

**Exit criteria**
- Source tree and manifest match exactly.
- Workspace isolated and has no remotes.
- No protected file drift.

### CF-03.1 — Database and API source-of-truth inventory

**Tasks**
- Enumerate the 22 SQL Server migrations; identify ordering, dependencies, and schema objects.
- Enumerate all 9 current D1 migration files across their actual directories and trace each Wrangler migration directory/binding.
- Inspect EF Core models, DbContext configuration, entity relationships, raw SQL, stored-procedure-like scripts, SQL Server triggers/jobs, outbox, and repository implementations.
- Regenerate the 235-action reflection inventory using the actual .NET test/tool. Compare each controller action with Worker routes.
- Record request DTO, response DTO, HTTP method/path, authorization metadata, tenant rules, validation, error behavior, side effects, and dependent tables.

**Deliverables**
- `CF-03-SQLSERVER-D1-SCHEMA-MAP.csv`
- `CF-03-API-PARITY-INVENTORY.csv`
- `CF-03-DOMAIN-RELATIONSHIP-MAP.md`
- `CF-03-SOURCE-OF-TRUTH-REPORT.md`

**Exit criteria**
- Every discovered SQL Server schema object is classified: `MATCHED`, `PARTIAL`, `MISSING`, `DEFERRED`, or `NOT_IN_SCOPE_WITH_REASON`.
- All 235 API actions are accounted for; no action is silently dropped.
- Migration path/binding topology is understood and documented.

### CF-03.2 — D1 schema design and migration strategy

**Tasks**
- Compare all relevant tables, columns, key types, defaults, checks, uniqueness constraints, FKs, cascades, indexes, and concurrency semantics.
- Map SQL Server types to SQLite/D1 deliberately:
  - `NVARCHAR` → `TEXT` plus DTO validation and `CHECK(length(...))` where required.
  - `DATETIME2` → canonical UTC ISO-8601 text; no mixed local offsets.
  - `UNIQUEIDENTIFIER` → canonical lowercase UUID text generated at the edge.
  - `IDENTITY` → suitable integer key or explicit stable IDs, based on existing contracts.
  - `rowversion` → explicit integer version + compare-and-swap update; preserve stale-write conflict behavior.
  - `UPDLOCK`/`HOLDLOCK`/`ROWLOCK` → atomic D1 batches and CAS guards; do not emulate row locks inaccurately.
  - `OUTPUT inserted` → `RETURNING` where supported and tested.
  - `TOP`, `DATEADD`, `MERGE`, `SCOPE_IDENTITY`, raw `FromSql` → individual SQLite/D1 rewrite with tests.
- Enforce tenant ownership with composite `(company_id, id)` keys/FKs where appropriate; all read/write paths must use fail-closed tenant context.
- Analyze indexes for actual query predicates, tenant filters, ordering and joins. Use `EXPLAIN QUERY PLAN` for representative hot queries.
- Decide a canonical migration directory/loader only after tracing the existing split `workers/api/migrations` and `workers/r4-2-gateway/migrations` structure. Do not rename or duplicate historical migrations.
- Keep migrations 0001–0009 byte-for-byte unchanged. Any required schema change must be a new additive migration numbered after 0009 in the correct canonical location.
- Do not translate all 22 SQL Server migrations mechanically. Produce a source-backed schema reconciliation and implement the tables needed by the core vertical slices first.

**Deliverables**
- `CF-03-D1-SCHEMA-DESIGN.md`
- `CF-03-MIGRATION-STRATEGY.md`
- Additive migration(s) only if proven necessary.

**Exit criteria**
- No edits to migrations 0001–0009.
- Fresh local D1 and upgrade fixture can be created reproducibly.
- Tenant relationships and concurrency semantics have testable design decisions.

### CF-03.3 — Core domain implementation slices

Implement in dependency order. Each slice must be independently tested and handed off.

**Slice A — Organization hierarchy**
- Organization chart/tree and parent-child constraints.
- Department and position contracts; reuse existing routes where parity is real.
- Active membership and tenant ownership.
- Cycle prevention and deterministic ordering.
- Role-specific visibility and error behavior.

**Slice B — Projects and visibility**
- Company/project ownership and membership.
- Project list/detail visibility by user, role, membership, and tenant state.
- No cross-tenant reads or writes.

**Slice C — Tasks and dependency graph**
- Stable task/dependency identifiers.
- Parent/child dependency rules and cycle prevention.
- Progress/state mapping to the .NET reference behavior.
- Atomic writes where multiple records must change together.
- Optimistic concurrency/version checks.

**Slice D — Comments and subtasks**
- Ownership and visibility checks.
- Child-write races and concurrent create/update tests.
- Correct cascade/restrict behavior and audit side effects.

**Slice E — Profile visibility and personal settings**
- Verify personal preferences are not sourced from tenant/company settings.
- Match privacy and authorization behavior.
- Reuse existing routes only after DTO and semantics match.

**Implementation rules**
- The .NET controller/service/DTO and tests are the behavior oracle. Do not invent contracts.
- Preserve HTTP methods, paths, DTO property names/types, status codes, nullability, validation rules, role overrides, side effects and audit expectations.
- Add regression tests for every action implemented.
- Do not add a route merely to change `unmatched` to `matched`.
- Do not introduce test-mode bypasses into production dispatch.
- Never weaken auth, tenant checks, ownership checks or rate limits.
- Authentication endpoints remain blocked; don't return fake success responses.

### CF-03.4 — Real local D1 integration verification

**Required test layers**
1. Migration tests against isolated local D1/Miniflare/workerd, not only generic SQLite.
2. Fresh-database apply from the actual migration directory.
3. Upgrade from a populated prior D1 schema with representative fixtures.
4. Repeated migration invocation and migration tracking integrity.
5. Interrupted/failed migration recovery where supported.
6. Foreign-key, unique, CHECK, cascade/restrict and tenant-key tests.
7. API request tests running the Worker/gateway against actual local D1 bindings.
8. Concurrency/CAS and stale-write tests.
9. Negative authorization, suspended membership, user/role and cross-tenant tests.
10. Contract parity tests against the .NET reference behavior.
11. Query plan and bounded-read checks for core hot paths.

Use Wrangler local D1 explicitly (inspect exact installed CLI help first):
- `wrangler dev` in local mode only.
- `wrangler d1 migrations apply <database-or-binding> --local --persist-to <isolated-temp-dir>` when supported by the installed version/config.
- `wrangler d1 execute <database> --local --persist-to <isolated-temp-dir> --file <fixture-or-query.sql>` when supported.

Do not run `--remote`, `wrangler dev --remote`, `cf d1 query`, `cf d1 raw` without `--local`, or any remote command. The Cloudflare `cf` CLI's D1 commands can target remote databases by default; do not infer local behavior from Wrangler defaults.

D1 `batch()` must not contain manual transaction-control statements. A zero-row UPDATE does not automatically fail the batch; test `meta.changes`/CAS outcomes and fail closed.

**Exit criteria**
- Every reported test has an exact command, exit code, environment and evidence path.
- Existing relevant tests are rerun.
- All new slice tests pass.
- No hidden skips or mocked tests described as real D1 integration.

### CF-03.5 — API parity reconciliation and remaining backlog

- Regenerate the route inventory after changes.
- Compare all 235 actions to actual Worker dispatch and tests.
- For every action record one status: `VERIFIED_PARITY`, `PARTIAL_PARITY`, `UNMATCHED`, `AUTH_BLOCKED`, `DEFERRED`, or `NOT_REQUIRED_WITH_EVIDENCE`.
- Parity requires contract + permission + tenant + business logic + error-path + persistence evidence.
- Map remaining actions to CF-04/CF-05/CF-06 or later CF-03 slices, with dependency and priority.
- Do not claim full 235-action parity unless all in-scope actions meet the evidence standard.

### CF-03.6 — Independent review and handoff

- Run complete relevant test suites.
- Independently review the diff and newly added migrations.
- Recompute the 13 protected hashes and all hashes for migrations 0001–0009.
- Verify CF-01 Artifacts repository and independent clone are unchanged (read-only local evidence only; do not write remotely).
- Check `git diff --check`, lint, type checks, and build for changed components.
- Document remaining decisions, defects and risks.
- Stop before CF-04.

## 5. Mandatory owner decision — Authentication

CF-02 measured local Node wall time for BCrypt cost 11 at approximately 107.7–124.5 ms and WebCrypto PBKDF2 100k at approximately 14.6–52.8 ms. This is not a Cloudflare CPU-limit benchmark. The owner must choose the password policy and migration/rehash strategy before auth cutover.

CF-03 must:
- Continue non-auth work.
- Document alternatives, threat model, CPU measurements and plan dependency.
- Avoid weakening password hashing or silently selecting a weaker setting.
- Leave login/register/refresh/MFA/password-reset actions `AUTH_BLOCKED` until the owner decision and implementation stage.

## 6. Cost and external-service guardrails

CF-03 spend target: `$0.00`.

- No Workers Paid upgrade.
- No Containers.
- No external AI calls or provider credits.
- No live email, payment or malware-scanning providers.
- No remote D1 or other Cloudflare resource creation.
- No R2, Vectorize, Queue, Workflow, or Durable Object resource creation.
- Use local bindings, fake providers, deterministic fixtures and local emulators only.
- If any tool proposes a paid service, stop that action and document the dependency; continue independent local work.

## 7. Stage acceptance and final status

CF-03 may be marked `PASS` only if:

1. Baseline and protected files are intact.
2. Complete SQL Server/D1 mapping is documented.
3. The first core domain slices A–E are implemented or explicitly marked not applicable with evidence and mapped to an approved later slice.
4. New additive migrations (if any) pass fresh and populated local upgrade tests.
5. API contract, tenant isolation, authorization, concurrency and error-path tests pass for every claimed parity action.
6. All 235 API actions are accounted for in an updated inventory.
7. Existing relevant Worker, Python migration and D1 tests pass.
8. No unresolved Critical defect is hidden; blockers are explicit.
9. CF-01 Artifact snapshot and remote repository were not modified.
10. The CF-03 handoff and ledger are complete.

If any required core slice remains incomplete, status must be `PARTIAL` or `BLOCKED`, not PASS. Do not proceed automatically to CF-04.

## 8. Required deliverables

- `CF-03-SQLSERVER-D1-SCHEMA-MAP.csv`
- `CF-03-API-PARITY-INVENTORY.csv`
- `CF-03-DOMAIN-RELATIONSHIP-MAP.md`
- `CF-03-SOURCE-OF-TRUTH-REPORT.md`
- `CF-03-D1-SCHEMA-DESIGN.md`
- `CF-03-MIGRATION-STRATEGY.md`
- `CF-03-IMPLEMENTATION-REPORT.md`
- `CF-03-TEST-REPORT.md`
- `CF-03-REMAINING-BACKLOG.md`
- `handoffs/CF-03-HANDOFF.md`
- Updated `EXECUTION_LEDGER.md`

Store working evidence privately. Do not publish raw logs containing local environment data or secrets.

## 9. Authoritative Cloudflare references

Verify current behavior against the official docs and the installed CLI version during execution:

- D1 local development: https://developers.cloudflare.com/d1/best-practices/local-development/
- D1 migrations: https://developers.cloudflare.com/d1/reference/migrations/
- D1 CLI commands: https://developers.cloudflare.com/d1/cli-commands/
- D1 Worker Binding API: https://developers.cloudflare.com/d1/worker-api/d1-database/
- D1 SQL statement and transaction restrictions: https://developers.cloudflare.com/d1/sql-api/sql-statements/
- D1 indexes and query planning: https://developers.cloudflare.com/d1/best-practices/use-indexes/

## 10. Final instruction

Start CF-03.0 now. Understand the exact source and behavior first. Implement small, reviewable vertical slices. Run real local D1 tests after each slice. Maintain a durable ledger and a formal stage handoff. Do not ask the owner to repeat known decisions. Do not perform any remote or paid operation.
