# Centralized Deployment and Release Strategy

**Status:** PLANNING ONLY · Parent: [Master Plan](TASKTUNE_ENTERPRISE_SCALABILITY_MASTER_PLAN.md)

## 1. Goal

One maintained codebase → one build → one controlled pipeline → every tenant gets the same release. No per-company deployments, forks or manual updates. Differences between tenants are **data** (plan, flags, settings), never code (see [isolation doc §1](MULTI_TENANT_ISOLATION_ARCHITECTURE.md)). Silo-tier tenants run **the same image and the same migration scripts**, rolled out in their own ring.

## 2. Current state [Repo]

Four CI workflows (quality, e2e, dependency-scan, license-policy) run on PR/push; **no** image build/publish, **no** deploy job, **no** migration job, `docker-compose.prod.yml` builds images locally, migrations are idempotent numbered scripts with a registry and rehearsal tests, `.env.production.example` is untracked. Branch protection exists on `main` (**Phase 8.2 — not authorized / not started** — will re-verify required approvals; `PHASE-8-PRODUCTION-READINESS-PLAN.md` notes a mismatch of 0 required approvals vs `AGENTS.md`). **Phase 8.1** has scoped local verification passed with owner review pending; **Phases 8.2–8.13 are not authorized / not started**. Any GitHub ruleset/environment change, cloud provisioning, credential creation, or push requires **explicit owner approval**.

## 3. Target pipeline

```mermaid
flowchart LR
  PR[PR] --> CI[CI: build, unit, integration SQL/Redis/Qdrant,<br/>tenant-isolation suite, SAST, SCA, license, SBOM]
  CI --> IMG[Build once: sign + push image by digest]
  IMG --> STG[Deploy to staging: migrate expand step]
  STG --> E2E[E2E + perf smoke + isolation canary]
  E2E --> APPROVE{Release approval}
  APPROVE --> RING0[Ring 0: internal tenant]
  RING0 --> CAN[Canary 1-5 percent traffic]
  CAN --> GATE{SLI gate: errors, p95, isolation canary, DB}
  GATE -->|pass| ROLL[Progressive rollout to 100 percent]
  GATE -->|fail| RB[Automatic rollback]
  ROLL --> SILO[Silo ring: dedicated tenants]
  ROLL --> BAKE[Bake period] --> CONTRACT[Later release: contract step]
```

Rules: build **once**, promote the identical digest through environments; images referenced by digest; provenance/attestation + SBOM stored (SBOM generation scripts already exist **[Repo]**); no mutable `latest`.

## 4. Release train and versions

- **Trunk-based** with short-lived branches; `main` always releasable; release = Git tag `vYYYY.MM.PATCH`. Hotfix path: branch from the tag, same pipeline, same gates (shortened soak).
- API contract versioning: additive changes only within a major; breaking changes behind `/v2` with a deprecation window. The SPA and API deploy independently, so the API must support **N-1 SPA** and the SPA must tolerate **N+1 API** (version header + feature capability endpoint). Agents and API are compatible within N-1 (contract tests on the envelope/payload schema).
- A `/api/version` endpoint reports build SHA, schema version, min-supported client.

## 5. Database migrations (ADR-009) [AEKB E6]

1. **Expand-and-contract** only: expand (additive: nullable column/new table/new index online-capable) → app writes both/reads new-or-old → backfill (batched, tenant-chunked, throttled) → switch → **contract in a later release** after a bake period (days). Every migration must be compatible with the **previous** app version (N-1) so rolling and rollback are safe.
2. Migrations run as a **separate pipeline step** before the app rollout, by `tasktune_migrator`, never by app start-up; idempotent scripts + `dbo.SchemaMigrations` (existing) with checksum; advisory lock to serialise runners.
3. Pre-flight on a restored copy of production (existing preflight/rehearsal tests extended) with timing and lock analysis; destructive changes require owner approval (policy: "destructive migrations" in approval boundaries).
4. Large-table changes use online/resumable operations where the edition supports them **[Gap]**, else maintenance-safe batching.
5. For silo tenants: migration orchestrator fans out per database with the same script set; a tenant that fails migration is held back in the previous version **only if** N-1 compatibility guarantees allow; otherwise the release is blocked.
6. RLS/security-policy changes and `CompanyId` constraints follow the same discipline and are verified by the isolation suite post-migration.

## 6. Zero-downtime rollout

| Mechanism | Use | Evidence [AEKB E6, E10] |
|---|---|---|
| **Rolling** (default) | API/workers/agents with min 2 instances, max-surge 1, max-unavailable 0, readiness-gated | canary/rolling and connection draining guidance |
| **Canary** | every production release: 1 → 5 → 25 → 100 % with automated SLI gates (error rate, p95, DB wait, **isolation canary**, queue age) | "canary with automated SLI-gated promotion is the strongest default" |
| **Blue/green** | for risky releases or major dependency upgrades (runtime/ORM) — doubles capacity briefly | cost accepted for specific releases |
| **Feature flags** | decouple deploy from release; per-tenant/per-plan/percentage; kill switches for AI, uploads, new modules | "rollback-by-flag-flip is O(seconds)" |
| **Graceful shutdown** | on SIGTERM: fail readiness first, stop accepting, drain in-flight (timeout bound), stop workers after current lease/ack; `HostOptions.ShutdownTimeout` and orchestrator grace period aligned; preStop delay for LB propagation | [AEKB E10: endpoint removal and SIGTERM race] |
| **Backward-compatible clients** | N-1/N+1 rules above | |

Zero-downtime objective (**proposal**): 0 user-visible failed requests attributable to a rollout beyond the error budget, proven by S14 (deploy under load) before launch. Not a promise of "zero errors".

## 7. Feature flags, plans and tenant configuration

- Three layers, evaluated in order: **platform kill switch → plan entitlement → tenant override → user/role**. Existing `SubscriptionPlanFeatures` / entitlement service is the source of truth for plan features **[Repo]**; add a small flag service (library or OSS such as OpenFeature-compatible store) only for rollout flags (percentage, ring) — owner decision D-11 (build vs buy).
- Flags have an owner and an expiry date; stale-flag report in CI; every flag path has a test with flag on **and** off; tenant-override schema is validated so one tenant's value cannot put the system in an unsupported state.
- Optional enterprise features ship dark, enabled by entitlement; no `if (companyId == X)` anywhere (lint rule).
- Config changes (limits, quotas) are versioned, audited and can be rolled back; defaults live in code, overrides in data.

## 8. Rollback

| Layer | Rollback | Time (target, to be measured) |
|---|---|---|
| Flag | flip | seconds |
| Traffic (canary/blue-green) | shift back to previous digest | ≤ minutes |
| App version | redeploy previous digest (N-1 schema compat guarantees it works) | minutes |
| Schema (expand) | leave in place (additive); contract steps are separate releases and require a restore-tested backup | n/a |
| Data backfill | idempotent, resumable, reversible; keep source column until contract | |
| Catastrophic | restore procedure from DR plan | RTO |

## 9. Environment and config management

Environments: dev, CI ephemeral, staging (prod-like), perf, production (pool), production silo ring. IaC for everything (tool choice D-02/D-12); secrets in a secret manager (not `.env`), mounted as files (`AddKeyPerFile` exists **[Repo]**, compose does not yet mount secrets); `.env.production.example` becomes a tracked template without secrets (Phase 8.3); drift detection.

## 10. Governance

Required checks on `main`: build/test, **tenant-isolation suite**, SCA/license, secret scan, route-authorization coverage, migration lint (expand-contract rules), SonarQube quality gate (if adopted), plus ≥ 1 review. Release approvals recorded. Change calendar and freeze rules. Post-deploy verification checklist automated.

## 11. Acceptance (ES-10)

Two consecutive releases deployed by pipeline only; canary auto-halted on an injected regression; rollback executed under load with evidence; one expand→contract migration cycle completed; S14 passes; silo ring (if built) updated by the same pipeline; no manual per-tenant steps in the runbook.
