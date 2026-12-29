# Centralized Deployment and Release Strategy — Cloudflare (Revision 3)

**Status:** REVISION 3 — `pages.dev` & `workers.dev` FREE TIER · **Date:** 2026-12-21
**Parent:** [Master Plan](TASKTUNE_ENTERPRISE_SCALABILITY_MASTER_PLAN.md)
*Revision 2 container/registry/canary strategy is archived in `_revision-2-archive/CENTRALIZED_DEPLOYMENT_AND_RELEASE_STRATEGY.md`.*

> [!IMPORTANT]
> **No automatic production deployment.** Every production release requires: (1) all phase & E2E gates `PASS`, (2) zero unresolved Sev-0/Sev-1 defects, (3) verified `$0` Free-plan account state (no R2, no Paid plan), and (4) **explicit owner approval**.

## 1. Environments & Domains (Zero Domain-Purchase Cost)

| Environment | Frontend (Cloudflare Pages) | Core API Worker | Python Agent Workers (1–5) | D1 DB | Secrets Scope |
|---|---|---|---|---|---|
| **Local Dev** | `localhost:5173` (Vite) | `wrangler dev` | `pywrangler dev` / local CPython | Local SQLite | `.dev.vars` (gitignored!) |
| **Preview / Staging** | `preview.<proj>.pages.dev` | `tasktune-api-staging.<acct>.workers.dev` | `tasktune-agent*-staging` (Service Binding) | `tasktune-staging` | Staging secrets (`wrangler secret put --env staging`) |
| **Production (Pilot)** | `<proj>.pages.dev` | `tasktune-api.<acct>.workers.dev` | `tasktune-agent*` (private Service Binding only) | `tasktune-prod` | Production secrets (`wrangler secret put --env prod`) |

*Custom domains are optional future additions only if the owner already owns a domain or explicitly approves purchasing one.*

## 2. Deployment Pipeline Flow (One Codebase, All Tenants)

```mermaid
flowchart LR
  PR[PR / Branch] --> CI["GitHub CI: lint, unit, D1 batch tests,<br/>TI static lint, secret scan, license/SBOM"]
  CI --> PREV["Deploy Preview (owner-authorized)<br/>1. Record D1 bookmark<br/>2. d1 migrations apply (staging)<br/>3. Deploy Python Agent Workers<br/>4. Deploy TS/Hono API Worker<br/>5. Deploy Pages preview"]
  PREV --> GATE["Real Runtime + Integration +<br/>TI-01..17 / TI-CF-01..06 + Playwright E2E"]
  GATE --> APPROVE{"Explicit Owner<br/>Production Approval"}
  APPROVE -->|Approved| PROD["Deploy Production (same order)<br/>+ post-deploy smoke checks"]
  GATE -->|Fail| STOP["NO-GO: Fix & Retest"]
  PROD -->|Smoke Fail| RB["Rollback Worker/Pages version<br/>+ D1 Time Travel if needed"]
```

## 3. Configuration, Secrets & Build Order

1. **Build Configuration:**
   - **Frontend (Pages):** Root `tasktune-frontend`, build `npm run build`, output `dist`, env `VITE_API_BASE_URL=https://<api-worker>.workers.dev/api`, `_redirects` (`/* /index.html 200`), `_headers` (strict CSP, HSTS, `X-Frame-Options: DENY`, `nosniff`).
   - **Core API (TS/Hono):** `wrangler.toml` with explicit `[env.staging]` and `[env.production]`, compatibility date pinned, zero secrets in TOML.
   - **Python Agents (1–5):** `pyproject.toml` + `wrangler.toml` with `compatibility_flags = ["python_workers"]` `[P14]`, excluding `uvicorn` and unused `imap-tools`. Built/deployed via `pywrangler` (`uv` + Node).
2. **Secrets Management (`wrangler secret put`):**
   - Separate keys per environment: `JWT_SECRET_KEY`, `AI_SECRETS_ENCRYPTION_KEY`, `AI_SECRETS_KEYRING_JSON`, `AGENT_HMAC_SECRET`, `QUEUE_HMAC_SECRET`, `ADMIN_RECOVERY_KEY`.
   - Zero secrets in Git, `.dev.vars` gitignored, max 64 env vars/secrets per Worker (5 KB each) on Free `[P13]`.
3. **Strict Deployment Order:**
   1. **Record D1 Time Travel bookmark** (`wrangler d1 time-travel info <db>`) + export backup.
   2. **Apply backward-compatible (expand-only) D1 migrations** (`wrangler d1 migrations apply`).
   3. **Deploy Python Agent Workers** (verify internal health endpoint via binding).
   4. **Deploy Core API Worker** (verify `/api/health/live` & `/api/health/ready`).
   5. **Deploy Cloudflare Pages** (`dist/` SPA).
   6. **Execute post-deploy smoke tests** (login, scoped CRUD, disabled upload `501`, health, correlation ID, quota ledger).

## 4. Rollback Strategy

- **API / Agent Worker:** `wrangler rollback <version-id>` (seconds; short edge propagation window `[P29]`).
- **Frontend (Pages):** Revert to prior deployment in Cloudflare Pages dashboard/CLI (100 recent + 30 d retained `[P27]`).
- **Database (D1):** Restore to pre-migration Time Travel bookmark (`7-day window`, `max 10 restores / 10 min` `[P20]`) — *only* if migration corrupted data; prefer additive/expand-only migrations so app rollback stays safe without DB restore.

## 5. GitHub & Branch Status Note (`D-14`)

Current repo `feat/production-remediation` (`12a7bd5`) has 21 unpushed commits and **Phases 8.2–8.13 are NOT started**. Changing GitHub branch-protection rules, pushing commits, or adding GitHub Actions deployment secrets requires **separate explicit owner approval**.
