# TaskTune AI

TaskTune is a **multi-tenant SaaS productivity and work-management platform** combining projects, tasks, collaboration, organization hierarchy, knowledge management (EU D1 FTS5 lexical search), and provider-agnostic BYOK AI-assisted workflows.

[![License: MIT](https://img.shields.io/badge/License-MIT-emerald.svg)](LICENSE)
[![React 19](https://img.shields.io/badge/React-19-61DAFB.svg)](https://react.dev/)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers%20Free-F38020.svg)](https://workers.cloudflare.com/)

> **Authoritative Documentation:** See **[PROJECT_MASTER_REPORT.md](PROJECT_MASTER_REPORT.md)** for the complete product vision, architecture, database schema, API inventory, security model, risk register, R1–R15 status, staging evidence, Git branch strategy, and roadmap.

## Repository Identity

- **GitHub:** https://github.com/Kyrollo/tasktune-ai
- **Local Branches:** `main` (stable baseline `304075a`) · `development` (active work `248b4fe`)
- **Persistent EU Staging:** https://tasktune-saas-staging.es2-feasibility.workers.dev *(synthetic tenants only; `$0.00` Workers Free)*

## Current Status

| Gate | Status |
|---|---|
| Local Implementation (`R1–R8`) | **COMPLETE (`PASS`)** |
| EU Staging Deployment (`R9`) | **DEPLOYED (`PASS`)** |
| Staging Acceptance (`R10`) | **PARTIAL PASS** *(CPU dashboard telemetry, human Turnstile solve, FTS5 logical backup open)* |
| EU Private Beta (`R11`) | **NOT READY** *(legal/GDPR/DPA, domain, interactive Platform Admin MFA, Arabic review open)* |
| Production (`R13`) | **NOT READY** *(clean-room EU D1, pentest, Go-Live sign-off not started)* |

Paid features (`R2` attachments, live billing, live transactional email, semantic vector search, platform-managed AI keys) are **intentionally disabled** under the `$0.00` budget.

## Local Development

```powershell
# Frontend (React 19 + Vite)
cd tasktune-frontend
npm.cmd ci
npm.cmd run dev

# Worker Gateway tests (offline SQLite D1 adapter)
node --test workers/*/tests/*.test.mjs workers/r4-2-gateway/tests/isolation/*.test.mjs

# Python tests (scripts + 5 LangGraph agents)
.\.venv-remediation\Scripts\python.exe -m pytest scripts/tests/ tasktune-agents/tests/ -q

# Frontend checks
cd tasktune-frontend
npm.cmd run lint
npx.cmd vitest run
npm.cmd run build
```

See [AGENTS.md](AGENTS.md) for engineering rules and [PROJECT_MASTER_REPORT.md](PROJECT_MASTER_REPORT.md) for full runbooks and architecture.

## License

Released under the [MIT License](LICENSE). Commercial distribution and third-party dependency obligations require separate legal review prior to commercial launch.
