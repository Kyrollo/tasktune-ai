# External LLM Providers and BYOK Preservation Plan (Revision 3)

**Status:** REVISION 3 — MANDATORY PRESERVATION REQUIREMENT · **Date:** 2026-12-21
**Parent:** [Master Plan](TASKTUNE_ENTERPRISE_SCALABILITY_MASTER_PLAN.md)

> [!IMPORTANT]
> **Owner Mandate:** Do **NOT** replace TaskTune's external LLM integrations with Cloudflare Workers AI. The Cloudflare-only restriction governs TaskTune's hosting/infrastructure (`$0/month`), **not** outbound HTTPS calls to tenant-owned, tenant-billed BYOK LLM providers. All **11** existing providers must remain supported without functional regressions.

## 1. Verified Inventory of All 11 Existing Providers `[Repo: llm_factory.py, AIConfigurationStore.cs]`

| # | Provider Key | Default Base URL | Auth Header / Mechanism | Env Fallback Key | Special Behavior to Preserve |
|---|---|---|---|---|---|
| 1 | `groq` *(default)* | `ChatGroq` / `https://api.groq.com/openai/v1` | `Authorization: Bearer <key>` | `GROQ_API_KEY` | Default model `openai/gpt-oss-120b`; JSON fallback on `tool_use_failed` (`usage_metadata.py`) |
| 2 | `openai` | `https://api.openai.com/v1` | `Authorization: Bearer <key>` | `OPENAI_API_KEY` | Reasoning models (`o1*`, `o3*`, `o4*`, `gpt-5*`) omit `temperature` and send `max_completion_tokens` |
| 3 | `anthropic` | `https://api.anthropic.com/v1` (`/messages`) | `x-api-key: <key>` + `anthropic-version: 2023-06-01` | `ANTHROPIC_API_KEY` | Custom `AnthropicMessagesChatModel` adapter; extract `input_tokens`/`output_tokens` |
| 4 | `gemini` | `https://generativelanguage.googleapis.com/v1beta/openai` | `Authorization: Bearer <key>` | `GEMINI_API_KEY` | OpenAI-compatible Gemini endpoint |
| 5 | `mistral` | `https://api.mistral.ai/v1` | `Authorization: Bearer <key>` | `MISTRAL_API_KEY` | OpenAI-compatible |
| 6 | `openrouter` | `https://openrouter.ai/api/v1` | `Authorization: Bearer <key>` | `OPENROUTER_API_KEY` | OpenAI-compatible |
| 7 | `together` | `https://api.together.xyz/v1` | `Authorization: Bearer <key>` | `TOGETHER_API_KEY` | OpenAI-compatible |
| 8 | `deepseek` | `https://api.deepseek.com/v1` | `Authorization: Bearer <key>` | `DEEPSEEK_API_KEY` | OpenAI-compatible; strip `<think>...</think>` blocks (`extract_json_object`) |
| 9 | `azure_openai` | **Tenant-supplied `provider_base_url`** (required) | `default_headers: { "api-key": <key> }` | `AZURE_OPENAI_API_KEY` | Requires `provider_base_url`; Azure OpenAI is a **tenant BYOK LLM API**, NOT TaskTune hosting |
| 10 | `ollama` | `http://localhost:11434/v1` *(or tenant URL)* | Optional key (defaults to `"ollama"`) | `OLLAMA_API_KEY` | **PRIVATE-NETWORK LIMITATION — see §4!** |
| 11 | `custom` | **Tenant-supplied `provider_base_url`** (required) | `Authorization: Bearer <key>` | `CUSTOM_LLM_API_KEY` | Any OpenAI-compatible HTTPS endpoint; strict SSRF egress validation required |

*Preserved invariants:* Tenant-level API key configuration, provider + model selection per agent, custom base URL support, extensibility for future providers, structured output with automatic JSON-mode fallback (`invoke_structured_with_usage` / `ainvoke_structured_with_usage`), **zero fake HTTP 200 fallback data** when providers fail, and atomic token quota reserve → settle/refund.

## 2. Byte-Compatible AES-GCM Keyring Migration (`AIConfigurationStore.cs:585-655` `[Repo]`)

Existing encrypted API keys stored in SQL Server MUST decrypt seamlessly in Cloudflare Workers (WebCrypto `crypto.subtle`) without forcing tenants to re-enter keys:

- **`enc:v1:<base64>` (legacy):** uses primary `AISecrets:EncryptionKey` (32-byte base64).
- **`enc:v2:<keyId>:<base64>` (current):** looks up `keyId` inside `AISecrets:KeyRingJson` (key rotation preserved).
- **Exact binary layout (CRITICAL byte order difference):**
  - `.NET AesGcm` stores: **`[12-byte nonce][16-byte auth tag][ciphertext]`**
  - WebCrypto `crypto.subtle.decrypt/encrypt` expects: **`[ciphertext][16-byte auth tag]`** with `iv = nonce` (12 bytes) and `tagLength = 128`.
- **Cross-runtime requirement (ES-2):** Generate real `.NET AesGcm` `enc:v1:` and `enc:v2:` ciphertexts and verify WebCrypto decrypts them byte-for-byte — and WebCrypto-encrypted `enc:v2:` ciphertexts decrypt cleanly in `.NET AesGcm`.
- **Zero exposure:** Plaintext keys exist only in request memory, never in logs, traces, D1 unencrypted columns, KV, Vectorize, Queue messages, or browser responses. Secret rotation uses `wrangler secret put` and `KeyRingJson`.

## 3. Workers Networking, Timeouts, Retries & Error Hygiene

- **10 ms CPU vs. network wait `[Primary Doc P13]`:** Official Workers Limits confirm that waiting on outbound `fetch()` calls does **not** count toward the 10 ms CPU limit, and HTTP-triggered Workers have **no hard wall-clock duration cap** while the client remains connected. (However, `ctx.waitUntil()` is bounded, and Queue/Workflow steps have their own limits.)
- **6 simultaneous outgoing connections `[P13]`:** Workers allow up to 6 concurrent outbound connections per invocation — agents execute sequential/bounded calls cleanly; do not fan out > 6 parallel LLM calls inside one Worker request.
- **Timeouts & cancellation:** Enforce per-provider `AbortSignal` / `httpx` timeout (e.g., 30–90 s interactive, bounded retries on idempotent calls only with jitter).
- **Zero cookies:** Strip outbound `cookie` and inbound `set-cookie` headers so provider sessions cannot cross tenants (`CookieFreeAsyncTransport` preserved).
- **No redirects:** `follow_redirects=False` / `redirect: "manual"` prevents redirect-based SSRF to internal networks.
- **Error redaction (`usage_metadata.py`):** Redact `gsk_*`, `sk-*`, `sk-ant-*`, `sk-or-*`, `Bearer <token>`, and any exact tenant API key value before logging or returning sanitized error messages (max 300 chars).

## 4. SSRF Protection Redesign (`provider_egress.py`) & Ollama Private-Network Limitation

Existing `tasktune_shared/provider_egress.py` `[Repo]` performs DNS-rebinding-resistant socket pinning via `socket.getaddrinfo` + `httpcore.AsyncNetworkBackend.connect_tcp` + `loop.run_in_executor`. On Cloudflare Python Workers (Pyodide/WebAssembly), **threads and raw TCP socket backends are unsupported** `[Primary Doc P17]`.

### Dual-Runtime Design (Preserves CPython Security 100 %)

1. **CPython runtime (local dev / self-hosted tests):** Keeps existing `SafeSyncNetworkBackend` / `SafeAsyncNetworkBackend` unchanged.
2. **Cloudflare Workers runtime (`sys.platform == "emscripten"` or `TASKTUNE_WORKERS_RUNTIME=1`):**
   - `validate_workers_egress_url(url, allowed_private_hosts)` validates strictly without threads or sockets:
     - Requires **`https://`** (rejects `http://`, `file://`, `ftp://`, `data://`, etc., unless explicitly allowlisted).
     - Rejects embedded credentials (`user:pass@host`).
     - Blocks literal IPv4/IPv6 private, loopback, link-local, multicast, reserved, unspecified, CGNAT (`100.64.0.0/10`), ULA (`fc00::/7`), cloud metadata (`169.254.169.254`), and unsafe NAT64 (`64:ff9b::/96`) addresses.
     - Blocks `localhost`, `*.localhost`, `*.local`, `*.internal`, and single-label internal hostnames.
   - Disables redirects (`follow_redirects=False`) and ambient proxy env vars (`trust_env=False`).
   - Relies on Cloudflare's Workers edge network isolation (Workers cannot route to customer RFC1918 LANs or loopback anyway).

### Explicit `ollama` Limitation on Cloudflare Edge

- Default Ollama URL `http://localhost:11434/v1` and private LAN URLs (`192.168.x.x`, `10.x.x.x`) **CANNOT be reached from Cloudflare's edge** — `localhost` inside a Worker is NOT the tenant's machine.
- **Compliant option for tenants using Ollama:** The tenant must expose their own Ollama instance over a public HTTPS reverse proxy/tunnel with authentication (not billed by TaskTune), and configure that `https://` URL as their `ollama` / `custom` `provider_base_url`.
- **Non-compliant options (rejected):** Silently removing `ollama` from `SUPPORTED_PROVIDERS` or pretending `localhost:11434` works on Cloudflare.
- **Action:** Retain `ollama` in `SUPPORTED_PROVIDERS`, return a clear configuration error explaining the edge reachability requirement when a loopback/private URL is used on Workers, and **test `ollama` separately** in ES-2/ES-7.

## 5. Mandatory 11-Provider Test Matrix (All 11 Required — Not Just 1)

Every provider must pass all 6 checks before external LLM preservation is declared complete:

| Provider | Wire Header / Payload Check | Reasoning / Special Param | Error 401/429/500 (no fake 200) | Timeout Handling | Secret Redaction & No Cookies | SSRF Guard | Live Tenant Key Test (Opt-in Owner Key) |
|---|---|---|---|---|---|---|---|
| `groq` | `Bearer` + default model | `tool_use_failed` JSON fallback | Required | Required | Required (`gsk_*`) | Default HTTPS | Optional (owner/tenant key) |
| `openai` | `Bearer` | `o1/o3/o4/gpt-5` `max_completion_tokens`, no `temperature` | Required | Required | Required (`sk-*`) | Default HTTPS | Optional |
| `anthropic` | `x-api-key` + `anthropic-version` | `/v1/messages` async `_agenerate` | Required | Required | Required (`sk-ant-*`) | Default HTTPS | Optional |
| `gemini` | `Bearer` | `/v1beta/openai` | Required | Required | Required | Default HTTPS | Optional |
| `mistral` | `Bearer` | OpenAI-compat | Required | Required | Required | Default HTTPS | Optional |
| `openrouter` | `Bearer` | OpenAI-compat | Required | Required | Required (`sk-or-*`) | Default HTTPS | Optional |
| `together` | `Bearer` | OpenAI-compat | Required | Required | Required | Default HTTPS | Optional |
| `deepseek` | `Bearer` | `<think>` block stripping | Required | Required | Required | Default HTTPS | Optional |
| `azure_openai` | `api-key` header + required base URL | Missing base URL throws config error | Required | Required | Required | HTTPS enforced | Optional |
| `custom` | `Bearer` + required base URL | Missing base URL throws config error | Required | Required | Required | Private/HTTP/metadata blocked | Optional |
| `ollama` | Optional key (defaults `"ollama"`) | Tested **separately** | Required | Required | Required | Localhost works in CPython dev; **blocked with clear message on Workers** | Separate test |

**Rule:** Wire-harness tests prove protocol/code correctness (`PASS (Local wire harness)`), while live provider smoke tests require owner/tenant-supplied keys (marked `BLOCKED` until supplied — **never** purchase or expose provider keys).

## 6. Cost Ownership Boundary

- **TaskTune infrastructure cost:** **\$0/month** (Cloudflare Free only).
- **External LLM API usage cost:** **Tenant's own BYOK account** (never billed to TaskTune infrastructure).
- **Quota safety:** Existing `TenantAiQuotaReservationService` atomic reserve → settle/refund prevents abusive loops from burning a tenant's external API budget.
