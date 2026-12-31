# TaskTune AI

TaskTune AI is a **multi-tenant B2B SaaS productivity, work-management, HR, and payroll platform** combining projects, tasks, collaboration, org hierarchy, attendance/leave/workforce, configurable payroll, knowledge management (EU D1 FTS5 lexical search), and provider-agnostic BYOK AI-assisted workflows.

[![License: MIT](https://img.shields.io/badge/License-MIT-emerald.svg)](LICENSE)
[![React 19](https://img.shields.io/badge/React-19-61DAFB.svg)](https://react.dev/)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers%20Free-F38020.svg)](https://workers.cloudflare.com/)

## Repository Identity

- **GitHub:** https://github.com/Kyrollo/tasktune-ai
- **Active Integration Branch:** `development`
- **Cloudflare Staging (EU-27, `$0.00` Workers Free):** `tasktune-saas-staging` (`https://tasktune-saas-staging.es2-feasibility.workers.dev`, D1 `tasktune-d1-eu-staging`, migrations `0001`–`0027`, synthetic QA tenants only)
- **Production:** Not deployed (`NOT READY` — see [PRODUCTION_READINESS_REPORT.md](docs/release/PRODUCTION_READINESS_REPORT.md))

## Documentation Index

- **Architecture:** [SYSTEM_ARCHITECTURE.md](docs/architecture/SYSTEM_ARCHITECTURE.md) · [DATA_FLOW.md](docs/architecture/DATA_FLOW.md) · [ARCHITECTURE_DECISIONS.md](docs/architecture/ARCHITECTURE_DECISIONS.md)
- **Security & Isolation:** [SECURITY_ARCHITECTURE.md](docs/security/SECURITY_ARCHITECTURE.md) · [SECURITY_CONTROLS_MATRIX.md](docs/security/SECURITY_CONTROLS_MATRIX.md) · [TENANT_ISOLATION_TESTS.md](docs/security/TENANT_ISOLATION_TESTS.md)
- **Database:** [DATABASE_ARCHITECTURE.md](docs/database/DATABASE_ARCHITECTURE.md) · [MIGRATION_STRATEGY.md](docs/database/MIGRATION_STRATEGY.md)
- **Design & UX:** [DESIGN_SYSTEM.md](docs/design/DESIGN_SYSTEM.md) · [UX_DECISIONS.md](docs/design/UX_DECISIONS.md) · [VISUAL_REGRESSION_REPORT.md](docs/design/VISUAL_REGRESSION_REPORT.md)
- **Performance & Capacity:** [CAPACITY_PLAN.md](docs/performance/CAPACITY_PLAN.md) · [QUERY_AUDIT_REPORT.md](docs/performance/QUERY_AUDIT_REPORT.md) · [LOAD_TEST_REPORT.md](docs/performance/LOAD_TEST_REPORT.md)
- **Operations & SRE:** [INCIDENT_RESPONSE.md](docs/operations/INCIDENT_RESPONSE.md) · [BACKUP_AND_RECOVERY.md](docs/operations/BACKUP_AND_RECOVERY.md)
- **Release & Planning:** [DEMO_REMOVAL_REPORT.md](docs/release/DEMO_REMOVAL_REPORT.md) · [PRODUCTION_READINESS_REPORT.md](docs/release/PRODUCTION_READINESS_REPORT.md) · [enterprise-phases.md](docs/test-reports/enterprise-phases.md) · [CONTRIBUTING.md](CONTRIBUTING.md)

## Active Runtime Boundaries (`$0.00` Budget)

- **Workers Free ONLY:** Paid bindings (`R2`, `Queues`, `Vectorize`, `Workflows`, `Hyperdrive`, `Containers`, `AI`) are disabled.
- **External Integrations (Honest Disabled States):** Live Paddle checkout/webhooks (`BILLING_PROVIDER=disabled`), live Resend transactional email (`EMAIL_PROVIDER=disabled`), and platform-managed LLM keys (`PLATFORM_AI_KEYS_ENABLED=false`, returning `400 AI_BYOK_REQUIRED`) are intentionally disabled until external credentials are supplied.
- **Legacy Archive:** `tasktune-backend/` (`.NET 10` + SQL Server) is preserved as reference only; never run `setup_database.sql` (guarded with `SET NOEXEC ON`).

## Local Development & Verification

```powershell
# Worker Gateway (offline SQLite D1 harness)
node --test workers/r4-2-gateway/tests/*.test.mjs workers/r4-2-gateway/tests/isolation/*.test.mjs

# Static Isolation, Parity, Free-Tier Template & Governance Verifiers
python -m pytest scripts/tests -q
python scripts/verify_d1_tenant_isolation.py
python scripts/verify_api_parity_inventory.py
python scripts/verify_rev4_free_template.py
python scripts/verify_es_governance.py

# Frontend (React 19 + Vite + Vitest + Playwright)
cd tasktune-frontend
npm.cmd ci
npm.cmd run lint
npm.cmd test
npm.cmd run build
```

See [AGENTS.md](AGENTS.md) and [CONTRIBUTING.md](CONTRIBUTING.md) for engineering standards, security non-negotiables, and migration rules.

## License

Released under the [MIT License](LICENSE). Commercial distribution and third-party dependency obligations require separate legal review prior to commercial launch.
