# TaskTune AI — Owner Decision Register & Account Fact Sheet

## Approved Decisions (D1–D7, 2026-12-30)
| # | Topic | Approved Decision | Status |
|---|---|---|---|
| **D1** | Git Consolidation | Single standalone Git repository at `E:\TaskTune\tasktune-ai-remediation`, preserving all 12 branches, tag `v1.0.0`, `origin`, and existing user changes | `EXECUTED (Phase 0)` |
| **D2** | Identity Model | Global identities + `tenant_memberships` join table + role-based membership + workspace switching; additive migrations preserving legacy users/auth | `APPROVED` (ADR in X1) |
| **D3** | Evaluations (5 actions) | Defer to v1.1; retain visible in backlog and architecture | `APPROVED` |
| **D4** | Billing Provider | Stripe test mode for implementation and testing design; zero live payments | `APPROVED` |
| **D5** | Commercial Plans | Configurable `minimal`, `default`, and `max` tenant profiles as placeholders; do NOT invent/advertise final prices | `APPROVED` |
| **D6** | External Providers | Provider interfaces + deterministic test adapters for AI, embeddings, email, malware scanning; real vendors/creds/spend require separate approval | `APPROVED` |
| **D7** | Cloudflare Account | Canonical intended account: `776f0b633de4beac53f0148f457c14ec` (`k***7@g***.com`). No resource creation/spend until zone, permissions, and budget confirmed | `CONFIRMED_ACCOUNT / GATED_SPEND` |

## Reconciled CF-G1 Account & Artifacts Fact Sheet (Read-Only from Existing Reports)
Source: [CF-G1-ACCOUNT-DISCOVERY.md](enterprise-scalability-plan/revision-4/cloudflare-migration/handoffs/CF-G1-ACCOUNT-DISCOVERY.md), [CF-G1-FINAL-READINESS.md](enterprise-scalability-plan/revision-4/cloudflare-migration/handoffs/CF-G1-FINAL-READINESS.md).
- **Canonical account:** `776f0b633de4beac53f0148f457c14ec` (`k***7@g***.com`) — hosts the 4 existing Workers (`tasktune-es2-api-probe`, `tasktune-es2-python-agent-probe`, `tasktune-r4-1-bench`, `tasktune-r4-2-gateway`) on `es2-feasibility.workers.dev`.
- **Non-selected account:** `3aad91176119269f60c7bde41c66045d` (`k***9@g***.com`) — currently bound to host Wrangler `default` profile (NOT touched).
- **Artifacts conflict reconciled:** Read-only MCP & Wrangler queries returned **0 namespaces** (`tasktune/tasktune-ai` absent) in BOTH accounts. Earlier CF-01 claim of import conflicts with read-only discovery; do NOT attempt import without owner dashboard check + named profile (`tasktune-14ec`) or scoped ephemeral token.
- **Domain:** `tasktune.ai` NS points to Cloudflare DNS (`camilo.ns.cloudflare.com`, `magnolia.ns.cloudflare.com`), zone is **absent from `...14ec`**, `app.tasktune.ai` / `api.tasktune.ai` return `NXDOMAIN`. Owner must confirm which account holds `tasktune.ai` before custom-domain cutover.

## Remaining Open Owner Decisions (Charter §15 — Gate Later Phases)
| # | Question | Blocks |
|---|---|---|
| O1 | Account owning `tasktune.ai` zone + staging Workers Paid plan/billing & Artifacts write permission check | Phase H |
| O2 | Monthly/one-time Cloudflare staging spend cap + cleanup policy | Phase H |
| O3 | Final commercial plan names, prices, currency, trial, grace, refund/cancellation, tax/invoice rules, payment countries | Public billing |
| O4 | Live vendor selections (AI, embedding, email, malware scanner) + credentials + spend caps | Phase H live sandboxes |
| O5 | AI data policy (provider retention, training opt-out, DPA) | Live customer AI |
| O6 | Target customer geography, data residency, legal/privacy review (Egypt PDPL / GDPR as applicable) | Phase J launch |
| O7 | 12/24-month scale assumptions, availability SLO, RPO/RTO targets, support/on-call | Phase H/J |
| O8 | Whether real SQL Server production dataset must be migrated to D1 + authorized access | Phase I |
| O9 | Separate production go-live approval | Phase J |
| O10 | Owner review of Arabic ground-truth RAG evaluation queries | Phase E/F quality sign-off |
