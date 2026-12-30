# Security Disclosure & Incident Response Policy (DRAFT — Revision 4: EU-27 First)

> **Status:** `DRAFT — REQUIRES QUALIFIED LEGAL REVIEW (NOT LEGAL ADVICE, NOT COMPLIANCE CERTIFICATION)`
> **Contact Placeholder:** `[SECURITY_CONTACT_EMAIL — TBD]` | **PGP Key:** `[TBD]`

## 1. Coordinated Vulnerability Disclosure
- Security researchers are asked to report suspected vulnerabilities privately to `[SECURITY_CONTACT_EMAIL — TBD]` with reproduction steps and affected endpoints, avoiding access to real customer data or service disruption.
- No live bug bounty or payment commitment is active until formally approved.

## 2. Severity Classification & Provisional Response Targets (`O7` — Not a Contractual SLA)

| Severity | Examples | Provisional Initial Triage | Provisional Containment Goal |
|---|---|---|---|
| **Sev-0 (Critical)** | Cross-tenant data leak, auth bypass, BYOK vault compromise, secret exposure | Immediate (`<= 1 hour` target) | Immediate stop-ship / rollback / kill-switch |
| **Sev-1 (High)** | Privilege escalation inside tenant, SSRF / custom Base URL escape, Turnstile bypass | `<= 4 hours` target | `<= 24 hours` target |
| **Sev-2 (Medium)** | Missing rate limit, non-sensitive info leak, CSRF edge case | `<= 2 business days` | Next release cycle |
| **Sev-3 (Low)** | Hardening improvements, minor header/lint findings | `<= 5 business days` | Scheduled backlog |

## 3. Incident Containment & Notification Workflow
1. **Detect & Triage:** Correlate alerts via `X-Correlation-ID`, W3C `traceparent`, `security_events` hash chain, and `platform_audit_logs`.
2. **Contain:** Use isolated platform controls (`POST /api/platform/tenants/:id/suspend`, `POST /api/platform/tenants/:id/ai-access` kill switch, `PLATFORM_READ_ONLY`, session family revocation, BYOK master-key/credential rotation, instant `wrangler rollback`).
3. **Investigate & Preserve Evidence:** Export immutable forensic snapshots without destroying tenant or platform audit logs.
4. **Customer & Regulatory Notification:** Notify affected EU-27 controllers promptly and meet **GDPR Art. 33/34 (72-hour supervisory authority notification)** obligations (verify exact legal procedures under `O6`; **Egyptian PDPL** notification procedures will be added prior to Phase R14 Egypt launch).
5. **Postmortem:** Record root cause, blast radius, remediation PR, and regression test in `RISK-REGISTER.md`.
