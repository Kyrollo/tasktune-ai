# Decisions Required

## Resolved for this remediation

- **Release target:** Commercial readiness, with production deployment and customer-data use still separately gated.
- **Billing:** Provider-neutral internal adapter until seller-country eligibility and processor choice are established.
- **Payroll:** Country-neutral foundation; statutory calculations are excluded until a jurisdiction and validated rules are approved.
- **Work location:** Isolated local worktree based on current clean `feat/p2-ops-load-zap` HEAD; no push/merge.

## Still required before external integrations or launch

- Seller country/legal entity, currency/tax treatment and eligible billing provider.
- Staging host/domain, deployment/orchestrator owner, secret manager and approved sandbox credentials.
- Controlled email canary mailbox/provider and explicit enablement owner.
- Named security reviewer, release operator, risk owners, on-call contact, RTO/RPO and production support process.
- Explicit approval before GitHub ruleset changes, credential rotation, external email/payment activity, staging/production deployment, or any migration against a non-disposable database.
