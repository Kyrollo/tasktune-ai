# TaskTune AI — Revision 4 Acceptance Test Plan

**Date:** `2026-12-21` · **Rule:** Every phase (`R4-1`–`R4-9`) requires **real executed evidence** (`LOCAL PASS`, `LIVE PASS`, `BLOCKED`, or `NOT RUN`). Mocks never count as live Cloudflare Free proof.

---

## 1. Phase Gate Acceptance Matrix

| Phase | Mandatory Tests | Pass Threshold | Evidence Format |
|---|---|---|---|
| **`R4-1`** (PoC) | Live concurrency burst (`n>=30`, conc `1/2/5/10`) for chosen password policy, Agent 1 (Pyodide vs TS), Workers Static Assets, and nonce replay DO | Measured `wrangler tail` `cpuTime`, `wallTime`, error rate (`Error 1101`/`1102` count explicitly reported) | JSON tail summary + report |
| **`R4-2`** (TS Gateway) | Auth fail-closed `401`, RBAC `403`, HMAC (`tenant:agentKey:ts:nonce:body`), `k1→k2` rotation, replay `403`, `413` (>256 KiB), `400` malformed JSON, tenant mismatch `403`, `BYOK enc:v2:` round-trip | **`100 %`** security negative checks PASS live on `*.workers.dev` | Live test output + `curl`/Node log |
| **`R4-3`** (Agent 1) | Agent 1 parity suite (input norm, prompt, provider payload, state, output schema, EN/AR, missing key, `429`/`5xx` retry, redaction) | **`100 %`** structural + contract parity; semantic A/B delta recorded | Parity JSON + `cpuTime` tail |
| **`R4-4`** (Agents 2–5 & 11 Providers) | Independent parity suites for Agents 2–5 (including conditional branches `simple`/`complex` & `valid`/`invalid`) + all 11 LLM provider adapters (auth header, payload format, SSE streaming, timeout, retry, redaction, `ollama` fail-closed SSRF) | **`100 %`** structural parity + **`11/11`** provider transport/error checks PASS | Pytest / Node test + live smoke |
| **`R4-5`** (RAG V3.1) | Checksum verify frozen V2/V3/V3.1/Holdout V1/V2; live D1 search benchmark at `500` chunks/tenant; cross-tenant leak check; `501` binary PDF check | Exact checksum match; **`0`** cross-tenant hits; measured `cpuTime` at max chunks | Hash output + live tail |
| **`R4-6`** (D1 & API) | Every one of **`235`** legacy `.NET` actions accounted for (`IMPLEMENTED`, `DEFERRED_501`, or `REMOVED_BY_OWNER`); `verify_d1_tenant_isolation.py` static lint; CRUD + optimistic concurrency + audit/outbox `db.batch()` rollback tests | **`0`** lint errors; **`0`** cross-tenant leaks; `PRAGMA foreign_key_check = []` | Lint JSON + live D1 test log |
| **`R4-7`** (Frontend Assets) | React 19/Vite 6 build served via Workers Static Assets (`*.workers.dev`); Playwright E2E core flows (login, tasks, projects, conversations, RAG search, `501` deferred UX, quota warning banner); bundle secret scan | **`100 %`** core E2E PASS; **`0`** secrets in JS bundle | Playwright report + bundle grep |
| **`R4-8`** (Quota, Load, Security, DR) | Live `70 %` warn header, `85 %` shed (`503 Retry-After: 900`), `95 %` reject (`503 Retry-After: 3600`), `/api/health/live|ready` **`200 OK`**; full `TI-01..17` + `TI-CF-01..06` suite; D1 Time Travel restore drill | **`0`** Sev-0 failures; health stays `200 OK`; restore verified cleanly | Live logs + DR report |
| **`R4-9`** (Deploy & Go-Live) | Production-candidate deploy to `*.workers.dev`; billing check (`$0.00/mo`, no Paid plan, no R2, no domain); rollback procedure to Revision 3 verified; **explicit owner sign-off** | All gates `PASS` + owner written approval | Release checklist |

---

## 2. Mandatory Sev-0 Security & Tenant-Isolation Checks

Every single check below is **release-blocking (Sev-0)**:
- Cross-tenant read/update/delete on Projects, Tasks, Subtasks, Comments, Conversations, Knowledge Collections/Chunks, AI Configs, Users, Audit Logs, Outbox.
- Spoofed `company_id` / `tenant_id` in request body or header ignored in favor of verified JWT `companyId`.
- Unauthenticated domain route → `401`.
- Non-Admin reading `/api/users`, `/api/ai-configs`, `/api/audit-logs`, `/api/outbox/pending` → `403`.
- Replayed HMAC `(tenantId, agentKey, timestamp, nonce, sig)` → `403`.
- Provider API key (`gsk_`, `sk-`, `sk-ant-`, `sk-or-`, `AIza`, `Bearer`) leaked in API response, error body, or frontend bundle → **FAIL**.
- Private/loopback/metadata URL (`localhost`, `127.0.0.1`, `169.254.169.254`, `10.x`, `192.168.x`, `http://`) accepted by LLM egress → **FAIL**.
- Protected file SHA-256 mismatch → **FAIL**.

---

## 3. Immutable Baseline Verification Checksums

Run before and after every R4 phase:
- `docs/security/endpoint-authorization-matrix.csv`: `A01DF428A953B17490BD2D2714C536951409F5890BB6F10FA481C55B5B290119`
- `tasktune-agents/agent1_chatbot/nodes.py`: `35B82D5876C4B466CF7E617B11849FD05B456CF67061FF304DB38EAC63DB85ED`
- `workers/api/src/services/rag_engine_v2_baseline.mjs`: `5C80877AEFE05F15EBD609873C0C887EE39BCCBEF5795FBD3E9509E2BF3988AD`
- `workers/api/src/services/rag_engine_v3_baseline.mjs`: `EF7F00DFB8CE78BFAE165F8F5033F4E60415E7972E72AC1AB4FE60E8EBE5A43A`
- `workers/api/src/services/rag_engine.mjs` *(V3.1)*: `89CB12643980D43898907A6A68A790DF5FE5B3F85E39EE499D3D54782D1DC03F`
- `workers/api/tests/es8_rag_holdout_eval.test.mjs`: `5E68A2C3A1F1E62E996FF2F6411FAB3F4395AB2675A0BFF7105DAD7CDE5B15C4`
- `workers/api/tests/es8_rag_holdout_v2_eval.test.mjs`: `9228F53511003123DCCB7168649C1B02928F58D892C62CD0D511CE523C81A48`
