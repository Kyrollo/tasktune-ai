# CF-02 Handoff — Compatibility Assessment Complete → CF-03 Backlog

- **Date:** 2026-12-29
- **Status:** **`CF-02 PASS — COMPATIBILITY ASSESSED; CF-03 BACKLOG READY`.**
- **Boundary confirmation:** **Zero** remote Cloudflare resources created/modified/deployed, **zero** Remote D1 calls, **zero** live AI calls/credits, **zero** secret/DNS/billing changes, **zero** edits to original source code, 13 frozen baseline assets, or 26 Gitleaks exceptions.

## 1. Source snapshot & hashes verified

- Verified CF-01 clone: `E:\TaskTune\backups\cf01-verify-clone-20261229` (`main`, commit `30c0feb0a2d03efaaf63e8438c9ce661b9227dd4`, tree `e0cd72b58daec4859f8333bddc35e24795bc6b32`, `569` files, `dirty=0`).
- Manifest SHA-256: `3963a94d28daba04ef01c79c54a966c382645f30cd076969a1e84bf53efe44a7` (**MATCH**).
- Offline ZIP SHA-256: `501738f4670dccf9ec7d1cff7a989234c4deae641804c73d77f0a8714e5babb5` (**MATCH**).
- Isolated CF-02 workspace: `E:\TaskTune\backups\cf02-workspace-20261229` (`remotes=0`).

## 2. Components reviewed & tests executed

- Reviewed: Frontend SPA, 5 `wrangler.toml` configs, `workers/api`, `workers/r4-2-gateway`, `workers/r4-1-bench`, `workers/es2-feasibility`, 259 `.cs`/`.sql` files, 22 SQL Server + 9 D1 migrations, 61 pinned Python packages, Redis (`StackExchange.Redis`), Qdrant/embeddings, ClamAV, 11 AI providers, and 302 excluded CF-01 paths.
- Executed tests (all local, `EXIT=0`):
  - `CF02-TEST-W34`: `node --test "workers/*/tests/*.test.mjs"` → **34/34 PASS**.
  - `CF02-TEST-PY11`: `pytest scripts/tests/test_r4_migrations.py -q` → **11/11 PASS**.
  - `CF02-TEST-W2`: `python scripts/verify_r4_wave2.py` → **PASS** (`FK violations=[]`, `integrity=[('ok',)]`).
  - `CF02-SPK-01/02/03`: `node --test spikes/cf02_contract_spikes.test.mjs` → **3/3 PASS** (D1 tx guard/batch, mocked AI SSE/429/quota, R2/Queue/DO/Vectorize fake bindings).

## 3. Summary of key decisions & open owner questions

- **TS ports over Pyodide** for Agents 1–4; **REST/Webhook** replacing Agent 5 IMAP.
- **Durable Objects** replacing Redis (`RedisDistributedRateLimitStore`, `RedisThreatGuardCounterStore`).
- **R2 quarantine + Queue + external HTTPS scan (or Paid Container)** replacing TCP `clamd:3310`.
- **Owner decisions required before CF-05/CF-06:**
  1. Password hashing policy (`R4-AUTH`): BCrypt cost 11 (requires Workers Paid >10 ms CPU) vs progressive rehash to WebCrypto PBKDF2 100k.
  2. Malware scanning vendor: external HTTPS scan API vs Paid ClamAV Container (`$5/mo` + compute).
  3. Email provider (for Agent 5 + system outbox) & multilingual embedding model (to fix `0/2` EN↔AR cross-lingual holdout recall).
  4. `tasktune.ai` zone owner account (outside `...14ec`; needed before future DNS phase).

## 4. Ordered CF-03 backlog (with acceptance criteria)

| # | Task | Acceptance criterion |
|---|---|---|
| **CF-03.1** | Complete SQL Server → D1 schema & query parity map for remaining 169 unmatched controller actions | Every T-SQL construct (`rowversion`, `UPDLOCK`, `IDENTITY`, `DATETIME2`, `MERGE`, `OUTPUT inserted`) mapped to D1 SQL/`db.batch()`/CAS. |
| **CF-03.2** | Port D1 repository layer behind explicit interfaces & verify `workers/es2-feasibility` `node:sqlite` helper is excluded from all deploy configs | Zero `node:*` imports and zero manual `BEGIN`/`COMMIT`/`ROLLBACK` in deployable Worker bundles. |
| **CF-03.3** | Resolve legacy bootstrap seed dependency (from excluded `seed_*.sql`) using clean synthetic local fixtures | Fresh local D1 DB boots with deterministic multi-tenant seed data & passes `PRAGMA foreign_key_check`. |
| **CF-03.4** | Build local D1 backup/export/restore & interrupted-migration rehearsal script | Clean restore into fresh local D1 matches row counts and checksums across all tables. |
| **CF-03.5** | Profile query/subrequest counts on hot routes + design D1 topology (single vs sharded) | Documented per-endpoint query counts and explicit D1 sizing thresholds before CF-04. |

**STOPPED before CF-03.** Do not begin CF-03 without separate handoff review.
