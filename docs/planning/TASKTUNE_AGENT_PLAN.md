# TaskTune: agent order, architecture and plan (v2, 2026-12-30)

This file replaces TASKTUNE_COMPLETION_PROMPT.md. Where it conflicts with AGENTS.md or Section 55 of PROJECT_MASTER_REPORT.md, this file wins.

## 0. Your order
Implement this plan one phase at a time. Start with phase 0 and phase 1, then stop, report, and wait for my approval.

## 1. Owner decisions
| Topic | Decision |
|---|---|
| Market | Egypt first, Arabic and English |
| Seller | Kerollos Mansour, developer, as an individual (no registered company) |
| Hosting | Cloudflare Free plan |
| Billing | Automated, with plans, expiry detection and automatic stop |
| AI | Plans do not include AI providers or usage; each company adds its own key |
| Email and domain | Entered by users in settings; TaskTune also has its own sender |
| HR modules | Included |
| Repository | Private now, public later |

## 2. Starting state
- Work from branch `development` (351043d). `main` is 304075a.
- Apply `identity-and-session-fix.patch` after `git apply --check`. It fixes account takeover by email and random logouts. It is not deployed.
- Broken or missing: email delivery, invitations, password reset, live AI, platform-admin login, HR backend, billing, shared rate limiting, multi-company password login, contact form, full data export.

## 3. Rules
1. Ask before deploying, pushing, spending, changing secrets or cloud resources, or deleting data. Never read real `.env` files.
2. One codebase and one deployment for all companies. No forks per company.
3. Company id, user id and role come only from the verified session. The server enforces every permission.
4. No fake success, mock data in production, or weakened tests. Show command output as evidence.
5. Stay within Free-plan limits. If something cannot work on Free, stop and tell me, with the cost.

## 4. Architecture
```mermaid
flowchart TB
  U[Browser: React app] --> W[One Cloudflare Worker API]
  W --> M[Middleware: session, company, subscription state, role, rate limit]
  M --> D[Domain modules]
  D --> DB[(D1: company-scoped tables)]
  W --> DO[Durable Objects: rate limits, per-company quotas]
  C[Cron] --> J[D1 job outbox]
  J --> E[Email provider]
  P[Paddle] -->|signed webhooks| W
  D --> A[Agent runtime] --> K[Company's own AI provider]
```
- Backend: the Worker in `workers/r4-2-gateway` is the only backend. Port HR behaviour from `tasktune-backend`, then tag and retire .NET and Python. Move code still imported from `workers/api` and `r4-1-bench` first.
- Target layout: `apps/web`, `apps/api/src/{core,modules/<domain>/{routes,service,repository,validation}}`, one `migrations/` chain, `tests/{unit,integration,security,e2e,load}`. Move gradually with tests green. Keep existing migrations; add new ones only.
- Domains: identity, companies, roles, projects, tasks, notifications, reports, knowledge, agents, billing, platform, attendance, leave, payroll, workforce, evaluations.
- Tenancy: shared database, `company_id` on every tenant table and in every query, index and unique key starting with it. Same for cache keys, jobs, files and AI retrieval.
- Concurrency: version column on editable records (409 on conflict), idempotency keys on writes that create money, payroll or mail, pagination everywhere.
- Fairness: per-company rate and daily quotas so one company cannot use up the shared Free allowance.

## 5. Roles
Employee, Supervisor, Manager, HR, CEO, Company Admin, Platform Admin (operator, MFA required, separate login). Write one permission matrix (role x action x scope: self, team, department, company) and enforce it in one server layer. Payroll and salary data: HR, Company Admin and the employee's own payslips only.

## 6. Billing and subscriptions
- Provider: Paddle (merchant of record, sandbox first) behind a provider interface. It may reject an individual seller; if so, stop and report. Do not use Stripe for an Egypt-based seller.
- Plans are data, editable by Platform Admin. Proposed, with prices left to the owner:

| Plan | Seats | Features |
|---|---|---|
| Trial, 14 days | 10 | All |
| Starter | 10 | Work management, knowledge |
| Business | 50 | Adds HR modules and AI agents |
| Scale | 200 | Adds higher quotas |

- States: trialing, active, past_due (7 days grace), suspended, cancelled, deleted.
- Warn the company admin 7, 3 and 1 days before expiry.
- Suspended: no writes, AI or jobs. Login, billing and data export stay open. Payment restores access automatically.
- Delete only after 90 days suspended, with warnings.
- Check state on every request from D1. Webhooks must be signature-verified, idempotent and safe out of order; a daily job reconciles with Paddle. A browser redirect never activates a plan.
- Tests: trial end, renewal, failed payment, grace end, upgrade, downgrade over seat limit, cancel, refund, duplicate webhook.

## 7. Email and domain
- TaskTune sender and domain are Platform Admin settings. The provider key is a secret, never in the database or code.
- A company may enter its email domain (verified by DNS) and reply-to address. Mail is sent from TaskTune's sender with the company's name. Sending from each company's own domain, and custom web domains, are later work.
- Start with Resend Free (3,000 a month, 100 a day). Queue the excess, send password resets first, and alert the operator at 80%.

## 8. HR modules
| Module | Scope |
|---|---|
| Attendance and shifts | Clock in and out, schedules, corrections with approval, timesheets |
| Leave | Types, balances, requests, approvals, holidays per company |
| Workforce | Applicants, onboarding, goals, expenses, assets, benefits |
| Evaluations | Task and employee reviews |
| Payroll | Periods, configurable earnings and deductions, payslips, approval lock, export |

Do not hard-code tax or social insurance rules. Leave them configurable until an accountant supplies and verifies Egyptian rules. No bank transfers.

## 9. AI agents
Chatbot, Task Guidance, Progress Tracking, Report, Email. Each has one job, an allow-list of tools running with the calling user's permissions, refusal outside its job, saved state, quota, timeout, audit log and kill switch. Sending mail or changing data needs approval of an editable draft. Provider errors are shown as errors. Evaluate in Arabic and English: in scope, out of scope, prompt injection, cross-company. No new agent without a written customer need and approval.

## 10. Free-plan budget
- Limits: 100,000 Worker requests a day, 10 ms CPU per request, D1 5M rows read and 100,000 written a day, 5 GB total.
- These are shared by all companies. At about 300 requests per user per day, requests run out near 330 daily users.
- In phase 1, measure CPU time of login and password hashing on Free. If it fails, report it; do not weaken hashing.
- Show usage in the platform console; alert at 70%. No speed guarantee beyond measured capacity.

## 11. Phases
| # | Work | Exit proof |
|---|---|---|
| 0 | Apply patch, run all tests, gap list | Results reported |
| 1 | Email verification, membership-based login, audit existing links, shared rate limits, MFA, CPU measurement | Attacks refused across two instances |
| 2 | Email, invitations, password reset, contact form, sender and domain settings | Real inbox completes each flow |
| 3 | Restructure and permission matrix | Allow and deny test for every route |
| 4 | Projects, tasks, review, notifications, reports, knowledge, dashboards | Every role finishes its journeys |
| 5 | Platform console, plans, Paddle billing, expiry and stop | Full sandbox billing lifecycle |
| 6 | Attendance, leave, evaluations, workforce | Journeys and isolation pass |
| 7 | Payroll | Calculation tests; salary access tests |
| 8 | AI agents | Evaluation passes with a real key |
| 9 | UI: one design system, editable records and AI drafts, all states, Arabic/RTL, mobile, accessibility | Screenshots and accessibility scan |
| 10 | Load and fairness, monitoring, backups, restore drill, export, deletion | Measured capacity and timed restore |
| 11 | Legal pages, final regression, security test, release report | No open critical or high |

## 12. Testing gate after every phase
Unit, integration and per-role browser tests on the app as deployed, with no injected doubles (local fake provider endpoints allowed). Company A against company B on every route. Role allow and deny. On local and approved staging only: authentication bypass, IDOR, injection, XSS, CSRF, SSRF, rate limits, webhook forgery, dependency and secret scans, OWASP ZAP, AI injection and leakage. Fix and retest; no next phase with an open critical or high finding.

## 13. Before the repository becomes public
No open critical or high finding, git history scanned for secrets, internal reports and attack details removed, and the owner has chosen the licence (the current MIT licence lets anyone sell the code).

## 14. Owner tasks
Buy the domain; create Cloudflare, Resend and Paddle accounts; set prices; get a lawyer (terms, privacy, refund, Egypt PDPL licensing and hosting data in the EU) and an accountant (tax as an individual, payroll rules); book an independent penetration test before real customer data.
