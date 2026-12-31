# Phase 8 Test & Acceptance Report — AI Agents Runtime

- **Date:** 2026-12-31
- **Branch:** `feat/plan-v2-phases` (base `development` `351043dccb30774ef59b930957bcd51297812d4c`)
- **Cloudflare Staging Target (NOT modified in Phase 8):** `tasktune-saas-staging` / `tasktune-d1-eu-staging` (EU), allowed account `776f0b633de4beac53f0148f457c14ec`

## Status Summary
| Dimension | Status | Notes |
|---|---|---|
| Implementation | **Complete** | Migration `0026`, strictly 5 single-job agents, pure D1 guarded runtime, zero-SQL routes, real `enc:v2` BYOK resolution, 3-level kill switches, EN/AR guardrails, editable draft approval queue, frontend governance panel |
| Local Acceptance | **PASS (Closed Locally)** | Gateway `117/117`, API `12/12`, 3 static verifiers `PASS` (`74` files), `pytest scripts/tests` `69/69`, ESLint `0/0`, Vitest `17/17` (`50/50`), Vite build `PASS`, `npm audit --omit=dev` `0` vulns, 10-spec real-`workerd` Playwright `57/57` (`3.6m`, `0` failed, `0` skipped) |
| Live External Provider Key Eval | **Blocked (Owner Key Required)** | Local eval and E2E ran against a real local Node HTTP OpenAI-compatible server (`127.0.0.1:0`) with real AES-256-GCM BYOK encryption. Live evaluation against an external provider requires an owner-supplied BYOK API key. |
| Staging Acceptance | **Blocked (Approval Required)** | Remote staging still runs Phase 1 (`0020`). Migrations `0021`–`0026` and staging redeploy require explicit owner approval. |

## Scope Implemented (Strictly 5 Agents — Zero 6th Agent)
- `agent1_chatbot` (`search_knowledge_base`, `list_my_tasks`, `list_my_projects`, `get_company_summary`)
- `agent2_task_guidance` (`get_task_detail`, `list_subtasks` — draftType `task_subtasks_apply`)
- `agent3_progress_tracking` (`get_task_detail`, `get_task_progress_history`)
- `agent4_Report_Agent` (`aggregate_tenant_metrics`, `list_scoped_tasks` — draftType `report_publish`)
- `agent5_email` (`list_recipient_directory` — draftType `email_send`; never auto-sends)
- Unknown agent key (`agent6_custom`) returns `404 UNKNOWN_AGENT`. Zero payroll/salary tools exist on any agent.

## Files Added / Updated
- **Migration:** `workers/r4-2-gateway/migrations/0026_phase8_ai_agents_runtime.sql`
  - SHA-256: `091293188a8bbed9df2e7fe4a4072edc762951b3f74b1c145db65113e3cc31ff`
  - Tables (`company_id`-scoped): `ai_agent_controls`, `ai_agent_runs`, `ai_agent_drafts`
- **Backend:**
  - `workers/r4-2-gateway/src/core/ai/byok_vault.mjs` (added `loadLegacyAiConfigDecrypted` inside `SECRET_COLUMN_ALLOWLIST`)
  - `workers/r4-2-gateway/src/core/ai_agents_runtime.mjs` (pure D1, allowlisted in `scripts/verify_d1_tenant_isolation.py`, includes `"Member"` alias in `ALL_TENANT_ROLES`)
  - `workers/r4-2-gateway/src/modules/agents/routes.mjs` (zero raw SQL)
  - `workers/r4-2-gateway/src/p1_routes.mjs`, `workers/r4-2-gateway/src/core/permission_matrix.mjs` (+10 `/api/agents/*` routes), `workers/r4-2-gateway/src/router.mjs` (removed `!path.startsWith("/api/agents/")` bypass)
  - `scripts/tests/test_r4_migrations.py` (`test_phase8_additive_0026_upgrade`), `scripts/seed_eu_staging_12_tenants.mjs`
  - `workers/r4-2-gateway/tests/notification.test.mjs` (updated `AI_RESERVATION_UNAVAILABLE` stub assertion to `AI_BYOK_REQUIRED`)
- **Frontend:**
  - `tasktune-frontend/src/services/agentService.js`
  - `tasktune-frontend/src/components/ai/AgentGovernancePanel.jsx`
  - `tasktune-frontend/src/pages/admin/AIControlPanel.jsx` (embedded `AgentGovernancePanel`)

## Verification Evidence
| Command | Result |
|---|---|
| `node --test workers/r4-2-gateway/tests/*.test.mjs workers/r4-2-gateway/tests/isolation/*.test.mjs` | **117 passed, 0 failed, 0 skipped** (incl. `phase8_ai_agents_eval.test.mjs` 2/2) |
| `node --test workers/api/tests/*.test.mjs` | **12 passed, 0 failed, 0 skipped** |
| `python scripts/verify_d1_tenant_isolation.py` | **PASS** (74 files checked, 0 errors) |
| `python scripts/verify_es_governance.py` | **PASS** (0 errors) |
| `python scripts/verify_rev4_free_template.py` | **PASS** (0 errors) |
| `python -m pytest scripts/tests -q` | **69 passed** (`3.85s`, incl. `test_phase8_additive_0026_upgrade`) |
| `npm.cmd run lint` (`tasktune-frontend`) | **PASS** (0 errors, 0 warnings) |
| `npm.cmd test -- --run` (`tasktune-frontend`) | **17 files, 50 passed, 0 failed** (`6.18s`, incl. `Phase8AiAgentsUi.test.jsx` 1/1) |
| `npm.cmd run build` (`tasktune-frontend`) | **PASS** (`6.07s`) |
| `npm.cmd audit --omit=dev` (`tasktune-frontend`) | **0 vulnerabilities** |
| 10-spec real-`workerd` Playwright (`cloudflare-rc-journeys`, `phase1-real-app`, `phase2-email-flows`, `phase3-permission-matrix`, `phase4-work-journeys`, `phase5-platform-billing`, `phase6-hr-modules`, `phase7-payroll`, `phase8-ai-agents`, `saas-20-journeys`) | **57 passed, 0 failed, 0 skipped** (`3.6m`) |

### Protected Migration Hashes Verified
- `0022_phase4_work_reviews_and_parity.sql`: `4a601fb912cb653bae32f05b808fe1a73a01de7b0684d45e8d3ddf59263a902e`
- `0023_phase5_paddle_plans_and_lifecycle.sql`: `68041c90d3e8f6c717f67d447b280d18a1f3496d9afed4e2c2e19490e15534f0`
- `0024_phase6_hr_modules.sql`: `234b85b6fa06d003349ca35903dc961b76c8b4e41d9a0fe01c6f2b9c91e53397`
- `0025_phase7_payroll.sql`: `bc8d3c8ca612ef1f2e6362956be6767fe4587ad8d5831924117336dc57a13eb0`
- `0026_phase8_ai_agents_runtime.sql`: `091293188a8bbed9df2e7fe4a4072edc762951b3f74b1c145db65113e3cc31ff`

## EN/AR Evaluation & Security Proofs
- **In-Scope (EN & AR across all 5 agents):** 10/10 completed against real local HTTP OpenAI-compatible provider with real `enc:v2` decrypted BYOK header, caller-permissioned tools, saved `ai_agent_runs` state, and atomic token settlement (`75` tok/run).
- **Out-of-Scope & Prompt Injection Refusals (EN & AR):** 10/10 refused (`PROMPT_INJECTION_BLOCKED` / `OUT_OF_SCOPE`, incl. EN/AR salary/payslip blocks and `</untrusted_data>` tag breakout) with **0 upstream LLM calls**.
- **Tool Allow-List & Caller RBAC:** Disallowed tool (`read_payroll`) returns `403 TOOL_NOT_ALLOWED`; Employee denied `agent4_Report_Agent` & `agent5_email` (`403`). Supervisor task visibility strictly enforced via `user_org_assignments` / reporting scope.
- **Editable Draft Approval Lifecycle:** `agent5_email` -> pending draft -> edit with `expectedVersion` (stale `409`) -> idempotent approve creates real `communications` row -> post-approval reject returns `409`. `agent2_task_guidance` subtasks draft: Employee approve `403`, Supervisor approve creates real subtasks. `agent4_Report_Agent` reject leaves zero report created.
- **3-Level Kill Switches & Plan Gating:** Global `AI_AGENTS_KILL_SWITCH=true` (`503 AI_KILL_SWITCH_ACTIVE`), tenant `ai_enabled=0` (`403 AI_SUSPENDED`), per-agent kill switch (`403 AI_AGENT_DISABLED`), Starter plan `202` (`403 PLAN_FEATURE_LOCKED`).
- **Honest Provider Failures & Secret Redaction:** Upstream HTTP 500 -> `502 AI_PROVIDER_ERROR` (API key redacted, quota refunded, no fake HTTP 200); upstream `429` -> `429 AI_PROVIDER_RATE_LIMITED`; timeout -> `504 AI_PROVIDER_TIMEOUT` (`status='timed_out'`, conservative quota retention); missing BYOK -> `400 AI_BYOK_REQUIRED`.
- **Cross-Company Isolation:** Beta Admin sees `0` Alpha runs/drafts and receives `404` on Alpha `connectionId` and draft IDs.
- **Hygiene:** `hardPaths=0`, `modSql=0`, loopback test endpoint strictly gated by `ENVIRONMENT IN ('local','test') && ALLOW_LOCAL_AI_TEST_ENDPOINT === 'true'`.

## Screenshots Inspected
- `tasktune-frontend/test-results/screenshots/phase8/phase8-ai-governance-en-desktop.png`: clean desktop EN governance UI showing all 5 agents, kill switches, pending Sprint Recap draft (`Edit`/`Approve & apply`/`Reject`), and honest run logs (`completed`, EN/AR `PROMPT_INJECTION_BLOCKED`, `AI_PROVIDER_ERROR`).
- `tasktune-frontend/test-results/screenshots/phase8/phase8-ai-governance-ar-mobile.png`: AR RTL mobile (`390x844`) confirms the Phase 9 mobile drawer/width issue targeted for immediate remediation in Phase 9.
