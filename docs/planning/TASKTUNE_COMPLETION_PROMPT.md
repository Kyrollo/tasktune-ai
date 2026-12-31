# TaskTune: completion prompt and plan

Paste everything below into your local coding agent, opened in the repository.

---

## Mission
Make TaskTune a sellable multi-tenant B2B SaaS. Work through the phases in order. Task details are in Section 55 of PROJECT_MASTER_REPORT.md. Verify every claim against the code.

## Starting state (2026-12-30)
- origin: main 304075a, dev d10219f, develop 0ae0e0d, development 351043d. Work from development. Merge to main only through a reviewed PR with green CI.
- identity-and-session-fix.patch fixes account takeover through email matching, and per-instance sessions. Run `git apply --check` first, then apply it and run all tests. It has not been deployed.
- Still open: no email is sent; invitations and password reset are undelivered; chatbot and AI report are off in the deployed app; agents are dry run; Durable Object limiter unused; contact form discards input; HR screens have no backend; no platform-admin login; one-email-many-companies password login is broken; existing memberships need auditing for wrong identity links; no email verification, so an address can still be claimed by someone else first.

## Rules
1. Ask before deploying, spending, changing secrets or cloud resources, deleting files or data, or pushing. Never read or print real .env files.
2. Cloudflare Workers + D1 is the only backend. Tag before retiring .NET or Python, and move still-imported code first.
3. HR (attendance, leave, payroll, evaluations, workforce) is out of v1: remove its routes and menu entries.
4. One codebase and one deployment for all companies. No per-company forks. Per-company differences are settings, entitlements or flags. Release to staging, then production gradually, with tested rollback.
5. Tenant id and role come only from the verified session. Every query, cache key, job, file and AI retrieval is tenant scoped. The server enforces roles.
6. Show evidence (command and output) for every "done". Never weaken a test or return fake success.

## Testing gate, after EVERY phase
- Unit and integration tests, plus browser journeys per role on the app as deployed, with no injected doubles (local fake provider endpoints are allowed).
- Isolation: company A against company B on every route. Role matrix: each role on each route, allowed and denied.
- Security on local and approved staging only: authentication bypass, IDOR, injection, XSS, CSRF, SSRF, rate limits, secrets and dependency scan, OWASP ZAP, AI prompt injection and data leakage.
- Fix, retest, and write results and remaining risks to the report. Do not start the next phase with an open critical or high finding.

## Plan
| # | Phase | Done when |
|---|---|---|
| 1 | Identity: email verification, membership-based login, audit existing links, shared rate limits, MFA | Attack tests fail to get in; limits hold across instances |
| 2 | Email, invitations, password reset, honest contact form | Real inbox completes each flow |
| 3 | Structure: modules by domain (route, service, repository), one router, split large files, one migration chain | Full suite green; no dead code or routes |
| 4 | Roles (Employee, Supervisor, Manager, HR, CEO, Company Admin, Platform Admin) with one server permission matrix | Every route covered by allow and deny tests |
| 5 | Core journeys: projects, tasks, progress, review, notifications, reports, dashboards | Each role completes its work with no 404/501 |
| 6 | UI: one design system, loading/empty/error states, edit and delete wherever data is created, editable AI output before saving, Arabic/RTL, mobile, accessibility | Screenshots and axe scan per page |
| 7 | AI agents (below) | Evaluation passes on a real provider key |
| 8 | Speed and fairness: pagination, indexes, per-company quotas, background jobs with retry, idempotency, version checks on edits, plan for D1 size limit | Load test meets targets; no lost updates |
| 9 | Platform console, plans and limits, manual invoicing, full export and deletion | Suspend, limit and offboard a test company |
| 10 | Deployment, monitoring, backups, restore drill, legal pages | Clean deploy from empty; rollback and restore proven |
| 11 | Final regression, penetration test, release report | No open critical or high; unresolved items listed |

Speed targets (proposed): p95 under 500 ms for reads and 1 s for writes, excluding AI; a company at its limit must not move another's p95 by more than 10%.

## AI agents
Make five real: Chatbot, Task Guidance, Progress Tracking, Report, Email. For each: a stated job, an allow-list of tools, tenant and role permissions of the calling user, refusal of out-of-scope requests, saved state, token quota, timeout, retries, audit log, kill switch, and evaluation cases in Arabic and English (in scope, out of scope, injection, cross-company). Sending email or changing data needs user approval of an editable draft. No invented answers when the provider fails.
Add another agent only if a named customer need is written down and approved. Candidates to propose, not build: onboarding helper, deadline-risk alerts.

## Needs the owner
Market and legal entity, domain and email provider, paid Cloudflare plan, payment provider, lawyer review, independent penetration test before real customer data.

Start by applying the patch, running all tests and reporting a gap list. Then begin phase 1.
