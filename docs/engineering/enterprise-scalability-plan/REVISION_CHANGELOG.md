# Revision Changelog — Revision 3 (Cloudflare-Only Hybrid `$0`)

**Revision:** Revision 3 · **Date:** `2026-12-21`
**Previous Revision Archive:** [`_revision-2-archive/`](_revision-2-archive/ARCHIVE_MANIFEST.json) (13/13 Revision 2 `.md` files copied byte-for-byte with verified SHA-256 equality before any edits)
**Repository Baseline:** `E:\TaskTune\tasktune-ai-remediation` · branch `feat/production-remediation` · HEAD `12a7bd59d23bb4cd0776c7b1bc08ade47f60fd53` (`21` commits ahead of `origin/feat/production-remediation`) · divergent worktree `E:\TaskTune\tasktune-ai` (`feat/p2-ops-load-zap` @ `8dcf1be`, untouched)
**Protected Files (Verified Unchanged):**
- `docs/security/endpoint-authorization-matrix.csv` → `A01DF428A953B17490BD2D2714C536951409F5890BB6F10FA481C55B5B290119`
- `tasktune-agents/agent1_chatbot/nodes.py` → `35B82D5876C4B466CF7E617B11849FD05B456CF67061FF304DB38EAC63DB85ED`

---

## 1. Files Created, Modified & Archived in Revision 3

### Archived (13 byte-for-byte copies + manifest)
- `_revision-2-archive/*.md` (all 13 Revision 2 files) + `_revision-2-archive/ARCHIVE_MANIFEST.json`

### Newly Created (5 focused Revision 3 docs)
1. `CLOUDFLARE_HYBRID_TARGET_ARCHITECTURE.md`
2. `CLOUDFLARE_COMPATIBILITY_MATRIX.md`
3. `CLOUDFLARE_FREE_TIER_COST_AND_QUOTA_MODEL.md`
4. `CLOUDFLARE_REAL_TESTING_AND_RELEASE_GATES.md`
5. `EXTERNAL_LLM_AND_BYOK_PRESERVATION_PLAN.md`

### Updated (13 existing docs)
1. `TASKTUNE_ENTERPRISE_SCALABILITY_MASTER_PLAN.md`
2. `CURRENT_ARCHITECTURE_AND_BOTTLENECK_ASSESSMENT.md`
3. `MULTI_TENANT_ISOLATION_ARCHITECTURE.md`
4. `DATABASE_SCALABILITY_AND_PERFORMANCE_PLAN.md`
5. `INFRASTRUCTURE_AND_RESOURCE_CAPACITY_PLAN.md`
6. `LOAD_AND_STRESS_TESTING_STRATEGY.md`
7. `HIGH_AVAILABILITY_AND_DISASTER_RECOVERY_PLAN.md`
8. `OBSERVABILITY_AND_OPERATIONS_PLAN.md`
9. `CENTRALIZED_DEPLOYMENT_AND_RELEASE_STRATEGY.md`
10. `ARCHITECTURE_DECISION_RECORDS.md`
11. `IMPLEMENTATION_PHASES_AND_ACCEPTANCE_CRITERIA.md`
12. `AEKB_RESEARCH_AND_EVIDENCE_INDEX.md` *(Rev 1/2 §§1–9 preserved verbatim; §§10–13 appended)*
13. `REVISION_CHANGELOG.md` *(this file)*

---

## 2. Summary of Key Revision 2 → Revision 3 Changes

| Dimension | Revision 2 | Revision 3 |
|---|---|---|
| Platform & Budget | Managed containers (Azure ref) + SQL Server | **Cloudflare-only, strict `$0.00/mo`**, no paid plans, no external hosts |
| Backend Runtime | Keep `.NET 10` C# API | **Hybrid:** TS/Hono Core API (44 route controllers / 235 actions) + Python Workers for 5 AI agents (ES-2 gated) |
| External LLM / BYOK | Preserved in CPython | **All 11 providers preserved** (`groq`, `openai`, `anthropic`, `gemini`, `mistral`, `openrouter`, `together`, `deepseek`, `azure_openai`, `ollama`, `custom`) + byte-compatible `enc:v1/v2` AES-GCM; **not** replaced with Workers AI |
| Database | SQL Server 2022 + RLS/`SESSION_CONTEXT` | **Shared D1 (SQLite)**, 43 entities / 22 migrations, `db.batch()` (`W1–W5`), app-enforced isolation (**no RLS**) |
| Tenant Isolation | 17 Sev-0 families (`TI-01..17`) | **23 Sev-0 families** (`TI-01..17` adapted + `TI-CF-01..06`) |
| Counters / Cache | Redis (split state + LRU) | **SQLite Durable Objects** (counters/limits) + KV (read-mostly config) |
| Vector / RAG | Qdrant `v1.13.4` | **Vectorize** (5M stored-dim Free cap; EN+AR evaluation; BYOK + 384-d fallback preserved) |
| Files / Malware | R2/S3 + ClamAV | **Deferred** (R2 checkout/overage risk `[P21, P22]`; Containers N/A on Free `[P28]`) |
| Email / Recovery | SMTP outbox | **Admin-managed provisioning & recovery** (Free Email Sending verified-only `[P26]`) |
| Domains | Custom domain TBD | Free `*.pages.dev` & `*.workers.dev` |
| Pilot RTO / RPO | 5–15 min / 30 min–4 h (proposed) | **24 h / 24 h** provisional pilot target (D1 Time Travel 7d + manual exports) |
| Password Security | `BCrypt.Net` | **Preserved**; dual BCrypt/WebCrypto `PBKDF2` (`100k`) progressive migration gated by ES-2 real Free CPU bench |
| Observability | OTel / Prometheus / Grafana | **Workers Logs + Analytics + D1/DO quota ledger** (`70/85/95 %`) |
| Roadmap | `ES-0..ES-12` (SQL/Azure) | **`ES-0..ES-12` (Cloudflare-only)** with hard **ES-2 Feasibility Gate** (`PASS`/`COND PASS`/`FAIL`/`BLOCKED`) |

---

## 3. Revision 2 Archive Integrity & Verification Notes

- All 13 Revision 2 `.md` files match their recorded SHA-256 checksums in `_revision-2-archive/ARCHIVE_MANIFEST.json`.
- Phase 8.1 remains intact (`docs/engineering/artifacts/phase8-1/20261220T181037Z-1e718db/`, scoped local pass / owner review pending). Phases 8.2–8.13 remain **NOT authorized / NOT started**.
- Automated governance, link, encoding, stale-architecture, and protected-file checks are executed by **`scripts/verify_es_governance.py`** in **ES-0** (results stored in `docs/engineering/artifacts/es-0/`).
- Live Cloudflare Free tests remain **`BLOCKED`** pending separate owner approval for `wrangler`/`pywrangler` installation and isolated Free test provisioning.
