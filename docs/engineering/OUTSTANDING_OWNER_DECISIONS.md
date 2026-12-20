# Outstanding Owner Decisions & External Release Gates — TaskTune AI

**Date:** 2026-12-02 (UTC+02:00)  
**Worktree:** `E:\TaskTune\tasktune-ai-remediation` (`feat/production-remediation`, base `16613e4`)  
**Current Release Decision:** **`NO-GO`** (Local engineering candidate complete; commercial launch blocked pending the external and owner-authorized items below.)

---

## 1. Historical JWT Secret Provenance (`3ad47d2f4908`)
- **Decision required:** Confirm whether the historical `JwtSettings:SecretKey` committed in `appsettings.json` / `appsettings.Development.json` at commit `3ad47d2f4908` (`2026-10-17`) was ever deployed or shared externally, or whether legacy demo data in historical `index.html` is non-operational.
- **Safety boundary:** Do not print or transmit secret values; do not rotate external credentials or rewrite Git history without explicit owner authorization.

## 2. Billing Legal Entity, Tax & Payment Processor
- **Decision required:** Specify the seller country, legal entity name/registration, supported billing currencies/tax jurisdiction rules, approved production payment processor (`Billing:Provider`), and processor sandbox + webhook secrets.
- **Current state:** `BillingCheckoutAdapterRegistry` fails closed outside Development unless a real processor adapter is configured; live payment collection remains disabled.

## 3. Email Provider, Sending Domain DNS & Outbox Canary
- **Decision required:** Designate the approved production SMTP/transactional email provider, complete domain `SPF`/`DKIM`/`DMARC` DNS verification, designate a controlled staging canary mailbox, and explicitly authorize enabling `Email:Outbox:Enabled=true`.
- **Current state:** Outbox approval, leasing, deterministic backoff, dead-lettering, and fail-closed `SafeError` passed locally against fake senders; `Email:Outbox:Enabled` remains `false` and zero real emails have been sent.

## 4. AI Provider Sandbox Credentials & Downstream Route Risk Acceptance
- **Decision required:** Provide sandbox API keys for live external OpenAI/Anthropic/Gemini/compatible models in staging to execute full positive smoke checks across all 5 Python agents and RAG embeddings.
- **Security-Owner decision:** Formally review and accept residual risk for the **6 downstream AI-proxy routes** in [remaining-27-routes-disposition.md](../security/remaining-27-routes-disposition.md) (`ChatbotController.SendMessage`, `CommunicationsController.GenerateRecommendation`, `ReportsController.GenerateAIReport`, `TasksController.GenerateGuidance`, `TasksController.GenerateTaskRecommendation`, `TasksController.AnalyzeProgress`), which passed local negative/ownership and fail-closed checks while live positive external LLM calls await staging keys.

## 5. Staging Infrastructure, TLS/Ingress, Monitoring & Disaster Recovery (RTO/RPO)
- **Decision required:**
  - Approve target staging/production orchestrator, public domain (`PUBLIC_WEB_ORIGIN`), TLS termination/Caddy/Cloudflare edge configuration, and `Security:TrustedProxies`.
  - Assign named alert owners in Prometheus/Alertmanager for `TaskTuneHigh5xxRate`, `TaskTuneHighP95Latency`, `TaskTuneDeadLetterOutboxPresent`, `TaskTuneThreatGuardBlockSpike`, and `TaskTuneMalwareScannerUnavailable`.
  - Confirm outbound mirror access for ClamAV `freshclam` updates in the isolated network or internal CVD mirror.
  - Approve formal RTO/RPO targets and execute staging verification: multi-replica topology, authenticated OWASP ZAP scan, k6 load ramp (`load/k6-ramp-5000.js`), and off-host combined SQL + blob + Qdrant restore drill.

## 6. Data Retention, Quarantine Retention & Permanent Tenant Deletion Policy
- **Decision required:** Approve customer data retention windows, malware quarantine purge policy (`MalwareScan:QuarantineRetentionDays=30` implemented via `PurgeExpiredQuarantineFiles`), and explicit legal/product rules for permanent tenant hard-deletion (including audit/billing/export preservation).
- **Current state:** `SuspendTenant` suspends accounts non-destructively while retaining data and writing dual audit logs (`TenantLifecycleEvent` + `PlatformAuditLog`); hard deletion remains unapproved/disabled.

## 7. GitHub Push, PR #3 CI Verification & Branch Governance
- **Decision required:** Authorize `git commit` and `git push` of the final local candidate on `feat/production-remediation`, observe green GitHub Actions runs (`quality.yml`, `e2e.yml`, `dependency-scan.yml`, `license-policy.yml`) on the frozen SHA, verify `main` branch protection / required checks, and approve merging PR #3.
- **Safety boundary:** Working tree changes remain strictly local and uncommitted/unpushed until authorized.

## 8. Required Named Commercial Sign-Offs
Commercial launch (`Limited Pilot` or `Commercial Release`) requires signed approval from:
1. **Engineering Lead:** Approves frozen candidate SHA, CI verification, and staging topology.
2. **Independent Human Security Reviewer:** Completes independent penetration testing, reviews [security-diff-review-receipts.md](../security/security-diff-review-receipts.md) (including post-`16613e4` delta), and signs off on route/role risk acceptance.
3. **Legal, Privacy & Payroll Jurisdiction Counsel:** Approves Terms/Privacy/DPA compliance (`LEGAL_AND_COMPLIANCE_PACKAGE.md`) and confirms jurisdiction-specific statutory tax/social-insurance payroll requirements (statutory payroll rules remain intentionally excluded).
4. **Operations / SRE Owner:** Accepts runbooks (`production-readiness-runbook.md`), alert routing, ClamAV `freshclam` operations, and staging DR drill results against approved RTO/RPO.
