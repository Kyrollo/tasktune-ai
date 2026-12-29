# Security Disclosure & Incident Response Policy (DRAFT)

> **Status:** `DRAFT — REQUIRES QUALIFIED LEGAL REVIEW (NOT LEGAL ADVICE, NOT COMPLIANCE CERTIFICATION)`
> **Contact Placeholder:** `[SECURITY_CONTACT_EMAIL — e.g., security@tasktune.ai — TBD]` | **PGP Key:** `[TBD]`

## 1. Coordinated Vulnerability Disclosure
- Security researchers are asked to report suspected vulnerabilities privately to `[SECURITY_CONTACT_EMAIL — TBD]` with reproduction steps and affected endpoints, avoiding access to real customer data or service disruption.
- No live bug bounty or payment commitment is active until formally approved.

## 2. Severity Classification & Target Response SLAs (Proposed — Owner Confirmation O7)

| Severity | Examples | Initial Triage Target | Mitigation / Containment Target |
|---|---|---|---|
| **Sev-0 (Critical)** | Cross-tenant data leak, auth bypass, active RCE, secret exposure | Immediate (`<= 1 hour` target) | Immediate stop-ship / rollback / kill-switch |
| **Sev-1 (High)** | Privilege escalation inside tenant, SSRF, broken webhook signature check | `<= 4 hours` target | `<= 24 hours` target |
| **Sev-2 (Medium)** | Missing rate limit, non-sensitive info leak, CSRF edge case | `<= 2 business days` | Next release cycle |
| **Sev-3 (Low)** | Hardening improvements, minor header/lint findings | `<= 5 business days` | Scheduled backlog |

## 3. Incident Containment & Notification Workflow
1. **Detect & Triage:** Correlate alerts via `X-Correlation-ID`, `security_events` hash chain, and `platform_audit_logs`.
2. **Contain:** Use isolated platform controls (`POST /api/platform/tenants/:id/suspend`, `POST /api/platform/tenants/:id/ai-access` kill switch, session family revocation, secret/keyring rotation).
3. **Investigate & Preserve Evidence:** Export immutable forensic snapshots without destroying tenant or platform audit logs.
4. **Customer & Regulatory Notification:** Notify affected tenants promptly and meet statutory notification windows (e.g., Egypt PDPL / GDPR 72-hour requirement where applicable — verify exact legal obligations under O6).
5. **Postmortem:** Record root cause, blast radius, remediation PR, and regression test in `RISK-REGISTER.md`.
