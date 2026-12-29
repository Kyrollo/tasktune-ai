# TaskTune AI — Enterprise Scalability Plan Master Plan (Revision 3)

**Architecture:** Cloudflare-Only Hybrid (`TS/Hono` Core API + `Python` Agent Workers) · **Recurring Cost:** **Strict `$0.00/month`** · **External LLM / BYOK:** **All 11 Providers Preserved**
**Status:** **REVISION 3 — AUTHORIZED PLANNING BASELINE; IMPLEMENTATION AUTHORIZED PHASE-BY-PHASE (`ES-0` → `ES-2` Gate; NO deploys, NO Git commits/pushes, NO Cloudflare provisioning without separate approval)**
**Date:** `2026-12-21` · **Repo:** `Kyrollo/tasktune-ai` (`E:\TaskTune\tasktune-ai-remediation`, branch `feat/production-remediation`, HEAD `12a7bd5`, `21` unpushed commits)
**Archive:** Revision 2 preserved byte-for-byte in [`_revision-2-archive/`](_revision-2-archive/ARCHIVE_MANIFEST.json)

---

## 1. Complete 18-Document Revision 3 Package

| # | Document | Focus |
|---|---|---|
| 1 | `TASKTUNE_ENTERPRISE_SCALABILITY_MASTER_PLAN.md` | This master plan |
| 2 | [CURRENT_ARCHITECTURE_AND_BOTTLENECK_ASSESSMENT.md](CURRENT_ARCHITECTURE_AND_BOTTLENECK_ASSESSMENT.md) | Verified repo state, 45 controllers / 235 actions, 5 Python agents, code blockers `CB-01..CB-10` |
| 3 | [MULTI_TENANT_ISOLATION_ARCHITECTURE.md](MULTI_TENANT_ISOLATION_ARCHITECTURE.md) | App-enforced D1 isolation (no RLS), threat model, **23 Sev-0 families (`TI-01..17` + `TI-CF-01..06`)** |
| 4 | [DATABASE_SCALABILITY_AND_PERFORMANCE_PLAN.md](DATABASE_SCALABILITY_AND_PERFORMANCE_PLAN.md) | SQL Server + EF Core → D1 migration, 43 entities, `W1–W5` `db.batch()` workloads |
| 5 | [INFRASTRUCTURE_AND_RESOURCE_CAPACITY_PLAN.md](INFRASTRUCTURE_AND_RESOURCE_CAPACITY_PLAN.md) | Free-tier topology (`pages.dev`/`workers.dev`), resource limits, pilot vs 12m/24m |
| 6 | [LOAD_AND_STRESS_TESTING_STRATEGY.md](LOAD_AND_STRESS_TESTING_STRATEGY.md) | Quota-safe `L1–L10` scenarios, fairness (`Jain ≥ 0.90`), burst/quota-exhaustion tests |
| 7 | [HIGH_AVAILABILITY_AND_DISASTER_RECOVERY_PLAN.md](HIGH_AVAILABILITY_AND_DISASTER_RECOVERY_PLAN.md) | Provisional pilot **RTO 24 h / RPO 24 h**, Time Travel 7d, failure matrix |
| 8 | [OBSERVABILITY_AND_OPERATIONS_PLAN.md](OBSERVABILITY_AND_OPERATIONS_PLAN.md) | Zero-cost Workers Logs, Analytics, quota ledger (70/85/95 %), runbooks `RB-01..07` |
| 9 | [CENTRALIZED_DEPLOYMENT_AND_RELEASE_STRATEGY.md](CENTRALIZED_DEPLOYMENT_AND_RELEASE_STRATEGY.md) | Preview/Prod rollout order, secrets, rollback, owner approval gate |
| 10 | [ARCHITECTURE_DECISION_RECORDS.md](ARCHITECTURE_DECISION_RECORDS.md) | Active **`CFADR-001..010`** + superseded Rev 2 `ESADR-001..012` |
| 11 | [IMPLEMENTATION_PHASES_AND_ACCEPTANCE_CRITERIA.md](IMPLEMENTATION_PHASES_AND_ACCEPTANCE_CRITERIA.md) | Restructured **`ES-0..ES-12`** with hard **ES-2 Feasibility Gate** |
| 12 | [AEKB_RESEARCH_AND_EVIDENCE_INDEX.md](AEKB_RESEARCH_AND_EVIDENCE_INDEX.md) | AEKB V3.7 (`E1–E21`) + Rev 2 docs (`P1–P12`) + **Cloudflare docs (`P13–P29`)** |
| 13 | [REVISION_CHANGELOG.md](REVISION_CHANGELOG.md) | Rev 2 → Rev 3 comparison, file list, verification results, Git/hash status |
| 14 | [CLOUDFLARE_HYBRID_TARGET_ARCHITECTURE.md](CLOUDFLARE_HYBRID_TARGET_ARCHITECTURE.md) | Full architecture & Mermaid diagrams (topology, sync, async) |
| 15 | [CLOUDFLARE_COMPATIBILITY_MATRIX.md](CLOUDFLARE_COMPATIBILITY_MATRIX.md) | Every controller domain, package & `.pyd` native extension audit |
| 16 | [CLOUDFLARE_FREE_TIER_COST_AND_QUOTA_MODEL.md](CLOUDFLARE_FREE_TIER_COST_AND_QUOTA_MODEL.md) | Exact Free quotas, R2 exclusion proof, 3-scenario model, `$0` guardrails |
| 17 | [CLOUDFLARE_REAL_TESTING_AND_RELEASE_GATES.md](CLOUDFLARE_REAL_TESTING_AND_RELEASE_GATES.md) | Testing Levels A–G, 11-field component gates, final E2E Go/No-Go criteria |
| 18 | [EXTERNAL_LLM_AND_BYOK_PRESERVATION_PLAN.md](EXTERNAL_LLM_AND_BYOK_PRESERVATION_PLAN.md) | All 11 external LLM providers, `enc:v1/v2` AES-GCM, SSRF redesign, Ollama limit |

---

## 2. Locked Owner Decisions (`D-01`, `D-02`, `D-03`, `D-06`, `D-14`)

| ID | Decision | Recorded Resolution in Revision 3 |
|---|---|---|
| **D-01** | Scale assumptions | **Pilot** (~5 tenants, 50 MAU, ~2k req/day) is immediate target. **12m:** 20 tenants, 500 MAU, 100 peak concurrent, 50 req/s peak, 2k AI/day. **24m:** 100 tenants, 3,000 MAU, 250 peak concurrent, 150 req/s peak, 25k AI/day. *(Planning assumptions — NOT measured capacity!)* |
| **D-02** | Hosting & `$0` budget | **Cloudflare ONLY, `$0.00/month` recurring.** Forbidden: AWS, Azure hosting, GCP, Oracle, Render, Railway, Fly.io, Supabase, Neon, external Redis/Qdrant, paid Cloudflare plans, Containers, domain purchases (`*.pages.dev`/`*.workers.dev` only). **R2 excluded** from `$0` pilot (requires checkout + automatic overage billing `[P21, P22]`). |
| **D-03** | Multi-tenancy | Shared deployment, shared D1 with explicit `company_id`, app-enforced isolation (**no RLS / no `SESSION_CONTEXT`**), composite FKs, DO-per-tenant counters, Vectorize pre-filter, HMAC envelopes, 23 Sev-0 families. No schema-per-tenant; no dedicated tenant infra in `$0` pilot. |
| **D-06** | Pilot RTO / RPO | Provisional **RTO = 24 h**, **RPO = 24 h** (targets, not SLA). Verified via D1 Time Travel (7 d Free `[P20]`) + manual exports in ES-11. Edge ≠ multi-region DB HA. |
| **D-14** | Git & Phase 8 | `feat/production-remediation` @ `12a7bd5` (21 unpushed); `feat/p2-ops-load-zap` @ `8dcf1be` untouched; Phase 8.1 scoped local pass / owner review pending; **Phases 8.2–8.13 NOT authorized / NOT started**. |

### Four Additional Mandatory Requirements (Incorporated)
1. **Password Security (`CFADR-005`):** Do **NOT** remove or replace `BCrypt` until a backward-compatible migration strategy (dual BCrypt verify + WebCrypto `PBKDF2-HMAC-SHA256` `100,000` iterations) is designed and benchmarked on the **actual Cloudflare Free runtime** in ES-2.
2. **External LLM Providers (`CFADR-003`):** Test **all 11** existing providers (`groq`, `openai`, `anthropic`, `gemini`, `mistral`, `openrouter`, `together`, `deepseek`, `azure_openai`, `ollama`, `custom`) including timeouts, retries, errors, key encryption (`enc:v1/v2`), redaction, cookies, and SSRF. Workers AI does **not** replace them.
3. **Python Agents (ES-2 Gate):** Test the **actual 5 Python agents** and real dependencies (`LangGraph`, `FastAPI`, `Pydantic`, `provider_egress.py`, `pypdf`, 23 transitive `.pyd` binaries). Test **Ollama** separately and document its private-LAN unreachability from Cloudflare edge.
4. **D1 Reliability (ES-2/ES-5):** Real tests for `db.batch()` atomicity, partial-failure rollback, concurrent bursts, and recovery across the **5 real TaskTune workloads (`W1–W5`)** — never CRUD-only prototypes.

---

## 3. Revision 2 → Revision 3 Architectural Shift

| Area | Revision 2 (Archived) | Revision 3 (Active) |
|---|---|---|
| Hosting / Cost | *(Superseded)* Managed containers (Azure Container Apps ref) + managed SQL | **Cloudflare Free ONLY (`$0.00/mo`)**; `*.pages.dev` & `*.workers.dev` |
| Backend Runtime | Keep `.NET 10` C# API | **Hybrid:** TypeScript/Hono Core API + Python Agent Workers (gated by ES-2) |
| Database / Isolation | SQL Server 2022 + RLS / `SESSION_CONTEXT` | **Shared D1 (SQLite)**, app-enforced DAL + composite FKs + lint (**no RLS**) |
| Counters / Cache | Split Redis (state + LRU) | **SQLite Durable Objects** (counters/limits) + KV (read-mostly config) |
| Vector / RAG | Qdrant `v1.13.4` (`is_tenant: true`) | **Cloudflare Vectorize** (5M stored-dim Free cap; EN+AR parity tested) |
| Files / Malware | Mandatory R2/S3 + ClamAV | **Deferred** (R2 checkout/overage risk; Containers N/A on Free) |
| Email / Recovery | External SMTP + outbox | **Admin-managed provisioning & recovery** (Free email verified-only) |
| LLM Inference | 11 BYOK providers in CPython | **All 11 BYOK providers preserved** (network wait = 0 ms Workers CPU!) |
| Pilot RTO / RPO | 5–15 min RPO / 30 min–4 h RTO (proposed) | **24 h RPO / 24 h RTO** (provisional pilot targets) |
| Observability | OTel Collector + Prometheus/Grafana | **Workers Logs + Analytics + D1/DO quota ledger** (`$0`) |

---

## 4. Major Risks & Unresolved Technical Blockers

| ID | Sev | Risk / Blocker | Status / Mitigation |
|---|---|---|---|
| **B-01** | **Critical** | `BCrypt` (`$2b$11$`) CPU vs **10 ms Free Worker limit** | Dual BCrypt/PBKDF2 verifier built locally in ES-2; **requires real Cloudflare Free runtime benchmark** (owner decision if BCrypt fails 10 ms). |
| **B-02** | **Critical** | `LangGraph` + **23 transitive `.pyd` native extensions** (`ormsgpack`, `xxhash`, `uuid_utils`, `jiter`, `tiktoken`, etc.) on Pyodide | Requires **real `pywrangler` lock/bundle & Free deploy test** in ES-2 (CLI not installed & provisioning unauthorized). |
| **B-03** | **High** | **`ollama`** private LAN (`http://localhost:11434/v1`) unreachable from Cloudflare edge | Preserved in `SUPPORTED_PROVIDERS`; Workers guard rejects loopback/LAN with clear message; requires tenant HTTPS tunnel if used. |
| **B-04** | **High** | **No D1 RLS / `SESSION_CONTEXT`** | Single DB-layer defense replaced by `TenantScopedD1Repository` + CI lint + **23 Sev-0 tests**. |
| **B-05** | **High** | **12m & 24m `D-01` scenarios exceed Free quotas** | 100k req/day (~33 min @ 50 req/s), 5M Vectorize stored dims (~13,020 @ 384d), 500 MB D1 DB (24m), 10k Queue ops/day (24m). Escalate to owner — never auto-upgrade. |
| **B-06** | **Med** | **R2 excluded / no ClamAV / verified-only Email** | Direct text input + admin-managed provisioning/recovery in `$0` pilot. |
| **B-07** | **Med** | **No Cloudflare account/CLI/preview deployment authorization yet** | Cleanly blocks live ES-2 Cloudflare Free tests (`BLOCKED` until separately approved). |
| **B-08** | **Med** | **Workflows billing changelog & Vectorize cap behavior** | Official docs note future Workflows billing date & omit exact Vectorize exhaustion behavior — re-verify before prod. |

---

## 5. Production Readiness Rule & Approvals Needed

Production deployment remains **`NO-GO`** until **ES-0 through ES-12** pass all real runtime, integration, security (`TI-01..17` + `TI-CF-01..06`), D1 reliability, 11-provider, performance, recovery, and full browser E2E gates **and** the owner explicitly approves deployment.

**Separate approvals required to unblock live ES-2:**
1. Permission to install `wrangler` & `pywrangler` locally (non-global project dir or dev toolchain).
2. Provisioning an isolated **Cloudflare Free account / test namespace** (zero payment card, zero R2, zero Paid plan).
3. One Free test D1 database + preview `*.workers.dev` deployments for the ES-2 TS/Hono & Python Agent probes.
4. Optional owner-supplied temporary test keys if live external-provider smoke tests beyond wire harnesses are desired.
5. Separate approval for any Git commit/push, branch convergence (`D-14`), GitHub ruleset changes, or production deployment.
