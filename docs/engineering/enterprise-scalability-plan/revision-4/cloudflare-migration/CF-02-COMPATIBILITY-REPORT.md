# CF-02 — Cloudflare Compatibility Report

- **Date:** 2026-12-29
- **Status:** **`CF-02 PASS — COMPATIBILITY ASSESSED; CF-03 BACKLOG READY`.**
- **Starting checkpoint:** CF-01 PASS (`tasktune/tasktune-ai`, branch `main`, commit `30c0feb0a2d03efaaf63e8438c9ce661b9227dd4`, tree `e0cd72b58daec4859f8333bddc35e24795bc6b32`, 569 files)
- **Canonical account:** `776f0b633de4beac53f0148f457c14ec` (**no remote writes or deployments executed**)
- **Isolated workspace:** `E:\TaskTune\backups\cf02-workspace-20261229` (`remotes=0`, verified tree match)
- **Manifest / ZIP hashes:** `3963a94d28daba04ef01c79c54a966c382645f30cd076969a1e84bf53efe44a7` / `501738f4670dccf9ec7d1cff7a989234c4deae641804c73d77f0a8714e5babb5` (unchanged)

---

## Executive summary

CF-02 audited all **569 files**, **61 pinned Python packages**, **259 `.cs`/`.sql` files**, **5 `wrangler.toml` configs**, **9 D1 migrations**, **34 existing Worker tests**, **11 migration pytest checks**, **SQLite wave-2 checks**, and **3 new isolated contract spikes** (D1 tx guard/batch, mocked External AI SSE/429/quota, R2/Queue/DO/Vectorize fake bindings).

### Key findings
1. **Frontend (`React 19.1` / `Vite 6.3.5`) & R4 Gateway (`workers/r4-2-gateway`):** **`DIRECT_COMPATIBLE`** on Workers Static Assets + Workers. Zero `node:*` imports and zero manual `BEGIN`/`COMMIT`/`ROLLBACK` in `workers/api/src/` or `workers/r4-2-gateway/src/`.
2. **Test-only Node import found:** `workers/es2-feasibility/src/d1_adapter_and_workloads.mjs:5` imports `node:sqlite` (`DatabaseSync`) and uses manual `BEGIN`/`COMMIT`/`ROLLBACK` — strictly for local tests, **must never** be imported into deployed Worker bundles.
3. **SQL Server → D1 is a real port, not a config swap:** Static scan across 259 `.cs`/`.sql` files found `NVARCHAR` (179), `DATETIME2` (104), `IDENTITY(` (43), `GETUTCDATE(` (34), `rowversion` (32), `UseSqlServer` (17), `ExecuteSql` (10), `UPDLOCK` (8), `UNIQUEIDENTIFIER` (6), `FromSql` (5), `HOLDLOCK` (4), `OUTPUT inserted` (4), `DATEADD` (3), `TOP (n)` (3), `MERGE` (2), `ROWLOCK` (2), `SCOPE_IDENTITY` (1). D1 migrations 0001–0009 pass locally, but 169/235 API actions remain unmatched.
4. **Python Agents (`tasktune-agents/`):** All 5 agents rely on **61 pinned packages** incl. native Rust/C wheels (`pydantic_core`, `orjson`, `ormsgpack`, `tiktoken`, `jiter`, `xxhash`, `uuid_utils`, `zstandard`, `regex`, `charset-normalizer`, `PyYAML`, `httptools`, `watchfiles`, `websockets`) plus `imap-tools` (Agent 5 raw IMAP sockets) and `uvicorn`. **Recommended path:** Keep using the pure TypeScript `fetch()` ports already prototyped in `workers/r4-1-bench` and `workers/r4-2-gateway/src/agents/` (**zero Container cost**), with a Cloudflare Container (Workers Paid) only if a Python-only workload proves necessary.
5. **Redis (`StackExchange.Redis` `3.4.35`):** Used in **exactly 2 runtime classes** (`RedisDistributedRateLimitStore`, `RedisThreatGuardCounterStore`). Neither is safe on KV (eventual consistency). Map both to **Durable Objects** (atomic serialized counters) or Workers Rate Limiting binding.
6. **Qdrant → Vectorize + RAG gap:** Existing `KnowledgeEmbeddingService` supports **384-dim** L2-normalized cosine vectors (local hash fallback) or remote OpenAI/Gemini embeddings — fits Vectorize limits cleanly (`<=1536` dims). **Known quality gap:** both V2/V3/V3.1 holdout V2 evals score **`0/2` (`r1=0`) on cross-lingual EN↔AR queries**; Vectorize alone will **not** fix this without real multilingual embeddings.
7. **ClamAV (`ClamAvMalwareScanner.cs`):** Uses raw TCP `clamd:3310` (`zINSTREAM`) + local filesystem quarantine (`App_Data/quarantine`). **Cannot run in Workers.** Requires either an external HTTPS scanning API or a **Cloudflare Container (Workers Paid)** fed by an R2 quarantine Queue.
8. **External AI providers (11 supported):** `groq`, `openai`, `anthropic`, `gemini`, `mistral`, `openrouter`, `together`, `deepseek`, `azure_openai`, `custom` are all HTTP REST compatible with Worker `fetch()` (**mocked contract tests PASS**). `ollama` (`http://localhost:11434/v1`) is blocked by SSRF/edge egress guard.
9. **Excluded 302 paths check:** Historical docs, legacy `TaskTuneAI_Full*.sql`, and `seed_*.sql` were excluded from CF-01. None block Worker/D1 builds, though legacy bootstrap SQL must be reviewed separately before full local seeding.
10. **Password hashing CPU risk:** Local Node 24 wall timings: BCrypt cost 11 verify `107.7–124.5 ms` vs WebCrypto PBKDF2 `100k` iterations `14.6–52.8 ms`. **Workers Free has a 10 ms CPU limit** — owner password policy decision (`R4-AUTH`) remains critical before auth cutover.

---

## Companion deliverables

- [CF-02-COMPATIBILITY-MATRIX.csv](CF-02-COMPATIBILITY-MATRIX.csv)
- [CF-02-SPIKE-RESULTS.md](CF-02-SPIKE-RESULTS.md)
- [CF-02-DATABASE-COMPATIBILITY.md](CF-02-DATABASE-COMPATIBILITY.md)
- [CF-02-RUNTIME-PLACEMENT.md](CF-02-RUNTIME-PLACEMENT.md)
- [CF-02-RAG-VECTOR-ANALYSIS.md](CF-02-RAG-VECTOR-ANALYSIS.md)
- [CF-02-EXTERNAL-AI-ADAPTER.md](CF-02-EXTERNAL-AI-ADAPTER.md)
- [CF-02-COST-MODEL.md](CF-02-COST-MODEL.md)
- [CF-02-ARCHITECTURE-DECISIONS.md](CF-02-ARCHITECTURE-DECISIONS.md)
- [handoffs/CF-02-HANDOFF.md](handoffs/CF-02-HANDOFF.md)
