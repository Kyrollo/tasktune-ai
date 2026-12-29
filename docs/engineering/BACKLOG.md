# TaskTune AI — Master Dependency-Aware Backlog (WBS)

| Phase / Track | Status | Scope Summary | Dependencies | Approval Gate |
|---|---|---|---|---|
| **Phase 0** | `DONE` | Consolidate workspace, standalone Git, `TaskTune-LATEST` backup, restore test, prune 32 paths | — | Pass 2 approved & executed |
| **Phase A** | `DONE` | `feat/saas-v1`, RC tag, trackers, `docs/INDEX.md`, CF-G1 reconciliation, baseline inventory (`481ef69`) | Phase 0 | Local |
| **Phase B** | `DONE` | Close all 23 `PARTIAL_PARITY` items (`7c2dcc5`, `verify_api_parity_inventory.py` PASS: `136/0`) | Phase A | Local |
| **Track X1** | `DONE` | Identity ADR (`ADR-003`), global identities + `tenant_memberships` + workspace switching, `TenantContext` + `PlatformContext`, 100-req A/B interleaving test | Phase A | Local (D2 approved) |
| **Track X2** | `DONE_DRAFT` | 8 legal/privacy/commercial drafts in `docs/commercial/` (`DRAFT — REQUIRES QUALIFIED LEGAL REVIEW`) | Phase A | Legal review before launch |
| **Track X3** | `DONE_LOCAL` | Consolidated GH Actions pipeline (`ci-release-pipeline.yml`, SHA-pinned, manual gated deploys) + `wrangler.saas.template.toml` | Phase A, B | Local config only (no push) |
| **Phase C** | `DONE` | Control plane (19 actions): migration `0014`, 9-state lifecycle matrix, idempotent provisioning (`d4d839e`, `155/0` parity) | X1, B | Local |
| **Phase D** | `DONE_LOCAL` | Entitlement engine, partitioned meters (`0015`), 200-parallel race test, Stripe test-mode adapter & 9 billing routes (`8b97614`) | Phase C | Live Stripe gated for Phase H |
| **Phase E** | `DONE_LOCAL` | Attachments/R2/MIME/EICAR/signed callback, 3 AI routes + delimiters + circuit breaker, signed queues/DLQ, email bounce/timeout, RAG D1 ACL + EN/AR fixture (`d190ed4`) | Phase D | Real vendor creds/spend gated |
| **Phase F** | `DONE_LOCAL` | `UI-AUDIT.csv` (36 routes), honest v1 nav, workspace switcher, `AcceptInvitation`, `EntitlementBanner`, DTO alignment, 5 real E2E/MFA fixes, Vitest `26/26`, Playwright `30/30` (`10/10` RC + `20/20` J1–J20) | Phase B, C, D, E | Local (minor 390px header wrap + O10 Arabic copy review open) |
| **Phase G** | `DONE_LOCAL` | `ADR-004`, `observability.mjs` (headers/`traceparent`/redaction), 17-family isolation + fuzz suite, SQLite backup/restore drill + §8.8 fault injection, `STRIDE-THREAT-MODEL-V1.md`, `k6-saas-load.js`, supply-chain/SBOM/npm-audit/secret scans (`wave5-suite.json`: `82/82` Workers, `45/45` lint, `30/30` E2E) | Phase F | Local first; real CPU/load/DAST in H |
| **Phase H** | `GATED — PACKET READY` | Cloudflare staging deploy & acceptance on `776f0b633de4beac53f0148f457c14ec` ([STAGING-AUTHORIZATION-PACKET.md](STAGING-AUTHORIZATION-PACKET.md)) | Phase G | **🛑 Owner approval + `O1`/`O2`/`O4`** |
| **Phase I** | `GATED` | Real SQL Server → D1 production data migration rehearsal & cutover (if required) | Phase H | **🛑 Owner approval + DB access** |
| **Phase J** | `GATED` | Production launch (same SHA artifact, canary, smoke, rollback) | Phase I / H | **🛑 Explicit go-live approval** |
| **Phase K** | `PLANNED` | Operations: scheduled scans, weekly isolation tests, billing reconciliation, backup drills, capacity/cost reviews | Phase J | Post-launch |

## Explicitly Deferred Product Scope (Retained Visible)
- **v1.1 — Evaluations (5 actions, D3):** `POST /api/evaluations`, `GET /api/evaluations/{id}`, `GET /api/evaluations/my`, `GET /api/evaluations/task/{taskid}`, `GET /api/evaluations/user/{userid}`.
- **Post-MVP Excluded HR (59 actions, `NOT_APPLICABLE_WITH_EVIDENCE`):** Attendance (8), HRWorkforce (22), Leave (15), Payroll (7), WorkShifts (7). See `CONSOLIDATED-PLANNING-NOTES.md` §2 for vertical-slice roadmap (`HR-1`–`HR-6`).
