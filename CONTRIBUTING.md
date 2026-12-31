# Contributing to TaskTune AI

Thank you for contributing to TaskTune AI. Follow these repository standards and verification gates for every pull request.

## 1. Branching & Workflow

- Target integration branch for active work: `development` (open reviewed PRs into `development` or `main` per branch protection rules).
- Never force-push or push directly to `main`.
- Never commit secrets, `.env` files, database dumps, `.mdf`/`.ldf`, `/artifacts/`, root-level `/*.patch`, screenshots, or logs.

## 2. Multi-Tenancy, Security & Database Non-Negotiables

1. **Tenant Isolation:** Derive `company_id` strictly from verified session/token context — never from request body, query string, path, or unverified header.
2. **SQL Safety:** Use parameterized prepared statements, explicit column projections (zero `SELECT *`), static allowlisted table names, and bounded `LIMIT` / cursor pagination.
3. **Immutable Migrations:** Never edit migrations `0001`–`0026`. Add new idempotent numbered scripts (`0028_...sql`) with `schema_migrations` tracking and register their SHA-256 checksums in `scripts/tests/test_r4_migrations.py` and `workers/r4-2-gateway/migrations/manifest.json`.
4. **Never Run Destructive Local DB Scripts:** Do NOT run `tasktune-backend/Script Database/setup_database.sql` (guarded with `SET NOEXEC ON`).
5. **Security Controls:** Never weaken `PBKDF2-SHA256-100000`, TOTP MFA, CSRF, account lockout, Turnstile enforcement, Cloudflare Access, or CSP/security headers.
6. **Zero Demo Artifacts:** Never add demo login buttons, hardcoded credentials, or `sandbox`/`local_fake` fallbacks reachable in `staging` or `production`.

## 3. UI/UX & EN/AR RTL Standards

- Follow `docs/design/DESIGN_SYSTEM.md` (WCAG 2.2 AA contrast `>= 4.5:1`, crisp semantic borders, `.tabular-nums`, zero decorative neon gradients or emoji icons).
- Use logical CSS utilities (`ms-*`, `me-*`, `ps-*`, `pe-*`, `start-*`, `end-*`, `text-start`) and `src/utils/formatters.js` (`Intl`) for full English (LTR) + Arabic (RTL) parity.
- Every standalone and authenticated page must render an exact single `<main id="main-content">` landmark; every icon-only `<button>` must include an `aria-label`.

## 4. Required Verification Gate

```powershell
# Worker Gateways (offline SQLite D1 harness)
node --test workers/r4-2-gateway/tests/*.test.mjs workers/r4-2-gateway/tests/isolation/*.test.mjs

# Static Tenant Isolation, Parity, Template & Governance Checks
python -m pytest scripts/tests -q
python scripts/verify_d1_tenant_isolation.py
python scripts/verify_api_parity_inventory.py
python scripts/verify_rev4_free_template.py
python scripts/verify_es_governance.py

# Frontend
cd tasktune-frontend
npm.cmd run lint
npm.cmd test
npm.cmd run build
```

## 5. Key Documentation

- [System Architecture](docs/architecture/SYSTEM_ARCHITECTURE.md)
- [Security Architecture](docs/security/SECURITY_ARCHITECTURE.md)
- [Security Controls Matrix](docs/security/SECURITY_CONTROLS_MATRIX.md)
- [Database Architecture](docs/database/DATABASE_ARCHITECTURE.md)
- [Migration Strategy](docs/database/MIGRATION_STRATEGY.md)
- [Design System](docs/design/DESIGN_SYSTEM.md)
- [Incident Response & Runbooks](docs/operations/INCIDENT_RESPONSE.md)
- [Backup & Recovery](docs/operations/BACKUP_AND_RECOVERY.md)
