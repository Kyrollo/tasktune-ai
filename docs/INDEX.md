# TaskTune AI — Authoritative Documentation Index

**Single docs map.** Every document has one responsibility; historical records are clearly labelled `HISTORICAL — NOT CURRENT`.

## 1. Authoritative North Star & Active Trackers
| Role | Authoritative Path |
|---|---|
| **Master Product & Engineering Charter** | [docs/TASKTUNE_SAAS_MASTER_PRODUCT_ENGINEERING_CHARTER.md](TASKTUNE_SAAS_MASTER_PRODUCT_ENGINEERING_CHARTER.md) |
| **Canonical Execution Ledger** | [docs/engineering/EXECUTION-LEDGER.md](engineering/EXECUTION-LEDGER.md) |
| **Dependency-Aware Backlog (WBS)** | [docs/engineering/BACKLOG.md](engineering/BACKLOG.md) |
| **Decision Register (D1–D7 & Open)** | [docs/engineering/DECISION-REGISTER.md](engineering/DECISION-REGISTER.md) |
| **Risk Register** | [docs/engineering/RISK-REGISTER.md](engineering/RISK-REGISTER.md) |
| **Cost & Resource Inventory** | [docs/engineering/COST-INVENTORY.md](engineering/COST-INVENTORY.md) |
| **Tenant-Isolation Matrix (17 Families)** | [docs/engineering/TENANT-ISOLATION-MATRIX.md](engineering/TENANT-ISOLATION-MATRIX.md) |
| **Test Run Index** | [docs/engineering/TEST-RUN-INDEX.md](engineering/TEST-RUN-INDEX.md) |
| **Final Release Readiness Checklist** | [docs/engineering/READINESS-CHECKLIST.md](engineering/READINESS-CHECKLIST.md) |
| **Gated Staging Authorization Packet (Phase H)** | [docs/engineering/STAGING-AUTHORIZATION-PACKET.md](engineering/STAGING-AUTHORIZATION-PACKET.md) |
| **UI Route Audit (36 Routes)** | [docs/engineering/UI-AUDIT.csv](engineering/UI-AUDIT.csv) |

## 2. API Parity, RC Evidence & Cloudflare Discovery
- **235-Action API Parity Inventory:** [TASKTUNE-API-PARITY-MASTER-INVENTORY.csv](engineering/enterprise-scalability-plan/revision-4/cloudflare-migration/TASKTUNE-API-PARITY-MASTER-INVENTORY.csv)
- **Frozen RC Manifest (279 files):** [TASKTUNE-RC-SOURCE-MANIFEST.csv](engineering/enterprise-scalability-plan/revision-4/cloudflare-migration/TASKTUNE-RC-SOURCE-MANIFEST.csv)
- **RC Consistency Report:** [TASKTUNE-RC-FINAL-CONSISTENCY-REPORT.md](engineering/enterprise-scalability-plan/revision-4/cloudflare-migration/TASKTUNE-RC-FINAL-CONSISTENCY-REPORT.md)
- **CF-G1 Account Discovery:** [CF-G1-ACCOUNT-DISCOVERY.md](engineering/enterprise-scalability-plan/revision-4/cloudflare-migration/handoffs/CF-G1-ACCOUNT-DISCOVERY.md)
- **CF-G1 Final Readiness:** [CF-G1-FINAL-READINESS.md](engineering/enterprise-scalability-plan/revision-4/cloudflare-migration/handoffs/CF-G1-FINAL-READINESS.md)

## 3. Architecture Decision Records (Active)
- [ADR-002 — Standalone Git & Workspace Consolidation](engineering/DECISIONS/ADR-002-git-workspace-consolidation.md)
- [ADR-003 — Global Identity & Tenant Memberships (D2)](engineering/DECISIONS/ADR-003-global-identity-and-tenant-memberships.md)
- [ADR-004 — Password Hashing on Cloudflare Workers (`RSK-02`)](engineering/DECISIONS/ADR-004-password-hashing-workers.md)
- [Enterprise Scalability ADRs](engineering/enterprise-scalability-plan/ARCHITECTURE_DECISION_RECORDS.md)
- [Existing Decisions Directory](engineering/DECISIONS/)

## 4. Security, Operations, Commercial & Runtime Guides
- Security policies, STRIDE threat model & authorization matrices: [STRIDE-THREAT-MODEL-V1.md](security/STRIDE-THREAT-MODEL-V1.md), `docs/security/`
- Performance harness (staging-gated open-model k6): [scripts/perf/k6-saas-load.js](../scripts/perf/k6-saas-load.js)
- Operations & runbooks: `docs/operations/`
- Commercial & legal drafts (Track X2 — **DRAFT, requires qualified legal review**):
  - [PRIVACY-POLICY-DRAFT.md](commercial/PRIVACY-POLICY-DRAFT.md)
  - [TERMS-OF-SERVICE-DRAFT.md](commercial/TERMS-OF-SERVICE-DRAFT.md)
  - [DPA-SUBPROCESSORS-DRAFT.md](commercial/DPA-SUBPROCESSORS-DRAFT.md)
  - [DATA-RETENTION-DELETION-POLICY.md](commercial/DATA-RETENTION-DELETION-POLICY.md)
  - [BILLING-REFUND-POLICY-DRAFT.md](commercial/BILLING-REFUND-POLICY-DRAFT.md)
  - [SECURITY-DISCLOSURE-AND-INCIDENT-POLICY.md](commercial/SECURITY-DISCLOSURE-AND-INCIDENT-POLICY.md)
  - [DATA-RESIDENCY-ASSESSMENT.md](commercial/DATA-RESIDENCY-ASSESSMENT.md)
  - [COMMERCIAL-PRICING-OPTIONS-PACKET.md](commercial/COMMERCIAL-PRICING-OPTIONS-PACKET.md)
- CI/CD & Cloudflare templates (Track X3 — local config only, gated deploys):
  - [.github/workflows/ci-release-pipeline.yml](../.github/workflows/ci-release-pipeline.yml)
  - [workers/r4-2-gateway/wrangler.saas.template.toml](../workers/r4-2-gateway/wrangler.saas.template.toml)
- Project setup: [README.md](../README.md), [SETUP_GUIDE.md](../SETUP_GUIDE.md)
- Parity oracle (read-only reference): `tasktune-backend/` (`.NET 10` controllers, DTOs, authz policies, tests)

## 5. `HISTORICAL — NOT CURRENT` Archives
- `docs/archive/` — legacy product requirements & cloning/launch notes (retained for reference only).
- `docs/engineering/enterprise-scalability-plan/_revision-2-archive/` — verified by `scripts/verify_es_governance.py` (`archived_rev2_verified=13`).
- `docs/engineering/CONSOLIDATED-PLANNING-NOTES.md` — historical extract from removed root planning folders (`SAAS_ARCHITECTURE_PLAN*`, `TaskTune_Complete_Plans_and_MD_Files`).
- `docs/engineering/enterprise-scalability-plan/revision-4/continuation/EXECUTION_LEDGER.md` — historical RC-freeze ledger superseded going forward by `docs/engineering/EXECUTION-LEDGER.md`.
- `docs/engineering/PHASE-8-PRODUCTION-READINESS-PLAN.md`, `docs/engineering/artifacts/es-{0,1,2}/` — pre-CF-04 historical records.
