# R4-1 — Final Benchmark & Feasibility Acceptance Report

**Date:** `2026-12-21` · **Branch:** `feat/production-remediation` (`12a7bd5`) · **Cost:** **Strict `$0.00/month`**
**Isolated Worker:** `https://tasktune-r4-1-bench.es2-feasibility.workers.dev` (`Version 4391368c-5722-4095-a372-621d55bf0f87`, `26.26 KiB` / `7.80 KiB` gzip)

---

## 1. Status Classification Table

| Check / Deliverable | Status | Exact Evidence |
|---|---|---|
| **Password Options A, C, D correctness** (valid + wrong pw + wrong pepper) | **`LOCAL PASS`** | `node --test workers/r4-1-bench/tests/r4_1_local_parity.test.mjs` (`4/4 PASS`) |
| **Password `PBKDF2 > 100k` hard cap check** | **`LIVE PASS`** | `POST /bench/password/cap-check` → `NotSupportedError: Pbkdf2 failed: iteration counts above 100000 are not supported` |
| **Password Options A, C, D live `cpuTime`** (`wrangler tail`) | **`CLOUDFLARE PREVIEW PASS`** *(0% ≤ 10 ms!)* | `A`: `p50=193.5 ms, max=467 ms (0/6 ≤ 10 ms)` · `C`: `p50=28.0 ms, max=48 ms (0/8 ≤ 10 ms)` · `D`: `p50=215.0 ms, max=286 ms (0/6 ≤ 10 ms)` ([`R4_1_PASSWORD_HASHING_BENCHMARK.md`](R4_1_PASSWORD_HASHING_BENCHMARK.md)) |
| **Async WebCrypto CPU-billing investigation** | **`LIVE PASS`** | Proven: `crypto.subtle.deriveBits` bills full `cpuTime` 1:1 with `wallTime` (unlike `fetch()` network wait). |
| **TypeScript Agent 1 local parity** (prompts, XML guard, truncation, 11 providers, SSRF, redaction, 429 retry) | **`LOCAL PASS`** | Byte-exact match vs real Python `agent1_chatbot/nodes.py` (`system_prompt=990/990`, `user_prompt=637/637`, AR+EN). |
| **TypeScript Agent 1 live Free `cpuTime` & concurrency** | **`LIVE PASS`** | `26.26 KiB` bundle (`468×` smaller than Pyodide), **`cpuTime = 0–2 ms`** (`2/2 ≤ 10 ms`), `wallTime = 5 ms`, `10/10` HTTP `200` (`SEQ_5` + `CONC_5`). ([`R4_1_AGENT1_TYPESCRIPT_BENCHMARK.md`](R4_1_AGENT1_TYPESCRIPT_BENCHMARK.md)) |
| **Live LLM BYOK inference A/B** | **`NOT RUN`** | Deferred; no paid provider API keys supplied. |
| **Agents 2–5 feasibility assessment** | **`LOCAL PASS`** | Source-verified [`R4_1_AGENTS_2_5_COMPATIBILITY.md`](R4_1_AGENTS_2_5_COMPATIBILITY.md) (`0` native ML deps; TS ports estimated `1–5 ms` CPU). |
| **235-Action API migration priority matrix** | **`LOCAL PASS`** | All **`235`** actions extracted & classified in [`R4_1_API_MIGRATION_PRIORITY.md`](R4_1_API_MIGRATION_PRIORITY.md) (`P0: 30`, `P1: 71`, `P2: 112`, `P3: 16`, `DEFERRED: 6`). |
| **Production password algorithm decision** | **`BLOCKED`** | Awaiting explicit owner selection of **Option A**, **Option C** (OWASP exception), or **Option D** before `R4-2`. |

---

## 2. Exact Commands Executed
1. `node --test workers/r4-1-bench/tests/r4_1_local_parity.test.mjs` → `4/4 PASS`
2. Python `agent1_chatbot.nodes.generate_reply` vs TS `buildAgent1Prompts` → `system_prompt_byte_exact: true`, `user_prompt_byte_exact: true`
3. `npx.cmd --yes wrangler@latest deploy` (`workers/r4-1-bench`) → `26.26 KiB / gzip 7.80 KiB`
4. `npx.cmd --yes wrangler@latest tail tasktune-r4-1-bench --format json` + live sequential & `CONC_5` benchmark suite → `2,599` JSON lines parsed into `r4_1_tail_summary.json`

---

## 3. Deliverables Index
- [`R4_1_PASSWORD_HASHING_BENCHMARK.md`](R4_1_PASSWORD_HASHING_BENCHMARK.md)
- [`R4_1_AGENT1_TYPESCRIPT_BENCHMARK.md`](R4_1_AGENT1_TYPESCRIPT_BENCHMARK.md)
- [`R4_1_AGENTS_2_5_COMPATIBILITY.md`](R4_1_AGENTS_2_5_COMPATIBILITY.md)
- [`R4_1_API_MIGRATION_PRIORITY.md`](R4_1_API_MIGRATION_PRIORITY.md)
- [`R4_1_FINAL_BENCHMARK_REPORT.md`](R4_1_FINAL_BENCHMARK_REPORT.md) *(this report)*

---

## 4. Safety, Cost & Integrity Confirmation
- **Cost:** **`$0.00/month`** (no billing, no Paid plan, no R2, no Vectorize, no Containers, no VMs, no domain purchase).
- **Unmodified:** Revision 3, `workers/api/`, `tasktune-agents/`, RAG V2/V3/V3.1, Holdout V1/V2, protected files, and Git history.
- **Stop Gate:** Execution stops here pending owner decision on **password hashing (`Option A / C / D`)** and approval to proceed to **`R4-2` (TypeScript Gateway migration)**.
