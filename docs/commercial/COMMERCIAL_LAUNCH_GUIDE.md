# TaskTune AI — Commercial Launch & Customer Operations Guide

**Status:** Release-candidate documentation (commercial activation gated on owner/legal/operations sign-offs).

## 1. Customer Onboarding & Workspace Setup
1. Visit the public landing page (`/`) and review plan tiers, seat/storage/AI limits, and BYOK requirements.
2. Create a workspace at `/onboarding` (company name, initial department, CEO owner profile, 12+ character password, plan selection).
3. Complete mandatory **MFA enrollment** (`/settings` or step-up prompt) before accessing privileged `CEO`/`Admin`/`HR` endpoints; store the 8 one-time recovery codes offline.
4. Configure departments, positions, reporting lines, and role/user permission overrides (`/admin/users`, `/admin/roles`).
5. Invite employees via single-use, expiring (48h), email-bound invitation tokens.

## 2. Employee Quick-Start
- Sign in at `/login` (with TOTP or recovery code if MFA is enabled).
- View assigned projects and tasks (`/projects`, `/tasks-management`), submit progress updates, comments, and attachments.
- Submit leave requests (`/leave`), clock in/out (`/attendance`), and view personal payslips (`/payroll`) where entitled by the workspace plan.

## 3. AI Agents Capabilities & Limitations
TaskTune AI includes five internal FastAPI agents orchestrated exclusively through the authenticated `.NET 10` API:
1. **Chatbot (`agent1_chatbot`)** — answers from authorized workspace context and granted Knowledge Base collections; refuses out-of-scope or ungrounded queries.
2. **Task Guidance (`agent2_task_guidance`)** — provides actionable guidance from persisted task/dependency/deadline records without mutating task state directly.
3. **Progress Tracking (`agent3_progress_tracking`)** — summarizes persisted status history and distinguishes reported progress from inferred estimates.
4. **Report Agent (`agent4_Report_Agent`)** — summarizes deterministic backend SQL aggregations; never invents numeric KPIs.
5. **Email Agent (`agent5_email`)** — drafts communications from authorized context; requires human approval (with requester/approver separation) before outbox dispatch.

**Metering & BYOK:** Tenants configure their own provider keys (BYOK) encrypted at rest via `AISecrets:EncryptionKey`. Every AI/embedding call reserves monthly quota atomically before provider egress; missing provider usage remains `"not reported"` (`null`) and retains the conservative reservation.

## 4. Billing, Usage, Export & Account Closure
- **Usage & Plans:** Workspace admins view active seats (including pending invitations), storage bytes, monthly AI token reservations/usage, and invoices in `/admin/usage-billing`.
- **Data Export:** Admins can request tenant data exports via `TenantExportController` (secrets and private keys are stripped).
- **Account Closure & Retention:** Tenant suspension/closure is handled via `TenantLifecycleService` with audit logging; deletion propagates across SQL records, private blobs, and Qdrant vectors per retention policy.

## 5. Support, Escalation & Demo Environment Policy
- **Support & Incident Escalation:** To be staffed with named L1/L2/On-Call contacts prior to `GO`.
- **Demo Data Isolation:** Demo/sample data must only be seeded into a dedicated, clearly labeled demo tenant—never into production or customer databases.
