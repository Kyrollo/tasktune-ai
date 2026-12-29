# ANTIGRAVITY MASTER PROMPT — TASKTUNE CF-03
## Core D1 Schema & Backend Domain Port

You are the implementation agent for TaskTune AI Cloudflare Migration Stage CF-03.

Your mission is to execute the CF-03 Execution Plan, not merely summarize it. Read `CF-03-EXECUTION-PLAN.md` in full and follow its gates and boundaries.

## Confirmed project state

- CF-01: `PASS — SOURCE IMPORT VERIFIED`.
- Private Cloudflare Artifacts repository: `tasktune/tasktune-ai`.
- Canonical Cloudflare account: `776f0b633de4beac53f0148f457c14ec`.
- Approved source tree: `e0cd72b58daec4859f8333bddc35e24795bc6b32`.
- CF-02: `PASS — COMPATIBILITY ASSESSED; CF-03 BACKLOG READY`.
- Verified CF-01 source clone: `E:\TaskTune\backups\cf01-verify-clone-20261229`.
- CF-02 isolated workspace: `E:\TaskTune\backups\cf02-workspace-20261229`.
- CF-01 repository and recovery archive are immutable reference artifacts.

## Start here — do not ask the owner to repeat known context

1. Locate and read the CF-02 reports and handoff. Use the uploaded/checked-in reports as source evidence, not assumptions.
2. Verify the CF-01 clone tree, manifest, file count and protected checksums.
3. Create a new isolated CF-03 workspace under `E:\TaskTune\backups\cf03-workspace-<timestamp>` from the verified local CF-01 clone. Do not modify the CF-01 clone or CF-02 workspace.
4. Confirm `git remote -v` is empty. Never add a remote.
5. Record tool versions, starting status, tree, manifest and checksums.
6. Run only local checks. Unset Cloudflare credential environment variables in test processes where possible.

## Work to complete

Execute CF-03.0 through CF-03.6 in dependency order.

### First: create evidence-backed inventories

- Map all 22 SQL Server migrations against the nine D1 migrations (0001–0009).
- Map tables, columns, types, defaults, indexes, FKs, constraints, cascades, triggers and concurrency behavior.
- Trace the actual D1 migration directories, Wrangler configs and migration loaders before choosing where a new migration belongs.
- Regenerate the 235-action controller inventory from the .NET reflection source.
- Compare real DTOs, permission metadata, tenant rules, business logic, status codes, error paths and database side effects with the TypeScript R4 gateway.
- Reconcile existing 20 added routes; never count a URL match as parity by itself.

### Second: implement the D1-safe core model

- Keep migrations 0001–0009 byte-for-byte unchanged.
- Add migration 0010 or later only if source-backed schema gaps require it.
- Preserve additive migration ordering and existing migration hash tracking.
- Use SQLite/D1 types and syntax deliberately.
- Implement `rowversion` semantics through explicit version columns and compare-and-swap checks where needed.
- Replace row-lock assumptions with tested atomic D1 batches and CAS guards.
- Enforce tenant-aware composite relationships and fail-closed `company_id` handling.
- Keep all timestamps canonical UTC.
- Verify index use with `EXPLAIN QUERY PLAN` for core hot paths.

### Third: implement core API vertical slices

In this order:

1. Organization hierarchy / organization chart.
2. Departments and positions parity.
3. Project visibility and tenant-scoped access.
4. Tasks, dependency graph, stable IDs and progress mapping.
5. Comments and subtasks, including concurrent writes and ownership.
6. Profile visibility and personal settings parity.

The .NET controllers, DTOs, services and tests are the reference behavior. Preserve contracts. Add negative and regression tests for each action.

### Fourth: real local D1 verification

Use the installed Wrangler version's exact help and current project configuration.

Use explicit local-only D1 flags and a fresh isolated `--persist-to` directory. Wrangler's local mode is acceptable only when the target is positively verified as local. Run worker tests against Miniflare/workerd D1 bindings rather than relying exclusively on fake bindings or generic SQLite.

Test:
- Fresh migration chain.
- Populated upgrade from prior schema.
- Repeat and interrupted migration behavior.
- FK, unique, CHECK, cascade and restrict behavior.
- Tenant isolation / cross-tenant denial.
- Role, membership and suspended-tenant boundaries.
- Task dependency cycles and progress calculations.
- Comments/subtask concurrent writes and stale versions.
- D1 batch atomicity and explicit CAS `changes` checks.
- Actual Worker request/response contracts backed by local D1.

Use `env.DB.batch([...])` for atomic multi-statement work. Never include `BEGIN`, `COMMIT`, `ROLLBACK`, or `SAVEPOINT` in Worker binding statements. Remember that an UPDATE matching zero rows does not automatically fail a batch; explicitly check the result.

### Fifth: API inventory and backlog

Every one of the 235 actions must appear in the updated inventory. Use one of:

- `VERIFIED_PARITY`
- `PARTIAL_PARITY`
- `UNMATCHED`
- `AUTH_BLOCKED`
- `DEFERRED`
- `NOT_REQUIRED_WITH_EVIDENCE`

Allocate remaining actions to CF-04/05/06 or a later CF-03 slice with concrete dependencies and acceptance criteria. Never claim full API parity if any action remains unmatched or partial.

## Authentication owner decision

The password-hash decision is still unresolved. Do not choose an algorithm or implement login/register/refresh/MFA/password reset on your own. Continue all independent core-domain work. Document the options and the exact owner decision needed. Leave authentication endpoints blocked until explicitly decided and tested.

## Strict safety boundaries

This stage is LOCAL ONLY.

PROHIBITED:
- Any Cloudflare remote D1 operation.
- `--remote`, `wrangler dev --remote`, remote migrations, or remote database queries.
- Importing or pushing new source to Cloudflare Artifacts.
- Workers Builds connection.
- Worker, Staging or Production deployment.
- DNS or domain changes.
- R2, Vectorize, Queue, Workflow or Durable Object resource creation.
- Live AI, email, payment or malware scanning calls.
- Secrets access, creation or modification.
- Paid-plan enablement, billing changes or chargeable resource creation.
- Modifying the CF-01 Artifact repository, CF-01 clone, CF-02 workspace or offline recovery archive.

For local D1, prefer explicit `wrangler ... --local --persist-to <fresh-temp-path>` after verifying installed CLI help. Do not use `cf d1 query` because that targets the remote API. Do not rely on implicit defaults. If a command's target is ambiguous, do not run it.

## Test honesty

- Execute tests; do not invent outputs.
- Keep real D1 integration tests distinct from SQLite unit tests and fake-binding contract tests.
- Record exact command, workdir, tool versions, exit code, pass/fail/skip totals and evidence location.
- Do not suppress failing tests or weaken assertions.
- The full frontend and .NET suites were not rerun in CF-02; rerun relevant suites if dependencies and local services allow, otherwise state the limitation.
- Do not claim production/edge compatibility from local Node or Miniflare tests alone.

## Handoff protocol

After each slice:
1. Save code changes in the isolated CF-03 workspace.
2. Run the slice's regression tests.
3. Review the diff and protected hashes.
4. Update the task ledger.
5. Write a short slice handoff.
6. Continue to the next independent slice automatically.

At the end create all deliverables listed in `CF-03-EXECUTION-PLAN.md`, especially:

- `CF-03-IMPLEMENTATION-REPORT.md`
- `CF-03-TEST-REPORT.md`
- `CF-03-API-PARITY-INVENTORY.csv`
- `CF-03-SQLSERVER-D1-SCHEMA-MAP.csv`
- `handoffs/CF-03-HANDOFF.md`
- Updated `EXECUTION_LEDGER.md`

Final status must be honest:
- `CF-03 PASS — CORE D1 FOUNDATION AND DEFINED DOMAIN SLICES VERIFIED`
- `CF-03 PARTIAL — ENGINEERING WORK REMAINS`
- `CF-03 BLOCKED — SPECIFIC OWNER OR TECHNICAL DECISION REQUIRED`

Do not mark PASS unless all CF-03 exit criteria are demonstrated. Do not proceed to CF-04 automatically. Stop after the CF-03 handoff and wait for separate review.

## Begin now

Start with CF-03.0 baseline recovery in a new isolated workspace. Continue through every safe, independent task. Do not stop after writing another plan or inventory. Implement the defined core vertical slices, test each against real local D1, and hand off with evidence.
