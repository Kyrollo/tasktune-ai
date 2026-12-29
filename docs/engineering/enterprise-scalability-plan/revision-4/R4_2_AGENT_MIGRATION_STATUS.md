# R4-2 — Agent Migration Status (All 5 TypeScript Ports)

**Date:** `2026-12-21` · **Original Python Agents (`tasktune-agents/`):** **UNTOUCHED** · **Live LLM Parity:** **`NOT RUN`** (no authorized BYOK keys provided).

| Agent | TS Port Module | Node/Edge Order & Conditional Routing | Deterministic Parity Check | Label |
|---|---|---|---|---|
| **`agent1_chatbot`** | `workers/r4-1-bench/src/agent1_ts.mjs` *(reused)* | `generate_reply` → `END` | Byte-exact prompt parity vs real Python `nodes.py` (`990/990`, `637/637`, AR+EN+XML escaping), `11` providers, SSRF, `429` retry | **`LOCAL PASS`** + **`LIVE PASS`** (`0–2 ms` dry-run CPU) |
| **`agent2_task_guidance`** | `workers/r4-2-gateway/src/agents/agents_2_to_5_ts.mjs` | `analyze_task` → (`quick_guidance` \| `detailed_guidance`) → `assess_risks` → `define_success_criteria` → `compile_output` | Both `simple` and `complex` branches verified exact node sequences + JSON fallback | **`LOCAL PASS`** (live LLM `NOT RUN`) |
| **`agent3_progress_tracking`** | `workers/r4-2-gateway/src/agents/agents_2_to_5_ts.mjs` | `analyze_progress` → `predict_completion` → `assess_risk` → `generate_recommendations` → `compile_output` | Enum clamp (`"UNKNOWN_VAL"` → `"At risk"`), `"N/A"` → `null` coercion, token merge (`10` total across 4 nodes) verified | **`LOCAL PASS`** (live LLM `NOT RUN`) |
| **`agent4_Report_Agent`** | `workers/r4-2-gateway/src/agents/agents_2_to_5_ts.mjs` | `fetch_data` → `validate_data` → (`analyze_with_ai` → `build_report` \| `log_error`) | Both empty-data bypass (`log_error`) and `buildEmployeeSummaries` math (`at_risk=true`, `late_tasks=1`) verified | **`LOCAL PASS`** (live LLM `NOT RUN`) |
| **`agent5_email`** | `workers/r4-2-gateway/src/agents/agents_2_to_5_ts.mjs` | `generate_recommendation` → `END` | `send_to` fallback to `recipients[].email` + `cc` deduplication verified | **`LOCAL PASS`** (live LLM `NOT RUN`) |

*Important:* Deterministic `dryRun` and mocked-LLM parity do **not** establish live semantic parity across external LLM providers. Live A/B semantic evaluation remains **`NOT RUN`** until authorized BYOK test credentials are provided.
