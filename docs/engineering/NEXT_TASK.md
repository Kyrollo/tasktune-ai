# Remaining Work — TaskTune Production Remediation

**Evidence date:** 2026-11-30 (UTC+02:00)  
**Branch:** `feat/production-remediation`  
**Base SHA:** `8dcf1be8c6c7a68df04eed0a052c3711a92e3d1f`  
**Release verdict:** **NO-GO**. This document is a navigation summary; the checkbox-level register is [IMPLEMENTATION_BACKLOG.md](IMPLEMENTATION_BACKLOG.md).

## Local work still in progress

1. Complete the source security review and changed-file diff review. Coverage is partial: full-source scan `fbb44474-5bc2-4db5-a913-12c5cd9126e8` closed 8/489 inventory rows; prior diff scan `d770a15f-215a-4927-a894-81ef83e68191` closed 22/75 changed-file rows. Scan `e9a1ade7-1086-4079-bcd5-b4f9b37fac70` reviewed 8/83 rows on an older digest and is stale. Fresh scan `9c2c0371-5462-479b-8291-8a1161350b6b` contains 83 files including the body-read deadline fix; semantic review is pending. Review all items and record findings/deferred proof gaps.
2. Finish the route/role/tenant/resource/field authorization matrix and trace EF filter bypasses, raw SQL, workers, webhooks, exports, files, caches, search/vector retrieval, and agent context. Add SQL adversarial tests for verified gaps; measure SQL authorization-check cost only in approved isolated load testing.
3. Obtain database-owner review and run the migration/restore rehearsal against the intended SQL Server 2022 image. Local fresh install, upgrade from `010`, synthetic tenant/session invariants, migration `022` failure recovery, checksum verification, and restore of tenant rows now pass; the focused local duration was 1,122 ms. Keep combined/off-host restore, RTO/RPO, and infrastructure restore in their operational gates.
4. Complete the operational synthetic key backup/restore/rotation recovery drill and secret storage/access review. Backend regression proves synthetic re-encryption under the new active key (205/205). Obtain credential-owner provenance review for the historical JWT signing-key match and test fixtures. Real credential rotation and token invalidation stay approval-gated.
5. Close local product assurance gaps: full AI quota lifecycle inventory and failure semantics; all five agents’ caller/scope/grounding/timeout/token evidence; HR/payroll arithmetic and owner review; private file/RAG ACL, malicious-file and deletion lifecycle checks; license compatibility and workflow permission/fork review; expanded browser E2E with synthetic services.

## Waiting for owner decisions or isolated environments

- Repository owner: inspect and approve `main` branch protections, then supply final PR/check evidence. No GitHub settings were changed.
- Business/legal owner: seller country, legal entity, currencies/tax treatment, processor eligibility, and payroll exclusions. Keep billing provider-neutral and payroll country-neutral until decided.
- Integration owners: approved sandbox credentials for a selected processor/provider; approved synthetic-recipient email canary and delivery owner. No live payment/email activity occurred.
- Operations owner: staging host/domain, orchestrator and service topology, trusted proxies, secret manager, alert/on-call ownership, rollback process, backup destination, recovery roles, and approved RTO/RPO.
- Security/operations owners: isolated staging window and explicit target approval for load testing, ZAP, provider connectivity, and combined restore. Retain reports and artifacts.
- Credential owner: determine whether historical secret matches were ever deployed; authorize any required rotation and dependent token/session invalidation.
- Named engineering, security, operations, product, and business/compliance reviewers: assign residual-risk owners and dates, review evidence, and sign readiness.

## Verified in this worktree

- Python 3.12: `compileall` passed; 47 tests passed with four deprecation warnings.
- .NET Release tests: 205 passed with disposable SQL databases and temporary loopback Redis; refreshed full TRX retained in `artifacts/`.
- Frontend lint, 19 Vitest tests, production build, and two browser smoke checks passed (see [RELEASE_EVIDENCE.md](RELEASE_EVIDENCE.md)).
- Migration `022` rerun/failure recovery and database-only checksummed backup/restore passed in disposable databases. The existing `TaskTuneAIDatabase` was not written.
- Agent and API provider egress fixes cover DNS pinning, cookie-state isolation, Python well-known NAT64 rejection, and .NET Teredo/6to4 rejection; live provider/staging behavior remains unverified.

## Safety boundaries

Do not write to the existing `TaskTuneAIDatabase`. Do not push, merge, change GitHub settings, deploy, send email, charge payments, use production data, or rotate real credentials without the separately required approval. Commercial readiness is not complete until every applicable backlog gate has current evidence and named sign-off.
