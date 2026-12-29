# ES-4 End-to-End Integration Plan & ES-9 / ES-11 / ES-12 Readiness Audit

**Date:** `2026-12-21` · **Cost Target:** **Strict `$0.00/mo`** · **Status:** **READY FOR OWNER-EXECUTED `ES-4` TUNNEL SETUP**

## 1. ES-4 Owner Execution Procedure (Do NOT Run Automatically)
See exact commands in [`deploy/cloudflared/SETUP_RUNBOOK.md`](../../../deploy/cloudflared/SETUP_RUNBOOK.md):
1. Install `cloudflared` (`winget install --id Cloudflare.cloudflared --exact`).
2. Authenticate (`cloudflared tunnel login`) and create named pilot tunnel (`cloudflared tunnel create tasktune-pilot`).
3. Copy `deploy/cloudflared/config.yml.template` → `config.yml`, substitute `<TUNNEL_UUID>`, keep **catch-all `404`** so CPython `127.0.0.1:8090` is **never** exposed publicly.
4. Start CPython internal service on `127.0.0.1:8090` with `TASKTUNE_AGENT_HMAC_KEYRING_JSON`.
5. Start `.NET 10` gateway on `127.0.0.1:5000` (handles `BCrypt $2a$11$` auth, PDF extraction, and proxies HMAC-signed envelopes to `127.0.0.1:8090`).
6. Validate ingress (`cloudflared tunnel --config deploy\cloudflared\config.yml ingress validate`) and start tunnel (`cloudflared tunnel run tasktune-pilot`).

## 2. End-to-End Agent Integration Test Plan (`ES-4` + `ES-7`)
Chain: **Frontend (`*.pages.dev`) → Cloudflare Worker (`tasktune-es2-api-probe`) → `cloudflared` → `.NET 10` Gateway (`127.0.0.1:5000`) → CPython Internal Service (`127.0.0.1:8090`) → `PureAsyncStateRunner` (Agent 1 first, then Agents 2–5) → Response.**

Mandatory assertions before marking `ES-4` `LIVE PASS`:
- English & Arabic UTF-8 round-trip for all 5 agents.
- Unauthenticated request → `401` before reaching `.NET`/CPython.
- Cross-tenant spoofed `company_id` in body ignored; verified JWT `companyId` propagated.
- Invalid, expired (`>300 s`), replayed, or unknown `keyId` HMAC → `403`.
- Key rotation (`k1` → `k2`) succeeds with zero downtime.
- Tunnel/gateway down → explicit `503` (never fake `200`).
- Timeout & malformed JSON handled cleanly with correlation ID.
- Public direct probe to `127.0.0.1:8090` unreachable.
- Rag citations attached when knowledge context used (`0` cross-tenant chunks).

## 3. ES-10 Safe Live Preview Quota Verification
Run against isolated preview (`tasktune-es2-api-probe`) with synthetic tenant:
- `70 %`: verify `200 OK` + `x-tasktune-quota-status: quota-warn-70`.
- `85 %`: verify non-critical `/api/knowledge/search` & `/api/agents/*/invoke` return `503 Retry-After: 900`, while `/api/tasks` stays `200 OK`.
- `95 %`: verify domain routes return `503 Retry-After: 3600`, while **`/api/health/live` & `/api/health/ready` stay `200 OK`**.

## 4. Remaining Phases Audit (`ES-9`, `ES-11`, `ES-12`)

| Phase | Prerequisites | Free-Tier Test Plan (`$0.00/mo`) |
|---|---|---|
| **`ES-9`** (Queues, SQLite DO, Cron) | Owner approval to create 1 Free Queue + DLQ + 1 Cron trigger | Enqueue/consume/retry/DLQ/idempotency tests, poisoned HMAC envelope (`TI-CF-05`), DO burst fairness (`<= 100k DO req/day`, `<= 10k Queue ops/day`). |
| **`ES-11`** (Load, Security, DR) | `ES-4` live tunnel + `ES-9` active | Quota-safe `L1–L10` arrival-rate tests, full `TI-01..17` + `TI-CF-01..06` negative suite, D1 Time Travel restore drill + `PRAGMA foreign_key_check` (`RTO/RPO <= 24 h`). |
| **`ES-12`** (Pages SPA & Prod Go/No-Go) | `ES-11` `PASS` | Deploy `tasktune-frontend` (`React 19/Vite 6`) to `*.pages.dev` preview, Playwright E2E, CSP/HSTS/`_redirects`, verify `$0` account lock (no R2/Paid/domain purchase). **Production stays `NO-GO` until explicit owner sign-off.** |
