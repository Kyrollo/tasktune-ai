# CF-02 — External AI Provider Adapter Design & Mocked Contract Results

- **Owner decision (ADR-001):** External AI providers only (no Workers AI default substitution).
- **Secrets rule:** Zero live credentials read, printed, or used. Zero live inference calls or credits consumed.

## 1. Existing provider inventory (`tasktune-agents/tasktune_shared/llm_factory.py`)

| Provider | Endpoint pattern | Worker `fetch()` status |
|---|---|---|
| `groq`, `openai`, `gemini`, `mistral`, `openrouter`, `together`, `deepseek`, `azure_openai`, `custom` | OpenAI-compatible `/chat/completions` HTTPS | **`DIRECT_COMPATIBLE`** |
| `anthropic` | Direct `/v1/messages` (`x-api-key`, `anthropic-version: 2023-06-01`) | **`DIRECT_COMPATIBLE`** |
| `ollama` | `http://localhost:11434/v1` | **`NOT_CLOUDFLARE_NATIVE`** (blocked by edge SSRF guard) |

## 2. Worker adapter contract (verified locally via mocks)

- **Existing R4-1 / R4-2 tests (`CF02-TEST-W34`):** All 11 provider formats validated, Ollama localhost SSRF guard blocked, secret redaction verified, mocked 429 retry verified, HMAC V4 nonce replay protection verified.
- **CF-02 spike (`CF02-SPK-02`, mocked `fetch()` only):**
  - Streaming SSE passthrough (`text/event-stream`, `[DONE]` terminator) — **PASS**.
  - Retry on HTTP `429` (`Retry-After: 0`, bounded attempts, no duplicate billing after stream start) — **PASS**.
  - Timeout/cancellation via `AbortController` triggers full reservation refund — **PASS**.
  - Atomic quota ledger state machine: `reserve(200)` → `settle(120)` → `remaining: 880, reserved: 0, settled: 120, refunded: 80`; `reserve(100)` → abort → `refundAll(100)` → `remaining: 880, reserved: 0` — **PASS**.

## 3. Required production safeguards for CF-06

1. **D1 atomic reservation:** Reserve estimated tokens in D1 (`UPDATE ... WHERE remaining >= ?`) via `env.DB.batch()` **before** issuing the outbound `fetch()`.
2. **Idempotency:** Never auto-retry a non-idempotent POST after the upstream begins returning stream bytes or HTTP 5xx (risk of double-billing).
3. **BYOK isolation:** Encrypt per-tenant keys with AES-GCM (`enc:v2` keyring already tested in ES-2); decrypt in memory only for the active request; never log keys or prompts.
4. **Secret binding names (values never stored in repo):** `OPENAI_API_KEY`, `GROQ_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `BYOK_MASTER_KEY`.
5. **Privacy / legal gate:** Review provider data-retention, training opt-out, and regional processing terms before customer traffic.

> **Limitation:** Mocked tests do **not** prove live provider TLS, actual rate-limit headers, model deprecation, or billing accuracy. A separately authorized live-provider smoke test is required before production.
