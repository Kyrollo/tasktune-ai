## Summary
- Describe the business problem and technical change.

## Scope & Architecture
- [ ] Backend (.NET 10 `TaskTune.API` / `TaskTune.Infrastructure`)
- [ ] Database SQL migration added in `tasktune-backend/Script Database/Migrations/` and registered in `docs/engineering/MIGRATION_REGISTRY.md`
- [ ] Python AI Agents (`tasktune-agents/`)
- [ ] React Frontend (`tasktune-frontend/`)

## Security & Multi-Tenancy Checklist
- [ ] Tenant isolation (`CompanyId` query filter + authorization check) verified
- [ ] No hardcoded secrets, mock fallbacks, or SSRF-exposed configuration fields
- [ ] Endpoint authorization audit (`docs/security/endpoint-authorization-audit.md`) updated if controllers/attributes changed

## Verification Evidence
- `dotnet build` / `dotnet test`:
- `python -m pytest tasktune-agents/tests`:
- `npm.cmd run lint && npm.cmd test && npm.cmd run build`:
