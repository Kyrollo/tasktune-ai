# HR, SaaS and AI usage deployment notes

This guide describes the HR, SaaS and AI usage foundation. Current release status and verification evidence live in [IMPLEMENTATION_STATE.md](engineering/IMPLEMENTATION_STATE.md). These modules do not by themselves indicate that the application is production-ready or that payment collection is enabled.

## 1. Before deployment

1. Take a full SQL Server backup and test the migrations against a restored copy.
2. Deploy the .NET 10 API build and Python/React services from the same release commit.
3. Configure the required secrets in the API host's secret store. Do not commit real values:
   - `ConnectionStrings__DefaultConnection`
   - `JwtSettings__SecretKey` (at least 32 bytes)
   - `AISecrets__EncryptionKey` (a separate base64-encoded 32-byte key; preserve it across restarts and encrypted backups)
   - `PlatformAdmin__UserIdsCsv` or `PlatformAdmin__EmailsCsv` (server-side platform-operator allowlist; this is not a client API key)
   - `AgentServices__ServiceApiKey` (same value for the API and the internal Python agent services)
   - `JwtSettings__Issuer`, `JwtSettings__Audience`
   - `Cors__AllowedOrigins__0` and additional exact frontend origins as needed
4. Configure private persistent storage with enough capacity for `App_Data/private-uploads`. This directory must not be exposed as static web content and must be backed up according to the customer's retention policy.
5. Ensure agent services are reachable only through the private application network. Do not expose the agent ports directly to the public internet.

## 2. SQL migration order

The authoritative inventory, prerequisites, file checksums, tracking behavior and rerun guidance are in [MIGRATION_REGISTRY.md](engineering/MIGRATION_REGISTRY.md). The current numbered sequence is the base schema for a fresh disposable database followed by migrations `002`–`004` and `006`–`022`; `005` is an intentional historical gap.

HR-specific schema changes are `015` employee access/reporting, `016` leave, `017` shifts/attendance, `018` system attendance capture, `019` workforce lifecycle, `020` payroll foundation and `021` HR entitlements. Apply them only in the context of the full registry order and the target database's verified schema state.

Migration `022` adds persisted MFA assurance to refresh-token sessions. Existing sessions default to not MFA-authenticated and privileged users must complete MFA at sign-in.

Every deployment still requires a verified backup and reviewed rehearsal. `setup_database.sql` drops and recreates `TaskTuneAIDatabase`; use it only for a new disposable database. Never use it as an upgrade or against the existing local/customer database.

## 3. First-time company setup

1. Log in as a company Admin or CEO and open **Leave Management**.
2. Configure the company's weekend days, company time zone (for example `Africa/Cairo`), add company holidays, create leave types and allocate annual balances to employees.
3. In **Attendance & Shifts**, create work shifts and assign them to employees with the correct weekdays and effective dates. HR can generate scheduled records for selected periods and reconcile missed shifts after the shift end plus grace period.
4. Open **HR Workforce** to manage recruitment applicants, onboarding tasks, performance goals, expense claims, assets, and benefit enrollments according to the employee/manager/HR access scope.
5. Open **Payroll** to create a pay period, enter employee pay components and deductions, approve the period, and mark approved payslips as paid. Tax and social-insurance amounts must be calculated from the applicable local rules outside TaskTune and entered by authorised payroll staff.
6. Open **Subscription & Usage** as a company Admin/CEO to view the assigned plan and current measured usage.
7. The platform operator assigns or changes a tenant plan through the secret-protected API:
   - `GET /api/platform/plans`
   - `PUT /api/platform/tenants/{companyId}/subscription`
   - Send the `X-Platform-Admin-Key` header using the `PLATFORM_ADMIN_API_KEY` secret.
8. Keep each AI provider encryption key stable. Changing `AI_PROVIDER_ENCRYPTION_KEY` makes existing encrypted provider keys unreadable unless the original key is restored or a controlled key-rotation migration is performed.

## 4. Current enforcement and metering behavior

- Server-side module entitlements are enforced for Core HR, Leave, Tasks, Projects, Reports and AI endpoints; frontend navigation is not the security boundary.
- HR workforce and payroll endpoints resolve active employee records within the signed-in company and, for employee/manager features, constrain records to self and the effective reporting tree.
- AI configuration supports per-agent provider/model/agent URL/endpoint/limits and encrypted provider keys. Supported adapters are Groq, OpenAI, Anthropic, and OpenAI-compatible APIs. Provider-specific calls remain dependent on valid provider credentials, account limits and network access.
- New employee creation checks the company's Core HR entitlement and active-seat limit.
- Chatbot, task guidance/recommendation, progress-analysis and AI report-generation requests reserve one monthly AI request against the tenant before the agent is called. A request attempt can count even when the downstream provider/agent later fails; this avoids quota bypass through concurrent retries.
- Task attachments are stored outside the public web root. Uploads check the storage limit and record a positive usage event; deletion records the matching negative storage event after metadata deletion.
- Usage event idempotency keys prevent a retry with the same key from being counted twice. Clients should send a unique `Idempotency-Key` header when retrying an AI request.
- CI now starts a disposable SQL Server instance for the workforce migration integration test and runs unit tests for payroll math and recruitment/workflow policies. AI adapter tests use mocked SDK clients and do not prove live provider availability.
- The monthly AI meter uses the UTC calendar month. Storage is accumulated as signed events. Active employee count is read from current active users.

## 5. Remaining commercial/production integrations

The subscription foundation does not yet initiate or receive real payments. Payment-provider checkout, verified webhook processing, invoice/receipt generation, plan self-service upgrades and dunning are still separate work. The platform operator endpoint is an internal control, not a payment gateway.

The HR workforce and payroll additions are foundational workflows, not a complete jurisdiction-certified HRIS/payroll product. Remaining work includes full ATS features (job requisitions, interview scheduling/feedback, offer documents and candidate communications), onboarding templates/document signing, performance review cycles and approval forms, benefit carrier integrations, receipt file upload/storage and accounting exports, payroll bank files and country-specific tax/social-insurance calculations, payroll reconciliation, attendance hardware/biometric connectors, and local statutory validation. Do not use the arithmetic-only payroll module as a statutory calculation engine.

Before selling to customers, run every migration against a restored production-like database, perform end-to-end tests against SQL Server, exercise tenant/role boundary cases, validate each configured AI provider with real credentials, configure HTTPS/private agent networking and persistent storage, complete a security review, and deploy through a monitored production environment. The CI build/test suite is not a production-readiness certification.
