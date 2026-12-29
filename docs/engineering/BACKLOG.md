# TaskTune AI — Master Dependency-Aware Backlog (WBS)

| Phase / Track | Status | Scope Summary | Dependencies | Approval Gate |
|---|---|---|---|---|
| **Phase 0** | `DONE` | Consolidate workspace, standalone Git, `TaskTune-LATEST` backup, restore test, prune 32 paths | — | Pass 2 approved & executed |
| **Phase A** | `IN_PROGRESS` | `feat/saas-v1`, RC tag, trackers, `docs/INDEX.md`, CF-G1 reconciliation, baseline inventory | Phase 0 | Local |
| **Phase B** | `NEXT` | Close all 23 `PARTIAL_PARITY` items (GET `/api/health`, `ReportingLines` `.NET` paths, `GetPosition` test guard, 22 direct positive+negative HTTP tests, parity verifier CI script) | Phase A | Local |
| **Track X1** | `PLANNED` | Identity ADR (D2: global identities + `tenant_memberships` + workspace switching), typed `TenantContext` + `PlatformContext`, governance checks | Phase A | Local (D2 approved) |
| **Track X2** | `PLANNED` | Legal/privacy/commercial drafts (ToS, Privacy, DPA, retention, refund, residency, incident workflow) + D5 profile options | Phase A | Legal review before launch |
| **Track X3** | `PLANNED` | Single CI/CD pipeline (GH Actions implementing Charter §10.2 stages 1–12; parity check, isolation suite, build-once-promote) | Phase A, B | Local config only (no push) |
| **Phase C** | `PLANNED` | Control plane (19 actions): migrations `0014+`, tenant lifecycle state machine, idempotent provisioning, Platform Tenants (7), Onboarding (4), Plans (2), Subscriptions (2), Entitlements (1), Export (2), Platform Audit (1), invitations/membership | X1, B | Local |
| **Phase D** | `PLANNED` | Plans, configurable `minimal`/`default`/`max` profiles (D5), atomic quota engine, Stripe test-mode billing adapter (D4), signed webhook idempotency/ordering, cost model | Phase C | Live Stripe needs separate approval |
| **Phase E** | `PLANNED` | Provider ports & deterministic local adapters (D6): R2 + malware scan quarantine, Queues/Workflows + DLQ, Email outbox, Live AI routes + circuit breaker, Vectorize RAG ACL re-check + EN↔AR eval harness, signed agent context | Phase D | Real vendor creds/spend gated |
| **Phase F** | `PLANNED` | Complete `UI-AUDIT.csv`, design system tokens/primitives, onboarding, workspace switcher, platform console, tenant admin/billing/security/export, AI/BYOK/KB/attachments UI, EN/AR + RTL/LTR, Playwright journeys J1–J20, axe + screenshots | Phase B, C, D, E | Local (Arabic review by owner) |
| **Phase G** | `PLANNED` | Password hashing ADR & auth hardening, all 17 tenant-isolation test families, headers/CSP/CORS/CSRF/fuzz, supply-chain scans, structured telemetry + redaction tests, k6 open-model perf scripts, fault injection + backup/restore drills, STRIDE | Phase F | Local first; real CPU/perf in H |
| **Phase H** | `GATED` | Cloudflare staging deploy & acceptance on `776f0b633de4beac53f0148f457c14ec` (account, domain, budget, workers CPU benchmark, real sandboxes, load/soak/DR) | Phase G | **🛑 Owner approval + budget** |
| **Phase I** | `GATED` | Real SQL Server → D1 production data migration rehearsal & cutover (if required) | Phase H | **🛑 Owner approval + DB access** |
| **Phase J** | `GATED` | Production launch (same SHA artifact, canary, smoke, rollback) | Phase I / H | **🛑 Explicit go-live approval** |
| **Phase K** | `PLANNED` | Operations: scheduled scans, weekly isolation tests, billing reconciliation, backup drills, capacity/cost reviews | Phase J | Post-launch |

## Explicitly Deferred Product Scope (Retained Visible)
- **v1.1 — Evaluations (5 actions, D3):** `POST /api/evaluations`, `GET /api/evaluations/{id}`, `GET /api/evaluations/my`, `GET /api/evaluations/task/{taskid}`, `GET /api/evaluations/user/{userid}`.
- **Post-MVP Excluded HR (59 actions, `NOT_APPLICABLE_WITH_EVIDENCE`):** Attendance (8), HRWorkforce (22), Leave (15), Payroll (7), WorkShifts (7). See `CONSOLIDATED-PLANNING-NOTES.md` §2 for vertical-slice roadmap (`HR-1`–`HR-6`).
