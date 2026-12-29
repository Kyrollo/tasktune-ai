# R4-1 — Remaining Agents (2–5) Feasibility & Compatibility Assessment

**Date:** `2026-12-21` · **Basis:** Direct source inspection of `agent2_task_guidance`, `agent3_progress_tracking`, `agent4_Report_Agent`, and `agent5_email`.
**Important:** Agent 1 results (`26.26 KiB` bundle, `0–1 ms` dry-run TS) do **NOT** automatically guarantee identical effort or CPU for Agents 2–5, because Agents 2–4 have **multi-node graphs, conditional edges, and multiple LLM calls per invocation**.

---

## 1. Detailed Per-Agent Compatibility Matrix

| Agent | Nodes / Edges | LLM Calls per Run | Python Deps & Native Exts | Unsupported / Problematic APIs on Workers Free | Required TS Replacement / Effort | Potential Semantic Regressions |
|---|---|---|---|---|---|---|
| **`agent2_task_guidance`** | 6 nodes: `analyze_task` → conditional (`quick_guidance` \| `detailed_guidance`) → `assess_risks` → `define_success_criteria` → `compile_output` | **4 sequential LLM calls** | `langgraph` (legacy `graph.py`), `langchain` (`prompts.py`, `llm_factory.py`), `pydantic` (`models.py`), `os.getenv` | `langgraph` deadlocks (`1101`); `langchain` bloated (`code 10021`); `os.getenv` → Worker `env`; `pydantic` adds Pyodide CPU | Small TS state machine (~220 LOC) with 5 prompt strings, JSON-schema validation, and `fetch()` LLM client | Structured output parsing (`TaskComplexityAnalysis`, `QuickGuidance`, `DetailedGuidance`, `RiskAssessment`, `SuccessCriteria`) must preserve exact JSON fallback/coercion and `complexity.lower() == "simple"` routing |
| **`agent3_progress_tracking`** | 5 nodes (linear): `analyze_progress` → `predict_completion` → `assess_risk` → `generate_recommendations` → `compile_output` | **4 sequential LLM calls** | `langgraph` (legacy `graph.py`), `langchain` (`prompts.py`, `usage_metadata.py`), `logging`, `os.getenv` | `langgraph` deadlocks (`1101`); `langchain` `prompt \| llm` chains | Small TS linear runner (~200 LOC) with `extractJsonObject`, `mergeTokenUsage`, and exact enum clamp (`On track` / `At risk` / `Delayed`) | Enum clamp defaults unknown values to `"At risk"`, `"null"/"none"/"n/a"` prediction coercion to `null`, `ensure_ascii=False` UTF-8 Arabic serialization |
| **`agent4_Report_Agent`** | 5 nodes: `fetch_data` → `validate_data` → conditional (`analyze_with_ai` → `build_report` \| `log_error`) | **1 LLM call** *(0 if validation fails)* | `langgraph` (legacy `progress_agent.py`), `langchain_core.messages`, `pydantic_settings` (`config.py` reads `.env`), `datetime.date.today()` | `langgraph` deadlocks (`1101`); `pydantic_settings` `.env` file read unavailable on Workers | TS runner (~180 LOC): pure math `_build_employee_summaries()` (avg, overdue, at_risk) + exact JSON prompt + Worker `env` binding | Date-diff timezone boundary (`UTC` vs host local `date.today()`), rounding (`round(avg, 1)`), and `should_continue` conditional error bypass |
| **`agent5_email`** | 1 node: `generate_recommendation` | **1 LLM call** | `langchain_core.messages`, `pydantic` (`EmailRecommendationResult`), `os.getenv` | `langchain` bloated; **SMTP/outbound sending deferred on Free** (verified recipients only on Cloudflare Email Sending) | Small TS module (~110 LOC), identical structure to Agent 1 | `send_to` fallback to `request.recipients[].email` when LLM returns empty; `cc` deduplication excluding `send_to` |

---

## 2. Cloudflare Free CPU & Subrequest Budget Per Agent

| Agent | TS Est. CPU (`fetch()` wait excluded) | Pyodide Est. CPU *(extrapolated from `n=30` tail)* | Subrequests (Max `50`/req) | Free `10 ms` CPU Risk |
|---|---:|---:|---:|---|
| **`agent2_task_guidance`** | **`~2–5 ms`** (4 JSON serializations + prompt guards) | **`p50 ~14–30 ms` / `p95 ~80 ms+`** | `4–12` (with retries) | TS: **LOW** · Pyodide: **HIGH** |
| **`agent3_progress_tracking`** | **`~2–5 ms`** | **`p50 ~14–30 ms` / `p95 ~80 ms+`** | `4–12` (with retries) | TS: **LOW** · Pyodide: **HIGH** |
| **`agent4_Report_Agent`** | **`~1–3 ms`** | **`p50 ~14 ms` / `p95 ~78 ms`** | `1–3` | TS: **LOW** · Pyodide: **HIGH** |
| **`agent5_email`** | **`~1–2 ms`** | **`p50 ~14 ms` / `p95 ~78 ms`** | `1–3` | TS: **LOW** · Pyodide: **HIGH** |

> **Subrequest / Latency Note for Agents 2 & 3:** With `4` sequential LLM calls per request and `max_retries=2`, worst-case subrequests = `12` (well inside Workers Free's **`50` subrequests/invocation** cap). However, **4 sequential LLM round-trips** can cause long wall-clock latency (not CPU); consider optional SSE progress or explicit client timeout handling.

---

## 3. Native Extensions Summary
All 4 agents inherit the same desktop venv (`23` `.pyd` files, e.g. `pydantic_core`, `orjson`, `tiktoken`, `regex`, `jiter`, etc.) when run under full Python. **None** of Agents 2–5 require `pypdf`, `numpy`, `pandas`, `scipy`, or C-extension ML libraries. Therefore, pure TypeScript Workers ports are **technically clean, zero-native-dependency, and far below the `10 ms` CPU cap**.
