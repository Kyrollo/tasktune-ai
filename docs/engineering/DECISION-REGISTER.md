# TaskTune AI — Decision Register & Account Fact Sheet (Revision 4)

- **Last Updated:** `2026-12-30` (Revision 4 — all technical choices finalized; ONLY genuinely owner-dependent decisions remain open)
- **Canonical Plan:** [REVISED-MASTER-EXECUTION-PLAN.md](REVISED-MASTER-EXECUTION-PLAN.md) · **Revision Record:** [REVISION-RECORD-2026-12-30.md](REVISION-RECORD-2026-12-30.md)
- **Standardized Status Vocabulary:** `CONFIRMED` · `SELECTED DEFAULT` · `OWNER INPUT REQUIRED` · `DEFERRED` · `SEPARATE APPROVAL GATE`

---

## 1. Confirmed Owner Decisions & Finalized Technical Defaults (Closed — Do Not Reopen)

| ID | Topic | Final Revision 4 Decision | Status | Reference |
|---|---|---|---|---|
| **D1** | Git Consolidation | Single standalone repo `E:\TaskTune\tasktune-ai-remediation`, preserving branches, tag `v1.0.0`, `origin`, and user changes | `CONFIRMED` | `ADR-002` |
| **D2** | Identity Model | Global identities + `tenant_memberships` + workspace switching; additive migrations preserving legacy users/auth | `CONFIRMED` | `ADR-003` |
| **D3** | Evaluations (5 actions) | Defer to v1.1; retain visible in backlog and architecture | `DEFERRED` | Charter §4.3 |
| **D4** | Billing Architecture | Provider-agnostic `BillingProvider`; **`BILLING_PROVIDER=disabled`**, checkout disabled, zero published prices; Stripe optional local plugin only (no vendor assumed approved/available) | `SELECTED DEFAULT` | `ADR-009` |
| **D5** | Internal Entitlement Profiles | Retain `minimal` (101), `default` (102), `max` (103) engineering profiles (`monthly_price_cents = 0`); never invent commercial prices | `CONFIRMED` | `COST-INVENTORY.md` |
| **D6** | Third-Party Service Abstractions | Vendor-neutral interfaces for Email (`disabled` in staging / local fake in dev), Malware Scanning (`disabled` / local EICAR; public free scanners prohibited), Storage (`disabled` at `$0`), Analytics (`noop`), Monitoring (redacted sampled Free logs) | `SELECTED DEFAULT` | `ADR-009` |
| **D7** | Cloudflare Account & Budget (`O2`) | Canonical account `776f0b633de4beac53f0148f457c14ec` (`k***7@g***.com`); host default `...045d` untouched; **`$0` budget now** — Cloudflare Free only, zero Workers Paid, zero R2/Queues/Vectorize/Workflows/paid external APIs | `CONFIRMED` | `ADR-005` |
| **D8** | Database Clarification | Existing project DB is **development/test ONLY** — NEVER migrated or copied to staging/prod. Staging gets a brand-new `--jurisdiction=eu` D1 with synthetic data; repository stays portable (e.g., future EU PostgreSQL) | `CONFIRMED` | `ADR-007` |
| **D9** | Market Sequence & Residency | **EU-27 first** (GDPR foundational; EU data-at-rest `--jurisdiction=eu`; honest global-edge disclosure for Workers/Turnstile/Logs; real EU customer data blocked until 7 legal/DPA gates pass); **Egypt second** (separate R14 workstream; no Egypt prod data handled due to owner location) | `CONFIRMED` / `SELECTED DEFAULT` | `ADR-007` |
| **D10** | Anti-Bot Protection | **Cloudflare Turnstile** (Managed mode) + mandatory server Siteverify (`300s`/single-use + replay cache, action/hostname checks, fail-closed signup/reset/invite, risk-based login) + EU SQLite `AbuseLimiterDO` + SPA CSP + offline test adapter | `CONFIRMED` / `SELECTED DEFAULT` | `ADR-008` |
| **O4** | AI Architecture | **Provider-agnostic AI platform**: OpenAI-compatible + native adapters, 9 independent capabilities, 6-step hierarchy, explicit-only fallback | `CONFIRMED` / `SELECTED DEFAULT` | `ADR-006` |
| **O4a** | AI Key Ownership & Credential Precedence | **BYOK initial operating model** with explicit credential-source selection & billing ownership (Workspace shared vs. personal user keys where permitted; Workspace admins can NEVER access personal keys; explicit policy/preference applies with zero silent payer switch or cross-source fallback; audit/usage attribution by source without key leakage; direct provider billing disclosed). Future **Hybrid** central keys stay **disabled** until funding/commercial/owner gate | `CONFIRMED` (BYOK) / `SEPARATE APPROVAL GATE` (Hybrid) | `ADR-006` |
| **T-EGR** | Custom Base URL / SSRF | Opt-in by Workspace admin (platform default OFF); HTTPS, approved ports, private/metadata IP block, exact-host allow-list, DoH validation, `redirect: "manual"`, `2 MiB` cap, audit events; disable affected behavior rather than weakening security | `SELECTED DEFAULT` | `ADR-006` |
| **T-RAG** | RAG & Embeddings | **D1 FTS5 lexical search** as `$0` default (not claimed equal to semantic search); semantic vector search disabled until EU-compatible store verified; per-collection provider/model/dims/version/chunking/index_version/region/reindexing metadata; ACL before prompts | `SELECTED DEFAULT` | `ADR-006` |
| **T-AUTH** | Free Auth CPU Benchmark (Wall-Clock vs. Platform CPU) | Preserve `PBKDF2-100k` / legacy BCrypt (`ADR-004`). Prior `39 ms` probe is **not** proof of exceeding Free `10 ms` CPU; R10 must separately measure `performance.now()` wall-clock duration and actual platform CPU time (cold/warm, hash/verify, p50/p95/p99, concurrency, `1102`, memory). Local instrumentation validated in R7/R8 (`Local` label only); no Free-tier auth compatibility claim before R10; keep public login disabled if unreliable (never weaken hashing) | `CONFIRMED` | `ADR-004`, `ADR-005` |
| **T-ATT** | R2 & Attachments at `$0` | Attachments disabled (`ENABLE_ATTACHMENTS=false`) and R2 excluded at `$0` (card-on-file/overage risk + private scanner dependency) | `DEFERRED` | `ADR-005`, `ADR-009` |
| **T-JOB** | Async Outbox at `$0` | Bounded D1 `async_jobs` + 1 Cron Trigger for lightweight maintenance only — explicitly NOT production queue guarantees; heavy/latency-critical async jobs restricted/deferred | `SELECTED DEFAULT` | `ADR-005` |

---

## 2. Reconciled Cloudflare Account Fact Sheet (Read-Only from Existing Discovery)
Source: [CF-G1-ACCOUNT-DISCOVERY.md](enterprise-scalability-plan/revision-4/cloudflare-migration/handoffs/CF-G1-ACCOUNT-DISCOVERY.md), [CF-G1-FINAL-READINESS.md](enterprise-scalability-plan/revision-4/cloudflare-migration/handoffs/CF-G1-FINAL-READINESS.md).
- **Canonical account:** `776f0b633de4beac53f0148f457c14ec` (`k***7@g***.com`) — hosts prior Free probe Workers and isolated test D1 `tasktune-es2-test` (`WEUR`).
- **Non-selected host default profile (DO NOT TOUCH):** `3aad91176119269f60c7bde41c66045d` (`k***9@g***.com`).
- **Artifacts namespaces:** Read-only discovery returned **0 namespaces** in both accounts.
- **Domain (`tasktune.ai`):** NS points to Cloudflare (`camilo.ns.cloudflare.com`, `magnolia.ns.cloudflare.com`), zone **absent from `...14ec`**, `app.tasktune.ai` / `api.tasktune.ai` return `NXDOMAIN`. Use `workers.dev` without changing DNS/nameservers until `O1`.

---

## 3. Remaining Open Owner-Dependent Decisions ONLY (Owner Input Required / Hard Gates)

| ID | Exact Owner-Dependent Question | Default While Pending | Why Owner Input Is Required | Blocks If Unanswered | Status |
|---|---|---|---|---|---|
| **O1** | Confirm Cloudflare account ownership & access for `tasktune.ai` zone when ready for custom domain | Keep `workers.dev`; zero DNS/NS changes | Domain ownership cannot be assumed or altered autonomously | Custom domain cutover & domain-verified email SPF/DKIM/DMARC (R11) | `OWNER INPUT REQUIRED` *(wait until R11)* |
| **O3** | Define final commercial subscription prices, currency, trials, refunds, VAT/tax rules, commercial terms, and future payment provider selection | Checkout disabled (`BILLING_PROVIDER=disabled`), zero published prices, internal entitlement profiles only | Commercial pricing, tax treatment, and payment provider eligibility depend on owner's business & legal entity | Paid commercial launch (R12) | `OWNER INPUT REQUIRED` *(wait until R12)* |
| **O5** | Legal counsel review & owner approval of AI data-handling terms (processor terms, DPAs, international transfers, provider suitability) | Technical controls finalized (zero prompt/doc logging, no TaskTune training, BYOK, explicit tenant policy, no silent switch) | Technical controls alone are not legal compliance approval | Real EU customer AI usage (R11) | `OWNER INPUT REQUIRED` *(before R11)* |
| **O6** | Provide operating **legal entity & registration country**, **business address & tax registration**, whether later expansion includes **UK / Switzerland / non-EU EEA**, and whether **strict EU-only compute** is contractually required | Technical default = **EU-27 first**, EU data-at-rest (`--jurisdiction=eu`) + honest global-edge disclosure | Personal/corporate legal facts cannot be invented; strict EU-only compute requires Enterprise funding beyond `$0` | Real EU customer data & legal policy publication (R11) | `OWNER INPUT REQUIRED` *(before R11)* |
| **O7** | Confirm operational targets (beta tenant/user cohort cap, availability objective, p95/p99 latency, RPO/RTO, backup cadence, support response time) based on measured R10 staging data | Provisional test targets only; **no SLA or capacity guarantee on Free** | Capacity & support commitments require measured R10 evidence + owner risk tolerance | Beta cohort sizing & Terms support expectations (R10/R11) | `OWNER INPUT REQUIRED` *(after R10 data)* |
| **O9** | Separate explicit approvals for: (a) **Gate 1** R9–R10 Free EU staging provisioning, (b) **Gate 3** R12 funding/paid upgrades, (c) **Gate 4** R13 clean production DB creation & production Go-Live | No remote provisioning, no funding activation, no production DB, no go-live | Mandatory governance & financial control gates | R9 staging, R12 funded features, R13 production launch | `SEPARATE APPROVAL GATE` |
| **O10** | Review & approve final Arabic landing copy, RTL experience, and Arabic RAG ground-truth queries (`rag_en_ar_ground_truth.json`) | Provisional EN/AR fixture marked `PENDING_OWNER_REVIEW_O10`; English fallback copy flagged | Linguistic & cultural sign-off requires owner review | R6 Arabic polish sign-off & R14 Egypt launch | `OWNER INPUT REQUIRED` *(before R6/R14 sign-off)* |
