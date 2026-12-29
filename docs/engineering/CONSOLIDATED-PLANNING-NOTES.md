# Consolidated Historical Planning Notes

> **Status:** `HISTORICAL EXTRACT — NOT AUTHORITATIVE`
> **Authoritative North Star:** [TASKTUNE_SAAS_MASTER_PRODUCT_ENGINEERING_CHARTER.md](../TASKTUNE_SAAS_MASTER_PRODUCT_ENGINEERING_CHARTER.md)
> **Purpose:** Captures still-valid technical, security, quota, HR-roadmap, and risk insights extracted from superseded root-level planning directories (`SAAS_ARCHITECTURE_PLAN`, `SAAS_ARCHITECTURE_PLAN_V2`, `TaskTune_Complete_Plans_and_MD_Files`) prior to Phase 0 Pass 2 consolidation cleanup. SQL Server/RLS/container notes below apply only to the historical reference architecture; the active target runtime is Cloudflare Workers + D1 + R2 + Vectorize + Queues/Workflows.

## 1. Extracted from `SAAS_ARCHITECTURE_PLAN_V2` (Corrections A–H)
- **Dual-anchored identity & workspace switching (adapted to D1 in D2):** Separate global human identity (`AccountId` / `identities`) from tenant-scoped membership (`MembershipId` / `tenant_memberships(company_id, identity_id, role, status)`). Keep composite `(company_id, *membership_id)` foreign keys on tenant-owned tables so database integrity protects every tenant boundary.
- **Partitioned quota counters & ambiguous timeout policy:** Avoid a single hot usage row per `company_id`. Partition usage counters by `(company_id, meter_code, period_key)` with deterministic lock/update ordering. Distinguish outbound email states (`Queued` vs `Accepted` vs `AmbiguousTimeout` — never double-charge retries; keep conservative charge on uncertain timeouts) and AI post-send read timeouts (do not blindly refund when provider may have already billed).
- **Read-only/grace mode endpoint matrix & standardized error codes:** Explicitly classify allowed endpoints in suspended/past-due/read-only mode (allow `POST /api/tenant-export` creation, downloads, and billing recovery). Standardize billing/entitlement error codes: `402 PLAN_LIMIT_EXCEEDED`, `403 PLAN_FEATURE_LOCKED`, `402 SUBSCRIPTION_EXPIRED`, `409 DOWNGRADE_BLOCKED_OVER_LIMIT`, `409 QUOTA_RESERVATION_CONFLICT`. Clarify Enterprise fair-use vs hard caps.
- **Never use read replicas / eventually consistent caches** for authentication, revocation, billing, quotas, or membership checks.
- **Shard migration fencing (future trigger only if D1 10 GB ceiling approached):** Use epoch/fence records, row-count + SHA-256 checksums, and explicit drain/rollback gates rather than timestamp-only delta sync.

## 2. Extracted from `Generated_Master_Plan/12_HR_MODULES_INTEGRATION_PLAN.md` (Post-MVP Roadmap — 59 Excluded Actions)
Preserved strictly as a post-MVP roadmap (`NOT_APPLICABLE_WITH_EVIDENCE` for v1):
- **Slice order if later approved:** `HR-1` (Employee permission overrides & effective reporting lines — core already in v1 scope) → `HR-2` (Leave management & configurable work calendar, serializable balance deduction) → `HR-3` (Work shifts, attendance & timesheets, idempotent clock-in/out) → `HR-4` (Recruitment ATS & employee onboarding, strict PII RBAC & retention) → `HR-5` (Goals/OKRs, expense claims with maker-checker, company assets, benefits) → `HR-6` (Payroll records ledger — arithmetic only, explicit non-statutory disclaimer unless legally certified for target country).
- **Anti-conflict rules:** Register entitlement feature codes (`hr.leave`, `hr.attendance`, `hr.workforce`, `hr.payroll_records`), enforce strict tenant scoping and per-entity authorization tests, never blindly merge legacy PR #1 files.

## 3. Extracted from `Generated_Master_Plan/17_RISK_REGISTER.md` (Still-Applicable Risk Checks)
Carry forward into [RISK-REGISTER.md](RISK-REGISTER.md) and verify on Cloudflare runtime:
- **R-07 (AI overspend under concurrency):** Atomic reserve/settle/refund on every AI route + kill switches.
- **R-08/R-09 (Billing webhooks & lifecycle):** Server-only pricing, HMAC signature + timestamp tolerance, unique webhook event inbox, reconciliation.
- **R-11 (Email safety):** Outbox idempotency, no direct SMTP from agents, bounce suppression before live email.
- **R-12 (Prompt injection & untrusted AI output):** Boundary delimiters, strict schema validation, output ID allowlisting, adversarial evals.
- **R-13 (Payroll disclaimer):** Never imply statutory tax/labor compliance.
- **R-19/R-20/R-21 (Secret redaction & SSRF):** Never store plaintext LLM `api_key` in logs/action logs/company settings JSON; block tenant-editable arbitrary `BaseUrl`/`Endpoint` (prevent SSRF & key exfiltration).
- **R-22 (No fabricated AI fallbacks):** Agents must return explicit errors (502/503), never fake employee/metric data on exceptions or empty inputs.
- **R-24 (Frontend auth resilience):** Single-flight refresh mutex, bypass refresh on `/auth/login`, `HttpOnly` refresh cookies (not `localStorage`).
- **R-26 (Platform audit isolation):** Keep `platform_audit_log` strictly isolated from tenant `audit_logs`.
