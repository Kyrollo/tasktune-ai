# TaskTune AI — Revision 4 Agent Migration Map

**Date:** `2026-12-21` · **Objective:** Preserve 100 % of node logic, conditional edges, prompts, state schemas, error handling, EN/AR behavior, and all 11 external BYOK LLM providers inside **Cloudflare Workers Free (`$0.00/mo`)**.

---

## 1. Per-Agent Workflow & Migration Blueprint

| Agent | Node Topology & Edges (Verified from Source) | Conditional Routing | Current `PureAsyncStateRunner` Status | `R4` Primary Target & Fallback |
|---|---|---|---|---|
| **`agent1_chatbot`** | `generate_reply` → `END` *(single node; `nodes.py` is **protected**)* | None | `build_chatbot_pure_runner()` / `arun_chatbot_pure()` (`PASS` local pytest) | **`R4-3`:** Benchmark Pyodide Worker vs TS `fetch()` port using identical prompt + state. **NEVER edit `agent1_chatbot/nodes.py`.** |
| **`agent2_task_guidance`** | `analyze_task` → (`quick_guidance` \| `detailed_guidance`) → `assess_risks` → `define_success_criteria` → `compile_output` → `END` | `_route_by_complexity(state)`: `"simple"` → `quick_guidance`, else `detailed_guidance` | `build_task_guidance_pure_runner()` / `arun_task_guidance_pure()` (`PASS` local pytest) | **`R4-4`:** Port only after `R4-3` selects runtime (Pyodide if CPU safe, else TS with strict parity suite). |
| **`agent3_progress_tracking`** | `analyze_progress` → `predict_completion` → `assess_risk` → `generate_recommendations` → `compile_output` → `END` | None (5-node linear) | `build_progress_tracking_pure_runner()` / `arun_progress_tracking_pure()` (`PASS` local pytest) | **`R4-4`:** Same parity-gated runtime. |
| **`agent4_Report_Agent`** | `fetch_data` → `validate_data` → (`analyze_with_ai` → `build_report` \| `log_error`) → `END` | `should_continue(state)` → `"analyze_with_ai"` or `"log_error"` | `build_progress_agent_pure_runner()` / `arun_progress_agent_pure()` (`PASS` local pytest + live tunnel `200 OK`) | **`R4-4`:** Same parity-gated runtime; read `env` instead of `.env` (`pydantic-settings`). |
| **`agent5_email`** | `generate_recommendation` → `END` | None (single node) | `build_email_pure_runner()` / `arun_email_recommendation_pure()` (`PASS` local pytest) | **`R4-4`:** Same parity-gated runtime. |

---

## 2. LangGraph & LangChain Remnant Removal Checklist

Files still containing legacy `langgraph` / `langchain` imports (verified via scan `2026-12-21`):
- **`langgraph` (backward-compat only):** `agent2_task_guidance/graph.py` (line 63), `agent3_progress_tracking/graph.py` (line 46), `agent4_Report_Agent/agents/progress_agent.py` (line 46), `tests/test_es7_pure_state_runner_equiv.py`. **Action:** Keep untouched for rollback; do **not** import in Workers entrypoints.
- **`langchain` (prompt/message wrappers):** `agent1_chatbot/nodes.py` *(protected — read-only!)*, `agent2_task_guidance/prompts.py`, `agent3_progress_tracking/prompts.py`, `agent4_Report_Agent/agents/nodes/analyze.py`, `agent5_email/nodes.py`, `tasktune_shared/llm_factory.py`, `usage_metadata.py`. **Action:** Use `direct_llm_http.py` (zero `langchain*`, zero `openai` SDK) or equivalent TS module reading exact prompt strings.
- **`pypdf`:** `agent1_chatbot/server.py`. **Action:** Excluded from all Workers bundles (`1,038 ms` import CPU spike).

---

## 3. State Schema & Persistence Mapping

| Agent | Input Model / State | Output Contract | Persistence in D1 |
|---|---|---|---|
| `agent1_chatbot` | `ChatbotRequest` (`message`, `user`, `thread`, optional RAG chunks) | `{reply, ...}` | `ai_conversations` + `ai_messages` (`company_id` + owning user scoped) |
| `agent2_task_guidance` | `TaskInput` (`task_name`, `description`, ...) | `{guidance_text, suggested_subtasks, estimated_time, resources, risk_factors}` | Returned to caller / optional `audit_logs` |
| `agent3_progress_tracking` | `ProgressTrackingInput` | `{progress_summary, completion_prediction, blockers_analysis, recommendations, risk_level}` | Returned to caller / optional `audit_logs` |
| `agent4_Report_Agent` | `ProgressReportState` | Structured report dict + validation status | Returned to caller (no R2 PDF export in `$0` pilot) |
| `agent5_email` | `EmailRecommendationRequest` | Recommendation dict (sending deferred; verified-only on Free) | Returned to caller |

---

## 4. Internal Authentication & Replay-Key Hardening

During the live `ES-4` Quick Tunnel test (`2026-12-21`), we confirmed that scoping the replay key to `${tenantId}:{timestamp}:{signature}` (without `agentKey`) caused identical empty bodies sent to different agents in the same second to collide (`403 REPLAY_DETECTED`).

**Revision 4 canonical HMAC envelope (for `R4-2` TS Gateway):**
```
HMAC-SHA256(secret, "{tenantId}:{agentKey}:{timestampSec}:{nonce}:{rawBody}")
```
- **Constant-time comparison:** `crypto.subtle.verify` / XOR-accumulated fixed-time compare.
- **Key rotation:** `x-tasktune-key-id` (`k1` → `k2` dual-valid window via Worker Secrets keyring).
- **Replay cache:** SQLite Durable Object per tenant (`±300 s` TTL, unique `nonce` enforcement).
- **Max payload:** `256 KiB` hard cap (`413 PAYLOAD_TOO_LARGE`).

---

## 5. Independent Parity Verification Strategy (Not Compilation-Only)

For every agent migrated to Cloudflare Workers (Pyodide **or** TypeScript):
1. **Structural Parity (Deterministic):** Assert identical input normalization, exact sequence of visited nodes, identical conditional branch choice (`simple` vs `complex`; `valid` vs `invalid`), and identical outbound LLM JSON payload (system prompt, messages, model, temperature, max_tokens, provider headers).
2. **Error & Security Parity:** Missing API key, `401`/`429`/`5xx` upstream retries, `timeout`, SSRF-blocked `ollama` `localhost`, secret redaction (`gsk_`, `sk-`, `sk-ant-`, `AIza`, `Bearer`), cross-tenant mismatch `403`.
3. **Semantic Parity (EN + AR):** Re-run `tasktune-agents/eval/eval_dataset_5agents.json` (plus new expanded holdout cases) capturing factual correctness, output-contract schema compliance, Arabic/English quality, and token/cost metadata. **Do NOT claim semantic parity without recorded A/B results.**
