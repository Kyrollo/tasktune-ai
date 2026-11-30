# TaskTune AI — Engineering Rules & Continuity Contract

## Canonical Branches & Workflow
- Canonical integration baseline: `main` (all SaaS feature work lands via reviewed PRs from `dev` or scoped feature branches such as `feat/*`).
- **Development workflow:** branch from `main` into `dev` (or a named feature branch), implement changes, then open a PR from `dev` → `main`. All three CI quality-gate jobs must pass before merge.
- **Branch protection on `main`:** direct pushes, force-pushes and branch deletion are blocked. PRs require passing CI status checks and at least one approved review.
- **Do NOT merge divergent historical branches blindly** (`main-reindex`, `implementation/secure-saas-foundation`, PR `#1`, or `work/phase1..7` remain archived reference only; any useful code is ported intentionally).

## Architecture Boundaries
- **API & Domain**: `tasktune-backend/TaskTuneAPI/` (`TaskTune.API`, `TaskTune.Application`, `TaskTune.Infrastructure`, `TaskTune.AttachmentMigration`, `TaskTune.Tests`) targeting `.NET 10`.
- **Database**: SQL Server is the source of truth (`dbo.SchemaMigrations` tracks idempotent ordered scripts in `tasktune-backend/Script Database/Migrations/`). Every new schema change requires both matching EF Core entity/mapping updates in `TaskTuneDbContext` and an idempotent numbered SQL script.
- **AI Microservices**: `tasktune-agents/` (`agent1_chatbot`, `agent2_task_guidance`, `agent3_progress_tracking`, `agent4_Report_Agent`, `agent5_email`) protected by `X-TaskTune-Service-Key` via `agent_security.py` and shared `tasktune_shared/` guards. Never return fake HTTP `200` fallback data when providers fail. Tenant-configured LLM URLs must use the DNS-pinning safe HTTP clients; private destinations are denied unless an operator explicitly allows exact host-to-IP pairs.
- **Frontend**: `tasktune-frontend/` (React + Vite + Vitest + React Testing Library). All enums, error handling, loading states, and role/entitlement gates must match backend API contracts.

## Multi-Tenancy & Security Non-Negotiables
1. Every tenant-scoped EF entity must enforce `!e.IsDeleted` and `e.CompanyId == _tenantContext.CompanyId` (fail closed when `CompanyId` is missing).
2. Any `IgnoreQueryFilters()` call requires explicit `CompanyId` filtering in the query and platform-admin or auth/background-worker justification.
3. Never commit secrets, JWT keys, AES keys, webhook secrets, database dumps, `.mdf`/`.ldf`, `.env`, or `logs/`. Store local API secrets in `dotnet user-secrets` (`tasktune-api-local-development`) and agent keys in gitignored `tasktune-agents/.env`.
4. Always run atomic AI quota reservation BEFORE calling Python agents, and settle/refund actual usage cleanly.

## Verification Gate (Required Before Any Completion Claim)
```powershell
# Backend (.NET 10, SQL Server tests when TASKTUNE_SQLSERVER_TEST_CONNECTION is set)
dotnet build tasktune-backend/TaskTuneAPI/TaskTune.slnx --configuration Release
dotnet test tasktune-backend/TaskTuneAPI/TaskTune.Tests/TaskTune.Tests.csproj --configuration Release

# Python Agents (all 5 services + shared modules)
python -m compileall -q tasktune-agents
python -m pytest tasktune-agents/tests -v

# Frontend
cd tasktune-frontend
npm.cmd run lint
npm.cmd test
npm.cmd run build
```
