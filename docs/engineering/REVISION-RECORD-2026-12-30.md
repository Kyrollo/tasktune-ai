# TaskTune AI — Master Plan Revision Record (Revision 3 → Revision 4)

- **Revision 4 Date:** `2026-12-30`
- **Active Repository / Branch:** `E:\TaskTune\tasktune-ai-remediation` (`feat/saas-v1`, local base `8824270`)
- **Scope:** Autonomous planning & documentation finalization ONLY — **zero source code edits, zero SQL migrations, zero `wrangler.toml` edits, zero Cloudflare actions, zero live API calls, zero secrets, zero Git commits/pushes, `$0.00` spend**.
- **Canonical Revision 4 Plan:** [REVISED-MASTER-EXECUTION-PLAN.md](REVISED-MASTER-EXECUTION-PLAN.md)

---

## 1. Revision 4 Confirmed Owner Decisions & Finalized Technical Defaults

### Confirmed by Owner (Closed — Do Not Reopen)
1. **`O2` (`CONFIRMED`):** **`$0` available budget now.** Cloudflare Free + genuinely free services only; zero Workers Paid, zero card-on-file/overage dependencies, zero paid external APIs/trials/credits; security never weakened to fit Free limits.
2. **`O4` (`CONFIRMED`):** **Provider-agnostic AI platform.** OpenAI-compatible + native adapters; 9 independent capabilities; user/Workspace-selected models; explicit-only fallback.
3. **`O4a` (`CONFIRMED` — Newly Closed in Rev 4):** **BYOK is the initial operating model** (Workspace shared credentials + personal user credentials where Workspace policy permits; provider charges billed to credential owner; zero TaskTune inference spend; zero silent central fallback). Future-ready **Hybrid** mode remains architecturally supported with central keys **disabled** until a separate funding/commercial/owner approval gate.
4. **`D8` (`CONFIRMED`):** Existing project database is **development/test ONLY** — NEVER migrated or copied to staging or production. Staging uses a brand-new EU-jurisdiction D1 with synthetic data; production DB is a clean-room separate approval gate; repository stays portable (e.g., EU PostgreSQL).
5. **`D9` (`CONFIRMED`):** Market order is **Europe first (EU-27 first), Egypt second**. No Egyptian production data handled merely because the owner is located in Egypt.
6. **`D10` (`CONFIRMED`):** **Cloudflare Turnstile** (Managed mode + mandatory server Siteverify + replay/expiry/action/hostname + layered rate limits + SPA CSP + local test adapter).

### Finalized Technical Defaults Applied in Revision 4 (Closed From Rev 3 Open List)
- **6-step AI provider hierarchy** (Platform catalog → Tenant policy → Workspace credentials → Personal user credentials where permitted → Model/capability binding → Platform keys disabled; zero silent fallback).
- **Custom Base URL / Egress security** (`O12` closed → `SELECTED DEFAULT`): Workspace-admin opt-in, HTTPS-only, approved ports, private/loopback/link-local/metadata IP block, exact-host allow-list, DoH validation, `redirect: "manual"` (no cross-host credential forwarding), `2 MiB` cap, egress audit events, fail-closed disable if runtime cannot reliably guarantee a control.
- **RAG & Embeddings (`SELECTED DEFAULT`):** D1 FTS5 lexical search at `$0` (honestly NOT equivalent to semantic vector search; collection records provider, model, dims, version, chunking config, index version, region, re-indexing state; semantic vector search disabled until EU-compatible `$0` or funded vector DB is verified; FTS5 backup/restore rebuild documented).
- **Zero-Budget Cloudflare Exclusions (`O13` closed → `SELECTED DEFAULT` / `DEFERRED`):** Workers Paid, R2 (`ENABLE_ATTACHMENTS=false`), Queues/DLQ, Vectorize, Workflows, paid containers/DB/monitoring excluded. Bounded D1 `async_jobs` + 1 cron explicitly documented as best-effort polling, NOT production queue guarantees.
- **Blocking Auth CPU Benchmark (`O11` closed → `CONFIRMED`):** Never weaken `PBKDF2-100k` / legacy BCrypt (`ADR-004`). Treat R10 Workers Free CPU/`1102` benchmark as blocking before any public login; keep public registration/login disabled and evaluate secure alternatives if Free CPU is unreliable.
- **Email, Malware Scanning & Billing (`O14`–`O16` technical choices closed → `SELECTED DEFAULT` / `DEFERRED`):** `EMAIL_PROVIDER=disabled` in staging (local fake in dev/CI; zero assumed vendor); attachments/scanner disabled (local EICAR fake; public free scanners prohibited); `BILLING_PROVIDER=disabled` (checkout disabled, zero published prices, Stripe optional plugin only, no payment vendor assumed approved/available).
- **Initial Geography Scope (`O6a`/`O6b`/`O6d` technical choices closed → `SELECTED DEFAULT`):** **EU-27 first** (replaces Revision 3's UK/CH inclusion recommendation!), EU data-at-rest (`--jurisdiction=eu`), honest global-edge disclosure, EU-only default AI region with tenant opt-in, 7-point Real EU Customer Data Restriction.

---

## 2. Contradictions & Gaps Removed From Revision 3

| # | Contradiction / Gap Found in Revision 3 | Corrected in Revision 4 |
|---|---|---|
| 1 | `O4a` (BYOK vs Managed vs Hybrid) was still marked `OPEN` and personal user keys were recommended disabled by default | Closed as **`CONFIRMED`: BYOK initial operating model** (Workspace shared + personal user keys where tenant policy permits; explicit separation, master-key backup/rotation, provider-charge disclosure; Hybrid central keys disabled behind funding gate). |
| 2 | `O6a` recommended `EU/EEA + UK + Switzerland` initially | Overridden to **`EU-27 first`** (`SELECTED DEFAULT`); UK, Switzerland, non-EU EEA, and Egypt are explicitly later expansion decisions (`O6`, Phase R14). |
| 3 | Technical choices `O4a`, `O6a`, `O6b`, `O6d`, `O11`, `O12`, `O13`, `O14`, `O15`, `O16` cluttered the open Owner Decision Register | Closed as `CONFIRMED` / `SELECTED DEFAULT` / `DEFERRED`; open register now contains **ONLY** the 7 genuinely owner-dependent decisions (`O1`, `O3`, `O5`, `O6`, `O7`, `O9`, `O10`). |
| 4 | Decision statuses were informal strings (`APPROVED`, `OPEN`, `REVISED`) | Standardized strictly to `CONFIRMED`, `SELECTED DEFAULT`, `OWNER INPUT REQUIRED`, `DEFERRED`, and `SEPARATE APPROVAL GATE`. |
| 5 | Revision 3 replaced Queues with D1 `async_jobs` + cron without documenting delivery-guarantee degradation | Explicitly documented non-queue limitations (≤15 min polling, `10 ms` CPU cap, single-writer contention, bounded batch — heavy/latency-critical async jobs restricted/deferred). |
| 6 | Revision 3 omitted `chunking_config_json` & `index_version` on collections and did not document D1 FTS5 virtual-table export/import limitations | Added both metadata fields to `ADR-006`/R2 and documented official D1 FTS5 virtual-table export/import caveat (`RSK-25`: rebuild FTS5 from `knowledge_chunks` after restore). |
| 7 | `FREE-TIER-FEASIBILITY-MATRIX.md` had D1 Time Travel `7d` Free and Turnstile `*.workers.dev` marked `[S]`/`[U]` | Verified directly on official Cloudflare docs (`2026-12-30`): D1 Time Travel `7 days` Free / `30 days` Paid confirmed; Turnstile `*.workers.dev` FQDN confirmed; official Turnstile test keys documented. |
| 8 | `docs/security/STRIDE-THREAT-MODEL-V1.md` still described R2, Vectorize, Queues, and Stripe as active staging boundaries and missed Turnstile, BYOK personal-vs-Workspace isolation, and Free CPU/quota DoS | Updated `STRIDE-THREAT-MODEL-V1.md` to Revision 4 (aligning assets, trust boundaries, and mitigations with `$0` Free EU staging, BYOK vault, Turnstile, and SSRF/DoH egress). |
| 9 | `docs/commercial/TERMS-OF-SERVICE-DRAFT.md` lacked BYOK provider-charge disclosure; `SECURITY-DISCLOSURE-AND-INCIDENT-POLICY.md` listed Egypt PDPL ahead of EU GDPR; `docs/INDEX.md` listed legacy `.NET` SQL Server ops docs without a legacy note | Reconciled both commercial drafts and clearly labeled legacy `.NET` operational docs in `docs/INDEX.md` (preserving those legacy files untouched). |
| 10 | **Owner Correction A (Explicit API Credential Selection & Billing Ownership):** Credential precedence & admin privacy needed explicit zero-silent-payer-switch guarantees | Codified explicit 9-point credential-source precedence model (`ADR-006`, Master Plan, Decision Register, STRIDE, Privacy/Terms/DPA drafts): Workspace policy controls permitted sources & explicit selection policy; Workspace admins can NEVER access personal user keys; UI displays active credential source & direct provider-billing disclosure; zero silent payer switch or cross-source fallback; full audit & usage attribution `(company_id, user_id, provider_id, model_id, credential_source, connection_id)` without key leakage. |
| 11 | **Owner Correction B (Actual Worker CPU vs. Wall-Clock Separation):** Prior `39 ms` ES-2 probe risked being misread as definitive proof of exceeding Workers Free `10 ms` CPU | Reconciled `ADR-004`, `RSK-13`, `FREE-TIER-FEASIBILITY-MATRIX.md`, `READINESS-CHECKLIST.md`, `STAGING-AUTHORIZATION-PACKET.md`, and Master Plan: prior `39 ms` observation is NOT proof of CPU limit breach; benchmark must separately record `performance.now()` wall-clock duration vs. actual Cloudflare platform CPU time, cold/warm, hash/verify separately, `p50`/`p95`/`p99`, CPU distribution & `1102` errors, concurrency/bursts, and memory; local runs labeled `Local` only to validate instrumentation; zero Free-tier compatibility claims before R10. |

---

## 3. Complete Document Inventory (Revision 3 + Revision 4 Combined Uncommitted Set)

### Created (8 Canonical Revision 4 Planning/ADR Files — Evolved From Revision 3 Drafts)
- `docs/engineering/REVISED-MASTER-EXECUTION-PLAN.md` (authoritative Revision 4 master plan)
- `docs/engineering/REVISION-RECORD-2026-12-30.md` (this Revision 3 → 4 record)
- `docs/engineering/FREE-TIER-FEASIBILITY-MATRIX.md` (verified `2026-12-30` Cloudflare Free limits, FTS5/cron/auth limitations, 5-bucket classification)
- `docs/engineering/DECISIONS/ADR-005-zero-budget-free-tier-deployment.md`
- `docs/engineering/DECISIONS/ADR-006-provider-agnostic-ai-platform.md`
- `docs/engineering/DECISIONS/ADR-007-eu-first-data-residency-and-region-aware-architecture.md`
- `docs/engineering/DECISIONS/ADR-008-turnstile-and-abuse-protection.md`
- `docs/engineering/DECISIONS/ADR-009-provider-abstractions-billing-email-scanning-analytics.md`

### Updated (20 Reconciled Canonical Files)
- `docs/INDEX.md`
- `docs/TASKTUNE_SAAS_MASTER_PRODUCT_ENGINEERING_CHARTER.md` (Revision 4 Supersession Notice; original text preserved)
- `docs/engineering/DECISION-REGISTER.md` (standardized statuses; closed technical choices; ONLY `O1`, `O3`, `O5`, `O6`, `O7`, `O9`, `O10` open)
- `docs/engineering/BACKLOG.md` (preserved Phases 0–G + Revision 4 R1–R15)
- `docs/engineering/RISK-REGISTER.md` (`RSK-01`..`RSK-25`, adding `RSK-25` D1 FTS5 export/rebuild & write amplification + updated `RSK-13` blocking auth benchmark + `RSK-14` non-queue outbox caveat)
- `docs/engineering/COST-INVENTORY.md`
- `docs/engineering/READINESS-CHECKLIST.md`
- `docs/engineering/EXECUTION-LEDGER.md` (historical WP-0..WP-WAVE6 preserved; appended `WP-REV3` & `WP-REV4`)
- `docs/engineering/STAGING-AUTHORIZATION-PACKET.md` (v3 / Revision 4 Zero-Budget Free EU-27 Staging Packet)
- `docs/engineering/DECISIONS/ADR-004-password-hashing-workers.md` (blocking R10 Free CPU benchmark rule)
- `docs/security/STRIDE-THREAT-MODEL-V1.md` (aligned to Revision 4 threats & `$0` boundaries)
- `workers/r4-2-gateway/wrangler.saas.template.toml` (aligned to Revision 4 `$0` EU Free template; `wrangler.toml` untouched)
- `docs/commercial/{DATA-RESIDENCY-ASSESSMENT,DPA-SUBPROCESSORS-DRAFT,BILLING-REFUND-POLICY-DRAFT,COMMERCIAL-PRICING-OPTIONS-PACKET,PRIVACY-POLICY-DRAFT,DATA-RETENTION-DELETION-POLICY,TERMS-OF-SERVICE-DRAFT,SECURITY-DISCLOSURE-AND-INCIDENT-POLICY}.md` (all 8 drafts reconciled to EU-27 first, BYOK disclosure, disabled checkout/attachments, Egypt later).

### Preserved Untouched
- All application source code (`workers/*/src/`, `tasktune-frontend/src/`, `tasktune-agents/`), all SQL migrations (`0001`–`0015`), active `workers/r4-2-gateway/wrangler.toml`, `TEST-RUN-INDEX.md`, `TENANT-ISOLATION-MATRIX.md`, `docs/operations/*`, `docs/SAAS_IMPLEMENTATION_STATUS.md`, `docs/engineering/artifacts/*`, `docs/archive/*`, and `E:\TaskTune\backups\TaskTune-LATEST\`.

---

## 4. Evidence Verified (`2026-12-30`)
- Local test reports (`Static` / `Unit` / `Local Integration` / `Browser E2E`): `wave5-suite.json` (`11/11 PASS`), `phase-g-supply-chain.json`, `phase-f-suite.json`.
- Prior live ES-2 Free Cloudflare probe (`Staging`-class probe on `...14ec`): `docs/engineering/artifacts/es-2/20261221T083204Z-12a7bd5/COMPLETION_REPORT.md` & `live-api-cputime-summary.json` (`PBKDF2-100k` hash+verify `39 ms`, `BCrypt 11` `433 ms`).
- Official Cloudflare Developer Docs fetched `2026-12-30` (13 pages across Workers, D1 Limits/Pricing/Location/Time Travel/Import-Export, R2, Queues, DO, Workflows, Vectorize, Turnstile Plans/Siteverify/Testing, Workers AI, Workers Logs, Data Localization).

---

## 5. Next Approval Gate
1. **Owner Approval to Commit Revision 4 Docs Locally (optional) & Start Phase R1 (`$0.00`, Local Offline Only)** — executing R1–R8 locally without touching Cloudflare or live vendors.
2. **Separate Gate 1 (After R8):** Owner approval + ephemeral scoped token to provision **Phase R9–R10** (`$0.00` Cloudflare Free EU staging with fresh synthetic EU D1).
